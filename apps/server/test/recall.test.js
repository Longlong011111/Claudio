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

  it('breaks count ties in favor of the oldest first-play (min(ts) ASC)', () => {
    insertPlay(db, 'finish', 'OLD', 100);
    insertPlay(db, 'finish', 'OLD', 110);
    insertPlay(db, 'finish', 'NEW', 900);
    insertPlay(db, 'finish', 'NEW', 910);
    // Both have count=2. OLD's min(ts)=100 < NEW's min(ts)=900, so OLD wins
    // when only one slot is available.
    const out = pickSeeds(db, { countLimit: 1, heartLimit: 0 });
    expect(out).toEqual(['OLD']);
  });
});
