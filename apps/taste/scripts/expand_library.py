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
import urllib.parse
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
    """Pull lyric text from the Node /api/lyric/:song_id endpoint.

    The route returns {hasLrc: bool, lyrics: [{ts_ms, text}, ...]} — we join the
    text lines into a single string. Legacy keys raw_lrc / lyric are also tried
    in case the route shape ever rolls back. Returns "" on any failure / no lyrics
    (classify_language then maps that to 'instrumental')."""
    data = http_get_json(f"{ncm_base}/api/lyric/{song_id}", timeout=10)
    if not data:
        return ""
    lyrics = data.get("lyrics")
    if isinstance(lyrics, list) and lyrics:
        return "\n".join(line.get("text", "") for line in lyrics if isinstance(line, dict))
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
    year   = year_from_publish_time(album_obj.get("publishTime") or song_record.get("publishTime"))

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
    ap.add_argument("--state-db", default=str(ROOT / "data" / "state.db"))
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
            args.taste_db,
            args.ncm_base,
            top_quota=args.quota_top,
            recent_quota=args.quota_recent,
            state_db=args.state_db,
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


def pick_seed_artists(taste_db: str, state_db: str | None, limit: int = 30) -> list[str]:
    """Return up to `limit` artist names, prioritized by 'most played' then 'most-represented in tracks'.

    Cold-start (sparse plays) is handled by falling back to tracks-table counts.
    """
    counts: dict[str, int] = {}

    # 1. Plays-driven counts (action='finish' only)
    if state_db:
        # SQLite's ATTACH DATABASE does NOT support `?` parameterization, so the
        # path is interpolated. Reject paths that could escape the quoted literal.
        if "'" in state_db or ";" in state_db:
            log(f"plays-based seed pick skipped: state_db path has unsafe chars: {state_db!r}")
        else:
            tcon = sqlite3.connect(taste_db)
            try:
                tcon.execute(f"ATTACH DATABASE '{state_db}' AS s")
                for artist, n in tcon.execute("""
                    SELECT t.artist, COUNT(*) AS n
                    FROM s.plays p JOIN tracks t ON t.song_id = p.song_id
                    WHERE p.action = 'finish' AND t.artist IS NOT NULL AND t.artist != ''
                    GROUP BY t.artist ORDER BY n DESC
                """):
                    counts[artist] = counts.get(artist, 0) + int(n) * 10  # weight plays heavier
            except sqlite3.OperationalError as err:
                log(f"plays-based seed pick failed (cold start ok): {err}")
            finally:
                tcon.close()

    # 2. Tracks-table fallback / boost
    tcon = sqlite3.connect(taste_db)
    for artist, n in tcon.execute("""
        SELECT artist, COUNT(*) AS n FROM tracks
        WHERE artist IS NOT NULL AND artist != ''
        GROUP BY artist ORDER BY n DESC LIMIT ?
    """, (limit * 2,)):
        # First-artist of comma-joined string is the primary
        primary = artist.split(",")[0].strip()
        counts[primary] = counts.get(primary, 0) + int(n)
    tcon.close()

    ranked = sorted(counts.items(), key=lambda kv: -kv[1])
    return [a for a, _ in ranked[:limit]]


def fetch_simi_artist_pool(
    taste_db: str,
    ncm_base: str,
    top_quota: int = 300,
    recent_quota: int = 300,
    state_db: str | None = None,
) -> int:
    """Ingest up to top_quota+recent_quota songs from similars of seed artists."""
    seeds = pick_seed_artists(taste_db, state_db, limit=30)
    if not seeds:
        log("fetch_simi_artist_pool: no seed artists found")
        return 0
    log(f"fetch_simi_artist_pool: {len(seeds)} seed artists, "
        f"quota top={top_quota} recent={recent_quota}")

    added = 0
    top_left = top_quota
    recent_left = recent_quota

    for seed_name in seeds:
        if top_left <= 0 and recent_left <= 0:
            break

        # 1. Resolve name → artistId
        sa = http_get_json(f"{ncm_base}/api/ncm/search_artist?keywords={urllib.parse.quote(seed_name)}")
        if not sa or not sa.get("artists"):
            log(f"  seed '{seed_name}': no artist id resolved, skip")
            continue
        seed_id = sa["artists"][0].get("id")
        if not seed_id:
            continue

        # 2. simi_artist
        sim = http_get_json(f"{ncm_base}/api/ncm/simi_artist?id={seed_id}&limit=10")
        sim_artists = (sim or {}).get("artists", [])
        log(f"  seed '{seed_name}' (id={seed_id}): {len(sim_artists)} similars")

        for simart in sim_artists:
            sim_id = simart.get("id")
            if not sim_id:
                continue

            # 3a. Top songs (if quota remaining)
            if top_left > 0:
                ts = http_get_json(f"{ncm_base}/api/ncm/artist_top_song?id={sim_id}&limit=5")
                for s in (ts or {}).get("songs", []):
                    if top_left <= 0:
                        break
                    if ingest_song(taste_db, ncm_base, s):
                        added += 1
                        top_left -= 1
                        if added % 20 == 0:
                            log(f"  +{added} (top_left={top_left}, recent_left={recent_left})")
                    time.sleep(1.0)

            # 3b. Recent songs (time-desc) (if quota remaining)
            if recent_left > 0:
                rs = http_get_json(f"{ncm_base}/api/ncm/artist_songs?id={sim_id}&limit=5")
                for s in (rs or {}).get("songs", []):
                    if recent_left <= 0:
                        break
                    if ingest_song(taste_db, ncm_base, s):
                        added += 1
                        recent_left -= 1
                        if added % 20 == 0:
                            log(f"  +{added} (top_left={top_left}, recent_left={recent_left})")
                    time.sleep(1.0)

    log(f"fetch_simi_artist_pool done: {added} added (top_remaining={top_left}, recent_remaining={recent_left})")
    return added


def fetch_daily_recommend(taste_db: str, ncm_base: str, quota: int = 200) -> int:
    """One call to /api/ncm/recommend_songs returns ~25 NCM-curated songs.

    Re-runs on subsequent days pull a fresh ~25; this script just ingests
    everything returned up to `quota`. NCM refreshes the list daily.
    """
    resp = http_get_json(f"{ncm_base}/api/ncm/recommend_songs", timeout=20)
    if not resp:
        log("fetch_daily_recommend: no response (likely not logged in)")
        return 0
    songs = resp.get("songs", [])
    log(f"fetch_daily_recommend: {len(songs)} songs returned, quota {quota}")
    added = 0
    for s in songs:
        if added >= quota:
            break
        if ingest_song(taste_db, ncm_base, s):
            added += 1
        time.sleep(1.0)
    log(f"fetch_daily_recommend done: {added} added")
    return added


def fetch_personal_fm(taste_db: str, ncm_base: str, quota: int = 200, max_calls: int = 60) -> int:
    """Stream personal_fm in a loop, ingesting unique songs until quota or budget hit.

    Each NCM call returns ~3-5 songs; budget caps to `max_calls` calls per run.
    Dedupe is handled by ingest_song's tracks.song_id PK check.
    """
    added = 0
    last_i = 0
    for i in range(max_calls):
        last_i = i
        if added >= quota:
            break
        resp = http_get_json(f"{ncm_base}/api/ncm/personal_fm", timeout=20)
        if not resp:
            log(f"fetch_personal_fm: call #{i+1} returned None (likely not logged in)")
            break
        songs = resp.get("songs", [])
        if not songs:
            log(f"fetch_personal_fm: call #{i+1} returned empty list, stopping")
            break
        for s in songs:
            if added >= quota:
                break
            if ingest_song(taste_db, ncm_base, s):
                added += 1
                if added % 10 == 0:
                    log(f"  fm +{added} (call #{i+1})")
        time.sleep(1.0)
    log(f"fetch_personal_fm done: {added} added across {last_i + 1} calls")
    return added


if __name__ == "__main__":
    sys.exit(main())
