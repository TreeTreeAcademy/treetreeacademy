"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { type XyLesson, xySlug, WORD_RE } from "@/lib/xiyu/lessons";

type Playing = { id: string; line?: number } | null;
type Singing = { line: number; rep: number } | null;
type YtPlayer = {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (s: number, allow: boolean) => void;
  getCurrentTime: () => number;
  getPlayerState: () => number;
  destroy: () => void;
};

declare global {
  interface Window {
    YT?: { Player: new (el: HTMLElement | string, opts: object) => YtPlayer; PlayerState?: Record<string, number> };
    onYouTubeIframeAPIReady?: () => void;
  }
}

function loadYtApi(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.YT?.Player) return Promise.resolve();
  return new Promise((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(); };
    if (!document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
      const s = document.createElement("script");
      s.src = "https://www.youtube.com/iframe_api";
      s.async = true;
      document.head.appendChild(s);
    }
    const n = window.setInterval(() => { if (window.YT?.Player) { window.clearInterval(n); resolve(); } }, 200);
  });
}

export default function LessonPlayer({ lesson }: { lesson: XyLesson }) {
  const base = `/xiyu/audio/${lesson.slug}/`;
  const audio = useRef<HTMLAudioElement | null>(null);
  const blobs = useRef<Record<string, string>>({});
  const queue = useRef<string[]>([]);
  const [playing, setPlaying] = useState<Playing>(null);
  const [slow, setSlow] = useState(false);
  const [showZh, setShowZh] = useState(true);
  const [word, setWord] = useState<string | null>(null);
  const [ready, setReady] = useState(0);
  const [all, setAll] = useState(false);
  const [singing, setSinging] = useState<Singing>(null);
  const [ytReady, setYtReady] = useState(false);
  const slowRef = useRef(slow); slowRef.current = slow;
  const ytHost = useRef<HTMLDivElement | null>(null);
  const yt = useRef<YtPlayer | null>(null);
  const target = useRef<{ line: number; rep: number; start: number; end: number } | null>(null);
  const watch = useRef<number | null>(null);
  const lastSeek = useRef(0);

  const wordId = (w: string) => `w-${xySlug(w)}`;
  const phraseId = (es: string) => (lesson.words[es.toLowerCase()] ? wordId(es) : `v-${xySlug(es)}`);
  const allIds = [
    ...lesson.lines.map((_, i) => `l-${i + 1}`),
    ...Object.keys(lesson.words).map(wordId),
    ...lesson.vocab.flatMap((g) => g.items.map((it) => phraseId(it.es))),
  ];

  // Download every clip once (≈ 0.4 MB total) so each tap plays instantly, even on a slow phone network.
  useEffect(() => {
    const a = new Audio(); a.preload = "auto"; audio.current = a;
    let cancelled = false, n = 0;
    const ids = Array.from(new Set(allIds));
    (async () => {
      for (let i = 0; i < ids.length; i += 6) {
        await Promise.all(ids.slice(i, i + 6).map(async (id) => {
          try {
            const r = await fetch(base + id + ".mp3");
            if (r.ok && !cancelled) { blobs.current[id] = URL.createObjectURL(await r.blob()); setReady(++n); }
          } catch { /* fall back to the plain URL */ }
        }));
      }
    })();
    return () => { cancelled = true; a.pause(); Object.values(blobs.current).forEach(URL.revokeObjectURL); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lesson.slug]);

  const stopWatch = () => { if (watch.current) { window.clearInterval(watch.current); watch.current = null; } };

  const startWatch = () => {
    stopWatch();
    watch.current = window.setInterval(() => {
      const p = yt.current, t = target.current;
      if (!p || !t) return;
      let cur = 0, st = -1;
      try { cur = p.getCurrentTime() || 0; st = p.getPlayerState(); } catch { return; }
      if (st === 1) {
        const now = Date.now();
        // After an ad YouTube often resumes at 0; seek back to the line (debounced).
        if ((cur < t.start - 0.35 || cur >= t.end + 0.2) && now - lastSeek.current > 800) {
          lastSeek.current = now;
          try { p.seekTo(t.start, true); } catch { /* ignore */ }
          return;
        }
        if (cur >= t.end - 0.04 && cur < t.end + 1.5) {
          try { p.pauseVideo(); p.seekTo(t.end, true); } catch { /* ignore */ }
          stopWatch();
          target.current = null;
          setSinging(null);
        }
      } else if (st === 0) {
        stopWatch();
        target.current = null;
        setSinging(null);
      }
    }, 80);
  };

  // Embed via the IFrame Player API so 「听原唱」 can seek / play / pause at a line's times.
  // We never download or host the recording — only drive the official YouTube player.
  useEffect(() => {
    const wrap = ytHost.current;
    const id = lesson.source?.youtubeId;
    if (!wrap || !id) return;
    const mount = document.createElement("div");
    wrap.innerHTML = "";
    wrap.appendChild(mount);
    let dead = false;
    let player: YtPlayer | null = null;
    loadYtApi().then(() => {
      if (dead || !window.YT?.Player) return;
      player = new window.YT.Player(mount, {
        host: "https://www.youtube-nocookie.com",
        videoId: id,
        width: "100%",
        height: "100%",
        playerVars: {
          rel: 0,
          playsinline: 1,
          modestbranding: 1,
          origin: typeof window !== "undefined" ? window.location.origin : "https://treetreeacademy.com",
          enablejsapi: 1,
          cc_load_policy: 0,
        },
        events: {
          onReady: () => { if (!dead) setYtReady(true); },
          onStateChange: (e: { data: number }) => {
            const t = target.current, p = yt.current;
            if (!t || !p) return;
            if (e.data === 1) {
              try {
                const cur = p.getCurrentTime() || 0;
                if (cur < t.start - 0.35 || cur >= t.end) {
                  lastSeek.current = Date.now();
                  p.seekTo(t.start, true);
                }
              } catch { /* ignore */ }
            }
            if (e.data === 2 && target.current) {
              // User paused the YouTube player itself; stop following this line.
              try {
                const cur = p.getCurrentTime() || 0;
                if (cur < (target.current.end - 0.12)) { stopWatch(); target.current = null; setSinging(null); }
              } catch { /* ignore */ }
            }
          },
        },
      });
      yt.current = player;
    });
    return () => {
      dead = true;
      stopWatch();
      try { player?.destroy(); } catch { /* ignore */ }
      yt.current = null;
      if (wrap) wrap.innerHTML = "";
    };
  }, [lesson.source?.youtubeId]);

  const stopSung = () => {
    stopWatch();
    target.current = null;
    setSinging(null);
    try { yt.current?.pauseVideo(); } catch { /* ignore */ }
  };

  const start = useCallback((id: string, line?: number) => {
    const a = audio.current; if (!a) return;
    stopSung();
    a.pause();
    a.onended = () => {
      const next = queue.current.shift();
      if (next) { const ln = Number(next.slice(2)) - 1; start(next, ln); } else setPlaying(null);
    };
    a.src = blobs.current[id] || base + id + ".mp3";
    a.playbackRate = slowRef.current ? 0.75 : 1;
    (a as any).preservesPitch = true;
    a.currentTime = 0;
    setPlaying({ id, line });
    a.play().catch(() => setPlaying(null));
  }, [base]);

  const play = (id: string, line?: number) => { queue.current = []; setAll(false); start(id, line); };
  useEffect(() => { if (!playing) setAll(false); }, [playing]);
  const playAll = () => {
    if (all) { queue.current = []; audio.current?.pause(); setPlaying(null); return; }
    queue.current = lesson.lines.slice(1).map((_, i) => `l-${i + 2}`);
    start("l-1", 0); setAll(true);
  };
  const tapWord = (w: string, line: number) => { setWord(w.toLowerCase()); play(wordId(w), line); };

  // playVideo() is called synchronously from the click so mobile browsers count it as a user gesture.
  const playSung = (line: number, rep: number) => {
    const seg = lesson.lines[line]?.sung?.[rep];
    if (!seg) return;
    queue.current = [];
    setAll(false);
    audio.current?.pause();
    setPlaying(null);
    target.current = { line, rep, start: seg.start, end: seg.end };
    setSinging({ line, rep });
    const p = yt.current;
    if (!p) return;
    lastSeek.current = Date.now();
    try { p.playVideo(); } catch { /* ignore */ }
    try { p.seekTo(seg.start, true); } catch { /* ignore */ }
    startWatch();
  };

  const info = word ? lesson.words[word] : null;
  const total = new Set(allIds).size;
  const hasSung = lesson.lines.some((l) => l.sung && l.sung.length > 0);
  const isBook = !lesson.source;

  return (
    <div className="xy">
      {lesson.source && (
        <>
          <div className="xy-video">
            <div ref={ytHost} className="xy-video__host" />
          </div>
          <p className="xy-src">视频：<a href={`https://www.youtube.com/watch?v=${lesson.source.youtubeId}`} target="_blank" rel="noopener noreferrer">{lesson.source.channel} ↗</a>　{lesson.about}</p>
        </>
      )}
      {!lesson.source && <p className="xy-src">{lesson.about}</p>}
      {hasSung && <p className="xy-src">{lesson.sungNote || "点「听原唱」会在上面的视频里跳到这一句，唱完自动停。原唱只在 YouTube 里播放，我们不会另存录音。"}</p>}

      <section className="xy-sec">
        <h2>{isBook ? "📖 绘本正文 · 中西对照" : "🎵 歌词 · 中西对照"}</h2>
        <p className="xy-howto">点 <b>▶</b> 听这一句的{isBook ? "朗读" : "标准读音"}；{hasSung && <>点 <b>🎵 听原唱</b> 听视频里这一句是怎么唱的。</>}点任意一个<span className="xy-u">西语单词</span>听这个词、看读音和用法。</p>
        <div className="xy-bar">
          <button type="button" className="xy-chip xy-chip--main" onClick={playAll}>
            {all ? "■ 停止" : isBook ? "▶ 整本连读" : "▶ 整首连读"}
          </button>
          <button type="button" className={`xy-chip${slow ? " is-on" : ""}`} aria-pressed={slow} onClick={() => setSlow(!slow)}>🐢 慢速</button>
          <button type="button" className={`xy-chip${showZh ? " is-on" : ""}`} aria-pressed={showZh} onClick={() => setShowZh(!showZh)}>中文</button>
          <span className="xy-ready" aria-live="polite">{ready < total ? `声音加载 ${ready}/${total}` : "✓ 声音已就绪"}</span>
        </div>
        <ol className="xy-lyrics">
          {lesson.lines.map((l, i) => (
            <li key={i} className={`${playing?.line === i ? "is-playing" : ""}${singing?.line === i ? " is-singing" : ""}`}>
              <button type="button" className="xy-play" aria-label={`播放第 ${i + 1} 句读音`} onClick={() => play(`l-${i + 1}`, i)}>
                {playing?.id === `l-${i + 1}` ? "❚❚" : "▶"}
              </button>
              <div className="xy-line">
                <p className="xy-es" lang="es">
                  {l.es.split(WORD_RE).map((t, k) =>
                    k % 2 === 1 ? (
                      <button type="button" key={k} onClick={() => tapWord(t, i)}
                        className={`xy-w${word === t.toLowerCase() ? " is-sel" : ""}${playing?.id === wordId(t) && playing.line === i ? " is-playing" : ""}`}>{t}</button>
                    ) : <span key={k}>{t}</span>
                  )}
                </p>
                {showZh && <p className="xy-zh">{l.zh}</p>}
                {l.sung && l.sung.length > 0 && (
                  <div className="xy-sung">
                    <button type="button" className={`xy-sung__btn${singing?.line === i && singing.rep === 0 ? " is-on" : ""}`}
                      disabled={!ytReady} onClick={() => playSung(i, 0)}
                      aria-label={`听原唱，第 ${i + 1} 句${l.sung.length > 1 ? "第一遍" : ""}`}>
                      🎵 听原唱
                    </button>
                    {l.sung.slice(1).map((_, r) => (
                      <button type="button" key={r + 1}
                        className={`xy-sung__btn xy-sung__btn--rep${singing?.line === i && singing.rep === r + 1 ? " is-on" : ""}`}
                        disabled={!ytReady} onClick={() => playSung(i, r + 1)}
                        aria-label={`听原唱，第 ${i + 1} 句第 ${r + 2} 遍`}>
                        第{r + 2}遍
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="xy-sec">
        <h2>📒 入门词汇</h2>
        <p className="xy-howto">每个词都能点着听。标“拓展”的是歌里没有、但顺手一起记的。</p>
        {lesson.vocab.map((g) => (
          <div key={g.title} className="xy-group">
            <h3>{g.title}{g.note && <span className="xy-note">（{g.note}）</span>}</h3>
            <div className="xy-items">
              {g.items.map((it) => {
                const id = phraseId(it.es);
                return (
                  <button type="button" key={it.es} className={`xy-item${playing?.id === id ? " is-playing" : ""}`}
                    onClick={() => { play(id); if (lesson.words[it.es.toLowerCase()]) setWord(it.es.toLowerCase()); }}>
                    <span className="xy-item__es" lang="es">🔊 {it.es}</span>
                    <span className="xy-item__zh">{it.zh}{it.extra && <em>拓展</em>}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </section>

      <section className="xy-sec">
        <h2>💡 语言小提示 · 跟中文比一比</h2>
        {lesson.tips.map((t, i) => (
          <div key={i} className="xy-tip">
            <h3>{i + 1}. {t.title}</h3>
            <p>{t.body}</p>
            <p className="xy-cmp"><span>🀄 对比中文</span>{t.cmp}</p>
            {t.ex && (
              <div className="xy-ex">
                {t.ex.map((e) => (
                  <button type="button" key={e} className="xy-chip" lang="es" onClick={() => { if (lesson.words[e.toLowerCase()]) setWord(e.toLowerCase()); play(phraseId(e)); }}>🔊 {e}</button>
                ))}
              </div>
            )}
          </div>
        ))}
      </section>

      {info && word && (
        <div className="xy-sheet" role="dialog" aria-label={`${word} 的读音和用法`}>
          <div className="xy-sheet__head">
            <button type="button" className="xy-sheet__word" lang="es" onClick={() => play(wordId(word))}>🔊 {word}</button>
            <span className="xy-ipa">[{info.ipa}]</span>
            <button type="button" className="xy-sheet__x" aria-label="关闭" onClick={() => setWord(null)}>✕</button>
          </div>
          <div className="xy-sheet__body">
            <p className="xy-mean">{info.zh}<span className="xy-pos">{info.pos}</span></p>
            <p><b>怎么读：</b>{info.say}</p>
            <p><b>用法：</b>{info.use}</p>
            <p className="xy-cmp"><span>🀄 对比中文</span>{info.cmp}</p>
          </div>
        </div>
      )}
    </div>
  );
}
