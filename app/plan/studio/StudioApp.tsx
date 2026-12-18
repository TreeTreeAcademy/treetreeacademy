"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ASSET_BLOCKS, METRICS, NOTE_TAGS, PILLARS, PLATFORMS, PRODUCT_STATUS, PRODUCT_TYPES, STAGES,
  emptyData, fmt, live, merge, n0, normalize, pubTotal, uid, usd,
  type Data, type MetricKey, type Month, type Note, type PlatData, type PlatKey, type Product, type Pub, type Script, type Stage,
} from "@/lib/studio/model";
import "./studio.css";

type Tab = "today" | "board" | "pubs" | "notes" | "assets" | "products";
type ListKey = "scripts" | "pubs" | "notes" | "products";
type Save = "loading" | "saved" | "saving" | "offline" | "error" | "auth";
const CACHE = "studio.cache.v1";
const PROMPTER_KEY = "ttp.v1";

const NAV: { k: Tab; i: string; n: string; s: string; g: string }[] = [
  { k: "today", i: "🏠", n: "今天", s: "今天", g: "内容创作系统" },
  { k: "board", i: "📋", n: "脚本看板", s: "脚本", g: "内容创作系统" },
  { k: "pubs", i: "📊", n: "发布与数据", s: "数据", g: "内容创作系统" },
  { k: "notes", i: "💭", n: "我的思学想", s: "思学想", g: "我的资产" },
  { k: "assets", i: "🗂️", n: "我的资产", s: "资产", g: "我的资产" },
  { k: "products", i: "🎁", n: "产品与收入", s: "产品", g: "产品与收入" },
];
const PILLAR_COLOR: Record<string, string> = { 看懂地图: "#028a41", 设计环境: "#2b7bb9", 陪伴成长: "#e08a00", 走向传承: "#8a4fbf" };
const TAG_COLOR: Record<string, string> = { 所思: "#2b7bb9", 所学: "#028a41", 所想: "#e08a00" };
const STATUS_COLOR: Record<string, string> = { 构思: "#8a8a8a", 制作中: "#e08a00", 已上线: "#028a41", 暂停: "#b3412e" };
const STAGE_ICON: Record<string, string> = { 灵感: "💡", 调研话题: "🔎", 写稿: "✍️", 待拍: "🎬", 已拍: "📹", 剪辑: "✂️", 已发布: "🚀" };

const today = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
const thisMonth = () => today().slice(0, 7);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const chars = (s: string) => s.replace(/\s/g, "").length;
const mins = (s: string) => { const c = chars(s); return c ? Math.max(0.5, Math.round((c / 220) * 2) / 2) : 0; };
const words = (s: string) => (s.trim().match(/[A-Za-z0-9][A-Za-z0-9'’\-]*/g) || []).length;
const minsEn = (s: string) => { const w = words(s); return w ? Math.max(0.5, Math.round((w / 140) * 2) / 2) : 0; };
const hasZh = (s: Script) => !!s.body.trim();
const hasEn = (s: Script) => !!(s.bodyEn || "").trim();
const numOrNull = (v: string) => { const t = v.replace(/[,，\s$]/g, ""); if (!t) return null; const n = Number(t); return isFinite(n) ? n : null; };
const urls = (s: string) => Array.from(new Set(s.match(/https?:\/\/[^\s，。、）)]+/g) || []));
const short = (u: string) => u.replace(/^https?:\/\/(www\.)?/, "").slice(0, 40);
const when = (t: number) => { const d = new Date(t); return (d.getMonth() + 1) + "/" + d.getDate() + " " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); };

async function api(method: "GET" | "PUT", body?: unknown): Promise<{ status: number; data?: Data }> {
  let last = 0;
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch("/api/studio", { method, cache: "no-store", headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
      last = r.status;
      if (r.status === 401) return { status: 401 };
      if (r.ok) { const j = await r.json(); return { status: 200, data: normalize(j.data) }; }
      if (r.status === 400 || r.status === 413) return { status: r.status };
    } catch { last = 0; }
    await sleep(400 * (i + 1) * (i + 1));
  }
  return { status: last };
}

// lang: 中文脚本 -> 提词器语言「中」(zh-CN)；英文脚本 -> 「EN」(en-US)。其他提词器设置保持不变。
export function openInPrompter(text: string, lang: "zh" | "en" = "zh") {
  try {
    const raw = localStorage.getItem(PROMPTER_KEY);
    const o = raw ? JSON.parse(raw) : {};
    if (typeof o.script === "string" && o.script.trim() && o.script !== text && !confirm("提词器里现在有另一份文案，会被这份脚本替换。继续吗？")) return;
    const st = { ...(o.st && typeof o.st === "object" ? o.st : {}), lang: lang === "en" ? "en-US" : "zh-CN" };
    localStorage.setItem(PROMPTER_KEY, JSON.stringify({ ...o, script: text, st, cur: 0 }));
  } catch { /* ignore */ }
  location.href = "/plan/prompter";
}

export default function StudioApp() {
  const [data, setData] = useState<Data>(emptyData);
  const [save, setSave] = useState<Save>("loading");
  const [savedAt, setSavedAt] = useState(0);
  const [tab, setTabState] = useState<Tab>("today");
  const [editScript, setEditScript] = useState<string | null>(null);
  const [editPub, setEditPub] = useState<string | null>(null);
  const [editProduct, setEditProduct] = useState<string | null>(null);
  const [checklist, setChecklist] = useState(false);
  const [boardStage, setBoardStage] = useState<Stage>("写稿");
  const dataRef = useRef(data);
  const seq = useRef(0); // 本地编辑序号
  const sentSeq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busy = useRef(false);
  const ready = useRef(false);
  const mainRef = useRef<HTMLDivElement>(null);

  const setTab = (t: Tab) => { setTabState(t); try { history.replaceState(null, "", "#" + t); } catch { /* */ } mainRef.current?.scrollTo(0, 0); };

  const persistLocal = (d: Data, dirty: boolean) => { try { localStorage.setItem(CACHE, JSON.stringify({ d, dirty })); } catch { /* */ } };

  const flush = useCallback(async () => {
    if (busy.current || !ready.current) return;
    if (sentSeq.current >= seq.current) return;
    busy.current = true;
    const mySeq = seq.current;
    setSave("saving");
    const r = await api("PUT", { data: dataRef.current });
    busy.current = false;
    if (r.status === 200 && r.data) {
      sentSeq.current = mySeq;
      const m = merge(r.data, dataRef.current);
      dataRef.current = m; setData(m);
      const clean = seq.current === mySeq;
      persistLocal(m, !clean);
      if (clean) { setSave("saved"); setSavedAt(Date.now()); } else flush();
    } else if (r.status === 401) setSave("auth");
    else setSave(r.status === 0 ? "offline" : "error");
  }, []);

  const schedule = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, 800);
  }, [flush]);

  const update = useCallback((fn: (d: Data) => Data) => {
    const n = fn(dataRef.current);
    dataRef.current = n; setData(n);
    seq.current++;
    persistLocal(n, true);
    setSave((s) => (s === "auth" ? s : "saving"));
    schedule();
  }, [schedule]);

  const pull = useCallback(async () => {
    if (busy.current) return;
    const r = await api("GET");
    if (r.status === 200 && r.data) {
      const m = merge(r.data, dataRef.current);
      dataRef.current = m; setData(m);
      ready.current = true;
      if (seq.current > sentSeq.current) flush();
      else { persistLocal(m, false); setSave("saved"); setSavedAt((t) => t || Date.now()); }
    } else if (r.status === 401) setSave("auth");
    else { ready.current = true; setSave(r.status === 0 ? "offline" : "error"); }
  }, [flush]);

  useEffect(() => {
    const h = location.hash.slice(1) as Tab;
    if (NAV.some((n) => n.k === h)) setTabState(h);
    try {
      const raw = localStorage.getItem(CACHE);
      if (raw) {
        const o = JSON.parse(raw);
        const d = normalize(o.d);
        dataRef.current = d; setData(d);
        if (o.dirty) seq.current = 1;
      }
    } catch { /* */ }
    pull();
    const onVis = () => { if (document.visibilityState === "visible") pull(); };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("online", flush);
    const iv = setInterval(() => { if (document.visibilityState === "visible") pull(); }, 120000);
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("visibilitychange", onVis); window.removeEventListener("online", flush); clearInterval(iv); document.body.style.overflow = ""; };
  }, [pull, flush]);

  // ---------- 通用操作 ----------
  const put = useCallback(<K extends ListKey>(k: K, item: Data[K][number]) => {
    update((d) => {
      const list = d[k] as Data[K][number][];
      const now = Date.now();
      const it = { ...item, updatedAt: now } as Data[K][number];
      const i = list.findIndex((x) => x.id === it.id);
      const nl = i >= 0 ? list.map((x, j) => (j === i ? it : x)) : [...list, it];
      return { ...d, [k]: nl };
    });
  }, [update]);
  const del = useCallback((k: ListKey, id: string) => {
    update((d) => ({ ...d, [k]: (d[k] as { id: string }[]).map((x) => (x.id === id ? { ...x, deleted: true, updatedAt: Date.now() } : x)) }));
  }, [update]);

  const scripts = useMemo(() => live(data.scripts), [data.scripts]);
  const pubs = useMemo(() => live(data.pubs).sort((a, b) => (b.date || "").localeCompare(a.date || "") || b.createdAt - a.createdAt), [data.pubs]);
  const notes = useMemo(() => live(data.notes).sort((a, b) => b.createdAt - a.createdAt), [data.notes]);
  const products = useMemo(() => live(data.products), [data.products]);

  const newScript = (p: Partial<Script> = {}) => {
    const now = Date.now();
    const s: Script = { id: uid(), createdAt: now, updatedAt: now, title: "", pillar: "", ep: "", body: "", stage: "写稿", ...p };
    put("scripts", s);
    setEditScript(s.id);
    return s;
  };
  const newPub = (p: Partial<Pub> = {}) => {
    const now = Date.now();
    const x: Pub = { id: uid(), createdAt: now, updatedAt: now, title: "", scriptId: "", productId: "", date: today(), plats: {}, good: "", next: "", ...p };
    put("pubs", x);
    setEditPub(x.id);
  };
  const newProduct = (p: Partial<Product> = {}) => {
    const now = Date.now();
    const x: Product = { id: uid(), createdAt: now, updatedAt: now, name: "", type: "付费", price: null, status: "构思", link: "", desc: "", scriptIds: [], months: [], notes: "", ...p };
    put("products", x);
    setEditProduct(x.id);
  };

  const ctx: Ctx = { data, update, put, del, scripts, pubs, notes, products, setTab, setEditScript, setEditPub, setEditProduct, newScript, newPub, newProduct, setChecklist, boardStage, setBoardStage };

  const saveLabel = save === "loading" ? "同步中…" : save === "saving" ? "保存中…" : save === "saved" ? "✓ 已保存" + (savedAt ? " " + when(savedAt).split(" ")[1] : "") : save === "offline" ? "⚠ 没网络，已存在本机，联网后自动同步" : save === "auth" ? "登录已过期" : "⚠ 保存失败，稍后自动重试";

  const sScript = editScript ? data.scripts.find((s) => s.id === editScript && !s.deleted) : undefined;
  const sPub = editPub ? data.pubs.find((s) => s.id === editPub && !s.deleted) : undefined;
  const sProduct = editProduct ? data.products.find((s) => s.id === editProduct && !s.deleted) : undefined;
  const groups = Array.from(new Set(NAV.map((n) => n.g)));

  return (
    <div className="st-root">
      <aside className="st-side">
        <div className="st-brand"><span className="st-logo">🌳</span><div><b>晶晶的工作台</b><small>系统 &gt; 坚持 · 少而好</small></div></div>
        {groups.map((g) => (
          <div key={g} className="st-group">
            <div className="st-gname">{g}</div>
            {NAV.filter((n) => n.g === g).map((n) => (
              <button key={n.k} className={"st-nav" + (tab === n.k ? " on" : "")} onClick={() => setTab(n.k)}><span>{n.i}</span>{n.n}</button>
            ))}
          </div>
        ))}
        <div className="st-group">
          <div className="st-gname">工具</div>
          <a className="st-nav" href="/plan/prompter"><span>🎤</span>提词器</a>
          <a className="st-nav" href="/plan/messages"><span>✉️</span>留言</a>
        </div>
        <div className={"st-save s-" + save}>{saveLabel}</div>
      </aside>

      <div className="st-body">
        <header className="st-top">
          <b>{NAV.find((n) => n.k === tab)?.i} {NAV.find((n) => n.k === tab)?.n}</b>
          <span className={"st-save s-" + save}>{saveLabel}</span>
        </header>
        {save === "auth" && <div className="st-alert">登录已过期，请 <a href="/plan">重新登录</a> 后再回来（你的修改已存在这台设备上，登录后会自动同步）。</div>}
        <main className="st-main" ref={mainRef}>
          {tab === "today" && <Today c={ctx} />}
          {tab === "board" && <Board c={ctx} />}
          {tab === "pubs" && <Pubs c={ctx} />}
          {tab === "notes" && <Notes c={ctx} />}
          {tab === "assets" && <Assets c={ctx} />}
          {tab === "products" && <Products c={ctx} />}
        </main>
        <nav className="st-tabs">
          {NAV.map((n) => (
            <button key={n.k} className={tab === n.k ? "on" : ""} onClick={() => setTab(n.k)}><span>{n.i}</span>{n.s}</button>
          ))}
        </nav>
      </div>

      {sScript && <ScriptModal c={ctx} s={sScript} close={() => setEditScript(null)} />}
      {sPub && <PubModal c={ctx} p={sPub} close={() => setEditPub(null)} />}
      {sProduct && <ProductModal c={ctx} p={sProduct} close={() => setEditProduct(null)} />}
      {checklist && <ChecklistModal c={ctx} close={() => setChecklist(false)} />}
    </div>
  );
}

type Ctx = {
  data: Data;
  update: (fn: (d: Data) => Data) => void;
  put: <K extends ListKey>(k: K, item: Data[K][number]) => void;
  del: (k: ListKey, id: string) => void;
  scripts: Script[]; pubs: Pub[]; notes: Note[]; products: Product[];
  setTab: (t: Tab) => void;
  setEditScript: (id: string | null) => void;
  setEditPub: (id: string | null) => void;
  setEditProduct: (id: string | null) => void;
  newScript: (p?: Partial<Script>) => Script;
  newPub: (p?: Partial<Pub>) => void;
  newProduct: (p?: Partial<Product>) => void;
  setChecklist: (b: boolean) => void;
  boardStage: Stage; setBoardStage: (s: Stage) => void;
};

function Pill({ t, c }: { t: string; c?: string }) {
  if (!t) return null;
  return <span className="st-pill" style={{ background: (c || "#028a41") + "1a", color: c || "#028a41", borderColor: (c || "#028a41") + "55" }}>{t}</span>;
}
function Empty({ i, t, children }: { i: string; t: string; children?: React.ReactNode }) {
  return <div className="st-empty"><div className="st-empty-i">{i}</div><p>{t}</p>{children}</div>;
}
function Auto({ value, onChange, placeholder, min = 3, className }: { value: string; onChange: (v: string) => void; placeholder?: string; min?: number; className?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const el = ref.current; if (!el) return; el.style.height = "auto"; el.style.height = Math.min(el.scrollHeight + 2, 640) + "px"; }, [value]);
  return <textarea ref={ref} className={"st-ta " + (className || "")} rows={min} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />;
}

function LangBadge({ s }: { s: Script }) {
  const z = hasZh(s), e = hasEn(s);
  if (!e) return null; // 只有中文时和以前一样，不加标记
  return <span className="st-lang">{z ? "中+EN" : "EN"}</span>;
}
function PromptBtns({ s, cls = "" }: { s: Script; cls?: string }) {
  const z = hasZh(s), e = hasEn(s);
  if (z && e) return (
    <span className={"st-pp " + cls}>
      <button className="st-mini" onClick={() => openInPrompter(s.body, "zh")} title="用提词器打开中文脚本" aria-label="用提词器打开中文脚本">🎤中</button>
      <button className="st-mini" onClick={() => openInPrompter(s.bodyEn || "", "en")} title="Open English script in teleprompter" aria-label="用提词器打开英文脚本">🎤EN</button>
    </span>
  );
  if (e) return <button className={"st-mini " + cls} onClick={() => openInPrompter(s.bodyEn || "", "en")} title="Open English script in teleprompter" aria-label="用提词器打开英文脚本"><span className="st-mic">🎤</span><span className="st-lbl"> 提词</span> EN</button>;
  return <button className={"st-mini " + cls} disabled={!z} onClick={() => openInPrompter(s.body, "zh")} title="用提词器打开" aria-label="用提词器打开"><span className="st-mic">🎤</span><span className="st-lbl"> 提词</span></button>;
}

// ---------- 今天 ----------
function Today({ c }: { c: Ctx }) {
  const { data, scripts, pubs, notes, products } = c;
  const ready = scripts.filter((s) => s.stage === "待拍");
  const views = pubs.reduce((s, p) => s + pubTotal(p, "views"), 0);
  const fol = pubs.reduce((s, p) => s + pubTotal(p, "followers"), 0);
  const m = thisMonth();
  const rev = products.reduce((s, p) => s + p.months.filter((x) => x.m === m).reduce((a, x) => a + n0(x.revenue), 0), 0);
  const done = data.checklist.items.filter((i) => i.done).length;
  const d = new Date();
  const wk = "日一二三四五六"[d.getDay()];
  return (
    <div className="st-stack">
      <section className="st-card st-focus">
        <div className="st-ch"><h2>🎯 今天只做一件事</h2><small>{d.getMonth() + 1}月{d.getDate()}日 · 周{wk}</small></div>
        <Auto min={2} className="st-focus-ta" value={data.focus.text} placeholder="比如：拍完 S2-12 表达力，30 分钟内收工" onChange={(v) => c.update((x) => ({ ...x, focus: { text: v, updatedAt: Date.now() } }))} />
      </section>

      <section className="st-quick">
        <button onClick={() => c.newScript()}><span>✍️</span>写脚本</button>
        <a href="/plan/prompter"><span>🎤</span>提词器</a>
        <button onClick={() => c.setChecklist(true)}><span>✅</span>发布清单<small>{done}/{data.checklist.items.length}</small></button>
      </section>

      <section className="st-card">
        <div className="st-ch"><h2>📋 脚本进度</h2><button className="st-link" onClick={() => c.setTab("board")}>看板 →</button></div>
        <div className="st-stages">
          {STAGES.map((s) => (
            <button key={s} onClick={() => { c.setBoardStage(s); c.setTab("board"); }}>
              <span>{STAGE_ICON[s]}</span><b>{scripts.filter((x) => x.stage === s).length}</b><small>{s}</small>
            </button>
          ))}
        </div>
      </section>

      <div className="st-grid2">
        <section className="st-card">
          <div className="st-ch"><h2>🎬 随时可拍角</h2><small>待拍 {ready.length}</small></div>
          {ready.length ? ready.slice(0, 5).map((s) => (
            <div key={s.id} className="st-row">
              <button className="st-row-t" onClick={() => c.setEditScript(s.id)}>{s.ep && <b>{s.ep} </b>}{s.title || "（未命名）"} <LangBadge s={s} /></button>
              <PromptBtns s={s} cls="pri" />
            </div>
          )) : <p className="st-muted">还没有「待拍」的脚本。写好的稿子放进「待拍」，状态好的时候打开就能拍。</p>}
        </section>

        <section className="st-card">
          <div className="st-ch"><h2>📊 数据速览</h2><button className="st-link" onClick={() => c.setTab("pubs")}>详情 →</button></div>
          <div className="st-kpis">
            <div><b>{pubs.length}</b><small>已发视频</small></div>
            <div><b>{fmt(views)}</b><small>总播放</small></div>
            <div><b>{fmt(fol)}</b><small>涨粉</small></div>
            <div><b>{usd(rev)}</b><small>本月收入</small></div>
          </div>
          {pubs[0] && <p className="st-muted">最近发布：{pubs[0].date} · {pubs[0].title || "（未命名）"}</p>}
        </section>
      </div>

      <section className="st-card">
        <div className="st-ch"><h2>💭 最近的思学想</h2><button className="st-link" onClick={() => c.setTab("notes")}>全部 →</button></div>
        {notes.length ? notes.slice(0, 3).map((n) => (
          <div key={n.id} className="st-noteline"><Pill t={n.tag} c={TAG_COLOR[n.tag]} /><span>{n.text.split("\n")[0].slice(0, 80)}</span></div>
        )) : <p className="st-muted">想到什么、学到什么，随手记一笔。去「我的思学想」记第一条吧。</p>}
      </section>
    </div>
  );
}

// ---------- 脚本看板 ----------
function ScriptCard({ c, s }: { c: Ctx; s: Script }) {
  const i = Math.max(0, STAGES.indexOf(s.stage));
  const move = (d: number) => {
    const n = STAGES[i + d];
    if (!n) return;
    c.put("scripts", { ...s, stage: n });
    // 手机上一次只显示一个阶段：跟着卡片一起切过去，免得看起来像“卡片消失了”
    c.setBoardStage(n);
  };
  const rs = (s.research || "").trim();
  return (
    <div className="st-sc">
      <button className="st-sc-main" onClick={() => c.setEditScript(s.id)}>
        <div className="st-sc-tags">{s.ep && <span className="st-ep">{s.ep}</span>}<Pill t={s.pillar} c={PILLAR_COLOR[s.pillar]} /><LangBadge s={s} /></div>
        <b>{s.title || "（未命名）"}</b>
        {s.body ? <p>{s.body.slice(0, 70)}</p> : hasEn(s) ? <p>{(s.bodyEn || "").slice(0, 90)}</p> : null}
        {rs ? <p className="st-sc-rs">🔎 {rs.split("\n").find((x) => x.trim()) || rs}</p> : s.stage === "调研话题" ? <p className="st-sc-rs empty">🔎 还没写调研笔记</p> : null}
        <small>{hasZh(s) || !hasEn(s) ? "中 " + chars(s.body) + " 字" + (s.body ? " · 约 " + mins(s.body) + " 分钟" : "") : ""}{hasEn(s) ? (hasZh(s) ? " · " : "") + "EN " + words(s.bodyEn || "") + " 词 · 约 " + minsEn(s.bodyEn || "") + " 分钟" : ""}</small>
      </button>
      <div className="st-sc-act">
        <button className="st-mini" disabled={i <= 0} onClick={() => move(-1)} aria-label="上一阶段">◀</button>
        <PromptBtns s={s} />
        <button className="st-mini" disabled={i >= STAGES.length - 1} onClick={() => move(1)} aria-label="下一阶段">▶</button>
      </div>
    </div>
  );
}
function Board({ c }: { c: Ctx }) {
  const [pf, setPf] = useState("");
  const [q, setQ] = useState("");
  const list = c.scripts.filter((s) => (!pf || s.pillar === pf) && (!q || (s.title + s.ep + s.body + " " + (s.bodyEn || "")).toLowerCase().includes(q.toLowerCase())));
  return (
    <div className="st-stack">
      <div className="st-toolbar">
        <button className="st-btn pri" onClick={() => c.newScript({ stage: c.boardStage === "已发布" ? "写稿" : c.boardStage })}>＋ 新脚本</button>
        <input className="st-in st-search" placeholder="🔍 搜标题 / 集数 / 内容" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="st-chips">
        <button className={!pf ? "on" : ""} onClick={() => setPf("")}>全部支柱</button>
        {PILLARS.map((p) => <button key={p} className={pf === p ? "on" : ""} onClick={() => setPf(pf === p ? "" : p)} style={pf === p ? { background: PILLAR_COLOR[p], borderColor: PILLAR_COLOR[p] } : undefined}>{p}</button>)}
      </div>
      <div className="st-chips st-stage-pick">
        {STAGES.map((s) => <button key={s} className={c.boardStage === s ? "on" : ""} onClick={() => c.setBoardStage(s)}>{STAGE_ICON[s]} {s} <small>{list.filter((x) => x.stage === s).length}</small></button>)}
      </div>
      <div className="st-board">
        {STAGES.map((s) => {
          const col = list.filter((x) => x.stage === s);
          return (
            <div key={s} className={"st-col" + (c.boardStage === s ? " cur" : "")}>
              <div className="st-col-h"><span>{STAGE_ICON[s]} {s}</span><b>{col.length}</b></div>
              {col.map((x) => <ScriptCard key={x.id} c={c} s={x} />)}
              {!col.length && <div className="st-col-empty">空</div>}
            </div>
          );
        })}
      </div>
      {!c.scripts.length && <Empty i="📋" t="还没有脚本。点「＋ 新脚本」，或者在「我的思学想」里把一条灵感转成脚本。" />}
    </div>
  );
}

function Modal({ title, close, children, foot }: { title: string; close: () => void; children: React.ReactNode; foot?: React.ReactNode }) {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") close(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [close]);
  return (
    <div className="st-modal-bg" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="st-modal" role="dialog" aria-label={title}>
        <div className="st-modal-h"><b>{title}</b><button className="st-x" onClick={close} aria-label="关闭">完成 ✓</button></div>
        <div className="st-modal-b">{children}</div>
        {foot && <div className="st-modal-f">{foot}</div>}
      </div>
    </div>
  );
}
function Field({ l, children, wide }: { l: string; children: React.ReactNode; wide?: boolean }) {
  return <label className={"st-f" + (wide ? " wide" : "")}><span>{l}</span>{children}</label>;
}

const rsLen = (v?: string) => chars(v || "");

function ScriptModal({ c, s, close }: { c: Ctx; s: Script; close: () => void }) {
  const [ltab, setLtab] = useState<"zh" | "en">(!hasZh(s) && hasEn(s) ? "en" : "zh");
  const set = (p: Partial<Script>) => c.put("scripts", { ...s, ...p });
  const linked = c.pubs.filter((p) => p.scriptId === s.id);
  return (
    <Modal title="✍️ 脚本" close={close} foot={<>
      <button className="st-btn danger" onClick={() => { if (confirm("删除这份脚本？")) { c.del("scripts", s.id); close(); } }}>删除</button>
      <span className="st-sp" />
      {s.stage === "已发布" && <button className="st-btn" onClick={() => { close(); c.newPub({ title: s.title, scriptId: s.id }); }}>📊 记发布数据</button>}
      <button className="st-btn pri" disabled={!hasZh(s)} onClick={() => openInPrompter(s.body, "zh")}>🎤 中文提词</button>
      <button className="st-btn pri en" disabled={!hasEn(s)} onClick={() => openInPrompter(s.bodyEn || "", "en")}>🎤 英文提词</button>
    </>}>
      <div className="st-form">
        <Field l="标题" wide><input className="st-in" value={s.title} placeholder="这期视频叫什么" onChange={(e) => set({ title: e.target.value })} /></Field>
        <Field l="支柱"><select className="st-in" value={s.pillar} onChange={(e) => set({ pillar: e.target.value })}><option value="">（不选）</option>{PILLARS.map((p) => <option key={p}>{p}</option>)}</select></Field>
        <Field l="集数"><input className="st-in" value={s.ep} placeholder="如 S2-12" onChange={(e) => set({ ep: e.target.value.toUpperCase() })} /></Field>
        <Field l="阶段" wide>
          <div className="st-seg">{STAGES.map((x) => <button key={x} className={s.stage === x ? "on" : ""} onClick={() => set({ stage: x })}>{x}</button>)}</div>
        </Field>
        <Field l={"🔎 调研笔记 / 参考资料" + (rsLen(s.research) ? " · " + rsLen(s.research) + " 字" : "")} wide>
          <Auto min={4} className="st-rs-ta" value={s.research || ""} placeholder="家长痛点、热点链接、切入角度、参考资料…" onChange={(v) => set({ research: v })} />
        </Field>
        <div className="st-f wide st-langs">
          <div className="st-langtabs" role="tablist">
            <button role="tab" aria-selected={ltab === "zh"} className={ltab === "zh" ? "on" : ""} onClick={() => setLtab("zh")}>中文脚本 <small>{hasZh(s) ? chars(s.body) + " 字 · 约 " + mins(s.body) + " 分钟" : "未写"}</small></button>
            <button role="tab" aria-selected={ltab === "en"} className={ltab === "en" ? "on" : ""} onClick={() => setLtab("en")}>英文脚本 English <small>{hasEn(s) ? words(s.bodyEn || "") + " 词 · 约 " + minsEn(s.bodyEn || "") + " 分钟" : "未写"}</small></button>
          </div>
          {ltab === "zh" ? (
            <Auto key="zh" min={10} value={s.body} placeholder={"中文脚本\n\n开头钩子…\n\n第一点…\n第二点…\n第三点…\n\n结尾 CTA…"} onChange={(v) => set({ body: v })} />
          ) : (
            <Auto key="en" min={10} className="st-en-ta" value={s.bodyEn || ""} placeholder={"English script for the same topic\n\nHook…\n\nPoint 1…\nPoint 2…\nPoint 3…\n\nCTA…"} onChange={(v) => set({ bodyEn: v })} />
          )}
          <small className="st-muted">同一话题的中文版和英文版分开写、分开提词：底部「🎤 中文提词」只放中文，「🎤 英文提词」只放英文。</small>
        </div>
        {linked.length > 0 && <div className="st-f wide"><span>发布记录</span>{linked.map((p) => <button key={p.id} className="st-chiplink" onClick={() => { close(); c.setEditPub(p.id); }}>📊 {p.date} {p.title}</button>)}</div>}
      </div>
    </Modal>
  );
}

// ---------- 发布与数据 ----------
function Pubs({ c }: { c: Ctx }) {
  const [mk, setMk] = useState<MetricKey>("views");
  const { pubs } = c;
  const tot = (k: MetricKey) => pubs.reduce((s, p) => s + pubTotal(p, k), 0);
  const platTot = (pk: PlatKey, k: MetricKey) => pubs.reduce((s, p) => { const d = p.plats[pk]; return s + (d && d.on ? n0(d[k]) : 0); }, 0);
  const chart = pubs.slice(0, 12);
  const max = Math.max(1, ...chart.map((p) => pubTotal(p, mk)));
  return (
    <div className="st-stack">
      <div className="st-toolbar"><button className="st-btn pri" onClick={() => c.newPub()}>＋ 记一条发布</button><span className="st-muted">数据手动填，每周看一次就够。</span></div>
      <div className="st-kpis st-kpis-big">
        <div><b>{pubs.length}</b><small>🎞 视频</small></div>
        {METRICS.map((m) => <div key={m.k}><b>{fmt(tot(m.k))}</b><small>{m.n}</small></div>)}
      </div>
      <section className="st-card">
        <div className="st-ch"><h2>🌐 各平台</h2></div>
        <div className="st-plats">
          {PLATFORMS.map((p) => (
            <div key={p.k} className="st-plat" style={{ borderTopColor: p.c }}>
              <div className="st-plat-h"><span className="st-pb" style={{ background: p.c }}>{p.s}</span>{p.n}</div>
              <div className="st-plat-n"><b>{fmt(platTot(p.k, "views"))}</b> 播放</div>
              <small>👍 {fmt(platTot(p.k, "likes"))} · 💬 {fmt(platTot(p.k, "comments"))} · ➕ {fmt(platTot(p.k, "followers"))}</small>
            </div>
          ))}
        </div>
      </section>
      <section className="st-card">
        <div className="st-ch"><h2>📈 每条视频对比</h2></div>
        <div className="st-chips">{METRICS.map((m) => <button key={m.k} className={mk === m.k ? "on" : ""} onClick={() => setMk(m.k)}>{m.n}</button>)}</div>
        {chart.length ? (
          <div className="st-chart">
            {chart.map((p) => {
              const t = pubTotal(p, mk);
              return (
                <button key={p.id} className="st-bar" onClick={() => c.setEditPub(p.id)}>
                  <span className="st-bar-l">{p.title || "（未命名）"}</span>
                  <span className="st-bar-track">
                    <span className="st-bar-fill" style={{ width: (t / max) * 100 + "%" }}>
                      {PLATFORMS.map((pl) => { const d = p.plats[pl.k]; const v = d && d.on ? n0(d[mk]) : 0; return v ? <i key={pl.k} style={{ flexGrow: v, background: pl.c }} title={pl.n + " " + v} /> : null; })}
                    </span>
                  </span>
                  <b className="st-bar-v">{fmt(t)}</b>
                </button>
              );
            })}
            <div className="st-legend">{PLATFORMS.map((p) => <span key={p.k}><i style={{ background: p.c }} />{p.n}</span>)}</div>
          </div>
        ) : <p className="st-muted">发布后记一条，这里就会出现对比条形图。</p>}
      </section>
      {pubs.map((p) => {
        const s = c.scripts.find((x) => x.id === p.scriptId);
        const pr = c.products.find((x) => x.id === p.productId);
        return (
          <button key={p.id} className="st-card st-pubcard" onClick={() => c.setEditPub(p.id)}>
            <div className="st-ch"><h3>{p.title || "（未命名）"}</h3><small>{p.date}</small></div>
            <div className="st-pubrow">
              {PLATFORMS.filter((pl) => p.plats[pl.k]?.on).map((pl) => <span key={pl.k} className="st-pb" style={{ background: pl.c }} title={pl.n}>{pl.s}</span>)}
              <span className="st-muted">▶ {fmt(pubTotal(p, "views"))} · 👍 {fmt(pubTotal(p, "likes"))} · 💬 {fmt(pubTotal(p, "comments"))} · ➕ {fmt(pubTotal(p, "followers"))}</span>
            </div>
            {(s || pr) && <div className="st-pubrow">{s && <Pill t={"📋 " + (s.ep ? s.ep + " " : "") + (s.title || "脚本")} />}{pr && <Pill t={"🎁 " + (pr.name || "产品")} c="#e08a00" />}</div>}
            {(p.good || p.next) && <p className="st-review">{p.good && <>✅ {p.good} </>}{p.next && <>🔁 {p.next}</>}</p>}
          </button>
        );
      })}
      {!pubs.length && <Empty i="📊" t="还没有发布记录。发完一条视频，点「＋ 记一条发布」，填上各平台链接；过几天回来补数据。" />}
    </div>
  );
}

function PubModal({ c, p, close }: { c: Ctx; p: Pub; close: () => void }) {
  const set = (x: Partial<Pub>) => c.put("pubs", { ...p, ...x });
  const blank = (): PlatData => ({ on: true, url: "", views: null, likes: null, comments: null, shares: null, followers: null });
  const setPlat = (k: PlatKey, x: Partial<PlatData>) => set({ plats: { ...p.plats, [k]: { ...(p.plats[k] || blank()), ...x } } });
  return (
    <Modal title="📊 发布记录" close={close} foot={<>
      <button className="st-btn danger" onClick={() => { if (confirm("删除这条发布记录？")) { c.del("pubs", p.id); close(); } }}>删除</button>
      <span className="st-sp" />
      <button className="st-btn pri" onClick={close}>完成</button>
    </>}>
      <div className="st-form">
        <Field l="视频标题" wide><input className="st-in" value={p.title} onChange={(e) => set({ title: e.target.value })} /></Field>
        <Field l="发布日期"><input className="st-in" type="date" value={p.date} onChange={(e) => set({ date: e.target.value })} /></Field>
        <Field l="对应脚本"><select className="st-in" value={p.scriptId} onChange={(e) => { const s = c.scripts.find((x) => x.id === e.target.value); set({ scriptId: e.target.value, title: p.title || s?.title || "" }); }}><option value="">（不选）</option>{c.scripts.map((s) => <option key={s.id} value={s.id}>{(s.ep ? s.ep + " " : "") + (s.title || "（未命名）")}</option>)}</select></Field>
        <Field l="推广的产品" wide><select className="st-in" value={p.productId} onChange={(e) => set({ productId: e.target.value })}><option value="">（没有）</option>{c.products.map((x) => <option key={x.id} value={x.id}>{x.name || "（未命名产品）"}</option>)}</select></Field>
        <div className="st-f wide"><span>发布平台（点一下打开/关闭）</span>
          <div className="st-platpick">{PLATFORMS.map((pl) => { const on = !!p.plats[pl.k]?.on; return <button key={pl.k} className={on ? "on" : ""} style={on ? { background: pl.c, borderColor: pl.c } : undefined} onClick={() => setPlat(pl.k, { on: !on })}>{pl.n}</button>; })}</div>
        </div>
        {PLATFORMS.filter((pl) => p.plats[pl.k]?.on).map((pl) => {
          const d = p.plats[pl.k]!;
          return (
            <div key={pl.k} className="st-platbox wide" style={{ borderLeftColor: pl.c }}>
              <div className="st-plat-h"><span className="st-pb" style={{ background: pl.c }}>{pl.s}</span>{pl.n}{d.url && <a className="st-mini" href={d.url} target="_blank" rel="noreferrer">打开 ↗</a>}</div>
              <input className="st-in" placeholder="视频链接 https://…" value={d.url} inputMode="url" onChange={(e) => setPlat(pl.k, { url: e.target.value.trim() })} />
              <div className="st-metrics">
                {METRICS.map((m) => <label key={m.k}><span>{m.n}</span><input className="st-in" inputMode="numeric" value={d[m.k] ?? ""} onChange={(e) => setPlat(pl.k, { [m.k]: numOrNull(e.target.value) })} /></label>)}
              </div>
            </div>
          );
        })}
        <Field l="✅ 做对了什么" wide><Auto min={2} value={p.good} placeholder="哪个开头/选题/标题有效？" onChange={(v) => set({ good: v })} /></Field>
        <Field l="🔁 下次改什么" wide><Auto min={2} value={p.next} placeholder="下次只改一件事" onChange={(v) => set({ next: v })} /></Field>
      </div>
    </Modal>
  );
}

// ---------- 思学想 ----------
function Notes({ c }: { c: Ctx }) {
  const [tag, setTag] = useState<string>("所思");
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [tf, setTf] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const add = () => {
    if (!text.trim()) return;
    const now = Date.now();
    c.put("notes", { id: uid(), createdAt: now, updatedAt: now, tag, text: text.trim() });
    setText("");
  };
  const list = c.notes.filter((n) => (!tf || n.tag === tf) && (!q || n.text.toLowerCase().includes(q.toLowerCase())));
  const toScript = (n: Note) => {
    const first = n.text.split("\n")[0].slice(0, 40);
    const s = c.newScript({ title: first, body: n.text, stage: "灵感", noteId: n.id });
    c.put("notes", { ...n, scriptId: s.id });
  };
  return (
    <div className="st-stack">
      <section className="st-card st-capture">
        <div className="st-seg">{NOTE_TAGS.map((t) => <button key={t} className={tag === t ? "on" : ""} style={tag === t ? { background: TAG_COLOR[t], borderColor: TAG_COLOR[t] } : undefined} onClick={() => setTag(t)}>{t}</button>)}</div>
        <textarea className="st-ta" rows={3} value={text} placeholder="此刻想到的、学到的、想做的……" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) add(); }} />
        <div className="st-toolbar"><button className="st-btn pri" onClick={add} disabled={!text.trim()}>记下来</button><small className="st-muted">电脑上 Ctrl/⌘ + Enter 也能记</small></div>
      </section>
      <div className="st-toolbar"><input className="st-in st-search" placeholder="🔍 搜索思学想" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className="st-chips"><button className={!tf ? "on" : ""} onClick={() => setTf("")}>全部 {c.notes.length}</button>{NOTE_TAGS.map((t) => <button key={t} className={tf === t ? "on" : ""} onClick={() => setTf(tf === t ? "" : t)}>{t} {c.notes.filter((n) => n.tag === t).length}</button>)}</div>
      {list.map((n) => {
        const s = n.scriptId ? c.scripts.find((x) => x.id === n.scriptId) : undefined;
        return (
          <div key={n.id} className="st-card st-note" style={{ borderLeftColor: TAG_COLOR[n.tag] }}>
            <div className="st-ch"><Pill t={n.tag} c={TAG_COLOR[n.tag]} /><small>{when(n.createdAt)}</small></div>
            {editing === n.id ? <Auto min={3} value={n.text} onChange={(v) => c.put("notes", { ...n, text: v })} /> : <p className="st-note-t">{n.text}</p>}
            <div className="st-note-act">
              <button className="st-mini" onClick={() => setEditing(editing === n.id ? null : n.id)}>{editing === n.id ? "完成" : "编辑"}</button>
              {s ? <button className="st-mini" onClick={() => c.setEditScript(s.id)}>📋 已转脚本 · {s.stage}</button> : <button className="st-mini pri" onClick={() => toScript(n)}>💡 转成脚本</button>}
              <button className="st-mini danger" onClick={() => { if (confirm("删除这条？")) c.del("notes", n.id); }}>删除</button>
            </div>
          </div>
        );
      })}
      {!c.notes.length && <Empty i="💭" t="所思（想法）· 所学（读到/学到的）· 所想（想做的事）。好的灵感一键转成脚本，进入看板的「灵感」列。" />}
      {c.notes.length > 0 && !list.length && <p className="st-muted">没有找到匹配的内容。</p>}
    </div>
  );
}

// ---------- 资产 ----------
function Assets({ c }: { c: Ctx }) {
  return (
    <div className="st-stack">
      <p className="st-muted">这些是你的「复利资产」：写一次，每条视频都能用。边做边补，不用一次写完。</p>
      <div className="st-assets">
        {ASSET_BLOCKS.map((b) => {
          const v = c.data.assets[b.k]?.text || "";
          const us = b.k === "brand" ? urls(v) : [];
          return (
            <section key={b.k} className="st-card">
              <div className="st-ch"><h2>{b.i} {b.n}</h2>{b.k === "quotes" && v.trim() && <small>{v.split("\n").filter((x) => x.trim()).length} 句</small>}</div>
              <p className="st-hint">{b.h}</p>
              <Auto min={5} value={v} onChange={(t) => c.update((d) => ({ ...d, assets: { ...d.assets, [b.k]: { text: t, updatedAt: Date.now() } } }))} />
              {us.length > 0 && <div className="st-urls">{us.map((u) => <a key={u} href={u} target="_blank" rel="noreferrer">🔗 {short(u)}</a>)}</div>}
            </section>
          );
        })}
      </div>
    </div>
  );
}

// ---------- 产品与收入 ----------
const SUGGEST: Partial<Product>[] = [
  { name: "7天中文启动包", type: "免费引流", status: "已上线", link: "https://treetreeacademy.com/start", desc: "免费 7 天启动包，Kit 表单：中文 10207697 / 英文 10207695。" },
  { name: "工作坊", type: "付费", status: "构思", link: "https://treetreeacademy.com/workshop", desc: "" },
  { name: "训练营", type: "付费", status: "构思", link: "", desc: "" },
  { name: "Etsy 商品", type: "付费", status: "构思", link: "", desc: "计划中的 Etsy 上架。" },
];
const prodSum = (p: Product, k: "leads" | "sales" | "revenue") => p.months.reduce((s, m) => s + n0(m[k]), 0);
function Products({ c }: { c: Ctx }) {
  const { products } = c;
  const m = thisMonth();
  const sum = (k: "leads" | "sales" | "revenue", only?: string) => products.reduce((s, p) => s + p.months.filter((x) => !only || x.m === only).reduce((a, x) => a + n0(x[k]), 0), 0);
  const left = SUGGEST.filter((s) => !products.some((p) => p.name === s.name));
  return (
    <div className="st-stack">
      <div className="st-toolbar"><button className="st-btn pri" onClick={() => c.newProduct()}>＋ 新产品</button><span className="st-muted">价格只用美元（USD）。数字每月手动填。</span></div>
      <div className="st-kpis st-kpis-big">
        <div><b>{products.length}</b><small>🎁 产品</small></div>
        <div><b>{products.filter((p) => p.status === "已上线").length}</b><small>已上线</small></div>
        <div><b>{fmt(sum("leads", m))}</b><small>本月线索/报名</small></div>
        <div><b>{fmt(sum("sales", m))}</b><small>本月成交</small></div>
        <div><b>{usd(sum("revenue", m))}</b><small>本月收入</small></div>
        <div><b>{usd(sum("revenue"))}</b><small>累计收入</small></div>
      </div>
      <div className="st-prods">
        {products.map((p) => {
          const vids = c.pubs.filter((x) => x.productId === p.id);
          return (
            <button key={p.id} className="st-card st-prod" onClick={() => c.setEditProduct(p.id)} style={{ borderTopColor: STATUS_COLOR[p.status] || "#8a8a8a" }}>
              <div className="st-ch"><h3>{p.name || "（未命名产品）"}</h3><Pill t={p.status} c={STATUS_COLOR[p.status]} /></div>
              <div className="st-pubrow"><Pill t={p.type} c={p.type === "免费引流" ? "#2b7bb9" : "#e08a00"} /><b className="st-price">{p.type === "免费引流" ? "免费" : p.price != null ? usd(p.price) : "价格未定"}</b></div>
              {p.desc && <p className="st-muted">{p.desc.slice(0, 80)}</p>}
              <div className="st-kpis st-kpis-sm">
                <div><b>{fmt(prodSum(p, "leads"))}</b><small>线索</small></div>
                <div><b>{fmt(prodSum(p, "sales"))}</b><small>成交</small></div>
                <div><b>{usd(prodSum(p, "revenue"))}</b><small>收入</small></div>
              </div>
              <small className="st-muted">📋 {p.scriptIds.filter((id) => c.scripts.some((s) => s.id === id)).length} 个脚本 · 📊 {vids.length} 条视频导流</small>
            </button>
          );
        })}
      </div>
      {left.length > 0 && (
        <section className="st-card st-suggest">
          <div className="st-ch"><h2>💡 建议添加（点一下才会加，不会自动填任何数字）</h2></div>
          <div className="st-chips">{left.map((s) => <button key={s.name} onClick={() => c.newProduct(s)}>＋ {s.name}</button>)}</div>
        </section>
      )}
    </div>
  );
}

function ProductModal({ c, p, close }: { c: Ctx; p: Product; close: () => void }) {
  const set = (x: Partial<Product>) => c.put("products", { ...p, ...x });
  const setMonth = (i: number, x: Partial<Month>) => set({ months: p.months.map((m, j) => (j === i ? { ...m, ...x } : m)) });
  const addMonth = () => {
    const have = new Set(p.months.map((m) => m.m));
    let m = thisMonth();
    if (have.has(m)) { const d = new Date(); for (let k = 1; k < 24 && have.has(m); k++) { const x = new Date(d.getFullYear(), d.getMonth() - k, 1); m = x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0"); } }
    set({ months: [{ m, leads: null, sales: null, revenue: null, note: "" }, ...p.months].sort((a, b) => b.m.localeCompare(a.m)) });
  };
  const vids = c.pubs.filter((x) => x.productId === p.id);
  const toggleScript = (id: string) => set({ scriptIds: p.scriptIds.includes(id) ? p.scriptIds.filter((x) => x !== id) : [...p.scriptIds, id] });
  return (
    <Modal title="🎁 产品" close={close} foot={<>
      <button className="st-btn danger" onClick={() => { if (confirm("删除这个产品？")) { c.del("products", p.id); close(); } }}>删除</button>
      <span className="st-sp" />
      {p.link && <a className="st-btn" href={p.link} target="_blank" rel="noreferrer">打开链接 ↗</a>}
      <button className="st-btn pri" onClick={close}>完成</button>
    </>}>
      <div className="st-form">
        <Field l="产品名称" wide><input className="st-in" value={p.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field l="类型"><div className="st-seg">{PRODUCT_TYPES.map((t) => <button key={t} className={p.type === t ? "on" : ""} onClick={() => set({ type: t })}>{t}</button>)}</div></Field>
        <Field l="价格（USD）"><div className="st-usd"><span>$</span><input className="st-in" inputMode="decimal" placeholder={p.type === "免费引流" ? "免费" : "如 29"} value={p.price ?? ""} onChange={(e) => set({ price: numOrNull(e.target.value) })} /></div></Field>
        <Field l="状态" wide><div className="st-seg">{PRODUCT_STATUS.map((t) => <button key={t} className={p.status === t ? "on" : ""} onClick={() => set({ status: t })}>{t}</button>)}</div></Field>
        <Field l="链接（网站页面 / Kit 表单 / Etsy …）" wide><input className="st-in" inputMode="url" placeholder="https://…" value={p.link} onChange={(e) => set({ link: e.target.value.trim() })} /></Field>
        <Field l="一句话介绍" wide><Auto min={2} value={p.desc} onChange={(v) => set({ desc: v })} /></Field>
        <div className="st-f wide"><span>导流内容 · 脚本（点选）</span>
          {c.scripts.length ? <div className="st-chips">{c.scripts.map((s) => <button key={s.id} className={p.scriptIds.includes(s.id) ? "on" : ""} onClick={() => toggleScript(s.id)}>{(s.ep ? s.ep + " " : "") + (s.title || "（未命名）")}</button>)}</div> : <small className="st-muted">还没有脚本。</small>}
        </div>
        <div className="st-f wide"><span>导流视频（在「发布与数据」里选择推广的产品）</span>
          {vids.length ? vids.map((v) => <button key={v.id} className="st-chiplink" onClick={() => { close(); c.setEditPub(v.id); }}>📊 {v.date} {v.title || "（未命名）"} · ▶ {fmt(pubTotal(v, "views"))}</button>) : <small className="st-muted">还没有视频关联到这个产品。</small>}
        </div>
        <div className="st-f wide"><span>每月数字</span>
          <button className="st-btn" onClick={addMonth}>＋ 加一个月</button>
          {p.months.map((m, i) => (
            <div key={i} className="st-month">
              <div className="st-month-h"><input className="st-in" type="month" value={m.m} onChange={(e) => setMonth(i, { m: e.target.value })} /><button className="st-mini danger" onClick={() => { if (confirm("删除这个月的数字？")) set({ months: p.months.filter((_, j) => j !== i) }); }}>删除</button></div>
              <div className="st-metrics st-metrics-3">
                <label><span>线索/报名</span><input className="st-in" inputMode="numeric" value={m.leads ?? ""} onChange={(e) => setMonth(i, { leads: numOrNull(e.target.value) })} /></label>
                <label><span>成交数</span><input className="st-in" inputMode="numeric" value={m.sales ?? ""} onChange={(e) => setMonth(i, { sales: numOrNull(e.target.value) })} /></label>
                <label><span>收入 USD</span><input className="st-in" inputMode="decimal" value={m.revenue ?? ""} onChange={(e) => setMonth(i, { revenue: numOrNull(e.target.value) })} /></label>
              </div>
              <input className="st-in" placeholder="这个月的备注" value={m.note} onChange={(e) => setMonth(i, { note: e.target.value })} />
            </div>
          ))}
        </div>
        <Field l="备注" wide><Auto min={2} value={p.notes} onChange={(v) => set({ notes: v })} /></Field>
      </div>
    </Modal>
  );
}

// ---------- 发布清单 ----------
function ChecklistModal({ c, close }: { c: Ctx; close: () => void }) {
  const ck = c.data.checklist;
  const [add, setAdd] = useState("");
  const setItems = (items: typeof ck.items) => c.update((d) => ({ ...d, checklist: { items, updatedAt: Date.now() } }));
  const done = ck.items.filter((i) => i.done).length;
  return (
    <Modal title={"✅ 发布清单 " + done + "/" + ck.items.length} close={close} foot={<>
      <button className="st-btn" onClick={() => setItems(ck.items.map((i) => ({ ...i, done: false })))}>↺ 全部重置（下一条视频用）</button>
      <span className="st-sp" />
      <button className="st-btn pri" onClick={close}>完成</button>
    </>}>
      <div className="st-check">
        {ck.items.map((i) => (
          <div key={i.id} className={"st-ck" + (i.done ? " done" : "")}>
            <button className="st-ckb" onClick={() => setItems(ck.items.map((x) => (x.id === i.id ? { ...x, done: !x.done } : x)))}>{i.done ? "✓" : ""}</button>
            <span>{i.t}</span>
            <button className="st-mini" onClick={() => setItems(ck.items.filter((x) => x.id !== i.id))} aria-label="移除">✕</button>
          </div>
        ))}
        <div className="st-toolbar"><input className="st-in st-search" placeholder="加一项…" value={add} onChange={(e) => setAdd(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && add.trim()) { setItems([...ck.items, { id: uid(), t: add.trim(), done: false }]); setAdd(""); } }} /><button className="st-btn" disabled={!add.trim()} onClick={() => { setItems([...ck.items, { id: uid(), t: add.trim(), done: false }]); setAdd(""); }}>添加</button></div>
      </div>
    </Modal>
  );
}
