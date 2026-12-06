// 口语助教 private content. The repo is public, so lesson files under private/yingyu/<lesson>/ are AES-256-GCM
// ciphertext ([12-byte IV][ciphertext+tag]). Key = HKDF-SHA256(YINGYU_SECRET || READER_SESSION_SECRET,
// salt "tta-yingyu-v1", info "content") — same as scripts/yingyu/build_private.py. Server-only.
import { createDecipheriv, hkdfSync } from "crypto";
import { readFile } from "fs/promises";
import path from "path";

let cachedKey: Buffer | null = null;
function key(): Buffer | null {
  if (cachedKey) return cachedKey;
  const s = process.env.YINGYU_SECRET || process.env.READER_SESSION_SECRET || "";
  if (s.length < 16) return null;
  cachedKey = Buffer.from(hkdfSync("sha256", Buffer.from(s), Buffer.from("tta-yingyu-v1"), Buffer.from("content"), 32));
  return cachedKey;
}

export const LESSON_RE = /^[a-z0-9-]{1,40}$/;
export const TOKEN_RE = /^[0-9a-f]{24}$/;
const root = () => path.join(process.cwd(), "private", "yingyu");

export type YyManifestEntry = { id: string; title: string; date: string; owner: string };
/** Encrypted lesson list (private/yingyu/manifest.bin), written by the box when it publishes a lesson. */
export async function readManifest(): Promise<YyManifestEntry[]> {
  const k = key();
  if (!k) return [];
  try {
    const buf = await readFile(path.join(root(), "manifest.bin"));
    const d = createDecipheriv("aes-256-gcm", k, buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(buf.length - 16));
    return JSON.parse(Buffer.concat([d.update(buf.subarray(12, buf.length - 16)), d.final()]).toString("utf8"));
  } catch { return []; }
}

export async function readPrivate(lesson: string, name: string): Promise<Buffer | null> {
  const k = key();
  if (!k || !LESSON_RE.test(lesson) || !(TOKEN_RE.test(name) || name === "analysis" || name === "canary")) return null;
  let buf: Buffer;
  try { buf = await readFile(path.join(root(), lesson, `${name}.bin`)); } catch { return null; }
  if (buf.length < 29) return null;
  try {
    const d = createDecipheriv("aes-256-gcm", k, buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(buf.length - 16));
    return Buffer.concat([d.update(buf.subarray(12, buf.length - 16)), d.final()]);
  } catch { return null; }
}

const cache = new Map<string, unknown>();
export async function readAnalysis<T = YyAnalysis>(lesson: string): Promise<T | null> {
  if (cache.has(lesson)) return cache.get(lesson) as T;
  const b = await readPrivate(lesson, "analysis");
  if (!b) return null;
  const v = JSON.parse(b.toString("utf8")) as T;
  cache.set(lesson, v);
  return v;
}

export type YyTok = { t: string; w?: string; wi?: number; s?: number; e?: number; iss?: string[] };
export type YyChunkTok = { t: string; st?: 1; pre?: string };
export type YySentence = {
  id: string; lang: "en" | "zh"; text: string; tokens: YyTok[]; seg?: [number, number];
  model?: { chunks: YyChunkTok[][]; m: string; c: string };
};
export type YyIssue = {
  id: string; sid: string; word: string; type: "pron" | "pause" | "weak" | "diff"; conf: string; title: string;
  note: string; tip: string; ipa: string; heard?: { L?: string; M?: string } | null; seg: [number, number]; w: string; gap: number | null;
};
export type YyAnalysis = {
  lesson: string; title: string; voice: string; script: string; duration?: number; owner?: string;
  paragraphs: string[][]; sentences: Record<string, YySentence>; issues: YyIssue[];
  summary: { headline: string; habits: { title: string; why: string; examples: string[]; practice: string }[]; also: string };
  method: { how?: string[]; limits?: string[] }; clips: Record<string, string>;
};

/** A lesson is visible to its owner (and admins). Lessons missing from the manifest fall back to owner "sasha" (rec1). */
export async function canAccessLesson(user: string, lesson: string, admin: boolean): Promise<boolean> {
  if (admin) return true;
  const man = await readManifest();
  const e = man.find((m) => m.id === lesson);
  return !!e && e.owner === user;
}
