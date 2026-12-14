"use client";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { YyMaterial } from "@/lib/yingyu/materials";
import Teleprompter from "./Teleprompter";
import { FS_STEPS, stepIdx, readLS, writeLS } from "./prefs";

const fmt = (t: number) => { const s = Math.max(0, Math.floor(t)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
// Font-size steps as multiples of the default (default is already ~1.45x the old size).
const DEF_FS = 2;

// One continuous 0.7x track (all parts joined). The active sentence is derived from audio.currentTime; tapping a sentence seeks there and keeps playing.
export default function ShadowPlayer({ m }: { m: YyMaterial }) {
  const S = m.sentences;
  const au = useRef<HTMLAudioElement | null>(null);
  const els = useRef<(HTMLElement | null)[]>([]);
  const raf = useRef<number | null>(null);
  const activeRef = useRef(0);
  const loopRef = useRef(false);
  const followRef = useRef(true);
  const tpRef = useRef(false);
  const [active, setActive] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [loop, setLoop] = useState(false);
  const [follow, setFollow] = useState(true);
  const [err, setErr] = useState("");
  const [fs, setFs] = useState(DEF_FS);
  const [tp, setTp] = useState(false);
  loopRef.current = loop; followRef.current = follow; tpRef.current = tp;

  useEffect(() => {
    const v = readLS("tt-yy-shadow-fs"); const n = v == null ? NaN : parseInt(v, 10);
    if (Number.isFinite(n) && n >= 0 && n < FS_STEPS.length) setFs(n);
  }, []);
  const bumpFs = (d: number) => setFs((i) => { const n = stepIdx(i, d); writeLS("tt-yy-shadow-fs", String(n)); return n; });

  const idxAt = useCallback((t: number) => {
    let lo = 0, hi = S.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (S[mid].start <= t + 0.03) lo = mid; else hi = mid - 1; }
    return lo;
  }, [S]);
  const endOf = useCallback((i: number) => (i + 1 < S.length ? S[i + 1].start : m.total), [S, m.total]);

  const sync = useCallback(() => {
    const a = au.current; if (!a) return;
    let t = a.currentTime;
    if (loopRef.current && !a.paused) {
      const i = activeRef.current;
      if (t >= endOf(i) - 0.04 && i < S.length) { a.currentTime = S[i].start; t = S[i].start; }
    }
    const i = idxAt(t);
    if (i !== activeRef.current) {
      activeRef.current = i; setActive(i);
      if (followRef.current && !tpRef.current) els.current[i]?.scrollIntoView({ block: "center", behavior: "smooth" });
    }
    setTime(t);
  }, [S, idxAt, endOf]);

  const tick = useCallback(() => { sync(); raf.current = requestAnimationFrame(tick); }, [sync]);
  useEffect(() => () => { if (raf.current) cancelAnimationFrame(raf.current); au.current?.pause(); }, []);

  const seekPlay = useCallback((t: number) => {
    const a = au.current; if (!a) return;
    const go = () => { a.currentTime = t; sync(); a.play().catch(() => setErr("播放被浏览器拦截，请再点一下。")); };
    setErr("");
    if (a.readyState >= 1) go(); else { a.addEventListener("loadedmetadata", go, { once: true }); a.load(); }
  }, [sync]);

  const toggle = () => {
    const a = au.current; if (!a) return;
    if (a.paused) { if (a.ended || a.currentTime >= m.total - 0.1) seekPlay(0); else { setErr(""); a.play().catch(() => setErr("播放被浏览器拦截，请再点一下。")); } } else a.pause();
  };
  const jump = (i: number) => { const j = Math.max(0, Math.min(S.length - 1, i)); seekPlay(S[j].start); };

  const partBlocks = useMemo(() => {
    // group sentences: part -> para -> sentence indexes
    const out: { part: number; paras: number[][] }[] = [];
    S.forEach((s, i) => {
      let pb = out[out.length - 1];
      if (!pb || pb.part !== s.part) { pb = { part: s.part, paras: [] }; out.push(pb); }
      const key = s.para;
      const lastPara = pb.paras[pb.paras.length - 1];
      if (lastPara && S[lastPara[0]].para === key) lastPara.push(i); else pb.paras.push([i]);
    });
    return out;
  }, [S]);

  // Teleprompter hand-off
  const openTp = () => { au.current?.pause(); setTp(true); };
  const closeTp = (t: number) => {
    setTp(false);
    const a = au.current; if (a) { if (t >= 0) a.currentTime = t; sync(); }
  };

  const cur = S[active];
  const curPart = m.parts.find((p) => p.part === cur.part)!;
  const key = (e: React.KeyboardEvent, i: number) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); jump(i); } };

  return (
    <div className="yy-shadow" style={{ ["--sh-scale" as string]: FS_STEPS[fs] }}>
      <audio
        ref={au} src={m.audio} preload="auto"
        onPlay={() => { setPlaying(true); if (!raf.current) raf.current = requestAnimationFrame(tick); }}
        onPause={() => { setPlaying(false); if (raf.current) { cancelAnimationFrame(raf.current); raf.current = null; } sync(); }}
        onEnded={() => { setPlaying(false); if (raf.current) { cancelAnimationFrame(raf.current); raf.current = null; } }}
        onSeeked={sync} onTimeUpdate={() => { if (!raf.current) sync(); }}
        onError={() => setErr("音频加载失败，请刷新页面重试。")}
      />
      <div className="yy-sh-tools">
        <button type="button" className="yy-sh-tpbtn" onClick={openTp}>📺 提词器模式</button>
        <span className="yy-sh-fs" role="group" aria-label="字号">
          <button type="button" onClick={() => bumpFs(-1)} disabled={fs === 0} aria-label="字小一点">A−</button>
          <button type="button" onClick={() => bumpFs(1)} disabled={fs === FS_STEPS.length - 1} aria-label="字大一点">A+</button>
        </span>
      </div>
      <p className="yy-sh-hint">点任意一句，从那一句开始继续往下读 · 当前句会高亮并自动滚动</p>
      <article className="yy-article yy-sh-text">
        {partBlocks.map((pb) => {
          const p = m.parts.find((x) => x.part === pb.part)!;
          const first = pb.paras[0][0];
          return (
            <section key={pb.part} className="yy-sh-part" data-part={pb.part}>
              <button type="button" className={"yy-sh-parthead" + (cur.part === pb.part ? " is-on" : "")} onClick={() => jump(first)}>
                <span>Part {pb.part} · {p.labelZh}</span><small>{p.labelEn} · {fmt(p.offset)}</small>
              </button>
              {pb.paras.map((ids, pi) => (
                <p key={pi} className="yy-sh-para" lang={S[ids[0]].lang === "zh" ? "zh-CN" : "en"}>
                  {ids.map((i) => (
                    <Fragment key={i}>
                      <span
                        ref={(el) => { els.current[i] = el; }}
                        role="button" tabIndex={0} data-i={i} data-start={S[i].start}
                        className={"yy-sh-s" + (S[i].lang === "zh" ? " yy-sh-s--zh" : "") + (i === active ? " is-active" : "")}
                        aria-current={i === active ? "true" : undefined}
                        onClick={() => jump(i)} onKeyDown={(e) => key(e, i)}
                      >{S[i].text}</span>{" "}
                    </Fragment>
                  ))}
                </p>
              ))}
            </section>
          );
        })}
      </article>

      <div className="yy-sh-bar" role="group" aria-label="播放控制">
        <div className="yy-sh-now"><b>Part {cur.part} · {curPart.labelZh}</b><span>第 {active + 1} / {S.length} 句</span></div>
        <input
          className="yy-sh-seek" type="range" min={0} max={m.total} step={0.1} value={time} aria-label="进度"
          onChange={(e) => { const a = au.current; if (a) { a.currentTime = Number(e.target.value); sync(); } }}
        />
        <div className="yy-sh-ctl">
          <span className="yy-sh-time">{fmt(time)} / {fmt(m.total)}</span>
          <button type="button" className="yy-sh-b" onClick={() => jump(active - 1)} aria-label="上一句">⏮</button>
          <button type="button" className="yy-sh-b yy-sh-b--main" onClick={toggle} aria-label={playing ? "暂停" : "播放"}>{playing ? "⏸ 暂停" : "▶ 播放"}</button>
          <button type="button" className="yy-sh-b" onClick={() => jump(active + 1)} aria-label="下一句">⏭</button>
          <button type="button" className={"yy-sh-b yy-sh-b--t" + (loop ? " is-on" : "")} aria-pressed={loop} onClick={() => setLoop((v) => !v)}>🔁 单句循环</button>
          <button type="button" className={"yy-sh-b yy-sh-b--t" + (follow ? " is-on" : "")} aria-pressed={follow} onClick={() => setFollow((v) => !v)}>⇣ 自动滚动</button>
        </div>
        {err && <p className="yy-msg" role="alert">{err}</p>}
      </div>

      {tp && <Teleprompter m={m} startTime={au.current?.currentTime ?? 0} onClose={closeTp} />}
    </div>
  );
}
