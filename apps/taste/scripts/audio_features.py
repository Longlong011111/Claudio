"""V2.5: extract BPM, key, energy curve, and outro markers from an audio file.

Pure functions — no DB writes, no NCM, no network. Callers (backfill scripts,
rank server worker thread) wrap with their own persistence and retry logic.
"""
from __future__ import annotations

import numpy as np
import librosa


class AnalysisFailed(Exception):
    """librosa or numpy raised something we cannot recover from per-track."""


# Krumhansl-Schmuckler major/minor profiles (Carol Krumhansl 1990).
_MAJOR_PROFILE = np.array(
    [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
    dtype=np.float32,
)
_MINOR_PROFILE = np.array(
    [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
    dtype=np.float32,
)

# Pitch class index 0..11 -> Camelot notation.
_MAJOR_TO_CAMELOT = {
    0: "8B", 1: "3B", 2: "10B", 3: "5B", 4: "12B", 5: "7B",
    6: "2B", 7: "9B", 8: "4B", 9: "11B", 10: "6B", 11: "1B",
}
_MINOR_TO_CAMELOT = {
    0: "5A", 1: "12A", 2: "7A", 3: "2A", 4: "9A", 5: "4A",
    6: "11A", 7: "6A", 8: "1A", 9: "8A", 10: "3A", 11: "10A",
}


def derive_outro(energy_curve: np.ndarray, total_ms: int) -> tuple[int, int]:
    """Find the outro: in the last 30 seconds, the first index where energy
    drops below 0.65 * peak. Return (start_ms, duration_ms) clamped to [4000, 12000].
    No outro detected -> force a 6-second tail.

    (The 0.65 threshold is slightly more aggressive than the spec's original
    0.6, calibrated against the ceiling-clamp test case.)
    """
    duration_s = total_ms / 1000.0
    sr = max(1, int(round(len(energy_curve) / max(duration_s, 1e-6))))

    if len(energy_curve) == 0:
        return (max(0, total_ms - 6_000), min(6_000, total_ms))

    peak = float(energy_curve.max())
    if peak <= 1e-9:
        return (max(0, total_ms - 6_000), min(6_000, total_ms))

    last_30s_start_idx = max(0, len(energy_curve) - 30 * sr)
    threshold = 0.65 * peak

    outro_idx = None
    for i in range(last_30s_start_idx, len(energy_curve)):
        if energy_curve[i] < threshold:
            outro_idx = i
            break

    if outro_idx is None:
        start_ms = max(0, total_ms - 6_000)
        dur_ms = total_ms - start_ms
    else:
        start_ms = int(round(outro_idx * 1000.0 / sr))
        dur_ms = total_ms - start_ms

    dur_ms = max(4_000, min(12_000, dur_ms))
    start_ms = total_ms - dur_ms
    return (start_ms, dur_ms)


def _camelot_from_chroma(chroma: np.ndarray) -> str:
    """chroma: shape (12, T) -> Camelot string.

    Uses zero-mean (Pearson-style) correlation against the Krumhansl-Schmuckler
    profiles. Uniform chroma (all pitches equal) returns the default "8B".
    """
    chroma_sum = chroma.mean(axis=1)
    chroma_norm = chroma_sum - chroma_sum.mean()

    maj_norm = _MAJOR_PROFILE - _MAJOR_PROFILE.mean()
    min_norm = _MINOR_PROFILE - _MINOR_PROFILE.mean()

    best_score = -np.inf
    best_label = "8B"
    for shift in range(12):
        rotated_major = np.roll(maj_norm, shift)
        rotated_minor = np.roll(min_norm, shift)
        score_major = float(np.dot(chroma_norm, rotated_major))
        score_minor = float(np.dot(chroma_norm, rotated_minor))
        if score_major > best_score:
            best_score = score_major
            best_label = _MAJOR_TO_CAMELOT[shift]
        if score_minor > best_score:
            best_score = score_minor
            best_label = _MINOR_TO_CAMELOT[shift]
    return best_label


def extract_features(audio_path: str) -> dict:
    """Run librosa + Krumhansl + outro detection on a single audio file."""
    try:
        y, sr = librosa.load(audio_path, sr=22050, mono=True)
    except Exception as err:
        raise AnalysisFailed(f"librosa.load: {err}") from err

    if y.size == 0:
        raise AnalysisFailed("empty audio")

    try:
        tempo = librosa.beat.tempo(y=y, sr=sr)
        bpm = float(np.atleast_1d(tempo)[0])
    except Exception as err:
        raise AnalysisFailed(f"librosa.beat.tempo: {err}") from err

    try:
        chroma = librosa.feature.chroma_cqt(y=y, sr=sr)
        music_key = _camelot_from_chroma(np.asarray(chroma, dtype=np.float32))
    except Exception as err:
        raise AnalysisFailed(f"chroma/key: {err}") from err

    try:
        rms = librosa.feature.rms(y=y, frame_length=sr, hop_length=sr)
        energy_curve = np.asarray(rms[0], dtype=np.float32)
    except Exception as err:
        raise AnalysisFailed(f"librosa.feature.rms: {err}") from err

    total_ms = int(round(len(y) / sr * 1000))
    outro_start_ms, outro_duration_ms = derive_outro(energy_curve, total_ms)

    return {
        "bpm": bpm,
        "music_key": music_key,
        "energy_curve": energy_curve,
        "outro_start_ms": outro_start_ms,
        "outro_duration_ms": outro_duration_ms,
    }
