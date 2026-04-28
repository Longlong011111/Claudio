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

  it('skips tracks whose feat_vec has the wrong byte length', () => {
    db.prepare('INSERT INTO profile VALUES (?, ?, ?, ?, ?)').run(
      0, makeVec(1), JSON.stringify({ lang: {}, era: {} }), 1, 0,
    );
    // valid track
    db.prepare('INSERT INTO tracks VALUES (?,?,?,?,?,?)').run('s1', 'Good', 'A', 'en', 2020, makeVec(1));
    // wrong dim — half-sized BLOB
    const half = Buffer.alloc(2 * 1042);  // 2 bytes per float, not 4
    db.prepare('INSERT INTO tracks VALUES (?,?,?,?,?,?)').run('s2', 'Bad', 'A', 'en', 2020, half);

    const out = loadProfileSummary(db);
    expect(out.top_favorites.map((f) => f.song_id)).toEqual(['s1']);
  });
});
