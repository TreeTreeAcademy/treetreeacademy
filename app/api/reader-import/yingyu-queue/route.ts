// Box worker poll (Bearer READER_IMPORT_TOKEN). Cheap path = 1 KV read of the flag; ?full=1 forces a scan.
import { importAuthorized, importDenied } from "@/lib/reader/importauth";
import { listUsers } from "@/lib/reader/users";
import { allSubs, readFlag } from "@/lib/yingyu/queue";
import { blobConfigured } from "@/lib/reader/blob";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function GET(req: Request) {
  if (!importAuthorized(req)) return importDenied();
  const full = new URL(req.url).searchParams.get("full") === "1";
  const flag = full ? "1" : await readFlag();
  if (!flag) return Response.json({ flag: false, blob: blobConfigured(), items: [] }, { headers: { "Cache-Control": "no-store" } });
  const all = await allSubs(listUsers());
  const items = Object.entries(all).flatMap(([user, subs]) =>
    subs.filter((s) => s.status === "pending" || s.status === "analyzing").map(({ url: _u, ...s }) => ({ user, ...s })));
  return Response.json({ flag: true, blob: blobConfigured(), items }, { headers: { "Cache-Control": "no-store" } });
}
