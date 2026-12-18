"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type EnBook, enSlug, EN_WORD_RE } from "@/lib/yingyu-read/books";

type Playing = { id: string; line?: number } | null;

export default function EnglishReader({ book }: { book: EnBook }) {
  const base = `/yingyu-read/audio/${book.slug}/`;
  const audio = useRef<HTMLAudioElement | null>(null);
  const blobs = useRef<Record<string, string>>({});
  const queue = useRef<string[]>([]);
  const [playing, setPlaying] = useState<Playing>(null);
  const [slow, setSlow] = useState(false);
  const [showZh, setShowZh] = useState(true);
  const [word, setWord] = useState<string | null>(null);
  const [ready, setReady] = useState(0);
  const [all, setAll] = useState(false);
  const slowRef = useRef(slow);
  slowRef.current = slow;

  const wordId = (w: string) => `w-${enSlug(w)}`;
  const phraseId = useCallback(
    (en: string) => (book.words[en.toLowerCase()] ? wordId(en) : `v-${enSlug(en)}`),
    [book.words]
  );

  const allIds = useMemo(
    () =>
      Array.from(
        new Set([
          ...book.lines.map((_, i) => `l-${i + 1}`),
          ...Object.keys(book.words).map(wordId),
          ...book.vocab.flatMap((g) => g.items.map((it) => phraseId(it.en))),
          ...book.tips.flatMap((t) => (t.ex ?? []).map((e) => phraseId(e))),
        ])
      ),
    [book, phraseId]
  );

  useEffect(() => {
    const a = new Audio();
    a.preload = "auto";
    audio.current = a;
    let cancelled = false;
    let n = 0;
    (async () => {
      for (let i = 0; i < allIds.length; i += 6) {
        await Promise.all(
          allIds.slice(i, i + 6).map(async (id) => {
            try {
              const r = await fetch(base + id + ".mp3");
              if (r.ok && !cancelled) {
                blobs.current[id] = URL.createObjectURL(await r.blob());
                setReady(++n);
              }
            } catch {
              /* fall back to plain URL */
            }
          })
        );
      }
    })();
    return () => {
      cancelled = true;
      a.pause();
      Object.values(blobs.current).forEach(URL.revokeObjectURL);
    };
  }, [allIds, base]);

  const start = useCallback(
    (id: string, line?: number) => {
      const a = audio.current;
      if (!a) return;
      a.pause();
      a.onended = () => {
        const next = queue.current.shift();
        if (next) {
          const ln = Number(next.slice(2)) - 1;
          start(next, ln);
        } else {
          setPlaying(null);
        }
      };
      a.src = blobs.current[id] || base + id + ".mp3";
      a.playbackRate = slowRef.current ? 0.75 : 1;
      (a as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
      a.currentTime = 0;
      setPlaying({ id, line });
      a.play().catch(() => setPlaying(null));
    },
    [base]
  );

  const play = (id: string, line?: number) => {
    queue.current = [];
    setAll(false);
    start(id, line);
  };

  useEffect(() => {
    if (!playing) setAll(false);
  }, [playing]);

  const playAll = () => {
    if (all) {
      queue.current = [];
      audio.current?.pause();
      setPlaying(null);
      return;
    }
    queue.current = book.lines.slice(1).map((_, i) => `l-${i + 2}`);
    start("l-1", 0);
    setAll(true);
  };

  const tapWord = (w: string, line: number) => {
    setWord(w.toLowerCase());
    play(wordId(w), line);
  };

  const info = word ? book.words[word] : null;
  const total = allIds.length;

  return (
    <div className="xy">
      <p className="xy-src">{book.about}</p>

      <section className="xy-sec">
        <h2>📖 绘本正文 · 中英对照</h2>
        <p className="xy-howto">
          点 <b>▶</b> 听这一句的标准美式读音；点任意一个<span className="xy-u">英文单词</span>听这个词、看音标、读法和中文对比。
        </p>
        <div className="xy-bar">
          <button type="button" className="xy-chip xy-chip--main" onClick={playAll}>
            {all ? "■ 停止" : "▶ 整本连读"}
          </button>
          <button
            type="button"
            className={`xy-chip${slow ? " is-on" : ""}`}
            aria-pressed={slow}
            onClick={() => setSlow(!slow)}
          >
            🐢 慢速
          </button>
          <button
            type="button"
            className={`xy-chip${showZh ? " is-on" : ""}`}
            aria-pressed={showZh}
            onClick={() => setShowZh(!showZh)}
          >
            中文
          </button>
          <span className="xy-ready" aria-live="polite">
            {ready < total ? `声音加载 ${ready}/${total}` : "✓ 声音已就绪"}
          </span>
        </div>

        <ol className="xy-lyrics">
          {book.lines.map((l, i) => (
            <li key={i} className={playing?.line === i ? "is-playing" : ""}>
              <button
                type="button"
                className="xy-play"
                aria-label={`播放第 ${i + 1} 句读音`}
                onClick={() => play(`l-${i + 1}`, i)}
              >
                {playing?.id === `l-${i + 1}` ? "❚❚" : "▶"}
              </button>
              <div className="xy-line">
                <p className="xy-es" lang="en">
                  {l.en.split(EN_WORD_RE).map((t, k) =>
                    k % 2 === 1 ? (
                      <button
                        type="button"
                        key={k}
                        onClick={() => tapWord(t, i)}
                        className={`xy-w${word === t.toLowerCase() ? " is-sel" : ""}${playing?.id === wordId(t) && playing.line === i ? " is-playing" : ""}`}
                      >
                        {t}
                      </button>
                    ) : (
                      <span key={k}>{t}</span>
                    )
                  )}
                </p>
                {showZh && <p className="xy-zh">{l.zh}</p>}
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="xy-sec">
        <h2>📒 核心词汇</h2>
        <p className="xy-howto">每个词和短语都能点着听，整组记更顺口。</p>
        {book.vocab.map((g) => (
          <div key={g.title} className="xy-group">
            <h3>
              {g.title}
              {g.note && <span className="xy-note">（{g.note}）</span>}
            </h3>
            <div className="xy-items">
              {g.items.map((it) => {
                const id = phraseId(it.en);
                return (
                  <button
                    type="button"
                    key={it.en}
                    className={`xy-item${playing?.id === id ? " is-playing" : ""}`}
                    onClick={() => {
                      play(id);
                      if (book.words[it.en.toLowerCase()]) setWord(it.en.toLowerCase());
                    }}
                  >
                    <span className="xy-item__es" lang="en">
                      🔊 {it.en}
                    </span>
                    <span className="xy-item__zh">
                      {it.zh}
                      {it.extra && <em>拓展</em>}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </section>

      <section className="xy-sec">
        <h2>💡 英语规律总结 · 跟中文比一比</h2>
        {book.tips.map((t, i) => (
          <div key={i} className="xy-tip">
            <h3>
              {i + 1}. {t.title}
            </h3>
            <p>{t.body}</p>
            <p className="xy-cmp">
              <span>🀄 对比中文</span>
              {t.cmp}
            </p>
            {t.ex && (
              <div className="xy-ex">
                {t.ex.map((e) => (
                  <button
                    type="button"
                    key={e}
                    className="xy-chip"
                    lang="en"
                    onClick={() => {
                      if (book.words[e.toLowerCase()]) setWord(e.toLowerCase());
                      play(phraseId(e));
                    }}
                  >
                    🔊 {e}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
      </section>

      {info && word && (
        <div className="xy-sheet" role="dialog" aria-label={`${word} 的读音和用法`}>
          <div className="xy-sheet__head">
            <button type="button" className="xy-sheet__word" lang="en" onClick={() => play(wordId(word))}>
              🔊 {word}
            </button>
            <span className="xy-ipa">[{info.ipa}]</span>
            <button type="button" className="xy-sheet__x" aria-label="关闭" onClick={() => setWord(null)}>
              ✕
            </button>
          </div>
          <div className="xy-sheet__body">
            <p className="xy-mean">
              {info.zh}
              <span className="xy-pos">{info.pos}</span>
            </p>
            <p>
              <b>怎么读：</b>
              {info.say}
            </p>
            <p>
              <b>用法：</b>
              {info.use}
            </p>
            <p className="xy-cmp">
              <span>🀄 对比中文</span>
              {info.cmp}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
