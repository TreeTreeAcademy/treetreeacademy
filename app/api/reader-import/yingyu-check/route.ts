// Box-side health check for 口语助教 (Bearer READER_IMPORT_TOKEN): can the server decrypt the private lessons?
// Returns only counts — never content.
import { importAuthorized, importDenied } from "@/lib/reader/importauth";
import { readAnalysis, readManifest, readPrivate } from "@/lib/yingyu/crypto";
import { YY_LESSONS } from "@/lib/yingyu/lessons";
import { blobConfigured } from "@/lib/reader/blob";
import { aiConfigured, currentModel } from "@/lib/reader/ai";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function GET(req: Request) {
  if (!importAuthorized(req)) return importDenied();
  const out = [];
  const man = await readManifest();
  const only = new URL(req.url).searchParams.get("lesson");
  for (const l of (man.length ? man : YY_LESSONS).filter((x) => !only || x.id === only)) {
    const canary = (await readPrivate(l.id, "canary"))?.toString() === "tta-yingyu-ok";
    const a = canary ? await readAnalysis(l.id) : null;
    let clipOk = 0;
    if (a) for (const t of Object.values(a.clips).slice(0, 5)) if (await readPrivate(l.id, t)) clipOk++;
    out.push({ id: l.id, canary, sentences: a ? Object.keys(a.sentences).length : 0, issues: a?.issues.length ?? 0, clips: a ? Object.keys(a.clips).length : 0, clipSample: clipOk });
  }
  let aiOk: boolean | null = null;
  if (aiConfigured()) {
    try {
      const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", { headers: { "x-goog-api-key": process.env.GEMINI_API_KEY || "" }, cache: "no-store", signal: AbortSignal.timeout(8000) });
      aiOk = r.ok;
    } catch { aiOk = false; }
  }
  return Response.json({ ok: out.every((x) => x.canary), lessons: out, blob: blobConfigured(), ai: { configured: aiConfigured(), keyValid: aiOk, model: currentModel() } }, { headers: { "Cache-Control": "no-store" } });
}
