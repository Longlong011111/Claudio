"""Tests for audio_features module."""
from __future__ import annotations

import sys
from pathlib import Path
from unittest.mock import patch

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

from audio_features import derive_outro, extract_features, AnalysisFailed


# --- derive_outro: pure-function tests ---

def test_derive_outro_detects_fade_in_last_30s():
    energy = np.ones(60, dtype=np.float32)
    energy[50:] = np.linspace(1.0, 0.1, 10)
    start, dur = derive_outro(energy, total_ms=60_000)
    assert 51_000 <= start <= 56_000
    assert dur == 60_000 - start
    assert 4_000 <= dur <= 12_000

def test_derive_outro_fallback_when_no_outro_detected():
    energy = np.ones(40, dtype=np.float32)
    start, dur = derive_outro(energy, total_ms=40_000)
    assert start == 34_000
    assert dur == 6_000

def test_derive_outro_clamps_duration_below_floor():
    energy = np.ones(60, dtype=np.float32)
    energy[59] = 0.1
    start, dur = derive_outro(energy, total_ms=60_000)
    assert dur == 4_000
    assert start == 60_000 - 4_000

def test_derive_outro_clamps_duration_above_ceiling():
    energy = np.ones(60, dtype=np.float32)
    energy[40:] = np.linspace(1.0, 0.1, 20)
    start, dur = derive_outro(energy, total_ms=60_000)
    assert dur == 12_000
    assert start == 60_000 - 12_000


# --- extract_features: mocked-librosa unit tests ---

def _fake_librosa_load(*_args, **_kwargs):
    sr = 22050
    duration = 30
    y = np.random.RandomState(0).randn(sr * duration).astype(np.float32) * 0.1
    return y, sr

def test_extract_features_returns_expected_shape(tmp_path):
    fake_mp3 = tmp_path / "x.mp3"
    fake_mp3.write_bytes(b"")

    with patch("audio_features.librosa.load", side_effect=_fake_librosa_load), \
         patch("audio_features.librosa.beat.tempo", return_value=np.array([122.5])), \
         patch("audio_features.librosa.feature.chroma_cqt") as m_chroma, \
         patch("audio_features.librosa.feature.rms") as m_rms:
        m_chroma.return_value = np.eye(12, 12, dtype=np.float32)
        m_rms.return_value = np.full((1, 30), 0.5, dtype=np.float32)
        out = extract_features(str(fake_mp3))

    assert isinstance(out, dict)
    assert {"bpm", "music_key", "energy_curve", "outro_start_ms", "outro_duration_ms"} == set(out.keys())
    assert out["bpm"] == pytest.approx(122.5)
    assert out["music_key"] == "8B"
    assert isinstance(out["energy_curve"], np.ndarray)
    assert out["energy_curve"].dtype == np.float32

def test_extract_features_raises_on_librosa_error(tmp_path):
    fake_mp3 = tmp_path / "x.mp3"
    fake_mp3.write_bytes(b"")
    with patch("audio_features.librosa.load", side_effect=RuntimeError("decode fail")):
        with pytest.raises(AnalysisFailed):
            extract_features(str(fake_mp3))


# --- Integration test ---

def test_extract_features_on_real_audio(tmp_path):
    import soundfile as sf
    sr = 22050
    t = np.linspace(0, 5, sr * 5, endpoint=False)
    y = (0.3 * np.sin(2 * np.pi * 440 * t)).astype(np.float32)
    wav_path = tmp_path / "tone.wav"
    sf.write(wav_path, y, sr)

    out = extract_features(str(wav_path))
    assert out["bpm"] > 0
    assert out["music_key"] in {f"{n}{lt}" for n in range(1, 13) for lt in ("A", "B")}
    assert out["energy_curve"].size > 0
    assert out["outro_duration_ms"] >= 4_000
