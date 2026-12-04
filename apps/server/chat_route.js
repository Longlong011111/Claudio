import { build as buildPrompt } from './context.js';
import { generate as brainGenerate } from './brain_adapter.js';
import { search, songUrl } from './ncm_api.js';
import { synth as synthTts } from './tts.js';
import { rerank, applyRank } from './taste_rank.js';
import { loadProfileSummary } from './profile_summary.js';
import { pickSeeds, recallSimilar } from './recall.js';
import { loadMode, loadDjTalkEvery } from './transition_score.js';
import { decorateWithAudioMeta } from './audio_meta.js';

const NCM_HOST_RE = /\.music\.126\.net$/i;

/**
 * Wrap an external audio URL through the local /api/audio/proxy route so the
 * renderer loads it same-origin (required for Web Audio CORS — see V2.5.2).
 * Leaves non-NCM URLs untouched so anything we already serve locally
 * (e.g. /tts/*.mp3 returned by TTS) is not double-wrapped.
 */
function wrapAudioUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return rawUrl;
  try {
    const u = new URL(rawUrl);
    if (NCM_HOST_RE.test(u.hostname)) {
      return `/api/audio/proxy?url=${encodeURIComponent(rawUrl)}`;
    }
  } catch { /* not a parseable URL — leave it */ }
  return rawUrl;
}

/**
 * Normalize NCM album cover URLs to a compact 200x200 HTTPS thumbnail and route
 * through our local proxy so Electron loads covers directly via Node (avoiding
 * broken images caused by 1.5MB HTTP covers failing through system proxy).
 */
function wrapCoverUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return rawUrl;
  try {
    const u = new URL(rawUrl);
    if (NCM_HOST_RE.test(u.hostname)) {
      u.protocol = 'https:';
      if (!u.searchParams.has('param')) u.searchParams.set('param', '200y200');
      return `/api/audio/proxy?url=${encodeURIComponent(u.toString())}`;
    }
  } catch { /* leave non-URLs (e.g. test fixtures) untouched */ }
  return rawUrl;
}

function artistOf(song) {
  const list = song.ar ?? song.artists ?? [];
  return list.map(a => a.name).filter(Boolean).join(', ');
}

/**
 * Build a final DJ-mode queue from rerank's top-K result. For each picked
 * song_id, try queue first (URL already resolved), then inspirationPool (need
 * to resolve URL via songUrl). Returns up to `wantN` items.
 */
async function buildDjQueue(ranked, queue, inspirationPool, wantN) {
  const byIdQueue = new Map(queue.map((q) => [String(q.song_id), q]));
  const byIdPool = new Map(
    (inspirationPool || []).map((p) => [String(p.song_id), p])
  );
  const out = [];
  for (const r of ranked) {
    if (out.length >= wantN) break;
    const sid = String(r.song_id);
    const existing = byIdQueue.get(sid);
    if (existing) {
      out.push({ ...existing, rank_score: r.score, rank_recent: !!r.recent });
      continue;
    }
    const poolEntry = byIdPool.get(sid);
    if (!poolEntry) continue;
    const url = await songUrl(sid).catch(() => null);
    if (!url) continue;
    out.push({
      song_id: sid,
      name:    poolEntry.name,
      artist:  poolEntry.artist,
      cover:   wrapCoverUrl(poolEntry.cover),
      url:     wrapAudioUrl(url),
      query:   null,
      rank_score: r.score,
      rank_recent: !!r.recent,
    });
  }
  return out;
}

/**
 * @param {import('express').Express} app
 * @param {import('better-sqlite3').Database} db          state.db handle
 * @param {{tasteDb?: import('better-sqlite3').Database}} [opts]  taste.db handle for profile reads
 */
export function registerChat(app, db, opts = {}) {
  const tasteDb = opts.tasteDb || null;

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

    // ───── timing 埋点：每个阶段记 ms，最后输出一行 JSON ─────
    const timing = { autoplay };
    const t0 = Date.now();
    const mark = (key, since) => { timing[key] = Date.now() - since; };

    // Don't stamp the conversation log for autoplay — it's a system trigger,
    // not the user talking; logging it would pollute the LLM's history.
    if (!autoplay) insertConv.run(Date.now(), 'user', text, null);

    const tSql = Date.now();
    const history = loadHistory.all().reverse();
    const plays   = loadPlays.all().reverse();

    const mode = loadMode(db);
    const djTalkEvery = mode === 'dj' ? loadDjTalkEvery(db) : null;

    const prevSongId = mode === 'dj'
      ? plays.slice().reverse().find((p) => p.action === 'finish' || p.action === 'start')?.song_id
      : null;

    // Profile summary: both paths.
    let profileSummary = null;
    if (tasteDb) {
      try { profileSummary = loadProfileSummary(tasteDb); }
      catch (err) { console.warn('[chat] profile_summary failed:', err?.message); }
    }
    mark('sql_profile_ms', tSql);

    // Recall pool: autoplay only.
    let inspirationPool = null;
    if (autoplay) {
      const tRecall = Date.now();
      const seeds = pickSeeds(db);
      if (seeds.length) {
        // Stricter than the queue dedupe below: a skip is excluded from the
        // *inspiration* pool too (we don't want to nudge the LLM toward
        // a song the user just skipped), even though re-search is still allowed.
        const recentExcludeSet = new Set(plays.map((p) => String(p.song_id)));
        try {
          const pool = await recallSimilar(seeds, { recentExcludeSet, poolLimit: 20 });
          if (pool && pool.length >= 2) inspirationPool = pool;
        } catch (err) {
          console.warn('[chat] recall failed:', err?.message);
        }
      }
      mark('recall_ms', tRecall);
    }

    const prompt = buildPrompt({
      userMsg: text || '',
      history, plays, autoplay,
      profileSummary,
      inspirationPool,
      mode,
      djTalkEvery,
    });
    timing.prompt_chars = prompt.length;

    let brainOut;
    const tBrain = Date.now();
    try {
      brainOut = await brainGenerate(prompt, { timeoutMs: 120000 });
    } catch (err) {
      console.error('[chat] brain_failed:', err?.stack || err);
      return res.status(500).json({ error: 'brain_failed', detail: String(err) });
    }
    mark('brain_ms', tBrain);

    const activeProvider = process.env.CLAUDIO_BRAIN_PROVIDER || 'claude_code';
    insertConv.run(Date.now(), 'assistant', brainOut.say ?? '', activeProvider);

    // Hard-dedupe queue against last 20 plays for autoplay (existing safety net).
    const recentSongIds = autoplay
      ? new Set(plays
          .filter((p) => p.action === 'finish' || p.action === 'start')
          .map((p) => String(p.song_id)))
      : null;

    // Start TTS synthesis immediately in parallel with NCM search + rerank.
    const sayText = brainOut.say?.trim();
    const ttsPromise = sayText
      ? (async () => {
          const tTts = Date.now();
          try {
            const res = await synthTts(sayText);
            mark('tts_ms', tTts);
            const file = res?.file || (res?.hash ? `${res.hash}.mp3` : null);
            return file ? `/tts/${file}` : null;
          } catch (err) {
            mark('tts_ms', tTts);
            console.error('[chat] tts_synth_failed:', err?.message || err);
            return null;
          }
        })()
      : Promise.resolve(null);

    const tNcm = Date.now();
    const playItems = (brainOut.play ?? []).filter((item) => item?.query);
    timing.play_picks = playItems.length;
    const resolvedItems = await Promise.all(
      playItems.map(async (item) => {
        const songs = await search(item.query).catch(() => []);
        if (!songs.length) return null;
        let s = null;
        for (const candidate of songs) {
          if (recentSongIds && recentSongIds.has(String(candidate.id))) continue;
          s = candidate;
          break;
        }
        if (!s) return null;
        const url = await songUrl(s.id).catch(() => null);
        if (!url) return null;
        return {
          song_id: String(s.id),
          name:    s.name,
          artist:  artistOf(s),
          cover:   wrapCoverUrl(s.album?.picUrl ?? s.al?.picUrl ?? null),
          url:     wrapAudioUrl(url),
          query:   item.query,
        };
      })
    );
    const queue = resolvedItems.filter(Boolean);
    mark('ncm_ms', tNcm);

    // Build pool_order map from inspirationPool so unknown candidates rank deterministically.
    let poolOrder;
    if (inspirationPool) {
      poolOrder = {};
      for (const p of inspirationPool) poolOrder[p.song_id] = p.pool_idx;
    }

    const rerankOpts = {};
    if (poolOrder) rerankOpts.poolOrder = poolOrder;
    if (mode === 'dj') {
      rerankOpts.mode = 'dj';
      if (prevSongId) rerankOpts.prevSongId = String(prevSongId);
    }

    // DJ mode: expand candidates beyond Claude's 2-3 picks with the
    // inspirationPool ids so the rank server has enough to pass BPM/key gates.
    // Without this, hard gates filter the 2-3-track candidate pool to ~0 and
    // DJ scoring falls back to listen-mode every time.
    const queueIds = queue.map((q) => q.song_id);
    const poolIds = (mode === 'dj' && inspirationPool)
      ? inspirationPool.map((p) => p.song_id).filter((id) => !queueIds.includes(id))
      : [];
    const candidateIds = [...queueIds, ...poolIds];

    const tRank = Date.now();
    const ranked = await rerank(candidateIds, rerankOpts);
    mark('rerank_ms', tRank);

    // If DJ scoring fired (ranked rows have reason='dj transition'), rebuild
    // the queue from the top-K of ranked. Otherwise fall through to applyRank.
    const djFired = mode === 'dj'
      && Array.isArray(ranked)
      && ranked.length > 0
      && ranked[0]?.reason === 'dj transition';

    let orderedQueue;
    if (djFired) {
      orderedQueue = await buildDjQueue(ranked, queue, inspirationPool, 3);
    } else {
      orderedQueue = applyRank(queue, ranked);
    }
    orderedQueue = decorateWithAudioMeta(orderedQueue, tasteDb);

    const dj_audio_url = await ttsPromise;

    timing.total_ms = Date.now() - t0;
    console.error('[chat-timing]', JSON.stringify(timing));

    res.json({
      say:    brainOut.say ?? '',
      queue:  orderedQueue,
      reason: brainOut.reason ?? '',
      segue:  brainOut.segue ?? '',
      dj_audio_url,
    });
  });
}
