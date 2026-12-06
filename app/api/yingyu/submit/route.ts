// 口语助教 new practice submissions. Audio goes to PRIVATE Vercel Blob (browser upload via /api/reader/upload,
// path reader-uploads/<user>/yingyu-...); this route keeps only a small text record per user in KV (no audio in KV)
// and raises one flag key for the box worker. Without BLOB_READ_WRITE_TOKEN the page keeps recordings on the device.
import { requireUser, unauthorized } from "@/lib/reader/session";
import { blobConfigured, blobPrefix } from "@/lib/reader/blob";
import { listSubs, raiseFlag, saveSubs, type Sub } from "@/lib/yingyu/queue";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const noStore = { "Cache-Control": "no-store" };

export async function GET(req: Request) {
  const user = await requireUser(req);
  if (!user) return unauthorized();
  const items = (await listSubs(user)).map(({ url: _u, ...rest }) => rest);
  return Response.json({ blob: blobConfigured(), items }, { headers: noStore });
}

export async function POST(req: Request) {
  const user = await requireUser(req);
  if (!user) return unauthorized();
  if (!blobConfigured()) return Response.json({ error: "blob_not_configured" }, { status: 501, headers: noStore });
  let b: Partial<Sub> = {};
  try { b = await req.json(); } catch { /* ignore */ }
  const url = String(b.url || "");
  let ok = false;
  try { const u = new URL(url); ok = u.protocol === "https:" && u.hostname.endsWith(".blob.vercel-storage.com") && decodeURIComponent(u.pathname).slice(1).startsWith(blobPrefix(user)); } catch { /* bad */ }
  if (!ok) return Response.json({ error: "bad_url" }, { status: 400, headers: noStore });
  const script = String(b.script || "").slice(0, 8000);
  if (!/[A-Za-z]{2}/.test(script)) return Response.json({ error: "no_script", detail: "请先粘贴英文脚本。" }, { status: 400, headers: noStore });
  const items = await listSubs(user);
  const sub: Sub = {
    id: Date.now().toString(36), at: new Date().toISOString(), script, url, source: "blob",
    mime: String(b.mime || "").slice(0, 60), size: Number(b.size) || 0, dur: Number(b.dur) || undefined, status: "pending",
  };
  await saveSubs(user, [sub, ...items]);
  await raiseFlag();
  return Response.json({ ok: true, id: sub.id }, { headers: noStore });
}
