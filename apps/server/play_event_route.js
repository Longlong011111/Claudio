import { rebuild as rebuildProfile } from './taste_rank.js';

const ALLOWED_ACTIONS = new Set(['start', 'finish', 'skip', 'heart', 'unheart', 'replay']);
// Only strong-signal events count toward the rebuild threshold.
const COUNTED_ACTIONS = new Set(['finish', 'heart', 'unheart']);
const REBUILD_EVERY = Number(process.env.CLAUDIO_PROFILE_REBUILD_EVERY ?? 20);

/**
 * @param {import('express').Express} app
 * @param {import('better-sqlite3').Database} db
 */
export function registerPlayEvent(app, db) {
  const insert = db.prepare(`
    INSERT INTO plays (ts, song_id, action, duration_played_ms, duration_total_ms, source, context_json)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  let eventsSinceRebuild = 0;
  let rebuilding = false;

  async function maybeRebuild(action) {
    if (!COUNTED_ACTIONS.has(action)) return;
    eventsSinceRebuild += 1;
    if (eventsSinceRebuild < REBUILD_EVERY) return;
    if (rebuilding) return;                 // one rebuild at a time
    eventsSinceRebuild = 0;
    rebuilding = true;
    try {
      const result = await rebuildProfile();
      if (result?.sample_count != null) {
        console.log(`[play_event] profile rebuilt (samples=${result.sample_count})`);
      }
    } finally {
      rebuilding = false;
    }
  }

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
    // Fire-and-forget — don't block the response on a 2-3s python rebuild.
    maybeRebuild(action);
  });
}
