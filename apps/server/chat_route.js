import { build as buildPrompt } from './context.js';
import { generate as brainGenerate } from './brain_adapter.js';
import { search, songUrl } from './ncm_api.js';
import { synth as synthTts } from './tts.js';
import { rerank, applyRank } from './taste_rank.js';

function artistOf(song) {
  const list = song.ar ?? song.artists ?? [];
  return list.map(a => a.name).filter(Boolean).join(', ');
}

/**
 * @param {import('express').Express} app
 * @param {import('better-sqlite3').Database} db
 */
export function registerChat(app, db) {
  const insertConv = db.prepare(
    'INSERT INTO conversations (ts, role, text, provider) VALUES (?, ?, ?, ?)'
  );
  const loadHistory = db.prepare(
    'SELECT role, text FROM conversations ORDER BY id DESC LIMIT 10'
  );
  const loadPlays = db.prepare(
    'SELECT action, song_id FROM plays ORDER BY id DESC LIMIT 20'
  );

  app.post('/api/chat', async (req, res) => {
    const text = req.body?.text;
    const autoplay = !!req.body?.autoplay;
    if (!autoplay && (!text || typeof text !== 'string')) {
      return res.status(400).json({ error: 'missing_text' });
    }

    // Don't stamp the conversation log for autoplay — it's a system trigger,
    // not the user talking; logging it would pollute the LLM's history.
    if (!autoplay) insertConv.run(Date.now(), 'user', text, null);

    const history = loadHistory.all().reverse();
    const plays = loadPlays.all().reverse();
    const prompt = buildPrompt({ userMsg: text || '', history, plays, autoplay });

    let brainOut;
    try {
      brainOut = await brainGenerate(prompt, { timeoutMs: 60000 });
    } catch (err) {
      console.error('[chat] brain_failed:', err?.stack || err);
      return res.status(500).json({ error: 'brain_failed', detail: String(err) });
    }

    insertConv.run(Date.now(), 'assistant', brainOut.say ?? '', 'claude_code');

    const queue = [];
    for (const item of brainOut.play ?? []) {
      if (!item?.query) continue;
      const songs = await search(item.query).catch(() => []);
      if (!songs.length) continue;
      const s = songs[0];
      const url = await songUrl(s.id).catch(() => null);
      if (!url) continue;
      queue.push({
        song_id: String(s.id),
        name:    s.name,
        artist:  artistOf(s),
        cover:   s.album?.picUrl ?? s.al?.picUrl ?? null,
        url,
        query:   item.query,
      });
    }

    // 按 taste profile 重排（rank 服务挂了就原样返回）
    const ranked = await rerank(queue.map((q) => q.song_id));
    const orderedQueue = applyRank(queue, ranked);

    // 合成 DJ 人声（失败不阻塞链路）
    let dj_audio_url = null;
    const sayText = brainOut.say?.trim();
    if (sayText) {
      try {
        const { hash } = await synthTts(sayText);
        dj_audio_url = `/tts/${hash}.mp3`;
      } catch (err) {
        console.error('[chat] tts_synth_failed:', err?.message || err);
      }
    }

    res.json({
      say:    brainOut.say ?? '',
      queue:  orderedQueue,
      reason: brainOut.reason ?? '',
      segue:  brainOut.segue ?? '',
      dj_audio_url,
    });
  });
}
