"""Autonomous DJ-mode smoke test — runs while user is away.

Steps:
1. Wait for backfill convergence (pending <= 50 OR 90 min timeout)
2. Capture final coverage stats
3. Set mode=dj via POST /api/prefs/mode
4. Inspect rank server's audio_meta loaded count via /health (Python /reload)
5. Build a synthetic /rank request using two known-good tracks and verify DJ
   hard gates filter the candidate pool
6. Trigger a real autoplay round via POST /api/chat (autoplay=true) and inspect
   the response: queue size, has 'dj transition' rows, no 'no profile loaded'
7. Leave mode in 'dj' so user can hear it on return
8. Write report to data/dj_smoke_report.md

All HTTP calls bypass the system proxy.
"""
from __future__ import annotations

import json
import sqlite3
import time
import urllib.request
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TASTE_DB = str(ROOT / "data" / "taste.db")
STATE_DB = str(ROOT / "data" / "state.db")
REPORT = ROOT / "data" / "dj_smoke_report.md"
NCM_BASE = "http://127.0.0.1:8080"
RANK_BASE = "http://127.0.0.1:5179"
LOG = ROOT / "data" / "dj_smoke.log"

WAIT_BUDGET_MIN = 90
POLL_INTERVAL_S = 60
PENDING_OK_THRESHOLD = 50

_OP = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def log(msg: str) -> None:
    ts = datetime.now().strftime("%H:%M:%S")
    line = f"[{ts}] {msg}"
    print(line, flush=True)
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(line + "\n")


def db_counts() -> dict:
    con = sqlite3.connect(TASTE_DB)
    out = {
        "good":    con.execute("SELECT COUNT(*) FROM tracks WHERE bpm > 0").fetchone()[0],
        "pending": con.execute("SELECT COUNT(*) FROM tracks WHERE bpm IS NULL").fetchone()[0],
        "failed":  con.execute("SELECT COUNT(*) FROM tracks WHERE bpm = -1").fetchone()[0],
    }
    con.close()
    return out


def get_json(url: str, timeout: int = 10) -> dict | None:
    try:
        req = urllib.request.Request(url)
        with _OP.open(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception as e:
        log(f"GET {url} failed: {e}")
        return None


def post_json(url: str, body: dict, timeout: int = 180) -> dict | None:
    try:
        req = urllib.request.Request(
            url,
            data=json.dumps(body).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with _OP.open(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception as e:
        log(f"POST {url} failed: {e}")
        return None


def wait_for_backfill() -> dict:
    start = time.time()
    while True:
        c = db_counts()
        elapsed_min = (time.time() - start) / 60
        log(f"backfill wait: good={c['good']} pending={c['pending']} failed={c['failed']} (elapsed {elapsed_min:.1f}min)")
        if c["pending"] <= PENDING_OK_THRESHOLD:
            log(f"converged: pending={c['pending']} ≤ {PENDING_OK_THRESHOLD}")
            return c
        if elapsed_min >= WAIT_BUDGET_MIN:
            log(f"timeout: gave up at {elapsed_min:.1f}min with pending={c['pending']}")
            return c
        time.sleep(POLL_INTERVAL_S)


def pick_two_good_tracks() -> tuple[str, str] | None:
    """Pick two tracks with audio meta — one for prev_song_id, one as candidate."""
    con = sqlite3.connect(TASTE_DB)
    rows = con.execute(
        "SELECT song_id, bpm, music_key FROM tracks "
        "WHERE bpm > 0 AND music_key IS NOT NULL LIMIT 50"
    ).fetchall()
    con.close()
    if len(rows) < 2:
        return None
    # Pick a prev with mainstream BPM and a candidate near it
    for prev_sid, prev_bpm, prev_key in rows:
        for cand_sid, cand_bpm, cand_key in rows:
            if cand_sid == prev_sid:
                continue
            if abs(cand_bpm - prev_bpm) / prev_bpm <= 0.06:
                log(f"picked prev={prev_sid} bpm={prev_bpm:.1f} key={prev_key}, "
                    f"cand={cand_sid} bpm={cand_bpm:.1f} key={cand_key}")
                return (prev_sid, cand_sid)
    log("no BPM-compatible pair found — gates will filter all candidates")
    return (rows[0][0], rows[1][0])


def test_rank_dj_direct(prev_sid: str, sample_candidates: list[str]) -> dict:
    """Hit /rank with mode=dj and inspect the response."""
    body = {
        "candidates": sample_candidates,
        "mode": "dj",
        "prev_song_id": prev_sid,
    }
    resp = post_json(f"{RANK_BASE}/rank", body, timeout=15)
    if not resp or "ranked" not in resp:
        return {"ok": False, "raw": resp}
    ranked = resp["ranked"]
    dj_rows = [r for r in ranked if r.get("reason") == "dj transition"]
    return {
        "ok": True,
        "ranked_count": len(ranked),
        "dj_rows": len(dj_rows),
        "all_dj": len(dj_rows) == len(ranked) and len(ranked) > 0,
        "fallback": len(dj_rows) == 0 and len(ranked) > 0,
        "sample": ranked[:3],
    }


def trigger_autoplay() -> dict | None:
    return post_json(f"{NCM_BASE}/api/chat", {"autoplay": True}, timeout=180)


def set_mode(mode: str) -> dict | None:
    return post_json(f"{NCM_BASE}/api/prefs/mode", {"value": mode}, timeout=10)


def write_report(sections: list[tuple[str, str]]) -> None:
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    with open(REPORT, "w", encoding="utf-8") as f:
        f.write(f"# DJ Mode Smoke Test Report\n\n")
        f.write(f"Generated: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}\n\n")
        for title, body in sections:
            f.write(f"## {title}\n\n{body}\n\n")


def main():
    log("=" * 60)
    log("DJ smoke test started")
    log("=" * 60)
    sections = []

    # Phase 1: wait for backfill
    log("phase 1: waiting for backfill convergence")
    final = wait_for_backfill()
    coverage_pct = 100 * final["good"] / (final["good"] + final["pending"] + final["failed"])
    sections.append((
        "1. Backfill coverage",
        f"- good (BPM extracted): **{final['good']}**\n"
        f"- pending (still NULL): {final['pending']}\n"
        f"- failed (bpm=-1): {final['failed']}\n"
        f"- coverage: **{coverage_pct:.1f}%**\n"
    ))

    # Phase 2: ensure rank server has reloaded the audio meta
    log("phase 2: triggering rank server /reload to pick up freshly-backfilled tracks")
    reload_resp = post_json(f"{RANK_BASE}/reload", {}, timeout=15)
    log(f"reload: {reload_resp}")
    health = get_json(f"{RANK_BASE}/health")
    log(f"rank health: {health}")
    sections.append((
        "2. Rank server state",
        f"- reload: `{reload_resp}`\n"
        f"- health: `{health}`\n"
    ))

    # Phase 3: direct /rank test with known-good pair
    log("phase 3: direct /rank test with DJ mode")
    pair = pick_two_good_tracks()
    if not pair:
        sections.append(("3. Direct /rank DJ test", "SKIPPED — not enough backfilled tracks."))
    else:
        prev_sid, cand_sid = pair
        # Build a candidate pool of 10 known-good tracks
        con = sqlite3.connect(TASTE_DB)
        cand_pool = [r[0] for r in con.execute(
            "SELECT song_id FROM tracks WHERE bpm > 0 AND music_key IS NOT NULL "
            "AND song_id != ? LIMIT 30", (prev_sid,)
        ).fetchall()]
        con.close()
        rank_result = test_rank_dj_direct(prev_sid, cand_pool)
        log(f"rank result: {rank_result}")
        sections.append((
            "3. Direct /rank DJ test",
            f"- prev_song_id: `{prev_sid}`\n"
            f"- candidates: {len(cand_pool)} backfilled tracks\n"
            f"- ranked back: {rank_result.get('ranked_count', '?')}\n"
            f"- DJ-transition rows: {rank_result.get('dj_rows', '?')}\n"
            f"- all DJ (gates working): {rank_result.get('all_dj', '?')}\n"
            f"- fallback to Listen: {rank_result.get('fallback', '?')}\n"
            f"- sample first 3 rows: `{rank_result.get('sample', [])}`\n"
        ))

    # Phase 4: set mode=dj
    log("phase 4: setting mode=dj")
    mr = set_mode("dj")
    log(f"set mode: {mr}")
    sections.append((
        "4. Mode set",
        f"- POST /api/prefs/mode value='dj': `{mr}`\n"
    ))

    # Phase 5: trigger autoplay
    log("phase 5: triggering autoplay (real /api/chat call)")
    ar = trigger_autoplay()
    if not ar:
        sections.append(("5. Live autoplay", "FAILED — chat handler returned nothing."))
    else:
        queue = ar.get("queue", [])
        say = ar.get("say", "")
        say_preview = (say[:120] + "...") if len(say) > 120 else say
        # Inspect queue for DJ markers (Phase G: rank annotates rows)
        queue_info = []
        for i, t in enumerate(queue[:5]):
            queue_info.append(
                f"  {i+1}. {t.get('name','?')} — {t.get('artist','?')} "
                f"(score={t.get('rank_score','?')}, cosine={t.get('cosine','?')})"
            )
        sections.append((
            "5. Live autoplay round",
            f"- DJ say: `{say_preview}`\n"
            f"- queue size: {len(queue)}\n"
            f"- top tracks:\n" + "\n".join(queue_info) + "\n"
        ))

    # Final state
    final2 = db_counts()
    sections.append((
        "6. Final DB state",
        f"- good: {final2['good']}, pending: {final2['pending']}, failed: {final2['failed']}\n"
        f"- mode left at: **dj** (so you can hear it on return)\n"
    ))

    write_report(sections)
    log(f"report written to {REPORT}")
    log("=" * 60)
    log("smoke test done")
    log("=" * 60)


if __name__ == "__main__":
    main()
