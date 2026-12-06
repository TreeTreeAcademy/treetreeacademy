// Box-side health check for 英语地道化 (Bearer READER_IMPORT_TOKEN): can the server decrypt the private lessons?
// Returns only counts — never content.
import { importAuthorized, importDenied } from "@/lib/reader/importauth";
import { readAnalysis, readPrivate } from "@/lib/yingyu/crypto";
import { YY_LESSONS } from "@/lib/yingyu/lessons";
import { blobConfigured } from "@/lib/reader/blob";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function GET(req: Request) {
  if (!importAuthorized(req)) return importDenied();
  const out = [];
  for (const l of YY_LESSONS) {
    const canary = (await readPrivate(l.id, "canary"))?.toString() === "tta-yingyu-ok";
    const a = canary ? await readAnalysis(l.id) : null;
    let clipOk = 0;
    if (a) for (const t of Object.values(a.clips).slice(0, 5)) if (await readPrivate(l.id, t)) clipOk++;
    out.push({ id: l.id, canary, sentences: a ? Object.keys(a.sentences).length : 0, issues: a?.issues.length ?? 0, clips: a ? Object.keys(a.clips).length : 0, clipSample: clipOk });
  }
  return Response.json({ ok: out.every((x) => x.canary), lessons: out, blob: blobConfigured() }, { headers: { "Cache-Control": "no-store" } });
}
