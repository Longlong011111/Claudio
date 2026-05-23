# V2.5.1: Library Expansion + DJ Novelty Bias

**Date:** 2026-05-23
**Status:** Design approved, ready for plan
**Follows:** [2026-05-02-v2.5-dj-mode-design.md](2026-05-02-v2.5-dj-mode-design.md)

## Goal

Two coupled deliverables that let DJ mode actually surface songs the user
hasn't heard:

1. **Library expansion**: grow `taste.db.tracks` from 1142 → ~2142 by pulling
   ~1000 new song_ids from three NCM sources, with metadata + lang/era
   `feat_vec` populated immediately. Audio backfill (BPM/key/energy) is
   handed off to the existing rank-server worker thread.
2. **DJ novelty bias**: add a binary novelty term to the DJ soft-score so
   that, all else equal, songs the user has never played are preferred over
   ones already in their `plays` history.

Together these address the smoke test's structural finding (2026-05-23):
even at 98% backfill coverage, the DJ hard gates pass only ~3.7% of the
library for a given `prev_song`, and most of those are songs the user has
already heard. A bigger pool + a novelty nudge fixes both.

## Non-goals

- **Lyric embedding (BGE-M3) for the new songs.** New rows ship with
  `lyric_vec=NULL`; their `feat_vec` is computed from `lang_onehot + era_onehot`
  only (the lyric slice stays zero), per `build_features.py:121-130` which
  already handles this path. A future batch of 200+ accumulated new tracks
  goes to the school GPU for embedding then back into `build_features.py`.
- **Audio backfill done synchronously inside the expansion script.** The
  rank-server's existing `_backfill_loop` (30min poll) picks up the new
  NULL-bpm rows automatically; no extra plumbing.
- **chat_route changes.** Expansion alone widens `recall.recallSimilar`'s
  candidate base (since `simi_song` queries now have more tracks to surface
  from). The existing inspirationPool pipeline carries the new songs through.
- **UI for novelty intensity ("more new" vs "more familiar" slider).**
  Deferred to V2.6 — a single `dj_novelty_weight` pref will be added then
  with a UI control; today it's an env var `CLAUDIO_DJ_NOVELTY_WEIGHT`.
- **Smarter DJ transition logic beyond BPM/key/energy** (phrase matching,
  bass swap, EQ kills). V3 — needs deliberate study of DJ technique.
- **Schema migrations.** `tracks` already has every column we need
  (per `import_from_json.py:21-33` + V2.5's `ensure_tracks_columns()`).

## Architecture

```
┌──────────────────────────────────────────────────────────────────────┐
│  scripts/expand_library.py  (one-shot, re-runnable, no daemon)       │
│                                                                       │
│  ┌─────────────────┐  ┌─────────────────┐  ┌──────────────────┐     │
│  │ Source A:       │  │ Source B:       │  │ Source C:        │     │
│  │ simi_artist     │  │ daily_recommend │  │ personal_fm      │     │
│  │ target: 600     │  │ target: 200     │  │ target: 200      │     │
│  │ no login needed │  │ needs cookie    │  │ needs cookie     │     │
│  │                 │  │                 │  │                  │     │
│  │ top 30 played   │  │ ~25 songs/day,  │  │ stream call,     │     │
│  │ artists → 10    │  │ ≥10 days to     │  │ ~50-100 unique   │     │
│  │ simi each → 5   │  │ accumulate;     │  │ /day after       │     │
│  │ songs/simi:     │  │ idempotent      │  │ dedupe; budget   │     │
│  │   - 300 from    │  │ across days     │  │ 60 calls/run     │     │
│  │     artist/top  │  │                 │  │                  │     │
│  │   - 300 from    │  │                 │  │                  │     │
│  │     artist/songs│  │                 │  │                  │     │
│  └────────┬────────┘  └────────┬────────┘  └────────┬─────────┘     │
│           └────────────┬───────┴────────────────────┘                │
│                        ▼                                              │
│           ┌──────────────────────────────┐                           │
│           │  per song_id:                │                           │
│           │  1. dedupe vs tracks         │                           │
│           │  2. fetch metadata + lyric   │                           │
│           │  3. classify lang            │                           │
│           │     (fix_language.classify)  │                           │
│           │  4. derive year/era          │                           │
│           │  5. compute lang/era feat_vec│                           │
│           │     (zero lyric slice)       │                           │
│           │  6. INSERT INTO tracks       │                           │
│           │     (bpm NULL → worker picks │                           │
│           │      up; lyric_vec NULL →    │                           │
│           │      next school GPU batch)  │                           │
│           └──────────────────────────────┘                           │
└──────────────────────────────────────────────────────────────────────┘
                              │
                              ▼
              taste.db.tracks (NULL bpm, NULL lyric_vec)
                              │
                              ▼
       rank server's existing _backfill_loop fills bpm/key/energy
                              │
                              ▼
          rank server's load_state() picks them into
          feat_by_sid + audio_meta_by_sid on next /reload


┌─────────────────────────────────────────────────────────────┐
│  apps/taste/server.py — rank() DJ scoring                    │
│                                                              │
│  cached at startup + on /reload:                            │
│    played_song_set = SELECT DISTINCT song_id FROM plays     │
│                                                              │
│  new DJ soft score:                                          │
│    0.35 · bpm_proximity                                      │
│  + 0.25 · energy_continuity                                  │
│  + 0.25 · cosine                                             │
│  + 0.15 · novelty   (0.0 if sid in played_song_set else 1.0)│
│                                                              │
│  env override: CLAUDIO_DJ_NOVELTY_WEIGHT=0.15 (default)     │
│  weights renormalize so they sum to 1.0                     │
└─────────────────────────────────────────────────────────────┘
```

## Schema changes

**None.** `tracks` already has all required columns:

- For library expansion: `song_id, name, artist, album, duration_ms, language,
  year, lyric, lyric_vec, feat_vec, fetched_at` (all from
  `import_from_json.py:21-33`) plus `bpm, music_key, energy_curve,
  outro_start_ms, outro_duration_ms` (V2.5 audio columns).

- For novelty: reuses the existing `state.db.plays` table; only adds one
  SELECT at rank-server startup time.

## Components

### 1. `apps/server/ncm_api.js` — four new NCM wrappers

Append to the existing module (next to `search`, `songUrl`, `simiSong`):

```js
const _personal_fm        = ncm.personal_fm;
const _recommend_songs    = ncm.recommend_songs;
const _simi_artist        = ncm.simi_artist;
const _artist_top_song    = ncm.artist_top_song;
const _artist_songs       = ncm.artist_songs;
const _song_detail        = ncm.song_detail;

export async function personalFm() {
  if (!currentCookie) throw new Error('not_logged_in');
  const r = await _personal_fm({ cookie: currentCookie });
  return r?.body?.data ?? [];
}

export async function dailyRecommendSongs() {
  if (!currentCookie) throw new Error('not_logged_in');
  const r = await _recommend_songs({ cookie: currentCookie });
  return r?.body?.data?.dailySongs ?? [];
}

export async function simiArtist(artistId, limit = 10) {
  const r = await _simi_artist({ id: artistId, cookie: currentCookie });
  return (r?.body?.artists ?? []).slice(0, limit);
}

export async function artistTopSongs(artistId, limit = 5) {
  const r = await _artist_top_song({ id: artistId, cookie: currentCookie });
  return (r?.body?.songs ?? []).slice(0, limit);
}

export async function artistRecentSongs(artistId, limit = 5) {
  // /artist/songs returns time-desc by default (newest first), per NCM docs.
  const r = await _artist_songs({ id: artistId, order: 'time', limit, cookie: currentCookie });
  return (r?.body?.songs ?? []).slice(0, limit);
}

export async function songDetail(idsCsv) {
  const r = await _song_detail({ ids: idsCsv, cookie: currentCookie });
  return r?.body?.songs ?? [];
}

export async function searchArtist(keywords, limit = 3) {
  // Existing `search()` calls cloudsearch with default type=1 (songs).
  // type=100 is artist search; returns artists list with numeric `id`.
  const r = await _search({ keywords, type: 100, limit, cookie: currentCookie });
  return r?.body?.result?.artists ?? [];
}
```

All song-returning wrappers produce the same NCM "song" shape
(`{id, name, ar, al, dt, ...}`) so the expansion script can normalize them
uniformly. `song_detail` hydrates `personal_fm` / `recommend` results that
may have partial fields. `searchArtist` is name→id resolution for the
simi_artist source's seed lookup.

### 2. `apps/server/expand_route.js` (new)

Tiny HTTP-facing wrappers so the Python expansion script doesn't reimplement
NCM authentication. Six endpoints, all GET, all returning JSON:

```
GET /api/ncm/personal_fm                    → {songs: [...]}
GET /api/ncm/recommend_songs                → {songs: [...]}
GET /api/ncm/search_artist?keywords=<q>     → {artists: [...]}  (name→id)
GET /api/ncm/simi_artist?id=<artistId>      → {artists: [...]}
GET /api/ncm/artist_top_song?id=<id>        → {songs: [...]}
GET /api/ncm/artist_songs?id=<id>           → {songs: [...]}  (time-desc)
GET /api/ncm/song_detail?ids=<csv>          → {songs: [...]}
```

Wired in `apps/server/index.js` next to existing routes. Same auth model
as `/api/ncm/song-url`: the request inherits the server's `currentCookie`.

### 3. `apps/taste/scripts/expand_library.py` (new — main expansion script)

```
python apps/taste/scripts/expand_library.py [--target N] [--source SRC]

Args:
  --target N        (default 1000)  total new tracks across all sources
  --source SRC      one of {all, simi_artist, daily, personal_fm}
                    default 'all'; useful for re-running just one source
  --ncm-base URL    default http://127.0.0.1:8080
  --taste-db PATH   default E:/Claudio/data/taste.db
  --quota-top N     default 300; artist/top/song quota
  --quota-recent N  default 300; artist/songs (time desc) quota
  --quota-daily N   default 200
  --quota-fm N      default 200
```

**Per-source loops:**

`fetch_simi_artist_pool(top_quota, recent_quota)`:
1. Read seed artists from the union of (a) `state.db.plays` filtered to
   `action='finish'` joined to `taste.db.tracks` via `ATTACH DATABASE`
   (Python `sqlite3` supports ATTACH; one connection to taste.db with
   `ATTACH 'state.db' AS s`), top 30 by play count, all-time; (b) the
   artists already represented heavily in `taste.db.tracks` (top 10 by row
   count) as a fallback for cold-start where plays is sparse.
   Dedupe (a)∪(b), keep up to 30.
2. For each seed artist:
   - Resolve `name` → `artistId` via NCM cloudsearch with `type=100`
     (artist search). Take the top hit. Skip if no match.
   - Fetch up to 10 `simi_artist`.
   - For each simi_artist:
     - If `top_quota` not yet exhausted: pull up to 5 from
       `artist/top/song`; ingest, decrement `top_quota` per new insert.
     - If `recent_quota` not yet exhausted: pull up to 5 from
       `artist/songs?order=time`; ingest, decrement `recent_quota`.
     - Skip per-source when its quota hits 0; keep going for the other.
3. Outer loop exits when both quotas are 0 OR seed artists exhausted.

`fetch_daily_recommend(quota)`:
- One call returns ~25 songs. Re-running the script next day pulls another
  ~25. Logs `daily_recommend exhausted today` when 0 new songs after dedupe;
  caller (overnight monitor) waits until tomorrow to re-run for daily.

`fetch_personal_fm(quota)`:
- Stream calls in a loop, dedupe internally, budget 60 calls/run (~150-300
  songs typical). Stop early if quota met.

**Common ingest path:**

```python
def ingest_song(song_id, raw_song_record):
    if exists_in_tracks(song_id):
        return False  # dedupe

    # 1. Resolve metadata. raw_song_record may already have these from /search;
    #    if not (personal_fm sometimes), call /song_detail to fill in.
    meta = ensure_metadata(song_id, raw_song_record)
    # meta = {name, artist, album, duration_ms, year}

    # 2. Lyric fetch (Node /api/lyric/:song_id, falls back to '')
    lyric_text = fetch_lyric(song_id) or ''

    # 3. Language classification (reused from fix_language.classify)
    language = fix_language.classify(meta['name'], meta['artist'], lyric_text)

    # 4. Era (already encoded by build_features.era_index)
    era_idx = era_index(meta['year'])

    # 5. Compute lang/era-only feat_vec (zero lyric slice, L2-normalized).
    #    Reuses the exact same code path as build_features.py:104-139.
    feat_vec = compute_feat_vec(language, meta['year'], lyric_vec=None)

    # 6. INSERT
    con.execute("""
      INSERT INTO tracks (song_id, name, artist, album, duration_ms,
                          language, year, lyric, lyric_vec, feat_vec, fetched_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
    """, (song_id, meta['name'], meta['artist'], meta['album'],
          meta['duration_ms'], language, meta['year'], lyric_text,
          feat_vec.tobytes(), int(time.time() * 1000)))
    con.commit()
    return True
```

**Shared helper module `apps/taste/scripts/expand_lib.py`** (extracted so
the per-source functions and the ingest path stay testable):
- `compute_feat_vec(language, year, lyric_vec_or_None) -> np.ndarray` —
  pulled out of `build_features.py:104-139` so both scripts share one path.
  build_features.py keeps its main(), but imports compute_feat_vec from
  expand_lib.

**Progress + reentry:**

The script logs every insert to `data/expand.log` and prints a per-source
counter every 20 inserts. On Ctrl-C or crash, just re-run: dedupe handles
the rest, and `--source X` lets the operator resume just one source.

**Rate limiting:**

`sleep 1.0s` between NCM calls (matches `backfill_audio_features.py` pattern).
Personal FM is the heaviest (60 calls); ~60s spread is fine.

### 4. `apps/taste/server.py` — novelty in DJ soft score

Three changes:

**(a) Load played_song_set into `_state` at startup + on /reload:**

```python
def load_state():
    # ... existing profile + feat + audio_meta loading ...

    # NEW: cache the set of all distinct song_ids ever played, for novelty.
    played: set[str] = set()
    try:
        scon = sqlite3.connect(_state["state_db"])
        for (sid,) in scon.execute("SELECT DISTINCT song_id FROM plays"):
            played.add(str(sid))
        scon.close()
    except sqlite3.OperationalError as err:
        print(f"[rank] played_song_set load failed (novelty disabled): {err}", file=sys.stderr)

    with _lock:
        _state["played_song_set"] = played
        # ... rest of existing _state writes ...
```

Cost: cheap. With ~5000 distinct plays and ~2000 tracks, the lookup is a
single python `in` on a hashset.

**(b) Add novelty to `_dj_score_candidates`:**

```python
DJ_NOVELTY_WEIGHT = float(os.environ.get("CLAUDIO_DJ_NOVELTY_WEIGHT", "0.15"))

# Renormalized BPM/energy/cosine weights so the four sum to 1.0.
SOFT_BPM_WEIGHT    = (1 - DJ_NOVELTY_WEIGHT) * (0.4 / 1.0)   # 0.34
SOFT_ENERGY_WEIGHT = (1 - DJ_NOVELTY_WEIGHT) * (0.3 / 1.0)   # 0.255
SOFT_COSINE_WEIGHT = (1 - DJ_NOVELTY_WEIGHT) * (0.3 / 1.0)   # 0.255

def _dj_score_candidates(candidates, prev_meta, audio_meta_by_sid, feat_by_sid, profile):
    played = _state["played_song_set"]
    out = []
    for sid in candidates:
        # ... existing gate logic ...
        bpm_p    = _bpm_proximity(...)
        energy_c = _energy_continuity(...)
        cos      = ...
        novelty  = 0.0 if sid in played else 1.0
        score = (
            SOFT_BPM_WEIGHT    * bpm_p
          + SOFT_ENERGY_WEIGHT * energy_c
          + SOFT_COSINE_WEIGHT * cos
          + DJ_NOVELTY_WEIGHT  * novelty
        )
        out.append((sid, score))
    return out
```

Why renormalize: the spec asked for "0.15 weight on novelty" to be additive
in *importance*, not literally appended to a sum that already totals 1.0.
Without renormalization a perfect candidate could score 1.15.

**(c) Listen mode untouched.** Per design, novelty only affects DJ. Listen
keeps its current `cosine × recency_discount` formula because the V2
profile is already calibrated against that path and we don't want to
silently change Listen mode behavior alongside DJ.

### 5. `state.db.plays` doesn't need changes

`played_song_set` is read-only and rebuilt on startup + `/reload`. The
rank server's existing `/reload` endpoint is already called by
`taste_rank.js:rebuild()`, which fires every 20 strong-signal events
(per `play_event_route.js:8`), so the played set stays warm enough for
DJ purposes.

If the user has a long binge session with many new song_ids, novelty for
those songs flips from 1.0 → 0.0 only at the next /reload, not in real
time. That's acceptable lag (worst case: the same just-played song is in
the next inspirationPool and scored as still-novel for one round).

## Failure handling

| Failure | Effect |
|---|---|
| No NCM cookie set | `expand_library.py` skips daily + personal_fm, runs simi_artist only; logs `[expand] no cookie, skipping daily/fm (will only do simi_artist)` |
| NCM API returns 4xx for a specific id | log `[expand] id X failed: <code>`, continue with next id |
| Network error mid-fetch | Per-call retry up to 2× with 2s backoff; if still failing, skip and continue |
| Lyric fetch returns empty/404 | Track still ingests with `lyric=''`; `classify()` returns `'instrumental'` |
| Year unknown (NCM returns 0/null `publishTime`) | `year=NULL`; `era_index(None)=None`; era slice stays zero, lang slice carries the signal |
| Artist name → id resolution fails | Skip that source artist; the simi_artist call needs an id |
| Script crashes / Ctrl-C mid-run | Re-run is idempotent (dedupe via `song_id` PK); `--source X` resumes one source |
| `played_song_set` SELECT fails | Novelty disabled (treated as 0.0 for all), DJ scoring still works on bpm+energy+cosine |
| Rank server can't see new rows | `/reload` after expansion; expansion script pings it at the end with a single `POST /reload` |

## Testing strategy

### Python

- `apps/taste/tests/test_expand_lib.py` (new):
  - `compute_feat_vec`: assert vec dim = 1042, L2-normalized, lyric slice
    is zero when `lyric_vec=None`, lang/era one-hots set correctly.
  - Snapshot a known (language, year) pair against the existing
    `build_features.py` output to prove extraction equivalence.
- `apps/taste/tests/test_expand_library.py` (new):
  - Mock NCM HTTP responses; assert dedupe (re-running doesn't re-insert).
  - Assert no-cookie path skips daily/fm cleanly.
- `apps/taste/tests/test_rank_dj.py` (extend):
  - Add cases: two candidates with identical bpm/key/cosine but one in
    played_set → unplayed wins.
  - Env override: setting `CLAUDIO_DJ_NOVELTY_WEIGHT=0.0` collapses to
    original V2.5 scoring; `=0.5` heavily favors novelty.

### Node

- `apps/server/test/expand_route.test.js` (new): mock NCM functions; assert
  endpoint signatures + cookie passthrough.
- `apps/server/test/ncm_api.test.js` (extend): new wrappers correctly
  pluck NCM's response shape.

### End-to-end

After expansion runs:
1. `python -c "import sqlite3; con=sqlite3.connect('data/taste.db'); print(con.execute('SELECT count(*) FROM tracks').fetchone())"`
   → expect ~2100+.
2. `POST /reload` to rank server → expect `tracks_loaded ~= 2100`.
3. Re-run `scripts/dj_smoke_test.py` → expect `dj_rows > 0` for the
   smoke's prev_song_id (likely 10x more candidates pass hard gates now).
4. Wait 1-2 days for backfill worker to cover the new ~1000 NULL rows
   (current rate: ~10/30min = 480/day), or just run
   `python apps/taste/scripts/backfill_audio_features.py` manually overnight.

## Migration / rollout

1. Merge code: NCM wrappers, expand_route, expand_library script, rank
   server novelty.
2. Restart Node + Python.
3. Log into NCM via the QR flow in the desktop app (so cookie is hot for
   daily_recommend + personal_fm).
4. Run `python apps/taste/scripts/expand_library.py` once. Expect
   simi_artist source to finish in ~30min; daily/fm in ~5min/day.
5. Re-run daily for ~10 days until daily_recommend quota fills, OR accept
   ~800 new tracks from simi_artist + ~100 personal_fm on day 1.
6. After expansion settles, run `dj_smoke_test.py` and inspect.
7. When ~200+ new tracks accumulated with `lyric_vec=NULL`, batch them to
   school GPU per V2 Phase C, then re-run `build_features.py` to upgrade
   their `feat_vec` from lang/era-only to full lang+era+lyric.

## Open questions

None at design time. Parameters expected to need tuning:

1. `CLAUDIO_DJ_NOVELTY_WEIGHT` — start at 0.15. If user reports too many
   familiar songs in DJ set, bump to 0.25. If user feels recommendations
   drift too far from taste, drop to 0.10.
2. Source quotas (600/200/200) — if simi_artist saturates at <600 because
   user's top artists don't have enough similars on NCM, redistribute
   remaining to daily/fm.

## V2.6 / V3 backlog (out of scope here)

- **UI novelty slider** (V2.6): a 0.0-0.3 slider in settings mapped to
  `CLAUDIO_DJ_NOVELTY_WEIGHT`. Labels: "stick to favorites" / "balanced" /
  "explore new". Persisted in `state.db.prefs`.
- **DJ technique beyond BPM/key/energy** (V3): phrase matching (snap fades
  to 8/16/32-bar boundaries), bass swap (auto EQ-cut low end on outgoing
  track while incoming comes in), key shift (small pitch adjustment to
  bridge incompatible keys), drop detection (avoid crossfading through a
  drop in the new track). Requires deliberate study; the user and I will
  pick a learning path after expansion + novelty settle.
- **DJ mode "rediscover" toggle** (V2.6 or later): a way to *invert*
  novelty for a session — "today I want to hear stuff I've loved before".
  Single boolean pref, multiplied into novelty as `-1` when on.
