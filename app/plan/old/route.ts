import { checkToken, cookieFrom, missingEnv } from "@/lib/plan/server";
import { COCKPIT_HTML } from "@/lib/plan/cockpitHtml";

export const dynamic = "force-dynamic";

const html = (s: string) =>
  new Response(s, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" } });

// 旧驾驶舱：保留但隐藏，只给登录用户看（noindex）。没登录就回到 /plan 登录页。
export async function GET(req: Request) {
  const miss = missingEnv();
  if (miss.length) return new Response("尚未设置", { status: 503, headers: { "Cache-Control": "no-store" } });
  if (!checkToken(cookieFrom(req))) return Response.redirect(new URL("/plan", req.url), 302);
  return html(COCKPIT_HTML);
}
