const ALLOWED_ACTIONS = new Set(['start', 'finish', 'skip', 'heart', 'unheart', 'replay']);

/**
 * @param {import('express').Express} app
 * @param {import('better-sqlite3').Database} db
 */
export function registerPlayEvent(app, db) {
  const insert = db.prepare(`
    INSERT INTO plays (ts, song_id, action, duration_played_ms, duration_total_ms, source, context_json)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  app.post('/api/play_event', (req, res) => {
    const { song_id, action, duration_played_ms, duration_total_ms, source, context } = req.body ?? {};
    if (song_id == null || !action) {
      return res.status(400).json({ error: 'missing_fields' });
    }
    if (!ALLOWED_ACTIONS.has(action)) {
      return res.status(400).json({ error: 'bad_action' });
    }
    insert.run(
      Date.now(),
      String(song_id),
      action,
      duration_played_ms ?? null,
      duration_total_ms ?? null,
      source ?? null,
      context ? JSON.stringify(context) : null,
    );
    res.json({ ok: true });
  });
}
