"""Test that server.py auto-adds the V2.5 audio-feature columns at startup."""
import sqlite3
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from server import ensure_tracks_columns

def test_ensure_tracks_columns_adds_missing(tmp_path):
    db = tmp_path / "taste.db"
    con = sqlite3.connect(db)
    con.execute("CREATE TABLE tracks (song_id TEXT PRIMARY KEY, feat_vec BLOB)")
    con.commit()
    con.close()

    ensure_tracks_columns(str(db))

    con = sqlite3.connect(db)
    cols = {row[1] for row in con.execute("PRAGMA table_info(tracks)")}
    con.close()
    assert {"bpm", "music_key", "energy_curve", "outro_start_ms", "outro_duration_ms"}.issubset(cols)

def test_ensure_tracks_columns_idempotent(tmp_path):
    db = tmp_path / "taste.db"
    con = sqlite3.connect(db)
    con.execute("CREATE TABLE tracks (song_id TEXT PRIMARY KEY, feat_vec BLOB)")
    con.commit()
    con.close()

    ensure_tracks_columns(str(db))
    ensure_tracks_columns(str(db))   # second call must not raise

    con = sqlite3.connect(db)
    cols = [row[1] for row in con.execute("PRAGMA table_info(tracks)")]
    con.close()
    assert cols.count("bpm") == 1

def test_ensure_tracks_columns_skips_when_table_absent(tmp_path):
    """If tracks doesn't exist yet, ensure_tracks_columns should no-op."""
    db = tmp_path / "taste.db"
    # Create the db but don't add a tracks table
    con = sqlite3.connect(db)
    con.execute("CREATE TABLE other_table (x INTEGER)")
    con.commit()
    con.close()

    # Should not raise.
    ensure_tracks_columns(str(db))

    con = sqlite3.connect(db)
    tables = {row[0] for row in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    con.close()
    # tracks is still absent (we didn't create it)
    assert "tracks" not in tables
