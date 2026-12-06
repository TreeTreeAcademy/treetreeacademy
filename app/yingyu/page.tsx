import type { Metadata } from "next";
import LessonView from "./LessonView";
import { latestLesson } from "@/lib/yingyu/lessons";

export const metadata: Metadata = { title: "口语助教（会员）", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function YingyuPage() {
  return <LessonView lessonId={latestLesson().id} path="/yingyu" />;
}
