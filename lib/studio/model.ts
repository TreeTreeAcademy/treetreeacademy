// 自媒体工作台：数据模型 + 合并（多设备同步，按条目 updatedAt 取最新；删除用墓碑）
export const STAGES = ["灵感", "调研话题", "写稿", "待拍", "已拍", "剪辑", "已发布"] as const;
export type Stage = (typeof STAGES)[number];
export const PILLARS = ["看懂地图", "设计环境", "陪伴成长", "走向传承"] as const;
export const PLATFORMS = [
  { k: "yt", n: "YouTube", c: "#ff0000", s: "YT" },
  { k: "sph", n: "视频号", c: "#fa9d3b", s: "视" },
  { k: "xhs", n: "小红书", c: "#ff2442", s: "红" },
  { k: "ig", n: "Instagram", c: "#d62976", s: "IG" },
  { k: "fb", n: "Facebook", c: "#1877f2", s: "f" },
] as const;
export type PlatKey = (typeof PLATFORMS)[number]["k"];
export const METRICS = [
  { k: "views", n: "播放" },
  { k: "likes", n: "点赞" },
  { k: "comments", n: "评论" },
  { k: "shares", n: "转发/收藏" },
  { k: "followers", n: "涨粉" },
] as const;
export type MetricKey = (typeof METRICS)[number]["k"];
export const NOTE_TAGS = ["所思", "所学", "所想"] as const;
export const PRODUCT_TYPES = ["免费引流", "付费"] as const;
export const PRODUCT_STATUS = ["构思", "制作中", "已上线", "暂停"] as const;
export const ASSET_BLOCKS = [
  { k: "persona", n: "用户画像", i: "👩‍👧", h: "我在跟谁说话？她们的处境、卡点、最想要的结果。" },
  { k: "principles", n: "表达原则", i: "🧭", h: "我怎么说话：语气、不说什么、每条视频坚持的规则。" },
  { k: "quotes", n: "金句库", i: "✨", h: "一行一句，拍视频、写标题时随手取用。" },
  { k: "brand", n: "品牌素材/链接", i: "🎨", h: "Logo、配色、封面模板、常用链接（网址会自动变成可点的按钮）。" },
  { k: "templates", n: "模板", i: "🧩", h: "脚本结构、开头钩子、结尾 CTA、简介模板……" },
] as const;

type Base = { id: string; createdAt: number; updatedAt: number; deleted?: boolean };
export type Script = Base & { title: string; pillar: string; ep: string; body: string; stage: Stage; noteId?: string; research?: string; bodyEn?: string };
export type PlatData = { on: boolean; url: string } & Record<MetricKey, number | null>;
export type Pub = Base & { title: string; scriptId: string; productId: string; date: string; plats: Partial<Record<PlatKey, PlatData>>; good: string; next: string };
export type Note = Base & { tag: string; text: string; scriptId?: string };
export type Month = { m: string; leads: number | null; sales: number | null; revenue: number | null; note: string };
export type Product = Base & { name: string; type: string; price: number | null; status: string; link: string; desc: string; scriptIds: string[]; months: Month[]; notes: string };
export type Txt = { text: string; updatedAt: number };
export type Check = { items: { id: string; t: string; done: boolean }[]; updatedAt: number };
export type Data = {
  v: 1;
  focus: Txt;
  checklist: Check;
  assets: Record<string, Txt>;
  scripts: Script[];
  pubs: Pub[];
  notes: Note[];
  products: Product[];
};

export const DEFAULT_CHECK = [
  "标题 + 封面定稿",
  "字幕检查一遍（错字、中英文）",
  "简介 + 标签 + 话题",
  "结尾 / 置顶评论放 7天启动包 链接",
  "YouTube 发布",
  "视频号 发布",
  "小红书 发布",
  "Instagram 发布",
  "Facebook 发布",
  "在「发布与数据」里记下各平台链接",
];

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export function emptyData(): Data {
  return {
    v: 1,
    focus: { text: "", updatedAt: 0 },
    checklist: { items: DEFAULT_CHECK.map((t, i) => ({ id: "c" + i, t, done: false })), updatedAt: 0 },
    assets: {},
    scripts: [],
    pubs: [],
    notes: [],
    products: [],
  };
}

const arr = <T,>(x: unknown): T[] => (Array.isArray(x) ? (x as T[]).filter((i) => i && typeof i === "object" && typeof (i as unknown as Base).id === "string") : []);
const txt = (x: unknown): Txt => {
  const o = x as Txt;
  return o && typeof o === "object" && typeof o.text === "string" ? { text: o.text, updatedAt: Number(o.updatedAt) || 0 } : { text: "", updatedAt: 0 };
};

export function normalize(x: unknown): Data {
  const d = emptyData();
  if (!x || typeof x !== "object") return d;
  const o = x as Partial<Data>;
  d.focus = txt(o.focus);
  if (o.checklist && Array.isArray(o.checklist.items)) d.checklist = { items: o.checklist.items.filter((i) => i && typeof i.t === "string"), updatedAt: Number(o.checklist.updatedAt) || 0 };
  if (o.assets && typeof o.assets === "object") for (const [k, v] of Object.entries(o.assets)) d.assets[k] = txt(v);
  d.scripts = arr<Script>(o.scripts);
  d.pubs = arr<Pub>(o.pubs);
  d.notes = arr<Note>(o.notes);
  d.products = arr<Product>(o.products);
  return d;
}

function mergeList<T extends Base>(a: T[], b: T[]): T[] {
  const m = new Map<string, T>();
  for (const i of a) m.set(i.id, i);
  for (const i of b) {
    const c = m.get(i.id);
    if (!c || (i.updatedAt || 0) >= (c.updatedAt || 0)) m.set(i.id, i);
  }
  const cutoff = Date.now() - 90 * 864e5; // 墓碑保留 90 天
  return [...m.values()].filter((i) => !(i.deleted && i.updatedAt < cutoff)).sort((x, y) => (x.createdAt || 0) - (y.createdAt || 0));
}
const newer = <T extends { updatedAt: number }>(a: T, b: T) => ((b.updatedAt || 0) >= (a.updatedAt || 0) ? b : a);

/** b 更新（或同时）时以 b 为准 */
export function merge(aIn: unknown, bIn: unknown): Data {
  const a = normalize(aIn), b = normalize(bIn);
  const assets: Record<string, Txt> = { ...a.assets };
  for (const [k, v] of Object.entries(b.assets)) assets[k] = assets[k] ? newer(assets[k], v) : v;
  return {
    v: 1,
    focus: newer(a.focus, b.focus),
    checklist: newer(a.checklist, b.checklist),
    assets,
    scripts: mergeList(a.scripts, b.scripts),
    pubs: mergeList(a.pubs, b.pubs),
    notes: mergeList(a.notes, b.notes),
    products: mergeList(a.products, b.products),
  };
}

export const live = <T extends Base>(l: T[]) => l.filter((i) => !i.deleted);
export const n0 = (v: number | null | undefined) => (typeof v === "number" && isFinite(v) ? v : 0);
export function pubTotal(p: Pub, k: MetricKey) {
  let s = 0;
  for (const pl of PLATFORMS) { const d = p.plats[pl.k]; if (d && d.on) s += n0(d[k]); }
  return s;
}
export function fmt(n: number) {
  if (n >= 1e8) return (n / 1e8).toFixed(1).replace(/\.0$/, "") + "亿";
  if (n >= 1e4) return (n / 1e4).toFixed(1).replace(/\.0$/, "") + "万";
  return String(Math.round(n));
}
export const usd = (n: number) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
