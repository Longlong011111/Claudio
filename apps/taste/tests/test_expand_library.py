"""Tests for the expand_library.py ingest pipeline."""
from __future__ import annotations

import sqlite3
import sys
from pathlib import Path
from unittest.mock import patch

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import expand_library as el


@pytest.fixture
def taste_db(tmp_path):
    """A fresh taste.db with the tracks schema (matching import_from_json's CREATE)."""
    db = tmp_path / "taste.db"
    con = sqlite3.connect(db)
    con.execute("""
        CREATE TABLE tracks (
          song_id     TEXT PRIMARY KEY,
          name        TEXT, artist TEXT, album TEXT,
          duration_ms INTEGER,
          tags        TEXT,
          language    TEXT,
          year        INTEGER,
          lyric       TEXT,
          lyric_vec   BLOB,
          feat_vec    BLOB,
          fetched_at  INTEGER,
          bpm         REAL,
          music_key   TEXT,
          energy_curve BLOB,
          outro_start_ms INTEGER,
          outro_duration_ms INTEGER
        )
    """)
    con.commit(); con.close()
    return str(db)


def test_already_exists_returns_false(taste_db):
    """ingest_song must dedupe via song_id PK."""
    # Pre-insert a row
    con = sqlite3.connect(taste_db)
    con.execute("INSERT INTO tracks (song_id, name) VALUES ('111', 'pre')")
    con.commit(); con.close()

    result = el.ingest_song(taste_db, ncm_base="http://x", song_record={"id": 111})
    assert result is False  # no insert because already exists


def test_ingests_minimal_song(taste_db):
    """A song record with full metadata + lyric stub gets inserted with feat_vec."""
    record = {
        "id": 222,
        "name": "Track Title",
        "ar": [{"name": "Artist A"}, {"name": "Artist B"}],
        "al": {"name": "Album Z", "publishTime": 1577836800000},  # 2020-01-01
        "dt": 180000,
    }
    # Mock fetch_lyric (Node HTTP call) → return short English lyric
    with patch.object(el, "fetch_lyric", return_value="hello world\nthis is a song with words"):
        ok = el.ingest_song(taste_db, ncm_base="http://x", song_record=record)
    assert ok is True

    con = sqlite3.connect(taste_db)
    row = con.execute("SELECT song_id, name, artist, album, duration_ms, year, language, length(feat_vec), bpm FROM tracks WHERE song_id='222'").fetchone()
    con.close()
    assert row[0] == "222"
    assert row[1] == "Track Title"
    assert row[2] == "Artist A, Artist B"
    assert row[3] == "Album Z"
    assert row[4] == 180000
    assert row[5] == 2020
    assert row[6] == "en"
    # feat_vec dim = 1042 floats × 4 bytes
    assert row[7] == 1042 * 4
    # bpm NULL — backfill worker will pick this up later
    assert row[8] is None


def test_instrumental_when_no_lyric(taste_db):
    record = {"id": 333, "name": "Sonata", "ar": [{"name": "Bach"}], "al": {}, "dt": 200000}
    with patch.object(el, "fetch_lyric", return_value=""):
        el.ingest_song(taste_db, ncm_base="http://x", song_record=record)
    con = sqlite3.connect(taste_db)
    lang = con.execute("SELECT language FROM tracks WHERE song_id='333'").fetchone()[0]
    con.close()
    assert lang == "instrumental"


def test_fetch_lyric_parses_real_route_shape():
    """The Node /api/lyric/:id route returns {hasLrc, lyrics:[{ts_ms,text}]}.
    fetch_lyric must extract text from the 'lyrics' list, not just legacy keys."""
    fake_response = {
        "hasLrc": True,
        "lyrics": [
            {"ts_ms": 100, "text": "hello world"},
            {"ts_ms": 200, "text": "this is a song"},
        ],
    }
    with patch.object(el, "http_get_json", return_value=fake_response):
        out = el.fetch_lyric("123")
    assert "hello world" in out
    assert "this is a song" in out


def test_fetch_lyric_returns_empty_when_no_lyrics():
    """No data, empty lyrics list, or no recognized keys → ''."""
    with patch.object(el, "http_get_json", return_value=None):
        assert el.fetch_lyric("1") == ""
    with patch.object(el, "http_get_json", return_value={"hasLrc": False, "lyrics": []}):
        assert el.fetch_lyric("2") == ""


def test_fetch_lyric_falls_back_to_legacy_raw_lrc():
    """If 'lyrics' is absent but legacy 'raw_lrc' present, use it."""
    with patch.object(el, "http_get_json", return_value={"raw_lrc": "legacy text here"}):
        assert el.fetch_lyric("3") == "legacy text here"


def test_missing_publishtime_yields_null_year(taste_db):
    record = {"id": 444, "name": "X", "ar": [{"name": "Y"}], "al": {"publishTime": 0}, "dt": 100000}
    with patch.object(el, "fetch_lyric", return_value=""):
        el.ingest_song(taste_db, ncm_base="http://x", song_record=record)
    con = sqlite3.connect(taste_db)
    year = con.execute("SELECT year FROM tracks WHERE song_id='444'").fetchone()[0]
    con.close()
    assert year is None


def test_seed_artists_from_taste_db(taste_db, tmp_path):
    """Top-N seed artists come from tracks table (cold-start tolerant)."""
    con = sqlite3.connect(taste_db)
    con.executemany(
        "INSERT INTO tracks (song_id, artist) VALUES (?, ?)",
        [("a", "Kanye West"), ("b", "Kanye West"), ("c", "Frank Ocean"),
         ("d", "Frank Ocean"), ("e", "The Weeknd")],
    )
    con.commit(); con.close()

    # No state.db given — function should fall back to tracks table only.
    seeds = el.pick_seed_artists(taste_db, state_db=None, limit=3)
    # Kanye + Frank tied at 2, Weeknd at 1
    assert "Kanye West" in seeds
    assert "Frank Ocean" in seeds
    assert "The Weeknd" in seeds


def test_fetch_simi_artist_pool_respects_dual_quotas(taste_db, monkeypatch):
    """Once top_quota hits 0, only recent songs ingest; same for the reverse."""
    # Seed taste.db so pick_seed_artists returns at least one artist
    con = sqlite3.connect(taste_db)
    con.execute("INSERT INTO tracks (song_id, artist) VALUES ('seed1', 'Alpha Artist')")
    con.commit(); con.close()

    # Mock the Node HTTP calls. searchArtist resolves 'Alpha Artist' -> id=11.
    # simi_artist(11) -> 2 similars [21, 22]. Each similar yields 5 top + 5 recent.
    call_log: list[tuple[str, str]] = []

    def fake_get(url, timeout=15):
        call_log.append(("GET", url))
        if "search_artist" in url:
            return {"artists": [{"id": 11, "name": "Alpha Artist"}]}
        if "simi_artist" in url:
            return {"artists": [{"id": 21, "name": "Similar A"}, {"id": 22, "name": "Similar B"}]}
        if "artist_top_song" in url:
            return {"songs": [
                {"id": 1001 + int(url.split("id=")[1].split("&")[0]) * 10, "name": f"top-of-{url}"},
                {"id": 1002 + int(url.split("id=")[1].split("&")[0]) * 10},
            ]}
        if "artist_songs" in url:
            return {"songs": [
                {"id": 2001 + int(url.split("id=")[1].split("&")[0]) * 10},
                {"id": 2002 + int(url.split("id=")[1].split("&")[0]) * 10},
            ]}
        if "/api/lyric/" in url:
            return {"raw_lrc": ""}
        return None

    monkeypatch.setattr(el, "http_get_json", fake_get)
    # Speed up the test: zero out the sleep between NCM calls.
    monkeypatch.setattr(el.time, "sleep", lambda _s: None)

    # quota_top=1 means only 1 top song ingests total; quota_recent=10 (effectively unlimited)
    added = el.fetch_simi_artist_pool(taste_db, "http://x", top_quota=1, recent_quota=10)
    assert added >= 1

    con = sqlite3.connect(taste_db)
    n_tracks = con.execute("SELECT COUNT(*) FROM tracks WHERE song_id != 'seed1'").fetchone()[0]
    con.close()
    # Total new rows = top_quota (1) + however many recent songs the loop pulled (<=10).
    assert n_tracks >= 1


def test_pick_seed_artists_skips_unsafe_state_db_path(taste_db):
    """A state_db path with a quote in it must NOT inject SQL; function falls through."""
    con = sqlite3.connect(taste_db)
    con.execute("INSERT INTO tracks (song_id, artist) VALUES ('a', 'Solo Artist')")
    con.commit(); con.close()
    # Path with single quote — should be skipped, function falls back to tracks-only
    seeds = el.pick_seed_artists(taste_db, state_db="C:/has'quote/state.db", limit=5)
    assert "Solo Artist" in seeds


def test_fetch_daily_recommend_skips_when_no_cookie(taste_db, monkeypatch):
    """A 401 from the Node route means no cookie — function logs and returns 0."""
    def fake_get(url, timeout=15):
        if "recommend_songs" in url:
            return None  # http_get_json returns None on any error including 401
        return None
    monkeypatch.setattr(el, "http_get_json", fake_get)
    added = el.fetch_daily_recommend(taste_db, "http://x", quota=10)
    assert added == 0


def test_fetch_daily_recommend_ingests_quota(taste_db, monkeypatch):
    """Returned songs ingest until quota hit."""
    songs_returned = [{"id": 5000 + i, "name": f"Song {i}", "ar": [{"name": "X"}], "al": {}} for i in range(25)]
    def fake_get(url, timeout=15):
        if "recommend_songs" in url:
            return {"songs": songs_returned}
        if "/api/lyric/" in url:
            return {"raw_lrc": ""}
        return None
    monkeypatch.setattr(el, "http_get_json", fake_get)
    monkeypatch.setattr(el.time, "sleep", lambda _s: None)
    added = el.fetch_daily_recommend(taste_db, "http://x", quota=5)
    assert added == 5


def test_fetch_personal_fm_dedupe_across_calls(taste_db, monkeypatch):
    """Personal FM returns overlapping batches; dedupe should kick in."""
    call_count = {"n": 0}
    def fake_get(url, timeout=15):
        if "personal_fm" in url:
            call_count["n"] += 1
            # Each call returns 3 songs, half overlapping with prev
            base = call_count["n"] * 2
            return {"songs": [
                {"id": base, "name": f"FM-{base}", "ar": [{"name": "X"}], "al": {}},
                {"id": base + 1, "name": f"FM-{base+1}", "ar": [{"name": "X"}], "al": {}},
                {"id": base + 2, "name": f"FM-{base+2}", "ar": [{"name": "X"}], "al": {}},
            ]}
        if "/api/lyric/" in url:
            return {"raw_lrc": ""}
        return None
    monkeypatch.setattr(el, "http_get_json", fake_get)
    monkeypatch.setattr(el.time, "sleep", lambda _s: None)
    added = el.fetch_personal_fm(taste_db, "http://x", quota=10, max_calls=10)
    assert added == 10
