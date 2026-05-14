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

    # 'prev' + 6 near-BPM/same-key candidates + 'far' (BPM gate) + 'mid' (key gate).
    feat = {"prev": np.array([1.0] + [0.0] * 1041, dtype=np.float32)}
    for sid in ("near1", "near2", "near3", "near4", "near5", "near6"):
        feat[sid] = np.array([0.9] + [0.0] * 1041, dtype=np.float32)
    feat["far"] = np.array([-1.0] + [0.0] * 1041, dtype=np.float32)
    feat["mid"] = np.array([0.5] + [0.0] * 1041, dtype=np.float32)
    server._state["feat_by_sid"] = feat

    curve_normal = np.array([1.0] * 50 + [0.2] * 10, dtype=np.float32)
    meta = {"prev": {"bpm": 120.0, "music_key": "8B", "energy_curve": curve_normal,
                     "outro_start_ms": 50_000, "outro_duration_ms": 10_000}}
    # 6 near: same key, BPM within ±6%
    for i, sid in enumerate(("near1", "near2", "near3", "near4", "near5", "near6"), start=1):
        meta[sid] = {"bpm": 120.0 + i * 0.3, "music_key": "8B",  # 120.3..121.8 BPM
                     "energy_curve": curve_normal,
                     "outro_start_ms": 50_000, "outro_duration_ms": 10_000}
    meta["far"] = {"bpm": 140.0, "music_key": "8B", "energy_curve": curve_normal,
                   "outro_start_ms": 50_000, "outro_duration_ms": 10_000}
    meta["mid"] = {"bpm": 121.0, "music_key": "2B", "energy_curve": curve_normal,
                   "outro_start_ms": 50_000, "outro_duration_ms": 10_000}
    server._state["audio_meta_by_sid"] = meta
    yield


ALL_NEAR = ["near1", "near2", "near3", "near4", "near5", "near6"]


def test_dj_mode_hard_gate_filters_far_bpm():
    """far BPM should be excluded; near BPM should remain."""
    out = server.rank(
        candidates=["far"] + ALL_NEAR,
        now_ms=1_700_000_000_000,
        mode="dj",
        prev_song_id="prev",
    )
    sids = [r["song_id"] for r in out]
    assert "far" not in sids
    assert any(s in sids for s in ALL_NEAR)
    # 6 near candidates pass; DJ mode active
    assert all(r["reason"] == "dj transition" for r in out)


def test_dj_mode_hard_gate_filters_incompatible_key():
    """mid (key 2B, incompatible with prev's 8B) should be excluded."""
    out = server.rank(
        candidates=["mid"] + ALL_NEAR,
        now_ms=1_700_000_000_000,
        mode="dj",
        prev_song_id="prev",
    )
    sids = [r["song_id"] for r in out]
    assert "mid" not in sids
    assert all(r["reason"] == "dj transition" for r in out)


def test_dj_mode_falls_back_when_too_few_candidates():
    """With < DJ_MIN_CANDIDATES (3) passing gates, Listen-mode scoring is used."""
    # Only 2 pass gates: near1, near2 (near3 omitted). far filtered by BPM,
    # mid filtered by key. 2 < 3 -> fallback to Listen.
    out = server.rank(
        candidates=["far", "mid", "near1", "near2"],
        now_ms=1_700_000_000_000,
        mode="dj",
        prev_song_id="prev",
    )
    sids = {r["song_id"] for r in out}
    assert sids == {"far", "mid", "near1", "near2"}  # all included via Listen fallback
    # None of the rows should have DJ transition reason
    assert all(r.get("reason") != "dj transition" for r in out)


def test_dj_mode_no_prev_falls_back_to_listen():
    """Without prev_song_id, DJ mode silently falls back."""
    out = server.rank(
        candidates=["near1"],
        now_ms=1_700_000_000_000,
        mode="dj",
        prev_song_id=None,
    )
    assert any(r["song_id"] == "near1" for r in out)


def test_listen_mode_ignores_prev_song_id():
    """Listen mode: gates do NOT apply."""
    out = server.rank(
        candidates=["far"] + ALL_NEAR,
        now_ms=1_700_000_000_000,
        mode="listen",
        prev_song_id="prev",
    )
    sids = {r["song_id"] for r in out}
    assert "far" in sids  # not filtered in listen mode
    assert all(s in sids for s in ALL_NEAR)
