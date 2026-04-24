"""Phase D: assemble feat_vec = [lang_onehot(10) | era_onehot(8) | lyric_embed(1024)].

Stored as little-endian float32 BLOB in taste.db.tracks.feat_vec
(1042 dims * 4 bytes = 4168 bytes per track).

Tag dimension was dropped: NCM exposes no genre/style tags on album or artist,
and BGE-M3 lyric embedding already captures most style signal. See the Phase D
probe findings in conversation history.

Tracks without lyric_vec (instrumental / cleaned-lyric < 10 chars) get zeros
in the lyric slice; their language one-hot (usually 'instrumental') keeps them
distinguishable.
"""

from __future__ import annotations

import argparse
import json
import sqlite3
from pathlib import Path

import numpy as np


LANG_VOCAB = [
    "zh", "en", "ja", "ko", "instrumental",
    "fr", "es", "de", "multi", "other",
]

# (name, year_lo_inclusive, year_hi_inclusive); None means unbounded on that side.
ERA_BUCKETS: list[tuple[str, int | None, int | None]] = [
    ("pre-1980",  None, 1979),
    ("1980s",     1980, 1989),
    ("1990s",     1990, 1999),
    ("2000s",     2000, 2009),
    ("2010-2014", 2010, 2014),
    ("2015-2019", 2015, 2019),
    ("2020-2022", 2020, 2022),
    ("2023+",     2023, None),
]
ERA_LABELS = [e[0] for e in ERA_BUCKETS]

LANG_DIM = len(LANG_VOCAB)
ERA_DIM = len(ERA_BUCKETS)
LYRIC_DIM = 1024
FEAT_DIM = LANG_DIM + ERA_DIM + LYRIC_DIM  # 10 + 8 + 1024 = 1042


def lang_index(lang: str | None) -> int | None:
    if not lang:
        return None
    if lang in LANG_VOCAB:
        return LANG_VOCAB.index(lang)
    return LANG_VOCAB.index("other")


def era_index(year: int | None) -> int | None:
    if year is None:
        return None
    for i, (_, lo, hi) in enumerate(ERA_BUCKETS):
        if (lo is None or year >= lo) and (hi is None or year <= hi):
            return i
    return None


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--taste-db", default="E:/Claudio/data/taste.db")
    ap.add_argument("--vocab-out",
                    default="E:/Claudio/data/cache/features/vocab.json")
    args = ap.parse_args()

    vocab_path = Path(args.vocab_out)
    vocab_path.parent.mkdir(parents=True, exist_ok=True)
    vocab_path.write_text(json.dumps({
        "languages": LANG_VOCAB,
        "eras": ERA_LABELS,
        "lang_dim": LANG_DIM,
        "era_dim": ERA_DIM,
        "lyric_dim": LYRIC_DIM,
        "feat_dim": FEAT_DIM,
        "layout": ["lang_onehot(10)", "era_onehot(8)", "lyric_embed(1024)"],
    }, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[build] wrote vocab  : {vocab_path}")

    con = sqlite3.connect(args.taste_db)
    con.row_factory = sqlite3.Row
    try:
        rows = con.execute(
            "SELECT song_id, language, year, lyric_vec FROM tracks"
        ).fetchall()
        print(f"[build] tracks       : {len(rows)}")

        stats = {
            "total":         len(rows),
            "lang_missing":  0,
            "lang_other":    0,
            "era_missing":   0,
            "lyric_missing": 0,
            "updated":       0,
        }

        with con:
            for r in rows:
                vec = np.zeros(FEAT_DIM, dtype=np.float32)

                li = lang_index(r["language"])
                if li is None:
                    stats["lang_missing"] += 1
                else:
                    vec[li] = 1.0
                    if r["language"] == "other":
                        stats["lang_other"] += 1

                ei = era_index(r["year"])
                if ei is None:
                    stats["era_missing"] += 1
                else:
                    vec[LANG_DIM + ei] = 1.0

                lyric_blob = r["lyric_vec"]
                if lyric_blob is None:
                    stats["lyric_missing"] += 1
                else:
                    lyric_arr = np.frombuffer(lyric_blob, dtype=np.float32)
                    if lyric_arr.shape[0] != LYRIC_DIM:
                        raise SystemExit(
                            f"[build] track {r['song_id']} lyric_vec has "
                            f"{lyric_arr.shape[0]} floats, expected {LYRIC_DIM}"
                        )
                    vec[LANG_DIM + ERA_DIM:] = lyric_arr

                # L2-normalize so cosine(profile, feat_vec) is bounded in [-1, 1].
                # Instrumental / no-lyric tracks (where the lyric slice is zeros)
                # naturally get more weight in the lang/era slice after normalization —
                # that's the only signal they have.
                n = np.linalg.norm(vec)
                if n > 0:
                    vec = vec / n

                con.execute(
                    "UPDATE tracks SET feat_vec = ? WHERE song_id = ?",
                    (vec.astype(np.float32).tobytes(), r["song_id"]),
                )
                stats["updated"] += 1
    finally:
        con.close()

    print("[build] stats:")
    for k, v in stats.items():
        print(f"  {k:<15}: {v}")

    con = sqlite3.connect(args.taste_db)
    try:
        n = con.execute(
            "SELECT COUNT(*) FROM tracks WHERE feat_vec IS NOT NULL"
        ).fetchone()[0]
        sample = con.execute(
            "SELECT length(feat_vec) FROM tracks WHERE feat_vec IS NOT NULL LIMIT 1"
        ).fetchone()
        sample_len = sample[0] if sample else None
    finally:
        con.close()
    print(f"[build] final counts : feat_vec not-null = {n}")
    print(f"[build] BLOB size    : {sample_len} bytes (expect {FEAT_DIM * 4})")


if __name__ == "__main__":
    main()
