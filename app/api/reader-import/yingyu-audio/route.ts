// Box worker downloads one submitted recording from private Blob (Bearer READER_IMPORT_TOKEN).
import { importAuthorized, importDenied } from "@/lib/reader/importauth";
import { blobPrefix, readPrivateBlob } from "@/lib/reader/blob";
import { listSubs } from "@/lib/yingyu/queue";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function GET(req: Request) {
  if (!importAuthorized(req)) return importDenied();
  const q = new URL(req.url).searchParams;
  const user = String(q.get("user") || ""), id = String(q.get("id") || "");
  const sub = (await listSubs(user)).find((s) => s.id === id);
  if (!sub || !sub.url) return Response.json({ error: "not found" }, { status: 404 });
  try {
    const bytes = await readPrivateBlob(sub.url, blobPrefix(user), 60 * 1048576);
    return new Response(new Uint8Array(bytes), { headers: { "Content-Type": sub.mime || "application/octet-stream", "Cache-Control": "no-store" } });
  } catch (e: any) {
    return Response.json({ error: e?.code || "blob_error" }, { status: e?.status || 500 });
  }
}
