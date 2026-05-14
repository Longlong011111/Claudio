import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { initDb } from '../state.js';

let dbPath;
const openDbs = [];

function open(p) {
  const db = initDb(p);
  openDbs.push(db);
  return db;
}

beforeEach(() => {
  dbPath = path.join(os.tmpdir(), `claudio-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
});

afterEach(() => {
  while (openDbs.length) {
    try { openDbs.pop().close(); } catch { /* ignore */ }
  }
  for (const suffix of ['', '-wal', '-shm']) {
    const p = dbPath + suffix;
    if (fs.existsSync(p)) {
      try { fs.unlinkSync(p); } catch { /* Windows: handle race */ }
    }
  }
});

describe('state.initDb prefs table', () => {
  it('creates prefs table with defaults on a fresh db', () => {
    const db = initDb(':memory:');
    const rows = db.prepare('SELECT key, value FROM prefs').all();
    const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    expect(map.mode).toBe('listen');
    expect(map.dj_talk_every).toBe('4');
  });

  it('does not overwrite existing pref values on re-init', () => {
    const db = initDb(':memory:');
    db.prepare("UPDATE prefs SET value = 'dj' WHERE key = 'mode'").run();
    db.prepare(`INSERT OR IGNORE INTO prefs (key, value) VALUES ('mode', 'listen')`).run();
    const mode = db.prepare("SELECT value FROM prefs WHERE key = 'mode'").get().value;
    expect(mode).toBe('dj');
  });
});

describe('initDb', () => {
  it('creates conversations / plays / kv / tts_cache tables', () => {
    const db = open(dbPath);
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(r => r.name);
    expect(names).toEqual(expect.arrayContaining(['conversations', 'plays', 'kv', 'tts_cache']));
  });

  it('enables WAL mode', () => {
    const db = open(dbPath);
    const mode = db.pragma('journal_mode', { simple: true });
    expect(String(mode).toLowerCase()).toBe('wal');
  });

  it('creates idx_plays_ts and idx_plays_song indexes', () => {
    const db = open(dbPath);
    const idx = db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map(r => r.name);
    expect(idx).toEqual(expect.arrayContaining(['idx_plays_ts', 'idx_plays_song']));
  });

  it('is idempotent (second call does not throw)', () => {
    open(dbPath);
    expect(() => open(dbPath)).not.toThrow();
  });
});

describe('state.initDb listener_count', () => {
  it('initializes listener_count to "1" on first run', () => {
    const db = initDb(':memory:');
    const row = db.prepare("SELECT value FROM prefs WHERE key = 'listener_count'").get();
    expect(row.value).toBe('1');
  });

  it('increments listener_count on subsequent initDb calls against same file', () => {
    const tmpPath = path.join(os.tmpdir(), `claudio-state-test-${Date.now()}.db`);
    try {
      let db = initDb(tmpPath);
      expect(db.prepare("SELECT value FROM prefs WHERE key='listener_count'").get().value).toBe('1');
      db.close();

      db = initDb(tmpPath);
      expect(db.prepare("SELECT value FROM prefs WHERE key='listener_count'").get().value).toBe('2');
      db.close();

      db = initDb(tmpPath);
      expect(db.prepare("SELECT value FROM prefs WHERE key='listener_count'").get().value).toBe('3');
      db.close();
    } finally {
      try { fs.unlinkSync(tmpPath); } catch {}
    }
  });
});
