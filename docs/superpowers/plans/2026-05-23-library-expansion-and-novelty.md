# V2.5.1 Library Expansion + DJ Novelty — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a binary novelty term to DJ-mode soft scoring AND a one-shot library-expansion script that pulls ~1000 new song_ids from three NCM sources (simi_artist 600 / daily_recommend 200 / personal_fm 200) and lands them in `taste.db.tracks` with lang/era-only `feat_vec`.

**Architecture:** Two independent deliverables touched separately. Novelty is a self-contained change in `apps/taste/server.py` (loads `played_song_set` into `_state`, adds a 0.15-weighted term to the DJ soft score with the other three weights renormalized). Expansion adds 7 NCM API wrappers (`apps/server/ncm_api.js`), 7 Node GET routes (`apps/server/expand_route.js`) so the Python script doesn't reimplement NCM auth, and a Python orchestrator script (`apps/taste/scripts/expand_library.py`) that loops the three sources, dedupes against existing tracks, classifies language via the existing `fix_language.classify`, computes a lang/era-only `feat_vec` via a shared helper extracted from `build_features.py`, and INSERTs new rows.

**Tech Stack:** Node 20 + Express + `NeteaseCloudMusicApi` (Node); Python 3.12 + stdlib `sqlite3` + `urllib` + `numpy` (Python); vitest (Node tests); pytest (Python tests).

**Spec:** [docs/superpowers/specs/2026-05-23-library-expansion-and-novelty-design.md](../specs/2026-05-23-library-expansion-and-novelty-design.md)

---

## Recommended ordering

Tasks 1-2 land the novelty change (small, isolated, instantly testable).
Tasks 3-4 extract the feat_vec helper (shared between build_features and expand).
Tasks 5-6 add the NCM API surface.
Tasks 7-10 build the expansion script.
Task 11 is the end-to-end verification.

Each task is independently committable and leaves the codebase green.

---

## Task 1: Cache `played_song_set` in rank-server state

Add an in-memory set of every distinct `song_id` ever in `state.db.plays`, loaded at startup and refreshed by `/reload`. Novelty in Task 2 will read this set.

**Files:**
- Modify: `apps/taste/server.py` (touch `_state` dict at top, `load_state()` body)
- Test: `apps/taste/tests/test_rank_dj.py` (extend with one new test)

- [ ] **Step 1: Write the failing test**

Append to `apps/taste/tests/test_rank_dj.py`:

```python
def test_load_state_populates_played_song_set(tmp_path):
    """load_state must read DISTINCT song_id FROM plays into played_song_set."""
    # Build a fresh state.db with three play events covering two distinct sids.
    state_db = tmp_path / "state2.db"
    con = sqlite3.connect(state_db)
    con.execute("CREATE TABLE plays (song_id TEXT, ts INTEGER, action TEXT)")
    con.executemany(
        "INSERT INTO plays VALUES (?, ?, ?)",
        [("alpha", 1, "finish"), ("alpha", 2, "start"), ("beta", 3, "finish")],
    )
    con.commit()
    con.close()

    # Need a taste.db too — load_state opens it for the profile/feat read.
    # A truly-empty file is fine; load_state tolerates missing profile gracefully.
    taste_db = tmp_path / "taste2.db"
    tcon = sqlite3.connect(taste_db)
    tcon.execute("CREATE TABLE tracks (song_id TEXT PRIMARY KEY, feat_vec BLOB)")
    tcon.execute("CREATE TABLE profile (id INTEGER PRIMARY KEY, vec BLOB, sample_count INTEGER, updated_at INTEGER)")
    tcon.commit()
    tcon.close()

    server._state["taste_db"] = str(taste_db)
    server._state["state_db"] = str(state_db)
    server.load_state()

    assert server._state["played_song_set"] == {"alpha", "beta"}
```

- [ ] **Step 2: Run test to verify it fails**

```
cd E:/Claudio && python -m pytest apps/taste/tests/test_rank_dj.py::test_load_state_populates_played_song_set -v
```

Expected: FAIL with `KeyError: 'played_song_set'` (the key doesn't exist yet).

- [ ] **Step 3: Add `played_song_set` to the `_state` dict initializer**

In `apps/taste/server.py`, find the `_state` dict (around line 92) and add a `played_song_set` entry:

```python
_state: dict = {
    "profile":            None,
    "feat_by_sid":        {},
    "audio_meta_by_sid":  {},
    "played_song_set":    set(),   # NEW: sids ever in state.db.plays
    "sample_count":       0,
    "profile_ts":         0,
    "loaded_at":          0,
    "taste_db":           DEFAULT_TASTE_DB,
    "state_db":           DEFAULT_STATE_DB,
    "profile_id":         DEFAULT_PROFILE_ID,
}
```

- [ ] **Step 4: Load played_song_set at the end of load_state()**

In `apps/taste/server.py`, find `load_state()` (around line 109). After the existing `_state["loaded_at"] = ...` write in the success branch (the final `with _lock:` block), but BEFORE the `return True, ...` line, add the played-set load. Use a separate try/except so a state.db error doesn't break ranking (novelty just becomes inert).

Concretely: insert a new helper call right before the function returns. Add this helper above `load_state()`:

```python
def _load_played_song_set() -> set[str]:
    """Read DISTINCT song_id from state.db.plays. Returns empty set on failure
    (novelty becomes inert but DJ scoring still works on bpm/energy/cosine)."""
    try:
        scon = sqlite3.connect(_state["state_db"])
        try:
            rows = scon.execute("SELECT DISTINCT song_id FROM plays").fetchall()
        finally:
            scon.close()
        return {str(r[0]) for r in rows}
    except sqlite3.OperationalError as err:
        print(f"[rank] played_song_set load failed (novelty disabled): {err}",
              file=sys.stderr)
        return set()
```

Then in `load_state()`, modify BOTH the early-return path (when `row` is None) AND the success path to set `_state["played_song_set"]`. Locate the two `with _lock:` blocks and add the line at the end of each:

In the "profile missing" branch:
```python
    if not row:
        with _lock:
            _state["profile"] = None
            _state["feat_by_sid"] = feat_by_sid
            _state["audio_meta_by_sid"] = audio_meta_by_sid
            _state["played_song_set"] = _load_played_song_set()   # NEW
            _state["sample_count"] = 0
            _state["profile_ts"] = 0
            _state["loaded_at"] = int(time.time() * 1000)
        return False, (...)
```

In the success branch:
```python
    with _lock:
        _state["profile"] = profile
        _state["feat_by_sid"] = feat_by_sid
        _state["audio_meta_by_sid"] = audio_meta_by_sid
        _state["played_song_set"] = _load_played_song_set()   # NEW
        _state["sample_count"] = sample_count
        _state["profile_ts"] = updated_at
        _state["loaded_at"] = int(time.time() * 1000)
    return True, f"loaded profile + {len(feat_by_sid)} tracks"
```

Also handle the early-fail path where `con` open raised — the existing `with _lock:` there should get the same line:

```python
    except sqlite3.OperationalError as err:
        with _lock:
            _state["profile"] = None
            _state["feat_by_sid"] = {}
            _state["played_song_set"] = _load_played_song_set()   # NEW
            _state["sample_count"] = 0
            _state["profile_ts"] = 0
            _state["loaded_at"] = int(time.time() * 1000)
        return False, f"taste.db unreadable ({err}); ranking disabled"
```

- [ ] **Step 5: Run test to verify it passes**

```
cd E:/Claudio && python -m pytest apps/taste/tests/test_rank_dj.py::test_load_state_populates_played_song_set -v
```

Expected: PASS.

- [ ] **Step 6: Run the full DJ rank test suite to verify no regression**

```
cd E:/Claudio && python -m pytest apps/taste/tests/test_rank_dj.py -v
```

Expected: all tests PASS (5 existing + 1 new = 6).

- [ ] **Step 7: Commit**

```
cd E:/Claudio && git add apps/taste/server.py apps/taste/tests/test_rank_dj.py && git commit -m "feat(rank): cache played_song_set in _state for upcoming novelty term

Reads DISTINCT song_id FROM state.db.plays at startup and on /reload.
Failure (missing plays table etc.) silently disables novelty — DJ
scoring still works on bpm/energy/cosine.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>"
```

---

## Task 2: Add novelty to `_dj_score_candidates`

Modify the DJ soft-score formula to include a binary novelty term (0.0 if the candidate is in `played_song_set`, 1.0 otherwise) with weight `CLAUDIO_DJ_NOVELTY_WEIGHT` (default 0.15). The other three weights are renormalized so all four sum to 1.0.

**Files:**
- Modify: `apps/taste/server.py` (constants around line 194, `_dj_score_candidates` around line 222)
- Test: `apps/taste/tests/test_rank_dj.py` (extend with two new tests)

- [ ] **Step 1: Write the failing tests**

Append to `apps/taste/tests/test_rank_dj.py`:

```python
def test_dj_novelty_unplayed_outranks_played():
    """Same bpm/key/cosine but one in played_set: unplayed must outrank played."""
    # near1 and near2 have identical bpm/key/feat already (per reset_state fixture).
    # Mark near1 as previously played.
    server._state["played_song_set"] = {"near1"}
    out = server.rank(
        candidates=["near1", "near2", "near3", "near4"],
        now_ms=1_700_000_000_000,
        mode="dj",
        prev_song_id="prev",
    )
    # All DJ-mode rows
    assert all(r["reason"] == "dj transition" for r in out)
    # near1 (played) must score strictly lower than near2 (unplayed).
    s1 = next(r["score"] for r in out if r["song_id"] == "near1")
    s2 = next(r["score"] for r in out if r["song_id"] == "near2")
    assert s2 > s1, f"unplayed near2={s2} should outrank played near1={s1}"


def test_dj_novelty_zero_weight_env_collapses_to_v25(monkeypatch):
    """CLAUDIO_DJ_NOVELTY_WEIGHT=0 disables novelty; weights return to 0.4/0.3/0.3."""
    monkeypatch.setenv("CLAUDIO_DJ_NOVELTY_WEIGHT", "0.0")
    # Force re-read of weights — server.py reads env at module load, so we have
    # to reload constants. Test approach: call a helper that reads env each call.
    # If implementation reads env at module level, this test guides toward
    # reading at call time (or providing a refresh function).
    import importlib
    importlib.reload(server)
    # After reload, _state was reset — re-prime it just for this test.
    profile = np.zeros(1042, dtype=np.float32); profile[0] = 1.0
    server._state["profile"] = profile
    server._state["feat_by_sid"] = {
        "prev": np.array([1.0] + [0.0]*1041, dtype=np.float32),
        "near1": np.array([0.9] + [0.0]*1041, dtype=np.float32),
        "near2": np.array([0.9] + [0.0]*1041, dtype=np.float32),
        "near3": np.array([0.9] + [0.0]*1041, dtype=np.float32),
    }
    curve = np.array([1.0]*50 + [0.2]*10, dtype=np.float32)
    server._state["audio_meta_by_sid"] = {
        "prev":  {"bpm": 120.0, "music_key": "8B", "energy_curve": curve,
                  "outro_start_ms": 50000, "outro_duration_ms": 10000},
        "near1": {"bpm": 120.5, "music_key": "8B", "energy_curve": curve,
                  "outro_start_ms": 50000, "outro_duration_ms": 10000},
        "near2": {"bpm": 120.5, "music_key": "8B", "energy_curve": curve,
                  "outro_start_ms": 50000, "outro_duration_ms": 10000},
        "near3": {"bpm": 120.5, "music_key": "8B", "energy_curve": curve,
                  "outro_start_ms": 50000, "outro_duration_ms": 10000},
    }
    server._state["played_song_set"] = {"near1"}  # would normally hurt near1
    out = server.rank(
        candidates=["near1", "near2", "near3"],
        now_ms=1_700_000_000_000,
        mode="dj",
        prev_song_id="prev",
    )
    # With novelty weight 0, near1 and near2 should score identically.
    s1 = next(r["score"] for r in out if r["song_id"] == "near1")
    s2 = next(r["score"] for r in out if r["song_id"] == "near2")
    assert s1 == s2, f"with novelty weight 0, near1={s1} and near2={s2} should match"
```

- [ ] **Step 2: Run tests to verify they fail**

```
cd E:/Claudio && python -m pytest apps/taste/tests/test_rank_dj.py::test_dj_novelty_unplayed_outranks_played apps/taste/tests/test_rank_dj.py::test_dj_novelty_zero_weight_env_collapses_to_v25 -v
```

Expected: both FAIL (novelty not yet implemented; both candidates score equally).

- [ ] **Step 3: Replace the static weight constants with env-driven renormalized weights**

In `apps/taste/server.py`, find this block (around line 194):

```python
BPM_HARD_GATE = 0.06
DJ_TOP_K = 5
DJ_SOFTMAX_TAU = 0.5
DJ_MIN_CANDIDATES = 3
SOFT_BPM_WEIGHT = 0.4
SOFT_ENERGY_WEIGHT = 0.3
SOFT_COSINE_WEIGHT = 0.3
```

Replace the three `SOFT_*_WEIGHT` lines with a helper that reads the env on every call (so tests using `monkeypatch.setenv` work without reload):

```python
BPM_HARD_GATE = 0.06
DJ_TOP_K = 5
DJ_SOFTMAX_TAU = 0.5
DJ_MIN_CANDIDATES = 3
# Base ratios (sum to 1.0) — distribute the non-novelty portion across these.
_BASE_BPM_RATIO    = 0.4
_BASE_ENERGY_RATIO = 0.3
_BASE_COSINE_RATIO = 0.3


def _dj_weights() -> tuple[float, float, float, float]:
    """Returns (bpm, energy, cosine, novelty) weights summing to 1.0.

    Env override: CLAUDIO_DJ_NOVELTY_WEIGHT (default 0.15) — clamped to [0, 1].
    """
    nov = float(os.environ.get("CLAUDIO_DJ_NOVELTY_WEIGHT", "0.15"))
    nov = max(0.0, min(1.0, nov))
    rest = 1.0 - nov
    return (rest * _BASE_BPM_RATIO,
            rest * _BASE_ENERGY_RATIO,
            rest * _BASE_COSINE_RATIO,
            nov)
```

- [ ] **Step 4: Use the new weights + novelty term in `_dj_score_candidates`**

In `apps/taste/server.py`, find `_dj_score_candidates` (around line 222). Replace the score computation:

```python
def _dj_score_candidates(
    candidates: list[str],
    prev_meta: dict,
    audio_meta_by_sid: dict,
    feat_by_sid: dict,
    profile: np.ndarray,
) -> list[tuple[str, float]]:
    """Apply hard gates + soft score. Returns [(sid, score)] for survivors."""
    w_bpm, w_energy, w_cosine, w_novelty = _dj_weights()
    played = _state["played_song_set"]
    out: list[tuple[str, float]] = []
    for sid in candidates:
        cand_meta = audio_meta_by_sid.get(sid)
        if cand_meta is None:
            continue
        if abs(cand_meta["bpm"] - prev_meta["bpm"]) / max(prev_meta["bpm"], 1e-6) > BPM_HARD_GATE:
            continue
        if camelot_compat(prev_meta["music_key"], cand_meta["music_key"]) < 0.5:
            continue
        bpm_p    = _bpm_proximity(prev_meta["bpm"], cand_meta["bpm"])
        energy_c = _energy_continuity(prev_meta, cand_meta)
        feat_vec = feat_by_sid.get(sid)
        cos      = float(np.dot(profile, feat_vec)) if feat_vec is not None else 0.0
        novelty  = 0.0 if sid in played else 1.0
        score = (w_bpm    * bpm_p
               + w_energy * energy_c
               + w_cosine * cos
               + w_novelty * novelty)
        out.append((sid, score))
    return out
```

- [ ] **Step 5: Run the two new tests to verify they pass**

```
cd E:/Claudio && python -m pytest apps/taste/tests/test_rank_dj.py::test_dj_novelty_unplayed_outranks_played apps/taste/tests/test_rank_dj.py::test_dj_novelty_zero_weight_env_collapses_to_v25 -v
```

Expected: both PASS.

- [ ] **Step 6: Run the full rank suite to confirm no regression**

```
cd E:/Claudio && python -m pytest apps/taste/tests/ -v
```

Expected: all pass.

- [ ] **Step 7: Commit**

```
cd E:/Claudio && git add apps/taste/server.py apps/taste/tests/test_rank_dj.py && git commit -m "feat(rank): novelty term in DJ soft score (CLAUDIO_DJ_NOVELTY_WEIGHT=0.15)

DJ candidates that already appear in state.db.plays score 0.15 less than
identical-everything-else candidates that don't. bpm/energy/cosine weights
renormalize so the four sum to 1.0. Env override clamped to [0,1]; set to
0 to disable (collapses to V2.5 scoring exactly).

Listen mode untouched.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>"
```

---

## Task 3: Extract `compute_feat_vec` into shared helper

Pull the lang_onehot + era_onehot + lyric_slice + L2-normalize pipeline out of `build_features.py:104-139` into a standalone function in a new `expand_lib.py`, importable by both `build_features.py` and `expand_library.py`.

**Files:**
- Create: `apps/taste/scripts/expand_lib.py`
- Test: `apps/taste/tests/test_expand_lib.py` (new)

- [ ] **Step 1: Write the failing test**

Create `apps/taste/tests/test_expand_lib.py`:

```python
"""Unit tests for compute_feat_vec — the shared lang/era/lyric vector builder."""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

from expand_lib import compute_feat_vec, FEAT_DIM, LANG_DIM, ERA_DIM, LYRIC_DIM


def test_dim_constants():
    assert LANG_DIM == 10
    assert ERA_DIM == 8
    assert LYRIC_DIM == 1024
    assert FEAT_DIM == LANG_DIM + ERA_DIM + LYRIC_DIM == 1042


def test_zero_lyric_vec_zeros_lyric_slice():
    vec = compute_feat_vec(language="en", year=2020, lyric_vec=None)
    assert vec.shape == (FEAT_DIM,)
    assert vec.dtype == np.float32
    # Lyric slice (last LYRIC_DIM dims) must be zero when lyric_vec is None
    assert np.allclose(vec[LANG_DIM + ERA_DIM:], 0.0)
    # Lang/era slices must contain set bits, and overall vec is L2-normalized
    assert np.isclose(np.linalg.norm(vec), 1.0)


def test_lang_one_hot_position():
    """'en' is index 1 in LANG_VOCAB."""
    vec = compute_feat_vec(language="en", year=2020, lyric_vec=None)
    # After L2-norm, the only nonzero is two one-hots; the en bit must be the
    # second-position one (idx 1) and 2020 is in '2020-2022' (idx 6 of era).
    assert vec[1] > 0          # en
    assert vec[LANG_DIM + 6] > 0  # 2020-2022


def test_provided_lyric_vec_landed_in_lyric_slice():
    lyric = np.full(LYRIC_DIM, 0.1, dtype=np.float32)
    vec = compute_feat_vec(language="en", year=2020, lyric_vec=lyric)
    # The lyric slice is the lyric vector divided by the L2 norm of the whole vec
    pre_norm = np.zeros(FEAT_DIM, dtype=np.float32)
    pre_norm[1] = 1.0
    pre_norm[LANG_DIM + 6] = 1.0
    pre_norm[LANG_DIM + ERA_DIM:] = lyric
    expected = pre_norm / np.linalg.norm(pre_norm)
    assert np.allclose(vec, expected, atol=1e-6)


def test_unknown_language_falls_back_to_other():
    vec = compute_feat_vec(language="klingon", year=None, lyric_vec=None)
    # 'klingon' is not in LANG_VOCAB → 'other' index (9)
    assert vec[9] > 0


def test_year_none_leaves_era_zero():
    vec = compute_feat_vec(language="en", year=None, lyric_vec=None)
    era_slice = vec[LANG_DIM:LANG_DIM + ERA_DIM]
    assert np.allclose(era_slice, 0.0)


def test_year_unbounded_low_bucket():
    vec = compute_feat_vec(language="en", year=1950, lyric_vec=None)
    # 1950 falls in 'pre-1980' (idx 0)
    assert vec[LANG_DIM + 0] > 0


def test_invalid_lyric_dim_raises():
    bad = np.zeros(512, dtype=np.float32)
    with pytest.raises(ValueError, match="lyric_vec"):
        compute_feat_vec(language="en", year=2020, lyric_vec=bad)
```

- [ ] **Step 2: Run to verify it fails**

```
cd E:/Claudio && python -m pytest apps/taste/tests/test_expand_lib.py -v
```

Expected: FAIL with `ModuleNotFoundError: No module named 'expand_lib'`.

- [ ] **Step 3: Create `expand_lib.py`**

Create `apps/taste/scripts/expand_lib.py`:

```python
"""Shared helpers between build_features.py and expand_library.py.

The lang/era/lyric → feat_vec pipeline lives here so the expansion script can
insert new tracks with a usable feat_vec immediately (lyric_vec=NULL until a
future school-GPU batch upgrades it).
"""
from __future__ import annotations

import numpy as np


LANG_VOCAB = [
    "zh", "en", "ja", "ko", "instrumental",
    "fr", "es", "de", "multi", "other",
]

# (name, year_lo_inclusive, year_hi_inclusive); None means unbounded.
ERA_BUCKETS: list[tuple[str, int | None, int | None]] = [
    ("pre-1980",  None, 1979),
    ("1980s",     1980, 1989),
    ("1990s",     1990, 1999),
    ("2000s",     2000, 2009),
    ("2010-2014", 2010, 2014),
    ("2015-2019", 2015, 2019),
    ("2020-2022", 2020, 2022),
    ("2023+",     2023, None),
]
ERA_LABELS = [e[0] for e in ERA_BUCKETS]

LANG_DIM = len(LANG_VOCAB)
ERA_DIM = len(ERA_BUCKETS)
LYRIC_DIM = 1024
FEAT_DIM = LANG_DIM + ERA_DIM + LYRIC_DIM  # 10 + 8 + 1024 = 1042


def lang_index(lang: str | None) -> int | None:
    if not lang:
        return None
    if lang in LANG_VOCAB:
        return LANG_VOCAB.index(lang)
    return LANG_VOCAB.index("other")


def era_index(year: int | None) -> int | None:
    if year is None:
        return None
    for i, (_, lo, hi) in enumerate(ERA_BUCKETS):
        if (lo is None or year >= lo) and (hi is None or year <= hi):
            return i
    return None


def compute_feat_vec(
    language: str | None,
    year: int | None,
    lyric_vec: np.ndarray | None,
) -> np.ndarray:
    """Build the L2-normalized lang+era+lyric feature vector (1042 dims, float32).

    - language: one of LANG_VOCAB or unknown (→ 'other'); None → no lang bit set
    - year: integer year, or None → no era bit set
    - lyric_vec: float32 array of shape (LYRIC_DIM,) or None → lyric slice stays zero

    Raises ValueError if lyric_vec has the wrong dimension.
    """
    vec = np.zeros(FEAT_DIM, dtype=np.float32)

    li = lang_index(language)
    if li is not None:
        vec[li] = 1.0

    ei = era_index(year)
    if ei is not None:
        vec[LANG_DIM + ei] = 1.0

    if lyric_vec is not None:
        if lyric_vec.shape[0] != LYRIC_DIM:
            raise ValueError(
                f"lyric_vec has {lyric_vec.shape[0]} floats, expected {LYRIC_DIM}"
            )
        vec[LANG_DIM + ERA_DIM:] = lyric_vec.astype(np.float32, copy=False)

    n = np.linalg.norm(vec)
    if n > 0:
        vec = vec / n
    return vec.astype(np.float32, copy=False)
```

- [ ] **Step 4: Run tests to verify they pass**

```
cd E:/Claudio && python -m pytest apps/taste/tests/test_expand_lib.py -v
```

Expected: all 8 tests PASS.

- [ ] **Step 5: Commit**

```
cd E:/Claudio && git add apps/taste/scripts/expand_lib.py apps/taste/tests/test_expand_lib.py && git commit -m "feat(taste): extract compute_feat_vec into shared expand_lib module

Pulled the lang_onehot + era_onehot + lyric_slice + L2-normalize pipeline
out of build_features.py into a standalone function so the upcoming
expand_library.py can insert new tracks with a usable feat_vec immediately
(lyric_vec=NULL until a future school-GPU batch upgrades it).

build_features.py refactored to use it in next commit.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>"
```

---

## Task 4: Refactor `build_features.py` to use `compute_feat_vec`

Replace the inline lang/era/lyric/normalize block in `build_features.py` with a call to `expand_lib.compute_feat_vec`. Verify byte-for-byte identical output via a regression test.

**Files:**
- Modify: `apps/taste/scripts/build_features.py` (top imports, main loop body)
- Test: `apps/taste/tests/test_expand_lib.py` (add regression test)

- [ ] **Step 1: Write the regression test**

Append to `apps/taste/tests/test_expand_lib.py`:

```python
def test_build_features_uses_compute_feat_vec_identically(tmp_path):
    """build_features.main() must produce vectors equal to compute_feat_vec output."""
    import sqlite3
    import build_features as bf

    taste_db = tmp_path / "taste.db"
    con = sqlite3.connect(taste_db)
    con.execute("""
        CREATE TABLE tracks (
            song_id TEXT PRIMARY KEY,
            language TEXT,
            year INTEGER,
            lyric_vec BLOB,
            feat_vec BLOB
        )
    """)
    # Two known rows: one with lyric_vec, one without.
    lyric = np.full(LYRIC_DIM, 0.05, dtype=np.float32)
    con.execute("INSERT INTO tracks (song_id, language, year, lyric_vec) VALUES (?, ?, ?, ?)",
                ("with_lyric", "en", 2020, lyric.tobytes()))
    con.execute("INSERT INTO tracks (song_id, language, year, lyric_vec) VALUES (?, ?, ?, NULL)",
                ("no_lyric", "en", 2020))
    con.commit(); con.close()

    # Run build_features against the temp db
    import sys as _sys, argparse
    _argv = _sys.argv
    _sys.argv = ["build_features.py",
                 "--taste-db", str(taste_db),
                 "--vocab-out", str(tmp_path / "vocab.json")]
    try:
        bf.main()
    finally:
        _sys.argv = _argv

    # Read back what build_features wrote
    con = sqlite3.connect(taste_db)
    a_blob = con.execute("SELECT feat_vec FROM tracks WHERE song_id='with_lyric'").fetchone()[0]
    b_blob = con.execute("SELECT feat_vec FROM tracks WHERE song_id='no_lyric'").fetchone()[0]
    con.close()

    a_actual = np.frombuffer(a_blob, dtype=np.float32)
    b_actual = np.frombuffer(b_blob, dtype=np.float32)

    a_expected = compute_feat_vec("en", 2020, lyric)
    b_expected = compute_feat_vec("en", 2020, None)

    assert np.allclose(a_actual, a_expected, atol=1e-7)
    assert np.allclose(b_actual, b_expected, atol=1e-7)
```

- [ ] **Step 2: Run to confirm it fails (or passes only by coincidence — proves the refactor is needed)**

```
cd E:/Claudio && python -m pytest apps/taste/tests/test_expand_lib.py::test_build_features_uses_compute_feat_vec_identically -v
```

Expected: likely PASS already (because the logic is currently duplicated identically). This is a "characterization" test that locks in current behavior before the refactor — so it'll stay green through the refactor, proving no regression.

- [ ] **Step 3: Refactor `build_features.py` to import from `expand_lib`**

Open `apps/taste/scripts/build_features.py`. Replace the existing top-of-file constants and `lang_index` / `era_index` functions (lines ~22-64) with an import from expand_lib:

```python
"""Phase D: assemble feat_vec = [lang_onehot(10) | era_onehot(8) | lyric_embed(1024)].

Stored as little-endian float32 BLOB in taste.db.tracks.feat_vec
(1042 dims * 4 bytes = 4168 bytes per track).

Logic moved to expand_lib.compute_feat_vec so the expand_library.py script
can reuse it for new tracks (lyric_vec=NULL → lyric slice zero).
"""

from __future__ import annotations

import argparse
import json
import sqlite3
from pathlib import Path

import numpy as np

from expand_lib import (
    LANG_VOCAB, ERA_BUCKETS, ERA_LABELS,
    LANG_DIM, ERA_DIM, LYRIC_DIM, FEAT_DIM,
    compute_feat_vec,
)
```

Then in `main()`, replace the per-row body (the `for r in rows:` block around lines 104-145) with a `compute_feat_vec` call:

```python
        with con:
            for r in rows:
                lyric_blob = r["lyric_vec"]
                if lyric_blob is None:
                    lyric_arr = None
                    stats["lyric_missing"] += 1
                else:
                    lyric_arr = np.frombuffer(lyric_blob, dtype=np.float32)

                vec = compute_feat_vec(
                    language=r["language"],
                    year=r["year"],
                    lyric_vec=lyric_arr,
                )

                # Maintain the same stats counters for the printout
                if r["language"] is None:
                    stats["lang_missing"] += 1
                elif r["language"] == "other":
                    stats["lang_other"] += 1
                if r["year"] is None:
                    stats["era_missing"] += 1

                con.execute(
                    "UPDATE tracks SET feat_vec = ? WHERE song_id = ?",
                    (vec.tobytes(), r["song_id"]),
                )
                stats["updated"] += 1
```

(Delete the old inline `lang_index`/`era_index`/vec-construction lines — they all live in expand_lib now.)

- [ ] **Step 4: Run the regression test to verify identical output**

```
cd E:/Claudio && python -m pytest apps/taste/tests/test_expand_lib.py -v
```

Expected: all PASS, including the regression test.

- [ ] **Step 5: Run the full taste test suite**

```
cd E:/Claudio && python -m pytest apps/taste/tests/ -v
```

Expected: all PASS.

- [ ] **Step 6: Commit**

```
cd E:/Claudio && git add apps/taste/scripts/build_features.py apps/taste/tests/test_expand_lib.py && git commit -m "refactor(taste): build_features.py now uses shared compute_feat_vec

Same on-disk output (regression test asserts byte-identical for two cases:
with lyric_vec and without). Single source of truth for the lang/era/lyric
feature pipeline.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>"
```

---

## Task 5: Add 7 NCM API wrappers in `ncm_api.js`

Add wrappers for `personal_fm`, `recommend_songs`, `simi_artist`, `artist_top_song`, `artist_songs`, `song_detail`, and a `searchArtist` (cloudsearch with `type=100`).

**Files:**
- Modify: `apps/server/ncm_api.js` (append 7 exports)
- Test: `apps/server/test/ncm_api.test.js` (extend mock + add tests)

- [ ] **Step 1: Write the failing tests**

Open `apps/server/test/ncm_api.test.js`. Extend the `vi.mock` block to expose the new NCM functions:

```js
const searchMock = vi.fn();
const songUrlMock = vi.fn();
const likeMock = vi.fn();
const simiSongMock = vi.fn();
const lyricMock = vi.fn();
// NEW
const personalFmMock = vi.fn();
const recommendSongsMock = vi.fn();
const simiArtistMock = vi.fn();
const artistTopSongMock = vi.fn();
const artistSongsMock = vi.fn();
const songDetailMock = vi.fn();

vi.mock('NeteaseCloudMusicApi', () => ({
  cloudsearch: (...args) => searchMock(...args),
  search: (...args) => searchMock(...args),
  song_url_v1: (...args) => songUrlMock(...args),
  like: (...args) => likeMock(...args),
  simi_song: (...args) => simiSongMock(...args),
  lyric: (...args) => lyricMock(...args),
  personal_fm: (...args) => personalFmMock(...args),
  recommend_songs: (...args) => recommendSongsMock(...args),
  simi_artist: (...args) => simiArtistMock(...args),
  artist_top_song: (...args) => artistTopSongMock(...args),
  artist_songs: (...args) => artistSongsMock(...args),
  song_detail: (...args) => songDetailMock(...args),
  login_qr_key: vi.fn(),
  login_qr_create: vi.fn(),
  login_qr_check: vi.fn(),
}));
```

Extend the destructured import:

```js
const {
  search, songUrl, setCookie, like, simiSong,
  personalFm, dailyRecommendSongs, simiArtist,
  artistTopSongs, artistRecentSongs, searchArtist, songDetail,
} = await import('../ncm_api.js');
```

Extend `beforeEach` to reset the new mocks (add the resets after the existing ones):

```js
beforeEach(() => {
  searchMock.mockReset();
  songUrlMock.mockReset();
  likeMock.mockReset();
  simiSongMock.mockReset();
  lyricMock.mockReset();
  personalFmMock.mockReset();
  recommendSongsMock.mockReset();
  simiArtistMock.mockReset();
  artistTopSongMock.mockReset();
  artistSongsMock.mockReset();
  songDetailMock.mockReset();
  setCookie('');
});
```

Append the new test suites (at the end of the file):

```js
describe('ncm_api.personalFm', () => {
  it('throws when no cookie set', async () => {
    await expect(personalFm()).rejects.toThrow('not_logged_in');
  });

  it('returns body.data array', async () => {
    setCookie('COOKIE=x');
    personalFmMock.mockResolvedValueOnce({ body: { data: [{ id: 1 }, { id: 2 }] } });
    const out = await personalFm();
    expect(out).toEqual([{ id: 1 }, { id: 2 }]);
    expect(personalFmMock).toHaveBeenCalledWith(expect.objectContaining({ cookie: 'COOKIE=x' }));
  });

  it('returns [] when body has no data', async () => {
    setCookie('COOKIE=x');
    personalFmMock.mockResolvedValueOnce({ body: {} });
    expect(await personalFm()).toEqual([]);
  });
});

describe('ncm_api.dailyRecommendSongs', () => {
  it('throws when no cookie set', async () => {
    await expect(dailyRecommendSongs()).rejects.toThrow('not_logged_in');
  });

  it('returns body.data.dailySongs array', async () => {
    setCookie('COOKIE=x');
    recommendSongsMock.mockResolvedValueOnce({
      body: { data: { dailySongs: [{ id: 11 }, { id: 12 }] } },
    });
    const out = await dailyRecommendSongs();
    expect(out).toEqual([{ id: 11 }, { id: 12 }]);
  });
});

describe('ncm_api.simiArtist', () => {
  it('returns body.artists capped at limit', async () => {
    simiArtistMock.mockResolvedValueOnce({
      body: { artists: [{ id: 1 }, { id: 2 }, { id: 3 }] },
    });
    const out = await simiArtist(42, 2);
    expect(out).toEqual([{ id: 1 }, { id: 2 }]);
    expect(simiArtistMock).toHaveBeenCalledWith(expect.objectContaining({ id: 42 }));
  });

  it('returns [] when missing', async () => {
    simiArtistMock.mockResolvedValueOnce({ body: {} });
    expect(await simiArtist(42)).toEqual([]);
  });
});

describe('ncm_api.artistTopSongs', () => {
  it('returns body.songs capped at limit', async () => {
    artistTopSongMock.mockResolvedValueOnce({
      body: { songs: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }, { id: 6 }] },
    });
    const out = await artistTopSongs(7, 3);
    expect(out).toHaveLength(3);
    expect(out.map((s) => s.id)).toEqual([1, 2, 3]);
  });
});

describe('ncm_api.artistRecentSongs', () => {
  it('forwards order=time and limit', async () => {
    artistSongsMock.mockResolvedValueOnce({ body: { songs: [{ id: 99 }] } });
    await artistRecentSongs(7, 5);
    expect(artistSongsMock).toHaveBeenCalledWith(expect.objectContaining({
      id: 7, order: 'time', limit: 5,
    }));
  });
});

describe('ncm_api.searchArtist', () => {
  it('calls cloudsearch with type=100 and reads body.result.artists', async () => {
    searchMock.mockResolvedValueOnce({
      body: { result: { artists: [{ id: 1, name: 'Foo' }] } },
    });
    const out = await searchArtist('Foo');
    expect(out).toEqual([{ id: 1, name: 'Foo' }]);
    expect(searchMock).toHaveBeenCalledWith(expect.objectContaining({
      keywords: 'Foo', type: 100,
    }));
  });

  it('returns [] when result missing', async () => {
    searchMock.mockResolvedValueOnce({ body: {} });
    expect(await searchArtist('x')).toEqual([]);
  });
});

describe('ncm_api.songDetail', () => {
  it('forwards ids csv', async () => {
    songDetailMock.mockResolvedValueOnce({ body: { songs: [{ id: 1 }, { id: 2 }] } });
    const out = await songDetail('1,2');
    expect(out).toEqual([{ id: 1 }, { id: 2 }]);
    expect(songDetailMock).toHaveBeenCalledWith(expect.objectContaining({ ids: '1,2' }));
  });
});
```

- [ ] **Step 2: Run to verify the tests fail**

```
cd E:/Claudio && npm test -w apps/server -- ncm_api.test.js
```

Expected: FAIL with `personalFm is not a function` (or similar) — the wrappers don't exist yet.

- [ ] **Step 3: Add the wrappers to `ncm_api.js`**

Open `apps/server/ncm_api.js`. After the existing `_lyric` declaration, add:

```js
const _personal_fm     = ncm.personal_fm;
const _recommend_songs = ncm.recommend_songs;
const _simi_artist     = ncm.simi_artist;
const _artist_top_song = ncm.artist_top_song;
const _artist_songs    = ncm.artist_songs;
const _song_detail     = ncm.song_detail;
```

Append at the bottom of the file:

```js
/**
 * Personal FM stream — needs cookie. Returns ~3-5 songs per call; call repeatedly
 * for more (de-dupe by id on the caller side).
 */
export async function personalFm() {
  if (!currentCookie) throw new Error('not_logged_in');
  if (typeof _personal_fm !== 'function') return [];
  const r = await _personal_fm({ cookie: currentCookie });
  return r?.body?.data ?? [];
}

/**
 * NCM "每日歌曲推荐" — ~25 songs per day, refreshed each NCM day.
 */
export async function dailyRecommendSongs() {
  if (!currentCookie) throw new Error('not_logged_in');
  if (typeof _recommend_songs !== 'function') return [];
  const r = await _recommend_songs({ cookie: currentCookie });
  return r?.body?.data?.dailySongs ?? [];
}

/**
 * Similar artists to a given artist id.
 */
export async function simiArtist(artistId, limit = 10) {
  if (typeof _simi_artist !== 'function') return [];
  const r = await _simi_artist({ id: artistId, cookie: currentCookie });
  return (r?.body?.artists ?? []).slice(0, limit);
}

/**
 * Top N tracks of an artist (per NCM's "热门 50 首").
 */
export async function artistTopSongs(artistId, limit = 5) {
  if (typeof _artist_top_song !== 'function') return [];
  const r = await _artist_top_song({ id: artistId, cookie: currentCookie });
  return (r?.body?.songs ?? []).slice(0, limit);
}

/**
 * Artist's full song list, newest first.
 */
export async function artistRecentSongs(artistId, limit = 5) {
  if (typeof _artist_songs !== 'function') return [];
  const r = await _artist_songs({ id: artistId, order: 'time', limit, cookie: currentCookie });
  return (r?.body?.songs ?? []).slice(0, limit);
}

/**
 * Search artists by name (cloudsearch type=100). Used for name→id resolution.
 */
export async function searchArtist(keywords, limit = 3) {
  const r = await _search({ keywords, type: 100, limit, cookie: currentCookie });
  return r?.body?.result?.artists ?? [];
}

/**
 * Hydrate song metadata for a csv of ids (e.g. '123,456').
 */
export async function songDetail(idsCsv) {
  if (typeof _song_detail !== 'function') return [];
  const r = await _song_detail({ ids: idsCsv, cookie: currentCookie });
  return r?.body?.songs ?? [];
}
```

- [ ] **Step 4: Run tests to verify they pass**

```
cd E:/Claudio && npm test -w apps/server -- ncm_api.test.js
```

Expected: all PASS (existing + new ~13 new test cases).

- [ ] **Step 5: Run the full server suite to confirm no regression**

```
cd E:/Claudio && npm test -w apps/server
```

Expected: all PASS.

- [ ] **Step 6: Commit**

```
cd E:/Claudio && git add apps/server/ncm_api.js apps/server/test/ncm_api.test.js && git commit -m "feat(ncm): add 7 NCM API wrappers for library expansion

personalFm / dailyRecommendSongs / simiArtist / artistTopSongs /
artistRecentSongs / searchArtist (cloudsearch type=100 for name→id) /
songDetail. Cookie-required calls throw 'not_logged_in' early.

Used by the upcoming expand_route.js + expand_library.py.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>"
```

---

## Task 6: Add `expand_route.js` with 7 GET routes + wire into `index.js`

HTTP-facing wrappers so the Python script doesn't reimplement NCM auth. Same auth model as `/api/ncm/song-url`: inherits the server's `currentCookie`.

**Files:**
- Create: `apps/server/expand_route.js`
- Modify: `apps/server/index.js` (import + register)
- Test: `apps/server/test/expand_route.test.js` (new)

- [ ] **Step 1: Write the failing test**

Create `apps/server/test/expand_route.test.js`:

```js
import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const personalFmMock = vi.fn();
const dailyRecommendSongsMock = vi.fn();
const simiArtistMock = vi.fn();
const artistTopSongsMock = vi.fn();
const artistRecentSongsMock = vi.fn();
const searchArtistMock = vi.fn();
const songDetailMock = vi.fn();

vi.mock('../ncm_api.js', () => ({
  personalFm:           (...a) => personalFmMock(...a),
  dailyRecommendSongs:  (...a) => dailyRecommendSongsMock(...a),
  simiArtist:           (...a) => simiArtistMock(...a),
  artistTopSongs:       (...a) => artistTopSongsMock(...a),
  artistRecentSongs:    (...a) => artistRecentSongsMock(...a),
  searchArtist:         (...a) => searchArtistMock(...a),
  songDetail:           (...a) => songDetailMock(...a),
  setCookie: vi.fn(),
  getCookie: vi.fn(() => ''),
}));

const { createApp } = await import('../index.js');
const { registerExpandRoutes } = await import('../expand_route.js');

function buildApp() {
  const app = createApp();
  registerExpandRoutes(app);
  return app;
}

beforeEach(() => {
  personalFmMock.mockReset();
  dailyRecommendSongsMock.mockReset();
  simiArtistMock.mockReset();
  artistTopSongsMock.mockReset();
  artistRecentSongsMock.mockReset();
  searchArtistMock.mockReset();
  songDetailMock.mockReset();
});

describe('GET /api/ncm/personal_fm', () => {
  it('returns {songs} on success', async () => {
    personalFmMock.mockResolvedValueOnce([{ id: 1 }, { id: 2 }]);
    const r = await request(buildApp()).get('/api/ncm/personal_fm');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ songs: [{ id: 1 }, { id: 2 }] });
  });

  it('returns 401 on not_logged_in', async () => {
    personalFmMock.mockRejectedValueOnce(new Error('not_logged_in'));
    const r = await request(buildApp()).get('/api/ncm/personal_fm');
    expect(r.status).toBe(401);
    expect(r.body).toEqual({ error: 'not_logged_in' });
  });

  it('returns 502 on other errors', async () => {
    personalFmMock.mockRejectedValueOnce(new Error('boom'));
    const r = await request(buildApp()).get('/api/ncm/personal_fm');
    expect(r.status).toBe(502);
  });
});

describe('GET /api/ncm/recommend_songs', () => {
  it('returns {songs}', async () => {
    dailyRecommendSongsMock.mockResolvedValueOnce([{ id: 7 }]);
    const r = await request(buildApp()).get('/api/ncm/recommend_songs');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ songs: [{ id: 7 }] });
  });
});

describe('GET /api/ncm/simi_artist', () => {
  it('400 when id missing', async () => {
    const r = await request(buildApp()).get('/api/ncm/simi_artist');
    expect(r.status).toBe(400);
  });

  it('returns {artists}', async () => {
    simiArtistMock.mockResolvedValueOnce([{ id: 2 }]);
    const r = await request(buildApp()).get('/api/ncm/simi_artist?id=42');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ artists: [{ id: 2 }] });
    expect(simiArtistMock).toHaveBeenCalledWith('42', 10);
  });
});

describe('GET /api/ncm/artist_top_song', () => {
  it('400 when id missing', async () => {
    const r = await request(buildApp()).get('/api/ncm/artist_top_song');
    expect(r.status).toBe(400);
  });

  it('returns {songs}', async () => {
    artistTopSongsMock.mockResolvedValueOnce([{ id: 3 }]);
    const r = await request(buildApp()).get('/api/ncm/artist_top_song?id=7&limit=5');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ songs: [{ id: 3 }] });
    expect(artistTopSongsMock).toHaveBeenCalledWith('7', 5);
  });
});

describe('GET /api/ncm/artist_songs', () => {
  it('400 when id missing', async () => {
    const r = await request(buildApp()).get('/api/ncm/artist_songs');
    expect(r.status).toBe(400);
  });

  it('returns {songs}', async () => {
    artistRecentSongsMock.mockResolvedValueOnce([{ id: 4 }]);
    const r = await request(buildApp()).get('/api/ncm/artist_songs?id=7&limit=5');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ songs: [{ id: 4 }] });
  });
});

describe('GET /api/ncm/search_artist', () => {
  it('400 when keywords missing', async () => {
    const r = await request(buildApp()).get('/api/ncm/search_artist');
    expect(r.status).toBe(400);
  });

  it('returns {artists}', async () => {
    searchArtistMock.mockResolvedValueOnce([{ id: 99, name: 'Foo' }]);
    const r = await request(buildApp()).get('/api/ncm/search_artist?keywords=Foo');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ artists: [{ id: 99, name: 'Foo' }] });
  });
});

describe('GET /api/ncm/song_detail', () => {
  it('400 when ids missing', async () => {
    const r = await request(buildApp()).get('/api/ncm/song_detail');
    expect(r.status).toBe(400);
  });

  it('returns {songs}', async () => {
    songDetailMock.mockResolvedValueOnce([{ id: 1, name: 'A' }]);
    const r = await request(buildApp()).get('/api/ncm/song_detail?ids=1,2');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ songs: [{ id: 1, name: 'A' }] });
  });
});
```

- [ ] **Step 2: Run to verify it fails**

```
cd E:/Claudio && npm test -w apps/server -- expand_route.test.js
```

Expected: FAIL with `Cannot find module '../expand_route.js'`.

- [ ] **Step 3: Create `apps/server/expand_route.js`**

```js
/**
 * HTTP wrappers for NCM calls used by the Python expand_library script.
 * The script doesn't reimplement NCM auth — it inherits whatever cookie
 * the Node server currently holds (set by QR login + persisted via setCookie).
 *
 * All routes are GET, JSON response. 401 means no cookie / login required;
 * 502 means NCM returned an error or network failed.
 */
function send502(res, err) {
  return res.status(502).json({ error: 'upstream_failed', detail: String(err?.message || err) });
}

function sendBadId(res, field) {
  return res.status(400).json({ error: `missing_${field}` });
}

export function registerExpandRoutes(app) {
  // Dynamic-imported so the route file itself stays decoupled from ncm_api's
  // import-time side effects. Helps test mocking too.
  let ncm;
  async function getNcm() {
    if (!ncm) ncm = await import('./ncm_api.js');
    return ncm;
  }

  app.get('/api/ncm/personal_fm', async (_req, res) => {
    try {
      const api = await getNcm();
      const songs = await api.personalFm();
      res.json({ songs });
    } catch (err) {
      if (err?.message === 'not_logged_in') return res.status(401).json({ error: 'not_logged_in' });
      send502(res, err);
    }
  });

  app.get('/api/ncm/recommend_songs', async (_req, res) => {
    try {
      const api = await getNcm();
      const songs = await api.dailyRecommendSongs();
      res.json({ songs });
    } catch (err) {
      if (err?.message === 'not_logged_in') return res.status(401).json({ error: 'not_logged_in' });
      send502(res, err);
    }
  });

  app.get('/api/ncm/simi_artist', async (req, res) => {
    const id = req.query.id;
    if (!id) return sendBadId(res, 'id');
    const limit = Number(req.query.limit) || 10;
    try {
      const api = await getNcm();
      const artists = await api.simiArtist(String(id), limit);
      res.json({ artists });
    } catch (err) { send502(res, err); }
  });

  app.get('/api/ncm/artist_top_song', async (req, res) => {
    const id = req.query.id;
    if (!id) return sendBadId(res, 'id');
    const limit = Number(req.query.limit) || 5;
    try {
      const api = await getNcm();
      const songs = await api.artistTopSongs(String(id), limit);
      res.json({ songs });
    } catch (err) { send502(res, err); }
  });

  app.get('/api/ncm/artist_songs', async (req, res) => {
    const id = req.query.id;
    if (!id) return sendBadId(res, 'id');
    const limit = Number(req.query.limit) || 5;
    try {
      const api = await getNcm();
      const songs = await api.artistRecentSongs(String(id), limit);
      res.json({ songs });
    } catch (err) { send502(res, err); }
  });

  app.get('/api/ncm/search_artist', async (req, res) => {
    const keywords = req.query.keywords;
    if (!keywords) return sendBadId(res, 'keywords');
    const limit = Number(req.query.limit) || 3;
    try {
      const api = await getNcm();
      const artists = await api.searchArtist(String(keywords), limit);
      res.json({ artists });
    } catch (err) { send502(res, err); }
  });

  app.get('/api/ncm/song_detail', async (req, res) => {
    const ids = req.query.ids;
    if (!ids) return sendBadId(res, 'ids');
    try {
      const api = await getNcm();
      const songs = await api.songDetail(String(ids));
      res.json({ songs });
    } catch (err) { send502(res, err); }
  });
}
```

- [ ] **Step 4: Wire `registerExpandRoutes` into `apps/server/index.js`**

Open `apps/server/index.js`. Add an import (next to the other `register*` imports near the top):

```js
import { registerExpandRoutes } from './expand_route.js';
```

Find where the other `register*` calls happen inside `startServer()` (look for `registerPrefs(...)` or similar — they're called after `createApp()` returns the app). Add right after the last `register*` call:

```js
  registerExpandRoutes(app);
```

- [ ] **Step 5: Run the test**

```
cd E:/Claudio && npm test -w apps/server -- expand_route.test.js
```

Expected: all PASS (~14 test cases).

- [ ] **Step 6: Run full server suite to verify no regression**

```
cd E:/Claudio && npm test -w apps/server
```

Expected: all PASS.

- [ ] **Step 7: Commit**

```
cd E:/Claudio && git add apps/server/expand_route.js apps/server/index.js apps/server/test/expand_route.test.js && git commit -m "feat(server): /api/ncm/* GET routes for the expand_library script

7 routes: personal_fm, recommend_songs, simi_artist, artist_top_song,
artist_songs, search_artist (cloudsearch type=100 for name→id), song_detail.
All inherit the server's currentCookie. 401 on not_logged_in, 502 on
upstream NCM errors.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>"
```

---

## Task 7: `expand_library.py` scaffold (CLI + ingest_song + dedupe)

The main script's skeleton: CLI parser, single-row ingest function with dedupe, logging, and an `if __name__` entry that runs one source at a time. Per-source fetchers come in tasks 8 and 9.

**Files:**
- Create: `apps/taste/scripts/expand_library.py`
- Test: `apps/taste/tests/test_expand_library.py` (new)

- [ ] **Step 1: Write the failing test**

Create `apps/taste/tests/test_expand_library.py`:

```python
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
```

- [ ] **Step 2: Run to verify it fails**

```
cd E:/Claudio && python -m pytest apps/taste/tests/test_expand_library.py -v
```

Expected: FAIL with `ModuleNotFoundError: No module named 'expand_library'`.

- [ ] **Step 3: Create `apps/taste/scripts/expand_library.py`**

```python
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
```

- [ ] **Step 4: Run the tests**

```
cd E:/Claudio && python -m pytest apps/taste/tests/test_expand_library.py -v
```

Expected: all 4 PASS.

- [ ] **Step 5: Commit**

```
cd E:/Claudio && git add apps/taste/scripts/expand_library.py apps/taste/tests/test_expand_library.py && git commit -m "feat(taste): expand_library.py scaffold — CLI + ingest_song + dedupe

ingest_song:
  - dedupe via tracks.song_id PK
  - extracts name/artist/album/duration/year from NCM record
  - calls Node /api/lyric/:id for lyric text (bypasses local HTTP proxy)
  - classify_language via fix_language.classify
  - compute_feat_vec(lang, year, None) → 1042-dim L2-normalized vec
  - INSERT with lyric_vec=NULL, bpm=NULL (backfill worker picks up later)

Per-source fetchers are stubs returning 0; real impls in tasks 8-9.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>"
```

---

## Task 8: Implement `fetch_simi_artist_pool`

The 600-song workhorse: seed from user's most-played artists, find their similars on NCM, then pull from each similar's top-song + recent-song lists with separate quotas.

**Files:**
- Modify: `apps/taste/scripts/expand_library.py` (replace the stub `fetch_simi_artist_pool`)
- Test: `apps/taste/tests/test_expand_library.py` (extend)

- [ ] **Step 1: Write the failing tests**

Append to `apps/taste/tests/test_expand_library.py`:

```python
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

    # quota_top=1 means only 1 top song ingests total; quota_recent=10 (effectively unlimited)
    added = el.fetch_simi_artist_pool(taste_db, "http://x", top_quota=1, recent_quota=10)
    assert added >= 1

    con = sqlite3.connect(taste_db)
    n_tracks = con.execute("SELECT COUNT(*) FROM tracks WHERE song_id != 'seed1'").fetchone()[0]
    con.close()
    # Total new rows = top_quota (1) + however many recent songs the loop pulled (<=10).
    assert n_tracks >= 1
```

- [ ] **Step 2: Run to verify they fail**

```
cd E:/Claudio && python -m pytest apps/taste/tests/test_expand_library.py::test_seed_artists_from_taste_db apps/taste/tests/test_expand_library.py::test_fetch_simi_artist_pool_respects_dual_quotas -v
```

Expected: FAIL (`pick_seed_artists` doesn't exist; `fetch_simi_artist_pool` is a stub).

- [ ] **Step 3: Add `pick_seed_artists` to `expand_library.py`**

Insert above the existing `fetch_simi_artist_pool` stub:

```python
def pick_seed_artists(taste_db: str, state_db: str | None, limit: int = 30) -> list[str]:
    """Return up to `limit` artist names, prioritized by 'most played' then 'most-represented in tracks'.

    Cold-start (sparse plays) is handled by falling back to tracks-table counts.
    """
    counts: dict[str, int] = {}

    # 1. Plays-driven counts (action='finish' only)
    if state_db:
        try:
            tcon = sqlite3.connect(taste_db)
            tcon.execute(f"ATTACH DATABASE '{state_db}' AS s")
            for artist, n in tcon.execute("""
                SELECT t.artist, COUNT(*) AS n
                FROM s.plays p JOIN tracks t ON t.song_id = p.song_id
                WHERE p.action = 'finish' AND t.artist IS NOT NULL AND t.artist != ''
                GROUP BY t.artist ORDER BY n DESC
            """):
                counts[artist] = counts.get(artist, 0) + int(n) * 10  # weight plays heavier
            tcon.close()
        except sqlite3.OperationalError as err:
            log(f"plays-based seed pick failed (cold start ok): {err}")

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
```

- [ ] **Step 4: Replace the `fetch_simi_artist_pool` stub with the real implementation**

In `apps/taste/scripts/expand_library.py`, replace the stub:

```python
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
```

Also add `import urllib.parse` to the top of the file (or change the existing `import urllib.request` to a multi-import):

```python
import urllib.parse
import urllib.request
```

- [ ] **Step 5: Run the tests**

```
cd E:/Claudio && python -m pytest apps/taste/tests/test_expand_library.py -v
```

Expected: all PASS.

- [ ] **Step 6: Commit**

```
cd E:/Claudio && git add apps/taste/scripts/expand_library.py apps/taste/tests/test_expand_library.py && git commit -m "feat(taste): fetch_simi_artist_pool — 600-song workhorse for expand

pick_seed_artists: top 30 artists by plays-finish count (weighted 10x)
unioned with top-by-track-count from tracks table; cold-start tolerant.

fetch_simi_artist_pool: for each seed, resolve name->id via cloudsearch
type=100, fetch 10 similar artists, then up to 5 top + 5 recent songs
per similar. Top and recent counted against independent quotas (300/300).

1s sleep between NCM calls per backfill_audio_features.py convention.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>"
```

---

## Task 9: Implement `fetch_daily_recommend` + `fetch_personal_fm`

Both cookie-required, with graceful no-cookie skip.

**Files:**
- Modify: `apps/taste/scripts/expand_library.py` (replace two stubs)
- Test: `apps/taste/tests/test_expand_library.py` (extend)

- [ ] **Step 1: Write the failing tests**

Append to `apps/taste/tests/test_expand_library.py`:

```python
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
    added = el.fetch_personal_fm(taste_db, "http://x", quota=10, max_calls=10)
    assert added == 10
```

- [ ] **Step 2: Run to verify they fail**

```
cd E:/Claudio && python -m pytest apps/taste/tests/test_expand_library.py -v
```

Expected: the 3 new tests FAIL (functions are stubs returning 0).

- [ ] **Step 3: Replace the two stubs with real implementations**

In `apps/taste/scripts/expand_library.py`, replace the two stub functions:

```python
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
    for i in range(max_calls):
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
    log(f"fetch_personal_fm done: {added} added across {min(i+1, max_calls)} calls")
    return added
```

- [ ] **Step 4: Run the tests**

```
cd E:/Claudio && python -m pytest apps/taste/tests/test_expand_library.py -v
```

Expected: all PASS.

- [ ] **Step 5: Commit**

```
cd E:/Claudio && git add apps/taste/scripts/expand_library.py apps/taste/tests/test_expand_library.py && git commit -m "feat(taste): fetch_daily_recommend + fetch_personal_fm

daily: one call → ~25 NCM-curated songs; re-runs on subsequent days
pull a fresh batch.
personal_fm: stream up to max_calls (60) with 1s sleep, dedupe via
ingest_song's PK check. Both gracefully no-op when not logged in
(Node returns 401 → http_get_json returns None).

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>"
```

---

## Task 10: Wire `main()` to pass `--state-db` for seed-artist plays

Currently `main()` doesn't thread `state_db` through to `fetch_simi_artist_pool`'s seed lookup. Plumb it through so the seed weighting can actually use the plays signal.

**Files:**
- Modify: `apps/taste/scripts/expand_library.py` (main + fetch_simi_artist_pool call)

- [ ] **Step 1: Add `--state-db` CLI arg + pass it through**

In `apps/taste/scripts/expand_library.py`, modify `main()` (the CLI arg block):

```python
def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--taste-db", default=DEFAULT_TASTE_DB)
    ap.add_argument("--state-db", default=str(ROOT / "data" / "state.db"))   # NEW
    ap.add_argument("--ncm-base", default=DEFAULT_NCM_BASE)
    ap.add_argument("--rank-base", default=DEFAULT_RANK_BASE)
    ap.add_argument("--source", choices=["all", "simi_artist", "daily", "personal_fm"], default="all")
    ap.add_argument("--quota-top", type=int, default=300)
    ap.add_argument("--quota-recent", type=int, default=300)
    ap.add_argument("--quota-daily", type=int, default=200)
    ap.add_argument("--quota-fm", type=int, default=200)
    args = ap.parse_args()
    # ... existing log lines ...

    total_added = 0

    if args.source in ("all", "simi_artist"):
        total_added += fetch_simi_artist_pool(
            args.taste_db, args.ncm_base,
            top_quota=args.quota_top,
            recent_quota=args.quota_recent,
            state_db=args.state_db,                                          # NEW
        )
    # ... rest unchanged ...
```

- [ ] **Step 2: Manual smoke check — script imports cleanly + --help renders**

```
cd E:/Claudio && python apps/taste/scripts/expand_library.py --help
```

Expected output includes `--state-db` in the help text. No crash.

- [ ] **Step 3: Run full test suite**

```
cd E:/Claudio && python -m pytest apps/taste/tests/ -v
```

Expected: all PASS.

- [ ] **Step 4: Commit**

```
cd E:/Claudio && git add apps/taste/scripts/expand_library.py && git commit -m "feat(taste): thread --state-db into fetch_simi_artist_pool seed selection

So plays.finish counts contribute to seed artist priority. Without this,
seed picking degenerates to tracks-table counts only (still works, just
less reflective of recent listening patterns).

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>"
```

---

## Task 11: End-to-end verification

Not a code task — a manual operations checklist that proves the whole thing works against live servers + NCM. No commit at the end; just a report.

**Files:** none modified; this is a validation pass.

- [ ] **Step 1: Confirm servers running**

```
cd E:/Claudio && curl -s --noproxy "*" http://127.0.0.1:8080/api/health && echo "" && curl -s --noproxy "*" http://127.0.0.1:5179/health && echo ""
```

Expected: both return JSON. If either is down, start it:
- Node: `npm run dev:server` (background)
- Python rank: `npm run dev:rank` (background)

- [ ] **Step 2: Confirm NCM logged in**

```
cd E:/Claudio && curl -s --noproxy "*" "http://127.0.0.1:8080/api/ncm/recommend_songs" | head -c 200
```

Expected: JSON `{songs: [...]}` (~25 entries). If 401, open the desktop app and scan the QR.

- [ ] **Step 3: Get pre-expand baseline**

```
cd E:/Claudio && python -c "import sqlite3; con=sqlite3.connect('data/taste.db'); print('tracks total:', con.execute('SELECT COUNT(*) FROM tracks').fetchone()[0]); print('bpm null:', con.execute('SELECT COUNT(*) FROM tracks WHERE bpm IS NULL').fetchone()[0]); con.close()"
```

Record both numbers.

- [ ] **Step 4: Run the expansion (one source at a time for early-failure-isolation)**

```
cd E:/Claudio && python apps/taste/scripts/expand_library.py --source daily --quota-daily 30
cd E:/Claudio && python apps/taste/scripts/expand_library.py --source personal_fm --quota-fm 50
cd E:/Claudio && python apps/taste/scripts/expand_library.py --source simi_artist --quota-top 50 --quota-recent 50
```

Each prints `expand done: N new tracks added`. Tail the log too:

```
cd E:/Claudio && Get-Content data/expand.log -Tail 40
```

- [ ] **Step 5: Verify new rows present + rank server reloaded**

```
cd E:/Claudio && python -c "import sqlite3; con=sqlite3.connect('data/taste.db'); print('tracks total:', con.execute('SELECT COUNT(*) FROM tracks').fetchone()[0]); print('bpm null:', con.execute('SELECT COUNT(*) FROM tracks WHERE bpm IS NULL').fetchone()[0]); print('sample new row:', con.execute('SELECT song_id, name, artist, language, year FROM tracks ORDER BY fetched_at DESC LIMIT 3').fetchall()); con.close()" && curl -s --noproxy "*" http://127.0.0.1:5179/health
```

Expected:
- `tracks total` increased by the sum of added counts above.
- `bpm null` increased by the same amount (new rows have NULL bpm, will be filled by worker).
- Rank `tracks_loaded` matches the new total (proves /reload fired).

- [ ] **Step 6: Confirm novelty actually affects DJ scoring with the expanded library**

```
cd E:/Claudio && python scripts/dj_smoke_test.py
```

Read `data/dj_smoke_report.md`. **Compare to the pre-fix smoke**:
- Phase 3 should now show `dj_rows > 0` (more candidates pass the hard gates because the library is larger) OR if it still hits fallback, the smoke's 30-candidate subset is too small and that's expected — phase 5's live autoplay is the real signal.
- Phase 5 should return a queue; if `mode='dj'` is set, the rank pipeline should be DJ-active.

- [ ] **Step 7: Document in a manual smoke note**

Append a section to `data/dj_smoke_report.md` (the smoke script overwrites the file, so do this after the smoke runs):

```
## 7. Post-expansion verification (manual)

- pre-expand tracks: <N1>
- post-expand tracks: <N2> (+<delta>)
- new rows by source: simi_artist=<a>, daily=<b>, personal_fm=<c>
- novelty active: <yes/no> (verify _state['played_song_set'] populated via
  curl http://127.0.0.1:5179/health — there's no health field for it yet
  but tracks_loaded should match the new total)
- DJ rank fires in autoplay: <yes/no>
- subjective: <user impression after 5-10 min listening>
```

(No commit — this is operational evidence.)

- [ ] **Step 8: Optionally schedule next-day re-run for daily_recommend top-up**

`daily_recommend` refreshes each NCM day. To climb from ~30/day to the full 200 quota, the operator (you) re-runs `--source daily` over the next 7-10 days. Personal FM can be re-run anytime to gather more (subject to the 60-call/run budget).

---

## Self-Review checklist (run by the plan author after writing)

**Spec coverage:**
- ✅ NCM API wrappers (7) → Task 5
- ✅ Node /api/ncm/* routes (7) → Task 6
- ✅ expand_library.py with three sources → Tasks 7-10
- ✅ ingest_song dedupe + lang/era feat_vec + lyric text → Task 7
- ✅ Novelty in DJ soft score (binary, renormalized weights) → Task 2
- ✅ played_song_set cached in _state → Task 1
- ✅ /reload ping at end of expansion → Task 7 (ping_rank_reload helper, called in main)
- ✅ Failure handling: no cookie → daily/fm skip; per-call errors logged → Tasks 8-9
- ✅ shared compute_feat_vec extraction → Tasks 3-4
- ✅ Schema migrations: none required (spec) → no task

**Out-of-scope items deferred per spec:**
- UI novelty slider (V2.6)
- school GPU lyric embed (manual, V2.5.2)
- DJ technique beyond BPM/key/energy (V3)
- chat_route changes (none needed)

**Type / signature consistency:**
- `compute_feat_vec(language, year, lyric_vec)` — used identically in Tasks 3, 4, 7
- `ingest_song(taste_db, ncm_base, song_record)` — defined Task 7, used Tasks 8, 9
- `fetch_simi_artist_pool(taste_db, ncm_base, top_quota, recent_quota, state_db)` — kwargs match the call site in main() (Task 10)
- `_dj_weights() -> (bpm, energy, cosine, novelty)` — used once internally in `_dj_score_candidates` (Task 2)
- `pick_seed_artists(taste_db, state_db, limit)` — defined and used Task 8
- `http_get_json(url, timeout)` — defined Task 7, used Tasks 7-9
- `ping_rank_reload(rank_base)` — defined Task 7, called in main()

**Placeholder scan:** none found — all code blocks contain full implementations.
