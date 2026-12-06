import pollitos from "@/content/xiyu/los-pollitos-dicen.json";
import vaca from "@/content/xiyu/la-vaca-lola.json";

export type XyWord = { ipa: string; say: string; zh: string; pos: string; use: string; cmp: string };
export type XyLesson = {
  slug: string; title: string; titleZh: string; level: string; about: string;
  source: { youtubeId: string; videoTitle: string; channel: string };
  sungNote?: string;
  lines: { es: string; zh: string; sung?: { start: number; end: number }[] }[];
  words: Record<string, XyWord>;
  vocab: { title: string; note?: string; items: { es: string; zh: string; extra?: boolean }[] }[];
  tips: { title: string; body: string; cmp: string; ex?: string[] }[];
};

/** Add new songs / lessons here (content/xiyu/<slug>.json + `python scripts/xiyu/gen_audio.py content/xiyu/<slug>.json`). */
export const LESSONS: XyLesson[] = [pollitos as XyLesson, vaca as XyLesson];

export const getLesson = (slug: string) => LESSONS.find((l) => l.slug === slug);

/** Same slug rule as scripts/xiyu/gen_audio.py — keep in sync. */
export function xySlug(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}
export const WORD_RE = /([A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+)/;
