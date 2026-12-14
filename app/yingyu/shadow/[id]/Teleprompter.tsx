"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { YyMaterial } from "@/lib/yingyu/materials";
import { FS_STEPS, stepIdx, readLS, writeLS } from "./prefs";


type Mode = "audio" | "scroll";
type Props = { m: YyMaterial; startTime: number; onClose: (t: number) => void };
type WL = { release: () => Promise<void> };

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4];
const LINE = 0.36; // eye line: fraction of the screen height where the current line sits
const BASE_PX_PER_SEC = 42; // at speed 1 and teleprompter size step 1

// Full-screen teleprompter. Mode "audio": follows the 0.7x track. Mode "scroll": audio off, continuous auto-scroll.
export default function Teleprompter({ m, startTime, onClose }: Props) {
  const S = m.sentences;
  const root = useRef<HTMLDivElement | null>(null);
  const sc = useRef<HTMLDivElement | null>(null);
  const au = useRef<HTMLAudioElement | null>(null);
  const els = useRef<(HTMLElement | null)[]>([]);
  const wake = useRef<WL | null>(null);
  const hideT = useRef<number | null>(null);
  const prog = useRef(false); // programmatic scroll in progress (don't treat as user scroll)
  const down = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  const [mode, setMode] = useState<Mode>("audio");
  const [fs, setFs] = useState(2);
  const [spd, setSpd] = useState(2);
  const [mirror, setMirror] = useState(false);
  const [active, setActive] = useState(0);
  const [playing, setPlaying] = useState(false); // audio playing OR auto-scroll running
  const [count, setCount] = useState<number | null>(null);
  const [ctl, setCtl] = useState(true);
  const [hint, setHint] = useState(true);
  const modeRef = useRef(mode); modeRef.current = mode;
  const spdRef = useRef(spd); spdRef.current = spd;
  const fsRef = useRef(fs); fsRef.current = fs;
  const runRef = useRef(false); // auto-scroll running
  const countRef = useRef<number | null>(null);

  // ---- restore prefs
  useEffect(() => {
    const a = parseInt(readLS("tt-yy-tp-fs") ?? "", 10); if (a >= 0 && a < FS_STEPS.length) setFs(a);
    const b = parseInt(readLS("tt-yy-tp-speed") ?? "", 10); if (b >= 0 && b < SPEEDS.length) setSpd(b);
    setMirror(readLS("tt-yy-tp-mirror") === "1");
    if (readLS("tt-yy-tp-mode") === "scroll") setMode("scroll");
  }, []);

  const idxAt = useCallback((t: number) => {
    let lo = 0, hi = S.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (S[mid].start <= t + 0.03) lo = mid; else hi = mid - 1; }
    return lo;
  }, [S]);

  // ---- keep the screen awake
  const lock = useCallback(async () => {
    try {
      const n = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<WL> } };
      if (n.wakeLock) wake.current = await n.wakeLock.request("screen");
    } catch { /* unsupported / denied */ }
  }, []);

  // ---- fullscreen + body lock + wake lock
  useEffect(() => {
    const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };
    try { const p = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen?.(); (p as Promise<void> | undefined)?.catch?.(() => {}); } catch { /* iOS */ }
    const prev = document.body.style.overflow; document.body.style.overflow = "hidden";
    document.body.classList.add("yy-tp-open");
    lock();
    const vis = () => { if (document.visibilityState === "visible") lock(); };
    document.addEventListener("visibilitychange", vis);
    return () => {
      document.removeEventListener("visibilitychange", vis);
      document.body.style.overflow = prev; document.body.classList.remove("yy-tp-open");
      try { wake.current?.release(); } catch { /* ignore */ }
      try { if (document.fullscreenElement) document.exitFullscreen?.().catch?.(() => {}); } catch { /* ignore */ }
    };
  }, [lock]);

  // ---- controls auto-hide
  const showCtl = useCallback((keep = false) => {
    setCtl(true);
    if (hideT.current) window.clearTimeout(hideT.current);
    if (!keep) hideT.current = window.setTimeout(() => { if (runRef.current || (au.current && !au.current.paused)) setCtl(false); }, 3500);
  }, []);

  // ---- scrolling helpers
  const centerOn = useCallback((i: number, smooth: boolean) => {
    const c = sc.current, e = els.current[i]; if (!c || !e) return;
    const cr = c.getBoundingClientRect(), er = e.getBoundingClientRect();
    const top = c.scrollTop + (er.top - cr.top) - c.clientHeight * LINE + Math.min(er.height, c.clientHeight * 0.2) / 2;
    prog.current = true;
    c.scrollTo({ top: Math.max(0, top), behavior: smooth ? "smooth" : "auto" });
    window.setTimeout(() => { prog.current = false; }, smooth ? 700 : 60);
  }, []);

  // sentence whose first line is closest to the eye line
  const nearest = useCallback(() => {
    const c = sc.current; if (!c) return 0;
    const y = c.getBoundingClientRect().top + c.clientHeight * LINE;
    let best = 0, bd = Infinity;
    els.current.forEach((e, i) => { if (!e) return; const r = e.getBoundingClientRect(); const d = y >= r.top - 4 && y <= r.bottom + 4 ? 0 : Math.min(Math.abs(r.top - y), Math.abs(r.bottom - y)); if (d < bd) { bd = d; best = i; } });
    return best;
  }, []);

  // audio position that corresponds to the current scroll position (for handing back / switching modes)
  const timeAtView = useCallback(() => {
    const i = nearest(); const c = sc.current, e = els.current[i];
    if (!c || !e) return S[i].start;
    const r = e.getBoundingClientRect(); const y = c.getBoundingClientRect().top + c.clientHeight * LINE;
    const f = Math.max(0, Math.min(1, (y - r.top) / Math.max(1, r.height)));
    const end = i + 1 < S.length ? S[i + 1].start : m.total;
    return S[i].start + f * (end - S[i].start);
  }, [nearest, S, m.total]);

  // ---- initial position
  useEffect(() => {
    const a = au.current;
    const place = () => { if (a) a.currentTime = startTime; const i = idxAt(startTime); setActive(i); window.setTimeout(() => centerOn(i, false), 30); };
    if (a && a.readyState >= 1) place(); else a?.addEventListener("loadedmetadata", place, { once: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- audio sync loop
  useEffect(() => {
    if (mode !== "audio") return;
    let id = 0, last = -1;
    const loop = () => {
      const a = au.current;
      if (a) {
        const i = idxAt(a.currentTime);
        if (i !== last) { last = i; setActive(i); centerOn(i, true); }
      }
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [mode, idxAt, centerOn]);

  // re-center after font size / orientation change
  useEffect(() => {
    const t = window.setTimeout(() => { if (modeRef.current === "audio" && au.current) centerOn(idxAt(au.current.currentTime), false); }, 60);
    const onR = () => window.setTimeout(() => { if (modeRef.current === "audio" && au.current) centerOn(idxAt(au.current.currentTime), false); }, 150);
    window.addEventListener("resize", onR);
    return () => { window.clearTimeout(t); window.removeEventListener("resize", onR); };
  }, [fs, centerOn, idxAt]);

  // ---- continuous auto-scroll loop
  useEffect(() => {
    if (mode !== "scroll") return;
    let id = 0, prev = performance.now(), acc = 0, frame = 0;
    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - prev) / 1000); prev = now;
      const c = sc.current;
      if (c && runRef.current) {
        acc += dt * BASE_PX_PER_SEC * SPEEDS[spdRef.current] * Math.sqrt(FS_STEPS[fsRef.current]);
        const px = Math.floor(acc);
        if (px > 0) { acc -= px; c.scrollTop += px; }
        if (c.scrollTop + c.clientHeight >= c.scrollHeight - 2) { runRef.current = false; setPlaying(false); setCtl(true); }
        if (++frame % 6 === 0) setActive(nearest());
      }
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [mode, nearest]);

  const stopScroll = useCallback(() => { runRef.current = false; setPlaying(false); setCount(null); countRef.current = null; setCtl(true); }, []);
  const startCountdown = useCallback(() => {
    if (countRef.current != null) return;
    setCtl(false);
    let n = 3; setCount(3); countRef.current = 3;
    const step = () => {
      n -= 1;
      if (countRef.current == null) return; // cancelled
      if (n <= 0) { setCount(null); countRef.current = null; runRef.current = true; setPlaying(true); }
      else { setCount(n); countRef.current = n; window.setTimeout(step, 1000); }
    };
    window.setTimeout(step, 1000);
  }, []);

  const toggleRun = useCallback(() => {
    if (modeRef.current === "audio") {
      const a = au.current; if (!a) return;
      if (a.paused) { if (a.ended) a.currentTime = 0; a.play().catch(() => {}); showCtl(); } else { a.pause(); setCtl(true); }
      return;
    }
    if (runRef.current || countRef.current != null) stopScroll(); else startCountdown();
  }, [showCtl, stopScroll, startCountdown]);

  // ---- keyboard
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.code === "Space") { e.preventDefault(); toggleRun(); }
      else if (e.key === "Escape") { exit(); }
      else if (modeRef.current === "scroll" && (e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); changeSpd(e.key === "ArrowUp" ? 1 : -1); }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toggleRun]);

  const exit = () => {
    runRef.current = false;
    const a = au.current; a?.pause();
    const t = modeRef.current === "audio" && a ? a.currentTime : timeAtView();
    onClose(t);
  };

  const switchMode = (next: Mode) => {
    if (next === mode) return;
    const a = au.current;
    runRef.current = false; setPlaying(false); setCount(null); countRef.current = null;
    if (next === "scroll") { a?.pause(); }
    else if (a) { const t = timeAtView(); a.currentTime = t; const i = idxAt(t); setActive(i); window.setTimeout(() => centerOn(i, false), 30); }
    setMode(next); writeLS("tt-yy-tp-mode", next); setCtl(true); setHint(true);
  };

  const changeFs = (d: number) => setFs((i) => { const n = stepIdx(i, d); writeLS("tt-yy-tp-fs", String(n)); return n; });
  const changeSpd = (d: number) => setSpd((i) => { const n = Math.max(0, Math.min(SPEEDS.length - 1, i + d)); writeLS("tt-yy-tp-speed", String(n)); return n; });
  const toggleMirror = () => setMirror((v) => { writeLS("tt-yy-tp-mirror", v ? "0" : "1"); return !v; });

  // ---- tap on the reading area
  const onDown = (e: React.PointerEvent) => { down.current = { x: e.clientX, y: e.clientY, moved: false }; };
  const onMove = (e: React.PointerEvent) => { const d = down.current; if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 12) d.moved = true; };
  const onUp = (e: React.PointerEvent) => {
    const d = down.current; down.current = null;
    if (!d || d.moved) return; // was a scroll gesture
    const t = (e.target as HTMLElement).closest<HTMLElement>("[data-i]");
    if (modeRef.current === "audio") {
      if (!ctl) { showCtl(); return; }
      if (t) { const i = Number(t.dataset.i); const a = au.current; if (a) { a.currentTime = S[i].start; setActive(i); centerOn(i, true); a.play().catch(() => {}); } }
      else toggleRun();
    } else {
      toggleRun();
    }
  };

  const ui = (
    <div ref={root} className={"yy-tp" + (mirror ? " is-mirror" : "")} role="dialog" aria-label="提词器">
      <audio
        ref={au} src={m.audio} preload="auto"
        onPlay={() => { setPlaying(true); showCtl(); }}
        onPause={() => { setPlaying(false); setCtl(true); }}
        onEnded={() => { setPlaying(false); setCtl(true); }}
      />
      <div
        ref={sc} className="yy-tp-scroll" data-mode={mode}
        style={{ ["--tp-scale" as string]: FS_STEPS[fs] }}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp}
      >
        <div className="yy-tp-pad" aria-hidden="true" />
        <div className="yy-tp-text">
          {S.map((s, i) => {
            const head = i === 0 || S[i - 1].part !== s.part;
            const p = m.parts.find((x) => x.part === s.part);
            const brk = i > 0 && (S[i - 1].para !== s.para || head);
            return (
              <span key={i} className="yy-tp-wrap">
                {head && <span className="yy-tp-part" aria-hidden="true">Part {s.part} · {p?.labelZh}</span>}
                <span
                  ref={(el) => { els.current[i] = el; }}
                  data-i={i}
                  lang={s.lang === "zh" ? "zh-CN" : "en"}
                  className={"yy-tp-s" + (s.lang === "zh" ? " yy-tp-s--zh" : "") + (brk && !head ? " is-para" : "") + (i === active ? " is-active" : i < active ? " is-past" : "")}
                >{s.text}</span>{" "}
              </span>
            );
          })}
        </div>
        <div className="yy-tp-pad yy-tp-pad--end" aria-hidden="true" />
      </div>
      <div className="yy-tp-marker" style={{ top: `${LINE * 100}%` }} aria-hidden="true" />

      {count != null && <div className="yy-tp-count" aria-live="assertive">{count}</div>}

      <button type="button" className="yy-tp-exit" onClick={exit} aria-label="退出提词器">✕ 退出</button>

      {hint && !playing && count == null && (
        <div className="yy-tp-hint" onClick={() => setHint(false)}>
          {mode === "audio" ? "跟音频：点下面「开始」，文字跟着 0.7 倍速音频走；点某一句可跳到那一句。" : "自己读：点屏幕任意处（或按空格）开始，3-2-1 倒计时后自动滚动；再点一下暂停。"}
        </div>
      )}

      <div className={"yy-tp-ctl" + (ctl ? "" : " is-hidden")} onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
        <div className="yy-tp-row">
          <span className="yy-tp-modes" role="group" aria-label="模式">
            <button type="button" className={mode === "audio" ? "is-on" : ""} aria-pressed={mode === "audio"} onClick={() => switchMode("audio")}>🔊 跟音频</button>
            <button type="button" className={mode === "scroll" ? "is-on" : ""} aria-pressed={mode === "scroll"} onClick={() => switchMode("scroll")}>🎙 自己读</button>
          </span>
          <button type="button" className="yy-tp-b" onClick={() => changeFs(-1)} disabled={fs === 0} aria-label="字小一点">A−</button>
          <button type="button" className="yy-tp-b" onClick={() => changeFs(1)} disabled={fs === FS_STEPS.length - 1} aria-label="字大一点">A+</button>
          <button type="button" className={"yy-tp-b" + (mirror ? " is-on" : "")} aria-pressed={mirror} onClick={toggleMirror}>⇋ 镜像</button>
        </div>
        <div className="yy-tp-row">
          {mode === "scroll" && (<>
            <button type="button" className="yy-tp-b" onClick={() => { const c = sc.current; if (c) c.scrollTop = 0; setActive(0); }} aria-label="回到开头">⤒</button>
            <button type="button" className="yy-tp-b" onClick={() => changeSpd(-1)} disabled={spd === 0} aria-label="慢一点">🐢 慢</button>
            <span className="yy-tp-spd" aria-live="polite">速度 {SPEEDS[spd]}×</span>
            <button type="button" className="yy-tp-b" onClick={() => changeSpd(1)} disabled={spd === SPEEDS.length - 1} aria-label="快一点">🐇 快</button>
          </>)}
          <button type="button" className="yy-tp-b yy-tp-b--main" onClick={toggleRun}>
            {playing || count != null ? "⏸ 暂停" : mode === "audio" ? "▶ 开始" : "▶ 开始滚动"}
          </button>
        </div>
      </div>
    </div>
  );
  return createPortal(ui, document.body);
}
