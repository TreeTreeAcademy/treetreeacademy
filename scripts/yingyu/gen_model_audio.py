#!/usr/bin/env python3
"""英语地道化: pre-generate model (Kokoro, American English) clips for one lesson.

Usage (box):  /workspace/kokoro/v/bin/python scripts/yingyu/gen_model_audio.py <clips.json> <outdir>
clips.json = {"<clip id>": {"text": "...", "speed": 0.95, "chunks": ["...", "..."]?}, ...}
Writes <outdir>/<clip id>.mp3 (48 kbps mono). Chunked clips are synthesized chunk by chunk and joined with
0.38 s of silence, so the pause points are exact. Skips existing files unless --force.
The clips are encrypted afterwards by build_private.py (the lesson text is private), so <outdir> must be
outside the repo.
"""
import json, os, subprocess, sys
import numpy as np

KOKORO_DIR = os.environ.get("KOKORO_DIR", "/workspace/kokoro")
VOICE = os.environ.get("YINGYU_VOICE", "af_heart")

def clean(a, sr, tail=0.08):
    a = a.astype(np.float32); a -= a.mean()
    th = 0.02 * (np.abs(a).max() or 1)
    idx = np.where(np.abs(a) > th)[0]
    s, e = (idx[0], idx[-1]) if len(idx) else (0, len(a) - 1)
    s = max(0, s - int(sr * 0.01)); e = min(len(a) - 1, e + int(sr * 0.06))
    a = a[s:e + 1].copy()
    fi, fo = int(sr * 0.01), int(sr * 0.05)
    a[:fi] *= np.linspace(0, 1, fi); a[-fo:] *= np.linspace(1, 0, fo)
    return np.concatenate([a, np.zeros(int(sr * tail), np.float32)])

def main():
    spec = json.load(open(sys.argv[1])); outdir = sys.argv[2]; force = "--force" in sys.argv
    os.makedirs(outdir, exist_ok=True)
    from kokoro_onnx import Kokoro
    k = Kokoro(os.path.join(KOKORO_DIR, "kokoro-v1.0.onnx"), os.path.join(KOKORO_DIR, "voices-v1.0.bin"))
    for cid, c in spec.items():
        mp3 = os.path.join(outdir, cid + ".mp3")
        if os.path.exists(mp3) and not force:
            continue
        speed = c.get("speed", 0.95)
        if c.get("chunks"):
            parts = []
            for ch in c["chunks"]:
                a, sr = k.create(ch, voice=VOICE, speed=speed, lang="en-us")
                parts.append(clean(a, sr, tail=0.0)); parts.append(np.zeros(int(sr * 0.38), np.float32))
            a = np.concatenate(parts[:-1] + [np.zeros(int(sr * 0.08), np.float32)])
        else:
            a, sr = k.create(c["text"], voice=VOICE, speed=speed, lang="en-us")
            a = clean(a, sr)
        a = a / (np.abs(a).max() or 1) * 0.89
        pcm = (a * 32767).astype("<i2").tobytes()
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "s16le", "-ar", str(sr), "-ac", "1", "-i", "-",
                        "-codec:a", "libmp3lame", "-b:a", "48k", "-ac", "1", "-map_metadata", "-1", mp3], input=pcm, check=True)
        print(cid, "%.2fs" % (len(a) / sr), flush=True)

if __name__ == "__main__":
    main()
