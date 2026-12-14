import { pinyinOf } from "./pinyin";
// 提词器核心逻辑：分句 + 语音内容模糊匹配（纯函数，无 DOM 依赖，可在 node 里直接测试）

export type Sentence = { text: string; para: number; start: boolean };

const CJK = /[\u3400-\u4dbf\u4e00-\u9fff]/;
const END_CJK = "。！？；…!?;";
const CLOSERS = "”’」』）)\"'】》";

/** 把文案切成句子。保留换行（段落）；中英文标点都处理；过长的句子再按逗号切。 */
export function splitSentences(script: string): Sentence[] {
  const out: Sentence[] = [];
  const lines = script.replace(/\r/g, "").split("\n");
  let para = -1;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    para++;
    const parts: string[] = [];
    let buf = "";
    const chars = Array.from(line);
    for (let i = 0; i < chars.length; i++) {
      const c = chars[i];
      buf += c;
      let end = false;
      if (END_CJK.includes(c)) end = true;
      else if (c === ".") {
        const next = chars[i + 1];
        const prev = chars[i - 1] || "";
        // 英文句号：后面是空格/结尾/引号，且不是小数或缩写（如 3.5、U.S.、Mr.）
        if ((next === undefined || /\s/.test(next) || CLOSERS.includes(next)) && !/\d/.test(prev) && !/(^|\s)(mr|mrs|ms|dr|st|vs|etc|e\.g|i\.e)$/i.test(buf.slice(0, -1))) end = true;
        else if (next === "." ) end = false;
      }
      if (end) {
        // 连续标点和收尾引号并入本句
        while (i + 1 < chars.length && (END_CJK.includes(chars[i + 1]) || chars[i + 1] === "." || CLOSERS.includes(chars[i + 1]))) { buf += chars[++i]; }
        parts.push(buf); buf = "";
      }
    }
    if (buf.trim()) parts.push(buf);
    // 过长的句子按逗号再切
    const pieces: string[] = [];
    for (const p of parts) {
      const cjkLen = (p.match(/[\u3400-\u9fff]/g) || []).length;
      const words = (p.match(/[A-Za-z']+/g) || []).length;
      if (cjkLen > 48 || words > 30) {
        const sub = p.split(/(?<=[，、：,:])\s*/).filter(Boolean);
        let acc = "";
        for (const s of sub) {
          const len = (acc + s).replace(/\s/g, "").length;
          if (acc && len > (cjkLen > words ? 36 : 120)) { pieces.push(acc); acc = s; } else acc += (acc && !CJK.test(s[0]) && !/\s$/.test(acc) ? " " : "") + s;
        }
        if (acc) pieces.push(acc);
      } else pieces.push(p);
    }
    // 极短的碎片并入前一句（同一行内）
    const merged: string[] = [];
    for (const p of pieces) {
      const t = p.trim();
      if (!t) continue;
      const cjkLen = (t.match(/[\u3400-\u9fff]/g) || []).length;
      const words = (t.match(/[A-Za-z']+/g) || []).length;
      const tiny = cjkLen + words > 0 && cjkLen <= 3 && words <= 1 && cjkLen + words <= 3;
      if (tiny && merged.length) merged[merged.length - 1] += (CJK.test(t[0]) ? "" : " ") + t;
      else merged.push(t);
    }
    merged.forEach((t, k) => out.push({ text: t, para, start: k === 0 }));
  }
  return out;
}

/** 按文案判断识别语言：只要有一定量的中文（≥8 个汉字，或汉字数 ≥ 英文单词数的 1/3）就用中文识别 */
export function detectLang(script: string): "zh-CN" | "en-US" {
  const cjk = (script.match(/[\u3400-\u9fff]/g) || []).length;
  const words = (script.match(/[A-Za-z]+/g) || []).length;
  if (cjk === 0) return "en-US";
  return cjk >= 8 || cjk >= words / 3 ? "zh-CN" : "en-US";
}

const STOP = new Set(("a an the and or but if so of to in on at by for with from as is am are was were be been being do does did have has had will would can could should may might must shall that this these those it its i me my we our you your he him his she her they them their there here what which who whom when where why how not no yes than then too very just also about into over out up down off again more most some any all each both few other such only own same s t don ll re ve d m let us like get got one").split(/\s+/));
const CJK_STOP = new Set("的了是在和就也都而及与着或之以于为被把让给对从这那我你他她它们个上下中有不一"); // 单字太常见，不单独当特征

function stem(w: string): string {
  w = w.toLowerCase().replace(/'s$/, "");
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ed")) w = w.slice(0, -2);
  else if (w.length > 4 && w.endsWith("es")) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  else if (w.length > 5 && w.endsWith("ly")) w = w.slice(0, -2);
  if (w.length > 3 && /(.)\1$/.test(w)) w = w.slice(0, -1);
  return w;
}

/** 特征：中文单字（去掉虚词）和相邻字二元组、英文去停用词后的词干。recency=true 时越靠近末尾权重越高（0.35→1） */
export function extract(text: string, recency = false): Map<string, number> {
  const f = new Map<string, number>();
  const len = Math.max(1, text.length);
  const add = (k: string, pos: number) => {
    const w = recency ? 0.35 + 0.65 * (pos / len) : 1;
    if ((f.get(k) || 0) < w) f.set(k, w);
  };
  const re = /[\u3400-\u9fff]+|[A-Za-z][A-Za-z']*|\d+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const r = m[0];
    if (CJK.test(r[0])) {
      const cs = Array.from(r);
      let off = m.index;
      for (let i = 0; i < cs.length; i++) {
        if (!CJK_STOP.has(cs[i])) add("u" + cs[i], off);
        if (i + 1 < cs.length) add("b" + cs[i] + cs[i + 1], off);
        off += cs[i].length;
      }
    } else if (/^\d+$/.test(r)) add("n" + r, m.index);
    else {
      const w = r.toLowerCase();
      if (STOP.has(w) || w.length < 2) continue;
      add("w" + stem(w), m.index);
    }
  }
  return f;
}
export function features(text: string): Set<string> { return new Set(extract(text).keys()); }

/** 取识别文本的末尾一小段（约 32 个单位：中文字=1，英文词=2.5） */
export function tailWindow(text: string, units = 32): string {
  const re = /[\u3400-\u9fff]|[A-Za-z][A-Za-z']*|\d+/g;
  const toks: { i: number; w: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) toks.push({ i: m.index, w: CJK.test(m[0][0]) ? 1 : 2.5 });
  let sum = 0;
  for (let k = toks.length - 1; k >= 0; k--) {
    sum += toks[k].w;
    if (sum >= units) return text.slice(toks[k].i);
  }
  return text;
}


// ---------------- 匹配（v2）----------------
// 思路：把「刚听到的一小段」和每个候选句（本句、本句+下一句）做对齐：
//  - 中文：逐字比较，同字 1 分，同音不同字 0.75 分，用局部对齐（Smith-Waterman）找最佳片段，
//    所以只说了句子的开头、中间或跨两句都能对上；覆盖率 = 对齐得分 / 听到的字数。
//  - 英文：去停用词、取词干后比较单词集合的重合率。
// 分数再按位置加权：优先往后 1~3 句，往回和小幅跳转有惩罚，远处跳转需要高分。

type Tok = { ch: string; py: string; cjk: boolean; w: string };

const CN_DIGIT: Record<string, string> = { "0": "零", "1": "一", "2": "二", "3": "三", "4": "四", "5": "五", "6": "六", "7": "七", "8": "八", "9": "九" };

function tokenize(text: string): Tok[] {
  const out: Tok[] = [];
  const re = /[\u3400-\u9fff]|[A-Za-z][A-Za-z']*|\d/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    let c = m[0];
    if (CN_DIGIT[c]) c = CN_DIGIT[c];
    if (/[\u3400-\u9fff]/.test(c)) out.push({ ch: c, py: pinyinOf(c), cjk: true, w: "" });
    else if (/^\d$/.test(c)) out.push({ ch: c, py: c, cjk: true, w: "" });
    else {
      const lw = c.toLowerCase();
      if (STOP.has(lw) || lw.length < 2) continue;
      out.push({ ch: "", py: "", cjk: false, w: stem(lw) });
    }
  }
  return out;
}

/** 英文单词相似度：完全相同 1；前缀/拼错一点 0.8；辅音骨架相同 0.6 */
function enSim(a: string, b: string): number {
  if (a === b) return 1;
  const n = Math.min(a.length, b.length);
  if (n >= 4 && (a.startsWith(b) || b.startsWith(a))) return 0.8;
  if (n >= 4 && lev(a, b) <= (Math.max(a.length, b.length) >= 7 ? 2 : 1)) return 0.75;
  const sa = skel(a), sb = skel(b);
  if (sa.length >= 2 && sa === sb && n >= 3) return 0.6;
  return 0;
}
function lev(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]; dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = t;
    }
  }
  return dp[b.length];
}
function skel(w: string): string {
  const m: Record<string, string> = { c: "k", q: "k", x: "k", z: "s", g: "k", d: "t", b: "p", v: "f", w: "f" };
  let out = "";
  for (let i = 0; i < w.length; i++) {
    let c = w[i];
    if ("aeiouy".includes(c) && !(i === 0 && c !== "y")) continue;
    if (c === "h" && i > 0) continue;
    c = m[c] || c;
    if (out[out.length - 1] !== c) out += c;
  }
  return out;
}

function sim(a: Tok, b: Tok): number {
  if (a.cjk && b.cjk) {
    if (a.ch === b.ch) return CJK_STOP.has(a.ch) ? 0.6 : 1;
    if (a.py === b.py) return 0.75;
    return -0.6;
  }
  if (!a.cjk && !b.cjk) { const v = enSim(a.w, b.w); return v > 0 ? v : -0.5; }
  return -0.5;
}

/** 局部对齐：heard 与 cand 的最佳连续片段匹配，返回 0..1 的覆盖率 */
function alignScore(heard: Tok[], cand: Tok[]): number {
  const n = heard.length, m = cand.length;
  if (!n || !m) return 0;
  let prev = new Float64Array(m + 1);
  let best = 0;
  let total = 0;
  for (const h of heard) total += h.cjk && CJK_STOP.has(h.ch) ? 0.6 : 1;
  for (let i = 1; i <= n; i++) {
    const cur = new Float64Array(m + 1);
    for (let j = 1; j <= m; j++) {
      const d = prev[j - 1] + sim(heard[i - 1], cand[j - 1]);
      const u = prev[j] - 0.7;
      const l = cur[j - 1] - 0.7;
      const v = Math.max(0, d, u, l);
      cur[j] = v;
      if (v > best) best = v;
    }
    prev = cur;
  }
  return best / (total || 1);
}

/** 词袋覆盖率：听到的内容有多少出现在候选句里（不看顺序），用来兼容换说法 */
function bagScore(heard: Tok[], cand: Tok[]): number {
  if (!heard.length || !cand.length) return 0;
  const used = new Array(cand.length).fill(false);
  let got = 0, total = 0;
  for (const h of heard) {
    const w = h.cjk && CJK_STOP.has(h.ch) ? 0.5 : 1;
    total += w;
    let bi = -1, bs = 0;
    for (let j = 0; j < cand.length; j++) {
      if (used[j]) continue;
      const c = cand[j];
      let v = 0;
      if (h.cjk && c.cjk) v = h.ch === c.ch ? 1 : h.py === c.py ? 0.75 : 0;
      else if (!h.cjk && !c.cjk) v = enSim(h.w, c.w);
      if (v > bs) { bs = v; bi = j; }
    }
    if (bi >= 0) { used[bi] = true; got += w * bs; }
  }
  return got / (total || 1);
}

export type MatchResult = { index: number; score: number; moved: boolean; best: number };

export class Matcher {
  private toks: Tok[][];
  cur = 0;
  private pend = -1;
  private pendN = 0;
  lastScore = 0;
  constructor(public sentences: string[]) {
    this.toks = sentences.map(tokenize);
  }
  reset(i: number) { this.cur = Math.max(0, Math.min(i, this.sentences.length - 1)); this.pend = -1; this.pendN = 0; this.enteredAt = ""; this.advancedFrom = -1; }

  private cand(i: number, span: number): Tok[] {
    let t = this.toks[i] || [];
    for (let k = 1; k < span && i + k < this.toks.length; k++) t = t.concat(this.toks[i + k]);
    return t;
  }

  /** 传入最近识别到的文字（含临时结果），返回当前应在的句子 */
  update(recent: string): MatchResult {
    const stay: MatchResult = { index: this.cur, score: 0, moved: false, best: this.cur };
    const N = this.sentences.length;
    if (!N) return stay;
    const all = tokenize(recent);
    // 取末尾窗口：最多 14 个中文字 / 10 个英文词
    // 末尾窗口约为最近 2~3 秒：中文最多 11 字，英文最多 6 个词；按末尾内容的语言决定长度
    const tail = all.slice(-6);
    const tailCjk = tail.filter((t) => t.cjk).length >= tail.length / 2;
    const win = all.slice(-(tailCjk ? 11 : 6));
    const units = win.reduce((a, t) => a + (t.cjk && CJK_STOP.has(t.ch) ? 0.5 : 1), 0);
    if (win.length < 2 || units < 1.5) return { ...stay };
    type C = { i: number; raw: number; adj: number };
    const cands: C[] = [];
    const lo = Math.max(0, this.cur - 6), hi = Math.min(N - 1, this.cur + 14);
    for (let i = lo; i <= hi; i++) {
      const c1 = this.cand(i, 1), c2 = this.cand(i, 2);
      // 单句分为主；「本句+下一句」只在听到的话正好跨在两句之间时补充，而且下一句自己也要对得上一部分，避免一直粘在上一句
      const single = Math.max(alignScore(win, c1), bagScore(win, c1) * 0.9);
      const nx = i + 1 < N ? this.toks[i + 1] : [];
      const nextSingle = nx.length ? Math.max(alignScore(win, nx), bagScore(win, nx) * 0.9) : 0;
      const pair = Math.max(alignScore(win, c2), bagScore(win, c2) * 0.9) * 0.97;
      const raw = Math.max(single, single >= 0.3 && nextSingle >= 0.3 ? pair : 0);
      const d = i - this.cur;
      let f: number;
      if (d === 0) f = 1.0;
      else if (d >= 1 && d <= 3) f = 1.04;
      else if (d >= 4 && d <= 8) f = 0.92;
      else if (d > 8) f = raw >= 0.75 ? 0.85 : 0; // 远处往后跳要很像
      else if (d >= -2) f = 0.85;
      else f = raw >= 0.7 ? 0.75 : 0; // 往回跳要很像
      cands.push({ i, raw, adj: raw * f });
    }
    cands.sort((a, b) => b.adj - a.adj);
    const top = cands[0];
    this.lastScore = top ? top.raw : 0;
    if (!top || top.adj < 0.42) return { index: this.cur, score: this.lastScore, moved: false, best: top ? top.i : this.cur };
    if (top.i === this.cur) { this.pend = -1; return { index: this.cur, score: top.raw, moved: false, best: top.i }; }
    // 刚主动前进到下一句时，不要因为上一句的尾巴又跳回去
    if (this.advancedFrom >= 0 && top.i === this.advancedFrom && this.cur === this.advancedFrom + 1) return { index: this.cur, score: top.raw, moved: false, best: top.i };
    const curC = cands.find((c) => c.i === this.cur);
    if (curC && top.adj < curC.adj + 0.05) return { index: this.cur, score: top.raw, moved: false, best: top.i };
    const d = top.i - this.cur;
    // 往前 1~3 句：分数够就立刻跳（临时结果一到就动）；把握不大时再多确认一次
    const easy = d >= 1 && d <= 3 && top.raw >= 0.45;
    if (!easy) {
      if (Math.abs(top.i - this.pend) <= 1) this.pendN++; else { this.pend = top.i; this.pendN = 1; }
      const need = top.raw >= 0.7 ? 1 : 2;
      if (this.pendN < need) return { index: this.cur, score: top.raw, moved: false, best: top.i };
    }
    this.pend = -1; this.pendN = 0;
    this.cur = top.i;
    this.enteredAt = recent;
    return { index: top.i, score: top.raw, moved: true, best: top.i };
  }

  /**
   * 当前句已经基本说完、而下一句还没怎么被听到时，主动前进到下一句（提词器显示下一句，等她开口）。
   * 只在刚进入本句之后听到的内容里判断，避免用上一句的尾巴误判。
   */
  maybeAdvance(recent: string): boolean {
    const N = this.sentences.length;
    if (this.cur >= N - 1) return false;
    const fresh = this.freshText(recent);
    const heard = tokenize(fresh);
    if (heard.length < 2) return false;
    const curT = this.toks[this.cur];
    if (!curT.length) return false;
    const cover = Math.max(bagScore(curT, heard), alignScore(heard, curT) * 0.0 + bagScore(curT, heard));
    // 结尾部分也要对上，避免只听到开头就提前跳
    const tail = curT.slice(-Math.min(curT.length, 3));
    const tailCov = Math.max(bagScore(tail, heard), alignScore(tail, heard));
    if (tailCov < 0.6) return false;
    const isEn = sentenceLang(this.sentences[this.cur]) === "en-US";
    const need = isEn ? 0.62 : 0.75; // 英文被中文识别转写得差，门槛放低
    if (cover < need) return false;
    // 下一句如果已经被听到了，交给正常匹配
    const nx = this.toks[this.cur + 1];
    const nextSeen = nx.length ? Math.max(bagScore(heard.slice(-6), nx), alignScore(heard.slice(-6), nx)) : 0;
    if (nextSeen >= 0.5) return false;
    this.cur += 1;
    this.pend = -1; this.pendN = 0;
    this.enteredAt = recent;
    this.advancedFrom = this.cur - 1;
    return true;
  }
  private enteredAt = "";
  private advancedFrom = -1;
  private freshText(recent: string): string {
    if (this.enteredAt && recent.startsWith(this.enteredAt)) return recent.slice(this.enteredAt.length);
    // 识别结果被改写（临时结果修正）时，退回用末尾一段
    return recent.slice(-40);
  }
  /** 进入某句时记录当时的识别文本 */
  mark(recent: string, advanced = false) { this.enteredAt = recent; this.advancedFrom = advanced ? this.cur - 1 : -1; }
}

// ---------------- 中英混合 ----------------
export type Lang = "zh-CN" | "en-US";

/** 句子语言：有一定量汉字（≥2 个，或汉字数不少于英文单词数）算中文，否则英文 */
export function sentenceLang(text: string): Lang {
  const cjk = (text.match(/[\u3400-\u9fff]/g) || []).length;
  const words = (text.match(/[A-Za-z]+/g) || []).length;
  if (cjk === 0) return "en-US";
  return cjk >= 2 || cjk >= words ? "zh-CN" : "en-US";
}

/** 当前句是否「快说完了」：最近听到的内容对得上这一句的结尾部分 */
export function tailDone(sentence: string, recent: string): boolean {
  const st = tokenize(sentence);
  if (!st.length) return false;
  const tail = st.slice(-Math.min(st.length, st.filter((t) => t.cjk).length >= st.length / 2 ? 5 : 3));
  const rec = tokenize(recent);
  if (!rec.length) return false;
  const win = rec.slice(-Math.max(tail.length + 4, 8));
  return Math.max(alignScore(tail, win), bagScore(tail, win) * 0.9) >= 0.7;
}

export type AutoState = {
  lang: Lang;            // 当前识别语言
  langSince: number;     // 当前语言开始时间
  lastSwitch: number;    // 上次切换时间
  probe: null | { back: Lang; until: number }; // 正在试另一种语言
  lastResult: number;    // 最近一次收到识别文字
  lastProgress: number;  // 最近一次匹配前进/得分提高
  bestScore: number;
  heardAny: boolean;
};

export function newAutoState(lang: Lang, now: number): AutoState {
  return { lang, langSince: now, lastSwitch: 0, probe: null, lastResult: now, lastProgress: now, bestScore: 0, heardAny: false };
}

export type AutoInput = {
  now: number;
  curLang: Lang;          // 当前句的语言
  nextLang: Lang | null;  // 下一句的语言
  curDone: boolean;       // 当前句快说完
  moved: boolean;         // 这次有没有跳句（手动跳也算）
  gotText: boolean;       // 这次有没有收到识别文字
  score: number;
};

/**
 * 自动语言决策。返回要切换到的语言，或 null。
 * 规则：跳到另一种语言的句子 → 立刻跟过去；当前句快说完且下一句是另一种语言 → 提前切；
 * 5.5 秒没有进展（有文字但对不上，或一直没文字）→ 试另一种语言 4.5 秒，对上了就留下，否则切回。
 * 两次切换至少间隔 1.5 秒。
 */
export function autoDecide(s: AutoState, e: AutoInput): Lang | null {
  const other = (l: Lang): Lang => (l === "zh-CN" ? "en-US" : "zh-CN");
  if (e.gotText) { s.lastResult = e.now; s.heardAny = true; }
  if (e.moved || e.score > s.bestScore + 0.08 || (e.gotText && e.score >= 0.5)) { s.lastProgress = e.now; s.bestScore = Math.max(s.bestScore, e.score); }
  if (e.moved) s.bestScore = e.score;
  const canSwitch = e.now - s.lastSwitch >= 1500;
  const go = (l: Lang) => { s.lang = l; s.langSince = e.now; s.lastSwitch = e.now; s.lastProgress = e.now; s.lastResult = e.now; s.bestScore = 0; return l; };

  // 试另一种语言期间
  if (s.probe) {
    if (e.moved || (e.gotText && e.score >= 0.5 && s.lang === e.curLang)) { s.probe = null; return null; } // 对上了，留下
    if (e.now >= s.probe.until) { const back = s.probe.back; s.probe = null; if (back !== s.lang && canSwitch) return go(back); }
    return null;
  }
  // 跳到了另一种语言的句子
  if (s.lang !== e.curLang && e.moved && canSwitch) return go(e.curLang);
  // 当前句快说完，下一句是另一种语言：提前切
  if (e.curDone && e.nextLang && e.nextLang !== s.lang && s.lang === e.curLang && canSwitch) return go(e.nextLang);
  // 兜底：一段时间没进展
  const stalled = e.now - s.lastProgress >= 5500 && e.now - s.langSince >= 5500;
  if (stalled && canSwitch && s.lang === e.curLang) {
    const target = e.nextLang && e.nextLang !== s.lang ? e.nextLang : other(s.lang);
    s.probe = { back: s.lang, until: e.now + 4500 };
    return go(target);
  }
  if (stalled && canSwitch && s.lang !== e.curLang) return go(e.curLang);
  return null;
}
