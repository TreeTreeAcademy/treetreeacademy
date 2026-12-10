#!/usr/bin/env python3
"""汉字认读 step 4 (box): write the book data + all clips + mascot pictures ENCRYPTED into private/hanzi/.

  SECRET_FILE=/workspace/.secrets/READER_SESSION_SECRET python3 scripts/hanzi/build_private.py [--work /workspace/hanzi-work]
AES-256-GCM, key = HKDF-SHA256(HANZI_SECRET or READER_SESSION_SECRET, salt "tta-hanzi-v1", info "content") — the
same derivation as lib/hanzi/crypto.ts. Records are packed per lesson into private/hanzi/<hmac>.bin, each record
[12-byte IV][ciphertext][tag]. IVs are derived from the record (deterministic), so an unchanged clip encrypts to
the same bytes and rebuilds don't rewrite every pack. Never prints the secret or any content.
"""
import argparse, glob, hashlib, hmac, json, os, sys, datetime
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives import hashes

def key_from_env():
    s = os.environ.get("HANZI_SECRET")
    if not s and os.environ.get("SECRET_FILE"): s = open(os.environ["SECRET_FILE"]).read().strip()
    if not s or len(s) < 16: sys.exit("need HANZI_SECRET or SECRET_FILE")
    return HKDF(algorithm=hashes.SHA256(), length=32, salt=b"tta-hanzi-v1", info=b"content").derive(s.encode())

def enc(key, data, label):
    iv = hmac.new(key, b"iv|" + label.encode() + b"|" + hashlib.sha256(data).digest(), hashlib.sha256).digest()[:12]
    return iv + AESGCM(key).encrypt(iv, data, None)

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--work", default="/workspace/hanzi-work")
    ap.add_argument("--repo", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
    a = ap.parse_args(); W = a.work; key = key_from_env()
    out = os.path.join(a.repo, "private", "hanzi"); os.makedirs(out, exist_ok=True)
    bank = json.load(open(f"{W}/bank.json")); ak = json.load(open(f"{W}/audio_keys.json"))
    owner = {c: v["l"] for c, v in bank["chars"].items()}
    sl = {s["id"]: s["l"] for s in bank["sents"]}
    def group(k):
        t, v = k.split(":", 1)
        if t == "c": return owner.get(v, 0)
        if t == "w": return bank["words"].get(v, 0)
        return sl.get(v, 0)
    groups = {}
    for k in ak["keys"]:
        f = f"{W}/audio/{hashlib.sha1(k.encode()).hexdigest()[:16]}.mp3"
        if not os.path.exists(f): print("missing clip", hashlib.sha1(k.encode()).hexdigest()[:8]); continue
        groups.setdefault(group(k), []).append(k)
    packs, table, clips = [], [], {}
    def pack_name(label): return hmac.new(key, f"pack|{label}".encode(), hashlib.sha256).hexdigest()[:32]
    for g in sorted(groups):
        name = pack_name(f"L{g}"); pi = len(packs); packs.append(name); buf = bytearray()
        for k in sorted(groups[g]):
            rec = enc(key, open(f"{W}/audio/{hashlib.sha1(k.encode()).hexdigest()[:16]}.mp3", "rb").read(), k)
            clips[k] = len(table); table.append([pi, len(buf), len(rec)]); buf += rec
        open(os.path.join(out, name + ".bin"), "wb").write(bytes(buf))
    mascots = []
    mf = sorted(glob.glob(f"{W}/mascots/small/m*.jpg"))
    if mf:
        name = pack_name("mascots"); pi = len(packs); packs.append(name); buf = bytearray()
        for f in mf:
            rec = enc(key, open(f, "rb").read(), os.path.basename(f)); mascots.append([pi, len(buf), len(rec)]); buf += rec
        open(os.path.join(out, name + ".bin"), "wb").write(bytes(buf))
    data = {"v": 1, "voice": ak["voice"], "built": datetime.datetime.now().isoformat(timespec="seconds"), **bank, "clips": clips, "table": table, "packs": packs, "mascots": mascots}
    raw = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()
    open(os.path.join(out, "data.bin"), "wb").write(enc(key, raw, "data"))
    keep = set(p + ".bin" for p in packs) | {"data.bin"}
    for f in os.listdir(out):
        if f.endswith(".bin") and f not in keep: os.remove(os.path.join(out, f))
    tot = sum(os.path.getsize(os.path.join(out, f)) for f in keep)
    print(f"packs {len(packs)} clips {len(table)} mascots {len(mascots)} data {len(raw)//1024} KB total {tot/1e6:.1f} MB")

if __name__ == "__main__": main()
