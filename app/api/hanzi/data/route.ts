// 汉字认读 book index (decrypted on the server; login required). The client keeps it in memory.
import { requireUser, unauthorized } from "@/lib/reader/session";
import { readHanziData } from "@/lib/hanzi/crypto";
import { blobConfigured } from "@/lib/reader/blob";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const user = await requireUser(req);
  if (!user) return unauthorized();
  const d = await readHanziData();
  if (!d) return Response.json({ error: "data_unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  const { table, packs, mascots, ...pub } = d; void table; void packs;
  return Response.json({ ...pub, mascots: mascots.length, blob: blobConfigured(), user }, { headers: { "Cache-Control": "private, max-age=300" } });
}
