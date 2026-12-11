// 汉字认读 shared types (no content here — the data itself is encrypted under private/hanzi/).
export type HzChar = {
  py: string;      // pinyin as taught in the book (tone marks)
  l: number;       // overall lesson number (book 1 lesson 1 = 1)
  b: number;       // book (册)
  note: string;    // parent note: how to explain / remember it
  hom: string;     // near-sound distractor
  sim: string[];   // shape-similar chars (形近字)
  tip?: string;    // the book's own teaching tip (教学法), when printed
};
export type HzSent = { id: string; t: string; l: number; g?: 1 };
export type HzData = {
  v: number; voice: string; built: string;
  chars: Record<string, HzChar>;
  order: string[];                                   // every character in book order
  lessons: { n: number; b: number; chars: string[]; story?: string }[];
  words: Record<string, number>;                     // word -> lesson where it appears
  sents: HzSent[];                                   // short readable sentences (book first; g=1 generated)
  clips: Record<string, number>;                     // "c:字" | "w:词语" | "s:<id>" -> clip index
  table: [number, number, number][];                 // clip index -> [pack, offset, length]
  packs: string[];
  mascots: [number, number, number][];               // 10 station pictures (jpeg)
};
export type Lib = "n" | "r" | "f" | "m"; // 新学库 / 复习库 / 重点复习库 / 成就仓
export type CharState = { L: Lib; r: number; d: string; m: number; la?: string };
export type DayRec = { n?: string[]; rv?: { s: string[]; done?: string; unknown?: string[] }; q?: { c: string[]; done?: string } };
export type HzState = {
  v: 1; start: string;
  ch: Record<string, CharState>;
  extra: string[];                 // chars sent back to 新学 (front of the queue)
  notes: Record<string, string>;   // parent's own notes per char
  days: Record<string, DayRec>;
  batch?: string[];                // current 新学 batch (only unlearned chars are shown; refilled from the queue)
};
