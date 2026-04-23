"""Import NCM export JSON into taste.db (tracks, imports) and state.db (seed plays).

Usage:
    uv run python scripts/import_from_json.py \
        --json ../../data/import/ncm-...json

Phase B of Claudio V2 rebuild: takes Phase A's JSON and writes 1142 tracks +
seed plays (1000 liked hearts, 100 weekly finishes, 100 alltime finishes).
lyric_vec / feat_vec / tags are left NULL / '[]' for Phase C / D to populate.
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import sys
import time
from pathlib import Path

TASTE_SCHEMA = """
CREATE TABLE IF NOT EXISTS tracks (
  song_id     TEXT PRIMARY KEY,
  name        TEXT, artist TEXT, album TEXT,
  duration_ms INTEGER,
  tags        TEXT,
  language    TEXT,
  year        INTEGER,
  lyric       TEXT,
  lyric_vec   BLOB,
  feat_vec    BLOB,
  fetched_at  INTEGER
);

CREATE TABLE IF NOT EXISTS profile (
  id            INTEGER PRIMARY KEY CHECK (id=0),
  vec           BLOB,
  tag_weights   TEXT,
  sample_count  INTEGER,
  updated_at    INTEGER
);

CREATE TABLE IF NOT EXISTS imports (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  source     TEXT,
  done_at    INTEGER,
  song_count INTEGER,
  notes      TEXT
);
"""


# ---- language detection (heuristic) ----------------------------------------

def _has_cjk(s: str) -> bool:
    # CJK Unified Ideographs: U+4E00-U+9FFF (+ Ext A U+3400-U+4DBF for safety)
    for ch in s:
        o = ord(ch)
        if 0x4E00 <= o <= 0x9FFF or 0x3400 <= o <= 0x4DBF:
            return True
    return False


def _has_kana(s: str) -> bool:
    # Hiragana U+3040-U+309F, Katakana U+30A0-U+30FF
    for ch in s:
        o = ord(ch)
        if 0x3040 <= o <= 0x309F or 0x30A0 <= o <= 0x30FF:
            return True
    return False


def _has_hangul(s: str) -> bool:
    # Hangul Syllables U+AC00-U+D7AF (+ Jamo U+1100-U+11FF)
    for ch in s:
        o = ord(ch)
        if 0xAC00 <= o <= 0xD7AF or 0x1100 <= o <= 0x11FF:
            return True
    return False


def _strip_lrc_meta(lyric: str) -> str:
    """Remove [mm:ss.xxx] timestamps and common LRC metadata so language
    detection operates on lyric text, not on tag names like 'xxx' or '作词'."""
    out_lines = []
    for line in lyric.splitlines():
        # drop bracketed timestamps / metadata: [00:00.000], [ti:...], etc.
        i = 0
        buf = []
        while i < len(line):
            if line[i] == "[":
                j = line.find("]", i)
                if j == -1:
                    buf.append(line[i:])
                    break
                i = j + 1
            else:
                buf.append(line[i])
                i += 1
        out_lines.append("".join(buf))
    return "\n".join(out_lines)


def detect_language(track: dict) -> str:
    """Pick a language bucket from the lyric only (name/artist excluded — they're
    metadata, not lyric language).

    Majority-proportion rule: count chars of each script in the cleaned lyric,
    then decide by threshold. English songs whose lyric file contains Chinese
    credit lines like "作词 : XXX" must not be flagged as zh.
    """
    import re

    lyric = track.get("lyric") or ""
    if not lyric.strip():
        return "instrumental"

    # Strip timestamps, LRC tags, and credit lines
    cleaned = _strip_lrc_meta(lyric)
    credit_re = re.compile(
        r"^\s*(?:作词|作曲|编曲|制作人|混音|录音|母带|出品|策划|统筹|监制|配唱|"
        r"lyrics?|composer|arranger|producer|mixing|recording|mastering|written\s+by)"
        r"\s*[:：]",
        re.I | re.M,
    )
    cleaned = "\n".join(ln for ln in cleaned.split("\n") if not credit_re.match(ln))
    if len(cleaned.strip()) < 10:
        return "instrumental"

    cjk = sum(1 for ch in cleaned if 0x4E00 <= ord(ch) <= 0x9FFF or 0x3400 <= ord(ch) <= 0x4DBF)
    kana = sum(1 for ch in cleaned if 0x3040 <= ord(ch) <= 0x30FF)
    hangul = sum(1 for ch in cleaned if 0xAC00 <= ord(ch) <= 0xD7AF)
    latin = sum(1 for ch in cleaned if ("A" <= ch <= "Z") or ("a" <= ch <= "z"))
    total = cjk + kana + hangul + latin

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


# ---- main -------------------------------------------------------------------

def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", required=True, help="Path to NCM export JSON")
    ap.add_argument("--taste-db", default="../../data/taste.db")
    ap.add_argument("--state-db", default="../../data/state.db")
    args = ap.parse_args()

    t0 = time.time()

    json_path = Path(args.json).resolve()
    taste_path = Path(args.taste_db).resolve()
    state_path = Path(args.state_db).resolve()

    if not json_path.exists():
        print(f"[err] json not found: {json_path}", file=sys.stderr)
        return 2
    if not state_path.exists():
        print(f"[err] state.db not found: {state_path}", file=sys.stderr)
        return 2

    with json_path.open("r", encoding="utf-8") as f:
        data = json.load(f)

    tracks = data["tracks"]
    sources = data["sources"]
    liked = sources["liked"]
    weekly = sources["weekly"]
    alltime = sources["alltime"]
    fetched_at = data.get("meta", {}).get("fetched_at") or int(time.time() * 1000)

    # ---- taste.db: init schema + insert tracks ----
    taste_path.parent.mkdir(parents=True, exist_ok=True)
    tdb = sqlite3.connect(str(taste_path))
    try:
        tdb.executescript(TASTE_SCHEMA)
        tdb.execute("PRAGMA journal_mode=WAL")

        lang_counts: dict[str, int] = {}
        lyric_hit = 0
        rows = []
        for t in tracks:
            song_id = str(t["id"])
            lang = detect_language(t)
            lang_counts[lang] = lang_counts.get(lang, 0) + 1
            lyric = t.get("lyric") or None
            if lyric:
                lyric_hit += 1
            rows.append((
                song_id,
                t.get("name"),
                t.get("artist"),
                t.get("album"),
                t.get("duration_ms"),
                "[]",
                lang,
                t.get("year"),
                lyric,
                None,  # lyric_vec
                None,  # feat_vec
                fetched_at,
            ))
        tdb.executemany(
            "INSERT OR REPLACE INTO tracks "
            "(song_id, name, artist, album, duration_ms, tags, language, year, "
            " lyric, lyric_vec, feat_vec, fetched_at) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            rows,
        )
        tracks_written = len(rows)

        # imports table
        now_ms = int(time.time() * 1000)
        tdb.executemany(
            "INSERT INTO imports (source, done_at, song_count, notes) VALUES (?,?,?,?)",
            [
                ("netease_liked", now_ms, len(liked),
                 "liked playlist (add_time -> heart plays)"),
                ("netease_weekly", now_ms, len(weekly),
                 "last-week listening ranking -> finish plays @ now"),
                ("netease_alltime", now_ms, len(alltime),
                 "alltime listening ranking -> finish plays @ now-30d"),
                ("netease_tracks", now_ms, tracks_written,
                 "unique tracks with metadata"),
            ],
        )
        tdb.commit()
    finally:
        tdb.close()

    # ---- state.db: seed plays ----
    sdb = sqlite3.connect(str(state_path))
    try:
        now_ms = int(time.time() * 1000)
        old_ms = now_ms - 30 * 24 * 3600 * 1000  # ~30 days ago

        liked_rows = [
            (
                int(r["add_time"]),
                str(r["song_id"]),
                "heart",
                None,
                None,
                "seed",
                json.dumps({"kind": "liked"}, ensure_ascii=False),
            )
            for r in liked
        ]
        weekly_rows = [
            (
                now_ms,
                str(r["song_id"]),
                "finish",
                None,
                None,
                "seed",
                json.dumps(
                    {"kind": "weekly",
                     "play_count": r.get("play_count"),
                     "score": r.get("score")},
                    ensure_ascii=False,
                ),
            )
            for r in weekly
        ]
        alltime_rows = [
            (
                old_ms,
                str(r["song_id"]),
                "finish",
                None,
                None,
                "seed",
                json.dumps(
                    {"kind": "alltime",
                     "play_count": r.get("play_count"),
                     "score": r.get("score")},
                    ensure_ascii=False,
                ),
            )
            for r in alltime
        ]

        sdb.executemany(
            "INSERT INTO plays "
            "(ts, song_id, action, duration_played_ms, duration_total_ms, source, context_json) "
            "VALUES (?,?,?,?,?,?,?)",
            liked_rows + weekly_rows + alltime_rows,
        )
        sdb.commit()

        liked_n = len(liked_rows)
        weekly_n = len(weekly_rows)
        alltime_n = len(alltime_rows)
    finally:
        sdb.close()

    elapsed = time.time() - t0

    # ---- summary ----
    print("=" * 60)
    print(f"Phase B import done in {elapsed:.2f}s")
    print("=" * 60)
    print(f"taste.db tracks written: {tracks_written}")
    print(f"lyric non-empty: {lyric_hit} ({lyric_hit / tracks_written:.1%})")
    print("language distribution (GROUP BY):")
    for lang in sorted(lang_counts, key=lambda k: -lang_counts[k]):
        print(f"  {lang:12s} {lang_counts[lang]}")
    print(f"state.db plays written: {liked_n + weekly_n + alltime_n}")
    print(f"  heart  / seed / liked   : {liked_n}")
    print(f"  finish / seed / weekly  : {weekly_n}")
    print(f"  finish / seed / alltime : {alltime_n}")
    print("imports rows written: 4 (liked, weekly, alltime, tracks)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
