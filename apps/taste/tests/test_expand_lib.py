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
