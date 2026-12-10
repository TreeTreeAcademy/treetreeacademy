#!/usr/bin/env python3
"""汉字认读 step 3 (box only): pre-generate every character / word / sentence clip with Kokoro (natural Chinese voice).

  /workspace/hanzi-work/kv/bin/python scripts/hanzi/gen_audio.py [--work /workspace/hanzi-work] [--voice zf_022]
Model: Kokoro-82M v1.1-zh (Apache-2.0) via kokoro-onnx + misaki[zh] G2P, files in <work>/kmodel/.
Writes <work>/audio/<sha1(key)[:16]>.mp3 (32 kbps mono) for keys "c:字", "w:词语", "s:<id>"; skips existing clips.
Single characters with several readings are voiced through a one-reading homophone of the reading the book uses
(e.g. 长 as zhǎng), so the card always says the taught sound.
"""
import argparse, hashlib, json, os, re, subprocess, sys, time
import numpy as np, soundfile as sf
from pypinyin import pinyin, Style
from pypinyin.pinyin_dict import pinyin_dict

def key_file(W, k): return f"{W}/audio/{hashlib.sha1(k.encode()).hexdigest()[:16]}.mp3"

def clean(a, sr):
    a = a.astype(np.float32)
    th = 0.015 * (np.abs(a).max() or 1)
    idx = np.where(np.abs(a) > th)[0]
    if len(idx): a = a[max(0, idx[0] - int(sr * .01)): min(len(a), idx[-1] + int(sr * .06))]
    fi, fo = int(sr * .01), int(sr * .05)
    a[:fi] *= np.linspace(0, 1, fi); a[-fo:] *= np.linspace(1, 0, fo)
    a = a / (np.abs(a).max() or 1) * 0.9
    return np.concatenate([np.zeros(int(sr * .05), np.float32), a, np.zeros(int(sr * .12), np.float32)])

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--work", default="/workspace/hanzi-work"); ap.add_argument("--voice", default="zf_022"); ap.add_argument("--limit", type=int, default=0)
    a = ap.parse_args(); W = a.work
    from kokoro_onnx import Kokoro
    from misaki import zh
    g2p = zh.ZHG2P(version="1.1")
    k = Kokoro(f"{W}/kmodel/kokoro-v1.1-zh.onnx", f"{W}/kmodel/voices-v1.1-zh.bin", vocab_config=f"{W}/kmodel/config.json")
    bank = json.load(open(f"{W}/bank.json"))
    # one-reading homophones for polyphonic single characters
    sole = {}
    for cp, v in pinyin_dict.items():
        if "," not in v and 0x4e00 <= cp <= 0x9fa5: sole.setdefault(v, chr(cp))
    known_sole = {}
    for c in bank["order"]:
        v = pinyin_dict.get(ord(c), "")
        if v and "," not in v: known_sole.setdefault(v, c)
    jobs = []
    for c, info in bank["chars"].items():
        default = pinyin(c, style=Style.TONE)[0][0]
        say = c
        if info["py"] != default:
            say = known_sole.get(info["py"]) or sole.get(info["py"]) or c
        jobs.append((f"c:{c}", say + "。" if False else say, 0.8))
    for w in bank["words"]: jobs.append((f"w:{w}", w, 0.82))
    for s in bank["sents"]: jobs.append((f"s:{s['id']}", s["t"], 0.86))
    os.makedirs(f"{W}/audio", exist_ok=True)
    todo = [j for j in jobs if not os.path.exists(key_file(W, j[0]))]
    if a.limit: todo = todo[:a.limit]
    print("clips", len(jobs), "to make", len(todo), flush=True)
    t0 = time.time()
    for i, (key, text, speed) in enumerate(todo):
        ph, _ = g2p(text)
        aud, sr = k.create(ph, voice=a.voice, speed=speed, is_phonemes=True)
        aud = clean(aud, sr)
        out = key_file(W, key); tmp = out + ".wav"
        sf.write(tmp, aud, sr)
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", tmp, "-ac", "1", "-ar", "24000", "-b:a", "32k", out], check=True)
        os.remove(tmp)
        if i % 200 == 0: print(f"{i}/{len(todo)} {time.time() - t0:.0f}s", flush=True)
    json.dump({"voice": a.voice, "keys": [j[0] for j in jobs]}, open(f"{W}/audio_keys.json", "w"), ensure_ascii=False)
    print("done", time.time() - t0, flush=True)

if __name__ == "__main__": main()
