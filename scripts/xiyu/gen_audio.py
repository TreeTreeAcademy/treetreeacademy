#!/usr/bin/env python3
"""Pre-generate every word / line / vocab clip for a 西语实验 lesson as small static MP3s.

Usage (on the box):  /workspace/kokoro/v/bin/python scripts/xiyu/gen_audio.py content/xiyu/<slug>.json
Voice: Kokoro ef_dora (Spanish, female), lang "es". Writes public/xiyu/audio/<slug>/<id>.mp3 (40 kbps mono)
and skips clips that already exist (pass --force to redo). IDs must match lib/xiyu/ids.ts.
"""
import json, os, re, subprocess, sys, unicodedata
import numpy as np

KOKORO_DIR = os.environ.get("KOKORO_DIR", "/workspace/kokoro")
VOICE = os.environ.get("XIYU_VOICE", "ef_dora")

TILDE_PAIRS = {"qué", "tú"}  # would clash with que / tu once accents are stripped; keep in sync with lib/xiyu/lessons.ts

def slug(s):
    if s.lower() in TILDE_PAIRS:
        return slug(unicodedata.normalize("NFD", s)) + "-tilde"
    s = unicodedata.normalize("NFD", s.lower())
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")

WORD_RE = re.compile(r"[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+")

def clips(d):
    out = {}
    for i, l in enumerate(d["lines"]):
        out[f"l-{i+1}"] = (l["es"].rstrip(",;") + ("" if l["es"].rstrip().endswith(".") else "."), 0.88)
    for w in d["words"]:
        out[f"w-{slug(w)}"] = (w + ".", 0.82)
    for g in d["vocab"]:
        for it in g["items"]:
            k = it["es"].lower()
            if k in d["words"]:
                continue
            out[f"v-{slug(k)}"] = (it["es"] + ".", 0.85)
    for t in d.get("tips", []):
        for e in t.get("ex", []):
            assert e.lower() in d["words"] or f"v-{slug(e)}" in out, e
    return out

VOWEL_START = re.compile(r"^[¡¿\s]*h?[aeiouáéíóúy]", re.I)

def onset_fix(a, sr, text):
    """Kokoro's Spanish voices often emit a short hiss (sounds like an extra "s") or a detached blip right
    before the first sound. Drop (1) any short (<=80 ms) blob separated from the speech by >=70 ms of silence, and (2) for vowel-initial text, the noisy high-zero-crossing frames before the first voiced frame."""
    w = int(sr * 0.01); n = len(a) // w
    fr = a[: n * w].reshape(n, w)
    amp = np.abs(fr).max(1); zcr = (np.abs(np.diff(np.sign(fr), axis=1)) > 0).mean(1)
    peak = amp.max() or 1; loud = amp > 0.04 * peak
    first = int(np.argmax(loud)) if loud.any() else 0
    start = first
    i = first
    while i < n and loud[i]: i += 1          # end of the first blob
    j = i
    while j < n and not loud[j]: j += 1      # end of the gap after it
    if i - first <= 8 and j - i >= 7 and j < n and j < 45: start = j   # short detached blip -> drop it
    if VOWEL_START.match(text):
        k = start
        while k < min(n, start + 15) and not (zcr[k] < 0.2 and amp[k] > 0.12 * peak): k += 1
        if k < n and k - start <= 14: start = k
    a = a[max(0, start * w - int(sr * 0.008)):]
    # (3) trailing hiss after a word that does not end in a fricative (e.g. "duermen" -> "duermens")
    if not re.search(r"[szfjxc]h?[.!?,;\s]*$", text, re.I):
        n = len(a) // w; fr = a[: n * w].reshape(n, w)
        amp = np.abs(fr).max(1); zcr = (np.abs(np.diff(np.sign(fr), axis=1)) > 0).mean(1)
        loud = np.where(amp > 0.03 * (amp.max() or 1))[0]
        if len(loud):
            e = loud[-1]; k = e
            while k > 0 and e - k < 30 and zcr[k] > 0.3: k -= 1
            if e - k >= 3: a = a[: (k + 1) * w]
    return a

def clean(a, sr, text=""):
    a = a.astype(np.float32); a -= a.mean()
    a = onset_fix(a, sr, text)
    th = 0.02 * (np.abs(a).max() or 1)
    idx = np.where(np.abs(a) > th)[0]
    s, e = (idx[0], idx[-1]) if len(idx) else (0, len(a) - 1)
    s = max(0, s - int(sr * 0.008)); e = min(len(a) - 1, e + int(sr * 0.05))
    a = a[s:e + 1].copy()
    fi, fo = int(sr * 0.012), int(sr * 0.06)
    a[:fi] *= np.linspace(0, 1, fi); a[-fo:] *= np.linspace(1, 0, fo)
    a = a / (np.abs(a).max() or 1) * 0.89
    return np.concatenate([a, np.zeros(int(sr * 0.08), np.float32)])

def main():
    path = sys.argv[1]; force = "--force" in sys.argv
    d = json.load(open(path))
    outdir = os.path.join(os.path.dirname(__file__), "..", "..", "public", "xiyu", "audio", d["slug"])
    os.makedirs(outdir, exist_ok=True)
    from kokoro_onnx import Kokoro
    k = Kokoro(os.path.join(KOKORO_DIR, "kokoro-v1.0.onnx"), os.path.join(KOKORO_DIR, "voices-v1.0.bin"))
    todo = clips(d)
    for cid, (text, speed) in todo.items():
        mp3 = os.path.join(outdir, cid + ".mp3")
        if os.path.exists(mp3) and not force:
            continue
        a, sr = k.create(text, voice=VOICE, speed=speed, lang="es")
        a = clean(a, sr, text)
        pcm = (a * 32767).astype("<i2").tobytes()
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "s16le", "-ar", str(sr), "-ac", "1", "-i", "-",
                        "-codec:a", "libmp3lame", "-b:a", "40k", "-ac", "1", "-map_metadata", "-1", mp3], input=pcm, check=True)
        print(cid, repr(text), "%.2fs" % (len(a) / sr))
    manifest = sorted(todo)
    json.dump(manifest, open(os.path.join(outdir, "index.json"), "w"))
    print(len(manifest), "clips in", outdir)

if __name__ == "__main__":
    main()
