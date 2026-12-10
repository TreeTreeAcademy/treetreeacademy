// 汉字认读 private content. The repo is public, so the book data (characters, words, sentences, notes), the audio
// clips and the mascot pictures live under private/hanzi/ as AES-256-GCM ciphertext ([12-byte IV][ciphertext][16-byte tag]).
//   private/hanzi/data.bin            the book index + clip table (JSON)
//   private/hanzi/<pack>.bin          audio/image packs: many individually encrypted records appended back to back
// Key = HKDF-SHA256(HANZI_SECRET || READER_SESSION_SECRET, salt "tta-hanzi-v1", info "content") — same as
// scripts/hanzi/build_private.py. Server-only.
import { createDecipheriv, hkdfSync } from "crypto";
import { open, readFile } from "fs/promises";
import path from "path";
import type { HzData } from "./types";

let cachedKey: Buffer | null = null;
function key(): Buffer | null {
  if (cachedKey) return cachedKey;
  const s = process.env.HANZI_SECRET || process.env.READER_SESSION_SECRET || "";
  if (s.length < 16) return null;
  cachedKey = Buffer.from(hkdfSync("sha256", Buffer.from(s), Buffer.from("tta-hanzi-v1"), Buffer.from("content"), 32));
  return cachedKey;
}
const root = () => path.join(process.cwd(), "private", "hanzi");

function decrypt(buf: Buffer): Buffer | null {
  const k = key();
  if (!k || buf.length < 29) return null;
  try {
    const d = createDecipheriv("aes-256-gcm", k, buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(buf.length - 16));
    return Buffer.concat([d.update(buf.subarray(12, buf.length - 16)), d.final()]);
  } catch { return null; }
}

let dataCache: { at: number; d: HzData } | null = null;
export async function readHanziData(): Promise<HzData | null> {
  if (dataCache) return dataCache.d;
  try {
    const b = decrypt(await readFile(path.join(root(), "data.bin")));
    if (!b) return null;
    const d = JSON.parse(b.toString("utf8")) as HzData;
    dataCache = { at: Date.now(), d };
    return d;
  } catch { return null; }
}

/** One record of a pack: [packIndex, offset, length] (offsets of the encrypted record). */
export async function readPackRecord(rec: [number, number, number], packs: string[]): Promise<Buffer | null> {
  const [p, off, len] = rec;
  const name = packs[p];
  if (!name || !/^[0-9a-f]{16,32}$/.test(name) || len < 29 || len > 5_000_000) return null;
  let fh;
  try {
    fh = await open(path.join(root(), name + ".bin"), "r");
    const buf = Buffer.alloc(len);
    const { bytesRead } = await fh.read(buf, 0, len, off);
    if (bytesRead !== len) return null;
    return decrypt(buf);
  } catch { return null; } finally { await fh?.close(); }
}
