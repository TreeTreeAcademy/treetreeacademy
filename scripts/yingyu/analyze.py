#!/usr/bin/env python3
"""口语助教: analyze one recording against its script (box side).

  analyze.py --audio rec.webm --script script.txt --work <dir> [--gemini-model gemini-3.5-flash]

Steps: ffmpeg -> 16 kHz wav; faster-whisper large-v3 + small (word timestamps, no script prompt: we want what a
listener hears); MMS forced alignment for word times; script<->heard diff; gaps / energy evidence; Gemini (audio +
script + all evidence) writes the coaching (issues, IPA, Chinese notes, model stress/pause marks, top-3 summary);
results are validated against the evidence. Output in <work>: stage1.json, stage2.json, fa.json, extra.json,
curated.json — the inputs of gen_model_audio.py / build_private.py.
GEMINI key: env GEMINI_API_KEY or /workspace/.secrets/GEMINI_API_KEY (never printed).
"""
import argparse, base64, difflib, json, os, re, subprocess, sys, time, urllib.request, urllib.error
import numpy as np

CJK = re.compile(r"[\u4e00-\u9fff]")
WRE = re.compile(r"[A-Za-z]+(?:[’'\-][A-Za-z]+)*")
def norm(w): return re.sub(r"[^a-z']", "", w.lower().replace("’", "'"))

def split_sentences(line):
    parts = re.split(r"(“[^”]*[\u4e00-\u9fff][^”]*”)", line); out = []
    for p in parts:
        p = p.strip()
        if not p: continue
        if CJK.search(p): out.append(("zh", p)); continue
        if re.search(r":\s+“", p):
            a1, a2 = re.split(r"(?<=:)\s+(?=“)", p, maxsplit=1)
            out.extend(split_sentences(a1)); out.extend(split_sentences(a2)); continue
        buf = ""; depth = 0
        for i, ch in enumerate(p):
            buf += ch
            if ch == "“": depth += 1
            if ch == "”": depth -= 1
            nxt = p[i + 1:i + 2]
            if depth == 0 and ch in ".?!" and (i + 1 == len(p) or nxt == " "): out.append(("en", buf.strip())); buf = ""
            elif depth == 0 and ch == "”" and buf.strip()[-2:-1] in ".?!" and (i + 1 == len(p) or nxt == " "): out.append(("en", buf.strip())); buf = ""
        if buf.strip(): out.append(("en", buf.strip()))
    return out

def tokenize(script):
    S = []; words = []
    paras = [p.strip() for p in re.split(r"\n\s*\n", script.strip()) if p.strip()]
    for pi, p in enumerate(paras):
        for line in p.split("\n"):
            for lang, t in split_sentences(line): S.append({"p": pi, "lang": lang, "text": t})
    for i, s in enumerate(S):
        s["id"] = f"s{i+1}"; s["tokens"] = []
        if s["lang"] == "zh": s["tokens"].append({"t": s["text"]}); continue
        pos = 0
        for m in WRE.finditer(s["text"]):
            if m.start() > pos: s["tokens"].append({"t": s["text"][pos:m.start()]})
            tk = {"t": m.group(), "n": norm(m.group()), "wi": len(words)}
            s["tokens"].append(tk); words.append(tk); pos = m.end()
        if pos < len(s["text"]): s["tokens"].append({"t": s["text"][pos:]})
    return S, words

def whisper(wav, model):
    from faster_whisper import WhisperModel
    import soundfile as sf
    m = WhisperModel(model, device="cpu", compute_type="int8")
    audio, _sr = sf.read(wav, dtype="float32")   # 16 kHz mono wav (avoid PyAV decoding)
    segs, _ = m.transcribe(audio, language="en", beam_size=5, word_timestamps=True, vad_filter=False, condition_on_previous_text=False)
    return [{"start": s.start, "end": s.end, "text": s.text, "words": [{"w": w.word, "s": w.start, "e": w.end, "p": w.probability} for w in s.words]} for s in segs]

def align(wav, segs):
    import torch, torchaudio, soundfile as sf
    y, sr = sf.read(wav, dtype="float32"); wavt = torch.tensor(y)[None]
    b = torchaudio.pipelines.MMS_FA; model = b.get_model(with_star=False); tok = b.get_tokenizer(); aligner = b.get_aligner()
    heard = [w for s in segs for w in s["words"]]; out = {}; i0 = 0
    for s in segs:
        idx = list(range(i0, i0 + len(s["words"]))); i0 += len(s["words"])
        keep = [(i, re.sub("[^a-z']", "", heard[i]["w"].lower())) for i in idx if re.search("[A-Za-z]", heard[i]["w"])]
        keep = [(i, t) for i, t in keep if t]
        if not keep: continue
        a = max(0.0, s["start"] - 0.25); bnd = min(len(y) / sr, s["end"] + 0.25)
        seg = wavt[:, int(a * sr):int(bnd * sr)]
        try:
            with torch.inference_mode():
                em, _ = model(seg); spans = aligner(em[0], tok([t for _, t in keep]))
        except Exception:
            for i, t in keep: out[i] = {"w": t, "s": heard[i]["s"], "e": heard[i]["e"], "score": 0.5}
            continue
        ratio = seg.shape[1] / em.shape[1] / sr
        for (i, t), sp in zip(keep, spans):
            out[i] = {"w": t, "s": round(a + sp[0].start * ratio, 3), "e": round(a + sp[-1].end * ratio, 3),
                      "score": round(float(sum(x.score * len(x) for x in sp) / sum(len(x) for x in sp)), 3)}
    return heard, out

def map_script(S, words, heard, fa):
    H = [(i, norm(heard[i]["w"])) for i in sorted(fa)]
    a = [t["n"] for t in words]; b = [n for _, n in H]
    diffs = []
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if tag == "equal":
            for k in range(i2 - i1):
                hi = H[j1 + k][0]; t = words[i1 + k]
                t["s"], t["e"], t["fa"], t["p"] = fa[hi]["s"], fa[hi]["e"], fa[hi]["score"], round(heard[hi]["p"], 2)
        else:
            hs = [H[j][0] for j in range(j1, j2)]
            diffs.append({"tag": tag, "script": " ".join(a[i1:i2]), "heard": " ".join(b[j1:j2]), "wi": list(range(i1, i2)), "hi": hs})
            if i2 > i1 and hs:
                s0, e0 = fa[hs[0]]["s"], fa[hs[-1]]["e"]; n = i2 - i1
                for k in range(n):
                    t = words[i1 + k]
                    t["s"] = round(s0 + (e0 - s0) * k / n, 3); t["e"] = round(s0 + (e0 - s0) * (k + 1) / n, 3)
                    t["heard"] = " ".join(b[j1:j2]); t["fa"] = min(fa[h]["score"] for h in hs); t["p"] = round(min(heard[h]["p"] for h in hs), 2)
    return diffs

def features(S, wav):
    import soundfile as sf
    y, sr = sf.read(wav, dtype="float32"); ev = {}
    for s in S:
        if s["lang"] != "en": continue
        ws = [t for t in s["tokens"] if "n" in t]
        for k, t in enumerate(ws):
            if "s" not in t:
                pe = next((ws[j]["e"] for j in range(k - 1, -1, -1) if "e" in ws[j]), None)
                if pe is None: pe = next((ws[j]["s"] for j in range(k + 1, len(ws)) if "s" in ws[j]), 0.0)
                t["s"] = t["e"] = pe; t["skipped"] = True; t["fa"] = 0; t["heard"] = "(skipped)"
        for t in ws:
            seg = y[int(t["s"] * sr):int(t["e"] * sr)]
            t["db"] = round(float(20 * np.log10(np.sqrt((seg ** 2).mean()) + 1e-9)), 1) if len(seg) else -99.0
        gaps = []
        for k in range(len(ws) - 1):
            g = round(ws[k + 1]["s"] - ws[k]["e"], 2)
            if g >= 0.35: gaps.append({"after": ws[k]["t"], "before": ws[k + 1]["t"], "sec": g})
        live = [t["db"] for t in ws if not t.get("skipped")]
        drop = round(float(np.median(live) - ws[-1]["db"]), 1) if live else 0
        ev[s["id"]] = {"gaps": gaps, "end_drop_db": drop}
    return ev

def heard_by(model_segs, s0, e0):
    return " ".join(w["w"].strip() for seg in model_segs for w in seg["words"] if w["e"] > s0 - 0.05 and w["s"] < e0 + 0.05).strip()

SCHEMA = {"type": "object", "properties": {
  "model": {"type": "array", "items": {"type": "object", "properties": {"sid": {"type": "string"}, "marked": {"type": "string"}}, "required": ["sid", "marked"]}},
  "issues": {"type": "array", "items": {"type": "object", "properties": {
     "sid": {"type": "string"}, "word": {"type": "string"}, "occ": {"type": "integer"},
     "type": {"type": "string", "enum": ["pron", "weak", "pause", "diff"]}, "conf": {"type": "string", "enum": ["高", "中", "低"]},
     "ipa": {"type": "string"}, "title": {"type": "string"}, "note": {"type": "string"}, "tip": {"type": "string"}},
     "required": ["sid", "word", "type", "conf", "title", "note", "tip"]}},
  "summary": {"type": "object", "properties": {"headline": {"type": "string"}, "also": {"type": "string"},
     "habits": {"type": "array", "items": {"type": "object", "properties": {"title": {"type": "string"}, "why": {"type": "string"},
        "examples": {"type": "array", "items": {"type": "string"}}, "practice": {"type": "string"}}, "required": ["title", "why", "examples", "practice"]}}},
     "required": ["headline", "habits", "also"]}},
  "required": ["model", "issues", "summary"]}

PROMPT = """You are an expert American-English pronunciation coach writing for an adult native Mandarin speaker.
Listen to the attached recording of him reading the script below. Chinese quotes inside the script are Mandarin: never score them.

For evidence you also get, per English sentence: the script words; what two independent speech recognizers (L = Whisper large-v3,
M = Whisper small, both WITHOUT the script) heard where they differ from the script; pauses >= 0.35 s between words; and how much
the volume drops on the last word. A word BOTH recognizers misheard is strong evidence that listeners would mishear it too.

Return JSON:
- model: for EVERY English sentence id, the sentence rewritten with '*' before each word that carries sentence stress (for a
  multi-syllable word put '*' before the stressed syllable, e.g. al*ready) and ' / ' at natural breath/pause points. Keep all words.
- issues: only problems you can hear AND/OR that the evidence supports. Types: pron (wrong vowel/consonant/stress), weak (swallowed /
  over-reduced, final consonant or -ed lost, sentence end fading), pause (pause inside a thought group, or a far too long pause),
  diff (skipped, added, misread words or restarts vs the script). word = the script word (exact spelling from that sentence) the mark
  attaches to; occ = which occurrence in that sentence (1 = first). conf: 高 only when both recognizers support it (or a clear skip),
  中 when one recognizer or the timing/volume data supports it, 低 when it is only your listening judgment. Include word stress and
  intonation problems you clearly hear (mark them pron, usually 中/低). Do not invent problems. Natural reductions of function words
  are NOT errors unless they change meaning (e.g. can vs can't).
  Address the learner directly as 你 (never 说话者/他). Mention 识别器 only as evidence, briefly.
  ipa = US IPA of the correct pronunciation (empty for pause/diff). title/note/tip in Simplified Chinese (English examples allowed):
  title = one line; note = what happened and why (Chinese speakers' typical cause: th, v/w, l/r, final dark L, final consonants,
  epenthesis, vowel length, stress, chunking); tip = one concrete physical practice step.
- summary: headline (one Chinese sentence overall), habits = exactly 3 top habits to fix (title like "① ...", why with examples,
  examples = up to 5 marked script words, practice = Chinese practice routine), also = other notes in one Chinese sentence.

SCRIPT SENTENCES AND EVIDENCE (JSON):
"""

def gemini(audio_path, mime, payload, model):
    key = os.environ.get("GEMINI_API_KEY") or open("/workspace/.secrets/GEMINI_API_KEY").read().strip()
    body = {"contents": [{"parts": [{"text": PROMPT + json.dumps(payload, ensure_ascii=False)},
                                    {"inline_data": {"mime_type": mime, "data": base64.b64encode(open(audio_path, "rb").read()).decode()}}]}],
            "generationConfig": {"temperature": 0.2, "responseMimeType": "application/json", "responseSchema": SCHEMA, "maxOutputTokens": 32000}}
    models = [model] + [m for m in ["gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-3.6-flash", "gemini-3.1-flash-lite"] if m != model]
    last = None
    for m in models:
        for attempt in range(4):
            req = urllib.request.Request(f"https://generativelanguage.googleapis.com/v1beta/models/{m}:generateContent",
                                         data=json.dumps(body).encode(), headers={"Content-Type": "application/json", "x-goog-api-key": key})
            try:
                with urllib.request.urlopen(req, timeout=int(os.environ.get("YINGYU_GEMINI_TIMEOUT", "180"))) as r: j = json.load(r)
                txt = "".join(p.get("text", "") for p in j["candidates"][0]["content"]["parts"] if not p.get("thought"))
                return json.loads(txt), m
            except urllib.error.HTTPError as e:
                msg = e.read().decode("utf8", "replace")[:300]; last = f"{m} HTTP {e.code}: {msg}"
                print(f"  gemini {m} attempt {attempt+1}: HTTP {e.code}", flush=True)
                if e.code == 429 and "PerDay" in msg: break           # daily quota: try next model
                if e.code in (429, 500, 502, 503, 504): time.sleep(min(60, 8 * 2 ** attempt)); continue
                break
            except Exception as e:
                last = f"{m} {type(e).__name__}: {e}"; print(f"  gemini {m} attempt {attempt+1}: {type(e).__name__}", flush=True)
                if isinstance(e, (TimeoutError, OSError)): break                 # model hanging/overloaded: next model
                time.sleep(5)
    raise RuntimeError("gemini failed: " + (last or "?"))

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--audio", required=True); ap.add_argument("--script", required=True)
    ap.add_argument("--work", required=True); ap.add_argument("--gemini-model", default=os.environ.get("YINGYU_GEMINI_MODEL", "gemini-3.5-flash-lite"))
    ap.add_argument("--whisper", default="large-v3"); ap.add_argument("--whisper2", default="small")
    a = ap.parse_args(); W = a.work; os.makedirs(W, exist_ok=True); t0 = time.time()
    wav = os.path.join(W, "rec.wav")
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", a.audio, "-ac", "1", "-ar", "16000", wav], check=True)
    dur = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", wav], capture_output=True, text=True).stdout.strip() or 0)
    gm = os.path.join(W, "rec.m4a")  # compact copy for Gemini
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", a.audio, "-ac", "1", "-c:a", "aac", "-b:a", "48k", gm], check=True)
    script = open(a.script, encoding="utf8").read()
    S, words = tokenize(script)
    L = whisper(wav, a.whisper); print(f"[{time.time()-t0:.0f}s] whisper {a.whisper}", flush=True)
    M = whisper(wav, a.whisper2); print(f"[{time.time()-t0:.0f}s] whisper {a.whisper2}", flush=True)
    heard, fa = align(wav, L); print(f"[{time.time()-t0:.0f}s] aligned {len(fa)} words", flush=True)
    diffs = map_script(S, words, heard, fa)
    ev = features(S, wav)
    # zh segments: whisper segments containing CJK, assigned in order
    zh_segs = [[round(s["start"], 2), round(s["end"], 2)] for s in L if CJK.search(s["text"])]
    zh_ids = [s["id"] for s in S if s["lang"] == "zh"]
    extra = {"duration": round(dur, 2), "zhSeg": {sid: zh_segs[i] for i, sid in enumerate(zh_ids) if i < len(zh_segs)}}
    payload = []
    wi2sid = {}
    for s in S:
        if s["lang"] != "en": continue
        ws = [t for t in s["tokens"] if "n" in t]
        for t in ws: wi2sid[t["wi"]] = s["id"]
        ent = {"sid": s["id"], "text": s["text"], "mismatches": [], **ev[s["id"]]}
        payload.append(ent)
    for d in diffs:
        if not d["wi"] and not d["hi"]: continue
        if d["hi"]: s0, e0 = fa[d["hi"][0]]["s"], fa[d["hi"][-1]]["e"]
        else:
            t = words[d["wi"][0]]; s0, e0 = t["s"], t["e"]
        sid = wi2sid.get(d["wi"][0]) if d["wi"] else None
        if sid is None:
            k = d["hi"][0]; near = min(words, key=lambda t: abs(t.get("s", 1e9) - fa[k]["s"]))
            sid = wi2sid.get(near["wi"])
        ent = next((p for p in payload if p["sid"] == sid), None)
        if ent is not None:
            ent["mismatches"].append({"script": d["script"] or "(nothing — extra words)", "L": d["heard"] or "(skipped)", "M": heard_by(M, s0, e0) or "(nothing)", "at": round(s0, 2)})
    json.dump({"S": S, "diffs": diffs}, open(os.path.join(W, "stage1.json"), "w"), ensure_ascii=False)
    json.dump({"S": S, "diffs": diffs}, open(os.path.join(W, "stage2.json"), "w"), ensure_ascii=False)
    json.dump({str(k): v for k, v in fa.items()}, open(os.path.join(W, "fa.json"), "w"))
    json.dump(extra, open(os.path.join(W, "extra.json"), "w"))
    json.dump({"L": L, "M": M, "payload": payload}, open(os.path.join(W, "evidence.json"), "w"), ensure_ascii=False)
    g, used = gemini(gm, "audio/mp4", payload, a.gemini_model); print(f"[{time.time()-t0:.0f}s] gemini {used}", flush=True)
    cur = validate(S, g, payload)
    cur["gemini_model"] = used
    json.dump(cur, open(os.path.join(W, "curated.json"), "w"), ensure_ascii=False, indent=0)
    print(f"[{time.time()-t0:.0f}s] done: {len(cur['ISSUES'])} issues", flush=True)

def validate(S, g, payload):
    sent = {s["id"]: s for s in S}; pmap = {p["sid"]: p for p in payload}
    model = {}
    for m in g.get("model", []):
        s = sent.get(m.get("sid"))
        if not s or s["lang"] != "en": continue
        plain = lambda x: [norm(w) for w in WRE.findall(x.replace("*", ""))]
        if plain(m["marked"]) == [t["n"] for t in s["tokens"] if "n" in t]: model[s["id"]] = m["marked"].strip()
    for s in S:
        if s["lang"] == "en" and s["id"] not in model: model[s["id"]] = s["text"]
    issues = []; seen = set()
    for x in g.get("issues", []):
        s = sent.get(x.get("sid"))
        if not s or s["lang"] != "en": continue
        occ = max(1, int(x.get("occ") or 1)); n = 0; tok = None
        for t in s["tokens"]:
            if "n" in t and t["t"].lower() == str(x.get("word", "")).lower():
                n += 1
                if n == occ: tok = t; break
        if tok is None: continue
        k = (s["id"], tok["wi"], x["type"])
        if k in seen: continue
        seen.add(k)
        mm = [m for m in pmap[s["id"]]["mismatches"] if tok["n"] in m["script"].split()]
        heard = {"L": mm[0]["L"], "M": mm[0]["M"]} if mm else None
        conf = x.get("conf", "低")
        if x["type"] in ("pron", "weak") and not mm and conf == "高": conf = "中"
        if x["type"] == "diff" and not mm and not tok.get("heard"): continue      # a script mismatch needs evidence
        if x["type"] == "pause":
            gaps = [gp for gp in pmap[s["id"]]["gaps"] if gp["before"].lower() == tok["t"].lower() or gp["after"].lower() == tok["t"].lower()]
            if not gaps: conf = "低"
        note = x.get("note", "")
        if conf == "低" and not mm: note = "（AI 听感判断，识别模型没有听错）" + note
        issues.append({"sid": s["id"], "word": tok["t"], "occ": occ, "type": x["type"], "conf": conf, "ipa": x.get("ipa", "") if x["type"] in ("pron", "weak") else "",
                       "heard": heard, "title": x.get("title", ""), "note": note, "tip": x.get("tip", "")})
    sm = g.get("summary") or {}
    habits = (sm.get("habits") or [])[:3]
    return {"MODEL": model, "ISSUES": issues, "SUMMARY": {"headline": sm.get("headline", ""), "habits": habits, "also": sm.get("also", "")},
            "METHOD": {"how": ["两个独立的语音识别模型（Whisper large-v3 和 small，不给脚本）各转写一遍；两个都听错同一个词 → 可信度“高”。",
                               "MMS 强制对齐得到每个词的时间，切出你的原声片段、量出停顿长度和句尾音量。",
                               "Gemini 同时听录音、看脚本和以上全部证据，写出发音判断、IPA、中文讲解、模型句子的重音与停顿；没有证据的判断标为“低”。"],
                       "limits": ["标“低”的只是 AI 听感判断，仅供参考。", "示范音是 Kokoro 合成的美式女声（af_heart），自然但不是真人老师。",
                                  "这是全自动分析，没有人工逐条复核。"]}}

if __name__ == "__main__":
    main()
