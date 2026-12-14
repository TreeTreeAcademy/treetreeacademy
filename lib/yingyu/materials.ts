// 口语助教 · 跟读素材 (shadowing materials): public scripts with sentence-timed audio. Content lives in lib/yingyu/materials/<id>.json
import stopCallingShy from "./materials/stop-calling-shy.json";

export type YyMatPart = { part: number; offset: number; end: number; labelZh: string; labelEn: string };
export type YyMatSentence = { part: number; para: number; lang: "en" | "zh"; start: number; text: string };
export type YyMaterial = {
  id: string; title: string; titleZh: string; series: string; audio: string; speed: number; total: number;
  parts: YyMatPart[]; sentences: YyMatSentence[];
};

export const YY_MATERIALS: YyMaterial[] = [stopCallingShy as YyMaterial];
export const getMaterial = (id: string) => YY_MATERIALS.find((m) => m.id === id);
