// apps/server/audio_meta.js

/**
 * Compute a 0-100 energy scalar from a stored librosa RMS energy_curve blob.
 * Curve values are typically 0.0-0.5; we scale by 200 and clamp.
 * @param {Buffer|null} blob
 * @returns {number|null}
 */
export function computeEnergyMean(blob) {
  if (!blob || blob.length === 0) return null;
  // Float32Array requires both byteOffset and byteLength to be multiples of 4.
  // A misaligned/truncated blob would otherwise crash /api/chat for the whole queue.
  if (blob.byteOffset % 4 !== 0 || blob.byteLength % 4 !== 0) return null;
  const f32 = new Float32Array(blob.buffer, blob.byteOffset, blob.byteLength / 4);
  if (f32.length === 0) return null;
  let sum = 0;
  for (let i = 0; i < f32.length; i++) sum += f32[i];
  const mean = sum / f32.length;
  return Math.max(0, Math.min(100, Math.round(mean * 200)));
}

/**
 * Left-join queue items with audio_meta from taste.db tracks table.
 * Adds {bpm, camelot, energy} to each item; null for unmatched.
 * @param {Array<{song_id: string|number}>} queue
 * @param {import('better-sqlite3').Database|null} tasteDb
 * @returns {Array}
 */
export function decorateWithAudioMeta(queue, tasteDb) {
  if (!tasteDb || queue.length === 0) return queue;
  const ids = queue.map((q) => String(q.song_id));
  const placeholders = ids.map(() => '?').join(',');
  const rows = tasteDb
    .prepare(`SELECT song_id, bpm, music_key, energy_curve FROM tracks WHERE song_id IN (${placeholders})`)
    .all(...ids);
  const byId = new Map();
  for (const row of rows) {
    byId.set(String(row.song_id), {
      bpm: (row.bpm != null && row.bpm > 0) ? Math.round(row.bpm) : null,
      camelot: row.music_key || null,
      energy: computeEnergyMean(row.energy_curve),
    });
  }
  return queue.map((q) => ({
    ...q,
    ...(byId.get(String(q.song_id)) || { bpm: null, camelot: null, energy: null }),
  }));
}
