const VALID_MODES = new Set(['listen', 'dj']);
const KNOWN_KEYS = new Set(['mode', 'dj_talk_every']);

export function registerPrefs(app, db) {
  app.get('/api/prefs', (_req, res) => {
    const rows = db.prepare('SELECT key, value FROM prefs').all();
    res.json(Object.fromEntries(rows.map((r) => [r.key, r.value])));
  });

  app.post('/api/prefs/:key', (req, res) => {
    const { key } = req.params;
    const { value } = req.body || {};

    if (!KNOWN_KEYS.has(key)) {
      return res.status(400).json({ error: `unknown pref key: ${key}` });
    }
    if (typeof value !== 'string') {
      return res.status(400).json({ error: 'value must be a string' });
    }
    if (key === 'mode' && !VALID_MODES.has(value)) {
      return res.status(400).json({ error: `mode must be one of ${[...VALID_MODES].join(', ')}` });
    }
    if (key === 'dj_talk_every') {
      const n = Number(value);
      if (!Number.isInteger(n) || n < 1 || n > 20) {
        return res.status(400).json({ error: 'dj_talk_every must be an integer in [1, 20]' });
      }
    }
    db.prepare('INSERT OR REPLACE INTO prefs (key, value) VALUES (?, ?)').run(key, value);
    res.json({ ok: true });
  });
}
