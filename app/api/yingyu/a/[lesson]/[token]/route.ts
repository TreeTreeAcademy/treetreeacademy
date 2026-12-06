// 口语助教 audio: learner recording + model clips, decrypted on the server, login required (also gated by middleware).
import { requireUser, unauthorized } from "@/lib/reader/session";
import { LESSON_RE, TOKEN_RE, canAccessLesson, readPrivate } from "@/lib/yingyu/crypto";
import { isAdmin } from "@/lib/reader/users";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request, { params }: { params: Promise<{ lesson: string; token: string }> }) {
  const user = await requireUser(req);
  if (!user) return unauthorized();
  const { lesson, token } = await params;
  if (!LESSON_RE.test(lesson) || !TOKEN_RE.test(token) || !(await canAccessLesson(user, lesson, isAdmin(user)))) return new Response("not found", { status: 404 });
  const b = await readPrivate(lesson, token);
  if (!b) return new Response("not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const isMp4 = b.length > 12 && b.subarray(4, 8).toString("latin1") === "ftyp";
  return new Response(new Uint8Array(b), {
    headers: {
      "Content-Type": isMp4 ? "audio/mp4" : "audio/mpeg",
      "Content-Length": String(b.length),
      "Cache-Control": "private, max-age=604800, immutable",
      "X-Robots-Tag": "noindex",
    },
  });
}
