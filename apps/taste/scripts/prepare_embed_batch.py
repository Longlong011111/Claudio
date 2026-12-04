"""Prepare a JSONL batch of cleaned lyrics for BGE-M3 embedding (Phase C).

Reads all tracks with non-empty `lyric`, strips LRC timestamps / [ti:...] tags /
Chinese + English credit lines (same regex as `fix_language.py`), skips rows
whose cleaned text is < 10 chars, truncates to 8000 chars, and writes one JSON
object per line:

    {"song_id": "...", "name": "...", "artist": "...", "text": "..."}
"""

from __future__ import annotations

import argparse
import json
import re
import sqlite3
from pathlib import Path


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
    # collapse runs of blank lines so the embedding sees less padding
    cleaned = "\n".join(ln.strip() for ln in lines if ln.strip())
    return cleaned


def main() -> None:
    repo_root = Path(__file__).resolve().parents[3]
    ap = argparse.ArgumentParser()
    ap.add_argument("--taste-db", default=str(repo_root / "data" / "taste.db"))
    ap.add_argument("--output",  default=str(repo_root / "data" / "import" / "lyrics-batch.jsonl"))
    ap.add_argument("--min-chars", type=int, default=10)
    ap.add_argument("--max-chars", type=int, default=8000)
    args = ap.parse_args()

    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    con = sqlite3.connect(args.taste_db)
    con.row_factory = sqlite3.Row
    rows = con.execute(
        "SELECT song_id, name, artist, lyric FROM tracks "
        "WHERE lyric IS NOT NULL AND length(lyric) > 0"
    ).fetchall()
    con.close()

    written = 0
    skipped = 0
    with out_path.open("w", encoding="utf-8") as f:
        for r in rows:
            cleaned = clean_lyric(r["lyric"] or "")
            if len(cleaned) < args.min_chars:
                skipped += 1
                continue
            if len(cleaned) > args.max_chars:
                cleaned = cleaned[:args.max_chars]
            f.write(json.dumps({
                "song_id": r["song_id"],
                "name":    r["name"] or "",
                "artist":  r["artist"] or "",
                "text":    cleaned,
            }, ensure_ascii=False) + "\n")
            written += 1

    print(f"[prepare] candidate rows     : {len(rows)}")
    print(f"[prepare] written JSONL rows : {written}")
    print(f"[prepare] skipped (too short): {skipped}")
    print(f"[prepare] output             : {out_path}")


if __name__ == "__main__":
    main()
