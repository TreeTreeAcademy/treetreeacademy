import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LESSONS, getLesson } from "@/lib/xiyu/lessons";
import LessonPlayer from "../LessonPlayer";

export const dynamicParams = false;
export function generateStaticParams() {
  return LESSONS.map((l) => ({ slug: l.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const l = getLesson((await params).slug);
  return l ? { title: `${l.titleZh} · ${l.title} · 西语实验`, description: l.source ? `歌曲《${l.title}》中西对照歌词、点词发音、入门词汇和语法小总结。` : `绘本《${l.title}》中西对照正文、点词发音、入门词汇和语法小总结。` } : {};
}

export default async function XiyuLesson({ params }: { params: Promise<{ slug: string }> }) {
  const lesson = getLesson((await params).slug);
  if (!lesson) notFound();
  return (
    <>
      <a href="/xiyu" className="back-link">← 西语实验</a>
      <p className="xy-eyebrow">{lesson.level}</p>
      <h1 className="xy-title"><span lang="es">{lesson.title}</span><small>{lesson.titleZh}</small></h1>
      <LessonPlayer lesson={lesson} />
    </>
  );
}
