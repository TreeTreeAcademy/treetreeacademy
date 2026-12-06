import type { Metadata } from "next";
import LessonView from "../LessonView";

export const metadata: Metadata = { title: "英语地道化（会员）", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function YingyuLessonPage({ params }: { params: Promise<{ lesson: string }> }) {
  const { lesson } = await params;
  return <LessonView lessonId={lesson} path={`/yingyu/${lesson}`} />;
}
