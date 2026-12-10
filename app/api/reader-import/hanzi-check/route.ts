// Box-side health check for 汉字认读 (Bearer READER_IMPORT_TOKEN): can the server decrypt the data and every pack?
// Counts only — never content.
import { importAuthorized, importDenied } from "@/lib/reader/importauth";
import { readHanziData, readPackRecord } from "@/lib/hanzi/crypto";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(req: Request) {
  if (!importAuthorized(req)) return importDenied();
  const d = await readHanziData();
  if (!d) return Response.json({ ok: false, data: false });
  const full = new URL(req.url).searchParams.get("full") === "1";
  let ok = 0, bad = 0, bytes = 0;
  const recs = full ? d.table : d.table.filter((_, i) => i % 50 === 0);
  for (const r of [...recs, ...d.mascots]) { const b = await readPackRecord(r, d.packs); if (b) { ok++; bytes += b.length; } else bad++; }
  return Response.json({ ok: bad === 0, data: true, built: d.built, chars: d.order.length, lessons: d.lessons.length, words: Object.keys(d.words).length,
    sents: d.sents.length, clips: d.table.length, checked: ok + bad, good: ok, bad, bytes, packs: d.packs.length, mascots: d.mascots.length }, { headers: { "Cache-Control": "no-store" } });
}
