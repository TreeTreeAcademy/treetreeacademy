"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type ZhBook, zhCharId, CJK_RE } from "@/lib/en-chinese/books";

type Playing = { id: string; line?: number } | null;

const TONE_LABELS: Record<number, string> = {
  0: "Neutral tone · light",
  1: "1st tone · high flat (ˉ)",
  2: "2nd tone · rising (ˊ)",
  3: "3rd tone · low dipping (ˇ)",
  4: "4th tone · sharp falling (ˋ)",
};

export default function ChineseReader({ book }: { book: ZhBook }) {
  const base = `/en/chinese/audio/${book.slug}/`;
  const audio = useRef<HTMLAudioElement | null>(null);
  const blobs = useRef<Record<string, string>>({});
  const queue = useRef<string[]>([]);
  const [playing, setPlaying] = useState<Playing>(null);
  const [slow, setSlow] = useState(false);
  const [showPinyin, setShowPinyin] = useState(true);
  const [showEn, setShowEn] = useState(true);
  const [selectedChar, setSelectedChar] = useState<string | null>(null);
  const [ready, setReady] = useState(0);
  const [all, setAll] = useState(false);
  const slowRef = useRef(slow);
  slowRef.current = slow;

  const vocabIdByZh = useMemo(() => {
    const m: Record<string, string> = {};
    for (const g of book.vocab) {
      for (const it of g.items) m[it.zh] = it.id;
    }
    return m;
  }, [book.vocab]);

  const allIds = useMemo(
    () =>
      Array.from(
        new Set([
          ...book.lines.map((_, i) => `l-${i + 1}`),
          ...Object.keys(book.chars).map(zhCharId),
          ...book.vocab.flatMap((g) => g.items.map((it) => it.id)),
        ])
      ),
    [book]
  );

  // Preload all clips once so tapping any character or sentence plays instantaneously.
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
              /* fall back to direct URL */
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

  const tapChar = (ch: string, line: number) => {
    setSelectedChar(ch);
    play(zhCharId(ch), line);
  };

  const info = selectedChar ? book.chars[selectedChar] : null;
  const total = allIds.length;

  return (
    <div className="xy">
      <p className="xy-src">{book.about}</p>

      <section className="xy-sec">
        <h2>📖 Story · Tap Any Character</h2>
        <p className="xy-howto">
          Tap <b>▶</b> to hear a full sentence in Sasha&apos;s voice, or tap any{" "}
          <span className="xy-u">Chinese character</span> to hear its pronunciation and open its card. Characters with a
          small amber dot (<span className="zh-dot-sample" aria-hidden="true" />) are{" "}
          <b>polyphones (多音字)</b> with more than one reading.
        </p>
        <div className="xy-bar">
          <button type="button" className="xy-chip xy-chip--main" onClick={playAll}>
            {all ? "■ Stop" : "▶ Play All"}
          </button>
          <button
            type="button"
            className={`xy-chip${slow ? " is-on" : ""}`}
            aria-pressed={slow}
            onClick={() => setSlow(!slow)}
          >
            🐢 Slow (0.75×)
          </button>
          <button
            type="button"
            className={`xy-chip${showPinyin ? " is-on" : ""}`}
            aria-pressed={showPinyin}
            onClick={() => setShowPinyin(!showPinyin)}
          >
            Pinyin
          </button>
          <button
            type="button"
            className={`xy-chip${showEn ? " is-on" : ""}`}
            aria-pressed={showEn}
            onClick={() => setShowEn(!showEn)}
          >
            English
          </button>
          <span className="xy-ready" aria-live="polite">
            {ready < total ? `Loading audio ${ready}/${total}` : "✓ Audio ready"}
          </span>
        </div>

        <ol className="xy-lyrics">
          {book.lines.map((l, i) => (
            <li key={i} className={playing?.line === i ? "is-playing" : ""}>
              <button
                type="button"
                className="xy-play"
                aria-label={`Play sentence ${i + 1}`}
                onClick={() => play(`l-${i + 1}`, i)}
              >
                {playing?.id === `l-${i + 1}` ? "❚❚" : "▶"}
              </button>
              <div className="xy-line">
                <p className="zh-sent" lang="zh-CN">
                  {l.zh.split(CJK_RE).map((tok, k) => {
                    if (k % 2 === 1 && book.chars[tok]) {
                      const c = book.chars[tok];
                      const cid = zhCharId(tok);
                      const isSel = selectedChar === tok;
                      const isPl = playing?.id === cid && playing.line === i;
                      return (
                        <button
                          type="button"
                          key={k}
                          onClick={() => tapChar(tok, i)}
                          className={`zh-char${isSel ? " is-sel" : ""}${isPl ? " is-playing" : ""}${c.poly ? " is-poly" : ""}`}
                          aria-label={`${tok} (${c.py}): ${c.en}`}
                        >
                          {showPinyin && <span className="zh-py">{c.py}</span>}
                          <span className="zh-hz">
                            {tok}
                            {c.poly && <span className="zh-poly-dot" aria-hidden="true" />}
                          </span>
                        </button>
                      );
                    }
                    return tok ? (
                      <span key={k} className="zh-punct">
                        {tok}
                      </span>
                    ) : null;
                  })}
                </p>
                {showEn && <p className="xy-zh">{l.en}</p>}
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="xy-sec">
        <h2>📒 Key Vocabulary &amp; Phrases</h2>
        <p className="xy-howto">Tap any phrase to hear how the characters flow together in natural speech.</p>
        {book.vocab.map((g) => (
          <div key={g.title} className="xy-group">
            <h3>
              {g.title}
              {g.note && <span className="xy-note"> — {g.note}</span>}
            </h3>
            <div className="xy-items">
              {g.items.map((it) => (
                <button
                  type="button"
                  key={it.id}
                  className={`xy-item${playing?.id === it.id ? " is-playing" : ""}`}
                  onClick={() => play(it.id)}
                >
                  <span className="xy-item__es" lang="zh-CN">
                    🔊 {it.zh}
                  </span>
                  <span className="zh-item-py">{it.py}</span>
                  <span className="xy-item__zh">{it.en}</span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </section>

      <section className="xy-sec">
        <h2>💡 Chinese Language Patterns · How It Works</h2>
        {book.tips.map((t, i) => (
          <div key={i} className="xy-tip">
            <h3>
              {i + 1}. {t.title}
            </h3>
            <p>{t.body}</p>
            <p className="xy-cmp">
              <span>🌏 Compared to English</span>
              {t.cmp}
            </p>
            {t.ex && (
              <div className="xy-ex">
                {t.ex.map((ex) => {
                  const vid = vocabIdByZh[ex];
                  if (!vid) return null;
                  return (
                    <button type="button" key={ex} className="xy-chip" lang="zh-CN" onClick={() => play(vid)}>
                      🔊 {ex}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ))}
      </section>

      {info && selectedChar && (
        <div className="xy-sheet" role="dialog" aria-label={`Character details for ${selectedChar}`}>
          <div className="xy-sheet__head">
            <button
              type="button"
              className="xy-sheet__word"
              lang="zh-CN"
              onClick={() => play(zhCharId(selectedChar))}
            >
              🔊 {selectedChar}
            </button>
            <span className="xy-ipa">{info.py}</span>
            <span className="zh-tone-badge">{TONE_LABELS[info.tone] ?? ""}</span>
            <button type="button" className="xy-sheet__x" aria-label="Close" onClick={() => setSelectedChar(null)}>
              ✕
            </button>
          </div>
          <div className="xy-sheet__body">
            <p className="xy-mean">
              {info.en}
              <span className="xy-pos">{info.pos}</span>
            </p>
            {info.poly && (
              <p className="zh-poly-box">
                <b>⚠️ {info.poly}</b>
              </p>
            )}
            <p>
              <b>How to say it:</b> {info.say}
            </p>
            <p className="xy-cmp">
              <span>💡 Pattern &amp; Memory Tip</span>
              {info.tip}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
