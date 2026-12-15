"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Matcher, splitSentences, type Lang } from "@/lib/prompter/core";
import "./prompter.css";

type Settings = { font: number; lh: number; mirror: boolean; speed: number; follow: "manual" | "voice"; lang: "auto" | "zh-CN" | "en-US" };
const DEF: Settings = { font: 44, lh: 1.7, mirror: false, speed: 40, follow: "manual", lang: "auto" };
const KEY = "ttp.v1";
const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n));
type Listen = "off" | "starting" | "on" | "reconnect";

export default function PrompterApp() {
  const [script, setScript] = useState("");
  const [st, setSt] = useState<Settings>(DEF);
  const [mode, setMode] = useState<"edit" | "prompt">("edit");
  const [cur, setCur] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [listen, setListen] = useState<Listen>("off");
  const [heard, setHeard] = useState("");
  const [msg, setMsg] = useState("");
  const [supported, setSupported] = useState(true);
  const [lastErr, setLastErr] = useState("");
  const [score, setScore] = useState(0);
  const [showDiag, setShowDiag] = useState(true);
  const [raw, setRaw] = useState("");
  const [diag, setDiag] = useState({ starts: 0, results: 0, matched: 0, err: "" });
  const quickEnds = useRef(0);
  const netFails = useRef(0);
  const [panel, setPanel] = useState(false);
  const [barHidden, setBarHidden] = useState(false);
  const [full, setFull] = useState(false);
  const [canFull, setCanFull] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const offsetsRef = useRef<number[]>([]);
  const curRef = useRef(0);
  const jumpUntil = useRef(0);
  const matcherRef = useRef<Matcher | null>(null);
  const recRef = useRef<any>(null);
  const wantRef = useRef(false);
  const carryRef = useRef("");
  const timerRef = useRef<number | undefined>(undefined);
  const stRef = useRef(st);
  stRef.current = st;

  const sentences = useMemo(() => splitSentences(script), [script]);
  const sentsRef = useRef(sentences);
  sentsRef.current = sentences;
  const paras = useMemo(() => {
    const out: { s: string; i: number }[][] = [];
    sentences.forEach((s, i) => {
      if (s.start || !out.length) out.push([]);
      out[out.length - 1].push({ s: s.text, i });
    });
    return out;
  }, [sentences]);

  // ---------- 载入 / 自动保存 ----------
  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const o = JSON.parse(raw);
        if (typeof o.script === "string") setScript(o.script);
        if (o.st) setSt({ ...DEF, ...o.st, follow: "manual" });
        if (typeof o.cur === "number") { setCur(o.cur); curRef.current = o.cur; }
      }
    } catch { /* ignore */ }
    const w = window as any;
    setSupported(!!(w.SpeechRecognition || w.webkitSpeechRecognition));
    const d = document as any;
    setCanFull(!!(d.fullscreenEnabled || d.webkitFullscreenEnabled));
    setLoaded(true);
  }, []);
  useEffect(() => {
    if (!loaded) return;
    const t = setTimeout(() => {
      try { localStorage.setItem(KEY, JSON.stringify({ script, st, cur })); } catch { setMsg("浏览器存储已满，文案可能没保存成功。"); }
    }, 300);
    return () => clearTimeout(t);
  }, [script, st, cur, loaded]);
  useEffect(() => {
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = ""; };
  }, []);
  useEffect(() => {
    const on = () => setFull(!!(document.fullscreenElement || (document as any).webkitFullscreenElement));
    document.addEventListener("fullscreenchange", on);
    document.addEventListener("webkitfullscreenchange", on);
    return () => { document.removeEventListener("fullscreenchange", on); document.removeEventListener("webkitfullscreenchange", on); };
  }, []);

  // 提词时保持屏幕常亮
  useEffect(() => {
    if (mode !== "prompt") return;
    let lock: any;
    const req = async () => { try { lock = await (navigator as any).wakeLock?.request("screen"); } catch { /* ignore */ } };
    req();
    const vis = () => { if (document.visibilityState === "visible") req(); };
    document.addEventListener("visibilitychange", vis);
    return () => { document.removeEventListener("visibilitychange", vis); try { lock?.release(); } catch { /* ignore */ } };
  }, [mode]);

  // ---------- 匹配器 ----------
  useEffect(() => {
    matcherRef.current = new Matcher(sentences.map((s) => s.text));
    matcherRef.current.reset(curRef.current);
    if (curRef.current >= sentences.length) { curRef.current = 0; setCur(0); }
  }, [sentences]);

  // ---------- 排版测量 / 高亮 ----------
  const measure = useCallback(() => {
    const sc = scrollRef.current;
    if (!sc) return;
    const base = sc.getBoundingClientRect().top - sc.scrollTop;
    const spans = sc.querySelectorAll<HTMLElement>("[data-i]");
    const arr: number[] = new Array(spans.length);
    spans.forEach((el) => { arr[Number(el.dataset.i)] = el.getBoundingClientRect().top - base; });
    offsetsRef.current = arr;
  }, []);
  const scrollToIdx = useCallback((i: number, smooth: boolean) => {
    const sc = scrollRef.current;
    const off = offsetsRef.current[i];
    if (!sc || off === undefined) return;
    sc.scrollTo({ top: Math.max(0, off - sc.clientHeight * 0.3), behavior: smooth ? "smooth" : "auto" });
  }, []);
  useEffect(() => {
    if (mode !== "prompt") return;
    measure();
    scrollToIdx(curRef.current, false);
    const c = contentRef.current;
    const ro = typeof ResizeObserver !== "undefined" && c ? new ResizeObserver(() => measure()) : null;
    if (ro && c) ro.observe(c);
    const onR = () => { measure(); };
    window.addEventListener("resize", onR);
    return () => { ro?.disconnect(); window.removeEventListener("resize", onR); };
  }, [mode, paras, st.font, st.lh, full, barHidden, measure, scrollToIdx]);
  useEffect(() => {
    if (mode !== "prompt") return;
    const spans = scrollRef.current?.querySelectorAll<HTMLElement>("[data-i]");
    spans?.forEach((el) => {
      const i = Number(el.dataset.i);
      el.classList.toggle("cur", i === cur);
      el.classList.toggle("past", i < cur);
    });
  }, [cur, mode, paras]);

  const go = useCallback((i: number, smooth = true) => {
    const n = sentsRef.current.length;
    if (!n) return;
    i = clamp(i, 0, n - 1);
    curRef.current = i;
    setCur(i);
    matcherRef.current?.reset(i);
    jumpUntil.current = performance.now() + (smooth ? 900 : 150);
    scrollToIdx(i, smooth);
  }, [scrollToIdx]);

  // ---------- 手动：自动滚动 ----------
  useEffect(() => {
    if (mode !== "prompt" || !playing || st.follow !== "manual") return;
    const sc = scrollRef.current;
    if (!sc) return;
    let raf = 0, last = performance.now(), pos = sc.scrollTop, setTo = pos;
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (Math.abs(sc.scrollTop - setTo) > 2.5) pos = sc.scrollTop; // 用户自己拖动了
      pos += stRef.current.speed * dt;
      const max = sc.scrollHeight - sc.clientHeight;
      if (pos >= max - 1) { sc.scrollTop = max; setPlaying(false); return; }
      sc.scrollTop = pos; setTo = pos;
      if (now > jumpUntil.current) {
        const line = sc.scrollTop + sc.clientHeight * 0.3 + 4;
        const offs = offsetsRef.current;
        let lo = 0, hi = offs.length - 1, ans = 0;
        while (lo <= hi) { const mid = (lo + hi) >> 1; if (offs[mid] <= line) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
        if (ans !== curRef.current) { curRef.current = ans; setCur(ans); matcherRef.current?.reset(ans); }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [mode, playing, st.follow]);
  const onUserScroll = () => {
    // 暂停时手动拖动，当前句跟着走（语音模式不动）
    if (mode !== "prompt" || playing || stRef.current.follow !== "manual" || performance.now() < jumpUntil.current) return;
    const sc = scrollRef.current;
    if (!sc) return;
    const line = sc.scrollTop + sc.clientHeight * 0.3 + 4;
    const offs = offsetsRef.current;
    let lo = 0, hi = offs.length - 1, ans = 0;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (offs[mid] <= line) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
    if (ans !== curRef.current) { curRef.current = ans; setCur(ans); matcherRef.current?.reset(ans); }
  };

  // ---------- 语音跟随（v4：混合模式不切换识别语言） ----------
  const recObjRef = useRef<any>(null);
  const runningRef = useRef(false);
  const activeLangRef = useRef<Lang>("zh-CN");
  const [activeLang, setActiveLang] = useState<Lang>("zh-CN");
  const lastRecentRef = useRef("");
  const setActive = (l: Lang) => { activeLangRef.current = l; setActiveLang(l); };
  /** 混合(默认) 和 中：识别一直用 zh-CN；EN：一直用 en-US */
  const wantLang = (): Lang => (stRef.current.lang === "en-US" ? "en-US" : "zh-CN");

  const killRec = useCallback(() => {
    clearTimeout(timerRef.current);
    const r = recRef.current;
    recRef.current = null;
    runningRef.current = false;
    if (r) { r.onend = null; r.onerror = null; r.onresult = null; r.onstart = null; try { r.abort(); } catch { /* ignore */ } }
    recObjRef.current = null;
  }, []);
  const startRecRef = useRef<() => void>(() => {});

  const startRec = useCallback(() => {
    const w = window as any;
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR || !wantRef.current) return;
    if (runningRef.current) return;
    clearTimeout(timerRef.current);
    let rec: any = recObjRef.current;
    if (!rec) {
      try { rec = new SR(); } catch (e) { setLastErr("无法创建语音识别：" + String(e)); return; }
      recObjRef.current = rec;
    }
    recRef.current = rec;
    const lang = wantLang();
    setActive(lang);
    rec.lang = lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    let finals = "";
    let latest = "";
    let gotResult = false;
    const startedAt = Date.now();
    rec.onstart = () => { runningRef.current = true; setListen("on"); setDiag((d) => ({ ...d, starts: d.starts + 1 })); };
    rec.onresult = (e: any) => {
      // 临时结果一到就处理，不等 final
      let fin = "", all = "";
      const res = e.results || [];
      for (let i = 0; i < res.length; i++) {
        const t = String(res[i]?.[0]?.transcript ?? "").trim();
        all += (all ? " " : "") + t;
        if (res[i]?.isFinal) fin += (fin ? " " : "") + t;
      }
      finals = fin;
      latest = all;
      if (all) gotResult = true;
      netFails.current = 0;
      setLastErr((x) => (x === "no-speech" || x === "network" ? "" : x));
      const carried = carryRef.current ? carryRef.current + " " + all : all;
      lastRecentRef.current = carried;
      setHeard(carried.slice(-60));
      setRaw(all.slice(-80));
      setDiag((d) => ({ ...d, results: d.results + 1 }));
      const m = matcherRef.current;
      if (!m) return;
      const r = m.update(carried);
      let idx = r.index, moved = r.moved;
      let adv = false;
      if (!moved && m.maybeAdvance(carried)) { idx = m.cur; moved = true; adv = true; }
      setScore(r.score);
      if (moved && idx !== curRef.current) { setDiag((d) => ({ ...d, matched: d.matched + 1 })); go(idx, true); }
      if (moved) matcherRef.current?.mark(carried, adv);
    };
    rec.onerror = (e: any) => {
      const code = String(e?.error || "unknown");
      setDiag((d) => ({ ...d, err: code }));
      if (code === "not-allowed" || code === "service-not-allowed") {
        wantRef.current = false;
        setLastErr(code);
        setMsg("请允许麦克风：点地址栏左边的锁或麦克风图标，把「麦克风」设为允许，然后刷新页面再点「开始听」。");
      } else if (code === "audio-capture") {
        wantRef.current = false;
        setLastErr(code);
        setMsg("没检测到麦克风，请检查电脑/手机的麦克风，或关掉正在占用麦克风的软件。");
      } else if (code === "network") {
        netFails.current++;
        setLastErr(code);
        setMsg("语音服务连不上（需要能访问语音识别服务）。请检查网络。");
      } else if (code === "language-not-supported") {
        setLastErr(code);
        setMsg("这个浏览器不支持当前识别语言，请换一种语言模式。");
      } else if (code === "no-speech") {
        setLastErr(code);
      } else if (code !== "aborted") {
        setLastErr(code);
        setMsg("语音识别出错：" + code);
      }
    };
    rec.onend = () => {
      const piece = finals || latest;
      if (piece) carryRef.current = (carryRef.current ? carryRef.current + " " + piece : piece).slice(-120);
      runningRef.current = false;
      if (recRef.current === rec) recRef.current = null;
      if (!wantRef.current) { setListen("off"); return; }
      setListen("reconnect");
      const lived = Date.now() - startedAt;
      if (!gotResult && lived < 1500) quickEnds.current++; else if (gotResult || lived > 4000) quickEnds.current = 0;
      if (quickEnds.current >= 6) {
        wantRef.current = false;
        setListen("off");
        setMsg("语音识别一直马上就停了，没听到内容。请刷新页面重试；如果还是不行，请截图下面的诊断信息发给我。");
        return;
      }
      const delay = netFails.current ? Math.min(8000, 800 * netFails.current) : quickEnds.current ? 600 : 200;
      clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => startRecRef.current(), delay);
    };
    try { rec.start(); runningRef.current = true; setListen((l) => (l === "on" ? l : "starting")); }
    catch (e: any) {
      const name = String(e?.name || e);
      runningRef.current = false;
      setDiag((d) => ({ ...d, err: "start:" + name }));
      quickEnds.current++;
      if (quickEnds.current >= 6) { wantRef.current = false; setListen("off"); setMsg("语音识别启动失败：" + name); return; }
      timerRef.current = window.setTimeout(() => startRecRef.current(), 700);
    }
  }, [go]);
  startRecRef.current = startRec;

  const startVoice = useCallback(() => {
    setMsg("");
    setLastErr("");
    wantRef.current = true;
    carryRef.current = "";
    lastRecentRef.current = "";
    quickEnds.current = 0;
    netFails.current = 0;
    setHeard("");
    setRaw("");
    setListen("starting");
    matcherRef.current?.reset(curRef.current);
    startRec();
  }, [startRec]);
  const stopVoice = useCallback(() => {
    wantRef.current = false;
    killRec();
    setListen("off");
  }, [killRec]);
  useEffect(() => () => { wantRef.current = false; killRec(); }, [killRec]);
  useEffect(() => { if (mode !== "prompt" || st.follow !== "voice") { if (wantRef.current) stopVoice(); } }, [mode, st.follow, stopVoice]);
  const prevFollow = useRef(st.follow);
  useEffect(() => {
    const was = prevFollow.current;
    prevFollow.current = st.follow;
    if (mode === "prompt" && st.follow === "voice" && was !== "voice" && supported && !wantRef.current) startVoice();
  }, [st.follow, mode, supported, startVoice]);
  // 只有在 混合/中（zh-CN）和 EN（en-US）之间切换时才重开识别
  const prevWant = useRef<Lang | null>(null);
  useEffect(() => {
    const l = st.lang === "en-US" ? "en-US" : "zh-CN";
    if (prevWant.current === null) { prevWant.current = l; return; }
    if (prevWant.current === l) return;
    prevWant.current = l;
    if (!wantRef.current) { setActive(l); return; }
    killRec();
    carryRef.current = "";
    setActive(l);
    timerRef.current = window.setTimeout(() => startRecRef.current(), 150);
  }, [st.lang, killRec]);
  const cycleLang = () => {
    const order: Settings["lang"][] = ["auto", "zh-CN", "en-US"];
    const next = order[(order.indexOf(stRef.current.lang) + 1) % 3];
    upd({ lang: next });
  };

  // ---------- 键盘 ----------
  useEffect(() => {
    if (mode !== "prompt") return;
    const onKey = (e: KeyboardEvent) => {
      const tg = e.target as HTMLElement;
      if (tg && (tg.tagName === "TEXTAREA" || (tg.tagName === "INPUT" && (tg as HTMLInputElement).type !== "range" && (tg as HTMLInputElement).type !== "checkbox"))) return;
      if (e.code === "Space") {
        e.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur?.();
        if (stRef.current.follow === "voice") { wantRef.current ? stopVoice() : startVoice(); }
        else setPlaying((p) => !p);
      } else if (["ArrowDown", "ArrowRight", "PageDown"].includes(e.key)) { e.preventDefault(); go(curRef.current + 1); }
      else if (["ArrowUp", "ArrowLeft", "PageUp"].includes(e.key)) { e.preventDefault(); go(curRef.current - 1); }
      else if (e.key === "Home") { e.preventDefault(); go(0); }
      else if (e.key === "End") { e.preventDefault(); go(sentsRef.current.length - 1); }
      else if (e.key === "+" || e.key === "=") setSt((s) => ({ ...s, font: clamp(s.font + 4, 20, 140) }));
      else if (e.key === "-") setSt((s) => ({ ...s, font: clamp(s.font - 4, 20, 140) }));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, go, startVoice, stopVoice]);

  const toggleFull = () => {
    const el = rootRef.current as any;
    const d = document as any;
    try {
      if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
      else (el.requestFullscreen || el.webkitRequestFullscreen).call(el);
    } catch { /* ignore */ }
  };
  const setFollow = (f: "manual" | "voice") => {
    if (f === "voice" && !supported) return;
    setPlaying(false);
    setSt((s) => ({ ...s, follow: f }));
  };
  const startPrompt = () => {
    if (!sentences.length) { setMsg("先在上面粘贴文案。"); return; }
    setMsg("");
    const i = curRef.current >= sentences.length ? 0 : curRef.current;
    curRef.current = i; setCur(i);
    setMode("prompt");
  };
  const clearAll = () => {
    if (script && !confirm("确定清空全部文案吗？清空后无法恢复。")) return;
    setScript(""); setCur(0); curRef.current = 0;
  };
  const upd = (p: Partial<Settings>) => setSt((s) => ({ ...s, ...p }));
  const chars = script.replace(/\s/g, "").length;

  const langName = st.lang === "auto" ? "混合" : activeLang === "zh-CN" ? "中文" : "English";

  if (mode === "edit") {
    return (
      <div className="ttp-root" ref={rootRef}>
        <div className="ttp-edit">
          <div className="row">
            <h1><a href="/plan/studio" style={{ fontSize: 14, color: "#9a9a9a", textDecoration: "none", marginRight: 10 }}>← 工作台</a>🎤 提词器</h1>
            <div>
              <button onClick={clearAll} disabled={!script}>清空</button>
              <button className="pri" onClick={startPrompt}>开始提词 ▶</button>
            </div>
          </div>
          {!supported && loaded && <div className="ttp-warn">当前浏览器不支持语音识别（比如 Firefox、部分 iPhone 浏览器），只能用「手动」模式：自动滚动、点句子、方向键。想用语音跟随，请在电脑上用 Chrome 或 Edge。</div>}
          {msg && <div className="ttp-err">{msg}</div>}
          <textarea
            value={script}
            onChange={(e) => { setScript(e.target.value); }}
            placeholder={"把文案粘贴到这里，中文、英文都可以，长度不限。\n\n每句话会自动分开；换行 = 新的一段。"}
            spellCheck={false}
            autoFocus
          />
          <div className="ttp-hint">共 {chars} 字（{sentences.length} 句）· 自动保存在这台设备的浏览器里，换设备或清除浏览器数据后不会同步。</div>
        </div>
      </div>
    );
  }

  const progress = sentences.length > 1 ? (cur / (sentences.length - 1)) * 100 : 100;
  return (
    <div className="ttp-root" ref={rootRef}>
      {!barHidden ? (
        <div className="ttp-bar">
          <button onClick={() => { setPlaying(false); stopVoice(); setMode("edit"); }} title="回到编辑">✎ 编辑</button>
          <button onClick={() => go(cur - 1)} title="上一句（↑ / ←）" aria-label="上一句">◀</button>
          {st.follow === "manual" ? (
            <button className={playing ? "on" : "pri"} onClick={() => setPlaying((p) => !p)} title="播放/暂停（空格）">{playing ? "⏸ 暂停" : "▶ 播放"}</button>
          ) : (
            <button className={listen !== "off" ? "on" : "pri"} onClick={() => (wantRef.current ? stopVoice() : startVoice())} title="开始/停止听（空格）">{listen !== "off" ? "⏹ 停止" : "🎤 开始听"}</button>
          )}
          <button onClick={() => go(cur + 1)} title="下一句（↓ / →）" aria-label="下一句">▶</button>
          <div className="ttp-seg" role="group" aria-label="模式">
            <button className={st.follow === "manual" ? "on" : ""} onClick={() => setFollow("manual")}>手动</button>
            <button className={st.follow === "voice" ? "on" : ""} onClick={() => setFollow("voice")} disabled={!supported} title={supported ? "" : "这个浏览器不支持语音识别"}>语音</button>
          </div>
          {st.follow === "voice" && <button className="ttp-lang" onClick={cycleLang} title="识别语言：点一下切换 混合 → 中 → EN">{st.lang === "auto" ? "混合" : st.lang === "zh-CN" ? "中" : "EN"}</button>}
          <span className="ttp-sp" />
          <button onClick={() => setPanel((p) => !p)} className={panel ? "on" : ""}>⚙ 设置</button>
          {canFull && <button onClick={toggleFull} title="全屏">{full ? "退出全屏" : "⛶ 全屏"}</button>}
          <button onClick={() => { setBarHidden(true); setPanel(false); }} title="隐藏工具栏" aria-label="隐藏工具栏">⌃</button>
          {panel && (
            <div className="ttp-panel">
              <label>字号 {st.font}px<input type="range" min={20} max={140} step={2} value={st.font} onChange={(e) => upd({ font: Number(e.target.value) })} /></label>
              <label>行距 {st.lh.toFixed(1)}<input type="range" min={1.2} max={2.6} step={0.1} value={st.lh} onChange={(e) => upd({ lh: Number(e.target.value) })} /></label>
              <label>滚动速度（手动）{st.speed}<input type="range" min={5} max={250} step={5} value={st.speed} onChange={(e) => upd({ speed: Number(e.target.value) })} /></label>
              <label>语音识别语言（当前：{langName}）
                <span className="ttp-seg" role="group">
                  {([["auto", "混合"], ["zh-CN", "中"], ["en-US", "EN"]] as const).map(([v, t]) => (
                    <button key={v} className={st.lang === v ? "on" : ""} onClick={() => upd({ lang: v })}>{t}</button>
                  ))}
                </span>
              </label>
              <label className="chk"><input type="checkbox" checked={st.mirror} onChange={(e) => upd({ mirror: e.target.checked })} />镜像（左右翻转）</label>
              <label className="chk"><input type="checkbox" checked={showDiag} onChange={(e) => setShowDiag(e.target.checked)} />显示诊断信息（语音出问题时截图用）</label>
            </div>
          )}
        </div>
      ) : (
        <button className="ttp-fab" onClick={() => setBarHidden(false)} aria-label="显示工具栏">⋯</button>
      )}
      {st.follow === "voice" && (
        <div className={"ttp-heard" + (listen === "off" ? " idle" : "") + (lastErr && lastErr !== "no-speech" && lastErr !== "aborted" ? " bad" : "")}>
          <span className={"ttp-dot " + (listen === "on" ? "on" : listen === "off" ? "" : "re")} />
          {listen === "on" ? "正在听（" + langName + "）" : listen === "off" ? "未启动 · 点「🎤 开始听」并允许麦克风" : listen === "starting" ? "正在打开麦克风…" : "已停止，正在重新连接…"}
          {heard ? "　听到：" + heard : listen === "on" ? "　（还没听到文字，请开口说话）" : ""}
        </div>
      )}
      {st.follow === "voice" && showDiag && (
        <div className="ttp-diag">
          诊断：{listen === "on" ? "正在听" : listen === "off" ? "未启动" : listen === "starting" ? "启动中" : "已停止/重连中"}
          {" · 识别 " + activeLang + (st.lang === "auto" ? "(混合)" : "(固定)") + " · 原文：" + (raw || "—")}
          {" · 启动" + diag.starts + "次 · 收到识别" + diag.results + "次 · 跳句" + diag.matched + "次"}
          {" · 最后错误 " + (diag.err || "无")}
          {" · 匹配分 " + score.toFixed(2)}
          {" · 当前第 " + (cur + 1) + "/" + sentences.length + " 句"}
          {" · " + (typeof navigator !== "undefined" ? navigator.userAgent.replace(/^.*?(Chrome\/[\d.]+|Firefox\/[\d.]+|Version\/[\d.]+ Safari).*$/, "$1") : "")}
        </div>
      )}
      <div className="ttp-taps">
        <button className="ttp-tap prev" onClick={() => go(curRef.current - 1)} aria-label="上一句">▲ 上一句</button>
        <button className="ttp-tap next" onClick={() => go(curRef.current + 1)} aria-label="下一句">下一句 ▼</button>
      </div>
      {msg && <div className="ttp-err" style={{ margin: 6 }}>{msg}</div>}
      {!supported && <div className="ttp-warn" style={{ margin: 6 }}>当前浏览器不支持语音识别，已使用手动模式。想用语音跟随请用电脑上的 Chrome / Edge。</div>}
      <div className="ttp-scroll" ref={scrollRef} onScroll={onUserScroll}>
        <div className="ttp-line" />
        <div
          ref={contentRef}
          className={"ttp-content" + (st.mirror ? " mir" : "")}
          style={{ fontSize: st.font, lineHeight: st.lh }}
          onClick={(e) => {
            const el = (e.target as HTMLElement).closest("[data-i]") as HTMLElement | null;
            if (el) go(Number(el.dataset.i));
          }}
        >
          {paras.map((p, pi) => (
            <p key={pi}>
              {p.map((x, k) => (
                <span key={x.i}>
                  {k > 0 && /[^\u3400-\u9fff\s]$/.test(p[k - 1].s) && /^[^\u3400-\u9fff\s]/.test(x.s) ? " " : ""}
                  <span className="ttp-s" data-i={x.i}>{x.s}</span>
                </span>
              ))}
            </p>
          ))}
        </div>
      </div>
      <div className="ttp-progress" style={{ width: progress + "%" }} />
    </div>
  );
}
