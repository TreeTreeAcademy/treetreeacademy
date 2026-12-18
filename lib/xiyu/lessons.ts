import pollitos from "@/content/xiyu/los-pollitos-dicen.json";
import vaca from "@/content/xiyu/la-vaca-lola.json";
import cachito from "@/content/xiyu/cachito.json";
import pete from "@/content/xiyu/pete-the-cat.json";

export type XyWord = { ipa: string; say: string; zh: string; pos: string; use: string; cmp: string };
export type XyLesson = {
  slug: string; title: string; titleZh: string; level: string; about: string;
  /** Badge on the index card; defaults to 儿歌. */
  kind?: string;
  /** YouTube source for songs. Omitted for picture books read with pre-generated audio. */
  source?: { youtubeId: string; videoTitle: string; channel: string };
  sungNote?: string;
  lines: { es: string; zh: string; sung?: { start: number; end: number }[] }[];
  words: Record<string, XyWord>;
  vocab: { title: string; note?: string; items: { es: string; zh: string; extra?: boolean }[] }[];
  tips: { title: string; body: string; cmp: string; ex?: string[] }[];
};

/** Add new songs / lessons here (content/xiyu/<slug>.json + `python scripts/xiyu/gen_audio.py content/xiyu/<slug>.json`). */
export const LESSONS: XyLesson[] = [pollitos as XyLesson, vaca as XyLesson, cachito as XyLesson, pete as XyLesson];

export const getLesson = (slug: string) => LESSONS.find((l) => l.slug === slug);

/** Same slug rule as scripts/xiyu/gen_audio.py — keep in sync. */
const TILDE_PAIRS = new Set(["qué", "tú"]); // would clash with que / tu once accents are stripped; keep in sync with scripts/xiyu/gen_audio.py
export function xySlug(s: string): string {
  if (TILDE_PAIRS.has(s.toLowerCase())) return xySlug(s.normalize("NFD").replace(/[\u0300-\u036f]/g, "")) + "-tilde";
  return s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}
export const WORD_RE = /([A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+)/;
