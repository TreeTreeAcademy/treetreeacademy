#!/usr/bin/env python3
"""口语助教: assemble one analyzed lesson and write it ENCRYPTED into private/yingyu/<lesson>/.

The repo is public, so the learner's recording, the script, the analysis and even the model clips (they speak
the script) are stored only as AES-256-GCM ciphertext. Key = HKDF-SHA256(YINGYU_SECRET or READER_SESSION_SECRET,
salt "tta-yingyu-v1", info "content") — the same derivation as lib/yingyu/crypto.ts, so only the server (which has
the env secret) can read them, and only behind the login check. File names are HMAC tokens (no words leak).

Usage (box):
  SECRET_FILE=/workspace/.secrets/READER_SESSION_SECRET venv/bin/python scripts/yingyu/build_private.py \
      --work /workspace/english-coach --lesson rec1
Expects in --work: stage2.json (script tokens + aligned times), stage1.json diffs, fa.json, curated.py
(MODEL / ISSUES / SUMMARY), clips/*.mp3 (gen_model_audio.py), rec1.m4a (learner audio).
Never prints the secret.
"""
import argparse, hashlib, hmac, importlib.util, json, os, re, shutil, subprocess, sys
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives import hashes

def key_from_env():
    s = os.environ.get("YINGYU_SECRET")
    if not s and os.environ.get("SECRET_FILE"):
        s = open(os.environ["SECRET_FILE"]).read().strip()
    if not s or len(s) < 16: sys.exit("need YINGYU_SECRET or SECRET_FILE")
    return HKDF(algorithm=hashes.SHA256(), length=32, salt=b"tta-yingyu-v1", info=b"content").derive(s.encode())

def enc(key, data: bytes) -> bytes:
    iv = os.urandom(12)
    return iv + AESGCM(key).encrypt(iv, data, None)

def token(key, lesson, cid):
    return hmac.new(key, f"{lesson}/{cid}".encode(), hashlib.sha256).hexdigest()[:24]

def marked(model):
    # "*word" -> stressed; "/" -> pause.  Output list of chunks, each a list of {t, st}
    out = []
    for ch in model.split("/"):
        toks = []
        for m in re.finditer(r"(\S+)", ch.strip()):
            w = m.group(1)
            if "*" in w:
                toks.append({"t": w.replace("*", ""), "st": 1, "pre": w.split("*")[0]})
            else:
                toks.append({"t": w})
        out.append(toks)
    return out

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--work", required=True); ap.add_argument("--lesson", required=True)
    ap.add_argument("--repo", default=os.path.join(os.path.dirname(__file__), "..", ".."))
    ap.add_argument("--title", default="口语助教 · 第 1 篇"); ap.add_argument("--audio", default="rec1.m4a")
    ap.add_argument("--owner", default="sasha"); ap.add_argument("--date", default=""); ap.add_argument("--script-label", default="Sasha 提供的脚本（2026-12-06）")
    a = ap.parse_args(); W = a.work; key = key_from_env()
    if os.path.exists(os.path.join(W, "curated.json")):
        import types
        cur = types.SimpleNamespace(**json.load(open(os.path.join(W, "curated.json"))))
    else:
        spec = importlib.util.spec_from_file_location("curated", os.path.join(W, "curated.py")); cur = importlib.util.module_from_spec(spec); spec.loader.exec_module(cur)
    st = json.load(open(os.path.join(W, "stage2.json"))); S = st["S"]
    fa = {int(k): v for k, v in json.load(open(os.path.join(W, "fa.json"))).items()}
    extra = json.load(open(os.path.join(W, "extra.json"))) if os.path.exists(os.path.join(W, "extra.json")) else {}
    outdir = os.path.join(a.repo, "private", "yingyu", a.lesson)
    if os.path.isdir(outdir): shutil.rmtree(outdir)
    os.makedirs(outdir)
    clips = {}
    def put_clip(cid, path):
        t = token(key, a.lesson, cid)
        open(os.path.join(outdir, t + ".bin"), "wb").write(enc(key, open(path, "rb").read()))
        clips[cid] = t; return t
    # learner audio -> AAC mono 64k, faststart (precise seeking in the browser)
    rec = os.path.join(W, "_rec_web.m4a")
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", os.path.join(W, a.audio), "-ac", "1", "-c:a", "aac", "-b:a", "64k", "-movflags", "+faststart", "-map_metadata", "-1", rec], check=True)
    put_clip("rec", rec)
    diffs = st.get("diffs") or json.load(open(os.path.join(W, "stage1.json")))["diffs"]
    wi_span = {}
    for d in diffs:
        if d["wi"] and d["hi"]:
            sp = (fa[d["hi"][0]]["s"], fa[d["hi"][-1]]["e"])
            for w in d["wi"]: wi_span[w] = sp
    sentences, paragraphs = {}, []
    for s in S:
        while len(paragraphs) <= s["p"]: paragraphs.append([])
        paragraphs[s["p"]].append(s["id"])
        toks = []
        for t in s["tokens"]:
            o = {"t": t["t"]}
            if "n" in t:
                o["w"] = "w-" + t["n"].replace("'", "_"); o["wi"] = t["wi"]
                o["s"], o["e"] = round(t["s"], 2), round(t["e"], 2)
            toks.append(o)
        ent = {"id": s["id"], "lang": s["lang"], "text": s["text"], "tokens": toks}
        if s["lang"] == "en":
            ws = [t for t in s["tokens"] if "n" in t]
            seg = [max(0, ws[0]["s"] - 0.15), ws[-1]["e"] + 0.2]
            if s["id"] in extra.get("segStart", {}): seg[0] = extra["segStart"][s["id"]]
            ent["seg"] = [round(seg[0], 2), round(seg[1], 2)]
            ent["model"] = {"chunks": marked(cur.MODEL[s["id"]]), "m": "m-" + s["id"], "c": "c-" + s["id"]}
        elif s["id"] in extra.get("zhSeg", {}):
            ent["seg"] = extra["zhSeg"][s["id"]]
        sentences[s["id"]] = ent
    issues = []
    for i, x in enumerate(cur.ISSUES):
        sent = sentences[x["sid"]]
        occ = x.get("occ", 1); hit = None; n = 0
        for k, t in enumerate(sent["tokens"]):
            if "w" in t and t["t"].lower() == x["word"].lower():
                n += 1
                if n == occ: hit = k; break
        if hit is None: sys.exit(f"issue word not found: {x}")
        t = sent["tokens"][hit]; iid = f"i{i+1}"
        t.setdefault("iss", []).append(iid)
        prev = next((sent["tokens"][j] for j in range(hit - 1, -1, -1) if "w" in sent["tokens"][j]), None)
        if x["type"] == "pause" and prev:
            seg = [prev["s"] - 0.25, t["e"] + 0.25]; gap = round(t["s"] - prev["e"], 2)
        elif x["type"] == "diff":
            seg = list(sent["seg"]); gap = None
        else:
            s0, e0 = wi_span.get(t["wi"], (t["s"], t["e"]))
            seg = [s0 - 0.12, e0 + 0.15]; gap = None
        issues.append({"id": iid, "sid": x["sid"], "word": t["t"], "type": x["type"], "conf": x["conf"], "title": x["title"],
                       "note": x["note"], "tip": x.get("tip", ""), "ipa": x.get("ipa", ""), "heard": x.get("heard"),
                       "seg": [round(max(0, seg[0]), 2), round(seg[1], 2)], "w": t["w"], "gap": gap})
    # model clips
    cdir = os.path.join(W, "clips")
    for f in sorted(os.listdir(cdir)):
        if f.endswith(".mp3"): put_clip(f[:-4], os.path.join(cdir, f))
    need = set()
    for s in sentences.values():
        if s["lang"] == "en":
            need |= {s["model"]["m"], s["model"]["c"]} | {t["w"] for t in s["tokens"] if "w" in t}
    missing = sorted(c for c in need if c not in clips)
    if missing: sys.exit(f"missing clips: {missing[:10]}")
    analysis = {"lesson": a.lesson, "title": a.title, "voice": "Kokoro af_heart（美式英语女声）",
                "script": a.script_label, "owner": a.owner, "paragraphs": paragraphs, "sentences": sentences,
                "issues": issues, "summary": cur.SUMMARY, "method": getattr(cur, "METHOD", {}), "clips": clips,
                "duration": extra.get("duration")}
    open(os.path.join(outdir, "analysis.bin"), "wb").write(enc(key, json.dumps(analysis, ensure_ascii=False).encode()))
    open(os.path.join(outdir, "canary.bin"), "wb").write(enc(key, b"tta-yingyu-ok"))
    # encrypted manifest of all lessons (id, title, date, owner) — the page lists lessons from it, not from KV
    mpath = os.path.join(a.repo, "private", "yingyu", "manifest.bin")
    man = []
    if os.path.exists(mpath):
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM as _A
        raw = open(mpath, "rb").read(); man = json.loads(_A(key).decrypt(raw[:12], raw[12:], None))
    man = [m for m in man if m["id"] != a.lesson] + [{"id": a.lesson, "title": a.title, "date": a.date, "owner": a.owner}]
    open(mpath, "wb").write(enc(key, json.dumps(man, ensure_ascii=False).encode()))
    print(f"{len(sentences)} sentences, {len(issues)} issues, {len(clips)} encrypted files -> {outdir}")

if __name__ == "__main__":
    main()
