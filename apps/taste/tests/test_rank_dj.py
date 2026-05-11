"""DJ-mode /rank tests: hard gates + soft score + top-K softmax."""
from __future__ import annotations

import sqlite3
import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import server


@pytest.fixture(autouse=True)
def reset_state(tmp_path):
    state_db = tmp_path / "state.db"
    con = sqlite3.connect(state_db)
    con.execute("CREATE TABLE plays (song_id TEXT, ts INTEGER, action TEXT)")
    con.commit()
    con.close()
    server._state["state_db"] = str(state_db)

    profile = np.zeros(1042, dtype=np.float32)
    profile[0] = 1.0
    server._state["profile"] = profile

    feat = {
        "prev":  np.array([1.0] + [0.0] * 1041, dtype=np.float32),
        "near":  np.array([0.9] + [0.0] * 1041, dtype=np.float32),
        "far":   np.array([-1.0] + [0.0] * 1041, dtype=np.float32),
        "mid":   np.array([0.5] + [0.0] * 1041, dtype=np.float32),
        "off":   np.array([0.8] + [0.0] * 1041, dtype=np.float32),
    }
    server._state["feat_by_sid"] = feat
    curve_normal = np.array([1.0] * 50 + [0.2] * 10, dtype=np.float32)
    server._state["audio_meta_by_sid"] = {
        "prev":  {"bpm": 120.0, "music_key": "8B", "energy_curve": curve_normal,
                  "outro_start_ms": 50_000, "outro_duration_ms": 10_000},
        "near":  {"bpm": 122.0, "music_key": "8B", "energy_curve": curve_normal,
                  "outro_start_ms": 50_000, "outro_duration_ms": 10_000},
        "far":   {"bpm": 140.0, "music_key": "8B", "energy_curve": curve_normal,
                  "outro_start_ms": 50_000, "outro_duration_ms": 10_000},
        "mid":   {"bpm": 121.0, "music_key": "2B", "energy_curve": curve_normal,
                  "outro_start_ms": 50_000, "outro_duration_ms": 10_000},
        "off":   {"bpm": 121.5, "music_key": "9B", "energy_curve": curve_normal,
                  "outro_start_ms": 50_000, "outro_duration_ms": 10_000},
    }
    yield


def test_dj_mode_hard_gate_filters_far_bpm():
    out = server.rank(
        candidates=["far", "near"],
        now_ms=1_700_000_000_000,
        mode="dj",
        prev_song_id="prev",
    )
    sids = [r["song_id"] for r in out]
    assert "far" not in sids
    assert "near" in sids


def test_dj_mode_hard_gate_filters_incompatible_key():
    out = server.rank(
        candidates=["mid", "near"],
        now_ms=1_700_000_000_000,
        mode="dj",
        prev_song_id="prev",
    )
    sids = [r["song_id"] for r in out]
    assert "mid" not in sids
    assert "near" in sids


def test_dj_mode_falls_back_when_too_few_candidates():
    out = server.rank(
        candidates=["far", "mid", "near"],
        now_ms=1_700_000_000_000,
        mode="dj",
        prev_song_id="prev",
    )
    sids = {r["song_id"] for r in out}
    assert sids == {"far", "mid", "near"}


def test_dj_mode_no_prev_falls_back_to_listen():
    out = server.rank(
        candidates=["near"],
        now_ms=1_700_000_000_000,
        mode="dj",
        prev_song_id=None,
    )
    assert any(r["song_id"] == "near" for r in out)


def test_listen_mode_ignores_prev_song_id():
    out = server.rank(
        candidates=["far", "near"],
        now_ms=1_700_000_000_000,
        mode="listen",
        prev_song_id="prev",
    )
    sids = {r["song_id"] for r in out}
    assert sids == {"far", "near"}
