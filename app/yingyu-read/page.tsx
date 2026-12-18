import type { Metadata } from "next";
import { EN_BOOKS } from "@/lib/yingyu-read/books";

export const metadata: Metadata = {
  title: "英语点读",
  description: "给英语零基础和亲子共读的互动绘本点读：中英对照、点词听真人感美音、音标读法、核心词汇和英语规律小总结。",
};

export default function YingyuReadIndex() {
  return (
    <>
      <a href="/" className="back-link">← 返回首页</a>
      <h1>英语点读 <span className="xy-h1-es" lang="en">English Tap &amp; Read</span></h1>
      <p className="lead">
        用经典绘本学英语：中英对照，点任何一个英文单词就能马上听美式发音、看音标和中文对比；点 ▶ 听整句连读，还能一键切慢速，再配上核心词汇和“跟中文比一比”的英语规律总结。
      </p>
      <div className="card-list">
        {EN_BOOKS.map((b) => (
          <a key={b.slug} href={`/yingyu-read/${b.slug}`} className="card card-link">
            <div className="card__eyebrow">
              <span className="badge">{b.level}</span>
              <span className="badge badge--warm">📖 {b.kind ?? "绘本点读"}</span>
            </div>
            <h2 className="card__title">
              <span lang="en">{b.title}</span> · {b.titleZh}
            </h2>
            <p className="card__themes">
              {b.lines.length} 句绘本 · {Object.keys(b.words).length} 个单词可点读 · {b.tips.length} 条英语规律总结
            </p>
          </a>
        ))}
      </div>
      <p className="meta" style={{ marginTop: "1.5rem" }}>更多绘本会陆续加进来。</p>
    </>
  );
}
