// 汉字认读 per-user state in KV (small JSON, one key per user). No audio or pictures in KV.
import { kvGet, kvSet } from "@/lib/reader/store";
import { safeUser } from "@/lib/reader/blob";
import type { HzData, HzState } from "./types";
import { applyQuiz, applyReview, ctToday, focusList, initState, isWeekday, learned, learnedList, move, newFor, planDay, queue, quizFor, reviewFor, stickersEarned, weekStars, LIB_NAME } from "./engine";

const kKey = (u: string) => `reader:hanzi:v1:${safeUser(u)}`;

export async function loadState(user: string, data: HzData): Promise<{ st: HzState; fresh: boolean }> {
  const raw = await kvGet(kKey(user));
  if (raw) { try { const st = JSON.parse(raw) as HzState; if (st.v === 1) return { st, fresh: false }; } catch { /* reinit */ } }
  return { st: initState(data, ctToday()), fresh: true };
}
export async function saveState(user: string, st: HzState) {
  // keep the day log bounded (~1 year)
  const days = Object.keys(st.days).sort();
  for (const d of days.slice(0, Math.max(0, days.length - 370))) delete st.days[d];
  await kvSet(kKey(user), JSON.stringify(st));
}

/** Today's plan (also mutates st to fix today's choices; caller saves). */
export function buildPlan(data: HzData, st: HzState, date = ctToday()) {
  planDay(data, st, date);
  const nw = newFor(st, date);
  const rv = reviewFor(data, st, date);
  const quiz = quizFor(data, st, date);
  const sent = (id: string) => data.sents.find((s) => s.id === id);
  const learnedAll = learnedList(data, st);
  const counts = { n: queue(data, st).length, r: 0, f: 0, m: 0 } as Record<string, number>;
  for (const c of learnedAll) counts[st.ch[c].L]++;
  return {
    date, weekday: isWeekday(date),
    newChars: nw.chars.map((c) => ({ c, py: data.chars[c]?.py || "", learned: st.ch[c]?.L !== undefined && st.ch[c].L !== "n" })),
    catchup: nw.catchup,
    review: { sentences: rv.s.map((id) => ({ id, t: sent(id)?.t || "" })), done: !!rv.done, unknown: st.days[date]?.rv?.unknown || [] },
    focus: focusList(data, st),
    quiz: quiz ? { chars: quiz, done: !!st.days[date]?.q?.done } : null,
    week: weekStars(st, date), stickers: stickersEarned(st),
    learnedCount: learnedAll.length, masteredCount: counts.m,
    libs: Object.fromEntries(Object.entries(counts).map(([k, v]) => [LIB_NAME[k as keyof typeof LIB_NAME], v])),
  };
}

export type Op =
  | { op: "learned"; c: string }
  | { op: "move"; c: string; to: "n" | "r" | "f" | "m" }
  | { op: "review"; unknown: string[] }
  | { op: "quiz"; known: string[]; unknown: string[] }
  | { op: "note"; c: string; text: string };

export function applyOp(data: HzData, st: HzState, o: Op, date = ctToday()): string | null {
  const okC = (c: unknown): c is string => typeof c === "string" && !!data.chars[c];
  switch (o.op) {
    case "learned": if (!okC(o.c)) return "bad char"; learned(st, o.c, date); return null;
    case "move": if (!okC(o.c) || !["n", "r", "f", "m"].includes(o.to)) return "bad move"; move(st, o.c, o.to, date); return null;
    case "review": applyReview(data, st, date, (o.unknown || []).filter(okC).slice(0, 60)); return null;
    case "quiz": applyQuiz(st, date, (o.known || []).filter(okC).slice(0, 20), (o.unknown || []).filter(okC).slice(0, 20)); return null;
    case "note": {
      if (!okC(o.c)) return "bad char";
      const t = String(o.text || "").slice(0, 500).trim();
      if (t) st.notes[o.c] = t; else delete st.notes[o.c];
      return null;
    }
  }
  return "bad op";
}
