import { assistantOk, checkToken, cookieFrom, json, kv, kvConfig } from "@/lib/plan/server";
import { merge, normalize } from "@/lib/studio/model";

export const dynamic = "force-dynamic";
// 自媒体工作台数据：独立的 key，和驾驶舱 plan:state 完全分开。
const KEY = "site:studio:v1";
const authed = (req: Request) => checkToken(cookieFrom(req)) || assistantOk(req);

async function load() {
  const s = (await kv(["GET", KEY])) as string | null;
  if (!s) return normalize(null);
  try { return normalize(JSON.parse(s)); } catch { return normalize(null); }
}

export async function GET(req: Request) {
  if (!authed(req)) return json({ error: "unauthorized" }, 401);
  if (!kvConfig()) return json({ error: "尚未设置" }, 503);
  return json({ data: await load(), at: new Date().toISOString() });
}

// PUT { data }: 按条目合并（较新的 updatedAt 胜出），返回合并后的完整数据。
export async function PUT(req: Request) {
  if (!authed(req)) return json({ error: "unauthorized" }, 401);
  if (!kvConfig()) return json({ error: "尚未设置" }, 503);
  let b: { data?: unknown } | null = null;
  try { b = await req.json(); } catch { /* invalid */ }
  if (!b || typeof b !== "object" || !b.data || typeof b.data !== "object") return json({ error: "数据格式不正确" }, 400);
  const next = merge(await load(), b.data);
  const s = JSON.stringify(next);
  if (s.length > 900_000) return json({ error: "数据太大了（超过 900KB）" }, 413);
  await kv(["SET", KEY, s]);
  return json({ data: next, at: new Date().toISOString() });
}
