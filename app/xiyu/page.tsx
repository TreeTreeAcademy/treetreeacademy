import type { Metadata } from "next";
import { LESSONS } from "@/lib/xiyu/lessons";

export const metadata: Metadata = {
  title: "西语实验",
  description: "用儿歌学西班牙语：中西对照歌词、点词听真人发音、入门词汇和跟中文对照的语法小总结。",
};

export default function XiyuIndex() {
  return (
    <>
      <a href="/" className="back-link">← 返回首页</a>
      <h1>西语实验 <span className="xy-h1-es" lang="es">Laboratorio de español</span></h1>
      <p className="lead">用一首首歌学西班牙语（儿歌、老歌都有）：中西对照歌词，点任何一个词或一整句都能马上听发音，再配上入门词汇和“跟中文比一比”的语法小总结。</p>
      <div className="card-list">
        {LESSONS.map((l) => (
          <a key={l.slug} href={`/xiyu/${l.slug}`} className="card card-link">
            <div className="card__eyebrow"><span className="badge">{l.level}</span><span className="badge badge--warm">{l.source ? "🎵" : "📖"} {l.kind ?? "儿歌"}</span></div>
            <h2 className="card__title"><span lang="es">{l.title}</span> · {l.titleZh}</h2>
            <p className="card__themes">{l.lines.length} {l.source ? "句歌词" : "句"} · {Object.keys(l.words).length} 个单词可点读 · {l.tips.length} 条语法小提示</p>
          </a>
        ))}
      </div>
      <p className="meta" style={{ marginTop: "1.5rem" }}>更多歌曲和小课会陆续加进来。</p>
    </>
  );
}
