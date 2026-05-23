"""Overnight backfill — robust version.

Goal: process every track with bpm IS NULL until the library is fully covered or
a hard time/round budget is hit. Designed to run unattended.

Architecture:
  - Imports backfill_audio_features.backfill_one_pass directly so we can keep
    going past the underlying script's "stop on first all-failed batch" bug.
  - Health-checks Node (apps/server) before each round; pauses if it's down.
  - Adaptive cooldown: short pause after a productive round, long pause after
    a 0-delta round (NCM rate-limiting cooldown).
  - Clears -1 sentinels periodically so genuinely-transient failures get
    retried (true-permanent failures will just re-mark themselves -1).
  - Hard caps: 8-hour wall clock, 100 rounds, OR pending<=20.
"""
from __future__ import annotations

import os
import sqlite3
import sys
import time
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LOG = ROOT / "data" / "backfill.log"
TASTE_DB = str(ROOT / "data" / "taste.db")
NCM_BASE = "http://127.0.0.1:8080"

# Import the underlying function so we control the outer loop ourselves.
sys.path.insert(0, str(ROOT / "apps" / "taste" / "scripts"))
from backfill_audio_features import backfill_one_pass

# --- Tunables ---
INITIAL_WAIT_S = 900          # 15 min initial NCM cooldown
BATCH_SIZE = 10               # tracks per backfill_one_pass call
SHORT_PAUSE_S = 30            # between batches when productive
LONG_PAUSE_S = 600            # between batches when 0 delta (NCM rate-limited)
NODE_DOWN_PAUSE_S = 600       # back off 10 min if Node is unreachable
NODE_HEALTH_TIMEOUT_S = 5
HEALTH_FAILS_BEFORE_EXIT = 12  # ~2 hours of Node down → give up
BUDGET_HOURS = 8
MAX_BATCHES = 200
STOP_PENDING_THRESHOLD = 20    # done if pending <= this
SENTINEL_CLEAR_EVERY = 20      # clear -1 → NULL every N batches
NO_DELTA_STREAK_CAP = 20       # truly stuck if 20 zero-delta batches in a row


def log(msg: str) -> None:
    ts = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    line = f"[{ts}] {msg}"
    try:
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(line + "\n")
            f.flush()
    except Exception:
        pass
    try:
        print(line, flush=True)
    except Exception:
        pass


def count(query: str) -> int:
    try:
        con = sqlite3.connect(TASTE_DB)
        n = con.execute(query).fetchone()[0]
        con.close()
        return int(n or 0)
    except Exception as e:
        log(f"count query failed: {e}")
        return -1


def clear_sentinels() -> int:
    try:
        con = sqlite3.connect(TASTE_DB)
        cur = con.cursor()
        cur.execute("UPDATE tracks SET bpm=NULL WHERE bpm=-1")
        n = cur.rowcount
        con.commit()
        con.close()
        return n
    except Exception as e:
        log(f"clear sentinels failed: {e}")
        return -1


# Bypass system proxy (Clash/VPN) — localhost calls otherwise return 502.
_NO_PROXY_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def node_alive() -> bool:
    try:
        req = urllib.request.Request(
            f"{NCM_BASE}/api/health",
            headers={"User-Agent": "Claudio-backfill-monitor"},
        )
        with _NO_PROXY_OPENER.open(req, timeout=NODE_HEALTH_TIMEOUT_S) as resp:
            return resp.status == 200
    except Exception:
        return False


def main() -> None:
    log("=" * 70)
    log("ROBUST overnight backfill monitor")
    log(f"taste_db: {TASTE_DB}")
    log(f"ncm_base: {NCM_BASE}")
    log(f"budget: {BUDGET_HOURS}h, max batches: {MAX_BATCHES}")
    log(f"stop conditions: pending <= {STOP_PENDING_THRESHOLD} OR "
        f"{NO_DELTA_STREAK_CAP} zero-deltas in a row OR "
        f"{HEALTH_FAILS_BEFORE_EXIT} health-check failures")
    log("=" * 70)

    log(f"sleeping {INITIAL_WAIT_S}s before first batch (NCM cooldown)")
    time.sleep(INITIAL_WAIT_S)

    cleared = clear_sentinels()
    log(f"cleared {cleared} -1 sentinels at start (recover from prior transient errors)")

    start_time = datetime.now()
    deadline = start_time + timedelta(hours=BUDGET_HOURS)
    last_good = count("SELECT COUNT(*) FROM tracks WHERE bpm > 0")
    no_delta_streak = 0
    health_fail_streak = 0

    for batch_n in range(1, MAX_BATCHES + 1):
        # Budget check
        now = datetime.now()
        if now >= deadline:
            log(f"stop: {BUDGET_HOURS}h wall-clock budget exhausted")
            break

        # Stats snapshot
        good = count("SELECT COUNT(*) FROM tracks WHERE bpm > 0")
        pending = count("SELECT COUNT(*) FROM tracks WHERE bpm IS NULL")
        failed = count("SELECT COUNT(*) FROM tracks WHERE bpm = -1")
        elapsed = (now - start_time).total_seconds() / 60
        log(f"batch {batch_n} (elapsed {elapsed:.1f}min): "
            f"good={good} pending={pending} failed={failed}")

        if pending <= STOP_PENDING_THRESHOLD:
            log(f"stop: only {pending} pending (threshold {STOP_PENDING_THRESHOLD})")
            break

        # Periodic sentinel cleanup
        if batch_n > 1 and batch_n % SENTINEL_CLEAR_EVERY == 0:
            n = clear_sentinels()
            log(f"periodic clear: reset {n} sentinels back to NULL")

        # Health check
        if not node_alive():
            health_fail_streak += 1
            log(f"node down ({health_fail_streak}/{HEALTH_FAILS_BEFORE_EXIT}); "
                f"pausing {NODE_DOWN_PAUSE_S}s")
            if health_fail_streak >= HEALTH_FAILS_BEFORE_EXIT:
                log("stop: Node has been down for hours; exiting")
                break
            time.sleep(NODE_DOWN_PAUSE_S)
            continue
        health_fail_streak = 0

        # Run one backfill pass directly via import (bypass the script's
        # outer-loop "stop on all-failed batch" bug — we handle that here).
        try:
            done = backfill_one_pass(TASTE_DB, NCM_BASE, limit=BATCH_SIZE)
        except Exception as e:
            log(f"backfill_one_pass exception: {e}")
            done = 0

        new_good = count("SELECT COUNT(*) FROM tracks WHERE bpm > 0")
        delta = new_good - last_good
        log(f"batch {batch_n} done: backfill_one_pass returned {done}, "
            f"db delta=+{delta} (good now {new_good})")

        if delta <= 0:
            no_delta_streak += 1
            log(f"zero-delta streak {no_delta_streak}/{NO_DELTA_STREAK_CAP}; "
                f"pausing {LONG_PAUSE_S}s (NCM likely throttling)")
            if no_delta_streak >= NO_DELTA_STREAK_CAP:
                log("stop: too many zero-delta batches in a row; exiting")
                break
            time.sleep(LONG_PAUSE_S)
        else:
            no_delta_streak = 0
            log(f"productive; pausing {SHORT_PAUSE_S}s before next batch")
            time.sleep(SHORT_PAUSE_S)

        last_good = new_good

    # Final summary
    final_good = count("SELECT COUNT(*) FROM tracks WHERE bpm > 0")
    final_pending = count("SELECT COUNT(*) FROM tracks WHERE bpm IS NULL")
    final_failed = count("SELECT COUNT(*) FROM tracks WHERE bpm = -1")
    elapsed_h = (datetime.now() - start_time).total_seconds() / 3600
    log("=" * 70)
    log(f"DONE in {elapsed_h:.2f}h: good={final_good} "
        f"pending={final_pending} failed={final_failed}")
    log("=" * 70)


if __name__ == "__main__":
    main()
