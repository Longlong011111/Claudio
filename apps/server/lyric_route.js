import { lyric as fetchLyricNcm } from './ncm_api.js';

const LRU_MAX = 200;
const FAIL_TTL_MS = 30 * 60 * 1000;

// key: song_id (string) → value: { lyrics, hasLrc, _failedAt }
const cache = new Map();

function lruTouch(key, value) {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > LRU_MAX) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
}

// Parse "[mm:ss.xx]text" (and "[mm:ss]text"). Returns array of {ts_ms, text} sorted asc.
// Skip metadata tags ([ti:...] [ar:...] etc. — anything where bracketed key is non-numeric).
// One line may have multiple timestamps; expand into separate entries.
export function parseLrc(raw) {
  if (!raw || typeof raw !== 'string') return [];
  const out = [];
  const TS_RE = /\[(\d+):(\d+)(?:\.(\d+))?\]/g;
  for (const line of raw.split(/\r?\n/)) {
    const stamps = [];
    let m;
    TS_RE.lastIndex = 0;
    while ((m = TS_RE.exec(line)) !== null) {
      const min = parseInt(m[1], 10);
      const sec = parseInt(m[2], 10);
      const frac = m[3] ? parseInt(m[3].padEnd(3, '0').slice(0, 3), 10) : 0;
      stamps.push(min * 60_000 + sec * 1000 + frac);
    }
    if (stamps.length === 0) continue;
    const text = line.replace(TS_RE, '').trim();
    if (!text) continue;
    for (const ts of stamps) out.push({ ts_ms: ts, text });
  }
  out.sort((a, b) => a.ts_ms - b.ts_ms);
  return out;
}

/** @param {import('express').Express} app */
export function registerLyric(app) {
  app.get('/api/lyric/:song_id', async (req, res) => {
    const songId = req.params.song_id;
    if (!/^\d+$/.test(songId)) {
      return res.status(400).json({ error: 'invalid_song_id' });
    }

    const cached = cache.get(songId);
    if (cached) {
      if (cached._failedAt && Date.now() - cached._failedAt < FAIL_TTL_MS) {
        lruTouch(songId, cached);
        return res.json({ hasLrc: false, lyrics: [] });
      }
      if (!cached._failedAt) {
        lruTouch(songId, cached);
        return res.json({ hasLrc: cached.hasLrc, lyrics: cached.lyrics });
      }
      // Stale failure — fall through and refetch
    }

    let raw = '';
    try {
      raw = await fetchLyricNcm(songId);
    } catch (err) {
      console.warn('[lyric] ncm_fail:', songId, err?.message || err);
      lruTouch(songId, { hasLrc: false, lyrics: [], _failedAt: Date.now() });
      return res.json({ hasLrc: false, lyrics: [] });
    }

    // DIAGNOSTIC: log raw NCM lyric response shape so we can see why hasLrc may be false
    console.log('[lyric] song_id=%s raw_type=%s raw_len=%s raw_preview=%j',
      songId,
      typeof raw,
      typeof raw === 'string' ? raw.length : 'N/A',
      typeof raw === 'string' ? raw.slice(0, 200) : raw);

    const lyrics = parseLrc(raw);
    const hasLrc = lyrics.length > 0;
    console.log('[lyric] song_id=%s parsed_count=%d hasLrc=%s', songId, lyrics.length, hasLrc);
    lruTouch(songId, { hasLrc, lyrics });
    res.json({ hasLrc, lyrics });
  });
}

// Test hook — clear LRU between tests
export function _resetCache() { cache.clear(); }
