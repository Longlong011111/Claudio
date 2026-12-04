"""V2.5: one-shot backfill of audio features for tracks lacking them.

Walks tracks WHERE bpm IS NULL, resolves each NCM URL, downloads mp3, runs
extract_features, and UPDATEs the row. Re-runnable — picks up where it left off.

Failed tracks are marked bpm=-1 (sentinel) so subsequent runs skip them.
"""
from __future__ import annotations

import argparse
import json
import os
import sqlite3
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from audio_features import AnalysisFailed, extract_features

_DEFAULT_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36"
)

# Bypass system proxy (Clash/VPN at 127.0.0.1:7897 etc). Localhost calls die
# through HTTP proxies (502), and NCM CDN works fine direct from Chinese ISPs.
_NO_PROXY_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _open_with_ua(url: str, timeout: int):
    req = urllib.request.Request(url, headers={"User-Agent": _DEFAULT_UA})
    return _NO_PROXY_OPENER.open(req, timeout=timeout)


def resolve_ncm_url(song_id: str, ncm_base: str = "http://127.0.0.1:8080") -> str | None:
    """Hit the Node /api/ncm/song-url endpoint to get a fresh NCM mp3 URL.

    Returns None if the song has no playable URL (region-locked etc).
    """
    url = f"{ncm_base}/api/ncm/song-url?id={song_id}"
    try:
        with _open_with_ua(url, 10) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            return data.get("url")
    except Exception:
        return None


def download_to_temp(url: str, dest: str) -> None:
    """Stream the mp3 to dest."""
    with _open_with_ua(url, 30) as resp, open(dest, "wb") as f:
        while True:
            chunk = resp.read(8192)
            if not chunk:
                break
            f.write(chunk)


def backfill_one_pass(taste_db: str, ncm_base: str, limit: int = 5) -> int:
    """Process up to `limit` tracks with NULL bpm. Returns count done."""
    con = sqlite3.connect(taste_db)
    try:
        rows = con.execute(
            "SELECT song_id FROM tracks WHERE bpm IS NULL LIMIT ?", (limit,)
        ).fetchall()
    finally:
        con.close()

    done = 0
    for (song_id,) in rows:
        url = resolve_ncm_url(song_id, ncm_base)
        if not url:
            _mark_failed(taste_db, song_id)
            print(f"[backfill] {song_id}: no URL", file=sys.stderr)
            continue
        with tempfile.NamedTemporaryFile(suffix=".mp3", delete=False) as tmp:
            tmp_path = tmp.name
        succeeded = False
        try:
            download_to_temp(url, tmp_path)
            features = extract_features(tmp_path)
            _persist(taste_db, song_id, features)
            done += 1
            succeeded = True
            print(f"[backfill] {song_id}: bpm={features['bpm']:.1f} key={features['music_key']}", file=sys.stderr)
        except AnalysisFailed as err:
            _mark_failed(taste_db, song_id)
            print(f"[backfill] {song_id}: analysis failed ({err})", file=sys.stderr)
        except Exception as err:
            _mark_failed(taste_db, song_id)
            print(f"[backfill] {song_id}: failed ({err})", file=sys.stderr)
        finally:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
        if succeeded:
            time.sleep(2)  # rate-limit NCM only when we actually hit it
    return done


def _persist(taste_db: str, song_id: str, features: dict) -> None:
    con = sqlite3.connect(taste_db)
    try:
        con.execute(
            "UPDATE tracks SET bpm=?, music_key=?, energy_curve=?, "
            "outro_start_ms=?, outro_duration_ms=? WHERE song_id=?",
            (
                features["bpm"],
                features["music_key"],
                features["energy_curve"].tobytes(),
                features["outro_start_ms"],
                features["outro_duration_ms"],
                song_id,
            ),
        )
        con.commit()
    finally:
        con.close()


def _mark_failed(taste_db: str, song_id: str) -> None:
    con = sqlite3.connect(taste_db)
    try:
        con.execute("UPDATE tracks SET bpm=-1 WHERE song_id=?", (song_id,))
        con.commit()
    finally:
        con.close()


def _count_pending(taste_db: str) -> int:
    con = sqlite3.connect(taste_db)
    try:
        return con.execute("SELECT count(*) FROM tracks WHERE bpm IS NULL").fetchone()[0]
    finally:
        con.close()


def main() -> None:
    repo_root = Path(__file__).resolve().parents[3]
    ap = argparse.ArgumentParser()
    ap.add_argument("--taste-db", default=str(repo_root / "data" / "taste.db"))
    ap.add_argument("--ncm-base", default="http://127.0.0.1:8080")
    ap.add_argument("--limit", type=int, default=10_000)
    args = ap.parse_args()

    pending = _count_pending(args.taste_db)
    print(f"[backfill] starting with {pending} tracks to analyze", file=sys.stderr)

    total_ok = 0
    attempts = 0
    while True:
        if attempts >= args.limit:
            break
        n_ok = backfill_one_pass(args.taste_db, args.ncm_base, limit=5)
        total_ok += n_ok
        new_pending = _count_pending(args.taste_db)
        # Termination: nothing changed (no NULL rows left, or batch couldn't
        # even fetch rows). If pending decreased by 0, we're done.
        if new_pending >= pending:
            # No progress made — either table empty or something weird happened.
            break
        attempts += (pending - new_pending)
        pending = new_pending
    print(
        f"[backfill] done, {total_ok} tracks successfully processed, "
        f"{pending} still NULL (transient failures, will retry on next run)",
        file=sys.stderr,
    )


if __name__ == "__main__":
    main()
