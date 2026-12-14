"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Matcher, detectLang, splitSentences } from "@/lib/prompter/core";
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
  const resolvedLang: "zh-CN" | "en-US" = st.lang === "auto" ? detectLang(script) : st.lang;
  const langRef = useRef(resolvedLang);
  langRef.current = resolvedLang;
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

  // ---------- 语音跟随 ----------
  const killRec = useCallback(() => {
    clearTimeout(timerRef.current);
    const r = recRef.current;
    recRef.current = null;
    if (r) { r.onend = null; r.onerror = null; r.onresult = null; try { r.abort(); } catch { /* ignore */ } }
  }, []);
  const startRec = useCallback(() => {
    const w = window as any;
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR || !wantRef.current) return;
    killRec();
    const rec = new SR();
    recRef.current = rec;
    const lang = langRef.current;
    rec.lang = lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    const join = lang === "zh-CN" ? "" : " ";
    let full = "";
    rec.onstart = () => { setListen("on"); };
    rec.onresult = (e: any) => {
      let t = "";
      for (let i = 0; i < e.results.length; i++) t += (i ? join : "") + e.results[i][0].transcript;
      full = t;
      const all = carryRef.current ? carryRef.current + join + t : t;
      setHeard(all.slice(-40));
      const m = matcherRef.current;
      if (!m) return;
      const r = m.update(all);
      if (r.moved) go(r.index, true);
    };
    rec.onerror = (e: any) => {
      const code = e?.error;
      if (code === "not-allowed" || code === "service-not-allowed") {
        wantRef.current = false;
        setMsg("麦克风被禁止了。请点地址栏左边的锁/麦克风图标，把麦克风设为「允许」，再点一次开始。");
      } else if (code === "audio-capture") {
        wantRef.current = false;
        setMsg("找不到可用的麦克风，请检查设备。");
      } else if (code === "network") {
        setMsg("语音识别服务连不上。中文识别需要联网（浏览器会把声音发给识别服务），正在重试…");
      } else if (code === "language-not-supported") {
        wantRef.current = false;
        setMsg("这个浏览器不支持当前识别语言，请换用 Chrome 或改用手动模式。");
      }
    };
    rec.onend = () => {
      carryRef.current = (carryRef.current ? carryRef.current + join + full : full).slice(-60);
      full = "";
      if (recRef.current === rec) recRef.current = null;
      if (wantRef.current) {
        setListen("reconnect");
        timerRef.current = window.setTimeout(startRec, 350);
      } else setListen("off");
    };
    try { rec.start(); setListen((l) => (l === "on" ? l : "starting")); } catch { timerRef.current = window.setTimeout(startRec, 600); }
  }, [go, killRec]);
  const startVoice = useCallback(() => {
    setMsg("");
    wantRef.current = true;
    carryRef.current = "";
    setHeard("");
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
  // 离开提词页 / 切回手动 / 语言变化 时处理麦克风
  useEffect(() => { if (mode !== "prompt" || st.follow !== "voice") { if (wantRef.current) stopVoice(); } }, [mode, st.follow, stopVoice]);
  useEffect(() => { if (wantRef.current) { killRec(); carryRef.current = ""; startRec(); } }, [resolvedLang, killRec, startRec]);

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

  const langName = resolvedLang === "zh-CN" ? "中文" : "English";

  if (mode === "edit") {
    return (
      <div className="ttp-root" ref={rootRef}>
        <div className="ttp-edit">
          <div className="row">
            <h1>🎤 提词器</h1>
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
                  {([["auto", "自动"], ["zh-CN", "中文"], ["en-US", "English"]] as const).map(([v, t]) => (
                    <button key={v} className={st.lang === v ? "on" : ""} onClick={() => upd({ lang: v })}>{t}</button>
                  ))}
                </span>
              </label>
              <label className="chk"><input type="checkbox" checked={st.mirror} onChange={(e) => upd({ mirror: e.target.checked })} />镜像（左右翻转）</label>
            </div>
          )}
        </div>
      ) : (
        <button className="ttp-fab" onClick={() => setBarHidden(false)} aria-label="显示工具栏">⋯</button>
      )}
      {st.follow === "voice" && !barHidden && (
        <div className={"ttp-heard" + (listen === "off" ? " idle" : "")}>
          <span className={"ttp-dot " + (listen === "on" ? "on" : listen === "off" ? "" : "re")} />
          {listen === "on" ? "听着呢（" + langName + "）" : listen === "off" ? "没在听 · 点「开始听」并允许麦克风" : listen === "starting" ? "正在打开麦克风…" : "重新连接中…"}
          {heard ? "　" + heard : ""}
        </div>
      )}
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
