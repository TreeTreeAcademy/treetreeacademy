"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { type XyLesson, xySlug, WORD_RE } from "@/lib/xiyu/lessons";

type Playing = { id: string; line?: number } | null;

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
  const slowRef = useRef(slow); slowRef.current = slow;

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

  const start = useCallback((id: string, line?: number) => {
    const a = audio.current; if (!a) return;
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
  const [all, setAll] = useState(false);
  useEffect(() => { if (!playing) setAll(false); }, [playing]);
  const playAll = () => {
    if (all) { queue.current = []; audio.current?.pause(); setPlaying(null); return; }
    queue.current = lesson.lines.slice(1).map((_, i) => `l-${i + 2}`);
    start("l-1", 0); setAll(true);
  };
  const tapWord = (w: string, line: number) => { setWord(w.toLowerCase()); play(wordId(w), line); };

  const info = word ? lesson.words[word] : null;
  const total = new Set(allIds).size;

  return (
    <div className="xy">
      <div className="xy-video">
        <iframe
          src={`https://www.youtube-nocookie.com/embed/${lesson.source.youtubeId}?rel=0&playsinline=1`}
          title={lesson.source.videoTitle} loading="lazy"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          referrerPolicy="strict-origin-when-cross-origin" allowFullScreen />
      </div>
      <p className="xy-src">视频：<a href={`https://www.youtube.com/watch?v=${lesson.source.youtubeId}`} target="_blank" rel="noopener noreferrer">{lesson.source.channel} ↗</a>　{lesson.about}</p>

      <section className="xy-sec">
        <h2>🎵 歌词 · 中西对照</h2>
        <p className="xy-howto">点 <b>▶</b> 听整句，点任意一个<span className="xy-u">西语单词</span>听这个词、看读音和用法。</p>
        <div className="xy-bar">
          <button type="button" className="xy-chip xy-chip--main" onClick={playAll}>
            {all ? "■ 停止" : "▶ 整首连读"}
          </button>
          <button type="button" className={`xy-chip${slow ? " is-on" : ""}`} aria-pressed={slow} onClick={() => setSlow(!slow)}>🐢 慢速</button>
          <button type="button" className={`xy-chip${showZh ? " is-on" : ""}`} aria-pressed={showZh} onClick={() => setShowZh(!showZh)}>中文</button>
          <span className="xy-ready" aria-live="polite">{ready < total ? `声音加载 ${ready}/${total}` : "✓ 声音已就绪"}</span>
        </div>
        <ol className="xy-lyrics">
          {lesson.lines.map((l, i) => (
            <li key={i} className={playing?.line === i ? "is-playing" : ""}>
              <button type="button" className="xy-play" aria-label={`播放第 ${i + 1} 句`} onClick={() => play(`l-${i + 1}`, i)}>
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
