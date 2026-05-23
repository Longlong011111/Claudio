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
