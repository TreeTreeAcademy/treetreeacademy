#!/usr/bin/env python3
"""汉字认读 step 1: turn the per-page OCR of the 《四五快读》 photos into a lesson index (box only; output stays on the box).

  python3 scripts/hanzi/build_index.py [--work /workspace/hanzi-work]
Reads  <work>/books.json ({pdf-hash-prefix: book number}), <work>/ocr/<hash>/p-NN.json (first pass),
       <work>/vsz/<hash>/p-NN.json (careful second read of 生字 pages) and <work>/fixes.json (manual corrections).
Writes <work>/index.json  {lessons:[{n,b,chars,words,paras}], tips:{char:tip}, report:{...}}
Nothing here is committed: the book content only ever reaches git encrypted (build_private.py).
"""
import argparse, glob, json, os, re, collections
HAN = re.compile(r"[\u3400-\u9fff]")
def han(s): return HAN.findall(s)

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--work", default="/workspace/hanzi-work"); a = ap.parse_args()
    W = a.work
    books = json.load(open(f"{W}/books.json"))
    fixes = json.load(open(f"{W}/fixes.json")) if os.path.exists(f"{W}/fixes.json") else {}
    lessons = {}            # n -> {n,b,chars}
    pages = []              # (book, file order, page dict)
    rep = collections.defaultdict(list)
    for h, b in sorted(books.items(), key=lambda x: x[1] or 99):
        for f in sorted(glob.glob(f"{W}/ocr/{h}/*.json")):
            p = os.path.basename(f)[:-5]; d = json.load(open(f)); d["_p"] = f"{h}/{p}"; d["_b"] = b
            v = f"{W}/vsz/{h}/{p}.json"
            if b and (d["page_type"] == "shengzi" or d["chars"]):
                if os.path.exists(v):
                    vd = json.load(open(v))
                    vc = [c for c in vd.get("chars", []) if len(c) == 1 and HAN.match(c)]
                    if vc != d["chars"]: rep["shengzi_diff"].append({"page": d["_p"], "first": "".join(d["chars"]), "second": "".join(vc), "doubt": vd.get("doubt")})
                    d["chars"] = vc
                    d["lesson_number"] = vd.get("lesson") or d["lesson_number"]
                fx = fixes.get("pages", {}).get(d["_p"])
                if fx: d.update(fx)
                n = d["lesson_number"]
                if not n: rep["shengzi_no_lesson"].append(d["_p"]); continue
                if n in lessons: rep["dup_lesson"].append({"n": n, "page": d["_p"]}); lessons[n]["chars"] += d["chars"]; continue
                lessons[n] = {"n": n, "b": b, "chars": list(d["chars"]), "words": [], "paras": [], "page": d["_p"]}
            pages.append(d)
    for n, L in fixes.get("lessons", {}).items():   # lessons whose 生字 page is missing from the photos
        if int(n) not in lessons: lessons[int(n)] = {"n": int(n), "b": L["b"], "chars": list(L["chars"]), "words": [], "paras": [], "page": "fixes.json"}
    # every character belongs to the first lesson that introduces it
    owner = {}
    for n in sorted(lessons):
        keep = []
        for c in lessons[n]["chars"]:
            if c in owner: rep["char_repeat"].append({"c": c, "first": owner[c], "again": n}); continue
            owner[c] = n; keep.append(c)
        lessons[n]["chars"] = keep
    lessons = {n: lessons[n] for n in sorted(lessons)}
    for c, n in fixes.get("move", {}).items():
        for L in lessons.values():
            if c in L["chars"]: L["chars"].remove(c)
        if c not in fixes.get("drop", []): lessons[int(n)]["chars"].append(c); owner[c] = int(n)
    for c in fixes.get("drop", []):
        for L in lessons.values():
            if c in L["chars"]: L["chars"].remove(c)
        owner.pop(c, None)
    nums = sorted(lessons)
    rep["missing_lessons"] = [n for n in range(1, nums[-1] + 1) if n not in lessons] if nums else []
    def lesson_of(text):
        hs = han(text); miss = [c for c in hs if c not in owner]
        return (max([owner[c] for c in hs if c in owner] or [0]), miss)
    unk = collections.Counter()
    # words
    wseen = set()
    for d in pages:
        for w in d.get("words", []):
            w = re.sub(r"\s+", "", w)
            if not w or w in wseen or not 1 < len(han(w)) <= 5: continue
            l, miss = lesson_of(w)
            if miss: unk.update(miss); rep["word_unknown_chars"].append(w); continue
            wseen.add(w); lessons[l]["words"].append(w)
    # sentences: stitch consecutive text pages of a book (a paragraph can run across a page turn)
    tips = {}
    buf, bufb = "", None
    def flush():
        nonlocal buf
        t = buf.strip(); buf = ""
        if not t: return
        for para in re.split(r"\n+", t):
            para = para.strip()
            if not para: continue
            l, miss = lesson_of(para)
            if miss: unk.update(miss); rep["para_unknown_chars"].append(para[:40]); continue
            if l: lessons[l]["paras"].append(para)
    for d in pages:
        if d["page_type"] in ("shengzi", "ciyu", "cover", "front_matter") or d["_b"] == 0:
            flush(); continue
        if d["_b"] != bufb: flush(); bufb = d["_b"]
        for s in d.get("sentences", []):
            s = s.strip()
            m = re.match(r"^([\u3400-\u9fff])\s*[:：]\s*(.+)$", s)
            if m and ("可" in s[:6] or "教" in s or "词语" in s or "——" in s):   # 汉字教学法 tips ("菊：可用词语——菊花，秋菊")
                tips.setdefault(m.group(1), m.group(2)); continue
            if re.search(r"教学|宝宝|问题|回答|家长|课文|熟", s): continue          # instructions to parents
            joined = buf and not re.search(r"[。！？”」]$", buf.rstrip())
            buf = (buf + s) if joined else (buf + "\n" + s)
    flush()
    rep["unknown_char_counts"] = unk.most_common(60)
    out = {"lessons": [lessons[n] for n in nums], "tips": tips, "report": rep}
    json.dump(out, open(f"{W}/index.json", "w"), ensure_ascii=False, indent=0)
    tot = sum(len(L["chars"]) for L in out["lessons"])
    print("lessons", len(nums), "chars", tot, "words", sum(len(L["words"]) for L in out["lessons"]), "paras", sum(len(L["paras"]) for L in out["lessons"]), "tips", len(tips))
    by = collections.Counter(); 
    for L in out["lessons"]: by[L["b"]] += len(L["chars"])
    print("per book", dict(sorted(by.items())), "missing lessons", rep["missing_lessons"])
    for k in ("shengzi_no_lesson", "dup_lesson", "char_repeat"): print(k, rep[k][:30])
    print("unknown", rep["unknown_char_counts"][:40])
    print("shengzi_diff", len(rep["shengzi_diff"]))

if __name__ == "__main__": main()
