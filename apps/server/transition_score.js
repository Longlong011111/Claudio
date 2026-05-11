/**
 * Read helpers for DJ-mode prefs. Stored in the same prefs table as everything
 * else; defaults applied if a row is missing or malformed.
 */

export function loadMode(db) {
  const row = db.prepare("SELECT value FROM prefs WHERE key = 'mode'").get();
  return row?.value === 'dj' ? 'dj' : 'listen';
}

export function loadDjTalkEvery(db) {
  const row = db.prepare("SELECT value FROM prefs WHERE key = 'dj_talk_every'").get();
  const n = Number(row?.value);
  return Number.isInteger(n) && n >= 1 && n <= 20 ? n : 4;
}
