# Phase G: Recall Expansion + Profile Injection

**Date:** 2026-04-28
**Status:** Design approved, ready for plan

## Goal

Two coupled improvements to推荐 quality, riding on the same set of changes:

- **G — Recall expansion.** Use NCM `simi_song` to grow the candidate pool beyond what Claude can name from memory. Seeds come from the listener's own play history.
- **G' — Profile injection.** Surface the local taste profile (tag weights, top favorites) directly inside Claude's prompt on every chat call. The profile is currently used only by the rank server; Claude has been writing query strings with no view of it. This is the larger lever — recall without injection still leaves Claude挖宝 in the dark.
- **H — Heart weight bump.** `EVENT_WEIGHTS["heart"]: 1.5 → 2.5` in `build_profile.py`.

Claude remains the primary挖宝 brain. The recall pool is presented as inspiration, not as a replacement.

## Non-goals

- Computing `feat_vec` for newly recalled songs synchronously. Unknown candidates get an exploration score with a tiny pool-order epsilon (see *Unknown song ordering*); proper feature backfill is deferred to **Phase G2 — async build_features worker**.
- Adding `personalized_newsong` / `recommend_songs` endpoints. Those are based on NCM's own account profile, not our local taste vector. We only use `simi_song` (ours).
- Changing user-chat behavior beyond the profile injection. User-chat does not gain a recall pool — the user has already expressed intent; injecting candidates would dilute that.

## Architecture

```
                                    ┌─────────────────────────────┐
                                    │  taste.db                   │
                                    │   profile (vec, tag_weights)│
                                    │   tracks (feat_vec)         │
                                    └──────────┬──────────────────┘
                                               │ read
                                               │
        ┌──────────────────────────┐  ┌────────▼────────────┐
        │  state.db plays          │  │  profile_summary.js │
        │  (counts + recent heart) │  │  loadProfileSummary │
        └─────────┬────────────────┘  └────────┬────────────┘
                  │                            │
                  │   pickSeeds()              │  {tags_top, top_favorites,
                  │  ≤6 seed song_ids          │   sample_count}
                  │                            │
                  ▼                            │
        ┌─────────────────┐                    │
        │  recall.js      │                    │
        │  recallSimilar  │  NCM simi_song x6  │
        └────────┬────────┘                    │
                 │ candidate_pool ≤20          │
                 │ (deduped, exclude recent20) │
                 │                             │
                 ▼                             ▼
        ┌────────────────────────────────────────────────────────┐
        │  context.js  buildPrompt()                              │
        │   # Your Listener Profile        ← BOTH paths           │
        │   # Recent Conversation                                 │
        │   # Recent Plays                                        │
        │   # Inspiration Pool             ← AUTOPLAY ONLY        │
        │   # User Says   |   # Autoplay Continuation             │
        │   # Output Format                                       │
        └────────────────────────┬───────────────────────────────┘
                                 │
                                 ▼
                          Claude → play[]
                                 │
                          NCM search + songUrl
                                 │
                                 ▼
                       rerank (pool_order epsilon for unknowns)
                                 │
                                 ▼
                            top-3 queue
```

## Components

### 1. `apps/server/profile_summary.js` (new)

Pure read-side helper. Loads `taste.db.profile` row + computes top-N favorite tracks.

```js
loadProfileSummary(db, { topFavorites = 8 } = {})
  → {
      sample_count: number,
      updated_at: number,
      tags_top: { lang: [...top3], era: [...top3] },
      top_favorites: [
        { song_id, name, artist, cosine }, ...  // length ≤ topFavorites
      ],
    }
  | null  // when no profile row exists yet (fresh install)
```

`top_favorites` is computed by joining `tracks` against the profile vector — `cosine(profile.vec, track.feat_vec)` for every track with a non-null `feat_vec`, sorted desc, top N. Done in JS to avoid a Python round-trip; uses a single SQL query and an in-memory dot-product loop. Expected size: ~1100 tracks × 1042 floats = a few MB and a few ms — fine on the chat hot path.

### 2. `apps/server/recall.js` (new)

```js
pickSeeds(stateDb, { limit = 6 } = {})
  → string[]  // up to 6 seed song_ids

  Implementation: union of
    A. SELECT song_id FROM plays
       WHERE action IN ('finish','heart')
       GROUP BY song_id ORDER BY count(*) DESC LIMIT 3
    B. SELECT song_id FROM plays
       WHERE action='heart'
       ORDER BY ts DESC LIMIT 3

recallSimilar(seeds, { perSeed = 10, recentExcludeSet, poolLimit = 20 } = {})
  → [
      { song_id, name, artist, cover, pool_idx },  // pool_idx for unknown ranking
      ...
    ]

  Implementation:
    for each seed: NCM simi_song(seed, perSeed) in parallel
    flatten, preserve first-seen order (preserves simi_song native sort)
    drop ids in recentExcludeSet (last-20 plays, any action)
    drop dupes (by song_id)
    truncate to poolLimit
    pool_idx = position in the truncated, ordered list (0..N-1)
```

### 3. `apps/server/ncm_api.js` (modify)

Add wrapper:
```js
export async function simiSong(id, limit = 10)
  → Promise<Array<{ id, name, ar?, artists?, al?, album? }>>
  // Returns ncm.simi_song body.songs sliced to `limit`.
```

### 4. `apps/server/chat_route.js` (modify)

```js
const profileSummary = loadProfileSummary(tasteDb);  // both paths

let inspirationPool = null;                           // autoplay only
if (autoplay) {
  const seeds = pickSeeds(stateDb);
  if (seeds.length) {
    const recentSet = new Set(plays.map(p => String(p.song_id)));
    inspirationPool = await recallSimilar(seeds, {
      recentExcludeSet: recentSet,
      poolLimit: 20,
    }).catch(() => null);
    if (inspirationPool && inspirationPool.length < 2) inspirationPool = null;
  }
}

const prompt = buildPrompt({
  userMsg, history, plays, autoplay,
  profileSummary,
  inspirationPool,
});
```

The rerank call needs to know unknown songs' `pool_idx` for ordering. Build a `{ song_id: pool_idx }` map from `inspirationPool` and pass it through to the rank server. For songs Claude conjured outside the pool (or any path with no pool at all), the rank server uses the song's position in the `candidates` array as a fallback — Claude's own ordering of `play[]` becomes a weak hint. Either way, unknown songs cluster around 0.5 with deterministic micro-ordering.

### 5. `apps/server/context.js` (modify)

Add two new sections to the prompt builder.

**`# Your Listener Profile`** (rendered when `profileSummary != null`, both paths):

```
# Your Listener Profile
sample_count: 187 (last rebuild 4h ago)
top languages: en (12.4), zh (3.1), ja (1.2)
top eras: 2020s (8.7), 2010s (6.5), 2000s (2.1)
your favorite-fitting tracks (cosine, name - artist):
  0.91  Bound 2 - Kanye West
  0.87  SICKO MODE - Travis Scott
  0.84  ...
```

**`# Inspiration Pool`** (autoplay only, when `inspirationPool != null`):

```
# Inspiration Pool
The following 20 tracks are similar to what you've been playing.
You may queue any of them, mix them with new picks, or ignore them
entirely. The pool is just for inspiration.

  - song_id=12345  Mercy - Kanye West, Big Sean, ...
  - song_id=67890  Father Stretch My Hands Pt. 1 - Kanye West
  - ...
```

User section (`# User Says` vs `# Autoplay Continuation`) and Output Format are unchanged. Output schema still requires `play[]` — Claude is still挖宝 main; the pool is a hint.

### 6. `apps/taste/server.py` (modify)

Extend `/rank` to accept optional `pool_order`:

```python
POST /rank
{
  "candidates": ["song_id", ...],
  "pool_order": { "song_id": int_idx, ... }  # optional
}
```

For unknown songs (no `feat_vec`):
```python
score = UNKNOWN_EXPLORATION_SCORE - 0.001 * pool_idx
# pool_idx falls back to position in `candidates` array if not in pool_order
```

This gives unknown songs a deterministic order while keeping them all clustered around 0.5 — known good tracks (`cosine > 0.5`) still beat them, known poor tracks still lose to them.

### 7. `apps/taste/scripts/build_profile.py` (modify)

```python
EVENT_WEIGHTS = {
    "heart":  2.5,   # was 1.5
    "finish": 1.0,
    "start":  0.1,
    "skip":  -1.0,
}
```

That's it for H.

## Failure handling

Chained guards in `chat_route.js`. Each falls through to the next, never crashes:

| Failure | Effect |
|---|---|
| `loadProfileSummary` throws or returns null | Skip the `# Your Listener Profile` section. Claude runs as today (it's still gotten history + plays). |
| `pickSeeds` returns empty | No recall stage at all. Autoplay falls through to "Claude has plays + profile, no inspiration pool" — same as user-chat path but with autoplay user section. |
| `recallSimilar` throws or returns < 2 items | Same as above (no pool injected). |
| rerank service down | Existing pass-through behavior. Unknown songs preserve `candidates` array order. |
| `songUrl` fails for all top-3 | Empty queue returned (front-end already handles this — autoplay quietly stops). |

The `try { ... } catch` boundary at chat_route should never let a failure bubble — return 500 only on `brainGenerate` failure, same as today.

## Data flow summary

| Path | Profile injected | Recall pool injected | Claude outputs `play[]` |
|---|---|---|---|
| user-chat | yes | no | yes (as today) |
| autoplay | yes | yes (when seeds + recall succeed) | yes (always) |

## Configuration knobs

```js
// apps/server/recall.js
const SEED_LIMIT_PLAYS  = 3;
const SEED_LIMIT_HEART  = 3;
const SIMI_PER_SEED     = 10;
const POOL_LIMIT        = 20;

// apps/server/profile_summary.js
const TOP_FAVORITES = 8;
const TOP_TAGS_PER_DIM = 3;

// apps/taste/server.py
UNKNOWN_POOL_EPSILON = 0.001  # multiplied by pool_idx, subtracted from base
```

All overridable via env vars in case we want to tune without redeploying.

## Testing

| File | Cases |
|---|---|
| `apps/server/test/recall.test.js` (new) | `pickSeeds` empty plays / heart-only / overlap dedup / limit ≤6; `recallSimilar` mock NCM, dedup across seeds, exclude recentSet, truncate to poolLimit, preserve first-seen order |
| `apps/server/test/profile_summary.test.js` (new) | profile missing → null; tag_weights parsing; cosine top-N ordering; track table with no feat_vec rows |
| `apps/server/test/ncm_api.test.js` (extend) | `simiSong` wrapper success + truncation by `limit` |
| `apps/server/test/chat_route.test.js` (extend) | user-chat: profile injected, no inspiration pool; autoplay: both injected; recall failure → autoplay still works without pool; rerank `pool_order` propagated |
| `apps/server/test/context.test.js` (extend if exists, else new) | snapshot the rendered prompt for: (a) user-chat with profile, (b) autoplay with profile + pool, (c) profile=null |
| `apps/taste/tests/test_rank.py` (extend if exists) | unknown songs ordered by `pool_idx`, known songs still ordered by cosine, mixed list interleaves correctly |

Existing `play_event_route.test.js` and `ncm_api.test.js` must continue passing — H is a constant change inside Python only, doesn't affect JS tests.

## Migration / rollout

- All changes are additive — no DB schema changes, no breaking IPC.
- Restart sequence: stop Node + Python, pull, restart. Frontend is unchanged.
- After restart, the next `build_profile` rebuild (auto-triggered every 20 events, or manual) picks up the new heart weight = 2.5.
- First autoplay after restart triggers seed picking + simi_song calls; if either fails, behavior degrades gracefully to today's flow.

## Open questions

None at design time. Two things to watch in the first session:

1. **Prompt size.** Profile + 20-song pool adds ~2 KB to the prompt. Claude's context is roomy but every KB is latency. If TTFT regresses noticeably, drop pool to 10 and top_favorites to 5.
2. **simi_song latency.** Six parallel calls. NCM's response time on `/simi/song` has been variable. Wrap each in 5-second timeout; abort the slow ones rather than wait for the whole batch.

## Phase G2 (deferred — async build_features worker)

Not in this spec. The follow-up: a background worker that watches the `tracks` table for `feat_vec IS NULL` rows surfaced by recall, and computes them at idle-priority (BGE-M3 + lang/era), so future recalls of the same songs get real cosine scores. Track in a separate spec when we're ready.
