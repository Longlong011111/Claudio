"""V2.5.1: One-shot library expansion.

Pulls ~1000 new song_ids from three NCM sources (simi_artist 600,
daily_recommend 200, personal_fm 200) and inserts them into taste.db.tracks
with lang/era-only feat_vec (lyric_vec stays NULL until a future school-GPU
batch upgrades it; audio columns stay NULL — rank server's existing
_backfill_loop will fill them as the 30min worker rotates).

Run modes:
    python apps/taste/scripts/expand_library.py
    python apps/taste/scripts/expand_library.py --source simi_artist
    python apps/taste/scripts/expand_library.py --source daily --quota-daily 50

Re-running is safe: dedupe on tracks.song_id PK.
"""
from __future__ import annotations

import argparse
import json
import os
import sqlite3
import sys
import time
import urllib.request
from datetime import datetime
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))

from expand_lib import compute_feat_vec
from fix_language import classify as classify_language

ROOT = Path(__file__).resolve().parents[3]
DEFAULT_TASTE_DB = str(ROOT / "data" / "taste.db")
DEFAULT_NCM_BASE = "http://127.0.0.1:8080"
DEFAULT_RANK_BASE = "http://127.0.0.1:5179"
LOG_FILE = ROOT / "data" / "expand.log"

# Bypass system proxy (Clash/V2Ray): localhost via http_proxy returns 502.
_NO_PROXY_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def log(msg: str) -> None:
    ts = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    line = f"[{ts}] [expand] {msg}"
    try:
        LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
        with open(LOG_FILE, "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except OSError:
        pass
    print(line, flush=True)


def http_get_json(url: str, timeout: int = 15) -> dict | None:
    """GET JSON, bypassing any system HTTP proxy."""
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Claudio-expand/1.0"})
        with _NO_PROXY_OPENER.open(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception as err:
        log(f"GET {url} failed: {err}")
        return None


def fetch_lyric(song_id: str, ncm_base: str = DEFAULT_NCM_BASE) -> str:
    """Pull raw LRC text from the Node /api/lyric/:song_id endpoint."""
    data = http_get_json(f"{ncm_base}/api/lyric/{song_id}", timeout=10)
    if not data:
        return ""
    return data.get("raw_lrc") or data.get("lyric") or ""


def year_from_publish_time(publish_ms: int | None) -> int | None:
    if not publish_ms or publish_ms <= 0:
        return None
    try:
        return datetime.fromtimestamp(publish_ms / 1000).year
    except (OSError, OverflowError, ValueError):
        return None


def _exists_in_tracks(taste_db: str, song_id: str) -> bool:
    con = sqlite3.connect(taste_db)
    try:
        row = con.execute("SELECT 1 FROM tracks WHERE song_id = ?", (str(song_id),)).fetchone()
    finally:
        con.close()
    return row is not None


def _artists_of(song_record: dict) -> str:
    """Normalize the NCM artist field to a comma-joined string."""
    arr = song_record.get("ar") or song_record.get("artists") or []
    names = [a.get("name") for a in arr if isinstance(a, dict) and a.get("name")]
    return ", ".join(names)


def ingest_song(taste_db: str, ncm_base: str, song_record: dict) -> bool:
    """Insert one song into tracks. Returns False if it already exists or fails."""
    song_id = str(song_record.get("id") or "")
    if not song_id:
        log("skip: song_record missing id")
        return False
    if _exists_in_tracks(taste_db, song_id):
        return False

    name   = song_record.get("name") or ""
    artist = _artists_of(song_record)
    album_obj = song_record.get("al") or song_record.get("album") or {}
    album  = album_obj.get("name") or ""
    duration_ms = song_record.get("dt") or song_record.get("duration") or None
    year   = year_from_publish_time(album_obj.get("publishTime"))

    lyric_text = fetch_lyric(song_id, ncm_base) or ""
    language = classify_language(name, artist, lyric_text)

    vec = compute_feat_vec(language=language, year=year, lyric_vec=None)

    con = sqlite3.connect(taste_db)
    try:
        con.execute(
            """
            INSERT INTO tracks (
              song_id, name, artist, album, duration_ms,
              language, year, lyric, lyric_vec, feat_vec, fetched_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
            """,
            (song_id, name, artist, album, duration_ms,
             language, year, lyric_text, vec.tobytes(), int(time.time() * 1000)),
        )
        con.commit()
    except sqlite3.IntegrityError:
        # Race condition: another caller inserted between our exists check and now.
        return False
    finally:
        con.close()
    return True


def ping_rank_reload(rank_base: str = DEFAULT_RANK_BASE) -> None:
    """POST /reload so the rank server picks up the new rows."""
    try:
        req = urllib.request.Request(
            f"{rank_base}/reload",
            data=b"{}",
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with _NO_PROXY_OPENER.open(req, timeout=15) as resp:
            log(f"rank /reload: {resp.read().decode('utf-8')}")
    except Exception as err:
        log(f"rank /reload failed: {err}")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--taste-db", default=DEFAULT_TASTE_DB)
    ap.add_argument("--ncm-base", default=DEFAULT_NCM_BASE)
    ap.add_argument("--rank-base", default=DEFAULT_RANK_BASE)
    ap.add_argument("--source", choices=["all", "simi_artist", "daily", "personal_fm"], default="all")
    ap.add_argument("--quota-top", type=int, default=300)
    ap.add_argument("--quota-recent", type=int, default=300)
    ap.add_argument("--quota-daily", type=int, default=200)
    ap.add_argument("--quota-fm", type=int, default=200)
    args = ap.parse_args()

    log("=" * 70)
    log(f"expand_library starting (source={args.source})")
    log(f"taste_db={args.taste_db}  ncm_base={args.ncm_base}")
    log("=" * 70)

    total_added = 0

    # Per-source dispatch — fetchers added in tasks 8 and 9.
    if args.source in ("all", "simi_artist"):
        total_added += fetch_simi_artist_pool(
            args.taste_db, args.ncm_base, args.quota_top, args.quota_recent,
        )

    if args.source in ("all", "daily"):
        total_added += fetch_daily_recommend(
            args.taste_db, args.ncm_base, args.quota_daily,
        )

    if args.source in ("all", "personal_fm"):
        total_added += fetch_personal_fm(
            args.taste_db, args.ncm_base, args.quota_fm,
        )

    log(f"expand done: {total_added} new tracks added")
    if total_added > 0:
        ping_rank_reload(args.rank_base)
    return 0


# Stubs — real implementations land in tasks 8 and 9. Defined here so the CLI
# dispatch above is import-safe.
def fetch_simi_artist_pool(*args, **kwargs) -> int:
    log("fetch_simi_artist_pool: not yet implemented (Task 8)")
    return 0


def fetch_daily_recommend(*args, **kwargs) -> int:
    log("fetch_daily_recommend: not yet implemented (Task 9)")
    return 0


def fetch_personal_fm(*args, **kwargs) -> int:
    log("fetch_personal_fm: not yet implemented (Task 9)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
