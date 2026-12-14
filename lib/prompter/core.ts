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

/** 按文案主要文字判断识别语言 */
export function detectLang(script: string): "zh-CN" | "en-US" {
  const cjk = (script.match(/[\u3400-\u9fff]/g) || []).length;
  const words = (script.match(/[A-Za-z]+/g) || []).length;
  return cjk >= words * 0.8 ? "zh-CN" : "en-US";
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

export type MatchResult = { index: number; score: number; moved: boolean };

export class Matcher {
  private post = new Map<string, number[]>();
  private idf = new Map<string, number>();
  private norm: number[] = [];
  private nfeat: number[] = [];
  cur = 0;
  private pend = -1;
  private pendN = 0;
  constructor(public sentences: string[]) {
    const N = sentences.length;
    const fs = sentences.map(features);
    const df = new Map<string, number>();
    fs.forEach((s) => s.forEach((f) => df.set(f, (df.get(f) || 0) + 1)));
    df.forEach((d, f) => this.idf.set(f, Math.log(1 + (N + 1) / d)));
    fs.forEach((s, i) => {
      let n = 0;
      s.forEach((f) => {
        const w = this.idf.get(f)!;
        n += w * w;
        let p = this.post.get(f);
        if (!p) this.post.set(f, (p = []));
        p.push(i);
      });
      this.norm[i] = Math.sqrt(n) || 1;
      this.nfeat[i] = s.size;
    });
  }
  reset(i: number) { this.cur = Math.max(0, Math.min(i, this.sentences.length - 1)); this.pend = -1; this.pendN = 0; }

  /** 传入最近识别到的文字，返回当前应在的句子 */
  update(recent: string): MatchResult {
    const stay = { index: this.cur, score: 0, moved: false };
    if (!this.sentences.length) return stay;
    const win = extract(tailWindow(recent), true);
    if (win.size < 2) return stay;
    const acc = new Map<number, { dot: number; n: number }>();
    let wn = 0;
    win.forEach((rw, f) => {
      const idf = this.idf.get(f);
      if (idf === undefined) { wn += rw * rw; return; } // 稿子里没有的词也算进分母（略惩罚）
      wn += rw * rw * idf * idf;
      for (const i of this.post.get(f)!) {
        const a = acc.get(i) || { dot: 0, n: 0 };
        a.dot += rw * idf * idf; a.n++;
        acc.set(i, a);
      }
    });
    wn = Math.sqrt(wn) || 1;
    let best = -1, bestAdj = 0, bestRaw = 0, curAdj = 0;
    acc.forEach((a, i) => {
      if (a.n < 2 && this.nfeat[i] > 2) return;
      const raw = a.dot / (wn * this.norm[i]);
      const d = i - this.cur;
      let adj: number;
      if (d >= 0 && d <= 8) adj = raw * (d >= 1 && d <= 3 ? 1.06 : 1 - 0.02 * d);
      else if (d < 0) adj = raw * (d >= -2 ? 0.88 : 0.78);
      else { if (raw < 0.45) return; adj = raw * 0.75; } // 远处跳转需要高置信度
      if (i === this.cur) curAdj = adj;
      if (adj > bestAdj) { bestAdj = adj; best = i; bestRaw = raw; }
    });
    if (best < 0 || bestAdj < 0.2) return stay;
    if (best === this.cur || bestAdj < curAdj + 0.04) { this.pend = -1; return { index: this.cur, score: bestRaw, moved: false }; }
    const d = best - this.cur;
    const easy = d >= 1 && d <= 3;
    if (!easy && bestRaw < 0.6) { // 大跳转/回退：连续两次确认才动
      if (Math.abs(best - this.pend) <= 1) this.pendN++; else { this.pend = best; this.pendN = 1; }
      if (this.pendN < 2) return { index: this.cur, score: bestRaw, moved: false };
    }
    this.pend = -1; this.pendN = 0;
    this.cur = best;
    return { index: best, score: bestRaw, moved: true };
  }
}
