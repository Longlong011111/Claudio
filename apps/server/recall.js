import { simiSong } from './ncm_api.js';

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

  // Tiebreak: oldest first-play wins — "long-loved" tracks rank above
  // recently-rediscovered ones at equal count.
  const byCount = stateDb.prepare(
    `SELECT song_id FROM plays
     WHERE action IN ('finish', 'heart')
     GROUP BY song_id
     ORDER BY count(*) DESC, min(ts) ASC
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

// ── recallSimilar ────────────────────────────────────────────────────────────

const DEFAULT_PER_SEED   = 10;
const DEFAULT_POOL_LIMIT = 20;
const DEFAULT_TIMEOUT_MS = 5000;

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
 *   timeoutMs?:         number,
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
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const settled = await Promise.allSettled(
    seeds.map((s) => Promise.race([
      simiSong(s, perSeed),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('simi_song timeout')), timeoutMs)),
    ]))
  );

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
