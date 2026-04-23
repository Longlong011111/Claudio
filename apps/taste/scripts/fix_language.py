"""
Re-classify `tracks.language` with a majority-proportion heuristic.

Previous heuristic flagged any track whose lyric contained even one CJK char
as `zh`, which polluted English tracks whose lyric file has Chinese credit
lines like `作词 : XXX`.  This script strips LRC metadata + credit lines,
then assigns language based on character-class proportion.
"""

from __future__ import annotations

import argparse
import re
import sqlite3
from pathlib import Path


CJK_RE    = re.compile(r"[一-鿿㐀-䶿]")
KANA_RE   = re.compile(r"[぀-ゟ゠-ヿ]")
HANGUL_RE = re.compile(r"[가-힯]")
LATIN_RE  = re.compile(r"[A-Za-z]")

LRC_TIMESTAMP_RE = re.compile(r"\[\d{1,2}:\d{1,2}(?:[.:]\d{1,3})?\]")
LRC_TAG_RE       = re.compile(r"\[(ti|ar|al|by|offset|re|ve|length):[^\]]*\]", re.I)
CREDIT_LINE_RE   = re.compile(
    r"^\s*(?:作词|作曲|编曲|制作人|混音|录音|母带|出品|策划|统筹|监制|配唱|"
    r"lyrics?|composer|arranger|producer|mixing|recording|mastering|written\s+by)"
    r"\s*[:：]",
    re.I | re.M,
)


def clean_lyric(lyric: str) -> str:
    if not lyric:
        return ""
    text = LRC_TIMESTAMP_RE.sub("", lyric)
    text = LRC_TAG_RE.sub("", text)
    lines = [ln for ln in text.split("\n") if not CREDIT_LINE_RE.match(ln)]
    return "\n".join(lines)


def classify(name: str, artist: str, lyric: str) -> str:
    # 纯乐器：原始歌词空或清洗后几乎没东西 → instrumental。
    # 名字/艺人不参与判定，因为它们是元数据不是歌词语言。
    if not lyric or not lyric.strip():
        return "instrumental"
    cleaned = clean_lyric(lyric)
    if len(cleaned.strip()) < 10:
        return "instrumental"

    cjk    = len(CJK_RE.findall(cleaned))
    kana   = len(KANA_RE.findall(cleaned))
    hangul = len(HANGUL_RE.findall(cleaned))
    latin  = len(LATIN_RE.findall(cleaned))
    total  = cjk + kana + hangul + latin

    if total < 20:
        return "instrumental"

    if kana / total >= 0.05:
        return "ja"
    if hangul / total >= 0.10:
        return "ko"
    if cjk / total >= 0.50:
        return "zh"
    if latin / total >= 0.50:
        return "en"
    return "other"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--taste-db", default=str(Path(__file__).resolve().parents[2] / "data" / "taste.db"))
    args = ap.parse_args()

    con = sqlite3.connect(args.taste_db)
    con.row_factory = sqlite3.Row

    rows = con.execute("SELECT song_id, name, artist, lyric FROM tracks").fetchall()
    changes = []
    dist_before: dict[str, int] = {}
    dist_after: dict[str, int] = {}

    prev = {r["song_id"]: r for r in con.execute("SELECT song_id, language FROM tracks")}
    for r in rows:
        sid = r["song_id"]
        old = prev[sid]["language"]
        new = classify(r["name"] or "", r["artist"] or "", r["lyric"] or "")
        dist_before[old] = dist_before.get(old, 0) + 1
        dist_after[new]  = dist_after.get(new, 0) + 1
        if old != new:
            changes.append((sid, old, new, (r["name"] or "")[:40], (r["artist"] or "")[:30]))

    with con:
        con.executemany(
            "UPDATE tracks SET language = ? WHERE song_id = ?",
            [(new, sid) for sid, _old, new, _n, _a in changes],
        )

    print(f"[fix-lang] total tracks: {len(rows)}")
    print(f"[fix-lang] distribution before: {sorted(dist_before.items(), key=lambda x: -x[1])}")
    print(f"[fix-lang] distribution after : {sorted(dist_after.items(), key=lambda x: -x[1])}")
    print(f"[fix-lang] changed rows: {len(changes)}")
    print()
    print("[fix-lang] sample of reclassifications (up to 20):")
    for sid, old, new, name, artist in changes[:20]:
        print(f"  {old:>12} -> {new:<12}  {name}  —  {artist}")


if __name__ == "__main__":
    main()
