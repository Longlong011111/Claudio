"""Phase E: aggregate plays into a single user-taste profile vector.

Reads state.db.plays (action, ts, song_id), joins with taste.db.tracks.feat_vec,
then writes taste.db.profile row id=1 with:

  vec           - L2-normalized 1042-dim float32 BLOB (same layout as feat_vec)
  tag_weights   - JSON {"lang": {...}, "era": {...}} weighted play counts
  sample_count  - number of plays that contributed a non-zero weight
  updated_at    - epoch ms

Formula:
  profile_raw = sum over plays of: event_weight * time_decay * feat_vec(song)
  profile     = profile_raw / ||profile_raw||_2   (skip normalization if ~0)

event_weight:  heart=2.5, finish=1.0, start=0.1, skip=-1.0, else=0
time_decay  :  0.5 ** (age_days / 30)   (30-day half-life)
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import time
from collections import defaultdict
from pathlib import Path

import numpy as np


EVENT_WEIGHTS = {
    "heart":  2.5,
    "finish": 1.0,
    "start":  0.1,
    "skip":  -1.0,
}
HALF_LIFE_DAYS = 30.0
HALF_LIFE_MS = HALF_LIFE_DAYS * 86_400_000.0

# Must match build_features.py layout.
LANG_VOCAB = [
    "zh", "en", "ja", "ko", "instrumental",
    "fr", "es", "de", "multi", "other",
]
ERA_LABELS = [
    "pre-1980", "1980s", "1990s", "2000s",
    "2010-2014", "2015-2019", "2020-2022", "2023+",
]
LANG_DIM = len(LANG_VOCAB)
ERA_DIM = len(ERA_LABELS)
LYRIC_DIM = 1024
FEAT_DIM = LANG_DIM + ERA_DIM + LYRIC_DIM


def build_profile(taste_db: str, state_db: str,
                  profile_id: int = 0, now_ms: int | None = None,
                  verbose: bool = True) -> dict:
    """Rebuild the taste profile from state.db plays + taste.db feat_vecs.

    Returns a stats dict with sample_count, tag_weights, and L2 norm.
    Callable from apps/taste/server.py for hot rebuilds (no subprocess).
    """
    if now_ms is None:
        now_ms = int(time.time() * 1000)

    def _log(msg: str) -> None:
        if verbose:
            print(msg)

    tcon = sqlite3.connect(taste_db)
    scon = sqlite3.connect(state_db)
    try:
        # Load feat_vec for every track that has one (should be all 1142).
        feat_by_sid: dict[str, np.ndarray] = {}
        lang_by_sid: dict[str, str] = {}
        for row in tcon.execute(
            "SELECT song_id, language, year, feat_vec FROM tracks "
            "WHERE feat_vec IS NOT NULL"
        ):
            sid, lang, year, blob = row
            feat_by_sid[str(sid)] = np.frombuffer(blob, dtype=np.float32)
            lang_by_sid[str(sid)] = lang
        _log(f"[profile] tracks with feat_vec: {len(feat_by_sid)}")

        # Pull every play.
        plays = scon.execute(
            "SELECT action, ts, song_id, source FROM plays"
        ).fetchall()
        _log(f"[profile] plays total         : {len(plays)}")

        accum = np.zeros(FEAT_DIM, dtype=np.float64)  # float64 to avoid fp drift
        sample_count = 0
        lang_w: dict[str, float] = defaultdict(float)
        era_w: dict[str, float] = defaultdict(float)
        by_action: dict[str, int] = defaultdict(int)
        unmatched = 0

        for action, ts, song_id, source in plays:
            ew = EVENT_WEIGHTS.get(action, 0.0)
            if ew == 0.0:
                continue
            vec = feat_by_sid.get(str(song_id))
            if vec is None:
                unmatched += 1
                continue

            age_ms = max(0, now_ms - int(ts))
            decay = 0.5 ** (age_ms / HALF_LIFE_MS)
            w = ew * decay

            accum += w * vec.astype(np.float64)
            sample_count += 1
            by_action[action] += 1

            # split the weighted vote across the lang/era one-hot slots
            # (use abs(w) so negative skips register as genre signal too)
            lang_slice = vec[:LANG_DIM]
            era_slice = vec[LANG_DIM:LANG_DIM + ERA_DIM]
            li = int(np.argmax(lang_slice)) if lang_slice.max() > 0 else None
            if li is not None:
                lang_w[LANG_VOCAB[li]] += w
            if era_slice.max() > 0:
                ei = int(np.argmax(era_slice))
                era_w[ERA_LABELS[ei]] += w

        _log(f"[profile] plays contributing  : {sample_count}")
        _log(f"[profile] by_action           : {dict(by_action)}")
        if unmatched:
            _log(f"[profile] plays w/ no feat_vec: {unmatched} (ignored)")

        norm = float(np.linalg.norm(accum))
        _log(f"[profile] raw L2 norm         : {norm:.4f}")
        if norm < 1e-8:
            _log("[profile] WARN: profile near-zero; storing unnormalized zeros")
            final = np.zeros(FEAT_DIM, dtype=np.float32)
        else:
            final = (accum / norm).astype(np.float32)

        tag_weights = {
            "lang": {k: round(v, 4) for k, v in sorted(lang_w.items(), key=lambda x: -x[1])},
            "era":  {k: round(v, 4) for k, v in sorted(era_w.items(),  key=lambda x: -x[1])},
            "half_life_days": HALF_LIFE_DAYS,
            "event_weights": EVENT_WEIGHTS,
        }

        with tcon:
            tcon.execute(
                "INSERT OR REPLACE INTO profile "
                "(id, vec, tag_weights, sample_count, updated_at) "
                "VALUES (?, ?, ?, ?, ?)",
                (
                    profile_id,
                    final.tobytes(),
                    json.dumps(tag_weights, ensure_ascii=False),
                    sample_count,
                    now_ms,
                ),
            )
        _log(f"[profile] wrote profile id={profile_id}")
        if verbose:
            _log("[profile] lang weights (top 5):")
            for k, v in list(tag_weights["lang"].items())[:5]:
                _log(f"    {k:<14}: {v:+.4f}")
            _log("[profile] era  weights (top 5):")
            for k, v in list(tag_weights["era"].items())[:5]:
                _log(f"    {k:<14}: {v:+.4f}")

        return {
            "sample_count": sample_count,
            "by_action": dict(by_action),
            "unmatched": unmatched,
            "raw_norm": norm,
            "updated_at": now_ms,
            "tag_weights": tag_weights,
        }
    finally:
        tcon.close()
        scon.close()


def main() -> None:
    repo_root = Path(__file__).resolve().parents[3]
    ap = argparse.ArgumentParser()
    ap.add_argument("--taste-db", default=str(repo_root / "data" / "taste.db"))
    ap.add_argument("--state-db", default=str(repo_root / "data" / "state.db"))
    ap.add_argument("--profile-id", type=int, default=0)
    ap.add_argument("--now-ms", type=int, default=None,
                    help="override current epoch ms (for reproducible runs)")
    args = ap.parse_args()
    build_profile(
        taste_db=args.taste_db,
        state_db=args.state_db,
        profile_id=args.profile_id,
        now_ms=args.now_ms,
        verbose=True,
    )


if __name__ == "__main__":
    main()
