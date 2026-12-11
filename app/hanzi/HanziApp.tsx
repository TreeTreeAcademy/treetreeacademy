"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { HzState, Lib } from "@/lib/hanzi/types";
import { CN_NUM, LIBS, type ClientData, type Op, type Plan, type Rec, backupToBlob, charKey, isHan, libOf, play, preload, recDel, recList, recPut, sentKey, learnSents, sentsFor, setClips, shuffle, wordKey, wordsFor } from "./hzlib";
import "./hanzi.css";

const MASCOTS = ["六角恐龙", "彩虹独角兽", "粉色小猪", "彩虹", "白色小母鸡", "皮卡丘", "艾莎公主", "龙猫", "蜡笔小新", "粉色芭蕾舞者"];
const WD = ["日", "一", "二", "三", "四", "五", "六"];

type Ctx = {
  data: ClientData; st: HzState; plan: Plan;
  op: (o: Op) => Promise<void>; go: (h: string) => void; open: (c: string) => void;
};

// ---------------- shell ----------------
export default function HanziApp() {
  const [data, setData] = useState<ClientData | null>(null);
  const [st, setSt] = useState<HzState | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [err, setErr] = useState("");
  const [hash, setHash] = useState("");
  useEffect(() => {
    const f = () => setHash(decodeURIComponent(location.hash.replace(/^#/, "")));
    f(); addEventListener("hashchange", f); return () => removeEventListener("hashchange", f);
  }, []);
  useEffect(() => {
    (async () => {
      try {
        const [d, s] = await Promise.all([fetch("/api/hanzi/data").then((r) => (r.ok ? r.json() : Promise.reject(r.status))), fetch("/api/hanzi/state").then((r) => (r.ok ? r.json() : Promise.reject(r.status)))]);
        setClips(d.clips); setData(d); setSt(s.state); setPlan(s.plan);
      } catch (e) { setErr(e === 401 ? "请先登录。" : "数据暂时打不开，请稍后刷新。"); }
    })();
  }, []);
  // today's clips first, so every tap plays instantly
  useEffect(() => {
    if (!data || !plan) return;
    const keys: string[] = [];
    for (const { c } of plan.newChars) { keys.push(charKey(c)); for (const w of wordsFor(data, st, c)) keys.push(wordKey(w)); for (const s of sentsFor(data, st, c)) keys.push(sentKey(s.id)); }
    for (const s of plan.review.sentences) keys.push(sentKey(s.id));
    for (const c of [...plan.focus, ...(plan.quiz?.chars || [])]) { keys.push(charKey(c)); for (const w of wordsFor(data, st, c, 4)) keys.push(wordKey(w)); }
    preload(keys);
  }, [data, plan]); // eslint-disable-line react-hooks/exhaustive-deps
  const op = useCallback(async (o: Op) => {
    const r = await fetch("/api/hanzi/state", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(o) });
    if (r.ok) { const j = await r.json(); setSt(j.state); setPlan(j.plan); } else alert("保存失败，请检查网络后再试。");
  }, []);
  const go = useCallback((h: string) => { location.hash = h; window.scrollTo(0, 0); }, []);
  const open = useCallback((c: string) => go("char/" + c), [go]);
  if (err) return <div className="hz"><p className="hz-card">{err}</p></div>;
  if (!data || !st || !plan) return <div className="hz"><p className="hz-muted">加载中…</p></div>;
  const ctx: Ctx = { data, st, plan, op, go, open };
  const [view, arg] = [hash.split("/")[0], hash.split("/").slice(1).join("/")];
  let body;
  switch (view) {
    case "new": body = <Overview ctx={ctx} />; break;
    case "learn": body = <CharPage ctx={ctx} c={arg} flow />; break;
    case "char": body = <CharPage ctx={ctx} c={arg} />; break;
    case "shuffle": body = <Shuffle ctx={ctx} />; break;
    case "review": body = <Review ctx={ctx} />; break;
    case "focus": body = <Focus ctx={ctx} />; break;
    case "quiz": body = <Quiz ctx={ctx} />; break;
    case "board": body = <Board ctx={ctx} />; break;
    case "vault": body = <Vault ctx={ctx} />; break;
    case "libs": body = <Libs ctx={ctx} initial={(arg as Lib) || "r"} />; break;
    case "print": body = <PrintToday ctx={ctx} />; break;
    default: body = <Home ctx={ctx} />;
  }
  return (
    <div className="hz">
      {view && <p className="hz-noprint" style={{ margin: "4px 0" }}><a href="#" onClick={(e) => { e.preventDefault(); history.length > 1 && view !== "new" ? history.back() : go(""); }}>← 返回</a> · <a href="#">今天</a></p>}
      {body}
      <Timer />
    </div>
  );
}

// ---------------- pieces ----------------
function Ch({ c, ctx, cls, onTap }: { c: string; ctx: Ctx; cls?: string; onTap?: (c: string) => void }) {
  if (!isHan(c) || !ctx.data.chars[c]) return <span className={cls}>{c}</span>;
  return <span className={"hz-ch " + (cls || "")} onClick={(e) => { e.stopPropagation(); onTap ? onTap(c) : ctx.open(c); }}>{c}</span>;
}
function Text({ t, ctx, target, onTap, marked }: { t: string; ctx: Ctx; target?: string; onTap?: (c: string) => void; marked?: Set<string> }) {
  return <>{[...t].map((c, i) => <Ch key={i} c={c} ctx={ctx} onTap={onTap} cls={(c === target ? "is-target " : "") + (marked?.has(c) ? "is-unk" : "")} />)}</>;
}
function Say({ k, label = "🔊" }: { k: string; label?: string }) {
  return <button className="hz-btn hz-btn--sm" onClick={(e) => { e.stopPropagation(); play(k); }} aria-label="播放">{label}</button>;
}
function LibTag({ L }: { L: Lib }) { return <span className={"hz-libtag " + L}>{LIBS.find((x) => x.k === L)!.name}</span>; }
function LibButtons({ ctx, c }: { ctx: Ctx; c: string }) {
  const L = libOf(ctx.st, c);
  return (
    <div className="hz-libbtns">
      {L !== "n" && <button className="hz-btn hz-btn--sm" onClick={() => ctx.op({ op: "move", c, to: "n" })}>加入新学</button>}
      {L !== "f" && <button className="hz-btn hz-btn--sm" onClick={() => ctx.op({ op: "move", c, to: "f" })}>加入重点复习</button>}
      {L !== "m" && <button className="hz-btn hz-btn--sm" onClick={() => ctx.op({ op: "move", c, to: "m" })}>⭐ 放进成就仓</button>}
      {(L === "m" || L === "f" || L === "n") && <button className="hz-btn hz-btn--sm" onClick={() => ctx.op({ op: "move", c, to: "r" })}>退回复习库</button>}
    </div>
  );
}

function Timer() {
  const [end, setEnd] = useState<number | null>(null);
  const [left, setLeft] = useState(0);
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!end) return;
    const t = setInterval(() => {
      const l = Math.max(0, Math.round((end - Date.now()) / 1000)); setLeft(l);
      if (l === 0) { setEnd(null); setDone(true); chime(); }
    }, 250);
    return () => clearInterval(t);
  }, [end]);
  const start = (m: number) => { setDone(false); setLeft(m * 60); setEnd(Date.now() + m * 60000); };
  return (
    <div className={"hz-timer hz-noprint" + (done ? " is-end" : "")}>
      <span>⏱</span>
      {end ? <><span className="t">{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</span><button className="hz-btn hz-btn--sm" onClick={() => setEnd(null)}>停止</button></>
        : <><button className="hz-btn hz-btn--sm" onClick={() => start(5)}>5分钟</button><button className="hz-btn hz-btn--sm" onClick={() => start(10)}>10分钟</button>{done && <b>时间到！🎉</b>}</>}
    </div>
  );
}
function chime() {
  try {
    const a = new AudioContext();
    [0, 0.25, 0.5].forEach((t, i) => { const o = a.createOscillator(), g = a.createGain(); o.frequency.value = [660, 880, 1046][i]; g.gain.setValueAtTime(0.25, a.currentTime + t); g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + t + 0.6); o.connect(g).connect(a.destination); o.start(a.currentTime + t); o.stop(a.currentTime + t + 0.7); });
  } catch { /* no audio */ }
}

// Recorder: record, keep on this device, play back. kind/key say what it belongs to.
function RecBox({ kind, k, label, user, blob }: { kind: "say" | "sent"; k: string; label: string; user?: string; blob: boolean }) {
  const [recs, setRecs] = useState<Rec[]>([]);
  const [on, setOn] = useState<MediaRecorder | null>(null);
  const refresh = useCallback(async () => setRecs((await recList((r) => r.key === k && r.kind === kind)).slice(0, 3)), [k, kind]);
  useEffect(() => { refresh(); }, [refresh]);
  const urls = useMemo(() => recs.map((r) => URL.createObjectURL(r.blob)), [recs]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);
  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"].find((m) => MediaRecorder.isTypeSupported?.(m)) || "";
      const r = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined); const ch: Blob[] = [];
      r.ondataavailable = (e) => e.data.size && ch.push(e.data);
      r.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop()); setOn(null);
        const b = new Blob(ch, { type: r.mimeType || "audio/webm" });
        const rec: Rec = { id: `${kind}-${Date.now()}`, kind, key: k, at: new Date().toISOString(), mime: b.type, blob: b };
        if (blob) rec.url = await backupToBlob(user, rec);
        await recPut(rec); refresh();
      };
      r.start(); setOn(r);
    } catch { alert("无法使用麦克风：请在浏览器里允许麦克风权限。"); }
  };
  return (
    <div className="hz-rec">
      {on ? <button className="hz-btn hz-btn--pink" onClick={() => on.stop()}>⏹ 停止录音</button> : <button className="hz-btn" onClick={start}>🎙 {label}</button>}
      {recs.map((r, i) => <span key={r.id} className="hz-row"><audio controls src={urls[i]} /><button className="hz-btn hz-btn--sm hz-btn--ghost" onClick={async () => { await recDel(r.id); refresh(); }}>删</button></span>)}
    </div>
  );
}

// ---------------- 今天 ----------------
function Home({ ctx }: { ctx: Ctx }) {
  const { plan, go } = ctx;
  const d = new Date(plan.date + "T12:00:00");
  const learnedToday = plan.learnedToday || [];
  const sug = plan.suggest;
  return (
    <>
      <p className="hz-eyebrow">会员独享 🔒 · 汉字认读</p>
      <h1 className="hz-title">汉字认读<small>{d.getMonth() + 1}月{d.getDate()}日 星期{WD[d.getDay()]} · 已认识 {plan.learnedCount} 字 · 成就仓 {plan.masteredCount} 字</small></h1>
      {sug && <div className={"hz-card hz-suggest hz-suggest--" + sug.kind}>
        <b>{sug.text}</b>
        <div className="hz-row" style={{ marginTop: 8 }}>
          <button className={"hz-btn" + (sug.kind === "new" || sug.kind === "both" ? " hz-btn--main" : "")} onClick={() => go("new")}>✏️ 去学新字</button>
          <button className={"hz-btn" + (sug.kind === "review" || sug.kind === "both" ? " hz-btn--main" : "")} onClick={() => go("review")}>🔁 去复习</button>
        </div>
        <p className="hz-muted" style={{ margin: "6px 0 0" }}>只是建议，学新字和复习随时都能进，顺序自己定。</p>
      </div>}
      <div className="hz-card">
        <div className="hz-stars">本周：{plan.week.days.map((x) => <span key={x.d} title={x.d}>{x.star ? "⭐" : x.planned ? "☆" : "·"}</span>)}{plan.week.sticker && <span>🎖 本周贴纸到手！</span>}</div>
        <p className="hz-muted" style={{ margin: "4px 0 0" }}>每天学完新字 + 做完复习，点亮一颗星；周一到周五 5 颗星 = 一张贴纸（已得 {plan.stickers} 张）。</p>
      </div>
      <div className="hz-card">
        <h2>✏️ 新学（学习区）{plan.catchup ? "（周末补课）" : ""} <span className="hz-muted">约 10 分钟</span></h2>
        {plan.newChars.length ? <>
          <div className="hz-k" style={{ fontSize: "2.6rem", letterSpacing: ".3em" }}>{plan.newChars.map((x) => x.c).join("")}</div>
          <p className="hz-muted">接下来要学的 {plan.newChars.length} 个新字（只显示还没学过的）{learnedToday.length ? " · 今天已学会 " + learnedToday.length + " 个：" + learnedToday.join(" ") : ""}</p>
        </> : <p className="hz-muted">新学库已经学完了！</p>}
        <button className="hz-btn hz-btn--main" onClick={() => go("new")}>开始新学 →</button>
      </div>
      <div className="hz-card">
        <h2>🔁 复习 <span className="hz-muted">约 5 分钟</span>{plan.review.done ? " ✓" : ""}</h2>
        <p className="hz-muted">先句子（传声筒），再把不会的字按“词语 → 单字”过一遍。</p>
        <div className="hz-row">
          <button className="hz-btn hz-btn--main" onClick={() => go("review")}>📣 传声筒{plan.review.done ? " ✓" : "（" + plan.review.sentences.length + " 句）"}</button>
          <button className="hz-btn" onClick={() => go("focus")}>🎯 重点复习（{plan.focus.length}）</button>
        </div>
      </div>
      {plan.quiz && <div className="hz-card"><h2>🧩 周五小测</h2><p className="hz-muted">{plan.quiz.chars.length} 张闪卡{plan.quiz.done ? "，已完成 ✓" : ""}</p><button className="hz-btn hz-btn--main" onClick={() => go("quiz")}>开始小测</button></div>}
      <div className="hz-card hz-row">
        <button className="hz-btn" onClick={() => go("board")}>⛰ 登峰图</button>
        <button className="hz-btn" onClick={() => go("vault")}>🏆 成就仓</button>
        <button className="hz-btn" onClick={() => go("libs")}>📚 字库</button>
        <button className="hz-btn" onClick={() => go("print")}>🖨 打印今天</button>
      </div>
      <p className="hz-muted">字库：{Object.entries(plan.libs).map(([k, v]) => k + " " + v).join(" · ")}。任何地方的字都能点开，单独学习或调整它在哪个库。</p>
    </>
  );
}

// ---------------- 新学：总览（白底） ----------------
function Overview({ ctx }: { ctx: Ctx }) {
  const { plan, go } = ctx;
  return (
    <>
      <h1 className="hz-title">学习区 · {plan.newChars.length} 个新字<small>按顺序点进去学：看字 → 词语 → 选一选 → 说一句。学完这一组，这里会自动换成下一组没学过的字。</small></h1>
      {plan.newChars.length ? <div className="hz-four">
        {plan.newChars.map((x, i) => (
          <a key={x.c} className="hz-tile hz-k" href={"#learn/" + x.c}><span className="num">{CN_NUM[i]}</span>{x.c}</a>
        ))}
      </div> : <p className="hz-card">新学库已经学完了！🎉 <a href="#review">去复习 →</a></p>}
      {plan.newChars.length > 0 && <button className="hz-btn hz-btn--pink" onClick={() => go("shuffle")}>都学完了 → 粉色找字游戏</button>}
      <p className="hz-muted" style={{ marginTop: 10 }}><a href="#" onClick={(e) => { e.preventDefault(); go("review"); }}>🔁 直接去复习 →</a></p>
    </>
  );
}

// ---------------- 单字页（学习四步 / 普通字卡） ----------------
function CharPage({ ctx, c, flow }: { ctx: Ctx; c: string; flow?: boolean }) {
  const { data, st, plan } = ctx;
  const info = data.chars[c];
  const [step, setStep] = useState(0);
  const [showPy, setShowPy] = useState(false);
  useEffect(() => { setStep(0); setShowPy(false); }, [c]);
  if (!info) return <p className="hz-card">没有这个字。</p>;
  const words = wordsFor(data, st, c);
  const sents = flow ? learnSents(data, st, c, 2) : sentsFor(data, st, c);
  const today = plan.newChars.map((x) => x.c);
  const idx = today.indexOf(c);
  const steps = ["① 看字", "② 词语", "③ 选一选", "④ 说一句"];
  const nextChar = !flow ? undefined : idx >= 0 ? today.slice(idx + 1)[0] : today[0];
  return (
    <>
      <div className="hz-row" style={{ justifyContent: "space-between" }}>
        <span className="hz-muted">第{info.b}册 · 第{info.l}课 {flow && idx >= 0 ? `· 今天第 ${CN_NUM[idx]} 个` : ""}</span>
        <LibTag L={libOf(st, c)} />
      </div>
      {flow && <div className="hz-steps hz-noprint">{steps.map((s, i) => <button key={i} className={i === step ? "is-on" : ""} onClick={() => setStep(i)}>{s}</button>)}</div>}
      {(!flow || step === 0) && <>
        <div className="hz-center">
          <Writer c={c} />
          <div className="hz-row" style={{ justifyContent: "center", marginTop: 8 }}>
            <Say k={charKey(c)} label="🔊 读一读" />
            <button className="hz-btn hz-btn--sm" onClick={() => setShowPy(!showPy)}>{showPy ? info.py : "拼音"}</button>
          </div>
        </div>
        <ParentNote ctx={ctx} c={c} />
      </>}
      {(!flow || step === 1) && <div className="hz-card">
        <h2>词语 <span className="hz-muted">（书里的词，先挑他认识的字组成的）</span></h2>
        <div className="hz-words">{words.map((w) => <span key={w} className="hz-word hz-k" onClick={() => play(wordKey(w))}><Text t={w} ctx={ctx} target={c} /><Say k={wordKey(w)} /></span>)}</div>
        {!words.length && <p className="hz-muted">书里没有带这个字的词。</p>}
      </div>}
      {flow && step === 2 && <Pick ctx={ctx} c={c} words={words} onDone={() => setStep(3)} />}
      {(!flow || step === 3) && <div className="hz-card">
        <h2>句子</h2>
        {sents.map((s) => <div key={s.id} className={"hz-sent hz-k" + (flow ? " hz-sent--big" : "")} onClick={() => play(sentKey(s.id))}><Text t={s.t} ctx={ctx} target={c} /> <Say k={sentKey(s.id)} /></div>)}
        {flow && <>
          <h2 style={{ marginTop: 14 }}>说一句 🎙</h2>
          <p className="hz-muted">请他用“{c}”或“{words[0] || c}”自己说一句话，录下来再听一听。</p>
          <RecBox kind="say" k={`${plan.date}:${c}`} label="录他说的句子" user={data.user} blob={data.blob} />
        </>}
      </div>}
      {flow && <div className="hz-row hz-noprint" style={{ margin: "12px 0" }}>
        {step < 3 ? <button className="hz-btn hz-btn--main" onClick={() => setStep(step + 1)}>下一步 →</button>
          : nextChar ? <button className="hz-btn hz-btn--main" onClick={() => ctx.go("learn/" + nextChar)}>下一个字：{nextChar} →</button>
            : <button className="hz-btn hz-btn--pink" onClick={() => ctx.go("shuffle")}>粉色找字游戏 →</button>}
        <button className="hz-btn" onClick={() => ctx.go("new")}>回到总览</button>
      </div>}
      <div className="hz-card hz-noprint"><h2>放到哪个库</h2><LibButtons ctx={ctx} c={c} />
        {info.sim.length > 0 && <p className="hz-muted" style={{ marginTop: 8 }}>形近字：{info.sim.map((x) => <Ch key={x} c={x} ctx={ctx} cls="hz-k" />)}{info.sim.some((x) => !data.chars[x]) ? "（灰色的书里没有）" : ""}</p>}
      </div>
    </>
  );
}

function Writer({ c }: { c: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const w = useRef<{ animateCharacter: () => void; quiz: () => void } | null>(null);
  const [fail, setFail] = useState(false);
  useEffect(() => {
    let dead = false; setFail(false);
    (async () => {
      const HW = (await import("hanzi-writer")).default;
      if (dead || !ref.current) return;
      ref.current.innerHTML = "";
      const cp = c.codePointAt(0)!.toString(16);
      w.current = HW.create(ref.current, c, {
        width: 220, height: 220, padding: 12, showOutline: true, strokeColor: "#d0021b", outlineColor: "#e8dccc", delayBetweenStrokes: 250, strokeAnimationSpeed: 1,
        charDataLoader: ((_ch: string, done: (d: any) => void, onErr: (e?: unknown) => void) => { fetch(`/hz-strokes/${cp}.json`).then((r) => r.ok ? r.json() : Promise.reject()).then(done).catch((e) => { setFail(true); onErr(e); }); }) as never,
      }) as never;
      setTimeout(() => !dead && w.current?.animateCharacter(), 300);
    })();
    return () => { dead = true; };
  }, [c]);
  return (
    <>
      {fail ? <div className="hz-big hz-k">{c}</div> : <div className="hz-writer" ref={ref} onClick={() => play(charKey(c))} />}
      {!fail && <div className="hz-row hz-noprint" style={{ justifyContent: "center", marginTop: 6 }}>
        <button className="hz-btn hz-btn--sm" onClick={() => w.current?.animateCharacter()}>▶ 笔顺</button>
        <button className="hz-btn hz-btn--sm" onClick={() => w.current?.quiz()}>✍ 描红</button>
      </div>}
    </>
  );
}

function ParentNote({ ctx, c }: { ctx: Ctx; c: string }) {
  const info = ctx.data.chars[c];
  const mine = ctx.st.notes[c] || "";
  const [edit, setEdit] = useState(false);
  const [t, setT] = useState(mine);
  useEffect(() => { setT(ctx.st.notes[c] || ""); setEdit(false); }, [c, ctx.st.notes]);
  return (
    <div className="hz-note">
      <b>给家长（AI 初稿，仅供参考）：</b>{info.note}
      {info.tip && <div style={{ marginTop: 4 }}><b>书上教法：</b>{info.tip}</div>}
      <div style={{ marginTop: 6 }}>
        {edit ? <>
          <textarea value={t} onChange={(e) => setT(e.target.value)} placeholder="我的备注：他总把它读成…… / 用什么办法记住的……" />
          <div className="hz-row"><button className="hz-btn hz-btn--sm hz-btn--main" onClick={async () => { await ctx.op({ op: "note", c, text: t }); setEdit(false); }}>保存备注</button><button className="hz-btn hz-btn--sm" onClick={() => setEdit(false)}>取消</button></div>
        </> : <>{mine && <div><b>我的备注：</b>{mine}</div>}<button className="hz-btn hz-btn--sm hz-btn--ghost" onClick={() => setEdit(true)}>✎ {mine ? "改备注" : "加备注"}</button></>}
      </div>
    </div>
  );
}

function Pick({ ctx, c, words, onDone }: { ctx: Ctx; c: string; words: string[]; onDone: () => void }) {
  const { data, plan } = ctx;
  const info = data.chars[c];
  const opts = useMemo(() => {
    const other = plan.newChars.map((x) => x.c).filter((x) => x !== c);
    const o = [c];
    const add = (x?: string) => { if (x && x !== c && !o.includes(x) && isHan(x)) o.push(x); };
    add(info.hom); add(other[Math.floor(Math.random() * other.length)]); for (const s of info.sim) add(s);
    for (const x of other) add(x);
    for (const x of data.order) { if (o.length >= 4) break; if (data.chars[x].l === info.l) add(x); }
    return shuffle(o.slice(0, 4));
  }, [c]); // eslint-disable-line react-hooks/exhaustive-deps
  const [tried, setTried] = useState<string[]>([]);
  const ok = tried.includes(c);
  const w = words[0];
  return (
    <div className="hz-card">
      <h2>听录音选合适的字</h2>
      <div className="hz-blankline hz-k">
        {w ? <span className="hz-blankword">{[...w].map((x, i) => x === c ? <span key={i} className={"hz-blankbox" + (ok ? " ok" : "")}>{ok ? c : ""}</span> : <span key={i}>{x}</span>)}</span>
          : <span className={"hz-blankbox" + (ok ? " ok" : "")}>{ok ? c : ""}</span>}
        <button className="hz-btn hz-blanksay" onClick={() => play(w ? wordKey(w) : charKey(c))} aria-label="播放">🔊</button>
      </div>
      <div className="hz-quiz">{opts.map((x) => <button key={x} className={"hz-k " + (tried.includes(x) ? (x === c ? "ok" : "no") : "")} onClick={() => { setTried([...tried, x]); if (x === c) { play(charKey(c)); setTimeout(onDone, 1200); } }}>{x}</button>)}</div>
      {ok && <p>答对了！🎉</p>}
    </div>
  );
}

// ---------------- 粉色找字游戏 ----------------
function Shuffle({ ctx }: { ctx: Ctx }) {
  const { plan, op } = ctx;
  const all = plan.newChars.map((x) => x.c);
  const order = useMemo(() => {
    let s = shuffle(all);
    for (let i = 0; i < 5 && all.length > 1 && s.every((x, j) => x === all[j]); i++) s = shuffle(all);
    return s;
  }, [all.join("")]); // eslint-disable-line react-hooks/exhaustive-deps
  const left = order.filter((c) => !plan.newChars.find((x) => x.c === c)?.learned);
  const [ask, setAsk] = useState(0);
  const askC = left[ask % Math.max(1, left.length)];
  return (
    <div className="hz-pinkpage">
      <h1 className="hz-title">粉色找字游戏 🎀<small>顺序打乱了！请他读出号码上的字，读对了点“学会了”。</small></h1>
      {left.length ? <p className="hz-prompt">{CN_NUM[order.indexOf(askC)]} 是哪个字？ <button className="hz-btn hz-btn--sm" onClick={() => setAsk(ask + 1)}>换一个</button></p> : <p className="hz-prompt">全部学会啦！🎉🎉</p>}
      <div className="hz-four">
        {order.map((c, i) => {
          const done = !left.includes(c);
          return (
            <div key={c} className={"hz-tile hz-k" + (done ? " is-done" : "")} style={{ flexDirection: "column", visibility: done ? "hidden" : "visible" }}>
              <span className="num">{CN_NUM[i]}</span>
              <span onClick={() => play(charKey(c))}>{c}</span>
              <div className="hz-row" style={{ fontSize: "1rem", fontFamily: "system-ui" }}>
                <button className="hz-btn hz-btn--sm hz-btn--main" onClick={() => op({ op: "learned", c })}>学会了</button>
                <button className="hz-btn hz-btn--sm" onClick={() => ctx.go("learn/" + c)}>再学</button>
              </div>
            </div>
          );
        })}
      </div>
      {!left.length && <div className="hz-row"><button className="hz-btn hz-btn--main" onClick={() => ctx.go("new")}>下一组新字 →</button><button className="hz-btn" onClick={() => ctx.go("review")}>去复习 →</button></div>}
    </div>
  );
}

// ---------------- 复习：传声筒 ----------------
function Review({ ctx }: { ctx: Ctx }) {
  const { plan, data } = ctx;
  const [marked, setMarked] = useState<Set<string>>(new Set(plan.review.unknown));
  const [mode, setMode] = useState<"mark" | "open">("mark");
  const [hide, setHide] = useState(false);
  const toggle = (c: string) => { const m = new Set(marked); m.has(c) ? m.delete(c) : m.add(c); setMarked(m); };
  return (
    <>
      <h1 className="hz-title">📣 传声筒<small>他照着读，每句录下来；你先别看字，听录音，把他读不出的字点成红色。</small></h1>
      {plan.review.done && <p className="hz-card">今天的传声筒做完了 ✓ 标红的字已经放进重点复习库。</p>}
      <div className="hz-row hz-noprint">
        <span className="hz-muted">点字：</span>
        <button className={"hz-btn hz-btn--sm" + (mode === "mark" ? " hz-btn--pink" : "")} onClick={() => setMode("mark")}>标记不会</button>
        <button className={"hz-btn hz-btn--sm" + (mode === "open" ? " hz-btn--main" : "")} onClick={() => setMode("open")}>打开字卡</button>
        <button className="hz-btn hz-btn--sm" onClick={() => setHide(!hide)}>{hide ? "显示句子" : "家长先遮住"}</button>
      </div>
      {plan.review.sentences.map((s, i) => (
        <div key={s.id} className="hz-card">
          <div className="hz-sent hz-k" style={{ filter: hide ? "blur(9px)" : undefined }}>{i + 1}. <Text t={s.t} ctx={ctx} onTap={mode === "mark" ? toggle : undefined} marked={marked} /></div>
          <div className="hz-row"><Say k={sentKey(s.id)} label="🔊 示范" /></div>
          <RecBox kind="sent" k={`${plan.date}:${s.id}`} label="录他读这一句" user={data.user} blob={data.blob} />
        </div>
      ))}
      {!plan.review.sentences.length && <p className="hz-card">今天没有可复习的句子。</p>}
      <div className="hz-card">
        <p>标红的字（{marked.size}）：<span className="hz-k" style={{ fontSize: "1.6rem" }}>{[...marked].join(" ") || "无"}</span></p>
        <button className="hz-btn hz-btn--main" onClick={async () => { await ctx.op({ op: "review", unknown: [...marked] }); ctx.go("focus"); }}>{plan.review.done ? "更新标记" : "完成传声筒"} → 重点复习</button>
        <p className="hz-muted">没标红的字自动进入下一轮复习（隔 1、2、4、7、15、30、60 天）。</p>
      </div>
    </>
  );
}

// ---------------- 重点复习：词语 → 单字 ----------------
function Focus({ ctx }: { ctx: Ctx }) {
  const { plan, data, st } = ctx;
  const list = plan.focus;
  const [i, setI] = useState(0);
  const [showChar, setShowChar] = useState(false);
  useEffect(() => setShowChar(false), [i]);
  if (!list.length) return <><h1 className="hz-title">🎯 重点复习</h1><p className="hz-card">重点复习库是空的 👍</p></>;
  const c = list[Math.min(i, list.length - 1)];
  const sim = data.chars[c].sim.filter((x) => list.includes(x));
  return (
    <>
      <h1 className="hz-title">🎯 重点复习 {Math.min(i, list.length - 1) + 1}/{list.length}<small>先读词语，再认单字。会了就放回复习库或成就仓。</small></h1>
      <div className="hz-card">
        <h2>词语</h2>
        <div className="hz-words">{wordsFor(data, st, c, 5).map((w) => <span key={w} className="hz-word hz-k"><Text t={w} ctx={ctx} target={c} /><Say k={wordKey(w)} /></span>)}</div>
      </div>
      <div className="hz-card hz-center">
        {showChar ? <><div className="hz-big hz-k" onClick={() => play(charKey(c))}>{c}</div><Say k={charKey(c)} label="🔊" /></> : <button className="hz-btn hz-btn--main" onClick={() => setShowChar(true)}>再看单字 →</button>}
        {sim.length > 0 && <p className="hz-muted">形近字一起比一比：{sim.map((x) => <Ch key={x} c={x} ctx={ctx} cls="hz-k" />)}</p>}
        <ParentNote ctx={ctx} c={c} />
      </div>
      <div className="hz-row">
        <button className="hz-btn hz-btn--main" onClick={() => ctx.op({ op: "move", c, to: "r" })}>会了 → 复习库</button>
        <button className="hz-btn" onClick={() => ctx.op({ op: "move", c, to: "m" })}>⭐ 成就仓</button>
        <button className="hz-btn" onClick={() => setI((i + 1) % list.length)}>下一个</button>
        <button className="hz-btn hz-btn--ghost" onClick={() => ctx.op({ op: "move", c, to: "n" })}>重新新学</button>
      </div>
    </>
  );
}

// ---------------- 周五小测 ----------------
function Quiz({ ctx }: { ctx: Ctx }) {
  const q = ctx.plan.quiz;
  const [i, setI] = useState(0);
  const [res, setRes] = useState<Record<string, boolean>>({});
  if (!q) return <p className="hz-card">今天没有小测（每周五）。</p>;
  const c = q.chars[i];
  const finish = async () => { await ctx.op({ op: "quiz", known: q.chars.filter((x) => res[x]), unknown: q.chars.filter((x) => res[x] === false) }); ctx.go(""); };
  return (
    <>
      <h1 className="hz-title">🧩 周五小测 {Math.min(i + 1, q.chars.length)}/{q.chars.length}</h1>
      {i < q.chars.length ? <div className="hz-card hz-center">
        <div className="hz-big hz-k" style={{ fontSize: "9rem" }}>{c}</div>
        <div className="hz-row" style={{ justifyContent: "center" }}>
          <button className="hz-btn hz-btn--main" onClick={() => { setRes({ ...res, [c]: true }); setI(i + 1); }}>✓ 认识</button>
          <button className="hz-btn hz-btn--pink" onClick={() => { setRes({ ...res, [c]: false }); setI(i + 1); }}>✗ 不认识</button>
          <Say k={charKey(c)} label="🔊 听答案" />
        </div>
      </div> : <div className="hz-card">
        <p>认识 {Object.values(res).filter(Boolean).length} 个，不认识：<span className="hz-k" style={{ fontSize: "1.6rem" }}>{q.chars.filter((x) => res[x] === false).join(" ") || "无 🎉"}</span></p>
        <button className="hz-btn hz-btn--main" onClick={finish}>保存结果</button>
        <p className="hz-muted">不认识的字放进重点复习库，认识的字进入下一轮复习。</p>
      </div>}
    </>
  );
}

// ---------------- 登峰图 ----------------
function Board({ ctx }: { ctx: Ctx }) {
  const { data, st, plan } = ctx;
  const [open, setOpen] = useState<number | null>(null);
  const learned = useMemo(() => {
    const idx = new Map(data.order.map((c, i) => [c, i]));
    return Object.entries(st.ch).filter(([, s]) => s.L !== "n").sort((a, b) => (a[1].la || "").localeCompare(b[1].la || "") || (idx.get(a[0]) ?? 1e9) - (idx.get(b[0]) ?? 1e9)).map(([c]) => c);
  }, [data, st]);
  const n = learned.length;
  const rows = Array.from({ length: 10 }, (_, r) => 9 - r); // top row first
  return (
    <>
      <h1 className="hz-title">⛰ 登峰图：目标 1000 字<small>已认识 <b>{n}</b> 字 · 每格 10 字 · 每 100 字一个好朋友在等他 · 点头像看这一段的字</small></h1>
      <div className="hz-row hz-noprint" style={{ marginBottom: 8 }}><button className="hz-btn hz-btn--sm" onClick={() => print()}>🖨 打印登峰图</button></div>
      <div className="hz-board">
        <div className="hz-center" style={{ position: "relative", fontSize: "1.4rem" }}>🚩 1000 字 山顶</div>
        {rows.map((r) => {
          const rev = r % 2 === 1;
          return (
            <div key={r} className={"hz-brow" + (rev ? " rev" : "")}>
              <div className="hz-cells">
                {Array.from({ length: 10 }, (_, j) => {
                  const lo = r * 100 + j * 10, fill = Math.max(0, Math.min(10, n - lo));
                  return <div key={j} className={"hz-cell" + (fill >= 10 ? " on" : fill > 0 ? " part" : "") + (n > lo && n <= lo + 10 ? " me" : "")} style={{ ["--p" as string]: fill * 10 + "%" }}>{n > lo && n <= lo + 10 ? "👧" : lo + 10}</div>;
                })}
              </div>
              <button className={"hz-station " + (n >= (r + 1) * 100 ? "on" : "off")} onClick={() => setOpen(r)}>
                <img src={`/api/hanzi/a/m${r}?v=${encodeURIComponent(data.built || "1")}`} alt={MASCOTS[r]} /><span>{(r + 1) * 100}字</span>
              </button>
            </div>
          );
        })}
        <div className="hz-center" style={{ position: "relative" }}>🏠 起点</div>
      </div>
      <p className="hz-muted">站点：{MASCOTS.map((m, i) => `${(i + 1) * 100} ${m}`).join(" · ")}。⭐ = 成就仓里的字。</p>
      <div className="hz-printonly"><h2>已认识的字（{n}）</h2><p className="hz-k" style={{ fontSize: "14pt", letterSpacing: ".15em" }}>{learned.join("")}</p></div>
      {open !== null && <div className="hz-sheet hz-noprint" onClick={() => setOpen(null)}><div onClick={(e) => e.stopPropagation()}>
        <div className="hz-row" style={{ justifyContent: "space-between" }}><h2 style={{ margin: 0 }}>{MASCOTS[open]} · {open * 100 + 1}–{(open + 1) * 100} 字</h2><button className="hz-btn hz-btn--sm" onClick={() => setOpen(null)}>关闭</button></div>
        <p className="hz-muted">到这里为止认识了 {Math.min(n, (open + 1) * 100)} 字。点字可以调整它在哪个库。</p>
        <div className="hz-list hz-k">{learned.slice(open * 100, (open + 1) * 100).map((c) => <span key={c} className="hz-ch" onClick={() => ctx.open(c)}>{c}{st.ch[c].L === "m" && <sup>⭐</sup>}{st.ch[c].L === "f" && <sup>❗</sup>}</span>)}</div>
        {learned.length <= open * 100 && <p>还没走到这里，加油！还差 {open * 100 + 1 - n} 字。</p>}
      </div></div>}
      <p className="hz-muted">今天：{plan.learnedCount} 字，成就仓 {plan.masteredCount} 字。</p>
    </>
  );
}

// ---------------- 成就仓 ----------------
function Vault({ ctx }: { ctx: Ctx }) {
  const { data, st } = ctx;
  const mastered = Object.entries(st.ch).filter(([, s]) => s.L === "m").map(([c]) => c);
  const [photos, setPhotos] = useState<Rec[]>([]);
  const [big, setBig] = useState<string | null>(null);
  const refresh = useCallback(async () => setPhotos(await recList((r) => r.kind === "photo")), []);
  useEffect(() => { refresh(); }, [refresh]);
  const urls = useMemo(() => photos.map((p) => URL.createObjectURL(p.blob)), [photos]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);
  const add = async (f: File | undefined) => {
    if (!f) return;
    const blob = await shrink(f);
    const rec: Rec = { id: "photo-" + Date.now(), kind: "photo", key: "vault", at: new Date().toISOString(), mime: blob.type, blob };
    if (data.blob) rec.url = await backupToBlob(data.user, rec);
    await recPut(rec); refresh();
  };
  return (
    <>
      <h1 className="hz-title">🏆 成就仓<small>完全掌握的字（家长手动放进来）+ 练习纸、封面照片</small></h1>
      <div className="hz-card">
        <h2>掌握的字（{mastered.length}）</h2>
        <div className="hz-list hz-k">{mastered.map((c) => <span key={c} className="hz-ch" onClick={() => ctx.open(c)}>{c}</span>)}</div>
        {!mastered.length && <p className="hz-muted">还没有。字卡页点“⭐ 放进成就仓”。玩游戏时发现忘了，点开字卡“退回复习库”。</p>}
      </div>
      <div className="hz-card">
        <h2>照片</h2>
        <label className="hz-btn hz-btn--main hz-noprint">📷 拍照 / 选照片<input type="file" accept="image/*" capture="environment" hidden onChange={(e) => add(e.target.files?.[0])} /></label>
        <p className="hz-muted">{data.blob ? "照片存在这台设备上，并备份到服务器私有存储。" : "照片存在这台手机/浏览器里（服务器存储还没开通），换设备看不到。"}</p>
        <div className="hz-photos">{photos.map((p, i) => <img key={p.id} src={urls[i]} alt="" onClick={() => setBig(urls[i])} />)}</div>
      </div>
      {big && <div className="hz-sheet" onClick={() => setBig(null)}><div><img src={big} alt="" style={{ width: "100%" }} /><p className="hz-row"><button className="hz-btn" onClick={async () => { const p = photos[urls.indexOf(big)]; if (p && confirm("删除这张照片？")) { await recDel(p.id); setBig(null); refresh(); } }}>删除</button><button className="hz-btn">关闭</button></p></div></div>}
    </>
  );
}
async function shrink(f: File): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(f);
    const s = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const cv = document.createElement("canvas"); cv.width = Math.round(bmp.width * s); cv.height = Math.round(bmp.height * s);
    cv.getContext("2d")!.drawImage(bmp, 0, 0, cv.width, cv.height);
    return await new Promise((res) => cv.toBlob((b) => res(b || f), "image/jpeg", 0.85));
  } catch { return f; }
}

// ---------------- 字库 ----------------
function Libs({ ctx, initial }: { ctx: Ctx; initial: Lib }) {
  const { data, st } = ctx;
  const [tab, setTab] = useState<Lib>(LIBS.some((x) => x.k === initial) ? initial : "r");
  const list = useMemo(() => {
    if (tab === "n") {
      const out: string[] = [], seen = new Set<string>();
      for (const c of [...st.extra, ...data.order.filter((c) => data.chars[c].l >= 21)]) if (!seen.has(c) && (!st.ch[c] || st.ch[c].L === "n")) { seen.add(c); out.push(c); }
      return out;
    }
    return data.order.filter((c) => st.ch[c]?.L === tab);
  }, [tab, st, data]);
  return (
    <>
      <h1 className="hz-title">📚 字库</h1>
      <div className="hz-tabs">{LIBS.map((l) => <button key={l.k} className={tab === l.k ? "is-on" : ""} onClick={() => setTab(l.k)}>{l.name}</button>)}</div>
      <p className="hz-muted">{list.length} 字{tab === "n" ? "，按书的顺序排队（退回新学的字排最前）" : tab === "r" ? "，按间隔自动出现在传声筒的句子里" : ""}。点字打开字卡。</p>
      <div className="hz-list hz-k">{list.map((c) => <span key={c} className="hz-ch" onClick={() => ctx.open(c)}>{c}</span>)}</div>
    </>
  );
}

// ---------------- 打印 ----------------
function PrintToday({ ctx }: { ctx: Ctx }) {
  const { plan, data, st } = ctx;
  return (
    <>
      <div className="hz-noprint hz-row"><button className="hz-btn hz-btn--main" onClick={() => print()}>🖨 打印</button><span className="hz-muted">字卡每页 4 张，沿虚线剪开。</span></div>
      <h1 className="hz-title">汉字认读 · {plan.date}</h1>
      <div className="hz-printcards hz-four">{plan.newChars.map((x) => <div key={x.c} className="hz-tile hz-k" style={{ cursor: "default" }}>{x.c}</div>)}</div>
      <div className="hz-card"><h2>词语</h2>{plan.newChars.map((x) => <p key={x.c} className="hz-k" style={{ fontSize: "1.5rem" }}>{wordsFor(data, st, x.c, 6).join("　")}</p>)}</div>
      <div className="hz-card"><h2>句子</h2>{plan.newChars.flatMap((x) => sentsFor(data, st, x.c, 2)).filter((s, i, a) => a.findIndex((y) => y.id === s.id) === i).map((s) => <p key={s.id} className="hz-k hz-sent">{s.t}</p>)}</div>
      <div className="hz-card"><h2>传声筒</h2>{plan.review.sentences.map((s, i) => <p key={s.id} className="hz-k hz-sent">{i + 1}. {s.t}</p>)}</div>
    </>
  );
}
