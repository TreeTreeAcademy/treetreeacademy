// 口语助教 submission queue — tiny text records in KV (never audio):
//   yingyu:subs:<user>  JSON array of Sub (newest first, max 30)
//   yingyu:flag         "1" while something is waiting for the box worker (the worker polls only this key)
import { kvDel, kvGet, kvMGet, kvSet } from "@/lib/reader/store";

export type SubStatus = "pending" | "analyzing" | "done" | "error";
export type Sub = {
  id: string; at: string; script: string; url: string; mime: string; size: number; dur?: number;
  status: SubStatus; lesson?: string; error?: string; source?: "blob" | "box"; started?: string; finished?: string;
};
export const subsKey = (u: string) => `yingyu:subs:${u}`;
export const FLAG = "yingyu:flag";

export async function listSubs(user: string): Promise<Sub[]> {
  try { return JSON.parse((await kvGet(subsKey(user))) || "[]"); } catch { return []; }
}
export async function saveSubs(user: string, items: Sub[]) {
  await kvSet(subsKey(user), JSON.stringify(items.slice(0, 30)));
}
export async function allSubs(users: string[]): Promise<Record<string, Sub[]>> {
  if (!users.length) return {};
  const vals = await kvMGet(users.map(subsKey));
  const out: Record<string, Sub[]> = {};
  users.forEach((u, i) => { try { out[u] = JSON.parse(vals[i] || "[]"); } catch { out[u] = []; } });
  return out;
}
export const raiseFlag = () => kvSet(FLAG, "1");
export const readFlag = () => kvGet(FLAG);
export const clearFlag = () => kvDel(FLAG);
