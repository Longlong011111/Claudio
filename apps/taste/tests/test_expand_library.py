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


def test_missing_publishtime_yields_null_year(taste_db):
    record = {"id": 444, "name": "X", "ar": [{"name": "Y"}], "al": {"publishTime": 0}, "dt": 100000}
    with patch.object(el, "fetch_lyric", return_value=""):
        el.ingest_song(taste_db, ncm_base="http://x", song_record=record)
    con = sqlite3.connect(taste_db)
    year = con.execute("SELECT year FROM tracks WHERE song_id='444'").fetchone()[0]
    con.close()
    assert year is None
