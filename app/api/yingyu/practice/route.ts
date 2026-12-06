// 口语助教 instant practice feedback. The browser posts one short attempt (and the learner's original clip, cut on the
// device) for one word or sentence; Gemini compares it with the target and the original issue note and answers in
// Chinese. Nothing is stored: no Blob, no KV — the audio lives only in this request.
import { requireUser, unauthorized } from "@/lib/reader/session";
import { canAccessLesson, readAnalysis } from "@/lib/yingyu/crypto";
import { isAdmin } from "@/lib/reader/users";
import { aiConfigured, aiErrorResponse, generateJSON, type Part } from "@/lib/reader/ai";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const MAX = 1_500_000;
const hits = new Map<string, number[]>(); // best-effort per-instance throttle: 6 attempts / minute / user
const noStore = { "Cache-Control": "no-store" };
const err = (status: number, error: string, detail: string) => Response.json({ error, detail }, { status, headers: noStore });

const SCHEMA = {
  type: "object",
  properties: {
    verdict: { type: "string", enum: ["已改进", "有进步", "仍需练习"] },
    score: { type: "integer", description: "0-100 rough intelligibility/accuracy score of the NEW attempt" },
    heard: { type: "string", description: "what the new attempt sounds like, in English letters" },
    still_off: { type: "string", description: "Chinese: what is still off (1-2 sentences); empty if nothing" },
    tip: { type: "string", description: "Chinese: one concrete, physical tip (mouth/tongue/stress/pause)" },
    praise: { type: "string", description: "Chinese: one short sentence on what got better; empty if nothing" },
  },
  required: ["verdict", "score", "still_off", "tip"],
};

async function b64(f: File | null) {
  if (!f || !f.size) return null;
  if (f.size > MAX) throw new Error("too_large");
  return Buffer.from(await f.arrayBuffer()).toString("base64");
}
const mimeOf = (f: File) => (f.type || "audio/webm").split(";")[0];

export async function POST(req: Request) {
  const user = await requireUser(req);
  if (!user) return unauthorized();
  if (!aiConfigured()) return err(501, "ai_not_configured", "即时跟读反馈还没有开通：服务器上没有配置 GEMINI_API_KEY。");
  const now = Date.now();
  const h = (hits.get(user) || []).filter((t) => now - t < 60_000);
  if (h.length >= 6) return err(429, "busy", "练得太快啦：每分钟最多 6 次 AI 反馈（免费额度限速），歇一口气再试。");
  hits.set(user, [...h, now]);

  let form: FormData;
  try { form = await req.formData(); } catch { return err(400, "bad_form", "上传的数据不对，请重录一次。"); }
  const lesson = String(form.get("lesson") || "");
  const sid = String(form.get("sid") || "");
  const kind = form.get("kind") === "word" ? "word" : "sent";
  const ti = Number(form.get("ti"));
  const attempt = form.get("audio") as File | null;
  const orig = form.get("orig") as File | null;
  const a = lesson && (await canAccessLesson(user, lesson, isAdmin(user))) ? await readAnalysis(lesson) : null;
  const s = a?.sentences[sid];
  if (!a || !s || s.lang !== "en") return err(404, "not_found", "找不到这一句。");
  const tok = kind === "word" ? s.tokens[ti] : null;
  if (kind === "word" && !tok?.w) return err(404, "not_found", "找不到这个词。");
  const target = kind === "word" ? tok!.t : s.text.replace(/[“”]/g, "");
  const issues = a.issues.filter((x) => x.sid === sid && (kind === "sent" || (tok!.iss || []).includes(x.id)));
  const model = s.model ? s.model.chunks.map((c) => c.map((t) => (t.st ? `${t.pre || ""}ˈ${t.t.slice((t.pre || "").length)}` : t.t)).join(" ")).join(" / ") : "";

  let att: string | null, org: string | null;
  try { att = await b64(attempt); org = await b64(orig); } catch { return err(413, "too_large", "录音太长了：单词请控制在 5 秒内，整句 20 秒内。"); }
  if (!att) return err(400, "no_audio", "没有收到录音，请再录一次。");

  const notes = issues.length
    ? issues.map((x) => `- [${x.type}] ${x.title}｜${x.note}${x.ipa ? `｜IPA ${x.ipa}` : ""}`).join("\n")
    : "- (no issue was marked here; judge general pronunciation/stress/pausing)";
  const prompt = `You are an expert American-English pronunciation coach for a native Mandarin speaker (adult learner).
Target ${kind === "word" ? "WORD" : "SENTENCE"}: "${target}"
${kind === "sent" && model ? `Model stress (ˈ) and pauses (/): ${model}\n` : ""}Issues found in his ORIGINAL reading:
${notes}

Audio 1 = his NEW attempt.${org ? " Audio 2 = his ORIGINAL attempt (for comparison)." : ""}
Judge only what you can actually hear. Focus on the issues above (e.g. final dark L, final consonants, th, vowel length, word stress, pauses inside thought groups).
verdict: "已改进" if the marked problem is clearly fixed; "有进步" if better but not fully; "仍需练习" if not better or worse.
Write still_off, tip and praise in Simplified Chinese (English words and IPA may appear inside). Keep each to 1-2 short sentences. score = 0-100 for the new attempt.`;
  const parts: Part[] = [{ text: prompt }, { inline_data: { mime_type: mimeOf(attempt!), data: att } }];
  if (org) parts.push({ inline_data: { mime_type: mimeOf(orig!), data: org } });
  try {
    const r = await generateJSON<any>(parts, SCHEMA, { temperature: 0.2, maxOutputTokens: 600, timeoutMs: 25000 });
    const d = r.data || {};
    return Response.json({
      verdict: ["已改进", "有进步", "仍需练习"].includes(d.verdict) ? d.verdict : "仍需练习",
      score: Math.max(0, Math.min(100, Number(d.score) || 0)),
      heard: String(d.heard || "").slice(0, 200), still_off: String(d.still_off || "").slice(0, 400),
      tip: String(d.tip || "").slice(0, 400), praise: String(d.praise || "").slice(0, 300), ms: r.ms, model: r.model,
    }, { headers: noStore });
  } catch (e) {
    return aiErrorResponse(e);
  }
}

// Deploy check (Bearer READER_IMPORT_TOKEN): can THIS route's bundle read/decrypt the lesson files? Counts only.
export async function GET(req: Request) {
  const { importAuthorized, importDenied } = await import("@/lib/reader/importauth");
  if (!importAuthorized(req)) return importDenied();
  const { readAnalysis, readManifest } = await import("@/lib/yingyu/crypto");
  const man = await readManifest();
  const a = man[0] ? await readAnalysis(man[0].id) : null;
  return Response.json({ lessons: man.length, sentences: a ? Object.keys(a.sentences).length : 0, issues: a?.issues.length ?? 0 }, { headers: { "Cache-Control": "no-store" } });
}
