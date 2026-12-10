// Box-side 汉字认读 plan for reminders (Bearer READER_IMPORT_TOKEN). GET ?user=sasha[&date=YYYY-MM-DD]
// Returns today's 4 new characters, the 传声筒 review sentences, 重点复习 characters and completion status.
// Fixing today's choices is saved, so the reminder and the app always show the same plan.
import { importAuthorized, importDenied } from "@/lib/reader/importauth";
import { readHanziData } from "@/lib/hanzi/crypto";
import { buildPlan, loadState, saveState } from "@/lib/hanzi/store";
import { ctToday } from "@/lib/hanzi/engine";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  if (!importAuthorized(req)) return importDenied();
  const u = new URL(req.url);
  const user = (u.searchParams.get("user") || "sasha").toLowerCase();
  const today = ctToday();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(u.searchParams.get("date") || "") ? u.searchParams.get("date")! : today;
  const data = await readHanziData();
  if (!data) return Response.json({ error: "data_unavailable" }, { status: 503 });
  const { st, fresh } = await loadState(user, data);
  const before = JSON.stringify(st);
  const plan = buildPlan(data, st, date);
  if (date === today && (fresh || JSON.stringify(st) !== before)) await saveState(user, st);
  const newDone = plan.newChars.length > 0 && plan.newChars.every((x) => x.learned);
  return Response.json({
    user, ...plan,
    status: { newDone, reviewDone: plan.review.done, quizDone: plan.quiz ? plan.quiz.done : null, star: plan.week.days.find((d) => d.d === date)?.star ?? false },
    url: "https://treetreeacademy.com/hanzi",
  }, { headers: { "Cache-Control": "no-store" } });
}
