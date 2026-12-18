import pete from "@/content/en-chinese/pete-the-cat.json";

export type ZhCharInfo = {
  py: string;
  tone: number; // 0 = neutral, 1..4 = tones 1..4
  en: string;
  pos: string;
  say: string;
  tip: string;
  poly?: string;
};

export type ZhBook = {
  slug: string;
  title: string;
  titleZh: string;
  kind?: string;
  level: string;
  about: string;
  lines: { zh: string; en: string }[];
  chars: Record<string, ZhCharInfo>;
  vocab: {
    title: string;
    note?: string;
    items: { id: string; zh: string; py: string; en: string }[];
  }[];
  tips: { title: string; body: string; cmp: string; ex?: string[] }[];
};

export const ZH_BOOKS: ZhBook[] = [pete as ZhBook];

export const getZhBook = (slug: string) => ZH_BOOKS.find((b) => b.slug === slug);

export function zhCharId(ch: string): string {
  const cp = ch.codePointAt(0);
  return "c-" + (cp ? cp.toString(16).padStart(4, "0") : "0000");
}

export const CJK_RE = /([\u4e00-\u9fff])/;
