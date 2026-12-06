"use client";
import { useCallback, useEffect, useRef, useState } from "react";

// 🎙 跟读录音: record one attempt, get instant Gemini feedback, keep the last 5 attempts per item on this device.
type Att = { id: string; item: string; at: string; verdict: string; score: number; still_off: string; tip: string; praise?: string; audio?: Blob };
type Props = { lesson: string; sid: string; kind: "word" | "sent"; ti?: number; seg?: [number, number]; recUrl?: string; label: string; onModel: () => void };

const DB = "tt-yingyu-practice", STORE = "att", KEEP = 5;
function db(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "id" });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function allFor(item: string): Promise<Att[]> {
  const d = await db();
  return new Promise((res) => {
    const q = d.transaction(STORE).objectStore(STORE).getAll();
    q.onsuccess = () => res(((q.result || []) as Att[]).filter((x) => x.item === item).sort((a, b) => b.at.localeCompare(a.at)));
    q.onerror = () => res([]);
  });
}
async function save(a: Att) {
  const d = await db();
  const old = await allFor(a.item);
  const tx = d.transaction(STORE, "readwrite"); const st = tx.objectStore(STORE);
  st.put(a);
  for (const x of old.slice(KEEP - 1)) st.delete(x.id);
  await new Promise((r) => { tx.oncomplete = r; tx.onerror = r; });
}

let decoded: { url: string; buf: AudioBuffer } | null = null;
async function cutWav(url: string, s: number, e: number): Promise<Blob | null> {
  try {
    if (!decoded || decoded.url !== url) {
      const ab = await (await fetch(url)).arrayBuffer();
      const ctx = new AudioContext();
      decoded = { url, buf: await ctx.decodeAudioData(ab) }; ctx.close();
    }
    const src = decoded.buf, rate = 16000;
    const s0 = Math.max(0, s), e0 = Math.min(src.duration, e);
    const len = Math.max(1, Math.round((e0 - s0) * rate));
    const off = new OfflineAudioContext(1, len, rate);
    const node = off.createBufferSource(); node.buffer = src; node.connect(off.destination); node.start(0, s0, e0 - s0);
    const pcm = (await off.startRendering()).getChannelData(0);
    const out = new DataView(new ArrayBuffer(44 + pcm.length * 2));
    const w = (o: number, t: string) => { for (let i = 0; i < t.length; i++) out.setUint8(o + i, t.charCodeAt(i)); };
    w(0, "RIFF"); out.setUint32(4, 36 + pcm.length * 2, true); w(8, "WAVE"); w(12, "fmt "); out.setUint32(16, 16, true);
    out.setUint16(20, 1, true); out.setUint16(22, 1, true); out.setUint32(24, rate, true); out.setUint32(28, rate * 2, true);
    out.setUint16(32, 2, true); out.setUint16(34, 16, true); w(36, "data"); out.setUint32(40, pcm.length * 2, true);
    for (let i = 0; i < pcm.length; i++) out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 0x7fff, true);
    return new Blob([out], { type: "audio/wav" });
  } catch { return null; }
}

const VCLS: Record<string, string> = { 已改进: "ok", 有进步: "mid", 仍需练习: "bad" };

export default function Practice({ lesson, sid, kind, ti, seg, recUrl, label, onModel }: Props) {
  const item = `${lesson}:${sid}:${kind}:${ti ?? ""}`;
  const [state, setState] = useState<"idle" | "rec" | "wait">("idle");
  const [secs, setSecs] = useState(0);
  const [msg, setMsg] = useState("");
  const [hist, setHist] = useState<Att[]>([]);
  const rec = useRef<MediaRecorder | null>(null);
  const player = useRef<HTMLAudioElement | null>(null);
  const urls = useRef<string[]>([]);

  const refresh = useCallback(async () => { try { setHist(await allFor(item)); } catch { /* private mode */ } }, [item]);
  useEffect(() => { refresh(); return () => { urls.current.forEach((u) => URL.revokeObjectURL(u)); rec.current?.state === "recording" && rec.current.stop(); }; }, [refresh]);

  const send = async (blob: Blob) => {
    setState("wait"); setMsg("");
    try {
      const f = new FormData();
      f.append("lesson", lesson); f.append("sid", sid); f.append("kind", kind); if (ti != null) f.append("ti", String(ti));
      f.append("audio", blob, "attempt." + (blob.type.includes("mp4") ? "m4a" : "webm"));
      if (seg && recUrl) { const o = await cutWav(recUrl, seg[0], seg[1]); if (o) f.append("orig", o, "orig.wav"); }
      const r = await fetch("/api/yingyu/practice", { method: "POST", body: f });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setMsg(j.detail || "AI 反馈暂时不可用，请稍后再试。"); return; }
      await save({ id: Date.now().toString(36), item, at: new Date().toISOString(), verdict: j.verdict, score: j.score, still_off: j.still_off, tip: j.tip, praise: j.praise, audio: blob });
      refresh();
    } catch { setMsg("网络不稳定，没有拿到反馈，请再试一次。"); }
    finally { setState("idle"); }
  };

  const start = async () => {
    setMsg("");
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch { setMsg("无法使用麦克风：请在浏览器里允许麦克风权限。"); return; }
    const mime = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"].find((m) => MediaRecorder.isTypeSupported?.(m)) || "";
    const r = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const chunks: Blob[] = [];
    const ctx = new AudioContext(); const an = ctx.createAnalyser(); an.fftSize = 1024; ctx.createMediaStreamSource(stream).connect(an);
    const buf = new Float32Array(an.fftSize);
    const t0 = Date.now(); let heard = false, quietSince = 0;
    const maxMs = kind === "word" ? 5000 : 20000;
    const iv = window.setInterval(() => {
      an.getFloatTimeDomainData(buf);
      let sum = 0; for (const v of buf) sum += v * v;
      const rms = Math.sqrt(sum / buf.length), t = Date.now();
      setSecs(Math.round((t - t0) / 100) / 10);
      if (rms > 0.03) { heard = true; quietSince = 0; } else if (heard && !quietSince) quietSince = t;
      if ((heard && quietSince && t - quietSince > 1300) || t - t0 > maxMs) r.state === "recording" && r.stop();
    }, 100);
    r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    r.onstop = () => {
      clearInterval(iv); ctx.close(); stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(chunks, { type: r.mimeType || "audio/webm" });
      if (!heard || blob.size < 1500) { setState("idle"); setMsg("没有听到声音，再试一次（离手机近一点）。"); return; }
      send(blob);
    };
    rec.current = r; r.start(); setState("rec"); setSecs(0);
  };

  const play = (a: Att) => {
    if (!a.audio) return;
    const u = URL.createObjectURL(a.audio); urls.current.push(u);
    player.current?.pause(); player.current = new Audio(u); player.current.play().catch(() => {});
  };

  const last = hist[0];
  return (
    <div className="yy-prac">
      <p className="yy-sheet__h">跟读练习 · {label}</p>
      <div className="yy-row">
        {state === "rec"
          ? <button type="button" className="yy-play yy-play--rec is-on" onClick={() => rec.current?.stop()}>■ 停止（{secs.toFixed(1)}s，停顿会自动结束）</button>
          : <button type="button" className="yy-play yy-play--rec" disabled={state === "wait"} onClick={start}>🎙 {state === "wait" ? "AI 正在听…" : "跟读录音"}</button>}
        <button type="button" className="yy-play yy-play--model" onClick={onModel}>🔊 先听标准</button>
      </div>
      {msg && <p className="yy-msg">{msg}</p>}
      {last && (
        <div className={`yy-fb yy-fb--${VCLS[last.verdict] || "bad"}`}>
          <p className="yy-fb__v">{last.verdict} <span className="yy-conf">约 {last.score} 分</span></p>
          {last.praise && <p>👍 {last.praise}</p>}
          {last.still_off && <p>还差一点：{last.still_off}</p>}
          {last.tip && <p className="yy-tip">试试：{last.tip}</p>}
          <div className="yy-row">
            <button type="button" className="yy-play yy-play--mine" onClick={() => play(last)}>▶ 我刚才的跟读</button>
            <button type="button" className="yy-play yy-play--model" onClick={onModel}>🔊 标准</button>
          </div>
        </div>
      )}
      {hist.length > 1 && (
        <div className="yy-hist">
          <p className="yy-legend-mini">最近 {hist.length} 次（保存在本机）：</p>
          {hist.map((a) => (
            <button key={a.id} type="button" className={`yy-hist__i yy-fb--${VCLS[a.verdict] || "bad"}`} onClick={() => play(a)}>
              {new Date(a.at).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })} · {a.verdict} · {a.score}分 ▶
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
