"use client";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Practice from "./Practice";
import type { YyAnalysis, YyIssue, YySentence, YyChunkTok } from "@/lib/yingyu/crypto";

const TYPE: Record<YyIssue["type"], { zh: string; cls: string }> = {
  pron: { zh: "发音", cls: "pron" },
  weak: { zh: "吞音/过轻", cls: "weak" },
  pause: { zh: "停顿", cls: "pause" },
  diff: { zh: "与脚本不一致", cls: "diff" },
};
type Sheet = { kind: "word"; sid: string; ti: number } | { kind: "sent"; sid: string } | null;

function Model({ chunks }: { chunks: YyChunkTok[][] }) {
  return (
    <p className="yy-model" lang="en">
      {chunks.map((c, ci) => (
        <Fragment key={ci}>
          {ci > 0 && <span className="yy-slash"> / </span>}
          {c.map((t, i) => (
            <Fragment key={i}>
              {i > 0 && " "}
              {t.st ? (<>{t.pre}<b className="yy-stress">ˈ{t.t.slice((t.pre || "").length)}</b></>) : t.t}
            </Fragment>
          ))}
        </Fragment>
      ))}
    </p>
  );
}

export default function Coach({ a }: { a: YyAnalysis }) {
  const base = `/api/yingyu/a/${a.lesson}/`;
  const my = useRef<HTMLAudioElement | null>(null);
  const mdl = useRef<HTMLAudioElement | null>(null);
  const urls = useRef<Record<string, string>>({});
  const stopAt = useRef<number | null>(null);
  const raf = useRef<number | null>(null);
  const [recReady, setRecReady] = useState(false);
  const [ready, setReady] = useState(0);
  const [playing, setPlaying] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const issueById = useMemo(() => Object.fromEntries(a.issues.map((x) => [x.id, x])), [a]);
  const total = Object.keys(a.clips).length;
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const x of a.issues) c[x.type] = (c[x.type] || 0) + 1;
    return c;
  }, [a]);

  // Load everything up front so every button plays instantly: my recording first, then flagged words, sentences, the rest.
  useEffect(() => {
    document.body.classList.toggle("yy-open", !!sheet);
    return () => document.body.classList.remove("yy-open");
  }, [sheet]);

  useEffect(() => {
    let dead = false;
    my.current = new Audio(); mdl.current = new Audio();
    const order: string[] = ["rec"];
    for (const x of a.issues) order.push(x.w);
    for (const s of Object.values(a.sentences)) if (s.model) order.push(s.model.m, s.model.c);
    for (const id of Object.keys(a.clips)) order.push(id);
    const q = [...new Set(order)].filter((id) => a.clips[id]);
    let n = 0;
    const one = async (id: string) => {
      try {
        const r = await fetch(base + a.clips[id], { credentials: "same-origin" });
        if (!r.ok) return;
        const u = URL.createObjectURL(await r.blob());
        if (dead) return;
        urls.current[id] = u;
        if (id === "rec") { my.current!.src = u; my.current!.load(); setRecReady(true); }
      } catch { /* retried on tap */ }
      finally { n++; if (!dead) setReady(n); }
    };
    (async () => {
      await one(q[0]);
      let i = 1;
      const worker = async () => { while (!dead && i < q.length) await one(q[i++]); };
      await Promise.all(Array.from({ length: 6 }, worker));
    })();
    return () => { dead = true; my.current?.pause(); mdl.current?.pause(); };
  }, [a, base]);

  const stopAll = useCallback(() => {
    my.current?.pause(); mdl.current?.pause();
    if (raf.current) cancelAnimationFrame(raf.current);
    stopAt.current = null; setPlaying(null);
  }, []);

  const playMine = useCallback((s: number, e: number, key: string) => {
    const el = my.current; if (!el) return;
    if (playing === key) { stopAll(); return; }
    stopAll();
    if (!el.src) { el.src = urls.current.rec || base + a.clips.rec; }
    el.currentTime = Math.max(0, s); stopAt.current = e; setPlaying(key);
    el.play().catch(() => setPlaying(null));
    const tick = () => {
      if (stopAt.current != null && el.currentTime >= stopAt.current) { el.pause(); stopAt.current = null; setPlaying(null); return; }
      if (el.paused || el.ended) { setPlaying(null); return; }
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  }, [a, base, playing, stopAll]);

  const playModel = useCallback((id: string, key: string) => {
    const el = mdl.current; if (!el || !a.clips[id]) return;
    if (playing === key) { stopAll(); return; }
    stopAll();
    el.src = urls.current[id] || base + a.clips[id];
    el.onended = () => setPlaying(null);
    setPlaying(key);
    el.play().catch(() => setPlaying(null));
  }, [a, base, playing, stopAll]);

  const Btn = ({ k, kind, onClick, children }: { k: string; kind: "mine" | "model" | "chunk"; onClick: () => void; children: React.ReactNode }) => (
    <button type="button" className={`yy-play yy-play--${kind}${playing === k ? " is-on" : ""}`} onClick={onClick}>
      <span aria-hidden="true">{playing === k ? "■" : kind === "mine" ? "🎙" : kind === "chunk" ? "🐢" : "🔊"}</span> {children}
    </button>
  );

  const openIssue = (x: YyIssue) => {
    const s = a.sentences[x.sid];
    const ti = s.tokens.findIndex((t) => t.iss?.includes(x.id));
    setSheet({ kind: "word", sid: x.sid, ti });
  };

  const SentenceTools = ({ s }: { s: YySentence }) => (
    <>
      <div className="yy-row">
        {s.seg && <Btn k={`my-${s.id}`} kind="mine" onClick={() => playMine(s.seg![0], s.seg![1], `my-${s.id}`)}>我的整句</Btn>}
        {s.model && <Btn k={`m-${s.id}`} kind="model" onClick={() => playModel(s.model!.m, `m-${s.id}`)}>标准整句</Btn>}
        {s.model && <Btn k={`c-${s.id}`} kind="chunk" onClick={() => playModel(s.model!.c, `c-${s.id}`)}>分块慢读</Btn>}
      </div>
      {s.model && <Model chunks={s.model.chunks} />}
      {s.model && <p className="yy-legend-mini">粗体 ˈ = 句子重音（这个词要读得重、长、清楚）　/ = 停顿换气</p>}
    </>
  );

  const IssueCard = ({ x }: { x: YyIssue }) => (
    <div className={`yy-issue yy-issue--${TYPE[x.type].cls}`}>
      <p className="yy-issue__h"><span className={`yy-badge yy-badge--${TYPE[x.type].cls}`}>{TYPE[x.type].zh}</span> <span className="yy-conf">可信度 {x.conf}</span></p>
      <p className="yy-issue__t">{x.title}</p>
      {x.ipa && <p className="yy-ipa" lang="en">标准读音 {x.ipa}</p>}
      <p>{x.note}</p>
      {x.heard && (x.heard.L || x.heard.M) && (
        <p className="yy-heard">识别模型听到：{x.heard.L && <span lang="en">“{x.heard.L}”</span>}{x.heard.M && x.heard.M !== x.heard.L && <> / <span lang="en">“{x.heard.M}”</span></>}</p>
      )}
      {x.gap != null && x.type === "pause" && <p className="yy-heard">停顿长度：约 {x.gap.toFixed(1)} 秒</p>}
      {x.tip && <p className="yy-tip">练习：{x.tip}</p>}
      <div className="yy-row">
        <Btn k={`mi-${x.id}`} kind="mine" onClick={() => playMine(x.seg[0], x.seg[1], `mi-${x.id}`)}>{x.type === "pause" ? "我的停顿处" : x.type === "diff" ? "我读的这句" : "我的读音"}</Btn>
        {x.type !== "pause" && x.type !== "diff" && <Btn k={`wi-${x.id}`} kind="model" onClick={() => playModel(x.w, `wi-${x.id}`)}>标准单词</Btn>}
      </div>
    </div>
  );

  let sheetBody: React.ReactNode = null;
  if (sheet) {
    const s = a.sentences[sheet.sid];
    if (sheet.kind === "word") {
      const t = s.tokens[sheet.ti];
      const iss = (t.iss || []).map((id) => issueById[id]);
      sheetBody = (
        <>
          <p className="yy-sheet__word" lang="en">{t.t}</p>
          <div className="yy-row">
            {t.s != null && <Btn k={`mw-${s.id}-${sheet.ti}`} kind="mine" onClick={() => playMine(t.s! - 0.1, t.e! + 0.12, `mw-${s.id}-${sheet.ti}`)}>我的读音</Btn>}
            {t.w && <Btn k={`ww-${s.id}-${sheet.ti}`} kind="model" onClick={() => playModel(t.w!, `ww-${s.id}-${sheet.ti}`)}>标准读音</Btn>}
          </div>
          {iss.length === 0 && <p className="yy-ok">✓ 这个词没有发现问题。</p>}
          {iss.map((x) => <IssueCard key={x.id} x={x} />)}
          {t.w && <Practice key={`pw-${s.id}-${sheet.ti}`} lesson={a.lesson} sid={s.id} kind="word" ti={sheet.ti}
            seg={iss[0] && iss[0].type !== "pause" && iss[0].type !== "diff" ? iss[0].seg : t.s != null ? [t.s - 0.1, t.e! + 0.12] : undefined}
            recUrl={urls.current.rec} label={`单词 ${t.t}`} onModel={() => playModel(t.w!, `pm-${s.id}-${sheet.ti}`)} />}
          <p className="yy-sheet__h">这一句</p>
          <p className="yy-sheet__sent" lang="en">{s.text}</p>
          <SentenceTools s={s} />
        </>
      );
    } else {
      const iss = a.issues.filter((x) => x.sid === s.id);
      sheetBody = (
        <>
          <p className="yy-sheet__sent" lang={s.lang === "zh" ? "zh" : "en"}>{s.text}</p>
          {s.lang === "zh" ? (
            <>
              <p className="yy-legend-mini">中文引语，不做英语发音评分。</p>
              {s.seg && <div className="yy-row"><Btn k={`my-${s.id}`} kind="mine" onClick={() => playMine(s.seg![0], s.seg![1], `my-${s.id}`)}>我的原声</Btn></div>}
            </>
          ) : (
            <>
              <SentenceTools s={s} />
              <Practice key={`ps-${s.id}`} lesson={a.lesson} sid={s.id} kind="sent" seg={s.seg} recUrl={urls.current.rec}
                label="整句" onModel={() => playModel(s.model!.m, `pms-${s.id}`)} />
            </>
          )}
          {iss.length > 0 && <p className="yy-sheet__h">这一句的标注（{iss.length}）</p>}
          {iss.map((x) => (
            <button key={x.id} type="button" className="yy-issue-link" onClick={() => openIssue(x)}>
              <span className={`yy-badge yy-badge--${TYPE[x.type].cls}`}>{TYPE[x.type].zh}</span> {x.title} →
            </button>
          ))}
          {s.lang === "en" && iss.length === 0 && <p className="yy-ok">✓ 这一句没有发现明显问题。</p>}
        </>
      );
    }
  }

  let n = 0;
  return (
    <div className="yy">
      <section className="card yy-sum">
        <p className="yy-sum__meta">{a.title.replace("英语地道化", "口语助教")} · 脚本：{a.script} · 示范音：{a.voice}</p>
        <p className="yy-sum__head">{a.summary.headline}</p>
        <div className="yy-legend">
          {(Object.keys(TYPE) as YyIssue["type"][]).map((k) => (
            <span key={k} className={`yy-chip yy-chip--${TYPE[k].cls}`}>{TYPE[k].zh} {counts[k] || 0}</span>
          ))}
        </div>
        <h2 className="yy-h2">最该先改的 3 个习惯</h2>
        {a.summary.habits.map((h, i) => (
          <div key={i} className="yy-habit">
            <p className="yy-habit__t">{h.title}</p>
            <p>{h.why}</p>
            {h.examples.length > 0 && (
              <div className="yy-row">
                {h.examples.map((w) => {
                  const x = a.issues.find((y) => y.word.toLowerCase() === w.toLowerCase() && y.type !== "diff");
                  return x ? <button key={w} type="button" className="yy-exw" lang="en" onClick={() => openIssue(x)}>{w}</button> : null;
                })}
              </div>
            )}
            <p className="yy-tip">练习：{h.practice}</p>
          </div>
        ))}
        <p className="yy-also">{a.summary.also}</p>
        <div className="yy-row">
          <Btn k="my-all" kind="mine" onClick={() => playMine(0, a.duration || 1e9, "my-all")}>听我的完整录音</Btn>
        </div>
        <p className="yy-load">{recReady ? "✓ 我的录音已就绪" : "我的录音加载中…"} · 示范音 {Math.min(ready, total)}/{total}</p>
      </section>

      <h2 className="yy-h2">全文标注 <small>点任意单词或句末 ▸ 练习</small></h2>
      <article className="yy-article">
        {a.paragraphs.map((p, pi) => (
          <p key={pi} className="yy-para">
            {p.map((sid) => {
              const s = a.sentences[sid];
              if (s.lang === "zh") {
                return (
                  <Fragment key={sid}>
                    <button type="button" className="yy-zh" lang="zh" onClick={() => setSheet({ kind: "sent", sid })}>{s.text}</button>{" "}
                  </Fragment>
                );
              }
              n++;
              return (
                <Fragment key={sid}>
                  <span className="yy-sent" lang="en">
                    {s.tokens.map((t, ti) => {
                      if (!t.w) return <Fragment key={ti}>{t.t}</Fragment>;
                      const iss = (t.iss || []).map((id) => issueById[id]);
                      const types = [...new Set(iss.map((x) => x.type))];
                      const cls = types.map((k) => `yy-w--${TYPE[k].cls}`).join(" ");
                      return (
                        <Fragment key={ti}>
                          {types.includes("pause") && <span className="yy-pausemark" aria-label="停顿">‖</span>}
                          <button type="button" className={`yy-w ${cls}`} onClick={() => setSheet({ kind: "word", sid, ti })}>{t.t}</button>
                        </Fragment>
                      );
                    })}
                  </span>
                  <button type="button" className="yy-sbtn" aria-label={`第 ${n} 句练习`} onClick={() => setSheet({ kind: "sent", sid })}>▸{n}</button>{" "}
                </Fragment>
              );
            })}
          </p>
        ))}
      </article>

      {a.method?.how && (
        <details className="card yy-method">
          <summary>这份分析是怎么做的？能检测什么、不能检测什么</summary>
          <p className="yy-sheet__h">方法</p>
          <ul>{a.method.how.map((x, i) => <li key={i}>{x}</li>)}</ul>
          <p className="yy-sheet__h">局限</p>
          <ul>{a.method.limits?.map((x, i) => <li key={i}>{x}</li>)}</ul>
        </details>
      )}

      {sheet && typeof document !== "undefined" && createPortal(
        <>
          <div className="yy-scrim" onClick={() => { stopAll(); setSheet(null); }} />
          <div className="yy-sheet" role="dialog" aria-modal="true">
            <button type="button" className="yy-sheet__x" aria-label="关闭" onClick={() => { stopAll(); setSheet(null); }}>×</button>
            {sheetBody}
          </div>
        </>,
        document.body
      )}
    </div>
  );
}
