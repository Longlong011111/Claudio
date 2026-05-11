"""Phase F: localhost ranking service.

Loads profile.vec + every track's feat_vec into memory at startup, then serves:

  GET  /health                     liveness + sample_count + loaded_at
  POST /rank   {candidates: [id]}  cosine-ranked list, recency-discounted
  POST /reload                     reread taste.db (call after build_profile.py)

Design choices:
  * stdlib only (no fastapi/flask) so this runs on the same venv as the
    taste/ scripts; no extra pip install.
  * ThreadingHTTPServer — every request hits a short-lived handler; numpy
    ops release the GIL so two concurrent /rank calls are fine.
  * Score = cosine(profile, feat_vec) * (RECENCY_DISCOUNT if played in the
    last RECENCY_WINDOW_MS else 1.0). No artist-dedup filter — user wants
    to see streaks from the same artist if signal is strong.
  * Candidate pool is whatever the caller passes in (Phase G spec).
"""

from __future__ import annotations

import argparse
import json
import os
import signal
import sqlite3
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

import numpy as np

# Enable `from build_profile import build_profile` for /rebuild.
sys.path.insert(0, str(Path(__file__).parent / "scripts"))
from build_profile import build_profile as _build_profile  # noqa: E402


DEFAULT_TASTE_DB = os.environ.get("CLAUDIO_TASTE_DB", "E:/Claudio/data/taste.db")
DEFAULT_STATE_DB = os.environ.get("CLAUDIO_STATE_DB", "E:/Claudio/data/state.db")
DEFAULT_HOST = os.environ.get("CLAUDIO_RANK_HOST", "127.0.0.1")
DEFAULT_PORT = int(os.environ.get("CLAUDIO_RANK_PORT", "5179"))
DEFAULT_PROFILE_ID = int(os.environ.get("CLAUDIO_PROFILE_ID", "0"))

RECENCY_WINDOW_MS = 72 * 3600 * 1000  # last 3 days
RECENCY_DISCOUNT = 0.7                 # soft mute, don't hard-ban
# Score assigned to tracks not in taste.db (new songs Claude recommends). Giving
# them a neutral mid-range value lets fresh finds slot between "great fit" and
# "poor fit" known tracks rather than being banished to the tail.
UNKNOWN_EXPLORATION_SCORE = float(os.environ.get("CLAUDIO_UNKNOWN_SCORE", "0.5"))


def ensure_tracks_columns(taste_db_path: str) -> None:
    """V2.5: auto-migrate the tracks table to add audio-feature columns.

    Idempotent — uses PRAGMA table_info to skip columns that already exist.
    Called once at server startup.
    """
    new_cols = [
        ("bpm", "REAL"),
        ("music_key", "TEXT"),
        ("energy_curve", "BLOB"),
        ("outro_start_ms", "INTEGER"),
        ("outro_duration_ms", "INTEGER"),
    ]
    _ALLOWED_TYPES = {"REAL", "TEXT", "BLOB", "INTEGER"}
    for name, sqltype in new_cols:
        if not name.isidentifier():
            raise ValueError(f"invalid column name: {name!r}")
        if sqltype not in _ALLOWED_TYPES:
            raise ValueError(f"invalid column type: {sqltype!r}")
    con = sqlite3.connect(taste_db_path)
    try:
        existing = {row[1] for row in con.execute("PRAGMA table_info(tracks)")}
        if not existing:
            # tracks table doesn't exist yet (will be created by build_profile);
            # nothing to migrate.
            return
        for name, sqltype in new_cols:
            if name in existing:
                continue
            con.execute(f"ALTER TABLE tracks ADD COLUMN {name} {sqltype}")
        con.commit()
    finally:
        con.close()


_lock = threading.RLock()
_state: dict = {
    "profile":       None,   # np.ndarray shape (1042,), L2-normalized
    "feat_by_sid":   {},     # song_id(str) -> np.ndarray (1042,)
    "sample_count":  0,
    "profile_ts":    0,
    "loaded_at":     0,
    "taste_db":      DEFAULT_TASTE_DB,
    "state_db":      DEFAULT_STATE_DB,
    "profile_id":    DEFAULT_PROFILE_ID,
}

_scan_event = threading.Event()
_shutdown_event = threading.Event()
_backfill_thread = None


def load_state() -> tuple[bool, str]:
    try:
        con = sqlite3.connect(_state["taste_db"])
    except sqlite3.OperationalError as err:
        with _lock:
            _state["profile"] = None
            _state["feat_by_sid"] = {}
            _state["sample_count"] = 0
            _state["profile_ts"] = 0
            _state["loaded_at"] = int(time.time() * 1000)
        return False, f"taste.db unreadable ({err}); ranking disabled"

    try:
        row = con.execute(
            "SELECT vec, sample_count, updated_at FROM profile WHERE id = ?",
            (_state["profile_id"],),
        ).fetchone()
        feat_by_sid: dict[str, np.ndarray] = {}
        for sid, blob in con.execute(
            "SELECT song_id, feat_vec FROM tracks WHERE feat_vec IS NOT NULL"
        ):
            feat_by_sid[str(sid)] = np.frombuffer(blob, dtype=np.float32)
    finally:
        con.close()

    if not row:
        with _lock:
            _state["profile"] = None
            _state["feat_by_sid"] = feat_by_sid
            _state["sample_count"] = 0
            _state["profile_ts"] = 0
            _state["loaded_at"] = int(time.time() * 1000)
        return False, (
            f"profile id={_state['profile_id']} not found; "
            f"ranking will pass through until build_profile.py is run"
        )

    vec_blob, sample_count, updated_at = row
    profile = np.frombuffer(vec_blob, dtype=np.float32)

    with _lock:
        _state["profile"] = profile
        _state["feat_by_sid"] = feat_by_sid
        _state["sample_count"] = sample_count
        _state["profile_ts"] = updated_at
        _state["loaded_at"] = int(time.time() * 1000)
    return True, f"loaded profile + {len(feat_by_sid)} tracks"


def recent_play_set(candidates: list[str], now_ms: int) -> set[str]:
    if not candidates:
        return set()
    since = now_ms - RECENCY_WINDOW_MS
    qmarks = ",".join("?" * len(candidates))
    con = sqlite3.connect(_state["state_db"])
    try:
        rows = con.execute(
            f"SELECT DISTINCT song_id FROM plays "
            f"WHERE ts >= ? AND song_id IN ({qmarks})",
            [since, *candidates],
        ).fetchall()
    finally:
        con.close()
    return {str(r[0]) for r in rows}


def rank(candidates: list[str], now_ms: int,
         pool_order: dict[str, int] | None = None) -> list[dict]:
    with _lock:
        profile = _state["profile"]
        feat_by_sid = _state["feat_by_sid"]

    if profile is None:
        return [
            {"song_id": str(sid), "score": 0.0, "cosine": None,
             "recent": False, "reason": "no profile loaded"}
            for sid in candidates
        ]

    recent = recent_play_set(candidates, now_ms)
    out: list[dict] = []
    for arr_idx, sid in enumerate(candidates):
        sid_s = str(sid)
        vec = feat_by_sid.get(sid_s)
        if vec is None:
            if pool_order is not None and sid_s in pool_order:
                idx = pool_order[sid_s]
            else:
                idx = arr_idx
            score = UNKNOWN_EXPLORATION_SCORE - 0.001 * idx
            out.append({
                "song_id": sid_s,
                "score":   round(score, 6),
                "cosine":  None,
                "recent":  False,
                "reason":  "unknown (exploration)",
            })
            continue
        cos = float(np.dot(profile, vec))
        is_recent = sid_s in recent
        score = cos * (RECENCY_DISCOUNT if is_recent else 1.0)
        out.append({
            "song_id": sid_s,
            "score":   round(score, 6),
            "cosine":  round(cos, 6),
            "recent":  is_recent,
        })
    out.sort(key=lambda r: r["score"], reverse=True)
    return out


def _backfill_loop():
    """Background worker that periodically runs the audio-feature backfill.

    Wakes every 30 minutes OR when /backfill/scan pings _scan_event.
    """
    # Lazy import keeps librosa out of code paths that don't use the worker.
    # If the import itself fails, log it and quit the thread — the rest of
    # the server keeps running, but /backfill/scan will no-op (which is
    # acceptable: a missing librosa is a deploy bug, not a runtime one).
    try:
        sys.path.insert(0, str(Path(__file__).parent / "scripts"))
        from backfill_audio_features import backfill_one_pass
    except Exception as err:
        print(f"[backfill] worker disabled (import failed): {err}", file=sys.stderr)
        return

    # Snapshot taste_db once — it's set in main() before this thread starts
    # and is read-only thereafter. Avoids implicit dependency on _state mutation.
    taste_db = _state["taste_db"]

    while not _shutdown_event.is_set():
        try:
            ncm_base = os.environ.get("CLAUDIO_NCM_BASE", "http://127.0.0.1:8080")
            backfill_one_pass(taste_db, ncm_base, limit=5)
        except Exception as err:
            print(f"[backfill] worker error: {err}", file=sys.stderr)
        # Wait 30 minutes OR until externally pinged via /backfill/scan.
        _scan_event.wait(timeout=1800)
        _scan_event.clear()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        sys.stderr.write(f"[rank] {self.address_string()} {fmt % args}\n")

    def _send(self, status: int, body: dict):
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/health":
            with _lock:
                self._send(200, {
                    "status":             "ok",
                    "profile_loaded":     _state["profile"] is not None,
                    "sample_count":       _state["sample_count"],
                    "tracks_loaded":      len(_state["feat_by_sid"]),
                    "profile_updated_at": _state["profile_ts"],
                    "loaded_at":          _state["loaded_at"],
                    "recency_window_ms":  RECENCY_WINDOW_MS,
                    "recency_discount":   RECENCY_DISCOUNT,
                })
            return
        self._send(404, {"error": "not found"})

    def do_POST(self):
        path = urlparse(self.path).path
        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length) if length else b""
            body = json.loads(raw.decode("utf-8")) if raw else {}
        except Exception as e:
            self._send(400, {"error": f"bad json: {e}"})
            return

        if path == "/reload":
            ok, msg = load_state()
            self._send(200 if ok else 500,
                       {"status": "ok" if ok else "error", "message": msg})
            return

        if path == "/rebuild":
            now_ms = int(body.get("now_ms") or time.time() * 1000)
            try:
                stats = _build_profile(
                    taste_db=_state["taste_db"],
                    state_db=_state["state_db"],
                    profile_id=_state["profile_id"],
                    now_ms=now_ms,
                    verbose=False,
                )
            except Exception as e:
                self._send(500, {"status": "error", "message": f"rebuild failed: {e}"})
                return
            ok, msg = load_state()
            self._send(200, {
                "status":       "ok" if ok else "warn",
                "reload":       msg,
                "sample_count": stats["sample_count"],
                "raw_norm":     round(stats["raw_norm"], 4),
                "updated_at":   stats["updated_at"],
            })
            return

        if path == "/backfill/scan":
            _scan_event.set()
            self._send(200, {"status": "scheduled"})
            return

        if path == "/rank":
            cands = body.get("candidates") or []
            if not isinstance(cands, list):
                self._send(400, {"error": "candidates must be a list"})
                return
            pool_order = body.get("pool_order")
            if pool_order is not None:
                if not isinstance(pool_order, dict):
                    self._send(400, {"error": "pool_order must be an object"})
                    return
                try:
                    pool_order = {str(k): int(v) for k, v in pool_order.items()}
                except (TypeError, ValueError) as e:
                    self._send(400, {"error": f"pool_order values must be ints: {e}"})
                    return
            now_ms = int(body.get("now_ms") or time.time() * 1000)
            ranked = rank(
                [str(s) for s in cands],
                now_ms,
                pool_order=pool_order,
            )
            self._send(200, {"ranked": ranked, "now_ms": now_ms})
            return

        self._send(404, {"error": "not found"})


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--taste-db",   default=DEFAULT_TASTE_DB)
    ap.add_argument("--state-db",   default=DEFAULT_STATE_DB)
    ap.add_argument("--host",       default=DEFAULT_HOST)
    ap.add_argument("--port",       type=int, default=DEFAULT_PORT)
    ap.add_argument("--profile-id", type=int, default=DEFAULT_PROFILE_ID)
    args = ap.parse_args()

    _state["taste_db"]   = args.taste_db
    _state["state_db"]   = args.state_db
    _state["profile_id"] = args.profile_id

    # Must run before load_state() — load_state SELECTs columns added here.
    ensure_tracks_columns(_state["taste_db"])
    ok, msg = load_state()
    print(f"[rank] {msg}", file=sys.stderr)
    # Don't bail on !ok: a missing profile is a valid "first run" state;
    # the server still accepts /rank and returns pass-through results.

    global _backfill_thread
    _backfill_thread = threading.Thread(target=_backfill_loop, daemon=True, name="backfill")
    _backfill_thread.start()
    print("[rank] backfill worker thread started", file=sys.stderr)

    srv = ThreadingHTTPServer((args.host, args.port), Handler)
    print(f"[rank] listening on http://{args.host}:{args.port}", file=sys.stderr)

    def _shutdown(_sig, _frm):
        print("[rank] shutting down", file=sys.stderr)
        _shutdown_event.set()
        _scan_event.set()
        threading.Thread(target=srv.shutdown, daemon=True).start()

    signal.signal(signal.SIGINT, _shutdown)
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, _shutdown)

    try:
        srv.serve_forever()
    finally:
        srv.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
