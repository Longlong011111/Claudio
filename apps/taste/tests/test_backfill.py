"""Tests for the one-shot backfill CLI."""
from __future__ import annotations

import sqlite3
import sys
from pathlib import Path
from unittest.mock import patch

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

from backfill_audio_features import backfill_one_pass


def _setup_taste(db_path: Path) -> None:
    con = sqlite3.connect(db_path)
    con.executescript(
        """
        CREATE TABLE tracks (
          song_id TEXT PRIMARY KEY,
          name TEXT, artist TEXT, language TEXT, year INTEGER,
          feat_vec BLOB,
          bpm REAL, music_key TEXT,
          energy_curve BLOB,
          outro_start_ms INTEGER, outro_duration_ms INTEGER
        );
        INSERT INTO tracks (song_id, name) VALUES ('1', 'one');
        INSERT INTO tracks (song_id, name) VALUES ('2', 'two');
        INSERT INTO tracks (song_id, name, bpm) VALUES ('3', 'three', 122.0);
        """
    )
    con.commit()
    con.close()


def _fake_features():
    return {
        "bpm": 122.5,
        "music_key": "8B",
        "energy_curve": np.zeros(30, dtype=np.float32),
        "outro_start_ms": 24_000,
        "outro_duration_ms": 6_000,
    }


def test_backfill_processes_only_null_bpm(tmp_path):
    db = tmp_path / "taste.db"
    _setup_taste(db)

    def fake_resolve_url(_song_id, *_a, **_k):
        return f"http://fake/{_song_id}.mp3"

    def fake_download(_url, dest):
        Path(dest).write_bytes(b"")

    with patch("backfill_audio_features.resolve_ncm_url", side_effect=fake_resolve_url), \
         patch("backfill_audio_features.download_to_temp", side_effect=fake_download), \
         patch("backfill_audio_features.extract_features", return_value=_fake_features()), \
         patch("backfill_audio_features.time.sleep"):
        n_done = backfill_one_pass(str(db), ncm_base="http://fake", limit=10)

    assert n_done == 2
    con = sqlite3.connect(db)
    rows = list(con.execute(
        "SELECT song_id, bpm, music_key, outro_start_ms, outro_duration_ms FROM tracks ORDER BY song_id"
    ))
    con.close()
    assert rows[0] == ("1", 122.5, "8B", 24_000, 6_000)
    assert rows[1] == ("2", 122.5, "8B", 24_000, 6_000)
    assert rows[2] == ("3", 122.0, None, None, None)


def test_backfill_marks_failed_tracks_with_sentinel(tmp_path):
    db = tmp_path / "taste.db"
    _setup_taste(db)

    from audio_features import AnalysisFailed
    with patch("backfill_audio_features.resolve_ncm_url", return_value="http://fake/x.mp3"), \
         patch("backfill_audio_features.download_to_temp"), \
         patch("backfill_audio_features.extract_features", side_effect=AnalysisFailed("test")), \
         patch("backfill_audio_features.time.sleep"):
        backfill_one_pass(str(db), ncm_base="http://fake", limit=10)

    con = sqlite3.connect(db)
    rows = list(con.execute(
        "SELECT song_id, bpm FROM tracks WHERE song_id IN ('1', '2') ORDER BY song_id"
    ))
    con.close()
    assert rows == [("1", -1.0), ("2", -1.0)]
