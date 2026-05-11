// Thin client for the local taste rank server (apps/taste/server.py).
// If the server is down or times out, rerank() returns null and chat_route
// keeps Claude's original queue order.

const RANK_URL = process.env.CLAUDIO_RANK_URL || 'http://127.0.0.1:5179';
const TIMEOUT_MS = Number(process.env.CLAUDIO_RANK_TIMEOUT_MS ?? 3000);
const REBUILD_TIMEOUT_MS = Number(process.env.CLAUDIO_RANK_REBUILD_TIMEOUT_MS ?? 30000);

/**
 * @param {string[]} songIds
 * @param {{poolOrder?: Record<string, number>, prevSongId?: string, mode?: 'listen'|'dj'}} [opts]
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
  if (opts.mode === 'dj') {
    body.mode = 'dj';
    if (opts.prevSongId) body.prev_song_id = opts.prevSongId;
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

/**
 * Ask the rank server to rebuild the profile from the latest plays and
 * hot-reload it. Fire-and-forget; callers should not block on this.
 * @returns {Promise<{sample_count:number, updated_at:number}|null>}
 */
export async function rebuild() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REBUILD_TIMEOUT_MS);
  try {
    const res = await fetch(`${RANK_URL}/rebuild`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`rebuild http ${res.status}`);
    return await res.json();
  } catch (err) {
    console.warn('[rank] rebuild failed:', err?.message || String(err));
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Reorders `queue` in-place-free fashion by the song_id order of `ranked`.
 * Queue items absent from `ranked` keep their original order and get appended
 * at the end. When `ranked` is null the queue passes through unchanged.
 *
 * Each queue item is returned with `rank_score` and `rank_recent` annotations
 * when a rank entry is available, so the client can surface the signal.
 *
 * @template {{song_id:string}} T
 * @param {T[]} queue
 * @param {Array<{song_id:string, score:number, recent?:boolean}>|null} ranked
 * @returns {T[]}
 */
export function applyRank(queue, ranked) {
  if (!ranked) return queue;

  const byId = new Map(ranked.map((r, i) => [r.song_id, { idx: i, ...r }]));
  const annotated = queue.map((q) => {
    const r = byId.get(q.song_id);
    return r
      ? { ...q, rank_score: r.score, rank_recent: !!r.recent, _rankIdx: r.idx }
      : { ...q, rank_score: null, rank_recent: false, _rankIdx: Infinity };
  });
  annotated.sort((a, b) => a._rankIdx - b._rankIdx);
  return annotated.map(({ _rankIdx, ...rest }) => rest);
}
