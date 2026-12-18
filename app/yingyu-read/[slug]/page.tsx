import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EN_BOOKS, getEnBook } from "@/lib/yingyu-read/books";
import EnglishReader from "../EnglishReader";

export const dynamicParams = false;
export function generateStaticParams() {
  return EN_BOOKS.map((b) => ({ slug: b.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const b = getEnBook((await params).slug);
  return b
    ? {
        title: `${b.titleZh} · ${b.title} · 英语点读`,
        description: `绘本《${b.titleZh}》中英对照点读、点词听美音、核心词汇和英语规律小总结。`,
      }
    : {};
}

export default async function YingyuReadBookPage({ params }: { params: Promise<{ slug: string }> }) {
  const book = getEnBook((await params).slug);
  if (!book) notFound();
  return (
    <>
      <a href="/yingyu-read" className="back-link">← 英语点读</a>
      <p className="xy-eyebrow">{book.level}</p>
      <h1 className="xy-title">
        <span lang="en">{book.title}</span>
        <small>{book.titleZh}</small>
      </h1>
      <EnglishReader book={book} />
    </>
  );
}
