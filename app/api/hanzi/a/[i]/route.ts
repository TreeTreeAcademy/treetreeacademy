// 汉字认读 audio clip / mascot picture by index (decrypted from private/hanzi packs; login required).
import { requireUser, unauthorized } from "@/lib/reader/session";
import { readHanziData, readPackRecord } from "@/lib/hanzi/crypto";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request, { params }: { params: Promise<{ i: string }> }) {
  const user = await requireUser(req);
  if (!user) return unauthorized();
  const { i } = await params;
  const d = await readHanziData();
  const m = /^(m?)(\d{1,6})$/.exec(i);
  if (!d || !m) return new Response("not found", { status: 404 });
  const rec = m[1] ? d.mascots[Number(m[2])] : d.table[Number(m[2])];
  const b = rec ? await readPackRecord(rec, d.packs) : null;
  if (!b) return new Response("not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  return new Response(new Uint8Array(b), {
    headers: {
      "Content-Type": m[1] ? "image/jpeg" : "audio/mpeg",
      "Content-Length": String(b.length),
      "Cache-Control": `private, max-age=31536000, immutable`,
      "X-Robots-Tag": "noindex",
    },
  });
}
