#!/usr/bin/env python3
"""口语助教: full pipeline for one submission -> encrypted lesson in <repo>/private/yingyu/<lesson>/.
  run_lesson.py --audio a.webm --script s.txt --work /workspace/yingyu-work/<id> --repo <clone> --lesson <id> --title T --owner U
Runs analyze.py (this venv), gen_model_audio.py (Kokoro venv), build_private.py. Prints timings.
"""
import argparse, json, os, re, subprocess, sys, time
HERE = os.path.dirname(os.path.abspath(__file__))
KOKORO_PY = os.environ.get("KOKORO_PY", "/workspace/kokoro/v/bin/python")

def spec_from(work):
    st = json.load(open(os.path.join(work, "stage2.json"))); cur = json.load(open(os.path.join(work, "curated.json")))
    plain = lambda t: re.sub(r"\s+", " ", t.replace("*", "").replace("/", " ").replace("“", "").replace("”", "")).strip()
    spec, words = {}, set()
    for s in st["S"]:
        if s["lang"] != "en": continue
        m = cur["MODEL"][s["id"]]
        spec["m-" + s["id"]] = {"text": plain(m).replace(" US,", " U.S.,"), "speed": 0.92}
        spec["c-" + s["id"]] = {"chunks": [plain(c).replace(" US,", " U.S.,") for c in m.split("/") if plain(c)], "speed": 0.85}
        for t in s["tokens"]:
            if "n" in t: words.add(t["n"])
    for w in sorted(words):
        spec["w-" + w.replace("'", "_")] = {"text": ("I" if w == "i" else "U.S." if w == "us" else w) + ".", "speed": 0.8}
    json.dump(spec, open(os.path.join(work, "clips_spec.json"), "w"))
    return len(spec)

def main():
    ap = argparse.ArgumentParser()
    for k in ("audio", "script", "work", "repo", "lesson", "title", "owner"): ap.add_argument("--" + k, required=True)
    ap.add_argument("--date", default=time.strftime("%Y-%m-%d")); ap.add_argument("--secret-file", default="/workspace/.secrets/READER_SESSION_SECRET")
    a = ap.parse_args(); t0 = time.time(); os.makedirs(a.work, exist_ok=True)
    subprocess.run([sys.executable, os.path.join(HERE, "analyze.py"), "--audio", a.audio, "--script", a.script, "--work", a.work], check=True)
    n = spec_from(a.work); t1 = time.time()
    subprocess.run([KOKORO_PY, os.path.join(HERE, "gen_model_audio.py"), os.path.join(a.work, "clips_spec.json"), os.path.join(a.work, "clips")], check=True, stdout=subprocess.DEVNULL)
    print(f"[{time.time()-t0:.0f}s] {n} model clips ({time.time()-t1:.0f}s)", flush=True)
    import shutil; shutil.copy(a.audio, os.path.join(a.work, "learner_audio"))
    env = dict(os.environ, SECRET_FILE=a.secret_file)
    subprocess.run([sys.executable, os.path.join(HERE, "build_private.py"), "--work", a.work, "--lesson", a.lesson, "--repo", a.repo,
                    "--title", a.title, "--owner", a.owner, "--date", a.date, "--audio", "learner_audio",
                    "--script-label", f"提交的脚本（{a.date}）"], check=True, env=env)
    print(f"[{time.time()-t0:.0f}s] lesson {a.lesson} built", flush=True)

if __name__ == "__main__":
    main()
