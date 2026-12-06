import { cookies } from "next/headers";
import { redirect, notFound } from "next/navigation";
import { READER_COOKIE, verifySession } from "@/lib/reader/session";
import { blobConfigured } from "@/lib/reader/blob";
import { readAnalysis } from "@/lib/yingyu/crypto";
import { YY_LESSONS } from "@/lib/yingyu/lessons";
import Coach from "./Coach";
import Recorder from "./Recorder";

// Server-side gate (middleware also redirects): no session -> /login, and the private analysis is never rendered.
export default async function LessonView({ lessonId, path }: { lessonId: string; path: string }) {
  const user = await verifySession((await cookies()).get(READER_COOKIE)?.value);
  if (!user) redirect(`/login?next=${encodeURIComponent(path)}`);
  if (!YY_LESSONS.some((l) => l.id === lessonId)) notFound();
  const a = await readAnalysis(lessonId);
  return (
    <div className="yy-page">
      <p className="xy-eyebrow">会员独享 🔒 · 英语地道化</p>
      <h1 className="xy-title">英语地道化<small>朗读诊断：逐句标注 · 单词示范 · 停顿建议</small></h1>
      {YY_LESSONS.length > 1 && (
        <nav className="yy-lessons">
          {YY_LESSONS.map((l) => (
            <a key={l.id} href={`/yingyu/${l.id}`} className={l.id === lessonId ? "is-on" : ""}>{l.title}</a>
          ))}
        </nav>
      )}
      {a ? <Coach a={a} /> : <p className="card">这篇分析暂时打不开（服务器解密失败）。请联系管理员。</p>}
      <Recorder blob={blobConfigured()} />
    </div>
  );
}
