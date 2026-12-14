import { cookies } from "next/headers";
import { redirect, notFound } from "next/navigation";
import { READER_COOKIE, verifySession } from "@/lib/reader/session";
import { isAdmin } from "@/lib/reader/users";
import { blobConfigured } from "@/lib/reader/blob";
import { readAnalysis, readManifest } from "@/lib/yingyu/crypto";
import { YY_LESSONS } from "@/lib/yingyu/lessons";
import { YY_MATERIALS } from "@/lib/yingyu/materials";
import Coach from "./Coach";
import Recorder from "./Recorder";

// Server-side gate (middleware also redirects): no session -> /login, and private lessons are only shown to their owner.
export default async function LessonView({ lessonId, path }: { lessonId?: string; path: string }) {
  const user = await verifySession((await cookies()).get(READER_COOKIE)?.value);
  if (!user) redirect(`/login?next=${encodeURIComponent(path)}`);
  const man = await readManifest();
  const all = man.length ? man : YY_LESSONS.map((l) => ({ ...l, owner: "sasha" }));
  const mine = all.filter((l) => l.owner === user || isAdmin(user));
  const id = lessonId || mine[mine.length - 1]?.id;
  const entry = mine.find((l) => l.id === id);
  if (lessonId && !entry) notFound();
  const a = entry ? await readAnalysis(entry.id) : null;
  return (
    <div className="yy-page">
      <p className="xy-eyebrow">会员独享 🔒 · 口语助教</p>
      <h1 className="xy-title">口语助教<small>朗读诊断：逐句标注 · 单词示范 · 停顿建议 · 跟读反馈</small></h1>
      <section className="yy-mats">
        <h2 className="yy-mats__h">跟读素材<small>整篇脚本 · 0.7 倍速 · 逐句高亮 · 点句跳播</small></h2>
        {YY_MATERIALS.map((m) => (
          <a key={m.id} className="yy-mat" href={`/yingyu/shadow/${m.id}`}>
            <b>{m.title}</b>
            <span>{m.titleZh} · {m.series} · {m.sentences.length} 句 · {Math.round(m.total / 60)} 分钟</span>
          </a>
        ))}
      </section>
      {mine.length > 1 && (
        <nav className="yy-lessons">
          {[...mine].reverse().map((l) => (
            <a key={l.id} href={`/yingyu/${l.id}`} className={l.id === entry?.id ? "is-on" : ""}>{l.title}</a>
          ))}
        </nav>
      )}
      {a ? <Coach a={a} /> : entry ? <p className="card">这篇分析暂时打不开（服务器解密失败）。请联系管理员。</p> : <p className="card">还没有分析好的朗读。在下面提交脚本和录音吧。</p>}
      <Recorder blob={blobConfigured()} />
    </div>
  );
}
