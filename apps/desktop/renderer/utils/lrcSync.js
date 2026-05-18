// apps/desktop/renderer/utils/lrcSync.js

/**
 * Binary search: find the last index `i` where lyrics[i].ts_ms <= currentMs.
 * Returns -1 if currentMs is before the first line or lyrics is empty.
 *
 * @param {Array<{ts_ms: number, text: string}>} lyrics  sorted by ts_ms ascending
 * @param {number} currentMs
 * @returns {number}  index in lyrics, or -1
 */
export function findActiveLine(lyrics, currentMs) {
  if (!Array.isArray(lyrics) || lyrics.length === 0) return -1;
  if (currentMs < lyrics[0].ts_ms) return -1;
  let lo = 0, hi = lyrics.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lyrics[mid].ts_ms <= currentMs) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}
