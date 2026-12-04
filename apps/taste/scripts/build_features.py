"""Phase D: assemble feat_vec = [lang_onehot(10) | era_onehot(8) | lyric_embed(1024)].

Stored as little-endian float32 BLOB in taste.db.tracks.feat_vec
(1042 dims * 4 bytes = 4168 bytes per track).

Logic moved to expand_lib.compute_feat_vec so the expand_library.py script
can reuse it for new tracks (lyric_vec=NULL → lyric slice zero).
"""

from __future__ import annotations

import argparse
import json
import sqlite3
from pathlib import Path

import numpy as np

from expand_lib import (
    LANG_VOCAB, ERA_LABELS,
    LANG_DIM, ERA_DIM, LYRIC_DIM, FEAT_DIM,
    compute_feat_vec,
)


def main() -> None:
    repo_root = Path(__file__).resolve().parents[3]
    ap = argparse.ArgumentParser()
    ap.add_argument("--taste-db", default=str(repo_root / "data" / "taste.db"))
    ap.add_argument("--vocab-out",
                    default=str(repo_root / "data" / "cache" / "features" / "vocab.json"))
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
                lyric_blob = r["lyric_vec"]
                if lyric_blob is None:
                    lyric_arr = None
                    stats["lyric_missing"] += 1
                else:
                    lyric_arr = np.frombuffer(lyric_blob, dtype=np.float32)

                vec = compute_feat_vec(
                    language=r["language"],
                    year=r["year"],
                    lyric_vec=lyric_arr,
                )

                # Maintain the same stats counters for the printout
                if not r["language"]:
                    stats["lang_missing"] += 1
                elif r["language"] == "other":
                    stats["lang_other"] += 1
                if r["year"] is None:
                    stats["era_missing"] += 1

                con.execute(
                    "UPDATE tracks SET feat_vec = ? WHERE song_id = ?",
                    (vec.tobytes(), r["song_id"]),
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
