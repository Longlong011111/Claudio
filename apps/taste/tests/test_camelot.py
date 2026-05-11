"""Camelot wheel compatibility table tests."""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

from camelot import compat, CAMELOT_KEYS


def test_same_key_full_compat():
    assert compat("8B", "8B") == 1.0

def test_adjacent_key_compat():
    assert compat("8B", "7B") == 0.7
    assert compat("8B", "9B") == 0.7

def test_relative_major_minor():
    assert compat("8B", "8A") == 0.5

def test_distant_key():
    assert compat("8B", "2B") == 0.0

def test_invalid_key_returns_zero():
    assert compat("not-a-key", "8B") == 0.0
    assert compat("8B", "") == 0.0
    assert compat(None, "8B") == 0.0

def test_all_keys_exist():
    assert len(CAMELOT_KEYS) == 24

def test_wraparound_adjacency():
    assert compat("12B", "1B") == 0.7
    assert compat("1B", "12B") == 0.7
