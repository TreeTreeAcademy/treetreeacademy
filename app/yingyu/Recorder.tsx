"use client";
import { useEffect, useRef, useState } from "react";

// New practice: paste a script, then record in the page (MediaRecorder) or pick an audio file.
// With Vercel Blob connected the audio goes to a PRIVATE blob + a small text record (/api/yingyu/submit).
// Without it, the recording stays on this device (IndexedDB) — honest "待分析" state, nothing is lost.
type Local = { id: string; at: string; script: string; mime: string; size: number; dur?: number; audio?: Blob };
type Server = { id: string; at: string; script: string; size: number; status: string; lesson?: string; error?: string; started?: string };

const DB = "tt-yingyu", STORE = "subs";
function db(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "id" });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const d = await db();
  return new Promise((res, rej) => { const q = fn(d.transaction(STORE, mode).objectStore(STORE)); q.onsuccess = () => res(q.result as T); q.onerror = () => rej(q.error); });
}
const fmt = (iso: string) => new Date(iso).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

export default function Recorder({ blob }: { blob: boolean }) {
  const [script, setScript] = useState("");
  const [rec, setRec] = useState<MediaRecorder | null>(null);
  const [secs, setSecs] = useState(0);
  const [audio, setAudio] = useState<Blob | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [local, setLocal] = useState<Local[]>([]);
  const [server, setServer] = useState<Server[]>([]);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef<number | null>(null);
  const started = useRef(0);

  const refresh = async () => {
    try { setLocal(((await idb<Local[]>("readonly", (s) => s.getAll())) || []).sort((x, y) => y.at.localeCompare(x.at))); } catch { /* private mode */ }
    try { const r = await fetch("/api/yingyu/submit"); if (r.ok) setServer((await r.json()).items || []); } catch { /* offline */ }
  };
  useEffect(() => { refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // while something is waiting or being analyzed, re-check every 30 s (one tiny KV read per check)
  const busyServer = server.some((x) => x.status === "pending" || x.status === "analyzing");
  useEffect(() => {
    if (!busyServer) return;
    const t = window.setInterval(refresh, 30000);
    return () => clearInterval(t);
  }, [busyServer]); // eslint-disable-line react-hooks/exhaustive-deps

  const take = (b: Blob) => { setAudio(b); if (audioUrl) URL.revokeObjectURL(audioUrl); setAudioUrl(URL.createObjectURL(b)); };

  const start = async () => {
    setMsg("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true } });
      const mime = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"].find((m) => MediaRecorder.isTypeSupported?.(m)) || "";
      const r = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 64000 } : undefined);
      chunks.current = [];
      r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        take(new Blob(chunks.current, { type: r.mimeType || "audio/webm" }));
        if (timer.current) clearInterval(timer.current);
        setRec(null);
      };
      r.start(1000); setRec(r); started.current = Date.now(); setSecs(0);
      timer.current = window.setInterval(() => setSecs(Math.round((Date.now() - started.current) / 1000)), 500);
    } catch {
      setMsg("无法使用麦克风：请在浏览器地址栏左侧允许麦克风权限，或改用“选择音频文件”。");
    }
  };

  const submit = async () => {
    if (!audio) return;
    if (!script.trim()) { setMsg("请先粘贴脚本（分析需要对照脚本）。"); return; }
    setBusy(true); setMsg("");
    const meta = { script: script.trim(), mime: audio.type, size: audio.size, dur: secs || undefined };
    try {
      if (blob) {
        const me = await (await fetch("/api/reader/me")).json();
        const user = String(me.user || "user").toLowerCase().replace(/[^a-z0-9_-]/g, "_");
        const { upload } = await import("@vercel/blob/client");
        const ext = audio.type.includes("mp4") ? "m4a" : audio.type.includes("mpeg") ? "mp3" : audio.type.includes("wav") ? "wav" : "webm";
        const up = await upload(`reader-uploads/${user}/yingyu-${Date.now()}.${ext}`, audio, { access: "private", handleUploadUrl: "/api/reader/upload", contentType: audio.type || undefined } as never);
        const r = await fetch("/api/yingyu/submit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...meta, url: up.url }) });
        if (!r.ok) throw new Error("submit");
        setMsg("✓ 已提交到服务器私密存储。系统会自动分析（通常 10–20 分钟），全部示范音准备好后状态会变成“已完成”。");
      } else {
        await idb("readwrite", (s) => s.put({ id: Date.now().toString(36), at: new Date().toISOString(), ...meta, audio }));
        setMsg("✓ 已保存在这台设备上，待分析。（服务器音频存储还没开通，录音不会离开你的手机。）");
      }
      setAudio(null); setAudioUrl(null); setScript("");
      refresh();
    } catch {
      setMsg("提交没有成功，录音还在，请再试一次。");
    } finally { setBusy(false); }
  };

  const download = (x: Local) => {
    if (!x.audio) return;
    const u = URL.createObjectURL(x.audio); const el = document.createElement("a");
    el.href = u; el.download = `口语助教-${x.at.slice(0, 10)}.${x.mime.includes("mp4") ? "m4a" : "webm"}`; el.click();
    setTimeout(() => URL.revokeObjectURL(u), 5000);
  };
  const remove = async (x: Local) => { await idb("readwrite", (s) => s.delete(x.id)); refresh(); };

  return (
    <section className="card yy-rec">
      <h2 className="yy-h2">新练习：脚本 + 录音</h2>
      <p className="yy-legend-mini">粘贴脚本，直接在页面里录，或选择已经录好的音频文件。</p>
      <textarea className="yy-ta" rows={5} placeholder="在这里粘贴英文脚本（中文引语可以保留）" value={script} onChange={(e) => setScript(e.target.value)} />
      <div className="yy-row">
        {!rec ? <button type="button" className="btn btn--primary" onClick={start}>● 开始录音</button>
          : <button type="button" className="btn yy-stop" onClick={() => rec.stop()}>■ 停止（{secs} 秒）</button>}
        <label className="btn yy-file">选择音频文件<input type="file" accept="audio/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) take(f); e.target.value = ""; }} /></label>
      </div>
      {audioUrl && (
        <div className="yy-preview">
          <audio controls src={audioUrl} />
          <button type="button" className="btn btn--primary" disabled={busy} onClick={submit}>{busy ? "提交中…" : "提交分析"}</button>
        </div>
      )}
      {msg && <p className="yy-msg">{msg}</p>}
      {!blob && <p className="yy-legend-mini">现在的状态：服务器音频存储（Vercel Blob）还没开通，录音先保存在这台设备上，显示“待分析”。开通后，提交会自动上传并全自动分析。</p>}
      {(server.length > 0 || local.length > 0) && <p className="yy-sheet__h">我的提交</p>}
      {server.map((x) => (
        <div key={x.id} className="yy-sub">
          <span>{fmt(x.at)}</span><span className="yy-sub__s">{x.script.slice(0, 40)}…</span>
          {x.status === "done" && x.lesson ? <a className="yy-badge yy-badge--ok" href={`/yingyu/${x.lesson}`}>已完成 · 打开 →</a>
            : x.status === "analyzing" ? <span className="yy-badge yy-badge--pause">分析中…（通常 10–20 分钟）</span>
            : x.status === "error" ? <span className="yy-badge yy-badge--pron">分析失败：{x.error || "请重新提交"}</span>
            : <span className="yy-badge yy-badge--diff">已提交，排队等待分析</span>}
        </div>
      ))}
      {local.map((x) => (
        <div key={x.id} className="yy-sub">
          <span>{fmt(x.at)}</span><span className="yy-sub__s">{x.script.slice(0, 40)}…</span>
          <span className="yy-badge yy-badge--weak">本机保存 · 待分析</span>
          <button type="button" className="yy-link" onClick={() => download(x)}>下载</button>
          <button type="button" className="yy-link" onClick={() => remove(x)}>删除</button>
        </div>
      ))}
    </section>
  );
}
