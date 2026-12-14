// 汉字认读 scheduling: four libraries per character, 4 new characters per weekday, spaced review through sentences.
// Pure functions over (book data, per-user state); used by the app API and by the box reminder endpoint.
import type { CharState, HzData, HzState, Lib } from "./types";

export const START_LESSON = 21;                    // child finished books 1–2 (lessons 1–20)
export const NEW_PER_DAY = 4;
export const INTERVALS = [0, 1, 1, 2, 4, 7, 15, 30, 60]; // days until the next review after reaching round r (r = 1..8)
export const MAX_ROUND = 8;
export const MISS_BACK_TO_NEW = 3;                 // missed this many times -> back to 新学
export const REVIEW_MAX_SENTS = 4, REVIEW_MAX_CHARS = 35, REVIEW_MAX_FOCUS = 6;
export const LIB_NAME: Record<Lib, string> = { n: "新学库", r: "复习库", f: "重点复习库", m: "成就仓" };

const HAN = /\p{Script=Han}/u;
export const hanChars = (t: string) => [...t].filter((c) => HAN.test(c));

export function ctToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
export function addDays(d: string, n: number): string {
  const t = new Date(d + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10);
}
export const weekday = (d: string) => new Date(d + "T12:00:00Z").getUTCDay(); // 0 Sun .. 6 Sat
export const isWeekday = (d: string) => { const w = weekday(d); return w >= 1 && w <= 5; };
export const monday = (d: string) => addDays(d, -((weekday(d) + 6) % 7));
export const weekDays = (d: string) => [0, 1, 2, 3, 4].map((i) => addDays(monday(d), i));

export function initState(data: HzData, today: string): HzState {
  const ch: Record<string, CharState> = {};
  let i = 0;
  for (const c of data.order) {
    if (data.chars[c].l >= START_LESSON) continue;
    // books 1–2: learned once or twice already -> review round 2, spread over the next 10 days
    ch[c] = { L: "r", r: 2, d: addDays(today, i % 10), m: 0, la: addDays(today, -1) };
    i++;
  }
  return { v: 1, start: today, ch, extra: [], notes: {}, days: {} };
}

export const isLearned = (s?: CharState) => !!s && s.L !== "n";
export function learnedList(data: HzData, st: HzState): string[] {
  const idx = new Map(data.order.map((c, i) => [c, i]));
  return Object.entries(st.ch).filter(([, s]) => isLearned(s))
    .sort((a, b) => (a[1].la || "").localeCompare(b[1].la || "") || (idx.get(a[0]) ?? 1e9) - (idx.get(b[0]) ?? 1e9)).map(([c]) => c);
}
export function libList(data: HzData, st: HzState, L: Lib): string[] {
  if (L === "n") return queue(data, st);
  return learnedList(data, st).filter((c) => st.ch[c].L === L);
}

export function queue(data: HzData, st: HzState): string[] {
  const out: string[] = [], seen = new Set<string>();
  const push = (c: string) => { if (!seen.has(c) && data.chars[c] && (!st.ch[c] || st.ch[c].L === "n")) { seen.add(c); out.push(c); } };
  st.extra.forEach(push);
  for (const c of data.order) if (data.chars[c].l >= START_LESSON) push(c);
  return out;
}

/** Make sure today's 4 new characters are chosen (weekdays only). Returns true if the state changed. */
export function planDay(data: HzData, st: HzState, date: string): boolean {
  if (!isWeekday(date)) return false;
  const day = (st.days[date] ||= {});
  if (day.n) return false;
  const taken = new Set<string>();
  for (const d of weekDays(date)) if (d !== date) for (const c of st.days[d]?.n || []) if (!isLearned(st.ch[c])) taken.add(c);
  day.n = queue(data, st).filter((c) => !taken.has(c)).slice(0, NEW_PER_DAY);
  return true;
}

/** New characters to study on a date: the weekday's 4, or on Sat/Sun the week's unfinished ones (周末补课). */
export function newFor(st: HzState, date: string): { chars: string[]; catchup: boolean } {
  if (isWeekday(date)) return { chars: st.days[date]?.n || [], catchup: false };
  const left: string[] = [];
  for (const d of weekDays(date)) for (const c of st.days[d]?.n || []) if (!isLearned(st.ch[c]) && !left.includes(c)) left.push(c);
  return { chars: left, catchup: true };
}

export function reviewPriority(data: HzData, st: HzState, date: string): string[] {
  return Object.entries(st.ch).filter(([c, s]) => data.chars[c] && (s.L === "f" || (s.L === "r" && s.d <= date)))
    .sort((a, b) => (a[1].L === "f" ? 0 : 1) - (b[1].L === "f" ? 0 : 1) || b[1].m - a[1].m || a[1].d.localeCompare(b[1].d)).map(([c]) => c);
}

/** Pick 3–4 short sentences (~25–35 characters) that cover as many due / weak characters as possible. */
export function pickReview(data: HzData, st: HzState, date: string): string[] {
  const known = new Set(Object.keys(st.ch).filter((c) => isLearned(st.ch[c])));
  const pri = reviewPriority(data, st, date);
  const weight = new Map<string, number>();
  pri.forEach((c, i) => weight.set(c, (st.ch[c].L === "f" ? 3 : 2) + (pri.length - i) / (pri.length + 1)));
  const recent = new Set<string>();
  for (let i = 1; i <= 3; i++) for (const id of st.days[addDays(date, -i)]?.rv?.s || []) recent.add(id);
  const cands = data.sents.map((s) => ({ s, h: hanChars(s.t) }))
    .filter(({ h }) => h.length >= 5 && h.length <= 12)
    .filter(({ h }) => h.every((c) => known.has(c)));
  const chosen: string[] = []; const covered = new Set<string>(); let total = 0;
  while (chosen.length < REVIEW_MAX_SENTS) {
    let best: { id: string; score: number; n: number } | null = null;
    for (const { s, h } of cands) {
      if (chosen.includes(s.id) || total + h.length > REVIEW_MAX_CHARS) continue;
      const uniq = [...new Set(h)].filter((c) => !covered.has(c));
      let sc = 0; for (const c of uniq) sc += weight.get(c) || 0.05;
      sc = sc / Math.sqrt(h.length) - (recent.has(s.id) ? 1 : 0) + (s.g ? 0 : 0.2);
      if (!best || sc > best.score) best = { id: s.id, score: sc, n: h.length };
    }
    if (!best || (best.score <= 0.2 && chosen.length >= 3)) break;
    chosen.push(best.id); total += best.n;
    for (const c of hanChars(data.sents.find((x) => x.id === best!.id)!.t)) covered.add(c);
  }
  return chosen;
}

export function reviewFor(data: HzData, st: HzState, date: string): { s: string[]; done?: string; unknown?: string[] } {
  const day = (st.days[date] ||= {});
  if (!day.rv) day.rv = { s: pickReview(data, st, date) };
  return day.rv;
}

/** Characters to drill in 重点复习 today, 形近字 placed next to each other. */
export function focusList(data: HzData, st: HzState): string[] {
  const f = learnedList(data, st).filter((c) => st.ch[c].L === "f");
  const out: string[] = [];
  for (const c of f) {
    if (out.includes(c)) continue;
    out.push(c);
    for (const o of f) if (!out.includes(o) && (data.chars[c]?.sim.includes(o) || data.chars[o]?.sim.includes(c))) out.push(o);
  }
  return out.slice(0, 12);
}

export function move(st: HzState, c: string, L: Lib, date: string) {
  const s = st.ch[c] || { L: "n", r: 0, d: date, m: 0 };
  if (L === "n") { st.ch[c] = { ...s, L: "n", r: 0, d: date }; st.extra = [c, ...st.extra.filter((x) => x !== c)]; return; }
  st.extra = st.extra.filter((x) => x !== c);
  if (L === "r") st.ch[c] = { ...s, L: "r", r: Math.max(1, Math.min(s.r || 1, 3)), d: addDays(date, 1), la: s.la || date };
  if (L === "f") st.ch[c] = { ...s, L: "f", d: date, m: s.m + 1, la: s.la || date };
  if (L === "m") st.ch[c] = { ...s, L: "m", r: MAX_ROUND, d: addDays(date, 60), la: s.la || date };
}

/** New learning: parent tapped 学会了 on the pink shuffle page. */
export function learned(st: HzState, c: string, date: string) {
  const s = st.ch[c];
  st.extra = st.extra.filter((x) => x !== c);
  st.ch[c] = { L: "r", r: 1, d: addDays(date, 1), m: s?.m || 0, la: date };
}

/** 传声筒 finished: every learned character in today's sentences moves on a round, the ones the parent marked go to 重点复习. */
export function applyReview(data: HzData, st: HzState, date: string, unknown: string[]) {
  const rv = reviewFor(data, st, date);
  const seen = new Set<string>();
  for (const id of rv.s) for (const c of hanChars(data.sents.find((x) => x.id === id)?.t || "")) seen.add(c);
  const unk = new Set(unknown.filter((c) => seen.has(c) || st.ch[c]));
  for (const c of unk) {
    const s = st.ch[c] || { L: "r", r: 1, d: date, m: 0, la: date };
    const m = s.m + 1;
    if (m >= MISS_BACK_TO_NEW && s.L === "f") { st.ch[c] = { ...s, m: 0, L: "n", r: 0 }; st.extra = [c, ...st.extra.filter((x) => x !== c)]; }
    else st.ch[c] = { ...s, L: "f", m, d: date, r: Math.max(1, s.r - 1) };
  }
  for (const c of seen) {
    const s = st.ch[c];
    if (!s || unk.has(c) || s.L !== "r" || s.d > date) continue;
    const r = Math.min(MAX_ROUND, s.r + 1);
    st.ch[c] = { ...s, r, d: addDays(date, INTERVALS[r]) };
  }
  rv.done = new Date().toISOString(); rv.unknown = [...unk];
}

/** Friday mini quiz: 8–10 characters from this week + due ones. */
export function quizFor(data: HzData, st: HzState, date: string): string[] | null {
  if (weekday(date) !== 5 && !st.days[date]?.q) return null;
  const day = (st.days[date] ||= {});
  if (!day.q) {
    const mon = monday(date);
    const week = learnedList(data, st).filter((c) => (st.ch[c].la || "") >= mon && st.ch[c].L !== "m");
    const pri = reviewPriority(data, st, date).filter((c) => !week.includes(c));
    let c = [...week.slice(-8), ...pri].slice(0, 10);
    if (c.length < 8) c = [...c, ...learnedList(data, st).filter((x) => !c.includes(x) && st.ch[x].L === "r").slice(-(8 - c.length))];
    day.q = { c: c.sort(() => Math.random() - 0.5) };
  }
  return day.q.c;
}
export function applyQuiz(st: HzState, date: string, known: string[], unknown: string[]) {
  for (const c of known) { const s = st.ch[c]; if (s && s.L !== "m") { const r = Math.min(MAX_ROUND, s.r + 1); st.ch[c] = { ...s, L: s.L === "n" ? "r" : s.L, r, d: addDays(date, INTERVALS[r]) }; } }
  for (const c of unknown) { const s = st.ch[c] || { L: "r", r: 1, d: date, m: 0, la: date }; st.ch[c] = { ...s, L: "f", m: s.m + 1, d: date }; }
  const day = (st.days[date] ||= {}); if (day.q) day.q.done = new Date().toISOString();
}

/** A weekday earns its star when its new characters are all learned and a review was done that day (or that weekend). */
export function star(st: HzState, d: string): boolean {
  const day = st.days[d];
  // Free-learn mode: the day's planned batch may be refilled with the next characters, so learning also counts
  // when any character was first learned on that date (same rule as newDoneOn).
  const newOk = (!!day?.n?.length && day.n.every((c) => isLearned(st.ch[c]))) || learnedOn(st, d).length > 0;
  if (!newOk) return false;
  const sat = addDays(monday(d), 5), sun = addDays(monday(d), 6);
  const revOk = !!day?.rv?.done || !!st.days[sat]?.rv?.done || !!st.days[sun]?.rv?.done;
  return newOk && revOk;
}
export function weekStars(st: HzState, date: string) {
  // Star strip shows the whole week Mon-Sun: any day (weekends too) earns a star when new chars were learned and review was done.
  const all = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(monday(date), i));
  const days = all.map((d) => ({ d, star: star(st, d), planned: !!st.days[d]?.n?.length || learnedOn(st, d).length > 0 }));
  return { days, sticker: weekDays(date).every((d) => star(st, d)) };
}
export function stickersEarned(st: HzState): number {
  const mons = new Set(Object.keys(st.days).filter(isWeekday).map(monday));
  let n = 0; for (const m of mons) if (weekStars(st, m).sticker) n++;
  return n;
}

/**
 * Current 新学 batch: up to 4 characters nobody has learned yet, kept stable while any of them is still unlearned,
 * refilled from the queue (book order, 退回新学 first) once all of them are learned. Learned characters
 * (复习库 / 重点复习库 / 成就仓) never appear. Not tied to the weekday plan, so more than 4 a day is fine.
 * First run on an old state (no batch yet) starts from today's planned characters that are still unlearned.
 * Mutates st.batch; returns true if it changed.
 */
export function currentBatch(data: HzData, st: HzState, date: string): boolean {
  const before = JSON.stringify(st.batch ?? null);
  const unlearned = (c: string) => !!data.chars[c] && !isLearned(st.ch[c]);
  if (!st.batch) {
    const left = newFor(st, date).chars.filter(unlearned);
    st.batch = left.length ? left : queue(data, st).slice(0, NEW_PER_DAY);
  }
  const keep = st.batch.filter(unlearned);
  st.batch = keep.length ? keep : queue(data, st).slice(0, NEW_PER_DAY);
  return JSON.stringify(st.batch) !== before;
}

/** Characters first learned on a date (la). Books 1–2 were seeded with la = the day before the start. */
export function learnedOn(st: HzState, date: string): string[] {
  return Object.entries(st.ch).filter(([, s]) => s.L !== "n" && s.la === date).map(([c]) => c);
}

/** Did learning happen on this date? Planned characters all learned, or any character learned that day. */
export function newDoneOn(st: HzState, date: string): boolean {
  const planned = newFor(st, date).chars;
  if (planned.length && planned.every((c) => isLearned(st.ch[c]))) return true;
  return learnedOn(st, date).length > 0;
}

/** Home suggestion from the schedule (7:00 新学, 17:00 复习, 19:30 新学+复习, CT). Advice only, never blocks. */
export function suggest(st: HzState, date: string, now = new Date()): { kind: "new" | "review" | "both" | "done"; text: string } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "numeric", hour12: false }).formatToParts(now);
  const h = Number(parts.find((p) => p.type === "hour")?.value || 0) % 24, m = Number(parts.find((p) => p.type === "minute")?.value || 0);
  const mins = h * 60 + m;
  const nd = newDoneOn(st, date), rd = !!st.days[date]?.rv?.done;
  if (nd && rd) return { kind: "done", text: "今天的新学和复习都完成了 ⭐ 想多学几个新字也可以" };
  let want: "new" | "review" | "both" = mins < 17 * 60 ? "new" : mins < 19 * 60 + 30 ? "review" : "both";
  if (!isWeekday(date) && want === "new") want = "both";
  if (want === "both") {
    if (!nd && !rd) return { kind: "both", text: "现在建议：学新字 + 复习" };
    want = nd ? "review" : "new";
  }
  if (want === "new" && nd) want = "review";
  if (want === "review" && rd) want = "new";
  return want === "new" ? { kind: "new", text: "现在建议：学新字" } : { kind: "review", text: "现在建议：复习" };
}
