# Phase G: Recall + Profile Injection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Wire the local taste profile into Claude's prompt on every chat call, add an NCM `simi_song` recall pool to the autoplay path as inspiration, and bump the heart event weight from 1.5 to 2.5.

**Architecture:** Three new responsibilities, layered on existing chat flow.
1. `profile_summary.js` reads `taste.db.profile` + computes top-N favorites; injected into `context.js` for both paths.
2. `recall.js` picks seed song_ids from `state.db.plays` and pulls NCM `simi_song` neighbors; only autoplay calls it. Output goes into `context.js` as an inspiration pool and into the rank server as `pool_order` for unknown-song deterministic ordering.
3. The Python rank server gains a `pool_order` parameter so unknown candidates rank by their position in the pool, not all at flat 0.5.

Claude remains the primary挖宝 brain on both paths; profile data and the inspiration pool are extra context for it, never replacements.

**Tech Stack:** Node 20 (ESM), better-sqlite3, vitest, supertest, NeteaseCloudMusicApi npm package, numpy, Python 3.11 stdlib `http.server`.

**Spec:** `docs/superpowers/specs/2026-04-28-phase-g-recall-and-profile-injection-design.md`

---

## File Structure

| File | Status | Responsibility |
|---|---|---|
| `apps/taste/scripts/build_profile.py` | modify | Bump heart weight to 2.5 |
| `apps/server/ncm_api.js` | modify | Add `simiSong(id, limit)` wrapper |
| `apps/server/test/ncm_api.test.js` | modify | Cover `simiSong` |
| `apps/server/profile_summary.js` | create | `loadProfileSummary` reads profile + computes top-N favorites |
| `apps/server/test/profile_summary.test.js` | create | Cover `loadProfileSummary` |
| `apps/server/recall.js` | create | `pickSeeds` + `recallSimilar` |
| `apps/server/test/recall.test.js` | create | Cover both functions |
| `apps/server/context.js` | modify | Render `# Your Listener Profile` and `# Inspiration Pool` sections |
| `apps/server/test/context.test.js` | modify | Cover the two new sections |
| `apps/taste/server.py` | modify | `/rank` accepts `pool_order`, applies epsilon to unknowns |
| `apps/taste/tests/test_rank_pool.py` | create | Cover pool_order behavior (existing `test_rank.py` is dead) |
| `apps/server/taste_rank.js` | modify | `rerank()` forwards optional `poolOrder` to `/rank` |
| `apps/server/chat_route.js` | modify | Wire profile + recall into the chat handler |
| `apps/server/test/chat_route.test.js` | modify | Cover autoplay path with recall mocks; profile injection on user-chat |

---

## Task 1: Bump heart event weight to 2.5

**Files:**
- Modify: `apps/taste/scripts/build_profile.py:30-35`

- [ ] **Step 1: Edit the `EVENT_WEIGHTS` dict**

Change line 31 from `"heart":  1.5,` to `"heart":  2.5,`. Final dict:

```python
EVENT_WEIGHTS = {
    "heart":  2.5,
    "finish": 1.0,
    "start":  0.1,
    "skip":  -1.0,
}
```

- [ ] **Step 2: Verify build_profile still runs end-to-end**

Run: `python apps/taste/scripts/build_profile.py --taste-db data/taste.db --state-db data/state.db`
Expected: completes without error, prints `[profile] wrote profile id=0`.

- [ ] **Step 3: Commit**

```bash
git add apps/taste/scripts/build_profile.py
git commit -m "feat(taste): raise heart event weight 1.5 -> 2.5"
```

---

## Task 2: NCM `simiSong` wrapper

**Files:**
- Modify: `apps/server/ncm_api.js`
- Test: `apps/server/test/ncm_api.test.js`

- [ ] **Step 1: Add a failing test for `simiSong`**

Append to `apps/server/test/ncm_api.test.js`:

```javascript
const simiSongMock = vi.fn();
```

Then update the `vi.mock('NeteaseCloudMusicApi', ...)` block at the top (lines 7-15) to include:

```javascript
vi.mock('NeteaseCloudMusicApi', () => ({
  cloudsearch: (...args) => searchMock(...args),
  search: (...args) => searchMock(...args),
  song_url_v1: (...args) => songUrlMock(...args),
  like: (...args) => likeMock(...args),
  simi_song: (...args) => simiSongMock(...args),
  login_qr_key: vi.fn(),
  login_qr_create: vi.fn(),
  login_qr_check: vi.fn(),
}));
```

Update the import line:

```javascript
const { search, songUrl, setCookie, like, simiSong } = await import('../ncm_api.js');
```

Add `simiSongMock.mockReset();` to the `beforeEach` block.

Append the new test block at the bottom:

```javascript
describe('ncm_api.simiSong', () => {
  it('returns the songs array from body.songs', async () => {
    simiSongMock.mockResolvedValueOnce({
      body: { songs: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }] },
    });
    const out = await simiSong(123);
    expect(out).toEqual([{ id: 1, name: 'A' }, { id: 2, name: 'B' }]);
    expect(simiSongMock).toHaveBeenCalledWith(expect.objectContaining({ id: 123 }));
  });

  it('truncates to the requested limit', async () => {
    simiSongMock.mockResolvedValueOnce({
      body: { songs: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }] },
    });
    const out = await simiSong(123, 2);
    expect(out).toHaveLength(2);
    expect(out.map((s) => s.id)).toEqual([1, 2]);
  });

  it('returns [] when body has no songs', async () => {
    simiSongMock.mockResolvedValueOnce({ body: {} });
    const out = await simiSong(123);
    expect(out).toEqual([]);
  });

  it('forwards the current cookie', async () => {
    setCookie('COOKIE=xyz');
    simiSongMock.mockResolvedValueOnce({ body: { songs: [] } });
    await simiSong(7);
    expect(simiSongMock).toHaveBeenCalledWith(expect.objectContaining({ cookie: 'COOKIE=xyz' }));
  });
});
```

- [ ] **Step 2: Run the test to confirm it fails**

Run from `apps/server`: `npx vitest run test/ncm_api.test.js`
Expected: 4 new tests fail with `simiSong is not a function` or similar.

- [ ] **Step 3: Implement `simiSong` in `ncm_api.js`**

Update `apps/server/ncm_api.js`. Add to the destructured exports section near line 7:

```javascript
const _simi_song = ncm.simi_song;
```

Append at the end of the file:

```javascript
/**
 * Fetch up to `limit` similar songs to the given song id from NCM.
 * @param {number|string} id
 * @param {number} limit  default 10
 * @returns {Promise<Array<{id:number, name:string, ar?:Array<{name:string}>, artists?:Array<{name:string}>, album?:object, al?:object}>>}
 */
export async function simiSong(id, limit = 10) {
  if (typeof _simi_song !== 'function') return [];
  const r = await _simi_song({ id, cookie: currentCookie });
  const songs = r?.body?.songs ?? [];
  return songs.slice(0, limit);
}
```

- [ ] **Step 4: Run the test to confirm it passes**

Run from `apps/server`: `npx vitest run test/ncm_api.test.js`
Expected: all `ncm_api.*` tests pass (existing + 4 new).

- [ ] **Step 5: Commit**

```bash
git add apps/server/ncm_api.js apps/server/test/ncm_api.test.js
git commit -m "feat(ncm): add simiSong wrapper for similar-track recall"
```

---

## Task 3: `profile_summary.js` — `loadProfileSummary`

**Files:**
- Create: `apps/server/profile_summary.js`
- Create: `apps/server/test/profile_summary.test.js`

- [ ] **Step 1: Write the failing test**

Create `apps/server/test/profile_summary.test.js`:

```javascript
import { describe, it, expect, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import { loadProfileSummary } from '../profile_summary.js';

// 1042-dim helper: small uniform-ish vector that's L2-normalized.
function makeVec(seed) {
  const arr = new Float32Array(1042);
  for (let i = 0; i < 1042; i++) arr[i] = ((i + seed) % 7) / 6;
  let n = 0;
  for (let i = 0; i < 1042; i++) n += arr[i] * arr[i];
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < 1042; i++) arr[i] /= n;
  return Buffer.from(arr.buffer);
}

function setupDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE profile (
      id INTEGER PRIMARY KEY CHECK (id = 0),
      vec BLOB NOT NULL,
      tag_weights TEXT NOT NULL,
      sample_count INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE tracks (
      song_id TEXT PRIMARY KEY,
      name TEXT,
      artist TEXT,
      language TEXT,
      year INTEGER,
      feat_vec BLOB
    );
  `);
  return db;
}

describe('loadProfileSummary', () => {
  let db;
  beforeEach(() => { db = setupDb(); });

  it('returns null when no profile row exists', () => {
    const out = loadProfileSummary(db);
    expect(out).toBeNull();
  });

  it('parses tag_weights and exposes top-3 by language and era', () => {
    db.prepare('INSERT INTO profile VALUES (?, ?, ?, ?, ?)').run(
      0,
      makeVec(1),
      JSON.stringify({
        lang: { en: 12.4, zh: 3.1, ja: 1.2, fr: 0.5 },
        era:  { '2020-2022': 8.7, '2010-2014': 6.5, '2000s': 2.1, '1990s': 0.9 },
      }),
      187,
      1700000000000,
    );
    const out = loadProfileSummary(db);
    expect(out.sample_count).toBe(187);
    expect(out.updated_at).toBe(1700000000000);
    expect(out.tags_top.lang.map((t) => t.tag)).toEqual(['en', 'zh', 'ja']);
    expect(out.tags_top.era.map((t) => t.tag)).toEqual(['2020-2022', '2010-2014', '2000s']);
    expect(out.tags_top.lang[0].weight).toBeCloseTo(12.4);
  });

  it('computes top favorites by cosine against the profile vector', () => {
    const profileVec = makeVec(1);
    db.prepare('INSERT INTO profile VALUES (?, ?, ?, ?, ?)').run(
      0, profileVec, JSON.stringify({ lang: {}, era: {} }), 50, 1700000000000,
    );
    // close vec (high cosine) and far vec (low cosine)
    db.prepare('INSERT INTO tracks VALUES (?,?,?,?,?,?)').run('s1', 'Close', 'A1', 'en', 2020, makeVec(1));
    db.prepare('INSERT INTO tracks VALUES (?,?,?,?,?,?)').run('s2', 'Far',   'A2', 'en', 2020, makeVec(500));
    db.prepare('INSERT INTO tracks VALUES (?,?,?,?,?,?)').run('s3', 'Mid',   'A3', 'en', 2020, makeVec(100));
    // a track with no feat_vec should be ignored
    db.prepare('INSERT INTO tracks (song_id, name, artist) VALUES (?,?,?)').run('s4', 'Empty', 'A4');

    const out = loadProfileSummary(db, { topFavorites: 2 });
    expect(out.top_favorites).toHaveLength(2);
    expect(out.top_favorites[0].song_id).toBe('s1');  // highest cosine = identical vec
    expect(out.top_favorites[0].cosine).toBeGreaterThan(out.top_favorites[1].cosine);
    expect(out.top_favorites[0].name).toBe('Close');
    expect(out.top_favorites[0].artist).toBe('A1');
  });

  it('caps top_favorites at the requested topFavorites count', () => {
    db.prepare('INSERT INTO profile VALUES (?, ?, ?, ?, ?)').run(
      0, makeVec(1), JSON.stringify({ lang: {}, era: {} }), 1, 0,
    );
    for (let i = 0; i < 20; i++) {
      db.prepare('INSERT INTO tracks VALUES (?,?,?,?,?,?)').run(
        `s${i}`, `T${i}`, 'A', 'en', 2020, makeVec(i + 1),
      );
    }
    const out = loadProfileSummary(db, { topFavorites: 5 });
    expect(out.top_favorites).toHaveLength(5);
  });
});
```

- [ ] **Step 2: Run the test to confirm it fails**

Run from `apps/server`: `npx vitest run test/profile_summary.test.js`
Expected: tests fail with `Cannot find module '../profile_summary.js'`.

- [ ] **Step 3: Implement `profile_summary.js`**

Create `apps/server/profile_summary.js`:

```javascript
const FEAT_DIM = 1042;
const DEFAULT_TOP_FAVORITES = 8;
const DEFAULT_TOP_TAGS = 3;

/**
 * Read the taste profile and compute a small JSON-friendly summary suitable
 * for injection into Claude's prompt. Returns null when no profile row exists
 * (fresh install / before first build_profile run).
 *
 * @param {import('better-sqlite3').Database} db  taste.db handle
 * @param {{topFavorites?:number, topTagsPerDim?:number}} [opts]
 * @returns {null | {
 *   sample_count: number,
 *   updated_at:   number,
 *   tags_top: { lang: Array<{tag:string,weight:number}>, era: Array<{tag:string,weight:number}> },
 *   top_favorites: Array<{song_id:string, name:string|null, artist:string|null, cosine:number}>,
 * }}
 */
export function loadProfileSummary(db, opts = {}) {
  const topFavorites = opts.topFavorites ?? DEFAULT_TOP_FAVORITES;
  const topTags      = opts.topTagsPerDim ?? DEFAULT_TOP_TAGS;

  const row = db.prepare(
    'SELECT vec, tag_weights, sample_count, updated_at FROM profile WHERE id = 0'
  ).get();
  if (!row) return null;

  const profile = new Float32Array(
    row.vec.buffer, row.vec.byteOffset, row.vec.byteLength / 4,
  );

  let tagWeights = { lang: {}, era: {} };
  try { tagWeights = { lang: {}, era: {}, ...JSON.parse(row.tag_weights) }; } catch {}

  const pickTop = (obj) =>
    Object.entries(obj || {})
      .filter(([, w]) => typeof w === 'number')
      .sort((a, b) => b[1] - a[1])
      .slice(0, topTags)
      .map(([tag, weight]) => ({ tag, weight }));

  const tags_top = {
    lang: pickTop(tagWeights.lang),
    era:  pickTop(tagWeights.era),
  };

  const tracks = db.prepare(
    'SELECT song_id, name, artist, feat_vec FROM tracks WHERE feat_vec IS NOT NULL'
  ).all();

  const scored = tracks.map((t) => {
    const vec = new Float32Array(t.feat_vec.buffer, t.feat_vec.byteOffset, t.feat_vec.byteLength / 4);
    let dot = 0;
    const n = Math.min(vec.length, profile.length, FEAT_DIM);
    for (let i = 0; i < n; i++) dot += profile[i] * vec[i];
    return {
      song_id: String(t.song_id),
      name:    t.name ?? null,
      artist:  t.artist ?? null,
      cosine:  dot,
    };
  });

  scored.sort((a, b) => b.cosine - a.cosine);
  const top_favorites = scored.slice(0, topFavorites)
    .map((t) => ({ ...t, cosine: Math.round(t.cosine * 1000) / 1000 }));

  return {
    sample_count: row.sample_count,
    updated_at:   row.updated_at,
    tags_top,
    top_favorites,
  };
}
```

- [ ] **Step 4: Run the test to confirm it passes**

Run from `apps/server`: `npx vitest run test/profile_summary.test.js`
Expected: all 4 tests pass.

- [ ] **Step 5: Commit**

```bash
git add apps/server/profile_summary.js apps/server/test/profile_summary.test.js
git commit -m "feat(server): loadProfileSummary helper for prompt injection"
```

---

## Task 4: `recall.js` — `pickSeeds`

**Files:**
- Create: `apps/server/recall.js`
- Create: `apps/server/test/recall.test.js`

- [ ] **Step 1: Write the failing test**

Create `apps/server/test/recall.test.js` with the seed-picking cases:

```javascript
import { describe, it, expect, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import { pickSeeds } from '../recall.js';

function setupDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE plays (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      song_id TEXT NOT NULL,
      action TEXT NOT NULL
    );
  `);
  return db;
}

function insertPlay(db, action, songId, ts = Date.now()) {
  db.prepare('INSERT INTO plays (ts, song_id, action) VALUES (?,?,?)').run(ts, songId, action);
}

describe('pickSeeds', () => {
  let db;
  beforeEach(() => { db = setupDb(); });

  it('returns [] when there are no plays', () => {
    expect(pickSeeds(db)).toEqual([]);
  });

  it('picks finish/heart counts top-3 in descending order', () => {
    for (let i = 0; i < 5; i++) insertPlay(db, 'finish', 'A');
    for (let i = 0; i < 3; i++) insertPlay(db, 'finish', 'B');
    for (let i = 0; i < 4; i++) insertPlay(db, 'heart',  'C');
    insertPlay(db, 'start', 'D');  // start is ignored
    const out = pickSeeds(db);
    expect(out).toEqual(expect.arrayContaining(['A', 'C', 'B']));
    expect(out).not.toContain('D');
  });

  it('unions count-top with recent-heart-top, dedups overlap', () => {
    // count-top: A (5 finish), B (3 finish), C (heart only count=1)
    for (let i = 0; i < 5; i++) insertPlay(db, 'finish', 'A', 100 + i);
    for (let i = 0; i < 3; i++) insertPlay(db, 'finish', 'B', 200 + i);
    insertPlay(db, 'heart',  'C', 300);  // also picked by count
    // recent-heart-top: D (newest), E, F (older), C (oldest of the hearts)
    insertPlay(db, 'heart', 'F', 400);
    insertPlay(db, 'heart', 'E', 500);
    insertPlay(db, 'heart', 'D', 600);
    const out = pickSeeds(db);
    // A, B from counts; D, E, F from recent hearts; C overlaps but appears once.
    expect(new Set(out)).toEqual(new Set(['A', 'B', 'C', 'D', 'E', 'F']));
    expect(out.length).toBeLessThanOrEqual(6);
  });

  it('limits the union to the configured size', () => {
    for (let i = 0; i < 10; i++) {
      for (let j = 0; j < (10 - i); j++) insertPlay(db, 'finish', `T${i}`);
    }
    const out = pickSeeds(db, { countLimit: 2, heartLimit: 2 });
    expect(out.length).toBeLessThanOrEqual(4);
  });

  it('works when only hearts exist', () => {
    insertPlay(db, 'heart', 'X', 100);
    insertPlay(db, 'heart', 'Y', 200);
    const out = pickSeeds(db);
    expect(new Set(out)).toEqual(new Set(['X', 'Y']));
  });
});
```

- [ ] **Step 2: Run the test to confirm it fails**

Run from `apps/server`: `npx vitest run test/recall.test.js`
Expected: tests fail with `Cannot find module '../recall.js'`.

- [ ] **Step 3: Implement `pickSeeds` in `recall.js`**

Create `apps/server/recall.js`:

```javascript
const DEFAULT_COUNT_LIMIT = 3;
const DEFAULT_HEART_LIMIT = 3;

/**
 * Pick seed song_ids for similarity recall. Union of:
 *   A. Top-N most-played (finish + heart)
 *   B. Top-M most-recently hearted
 *
 * @param {import('better-sqlite3').Database} stateDb
 * @param {{countLimit?:number, heartLimit?:number}} [opts]
 * @returns {string[]}  deduplicated, length <= countLimit + heartLimit
 */
export function pickSeeds(stateDb, opts = {}) {
  const countLimit = opts.countLimit ?? DEFAULT_COUNT_LIMIT;
  const heartLimit = opts.heartLimit ?? DEFAULT_HEART_LIMIT;

  const byCount = stateDb.prepare(
    `SELECT song_id FROM plays
     WHERE action IN ('finish', 'heart')
     GROUP BY song_id
     ORDER BY count(*) DESC, max(ts) DESC
     LIMIT ?`
  ).all(countLimit).map((r) => String(r.song_id));

  const recentHearts = stateDb.prepare(
    `SELECT song_id FROM plays
     WHERE action = 'heart'
     ORDER BY ts DESC
     LIMIT ?`
  ).all(heartLimit).map((r) => String(r.song_id));

  const seen = new Set();
  const out = [];
  for (const sid of [...byCount, ...recentHearts]) {
    if (seen.has(sid)) continue;
    seen.add(sid);
    out.push(sid);
  }
  return out;
}
```

- [ ] **Step 4: Run the test to confirm it passes**

Run from `apps/server`: `npx vitest run test/recall.test.js`
Expected: 5 tests pass.

- [ ] **Step 5: Commit**

```bash
git add apps/server/recall.js apps/server/test/recall.test.js
git commit -m "feat(server): pickSeeds picks union of count-top + recent-heart-top"
```

---

## Task 5: `recall.js` — `recallSimilar`

**Files:**
- Modify: `apps/server/recall.js`
- Modify: `apps/server/test/recall.test.js`

- [ ] **Step 1: Write the failing test**

Append to `apps/server/test/recall.test.js`:

```javascript
import { vi } from 'vitest';

vi.mock('../ncm_api.js', () => ({
  simiSong: vi.fn(),
}));

const { recallSimilar } = await import('../recall.js');
const ncm = await import('../ncm_api.js');

describe('recallSimilar', () => {
  beforeEach(() => { ncm.simiSong.mockReset(); });

  it('returns [] when seeds is empty', async () => {
    const out = await recallSimilar([]);
    expect(out).toEqual([]);
    expect(ncm.simiSong).not.toHaveBeenCalled();
  });

  it('flattens results from multiple seeds and dedups by song_id', async () => {
    ncm.simiSong
      .mockResolvedValueOnce([
        { id: 1, name: 'X', ar: [{ name: 'A1' }], al: { picUrl: 'p1' } },
        { id: 2, name: 'Y', ar: [{ name: 'A2' }] },
      ])
      .mockResolvedValueOnce([
        { id: 2, name: 'Y', ar: [{ name: 'A2' }] },  // dup
        { id: 3, name: 'Z', ar: [{ name: 'A3' }] },
      ]);
    const out = await recallSimilar(['s1', 's2'], { perSeed: 5, poolLimit: 10 });
    expect(out.map((s) => s.song_id)).toEqual(['1', '2', '3']);
    expect(out[0]).toMatchObject({
      song_id: '1', name: 'X', artist: 'A1', cover: 'p1', pool_idx: 0,
    });
    expect(out[2].pool_idx).toBe(2);
  });

  it('excludes ids in recentExcludeSet', async () => {
    ncm.simiSong.mockResolvedValueOnce([
      { id: 1, name: 'X' }, { id: 2, name: 'Y' }, { id: 3, name: 'Z' },
    ]);
    const out = await recallSimilar(['s1'], {
      recentExcludeSet: new Set(['2']),
      poolLimit: 10,
    });
    expect(out.map((s) => s.song_id)).toEqual(['1', '3']);
  });

  it('truncates to poolLimit', async () => {
    ncm.simiSong.mockResolvedValueOnce(
      Array.from({ length: 50 }, (_, i) => ({ id: i + 1, name: `T${i}` }))
    );
    const out = await recallSimilar(['s1'], { perSeed: 50, poolLimit: 20 });
    expect(out).toHaveLength(20);
    expect(out[0].pool_idx).toBe(0);
    expect(out[19].pool_idx).toBe(19);
  });

  it('survives one seed failing — others still contribute', async () => {
    ncm.simiSong
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce([{ id: 1, name: 'A' }]);
    const out = await recallSimilar(['s1', 's2']);
    expect(out.map((s) => s.song_id)).toEqual(['1']);
  });

  it('returns [] when all seeds fail', async () => {
    ncm.simiSong.mockRejectedValue(new Error('nope'));
    const out = await recallSimilar(['s1', 's2']);
    expect(out).toEqual([]);
  });
});
```

- [ ] **Step 2: Run the test to confirm it fails**

Run from `apps/server`: `npx vitest run test/recall.test.js`
Expected: 6 new tests fail with `recallSimilar is not a function`.

- [ ] **Step 3: Implement `recallSimilar` in `recall.js`**

Append to `apps/server/recall.js`:

```javascript
import { simiSong } from './ncm_api.js';

const DEFAULT_PER_SEED   = 10;
const DEFAULT_POOL_LIMIT = 20;

function artistOf(song) {
  const list = song?.ar ?? song?.artists ?? [];
  return list.map((a) => a?.name).filter(Boolean).join(', ');
}

function coverOf(song) {
  return song?.al?.picUrl ?? song?.album?.picUrl ?? null;
}

/**
 * Pull NCM `simi_song` neighbors for each seed in parallel, dedupe by song_id,
 * exclude any id in `recentExcludeSet`, and truncate to `poolLimit` entries.
 * Each entry is annotated with `pool_idx` (its position in the truncated list)
 * so the rank server can give unknown candidates a deterministic micro-ordering.
 *
 * @param {string[]} seeds
 * @param {{
 *   perSeed?:           number,
 *   poolLimit?:         number,
 *   recentExcludeSet?:  Set<string>,
 * }} [opts]
 * @returns {Promise<Array<{
 *   song_id: string,
 *   name: string|null,
 *   artist: string,
 *   cover: string|null,
 *   pool_idx: number,
 * }>>}
 */
export async function recallSimilar(seeds, opts = {}) {
  if (!Array.isArray(seeds) || seeds.length === 0) return [];
  const perSeed   = opts.perSeed   ?? DEFAULT_PER_SEED;
  const poolLimit = opts.poolLimit ?? DEFAULT_POOL_LIMIT;
  const exclude   = opts.recentExcludeSet ?? new Set();

  const settled = await Promise.allSettled(seeds.map((s) => simiSong(s, perSeed)));

  const seen = new Set();
  const out = [];
  for (const r of settled) {
    if (r.status !== 'fulfilled' || !Array.isArray(r.value)) continue;
    for (const song of r.value) {
      const sid = String(song?.id ?? '');
      if (!sid || seen.has(sid) || exclude.has(sid)) continue;
      seen.add(sid);
      out.push({
        song_id: sid,
        name:    song?.name ?? null,
        artist:  artistOf(song),
        cover:   coverOf(song),
        pool_idx: out.length,
      });
      if (out.length >= poolLimit) return out;
    }
  }
  return out;
}
```

- [ ] **Step 4: Run the test to confirm it passes**

Run from `apps/server`: `npx vitest run test/recall.test.js`
Expected: all 11 tests pass.

- [ ] **Step 5: Commit**

```bash
git add apps/server/recall.js apps/server/test/recall.test.js
git commit -m "feat(server): recallSimilar pulls NCM simi_song neighbors per seed"
```

---

## Task 6: Rank server — `pool_order` parameter

**Files:**
- Modify: `apps/taste/server.py:117-172, 242-250`
- Create: `apps/taste/tests/test_rank_pool.py`

> Note: existing `apps/taste/tests/test_rank.py` references a deprecated FastAPI `main` module and is dead code. Don't try to update it; write a fresh file alongside.

- [ ] **Step 1: Write the failing test**

Create `apps/taste/tests/test_rank_pool.py`:

```python
"""Phase G: tests for /rank pool_order behaviour against the stdlib server.

We import the rank() function directly (no HTTP) and seed the in-memory
_state dict so the test is hermetic.
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import server  # apps/taste/server.py


@pytest.fixture(autouse=True)
def reset_state(tmp_path):
    # Empty state.db so recent_play_set returns an empty set.
    state_db = tmp_path / "state.db"
    import sqlite3
    con = sqlite3.connect(state_db)
    con.execute("CREATE TABLE plays (song_id TEXT, ts INTEGER, action TEXT)")
    con.commit()
    con.close()
    server._state["state_db"] = str(state_db)

    # Profile vector: pretend "favorite" tracks point along axis 0.
    profile = np.zeros(1042, dtype=np.float32)
    profile[0] = 1.0
    server._state["profile"] = profile

    feat_by_sid = {
        "good":  np.array([1.0] + [0.0] * 1041, dtype=np.float32),  # cosine 1.0
        "bad":   np.array([-1.0] + [0.0] * 1041, dtype=np.float32), # cosine -1.0
    }
    server._state["feat_by_sid"] = feat_by_sid
    yield


def test_unknown_songs_use_pool_order_for_micro_ordering():
    out = server.rank(
        candidates=["u1", "u2", "u3"],
        now_ms=1700000000000,
        pool_order={"u1": 0, "u2": 1, "u3": 2},
    )
    by_id = {r["song_id"]: r for r in out}
    assert by_id["u1"]["score"] > by_id["u2"]["score"] > by_id["u3"]["score"]
    # All three should still be clustered around 0.5.
    for sid in ("u1", "u2", "u3"):
        assert 0.49 < by_id[sid]["score"] <= 0.5


def test_unknown_songs_fall_back_to_candidates_index_when_no_pool_order():
    out = server.rank(
        candidates=["u1", "u2", "u3"],
        now_ms=1700000000000,
        pool_order=None,
    )
    by_id = {r["song_id"]: r for r in out}
    assert by_id["u1"]["score"] > by_id["u2"]["score"] > by_id["u3"]["score"]


def test_known_good_beats_unknown_beats_known_bad():
    out = server.rank(
        candidates=["bad", "u1", "u2", "good"],
        now_ms=1700000000000,
        pool_order={"u1": 0, "u2": 1},
    )
    sids = [r["song_id"] for r in out]
    assert sids[0] == "good"   # cosine 1.0
    assert sids[-1] == "bad"   # cosine -1.0
    assert "u1" in sids[1:3] and "u2" in sids[1:3]
```

- [ ] **Step 2: Run the test to confirm it fails**

Run from repo root: `python -m pytest apps/taste/tests/test_rank_pool.py -v`
Expected: tests fail because `rank()` does not accept `pool_order` keyword (TypeError).

- [ ] **Step 3: Modify `apps/taste/server.py` `rank()` signature and unknown branch**

Replace the `rank` function (currently lines 134-171) with:

```python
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
```

- [ ] **Step 4: Update the `/rank` HTTP handler to forward `pool_order`**

In `apps/taste/server.py` `do_POST`, find the `/rank` block (around line 242). Replace with:

```python
        if path == "/rank":
            cands = body.get("candidates") or []
            if not isinstance(cands, list):
                self._send(400, {"error": "candidates must be a list"})
                return
            pool_order = body.get("pool_order")
            if pool_order is not None and not isinstance(pool_order, dict):
                self._send(400, {"error": "pool_order must be an object"})
                return
            now_ms = int(body.get("now_ms") or time.time() * 1000)
            ranked = rank(
                [str(s) for s in cands],
                now_ms,
                pool_order={str(k): int(v) for k, v in pool_order.items()} if pool_order else None,
            )
            self._send(200, {"ranked": ranked, "now_ms": now_ms})
            return
```

- [ ] **Step 5: Run the test to confirm it passes**

Run from repo root: `python -m pytest apps/taste/tests/test_rank_pool.py -v`
Expected: 3 tests pass.

- [ ] **Step 6: Commit**

```bash
git add apps/taste/server.py apps/taste/tests/test_rank_pool.py
git commit -m "feat(taste): /rank accepts pool_order for unknown-song micro-ordering"
```

---

## Task 7: `context.js` — render `# Your Listener Profile` section

**Files:**
- Modify: `apps/server/context.js`
- Modify: `apps/server/test/context.test.js`

- [ ] **Step 1: Write the failing test**

Append to `apps/server/test/context.test.js`:

```javascript
describe('context.build profile injection', () => {
  it('omits profile section when profileSummary is null', () => {
    const p = build({ userMsg: 'hi', profileSummary: null });
    expect(p).not.toMatch(/Your Listener Profile/);
  });

  it('renders profile sample_count, top tags, and top favorites', () => {
    const summary = {
      sample_count: 187,
      updated_at:   1700000000000,
      tags_top: {
        lang: [{ tag: 'en', weight: 12.4 }, { tag: 'zh', weight: 3.1 }],
        era:  [{ tag: '2020-2022', weight: 8.7 }, { tag: '2010-2014', weight: 6.5 }],
      },
      top_favorites: [
        { song_id: '1', name: 'Bound 2',    artist: 'Kanye West',    cosine: 0.91 },
        { song_id: '2', name: 'SICKO MODE', artist: 'Travis Scott',  cosine: 0.87 },
      ],
    };
    const p = build({ userMsg: 'hi', profileSummary: summary });
    expect(p).toMatch(/# Your Listener Profile/);
    expect(p).toContain('sample_count: 187');
    expect(p).toContain('en');
    expect(p).toContain('2020-2022');
    expect(p).toContain('Bound 2');
    expect(p).toContain('Kanye West');
    expect(p).toContain('0.91');
  });
});
```

- [ ] **Step 2: Run the test to confirm it fails**

Run from `apps/server`: `npx vitest run test/context.test.js`
Expected: 2 new tests fail (no `# Your Listener Profile` rendered).

- [ ] **Step 3: Modify `apps/server/context.js`**

Update the `build()` signature and add a renderer. Replace the function (lines 36-86) with:

```javascript
export function build({
  userMsg,
  history          = [],
  plays            = [],
  now              = new Date(),
  autoplay         = false,
  profileSummary   = null,
  inspirationPool  = null,
}) {
  const persona = loadPersona();
  const env = [
    `Current time: ${now.toISOString()}`,
    `Weekday: ${now.toLocaleDateString('en-US', { weekday: 'long' })}`,
  ].join('\n');

  const histLines = history.slice(-10).map(h => `${h.role}: ${h.text}`);
  const histText = histLines.length ? histLines.join('\n') : '(none)';

  const playLines = plays.slice(-20).map(p => `${p.action}: ${p.song_id}`);
  const playText = playLines.length ? playLines.join('\n') : '(none)';

  const profileBlock = profileSummary ? renderProfile(profileSummary, now) : null;

  const userSection = autoplay
    ? [
        '# Autoplay Continuation',
        'The listener did not speak — the previous queue just finished playing.',
        'Pick the show back up: briefly reference what was just played',
        '(see Recent Plays above) in the `say` field, then queue 2-3 more',
        'tracks that follow the same vibe.',
        '',
        'CRITICAL RULES for the continuation queue:',
        '- Do NOT repeat any song that appears in Recent Plays.',
        '- Prefer tracks by artists not yet heard in this session, or at',
        '  least different songs from artists already seen.',
        '- 2-3 tracks is the sweet spot; fewer than 2 is not enough.',
        '',
        'Keep the DJ intro short (1-2 sentences) and make it feel like a',
        'seamless bridge rather than a fresh greeting.',
      ].join('\n')
    : ['# User Says', userMsg].join('\n');

  const sections = [
    '# Persona', persona, '',
    '# Environment', env, '',
    '# Recent Conversation', histText, '',
    '# Recent Plays', playText, '',
  ];
  if (profileBlock) sections.push(profileBlock, '');
  sections.push(userSection, '');
  sections.push('# Output Format', OUTPUT_SCHEMA);
  return sections.join('\n');
}

function renderProfile(s, now) {
  const ageH = s.updated_at
    ? Math.max(0, Math.round((now.getTime() - s.updated_at) / 3600000))
    : null;
  const lines = ['# Your Listener Profile'];
  lines.push(
    `sample_count: ${s.sample_count}` +
    (ageH != null ? ` (last rebuild ${ageH}h ago)` : '')
  );
  if (s.tags_top?.lang?.length) {
    lines.push(
      'top languages: ' +
      s.tags_top.lang.map((t) => `${t.tag} (${t.weight.toFixed(1)})`).join(', ')
    );
  }
  if (s.tags_top?.era?.length) {
    lines.push(
      'top eras: ' +
      s.tags_top.era.map((t) => `${t.tag} (${t.weight.toFixed(1)})`).join(', ')
    );
  }
  if (s.top_favorites?.length) {
    lines.push('your favorite-fitting tracks (cosine, name - artist):');
    for (const f of s.top_favorites) {
      const fav = `  ${f.cosine.toFixed(2)}  ${f.name ?? '(unknown)'}` +
                  (f.artist ? ` - ${f.artist}` : '');
      lines.push(fav);
    }
  }
  return lines.join('\n');
}
```

- [ ] **Step 4: Run the test to confirm it passes**

Run from `apps/server`: `npx vitest run test/context.test.js`
Expected: all `context.build*` tests pass (existing + 2 new).

- [ ] **Step 5: Commit**

```bash
git add apps/server/context.js apps/server/test/context.test.js
git commit -m "feat(context): inject taste profile summary into prompt"
```

---

## Task 8: `context.js` — render `# Inspiration Pool` section (autoplay only)

**Files:**
- Modify: `apps/server/context.js`
- Modify: `apps/server/test/context.test.js`

- [ ] **Step 1: Write the failing test**

Append to `apps/server/test/context.test.js`:

```javascript
describe('context.build inspiration pool', () => {
  const pool = [
    { song_id: '12345', name: 'Mercy',    artist: 'Kanye West, Big Sean' },
    { song_id: '67890', name: 'Father Stretch My Hands Pt. 1', artist: 'Kanye West' },
  ];

  it('omits inspiration pool on user-chat path', () => {
    const p = build({ userMsg: 'hi', autoplay: false, inspirationPool: pool });
    expect(p).not.toMatch(/# Inspiration Pool/);
  });

  it('renders inspiration pool on autoplay path with pool', () => {
    const p = build({ userMsg: '', autoplay: true, inspirationPool: pool });
    expect(p).toMatch(/# Inspiration Pool/);
    expect(p).toContain('song_id=12345');
    expect(p).toContain('Mercy - Kanye West, Big Sean');
    expect(p).toContain('Father Stretch My Hands Pt. 1');
  });

  it('omits section when autoplay is true but pool is null/empty', () => {
    expect(build({ userMsg: '', autoplay: true, inspirationPool: null }))
      .not.toMatch(/# Inspiration Pool/);
    expect(build({ userMsg: '', autoplay: true, inspirationPool: [] }))
      .not.toMatch(/# Inspiration Pool/);
  });
});
```

- [ ] **Step 2: Run the test to confirm it fails**

Run from `apps/server`: `npx vitest run test/context.test.js`
Expected: 3 new tests fail.

- [ ] **Step 3: Add inspiration pool rendering to `context.js`**

Modify `apps/server/context.js`. Inside `build()`, after computing `profileBlock`, add:

```javascript
  const poolBlock = (autoplay && Array.isArray(inspirationPool) && inspirationPool.length)
    ? renderPool(inspirationPool)
    : null;
```

Then in the section-assembly loop, **after** pushing `userSection` is wrong order — pool should appear **before** the user section. Adjust the assembly to:

```javascript
  const sections = [
    '# Persona', persona, '',
    '# Environment', env, '',
    '# Recent Conversation', histText, '',
    '# Recent Plays', playText, '',
  ];
  if (profileBlock) sections.push(profileBlock, '');
  if (poolBlock)    sections.push(poolBlock, '');
  sections.push(userSection, '');
  sections.push('# Output Format', OUTPUT_SCHEMA);
  return sections.join('\n');
```

Append the renderer at the bottom of the file:

```javascript
function renderPool(pool) {
  const lines = [
    '# Inspiration Pool',
    'The following tracks are similar to what you have been playing.',
    'You may queue any of them, mix them with new picks, or ignore them',
    'entirely. The pool is just for inspiration.',
    '',
  ];
  for (const t of pool) {
    const artist = t.artist ? `, ${t.artist}` : '';
    const name = t.name ?? '(unknown)';
    lines.push(`  - song_id=${t.song_id}  ${name}${artist ? ' - ' + t.artist : ''}`);
  }
  return lines.join('\n');
}
```

- [ ] **Step 4: Run the test to confirm it passes**

Run from `apps/server`: `npx vitest run test/context.test.js`
Expected: all 11 tests pass (5 original + 2 profile + 3 pool, plus the existing 1 — adjust mental count to whatever `npx vitest run test/context.test.js` reports as total).

- [ ] **Step 5: Commit**

```bash
git add apps/server/context.js apps/server/test/context.test.js
git commit -m "feat(context): inject inspiration pool into autoplay prompt"
```

---

## Task 9: `taste_rank.js` — forward `poolOrder` to rank server

**Files:**
- Modify: `apps/server/taste_rank.js:13-34`

- [ ] **Step 1: Update `rerank()` signature**

Replace the `rerank` function in `apps/server/taste_rank.js` (lines 13-34) with:

```javascript
/**
 * @param {string[]} songIds
 * @param {{poolOrder?: Record<string, number>}} [opts]
 * @returns {Promise<Array<{song_id:string, score:number, cosine:number|null, recent:boolean}>|null>}
 */
export async function rerank(songIds, opts = {}) {
  if (!Array.isArray(songIds) || songIds.length === 0) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const body = { candidates: songIds };
  if (opts.poolOrder && Object.keys(opts.poolOrder).length) {
    body.pool_order = opts.poolOrder;
  }
  try {
    const res = await fetch(`${RANK_URL}/rank`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`rank http ${res.status}`);
    const data = await res.json();
    return Array.isArray(data?.ranked) ? data.ranked : null;
  } catch (err) {
    console.warn('[rank] skipping rerank:', err?.message || String(err));
    return null;
  } finally {
    clearTimeout(timer);
  }
}
```

- [ ] **Step 2: Run all server tests to confirm nothing broke**

Run from `apps/server`: `npx vitest run`
Expected: all existing tests still pass; no test exercises `rerank` directly because it's mocked in `chat_route.test.js` (this is the right thing — `rerank` is a thin transport, real coverage is via the Python rank server tests).

- [ ] **Step 3: Commit**

```bash
git add apps/server/taste_rank.js
git commit -m "feat(rank-client): rerank() forwards optional poolOrder to /rank"
```

---

## Task 10: `chat_route.js` — wire profile + recall into the handler

**Files:**
- Modify: `apps/server/chat_route.js`
- Modify: `apps/server/test/chat_route.test.js`

- [ ] **Step 1: Write the failing test**

Append to `apps/server/test/chat_route.test.js`. Extend the mocks at the top first — replace the existing `vi.mock` blocks (lines 5-32) with:

```javascript
vi.mock('../brain_adapter.js', () => ({
  generate: vi.fn(),
}));
vi.mock('../ncm_api.js', () => ({
  setCookie: vi.fn(),
  getCookie: vi.fn(() => ''),
  search: vi.fn(),
  songUrl: vi.fn(),
  simiSong: vi.fn(),
}));
vi.mock('../tts.js', () => ({
  synth: vi.fn(async () => ({ path: '/tmp/fake.mp3', hash: 'deadbeef', cached: true })),
  DEFAULT_VOICE: 'test-voice',
}));
vi.mock('../taste_rank.js', () => ({
  rerank: vi.fn(async () => null),
  applyRank: vi.fn((queue, ranked) => {
    if (!ranked) return queue;
    const byId = new Map(ranked.map((r, i) => [r.song_id, { idx: i, ...r }]));
    const annotated = queue.map((q) => {
      const r = byId.get(q.song_id);
      return r
        ? { ...q, rank_score: r.score, rank_recent: !!r.recent, _i: r.idx }
        : { ...q, rank_score: null, rank_recent: false, _i: Infinity };
    });
    annotated.sort((a, b) => a._i - b._i);
    return annotated.map(({ _i, ...rest }) => rest);
  }),
}));
vi.mock('../profile_summary.js', () => ({
  loadProfileSummary: vi.fn(() => null),
}));
vi.mock('../recall.js', () => ({
  pickSeeds: vi.fn(() => []),
  recallSimilar: vi.fn(async () => []),
}));
```

Update the import block right after the mocks:

```javascript
const { createApp } = await import('../index.js');
const { registerChat } = await import('../chat_route.js');
const brain   = await import('../brain_adapter.js');
const ncm     = await import('../ncm_api.js');
const tts     = await import('../tts.js');
const taste   = await import('../taste_rank.js');
const profile = await import('../profile_summary.js');
const recall  = await import('../recall.js');
```

Append at the end of the file (inside the `describe('POST /api/chat', ...)` block):

```javascript
  it('injects profile summary into the prompt on user-chat path', async () => {
    profile.loadProfileSummary.mockReturnValueOnce({
      sample_count: 100, updated_at: Date.now(),
      tags_top: { lang: [{ tag: 'en', weight: 5 }], era: [] },
      top_favorites: [{ song_id: '1', name: 'Fav', artist: 'Star', cosine: 0.9 }],
    });
    brain.generate.mockResolvedValueOnce({ say: 'ok', play: [], reason: '', segue: '' });
    const { app } = buildApp();
    const r = await request(app).post('/api/chat').send({ text: 'hi' });
    expect(r.status).toBe(200);
    const promptArg = brain.generate.mock.calls[0][0];
    expect(promptArg).toContain('# Your Listener Profile');
    expect(promptArg).toContain('Fav');
    // user-chat path should NOT carry an inspiration pool
    expect(promptArg).not.toMatch(/# Inspiration Pool/);
    expect(recall.recallSimilar).not.toHaveBeenCalled();
  });

  it('autoplay calls pickSeeds + recallSimilar and injects pool + pool_order to rerank', async () => {
    profile.loadProfileSummary.mockReturnValueOnce(null);
    recall.pickSeeds.mockReturnValueOnce(['seed1', 'seed2']);
    recall.recallSimilar.mockResolvedValueOnce([
      { song_id: '111', name: 'P1', artist: 'A1', cover: null, pool_idx: 0 },
      { song_id: '222', name: 'P2', artist: 'A2', cover: null, pool_idx: 1 },
    ]);
    brain.generate.mockResolvedValueOnce({
      say: 'continuing', play: [{ query: 'p1' }, { query: 'p2' }],
      reason: '', segue: '',
    });
    ncm.search
      .mockResolvedValueOnce([{ id: 111, name: 'P1', ar: [{ name: 'A1' }] }])
      .mockResolvedValueOnce([{ id: 222, name: 'P2', ar: [{ name: 'A2' }] }]);
    ncm.songUrl
      .mockResolvedValueOnce('https://m7/p1.mp3')
      .mockResolvedValueOnce('https://m7/p2.mp3');

    const { app } = buildApp();
    const r = await request(app).post('/api/chat').send({ autoplay: true });
    expect(r.status).toBe(200);
    expect(recall.pickSeeds).toHaveBeenCalled();
    expect(recall.recallSimilar).toHaveBeenCalledWith(
      ['seed1', 'seed2'],
      expect.objectContaining({
        recentExcludeSet: expect.any(Set),
        poolLimit: 20,
      })
    );
    const promptArg = brain.generate.mock.calls[0][0];
    expect(promptArg).toContain('# Inspiration Pool');
    expect(promptArg).toContain('song_id=111');
    expect(promptArg).toContain('P1 - A1');
    // rerank should have received poolOrder
    expect(taste.rerank).toHaveBeenCalledWith(
      ['111', '222'],
      expect.objectContaining({
        poolOrder: { '111': 0, '222': 1 },
      })
    );
  });

  it('autoplay falls back gracefully when recall pool is empty', async () => {
    recall.pickSeeds.mockReturnValueOnce([]);  // no seeds -> no recall
    brain.generate.mockResolvedValueOnce({
      say: 'rolling', play: [{ query: 'free pick' }],
      reason: '', segue: '',
    });
    ncm.search.mockResolvedValueOnce([{ id: 555, name: 'F', ar: [{ name: 'X' }] }]);
    ncm.songUrl.mockResolvedValueOnce('u');

    const { app } = buildApp();
    const r = await request(app).post('/api/chat').send({ autoplay: true });
    expect(r.status).toBe(200);
    expect(recall.recallSimilar).not.toHaveBeenCalled();
    const promptArg = brain.generate.mock.calls[0][0];
    expect(promptArg).not.toMatch(/# Inspiration Pool/);
    expect(r.body.queue).toHaveLength(1);
  });
```

- [ ] **Step 2: Run the test to confirm it fails**

Run from `apps/server`: `npx vitest run test/chat_route.test.js`
Expected: 3 new tests fail (profile not in prompt, recall not called, etc.).

- [ ] **Step 3: Modify `apps/server/chat_route.js`**

Replace the file with:

```javascript
import { build as buildPrompt } from './context.js';
import { generate as brainGenerate } from './brain_adapter.js';
import { search, songUrl } from './ncm_api.js';
import { synth as synthTts } from './tts.js';
import { rerank, applyRank } from './taste_rank.js';
import { loadProfileSummary } from './profile_summary.js';
import { pickSeeds, recallSimilar } from './recall.js';

function artistOf(song) {
  const list = song.ar ?? song.artists ?? [];
  return list.map(a => a.name).filter(Boolean).join(', ');
}

/**
 * @param {import('express').Express} app
 * @param {import('better-sqlite3').Database} db          state.db handle
 * @param {{tasteDb?: import('better-sqlite3').Database}} [opts]  taste.db handle for profile reads
 */
export function registerChat(app, db, opts = {}) {
  const tasteDb = opts.tasteDb || null;

  const insertConv = db.prepare(
    'INSERT INTO conversations (ts, role, text, provider) VALUES (?, ?, ?, ?)'
  );
  const loadHistory = db.prepare(
    'SELECT role, text FROM conversations ORDER BY id DESC LIMIT 10'
  );
  const loadPlays = db.prepare(
    'SELECT action, song_id FROM plays ORDER BY id DESC LIMIT 20'
  );

  app.post('/api/chat', async (req, res) => {
    const text = req.body?.text;
    const autoplay = !!req.body?.autoplay;
    if (!autoplay && (!text || typeof text !== 'string')) {
      return res.status(400).json({ error: 'missing_text' });
    }

    if (!autoplay) insertConv.run(Date.now(), 'user', text, null);

    const history = loadHistory.all().reverse();
    const plays   = loadPlays.all().reverse();

    // Profile summary: both paths.
    let profileSummary = null;
    if (tasteDb) {
      try { profileSummary = loadProfileSummary(tasteDb); }
      catch (err) { console.warn('[chat] profile_summary failed:', err?.message); }
    }

    // Recall pool: autoplay only.
    let inspirationPool = null;
    if (autoplay) {
      const seeds = pickSeeds(db);
      if (seeds.length) {
        const recentExcludeSet = new Set(plays.map((p) => String(p.song_id)));
        try {
          const pool = await recallSimilar(seeds, { recentExcludeSet, poolLimit: 20 });
          if (pool && pool.length >= 2) inspirationPool = pool;
        } catch (err) {
          console.warn('[chat] recall failed:', err?.message);
        }
      }
    }

    const prompt = buildPrompt({
      userMsg: text || '',
      history, plays, autoplay,
      profileSummary,
      inspirationPool,
    });

    let brainOut;
    try {
      brainOut = await brainGenerate(prompt, { timeoutMs: 120000 });
    } catch (err) {
      console.error('[chat] brain_failed:', err?.stack || err);
      return res.status(500).json({ error: 'brain_failed', detail: String(err) });
    }

    insertConv.run(Date.now(), 'assistant', brainOut.say ?? '', 'claude_code');

    // Hard-dedupe queue against last 20 plays for autoplay (existing safety net).
    const recentSongIds = autoplay
      ? new Set(plays
          .filter((p) => p.action === 'finish' || p.action === 'start')
          .map((p) => String(p.song_id)))
      : null;

    const queue = [];
    for (const item of brainOut.play ?? []) {
      if (!item?.query) continue;
      const songs = await search(item.query).catch(() => []);
      if (!songs.length) continue;
      let s = null;
      for (const candidate of songs) {
        if (recentSongIds && recentSongIds.has(String(candidate.id))) continue;
        s = candidate;
        break;
      }
      if (!s) continue;
      const url = await songUrl(s.id).catch(() => null);
      if (!url) continue;
      queue.push({
        song_id: String(s.id),
        name:    s.name,
        artist:  artistOf(s),
        cover:   s.album?.picUrl ?? s.al?.picUrl ?? null,
        url,
        query:   item.query,
      });
    }

    // Build pool_order map from inspirationPool so unknown candidates rank deterministically.
    let poolOrder = undefined;
    if (inspirationPool) {
      poolOrder = {};
      for (const p of inspirationPool) poolOrder[p.song_id] = p.pool_idx;
    }

    const ranked = await rerank(queue.map((q) => q.song_id), poolOrder ? { poolOrder } : {});
    const orderedQueue = applyRank(queue, ranked);

    let dj_audio_url = null;
    const sayText = brainOut.say?.trim();
    if (sayText) {
      try {
        const { hash } = await synthTts(sayText);
        dj_audio_url = `/tts/${hash}.mp3`;
      } catch (err) {
        console.error('[chat] tts_synth_failed:', err?.message || err);
      }
    }

    res.json({
      say:    brainOut.say ?? '',
      queue:  orderedQueue,
      reason: brainOut.reason ?? '',
      segue:  brainOut.segue ?? '',
      dj_audio_url,
    });
  });
}
```

- [ ] **Step 4: Run the chat_route tests**

Run from `apps/server`: `npx vitest run test/chat_route.test.js`
Expected: all tests pass — both the existing 7 and the 3 new ones.

- [ ] **Step 5: Run the full server suite**

Run from `apps/server`: `npx vitest run`
Expected: all tests pass across all files. If a count regression appears, fix before continuing.

- [ ] **Step 6: Commit**

```bash
git add apps/server/chat_route.js apps/server/test/chat_route.test.js
git commit -m "feat(chat): wire profile + recall pool + pool_order into chat handler"
```

---

## Task 11: Wire `tasteDb` handle into `registerChat`

**Files:**
- Modify: `apps/server/index.js`

The `registerChat` function now accepts `{ tasteDb }`. The server entry needs to open `taste.db` and pass it through.

- [ ] **Step 1: Inspect `apps/server/index.js`**

Run: `cat apps/server/index.js`

Find the `registerChat(app, db)` call. Note where `state.db` is opened — `taste.db` should be opened the same way.

- [ ] **Step 2: Add a read-only handle to `taste.db` and pass it through**

Find the existing `registerChat(app, db);` call (typically near where state.db is initialized). Adjust:

```javascript
import Database from 'better-sqlite3';
// ... other imports already present ...

// near where state.db is opened:
const tasteDbPath = process.env.CLAUDIO_TASTE_DB || 'E:/Claudio/data/taste.db';
let tasteDb = null;
try {
  tasteDb = new Database(tasteDbPath, { readonly: true, fileMustExist: true });
} catch (err) {
  console.warn('[server] taste.db unavailable, profile injection disabled:', err.message);
}

// where registerChat is called:
registerChat(app, db, { tasteDb });
```

If the codebase uses a `createApp()` factory rather than top-level wiring, add the `tasteDb` parameter to the place that calls `registerChat`. Do not modify `createApp()` itself if it's used by tests — keep `registerChat`'s default `opts = {}` so existing test setups still work.

- [ ] **Step 3: Smoke-test the server boots**

Run from `apps/server`: `node index.js`
Expected: `[server] listening on ...` and no `taste.db unavailable` warning (assuming you have `data/taste.db`).
Stop with Ctrl+C.

- [ ] **Step 4: Run the full server test suite**

Run from `apps/server`: `npx vitest run`
Expected: all tests still pass — `chat_route.test.js` constructs its app with `registerChat(app, db)` (no `tasteDb`) which falls through to `loadProfileSummary` returning null, the mocked behavior.

- [ ] **Step 5: Commit**

```bash
git add apps/server/index.js
git commit -m "feat(server): pass taste.db handle into registerChat for profile injection"
```

---

## Task 12: End-to-end smoke test

**Files:**
- (no edits)

- [ ] **Step 1: Restart the local stack**

In the running Claudio app: tray → Quit. Then double-click the desktop shortcut. Wait for "Server: ok" + "Rank: ok" + Vite ready.

- [ ] **Step 2: Verify rank server picked up the bumped heart weight**

Trigger a profile rebuild (any 20th finish/heart event will). To force one immediately, run from the repo root:

```bash
curl -X POST http://127.0.0.1:5179/rebuild -H 'Content-Type: application/json' -d '{}'
```

Expected: `{"status":"ok", "sample_count":<N>, ...}` — `sample_count` non-zero.

- [ ] **Step 3: Type a chat message and watch the prompt**

Open dev tools → Network → filter to `/api/chat`. Send "play me something". The response should arrive with a queue. Check the Node server stdout — there should be no `[chat] profile_summary failed` or `[chat] recall failed` warnings.

- [ ] **Step 4: Trigger autoplay**

Let the queue finish. Watch for:
- A new DJ voice line plays.
- The DJ text appears in the chat panel as an assistant message (this was wired in the previous Phase G iteration; should still work).
- Tracks in the new queue should not duplicate any from the recent 20.

In Node stdout look for: no `[chat] recall failed`, no rerank errors. The brain prompt size will be ~3-5 KB; that is expected.

- [ ] **Step 5: If anything regressed, file findings and stop**

If autoplay loops back to the same songs, check whether `pickSeeds` returned reasonable ids:

```bash
sqlite3 data/state.db "SELECT song_id, count(*) FROM plays WHERE action IN ('finish','heart') GROUP BY song_id ORDER BY count(*) DESC LIMIT 5;"
```

If the prompt looks malformed, peek at the brain input by adding a temp `console.log(prompt.slice(0, 2000))` before `brainGenerate(prompt, ...)`, run a single chat, then revert.

- [ ] **Step 6: No commit unless a fix was made**

Smoke verification produces no code changes by itself. If a fix was needed, commit it as a fixup with the relevant file(s).

---

## Self-review

- ✅ Spec coverage: each spec section is mapped to a task — H (Task 1), simiSong (2), profile_summary (3), pickSeeds + recallSimilar (4-5), rank server pool_order (6), context profile/pool (7-8), taste_rank client (9), chat_route wiring (10), index.js handle (11), smoke (12).
- ✅ No placeholders.
- ✅ Type consistency: `pickSeeds` / `recallSimilar` / `loadProfileSummary` / `simiSong` signatures used in chat_route match the definitions.
- ⚠️ One implicit assumption: the existing `chat_route.test.js` `buildApp()` factory does not pass `tasteDb`, so `loadProfileSummary` is called with `null` — the production code guards `if (tasteDb)`. Tests verify both paths via the `loadProfileSummary` mock.
