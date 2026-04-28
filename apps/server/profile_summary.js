const FEAT_DIM = 1042;
const DEFAULT_TOP_FAVORITES = 8;
const DEFAULT_TOP_TAGS = 3;

function bufToF32(buf) {
  // better-sqlite3 BLOBs come back as pooled Buffers with arbitrary byteOffset;
  // `new Float32Array(buf.buffer, off, len)` throws RangeError when off % 4 !== 0.
  // Copy the slice into a fresh ArrayBuffer to guarantee alignment.
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return new Float32Array(ab);
}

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
  if (row.vec.byteLength !== FEAT_DIM * 4) return null;  // schema mismatch

  const profile = bufToF32(row.vec);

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

  const scored = [];
  for (const t of tracks) {
    if (t.feat_vec.byteLength !== FEAT_DIM * 4) continue;  // dim mismatch → skip
    const vec = bufToF32(t.feat_vec);
    let dot = 0;
    for (let i = 0; i < FEAT_DIM; i++) dot += profile[i] * vec[i];
    scored.push({
      song_id: String(t.song_id),
      name:    t.name ?? null,
      artist:  t.artist ?? null,
      cosine:  dot,
    });
  }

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
