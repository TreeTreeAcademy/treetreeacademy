// 汉字认读 state + today's plan for the logged-in user. Login required (also gated by middleware).
import { requireUser, unauthorized } from "@/lib/reader/session";
import { readHanziData } from "@/lib/hanzi/crypto";
import { applyOp, buildPlan, loadState, saveState, type Op } from "@/lib/hanzi/store";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const J = (x: unknown, status = 200) => Response.json(x, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(req: Request) {
  const user = await requireUser(req);
  if (!user) return unauthorized();
  const data = await readHanziData();
  if (!data) return J({ error: "data_unavailable" }, 503);
  const { st, fresh } = await loadState(user, data);
  const before = JSON.stringify(st);
  const plan = buildPlan(data, st);
  if (fresh || JSON.stringify(st) !== before) await saveState(user, st);
  return J({ state: st, plan });
}

export async function POST(req: Request) {
  const user = await requireUser(req);
  if (!user) return unauthorized();
  const data = await readHanziData();
  if (!data) return J({ error: "data_unavailable" }, 503);
  let o: Op;
  try { o = JSON.parse(await req.text()); } catch { return J({ error: "bad json" }, 400); }
  const { st } = await loadState(user, data);
  buildPlan(data, st);
  const e = applyOp(data, st, o);
  if (e) return J({ error: e }, 400);
  await saveState(user, st);
  return J({ state: st, plan: buildPlan(data, st) });
}
