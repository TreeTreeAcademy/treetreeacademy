import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ZH_BOOKS, getZhBook } from "@/lib/en-chinese/books";
import ChineseReader from "../ChineseReader";

export const dynamicParams = false;
export function generateStaticParams() {
  return ZH_BOOKS.map((b) => ({ slug: b.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const b = getZhBook((await params).slug);
  return b
    ? {
        title: `${b.title} · Tap & Read Chinese`,
        description: `Interactive Mandarin picture book reader for ${b.title} (${b.titleZh}): pinyin, tap-to-hear character audio, polyphone notes, and Chinese language patterns.`,
      }
    : {};
}

export default async function EnChineseBookPage({ params }: { params: Promise<{ slug: string }> }) {
  const book = getZhBook((await params).slug);
  if (!book) notFound();
  return (
    <div className="lp-page" lang="en">
      <div className="en-reader-wrap">
        <a href="/en/chinese" className="back-link">← Tap &amp; Read Chinese</a>
        <p className="xy-eyebrow">{book.level}</p>
        <h1 className="xy-title">
          {book.title}
          <small lang="zh-CN">{book.titleZh}</small>
        </h1>
        <ChineseReader book={book} />
      </div>
    </div>
  );
}
