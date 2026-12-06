// 英语地道化 new practice submissions. Audio goes to PRIVATE Vercel Blob (browser upload via /api/reader/upload,
// path reader-uploads/<user>/yingyu-...); this route only keeps a small text list per user in KV (no audio in KV).
// Without BLOB_READ_WRITE_TOKEN the page keeps recordings on the device instead and never calls POST.
import { requireUser, unauthorized } from "@/lib/reader/session";
import { blobConfigured, blobPrefix } from "@/lib/reader/blob";
import { kvGet, kvSet } from "@/lib/reader/store";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Sub = { id: string; at: string; script: string; url: string; mime: string; size: number; dur?: number; status: "pending" | "done"; lesson?: string };
const key = (u: string) => `yingyu:subs:${u}`;
const noStore = { "Cache-Control": "no-store" };

async function list(user: string): Promise<Sub[]> {
  try { return JSON.parse((await kvGet(key(user))) || "[]"); } catch { return []; }
}

export async function GET(req: Request) {
  const user = await requireUser(req);
  if (!user) return unauthorized();
  if (!blobConfigured()) return Response.json({ blob: false, items: [] }, { headers: noStore });
  const items = (await list(user)).map(({ url: _u, ...rest }) => rest);
  return Response.json({ blob: true, items }, { headers: noStore });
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
  const items = await list(user);
  const sub: Sub = {
    id: `${Date.now().toString(36)}`, at: new Date().toISOString(), script: String(b.script || "").slice(0, 8000), url,
    mime: String(b.mime || "").slice(0, 60), size: Number(b.size) || 0, dur: Number(b.dur) || undefined, status: "pending",
  };
  await kvSet(key(user), JSON.stringify([sub, ...items].slice(0, 30)));
  return Response.json({ ok: true, id: sub.id }, { headers: noStore });
}
