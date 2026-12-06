// Box worker status updates (Bearer READER_IMPORT_TOKEN): analyzing -> done (lesson id) | error.
// action "create" = box-side test submission (no Blob audio; the worker uses a local file) — used for end-to-end tests.
// action "delete" removes a record (test cleanup). Clears the poll flag when nothing is left to do.
import { importAuthorized, importDenied } from "@/lib/reader/importauth";
import { userExists, listUsers } from "@/lib/reader/users";
import { allSubs, clearFlag, listSubs, raiseFlag, saveSubs, type Sub } from "@/lib/yingyu/queue";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function POST(req: Request) {
  if (!importAuthorized(req)) return importDenied();
  const b = await req.json().catch(() => ({} as any));
  const user = String(b.user || "").toLowerCase();
  if (!userExists(user)) return Response.json({ error: "no user" }, { status: 400 });
  let items = await listSubs(user);
  if (b.action === "create") {
    const sub: Sub = { id: String(b.id || Date.now().toString(36)), at: new Date().toISOString(), script: String(b.script || "").slice(0, 8000),
      url: "", mime: String(b.mime || ""), size: Number(b.size) || 0, status: "pending", source: "box" };
    items = [sub, ...items.filter((s) => s.id !== sub.id)];
    await saveSubs(user, items); await raiseFlag();
    return Response.json({ ok: true, id: sub.id });
  }
  if (b.action === "delete") {
    items = items.filter((s) => s.id !== b.id);
  } else {
    const s = items.find((x) => x.id === b.id);
    if (!s) return Response.json({ error: "not found" }, { status: 404 });
    if (["analyzing", "done", "error", "pending"].includes(b.status)) s.status = b.status;
    if (b.status === "analyzing") s.started = new Date().toISOString();
    if (b.status === "done" || b.status === "error") s.finished = new Date().toISOString();
    if (b.lesson) s.lesson = String(b.lesson).slice(0, 40);
    s.error = b.status === "error" ? String(b.error || "分析失败").slice(0, 200) : undefined;
  }
  await saveSubs(user, items);
  const all = await allSubs(listUsers());
  if (!Object.values(all).some((l) => l.some((s) => s.status === "pending" || s.status === "analyzing"))) await clearFlag();
  return Response.json({ ok: true });
}
