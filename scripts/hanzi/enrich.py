#!/usr/bin/env python3
"""汉字认读 step 2 (box only): pinyin, parent notes, distractors, and the short-sentence bank.

  /workspace/hanzi-work/kv/bin/python scripts/hanzi/enrich.py [--work /workspace/hanzi-work]
Reads <work>/index.json. Uses Gemini (key from GEMINI_API_KEY or /workspace/.secrets/GEMINI_API_KEY, never printed).
Writes (resumable caches) <work>/enrich.json {char: {py, note, hom, sim}}, <work>/gen.json {char: [sentences]},
and <work>/bank.json {chars:{...}, order:[...], lessons:[...], words:{w:l}, sents:[{id,t,l,g}]}.
Generated sentences only use characters the child already knows at that lesson (checked in code, not trusted to the model).
"""
import argparse, hashlib, json, os, re, sys, time, urllib.request, collections
from pypinyin import pinyin, Style
HAN = re.compile(r"[\u3400-\u9fff]")
def han(s): return HAN.findall(s)
KEY = os.environ.get("GEMINI_API_KEY") or open("/workspace/.secrets/GEMINI_API_KEY").read().strip()
MODELS = os.environ.get("HZ_MODELS", "gemini-3.5-flash-lite,gemini-3-flash-preview,gemini-3.1-flash-lite").split(",")

def gem(prompt, schema, tries=4):
    body = {"contents": [{"parts": [{"text": prompt}]}], "generationConfig": {"responseMimeType": "application/json", "responseSchema": schema, "temperature": 0.4}}
    last = None
    for m in MODELS:
        for a in range(tries):
            try:
                req = urllib.request.Request(f"https://generativelanguage.googleapis.com/v1beta/models/{m}:generateContent", data=json.dumps(body).encode(), headers={"Content-Type": "application/json", "x-goog-api-key": KEY})
                r = json.loads(urllib.request.urlopen(req, timeout=180).read())
                return json.loads(r["candidates"][0]["content"]["parts"][0]["text"])
            except Exception as e:
                last = f"{m}: {e}"; time.sleep(8 * (a + 1))
    raise RuntimeError(last)

def split_short(para):
    """Full sentences (end in 。！？) plus, for long ones, clause chunks of <= 12 characters."""
    out = []
    for s in re.findall(r"[^。！？]+[。！？]+[”」]?", para) or [para]:
        s = s.strip().lstrip("”」，、")
        if s.count("“") != s.count("”"): s = s.replace("“", "").replace("”", "")
        if not han(s): continue
        if len(han(s)) <= 40: out.append(s)
        if len(han(s)) > 12:
            parts = re.findall(r"[^，；：,]+[，；：,]?", s.replace("“", "").replace("”", ""))
            cur = ""
            for p in parts:
                if cur and len(han(cur + p)) > 12:
                    out.append(re.sub(r"[，；：,]$", "。", cur.strip())); cur = ""
                cur += p
            if cur and len(han(cur)) >= 4: out.append(re.sub(r"[，；：,]$", "。", cur.strip()))
    return [o for o in out if len(han(o)) >= 3]

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--work", default="/workspace/hanzi-work"); a = ap.parse_args(); W = a.work
    idx = json.load(open(f"{W}/index.json"))
    lessons = idx["lessons"]; tips = idx.get("tips", {})
    order = [c for L in lessons for c in L["chars"]]
    owner = {c: L["n"] for L in lessons for c in L["chars"]}
    book = {L["n"]: L["b"] for L in lessons}
    words = {}
    for L in lessons:
        for w in L["words"]: words.setdefault(w, L["n"])
    # ---- pinyin as used in the book's words ----
    py = {}
    for c in order:
        cnt = collections.Counter()
        for w, l in words.items():
            if c in w:
                p = pinyin(w, style=Style.TONE)
                for ch, pp in zip(w, p):
                    if ch == c: cnt[pp[0]] += 1
        py[c] = cnt.most_common(1)[0][0] if cnt else pinyin(c, style=Style.TONE)[0][0]
    # ---- notes / distractors (cached) ----
    ef = f"{W}/enrich.json"; en = json.load(open(ef)) if os.path.exists(ef) else {}
    todo = [c for c in order if c not in en]
    schema = {"type": "array", "items": {"type": "object", "properties": {"c": {"type": "string"}, "note": {"type": "string"}, "hom": {"type": "string"}, "sim": {"type": "array", "items": {"type": "string"}}}, "required": ["c", "note", "hom", "sim"]}}
    for i in range(0, len(todo), 40):
        batch = todo[i:i + 40]
        lines = [f"{c}（{py[c]}）词语：{'、'.join([w for w in words if c in w][:4])}" + (f"；书上教法：{tips[c]}" if c in tips else "") for c in batch]
        prompt = ("你在帮一位家长教5岁的孩子认读汉字（《四五快读》）。对下面每个字，给出：\n"
                  "note：给家长看的一句讲法（25-45字），用字形拆解、图画联想、动作或生活例子，让孩子记得牢；口语化，不要拼音，不要写“家长”二字。\n"
                  "hom：一个常见的同音或近音字（声母或韵母相同即可），不能是这个字本身，最好是孩子容易混的。\n"
                  "sim：1-3个常见的形近字（字形相似，容易认错），不能是这个字本身。\n只返回JSON数组。\n" + "\n".join(lines))
        res = gem(prompt, schema)
        for r in res:
            c = r.get("c", "")[:1]
            if c in batch:
                en[c] = {"note": r["note"].strip(), "hom": (r.get("hom") or "")[:1], "sim": [s[:1] for s in r.get("sim", []) if s and s[:1] != c][:3]}
        json.dump(en, open(ef, "w"), ensure_ascii=False)
        print(f"enrich {len(en)}/{len(order)}", flush=True)
    # ---- sentence bank from the book ----
    sents, seen = [], set()
    def add(t, l, g=0):
        t = t.strip()
        if t in seen: return
        seen.add(t); sents.append({"id": hashlib.sha1(t.encode()).hexdigest()[:10], "t": t, "l": l, **({"g": 1} if g else {})})
    for L in lessons:
        for p in L["paras"]:
            for s in split_short(p):
                l = max([owner.get(c, 0) for c in han(s)] or [0])
                if all(c in owner for c in han(s)): add(s, l)
    short = collections.Counter()
    for s in sents:
        if 5 <= len(han(s["t"])) <= 12:
            for c in set(han(s["t"])): short[c] += 1
    # ---- generated sentences for characters the book gives fewer than 2 short sentences ----
    gf = f"{W}/gen.json"; gen = json.load(open(gf)) if os.path.exists(gf) else {}
    need = [c for c in order if short[c] < 2 and c not in gen]
    by_lesson = collections.defaultdict(list)
    for c in need: by_lesson[owner[c]].append(c)
    gschema = {"type": "array", "items": {"type": "object", "properties": {"c": {"type": "string"}, "s": {"type": "array", "items": {"type": "string"}}}, "required": ["c", "s"]}}
    for l in sorted(by_lesson):
        allowed = set(c for c in order if owner[c] <= l)
        for i in range(0, len(by_lesson[l]), 15):
            batch = by_lesson[l][i:i + 15]
            prompt = ("给5岁孩子的识字复习造句。每个目标字造4个简单、自然、有画面感的短句（6到10个汉字，以。或！结尾，可以用逗号）。\n"
                      "非常重要：句子里的每一个汉字都必须来自下面“可用字”列表（标点除外），不能用列表以外的任何字。目标字必须出现在句子里。\n"
                      f"可用字：{''.join(sorted(allowed, key=lambda x: owner[x]))}\n目标字：{'、'.join(batch)}\n只返回JSON数组。")
            try: res = gem(prompt, gschema)
            except Exception as e: print("gen fail", l, e, flush=True); continue
            for r in res:
                c = r.get("c", "")[:1]
                if c not in batch: continue
                ok = [s.strip() for s in r.get("s", []) if c in s and 4 <= len(han(s)) <= 12 and all(x in allowed for x in han(s))]
                gen[c] = ok
            for c in batch: gen.setdefault(c, [])
            json.dump(gen, open(gf, "w"), ensure_ascii=False)
            print(f"gen lesson {l}: {sum(1 for c in batch if gen.get(c))}/{len(batch)} chars got sentences", flush=True)
    for c, ss in gen.items():
        for s in ss[:3]:
            if all(x in owner for x in han(s)): add(s, max(owner[x] for x in han(s)), 1)
    chars = {}
    for c in order:
        e = en.get(c, {})
        chars[c] = {"py": py[c], "l": owner[c], "b": book[owner[c]], "note": e.get("note", ""), "hom": e.get("hom", ""), "sim": e.get("sim", []), **({"tip": tips[c]} if c in tips else {})}
    still = [c for c in order if sum(1 for s in sents if c in s["t"] and 5 <= len(han(s["t"])) <= 12) == 0]
    bank = {"chars": chars, "order": order, "lessons": [{"n": L["n"], "b": L["b"], "chars": L["chars"]} for L in lessons], "words": words, "sents": sents}
    json.dump(bank, open(f"{W}/bank.json", "w"), ensure_ascii=False)
    print("chars", len(chars), "words", len(words), "sents", len(sents), "generated", sum(1 for s in sents if s.get("g")), "chars without a short sentence", len(still), "".join(still[:80]))

if __name__ == "__main__": main()
