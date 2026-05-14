import Database from 'better-sqlite3';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS conversations (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ts         INTEGER NOT NULL,
  role       TEXT NOT NULL,
  text       TEXT NOT NULL,
  provider   TEXT,
  tokens_in  INTEGER,
  tokens_out INTEGER
);

CREATE TABLE IF NOT EXISTS plays (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  ts                 INTEGER NOT NULL,
  song_id            TEXT NOT NULL,
  action             TEXT NOT NULL,
  duration_played_ms INTEGER,
  duration_total_ms  INTEGER,
  source             TEXT,
  context_json       TEXT
);

CREATE TABLE IF NOT EXISTS kv (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tts_cache (
  hash       TEXT PRIMARY KEY,
  text       TEXT NOT NULL,
  voice_id   TEXT NOT NULL,
  file_path  TEXT NOT NULL,
  bytes      INTEGER,
  created_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_plays_ts   ON plays(ts);
CREATE INDEX IF NOT EXISTS idx_plays_song ON plays(song_id);

CREATE TABLE IF NOT EXISTS prefs (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

/**
 * @param {string} dbPath
 * @returns {import('better-sqlite3').Database}
 */
export function initDb(dbPath) {
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.exec(SCHEMA);
  db.prepare(`INSERT OR IGNORE INTO prefs (key, value) VALUES (?, ?)`).run('mode', 'listen');
  db.prepare(`INSERT OR IGNORE INTO prefs (key, value) VALUES (?, ?)`).run('dj_talk_every', '4');
  // Bump listener_count on every Node boot (= every Electron launch).
  // First-ever run creates the row with value '1'; subsequent runs +1.
  db.prepare(`
    INSERT INTO prefs (key, value) VALUES ('listener_count', '1')
    ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT)
  `).run();
  return db;
}
