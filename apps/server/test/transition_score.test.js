import { describe, it, expect, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import { loadMode, loadDjTalkEvery } from '../transition_score.js';

function setupDb(prefs = {}) {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE prefs (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  for (const [k, v] of Object.entries(prefs)) {
    db.prepare('INSERT INTO prefs (key, value) VALUES (?, ?)').run(k, v);
  }
  return db;
}

describe('loadMode', () => {
  it('returns listen by default', () => {
    expect(loadMode(setupDb({}))).toBe('listen');
  });
  it('returns dj when set', () => {
    expect(loadMode(setupDb({ mode: 'dj' }))).toBe('dj');
  });
  it('returns listen for any invalid stored value', () => {
    expect(loadMode(setupDb({ mode: 'garbage' }))).toBe('listen');
  });
});

describe('loadDjTalkEvery', () => {
  it('returns 4 by default', () => {
    expect(loadDjTalkEvery(setupDb({}))).toBe(4);
  });
  it('returns parsed integer', () => {
    expect(loadDjTalkEvery(setupDb({ dj_talk_every: '7' }))).toBe(7);
  });
  it('falls back to 4 on invalid value', () => {
    expect(loadDjTalkEvery(setupDb({ dj_talk_every: 'abc' }))).toBe(4);
    expect(loadDjTalkEvery(setupDb({ dj_talk_every: '0' }))).toBe(4);
    expect(loadDjTalkEvery(setupDb({ dj_talk_every: '21' }))).toBe(4);
  });
});
