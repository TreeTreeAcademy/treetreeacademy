import type { Metadata } from "next";
import { ZH_BOOKS } from "@/lib/en-chinese/books";

export const metadata: Metadata = {
  title: "Tap & Read Chinese",
  description:
    "Interactive Chinese picture books for non-Chinese speakers: pinyin above every character, tap any character or sentence to hear natural Mandarin, polyphone notes, and Chinese language patterns.",
};

export default function EnChineseIndex() {
  return (
    <div className="lp-page" lang="en">
      <div className="en-reader-wrap">
        <a href="/en/start" className="back-link">← Back to English home</a>
        <h1>Tap &amp; Read Chinese <span className="xy-h1-es" lang="zh-CN">中文绘本点读</span></h1>
        <p className="lead">
          Made for non-Chinese speakers learning Mandarin pronunciation. Every character has pinyin above it — tap any single character or whole sentence to hear natural Mandarin immediately, spot polyphones (多音字), and learn the patterns behind Chinese.
        </p>
        <div className="card-list">
          {ZH_BOOKS.map((b) => (
            <a key={b.slug} href={`/en/chinese/${b.slug}`} className="card card-link">
              <div className="card__eyebrow">
                <span className="badge">{b.level}</span>
                <span className="badge badge--warm">📖 {b.kind ?? "Picture Book"}</span>
              </div>
              <h2 className="card__title">
                {b.title} <span lang="zh-CN">· {b.titleZh}</span>
              </h2>
              <p className="card__themes">
                {b.lines.length} sentences · {Object.keys(b.chars).length} clickable characters · {b.tips.length} Chinese language patterns
              </p>
            </a>
          ))}
        </div>
        <p className="meta" style={{ marginTop: "1.5rem" }}>More picture books coming soon.</p>
      </div>
    </div>
  );
}
