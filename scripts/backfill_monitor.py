"""Overnight backfill monitor for V2.5 audio features.

Sleeps 20 min initially (NCM cooldown), then loops:
  - Check NULL / -1 / good counts in tracks
  - Run backfill_audio_features.py
  - Sleep 5 min between rounds
  - Stop when <=50 pending OR 3 consecutive rounds without progress

All output goes to data/backfill.log + stdout.
"""
from __future__ import annotations

import sqlite3
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LOG = ROOT / "data" / "backfill.log"
TASTE_DB = str(ROOT / "data" / "taste.db")
BACKFILL_SCRIPT = str(ROOT / "apps" / "taste" / "scripts" / "backfill_audio_features.py")
NCM_BASE = "http://127.0.0.1:8080"

INITIAL_WAIT = 1200       # 20 min cooldown for NCM rate-limit recovery
INTER_ROUND_WAIT = 300    # 5 min between rounds
MAX_ROUNDS = 30           # safety cap
STOP_THRESHOLD = 50       # stop when remaining NULL count drops below this
NO_PROGRESS_CAP = 3       # stop after N consecutive rounds with delta <= 0


def log(msg: str) -> None:
    ts = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    line = f"[{ts}] {msg}"
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(line + "\n")
        f.flush()
    print(line, flush=True)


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
        log(f"sentinel clear failed: {e}")
        return -1


def run_backfill() -> int:
    cmd = [
        sys.executable, BACKFILL_SCRIPT,
        "--taste-db", TASTE_DB,
        "--ncm-base", NCM_BASE,
    ]
    try:
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=3600)
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(result.stdout or "")
            f.write(result.stderr or "")
            f.flush()
        return result.returncode
    except Exception as e:
        log(f"backfill subprocess error: {e}")
        return -1


def main() -> None:
    log("=" * 60)
    log("overnight backfill monitor started")
    log(f"taste_db: {TASTE_DB}")
    log(f"ncm_base: {NCM_BASE}")
    log(f"initial wait: {INITIAL_WAIT}s, inter-round wait: {INTER_ROUND_WAIT}s")
    log("=" * 60)

    log(f"sleeping {INITIAL_WAIT}s before first round (NCM cooldown)")
    time.sleep(INITIAL_WAIT)

    cleared = clear_sentinels()
    log(f"cleared {cleared} -1 sentinels at session start (recover from prior NCM glitches)")

    last_good = count("SELECT COUNT(*) FROM tracks WHERE bpm > 0")
    no_progress = 0

    for round_n in range(1, MAX_ROUNDS + 1):
        good = count("SELECT COUNT(*) FROM tracks WHERE bpm > 0")
        pending = count("SELECT COUNT(*) FROM tracks WHERE bpm IS NULL")
        failed = count("SELECT COUNT(*) FROM tracks WHERE bpm = -1")
        log(f"round {round_n}: good={good} pending={pending} failed={failed}")

        if pending <= STOP_THRESHOLD:
            log(f"stop: only {pending} pending (threshold {STOP_THRESHOLD})")
            break

        log("running backfill_one_pass...")
        rc = run_backfill()
        log(f"backfill returncode={rc}")

        new_good = count("SELECT COUNT(*) FROM tracks WHERE bpm > 0")
        delta = new_good - last_good
        log(f"round {round_n} done: delta=+{delta} (good now {new_good})")

        if delta <= 0:
            no_progress += 1
            log(f"no progress streak {no_progress}/{NO_PROGRESS_CAP}")
            if no_progress >= NO_PROGRESS_CAP:
                log("stop: 3 consecutive rounds without progress; NCM blocking or Node down")
                break
        else:
            no_progress = 0
        last_good = new_good

        log(f"sleeping {INTER_ROUND_WAIT}s before next round")
        time.sleep(INTER_ROUND_WAIT)

    final_good = count("SELECT COUNT(*) FROM tracks WHERE bpm > 0")
    final_pending = count("SELECT COUNT(*) FROM tracks WHERE bpm IS NULL")
    final_failed = count("SELECT COUNT(*) FROM tracks WHERE bpm = -1")
    log("=" * 60)
    log(f"monitor done: good={final_good} pending={final_pending} failed={final_failed}")
    log("=" * 60)


if __name__ == "__main__":
    main()
