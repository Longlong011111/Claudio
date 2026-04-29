"""Phase G: tests for /rank pool_order behaviour against the stdlib server.

We import the rank() function directly (no HTTP) and seed the in-memory
_state dict so the test is hermetic.
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import server  # apps/taste/server.py


@pytest.fixture(autouse=True)
def reset_state(tmp_path):
    # Empty state.db so recent_play_set returns an empty set.
    state_db = tmp_path / "state.db"
    import sqlite3
    con = sqlite3.connect(state_db)
    con.execute("CREATE TABLE plays (song_id TEXT, ts INTEGER, action TEXT)")
    con.commit()
    con.close()
    server._state["state_db"] = str(state_db)

    # Profile vector: pretend "favorite" tracks point along axis 0.
    profile = np.zeros(1042, dtype=np.float32)
    profile[0] = 1.0
    server._state["profile"] = profile

    feat_by_sid = {
        "good":  np.array([1.0] + [0.0] * 1041, dtype=np.float32),  # cosine 1.0
        "bad":   np.array([-1.0] + [0.0] * 1041, dtype=np.float32), # cosine -1.0
    }
    server._state["feat_by_sid"] = feat_by_sid
    yield


def test_unknown_songs_use_pool_order_for_micro_ordering():
    out = server.rank(
        candidates=["u1", "u2", "u3"],
        now_ms=1700000000000,
        pool_order={"u1": 0, "u2": 1, "u3": 2},
    )
    by_id = {r["song_id"]: r for r in out}
    assert by_id["u1"]["score"] > by_id["u2"]["score"] > by_id["u3"]["score"]
    # All three should still be clustered around 0.5.
    for sid in ("u1", "u2", "u3"):
        assert 0.49 < by_id[sid]["score"] <= 0.5


def test_unknown_songs_fall_back_to_candidates_index_when_no_pool_order():
    out = server.rank(
        candidates=["u1", "u2", "u3"],
        now_ms=1700000000000,
        pool_order=None,
    )
    by_id = {r["song_id"]: r for r in out}
    assert by_id["u1"]["score"] > by_id["u2"]["score"] > by_id["u3"]["score"]


def test_known_good_beats_unknown_beats_known_bad():
    out = server.rank(
        candidates=["bad", "u1", "u2", "good"],
        now_ms=1700000000000,
        pool_order={"u1": 0, "u2": 1},
    )
    sids = [r["song_id"] for r in out]
    assert sids[0] == "good"   # cosine 1.0
    assert sids[-1] == "bad"   # cosine -1.0
    assert "u1" in sids[1:3] and "u2" in sids[1:3]
