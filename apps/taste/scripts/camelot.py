"""Camelot wheel compatibility table.

24 keys: 1A-12A (minor) and 1B-12B (major).

Compatibility scores between two keys:
  1.0  — same key
  0.7  — adjacent on wheel (±1 step, same letter, with 12<->1 wraparound)
  0.5  — same number, different letter (relative major/minor)
  0.0  — anywhere else
"""
from __future__ import annotations

CAMELOT_KEYS = [
    f"{n}{lt}" for lt in ("A", "B") for n in range(1, 13)
]


def _parse(key: str) -> tuple[int, str] | None:
    if not isinstance(key, str) or not key:
        return None
    if len(key) < 2:
        return None
    letter = key[-1].upper()
    if letter not in ("A", "B"):
        return None
    try:
        number = int(key[:-1])
    except ValueError:
        return None
    if not 1 <= number <= 12:
        return None
    return number, letter


def compat(a: str | None, b: str | None) -> float:
    """Compatibility score between two Camelot keys (0.0-1.0)."""
    pa = _parse(a) if isinstance(a, str) else None
    pb = _parse(b) if isinstance(b, str) else None
    if pa is None or pb is None:
        return 0.0
    na, la = pa
    nb, lb = pb

    if na == nb and la == lb:
        return 1.0
    if na == nb and la != lb:
        return 0.5
    if la == lb:
        diff = abs(na - nb)
        if diff == 1 or diff == 11:
            return 0.7
    return 0.0
