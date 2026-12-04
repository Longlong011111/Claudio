"""Local open-source neural TTS powered by Piper VITS (piper-tts, MIT).

Keeps ONNX voice sessions warm in memory inside apps/taste/server.py so DJ
intros and Chinese assistant replies synthesize in ~0.2-1.3s on CPU with
zero network dependencies, zero API keys, and zero 403 errors.
"""
from __future__ import annotations

import io
import os
import re
import threading
import time
import wave
from pathlib import Path

_REPO_ROOT = Path(__file__).resolve().parents[2]
_MODEL_DIR = Path(
    os.environ.get("CLAUDIO_PIPER_DIR", str(_REPO_ROOT / "data" / "cache" / "models" / "piper"))
)
DEFAULT_VOICE_EN = os.environ.get("CLAUDIO_PIPER_VOICE_EN", "en_US-ryan-high")
DEFAULT_VOICE_ZH = os.environ.get("CLAUDIO_PIPER_VOICE_ZH", "zh_CN-huayan-medium")

_CJK_RE = re.compile(r"[\u4e00-\u9fff]")

_lock = threading.Lock()
_voices: dict[str, object] = {}


def _resolve_model_path(voice_name: str) -> Path | None:
    safe = Path(voice_name).name
    if not safe.endswith(".onnx"):
        safe = f"{safe}.onnx"
    p = _MODEL_DIR / safe
    return p if p.exists() else None


def is_available() -> bool:
    if not (_resolve_model_path(DEFAULT_VOICE_EN) or _resolve_model_path(DEFAULT_VOICE_ZH)):
        return False
    try:
        import piper_tts  # noqa: F401
        return True
    except Exception:
        try:
            import piper  # noqa: F401
            return True
        except Exception:
            return False


def _load_voice(voice_name: str):
    if voice_name in _voices:
        return _voices[voice_name]
    model_path = _resolve_model_path(voice_name)
    if not model_path:
        raise FileNotFoundError(f"Piper voice model not found: {_MODEL_DIR / (voice_name + '.onnx')}")
    try:
        from piper_tts import PiperVoice
    except ImportError:
        from piper import PiperVoice

    t0 = time.time()
    v = PiperVoice.load(str(model_path))
    _voices[voice_name] = v
    ms = int((time.time() - t0) * 1000)
    print(f"[tts/piper] loaded {model_path.name} in {ms}ms", flush=True)
    return v


def prewarm() -> None:
    """Preload default English voice in background so first DJ intro has zero cold load."""
    if not is_available():
        return
    try:
        with _lock:
            if _resolve_model_path(DEFAULT_VOICE_EN):
                _load_voice(DEFAULT_VOICE_EN)
    except Exception as err:
        print(f"[tts/piper] prewarm skipped: {err}", flush=True)


def synth_wav_bytes(text: str, voice: str | None = None) -> tuple[bytes, str]:
    """Synthesize text to PCM WAV bytes. Returns (wav_bytes, voice_name_used)."""
    clean = (text or "").strip()
    if not clean:
        raise ValueError("empty text")

    has_cjk = bool(_CJK_RE.search(clean))
    chosen = voice or (DEFAULT_VOICE_ZH if has_cjk else DEFAULT_VOICE_EN)
    if not _resolve_model_path(chosen):
        fallback = DEFAULT_VOICE_EN if chosen != DEFAULT_VOICE_EN else DEFAULT_VOICE_ZH
        if _resolve_model_path(fallback):
            chosen = fallback

    with _lock:
        engine = _load_voice(chosen)
        sr = int(engine.config.sample_rate)
        # Prepend 450ms silence so Windows/Bluetooth/Chromium audio pipelines wake
        # cleanly before the first syllable; append 250ms breath before music starts.
        lead_silence = b"\x00\x00" * int(sr * 0.45)
        tail_silence = b"\x00\x00" * int(sr * 0.25)
        buf = io.BytesIO()
        with wave.open(buf, "wb") as wf:
            wf.setframerate(sr)
            wf.setsampwidth(2)
            wf.setnchannels(1)
            wf.writeframes(lead_silence)
            engine.synthesize_wav(clean, wf, set_wav_format=False)
            wf.writeframes(tail_silence)
        return buf.getvalue(), chosen
