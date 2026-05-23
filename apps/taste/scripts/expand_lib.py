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
