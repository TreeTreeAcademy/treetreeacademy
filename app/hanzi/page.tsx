import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { READER_COOKIE, verifySession } from "@/lib/reader/session";
import HanziApp from "./HanziApp";

export const metadata: Metadata = { title: "汉字认读（会员）", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

// Members only (middleware also redirects). Book content is decrypted on the server and only sent to logged-in users.
export default async function HanziPage() {
  const user = await verifySession((await cookies()).get(READER_COOKIE)?.value);
  if (!user) redirect("/login?next=/hanzi");
  return (
    <>
      <HanziApp />
      <p className="hz-muted hz-noprint" style={{ maxWidth: 560, margin: "0 auto" }}><a href="/hanzi/lunch">旧版：午餐秘密游戏 →</a></p>
    </>
  );
}
