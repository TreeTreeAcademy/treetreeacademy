import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect, notFound } from "next/navigation";
import { READER_COOKIE, verifySession } from "@/lib/reader/session";
import { getMaterial } from "@/lib/yingyu/materials";
import ShadowPlayer from "./ShadowPlayer";

export const metadata: Metadata = { title: "跟读素材 · 口语助教（会员）", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

// Same login gate as the rest of 口语助教 (middleware also redirects).
export default async function ShadowPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const path = `/yingyu/shadow/${id}`;
  const user = await verifySession((await cookies()).get(READER_COOKIE)?.value);
  if (!user) redirect(`/login?next=${encodeURIComponent(path)}`);
  const m = getMaterial(id);
  if (!m) notFound();
  return (
    <div className="yy-page">
      <p className="xy-eyebrow">会员独享 🔒 · 口语助教 · 跟读素材</p>
      <h1 className="xy-title">{m.title}<small>{m.titleZh} · {m.series} · 0.7 倍速</small></h1>
      <p className="yy-back"><a href="/yingyu">← 返回口语助教</a></p>
      <ShadowPlayer m={m} />
    </div>
  );
}
