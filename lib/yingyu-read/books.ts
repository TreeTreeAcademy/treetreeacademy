import pete from "@/content/yingyu-read/pete-the-cat.json";

export type EnWordInfo = {
  ipa: string;
  say: string;
  zh: string;
  pos: string;
  use: string;
  cmp: string;
};

export type EnBook = {
  slug: string;
  title: string;
  titleZh: string;
  kind?: string;
  level: string;
  about: string;
  lines: { en: string; zh: string }[];
  words: Record<string, EnWordInfo>;
  vocab: {
    title: string;
    note?: string;
    items: { en: string; zh: string; extra?: boolean }[];
  }[];
  tips: { title: string; body: string; cmp: string; ex?: string[] }[];
};

export const EN_BOOKS: EnBook[] = [pete as EnBook];

export const getEnBook = (slug: string) => EN_BOOKS.find((b) => b.slug === slug);

export function enSlug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export const EN_WORD_RE = /([A-Za-z]+(?:'[A-Za-z]+)?(?:-[A-Za-z]+)?)/;
