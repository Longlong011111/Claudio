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
