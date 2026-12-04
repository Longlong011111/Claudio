"""Write NPZ-format lyric embeddings back into `taste.db.tracks.lyric_vec`.

Input NPZ must contain:
  - song_ids: object / str array, shape [N]
  - vectors : float32 array, shape [N, D]

Each vector is stored as a raw little-endian float32 BLOB (D * 4 bytes).
"""

from __future__ import annotations

import argparse
import sqlite3
from pathlib import Path

import numpy as np


def main() -> None:
    repo_root = Path(__file__).resolve().parents[3]
    ap = argparse.ArgumentParser()
    ap.add_argument("--taste-db", default=str(repo_root / "data" / "taste.db"))
    ap.add_argument("--input",    default=str(repo_root / "data" / "import" / "vectors.npz"))
    args = ap.parse_args()

    in_path = Path(args.input)
    if not in_path.exists():
        raise SystemExit(f"[load] input not found: {in_path}")

    data = np.load(str(in_path), allow_pickle=True)
    song_ids = data["song_ids"]
    vectors = data["vectors"]
    if vectors.dtype != np.float32:
        vectors = vectors.astype(np.float32)

    print(f"[load] npz rows  : {len(song_ids)}")
    print(f"[load] vec shape : {vectors.shape}  dtype={vectors.dtype}")
    print(f"[load] blob bytes: {vectors.shape[1] * 4}")

    con = sqlite3.connect(args.taste_db)
    updated = 0
    missing: list[str] = []
    try:
        with con:
            for sid, vec in zip(song_ids, vectors):
                sid_s = str(sid)
                blob = vec.astype(np.float32).tobytes()
                cur = con.execute(
                    "UPDATE tracks SET lyric_vec = ? WHERE song_id = ?",
                    (blob, sid_s),
                )
                if cur.rowcount == 0:
                    missing.append(sid_s)
                else:
                    updated += cur.rowcount
        total_with_vec = con.execute(
            "SELECT COUNT(*) FROM tracks WHERE lyric_vec IS NOT NULL"
        ).fetchone()[0]
        sample_len = con.execute(
            "SELECT length(lyric_vec) FROM tracks WHERE lyric_vec IS NOT NULL LIMIT 1"
        ).fetchone()
        sample_len = sample_len[0] if sample_len else None
    finally:
        con.close()

    print(f"[load] updated rows             : {updated}")
    print(f"[load] song_ids not in tracks   : {len(missing)}")
    if missing[:5]:
        print(f"[load] missing sample (<=5)     : {missing[:5]}")
    print(f"[load] tracks with lyric_vec    : {total_with_vec}")
    print(f"[load] sample BLOB length       : {sample_len}")


if __name__ == "__main__":
    main()
