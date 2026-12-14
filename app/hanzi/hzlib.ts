"use client";
// 汉字认读 client helpers: data/state fetch, instant audio (pre-fetched clips), on-device recordings & photos (IndexedDB).
import type { HzData, HzState, Lib } from "@/lib/hanzi/types";

export type ClientData = Omit<HzData, "table" | "packs" | "mascots"> & { mascots: number; blob: boolean; user?: string };
export type Plan = {
  date: string; weekday: boolean;
  newChars: { c: string; py: string; learned: boolean }[]; catchup: boolean;
  plannedToday?: { c: string; learned: boolean }[]; learnedToday?: string[]; newDone?: boolean;
  suggest?: { kind: "new" | "review" | "both" | "done"; text: string } | null;
  review: { sentences: { id: string; t: string }[]; done: boolean; unknown: string[] };
  focus: string[]; quiz: { chars: string[]; done: boolean } | null;
  week: { days: { d: string; star: boolean; planned: boolean }[]; sticker: boolean }; stickers: number;
  learnedCount: number; masteredCount: number; libs: Record<string, number>;
};
export type Op =
  | { op: "learned"; c: string } | { op: "move"; c: string; to: Lib } | { op: "review"; unknown: string[] }
  | { op: "quiz"; known: string[]; unknown: string[] } | { op: "note"; c: string; text: string };

export const HAN = /\p{Script=Han}/u;
export const isHan = (c: string) => HAN.test(c);

// ---------- audio: every clip is fetched once into memory; play() is then instant ----------
const urls = new Map<string, string>();
const pending = new Map<string, Promise<string | null>>();
let clipIdx: Record<string, number> = {};
export function setClips(c: Record<string, number>) { clipIdx = c; }
export const hasClip = (k: string) => clipIdx[k] !== undefined;
async function load(k: string): Promise<string | null> {
  if (urls.has(k)) return urls.get(k)!;
  const i = clipIdx[k];
  if (i === undefined) return null;
  if (!pending.has(k)) pending.set(k, fetch(`/api/hanzi/a/${i}`).then(async (r) => {
    if (!r.ok) { pending.delete(k); return null; }   // don't cache failures: the next tap retries
    const u = URL.createObjectURL(await r.blob()); urls.set(k, u); return u;
  }).catch(() => { pending.delete(k); return null; }));
  return pending.get(k)!;
}
export function preload(keys: string[]) {
  let n = 0;
  const q = keys.filter((k) => hasClip(k) && !urls.has(k));
  const next = () => { const k = q.shift(); if (!k) return; n++; load(k).finally(next); };
  for (let i = 0; i < 6; i++) next();
  return n;
}
let player: HTMLAudioElement | null = null;
function start(u: string): Promise<boolean> {
  if (!player) player = new Audio();
  player.pause(); player.src = u; player.currentTime = 0;
  return player.play().then(() => true, () => false);
}
export async function play(k: string) {
  // Already loaded: call play() synchronously inside the tap, so iPad Safari treats it as a user gesture.
  const hit = urls.get(k);
  if (hit) return start(hit);
  const u = await load(k);
  if (!u) return false;
  return start(u);
}
export const charKey = (c: string) => `c:${c}`;
export const wordKey = (w: string) => `w:${w}`;
export const sentKey = (id: string) => `s:${id}`;

// ---------- IndexedDB: recordings + photos stay on this device ----------
export type Rec = { id: string; kind: "say" | "sent" | "photo"; key: string; at: string; mime: string; blob: Blob; url?: string };
const DB = "tt-hanzi", STORE = "recs";
function db(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { const s = r.result.createObjectStore(STORE, { keyPath: "id" }); s.createIndex("key", "key"); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
export async function recPut(rec: Rec) {
  const d = await db();
  await new Promise<void>((res, rej) => { const t = d.transaction(STORE, "readwrite"); t.objectStore(STORE).put(rec); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
}
export async function recList(pred: (r: Rec) => boolean): Promise<Rec[]> {
  try {
    const d = await db();
    const all: Rec[] = await new Promise((res, rej) => { const q = d.transaction(STORE).objectStore(STORE).getAll(); q.onsuccess = () => res(q.result as Rec[]); q.onerror = () => rej(q.error); });
    return all.filter(pred).sort((a, b) => b.at.localeCompare(a.at));
  } catch { return []; }
}
export async function recDel(id: string) {
  const d = await db();
  await new Promise<void>((res) => { const t = d.transaction(STORE, "readwrite"); t.objectStore(STORE).delete(id); t.oncomplete = () => res(); t.onerror = () => res(); });
}
/** With Vercel Blob connected, also keep a private copy on the server (reader-uploads/<user>/hanzi-*). */
export async function backupToBlob(user: string | undefined, rec: Rec): Promise<string | undefined> {
  if (!user) return;
  try {
    const { upload } = await import("@vercel/blob/client");
    const ext = rec.mime.includes("jpeg") ? "jpg" : rec.mime.includes("png") ? "png" : rec.mime.includes("mp4") ? "m4a" : "webm";
    const up = await upload(`reader-uploads/${user}/hanzi-${rec.kind}-${Date.now()}.${ext}`, rec.blob, { access: "private", handleUploadUrl: "/api/reader/upload", contentType: rec.mime || undefined } as never);
    return (up as { url: string }).url;
  } catch { return undefined; }
}

export const CN_NUM = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩"];
export const LIBS: { k: Lib; name: string }[] = [{ k: "n", name: "新学库" }, { k: "r", name: "复习库" }, { k: "f", name: "重点复习库" }, { k: "m", name: "成就仓" }];
export const libOf = (st: HzState | null, c: string): Lib => (st?.ch[c]?.L as Lib) || "n";
export function shuffle<T>(a: T[]): T[] { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; }

/** Book words with the character, words whose other characters are already known first. */
export function wordsFor(data: ClientData, st: HzState | null, c: string, max = 8): string[] {
  const known = (x: string) => x === c || (st?.ch[x] && st.ch[x].L !== "n");
  const lc = data.chars[c]?.l || 99;
  return Object.entries(data.words).filter(([w]) => w.includes(c) && w.length <= 4)
    .map(([w, l]) => ({ w, s: [...w].filter((x) => !known(x)).length * 10 + Math.abs(l - lc) + w.length }))
    .sort((a, b) => a.s - b.s).slice(0, max).map((x) => x.w);
}
export function sentsFor(data: ClientData, st: HzState | null, c: string, max = 4) {
  const known = (x: string) => !isHan(x) || x === c || (st?.ch[x] && st.ch[x].L !== "n");
  return data.sents.filter((s) => s.t.includes(c))
    .map((s) => ({ s, k: [...s.t].filter((x) => !known(x)).length * 5 + (s.g ? 2 : 0) + Math.abs([...s.t].length - 10) / 4 }))
    .sort((a, b) => a.k - b.k).slice(0, max).map((x) => x.s);
}
/** 新学 sentence step: the max shortest/simplest sentences with the character; book sentences before generated ones. */
export function learnSents(data: ClientData, st: HzState | null, c: string, max = 2) {
  const han = (t: string) => [...t].filter(isHan);
  const unknown = (t: string) => han(t).filter((x) => x !== c && !(st?.ch[x] && st.ch[x].L !== "n")).length;
  return data.sents.filter((s) => s.t.includes(c) && han(s.t).length >= 3)
    .map((s) => ({ s, book: s.g ? 1 : 0, unk: unknown(s.t), len: han(s.t).length }))
    .sort((a, b) => a.book - b.book || a.unk - b.unk || a.len - b.len)
    .slice(0, max).map((x) => x.s);
}
