import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { checkToken, COOKIE } from "@/lib/plan/server";
import PrompterApp from "./PrompterApp";

export const metadata: Metadata = {
  title: "提词器",
  robots: { index: false, follow: false, nocache: true },
};
export const dynamic = "force-dynamic";

// 私有工具：和 /plan 驾驶舱、/plan/messages 用同一个登录 cookie（plan_session）。没登录就回到 /plan 登录页。
export default async function PrompterPage() {
  if (!checkToken((await cookies()).get(COOKIE)?.value)) redirect("/plan");
  return <PrompterApp />;
}
