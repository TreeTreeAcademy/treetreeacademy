#!/usr/bin/env python3
"""口语助教 box worker: turns new submissions into finished, encrypted lessons — automatically.

Loop (every POLL s): GET /api/reader-import/yingyu-queue (1 KV read while idle) -> for each pending item:
  status=analyzing -> fetch audio (private Blob via import-token route, or a local test file) ->
  run_lesson.py (whisper x2 + forced alignment + Gemini + Kokoro + AES-GCM) in a dedicated publish clone ->
  commit only private/yingyu/*.bin to main, push -> wait until the live site can decrypt the new lesson ->
  status=done (+lesson id). Failures -> status=error with a short Chinese message.
Never prints secrets; recordings/scripts stay on the box (work dirs) and as ciphertext in git.
"""
import json, os, re, subprocess, sys, time, traceback, urllib.request, urllib.error

BASE = os.environ.get("TTA_BASE", "https://treetreeacademy.com")
SECRETS = "/workspace/.secrets"
PUB = os.environ.get("YY_PUB", "/workspace/yingyu-publisher")
WORK = os.environ.get("YY_WORK", "/workspace/yingyu-work")
INBOX = os.path.join(WORK, "inbox")            # box-side test submissions: <user>-<id>.<ext> (action=create)
VENV_PY = os.environ.get("YY_PY", "/workspace/english-coach/venv/bin/python")
HERE = os.path.join(PUB, "scripts", "yingyu")   # pipeline code from the freshly reset publish clone
POLL = int(os.environ.get("YY_POLL", "120"))
REPO_URL = "https://github.com/TreeTreeAcademy/treetreeacademy.git"

def log(*a): print(time.strftime("%F %T"), *a, flush=True)
def token(): return open(os.path.join(SECRETS, "READER_IMPORT_TOKEN")).read().strip()

def api(method, path, body=None, raw=False, timeout=90):
    req = urllib.request.Request(BASE + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Authorization": "Bearer " + token(), "Content-Type": "application/json", "User-Agent": "tta-yingyu-worker"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        d = r.read()
        return d if raw else json.loads(d)

def status(user, sid, st, **kw): return api("POST", "/api/reader-import/yingyu-status", dict(user=user, id=sid, status=st, **kw))

def sh(*cmd, cwd=None, check=True):
    return subprocess.run(cmd, cwd=cwd, check=check, capture_output=True, text=True)

def prep_clone():
    if not os.path.isdir(os.path.join(PUB, ".git")):
        sh("git", "clone", "--quiet", "--branch", "main", REPO_URL, PUB)
        src = "/workspace/treetreeacademy"
        for k in ("user.name", "user.email"):
            v = sh("git", "config", k, cwd=src, check=False).stdout.strip()
            if v: sh("git", "config", k, v, cwd=PUB)
        # reuse the main working copy's push credentials setup (credential helper), never printing it
        h = sh("git", "config", "--get", "credential.helper", cwd=src, check=False).stdout.strip()
        if h: sh("git", "config", "credential.helper", h, cwd=PUB)
    sh("git", "fetch", "--quiet", "origin", "main", cwd=PUB)
    sh("git", "checkout", "--quiet", "main", cwd=PUB)
    sh("git", "reset", "--quiet", "--hard", "origin/main", cwd=PUB)   # dedicated clone: always start from origin/main

def publish(lesson, msg):
    sh("git", "add", "private/yingyu", cwd=PUB)
    staged = sh("git", "diff", "--cached", "--name-only", cwd=PUB).stdout.split()
    bad = [f for f in staged if not re.fullmatch(r"private/yingyu/([a-z0-9-]+/[0-9a-f]{24}\.bin|[a-z0-9-]+/(analysis|canary)\.bin|manifest\.bin)", f)]
    if bad or not staged:
        sh("git", "reset", "--quiet", cwd=PUB); raise RuntimeError(f"refusing to commit unexpected files: {bad[:3]}")
    sh("git", "commit", "--quiet", "-m", msg, cwd=PUB)
    for i in range(4):
        if sh("git", "push", "--quiet", "origin", "HEAD:main", cwd=PUB, check=False).returncode == 0:
            return sh("git", "rev-parse", "--short", "HEAD", cwd=PUB).stdout.strip()
        sh("git", "pull", "--quiet", "--rebase", "origin", "main", cwd=PUB, check=False); time.sleep(5 * (i + 1))
    raise RuntimeError("git push failed")

def wait_live(lesson, limit=1200):
    t0 = time.time()
    while time.time() - t0 < limit:
        try:
            d = api("GET", f"/api/reader-import/yingyu-check?lesson={lesson}")
            l = next((x for x in d.get("lessons", []) if x["id"] == lesson), None)
            if l and l["canary"] and l["sentences"] > 0 and l["clipSample"] > 0: return time.time() - t0
        except Exception: pass
        time.sleep(30)
    raise RuntimeError("deploy did not go live in time")

def get_audio(item, dest_dir):
    user, sid = item["user"], item["id"]
    if item.get("source") == "box":
        for f in os.listdir(INBOX):
            if f.startswith(f"{user}-{sid}."): return os.path.join(INBOX, f)
        raise RuntimeError("测试录音文件不在服务器上")
    ext = {"audio/webm": "webm", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/mpeg": "mp3", "audio/wav": "wav", "audio/ogg": "ogg"}.get((item.get("mime") or "").split(";")[0], "bin")
    p = os.path.join(dest_dir, f"input.{ext}")
    with open(p, "wb") as f: f.write(api("GET", f"/api/reader-import/yingyu-audio?user={user}&id={sid}", raw=True, timeout=180))
    return p

def handle(item):
    user, sid = item["user"], item["id"]
    lesson = re.sub(r"[^a-z0-9-]", "-", f"u-{user}-{sid}".lower())[:40]
    work = os.path.join(WORK, "jobs", lesson); os.makedirs(work, exist_ok=True)
    t0 = time.time(); status(user, sid, "analyzing"); log("start", lesson)
    try:
        audio = get_audio(item, work)
        script = os.path.join(work, "script.txt"); open(script, "w").write(item.get("script") or "")
        first = re.sub(r"\s+", " ", (item.get("script") or "").strip().splitlines()[0] if (item.get("script") or "").strip() else "")[:36]
        title = time.strftime("%-m月%-d日") + (" · " + first if first else " · 朗读")
        prep_clone()
        r = subprocess.run([VENV_PY, os.path.join(HERE, "run_lesson.py"), "--audio", audio, "--script", script, "--work", os.path.join(work, "w"),
                            "--repo", PUB, "--lesson", lesson, "--title", title, "--owner", user], capture_output=True, text=True)
        open(os.path.join(work, "run.log"), "w").write(r.stdout + r.stderr)
        if r.returncode != 0:
            tail = (r.stdout + r.stderr)[-600:]
            raise RuntimeError("AI 服务今天的免费额度用完了，明天自动重试" if re.search(r"429|RESOURCE_EXHAUSTED|quota", tail) else "分析程序出错")
        t_an = time.time() - t0
        sha = publish(lesson, f"口语助教: add encrypted lesson {lesson}")
        t_live = wait_live(lesson)
        status(user, sid, "done", lesson=lesson)
        log(f"done {lesson} sha={sha} analysis={t_an:.0f}s deploy={t_live:.0f}s total={time.time()-t0:.0f}s")
        return True
    except Exception as e:
        log("error", lesson, repr(e)[:300]); traceback.print_exc()
        msg = str(e) if re.search(r"[\u4e00-\u9fff]", str(e)) else "处理时出错，管理员会查看"
        try: status(user, sid, "error", error=msg)
        except Exception: pass
        return False

def once():
    d = api("GET", "/api/reader-import/yingyu-queue")
    todo = [i for i in d.get("items", []) if i["status"] == "pending"]
    for it in todo: handle(it)
    return d

def main():
    os.makedirs(INBOX, exist_ok=True)
    if "--once" in sys.argv: once(); return
    while True:
        try: once()
        except urllib.error.HTTPError as e: log("poll http", e.code)
        except Exception as e: log("poll error", repr(e)[:200])
        time.sleep(POLL)

if __name__ == "__main__":
    main()
