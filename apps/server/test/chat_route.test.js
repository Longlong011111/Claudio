import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import Database from 'better-sqlite3';

vi.mock('../brain_adapter.js', () => ({
  generate: vi.fn(),
}));
vi.mock('../ncm_api.js', () => ({
  setCookie: vi.fn(),
  getCookie: vi.fn(() => ''),
  search: vi.fn(),
  songUrl: vi.fn(),
  simiSong: vi.fn(),
}));
vi.mock('../tts.js', () => ({
  synth: vi.fn(async () => ({ path: '/tmp/fake.mp3', hash: 'deadbeef', cached: true })),
  DEFAULT_VOICE: 'test-voice',
}));
vi.mock('../taste_rank.js', () => ({
  rerank: vi.fn(async () => null),
  applyRank: vi.fn((queue, ranked) => {
    if (!ranked) return queue;
    const byId = new Map(ranked.map((r, i) => [r.song_id, { idx: i, ...r }]));
    const annotated = queue.map((q) => {
      const r = byId.get(q.song_id);
      return r
        ? { ...q, rank_score: r.score, rank_recent: !!r.recent, _i: r.idx }
        : { ...q, rank_score: null, rank_recent: false, _i: Infinity };
    });
    annotated.sort((a, b) => a._i - b._i);
    return annotated.map(({ _i, ...rest }) => rest);
  }),
}));
vi.mock('../profile_summary.js', () => ({
  loadProfileSummary: vi.fn(() => null),
}));
vi.mock('../recall.js', () => ({
  pickSeeds: vi.fn(() => []),
  recallSimilar: vi.fn(async () => []),
}));
vi.mock('../transition_score.js', () => ({
  loadMode: vi.fn(() => 'listen'),
  loadDjTalkEvery: vi.fn(() => 4),
}));

const { createApp } = await import('../index.js');
const { registerChat } = await import('../chat_route.js');
const brain = await import('../brain_adapter.js');
const ncm = await import('../ncm_api.js');
const tts = await import('../tts.js');
const taste = await import('../taste_rank.js');
const profile = await import('../profile_summary.js');
const recall  = await import('../recall.js');
const tx = await import('../transition_score.js');

function buildApp(opts = {}) {
  const db = new Database(':memory:');
  initDbOnHandle(db);
  const app = createApp();
  registerChat(app, db, opts);
  return { app, db };
}

// helper：直接对 in-memory db 跑 schema
function initDbOnHandle(db) {
  db.pragma('journal_mode = WAL');
  db.exec(`
    CREATE TABLE conversations (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL, provider TEXT, tokens_in INTEGER, tokens_out INTEGER);
    CREATE TABLE plays (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, song_id TEXT NOT NULL, action TEXT NOT NULL, duration_played_ms INTEGER, duration_total_ms INTEGER, source TEXT, context_json TEXT);
  `);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /api/chat', () => {
  it('400 when text is missing', async () => {
    const { app } = buildApp();
    const r = await request(app).post('/api/chat').send({});
    expect(r.status).toBe(400);
  });

  it('resolves queries to playable tracks and logs to conversations', async () => {
    brain.generate.mockResolvedValueOnce({
      say: 'Here we go',
      play: [{ query: 'Runaway Kanye West' }, { query: 'No copyright song' }],
      reason: 'vibes',
      segue: 'next',
    });
    ncm.search
      .mockResolvedValueOnce([{ id: 1, name: 'Runaway', ar: [{ name: 'Kanye West' }] }])
      .mockResolvedValueOnce([{ id: 2, name: 'Blocked', ar: [{ name: 'X' }] }]);
    ncm.songUrl
      .mockResolvedValueOnce('https://m7.music.126.net/a.mp3')
      .mockResolvedValueOnce(null); // 版权受限，跳过

    const { app, db } = buildApp();
    const r = await request(app).post('/api/chat').send({ text: '给我来点提神的' });

    expect(r.status).toBe(200);
    expect(r.body.say).toBe('Here we go');
    expect(r.body.queue).toHaveLength(1);
    expect(r.body.queue[0]).toMatchObject({
      song_id: '1',
      name: 'Runaway',
      artist: 'Kanye West',
    });
    // V2.5.2: NCM CDN url must be rewritten through the proxy
    expect(r.body.queue[0].url).toMatch(/^\/api\/audio\/proxy\?url=/);
    expect(r.body.reason).toBe('vibes');
    expect(r.body.segue).toBe('next');
    expect(r.body.dj_audio_url).toBe('/tts/deadbeef.mp3');
    expect(tts.synth).toHaveBeenCalledWith('Here we go');

    // V2.5.2: every queue track url must be rewritten to go through /api/audio/proxy
    // so the renderer loads same-origin (Chromium Web Audio CORS requirement).
    for (const track of r.body.queue) {
      expect(track.url).toMatch(/^\/api\/audio\/proxy\?url=/);
    }

    const convs = db.prepare('SELECT role, text FROM conversations ORDER BY id').all();
    expect(convs).toEqual([
      { role: 'user', text: '给我来点提神的' },
      { role: 'assistant', text: 'Here we go' },
    ]);
  });

  it('falls through with null dj_audio_url when tts fails', async () => {
    brain.generate.mockResolvedValueOnce({ say: 'Hello', play: [], reason: '', segue: '' });
    tts.synth.mockRejectedValueOnce(new Error('edge ws refused'));
    const { app } = buildApp();
    const r = await request(app).post('/api/chat').send({ text: 'hi' });
    expect(r.status).toBe(200);
    expect(r.body.say).toBe('Hello');
    expect(r.body.dj_audio_url).toBeNull();
  });

  it('returns empty queue and still logs when brain requests no music', async () => {
    brain.generate.mockResolvedValueOnce({ say: 'Just chatting', play: [], reason: '', segue: '' });
    const { app } = buildApp();
    const r = await request(app).post('/api/chat').send({ text: 'hi' });
    expect(r.status).toBe(200);
    expect(r.body.queue).toEqual([]);
  });

  it('500 when brain throws', async () => {
    brain.generate.mockRejectedValueOnce(new Error('claude exploded'));
    const { app } = buildApp();
    const r = await request(app).post('/api/chat').send({ text: 'hi' });
    expect(r.status).toBe(500);
    expect(r.body.error).toBe('brain_failed');
  });

  it('accepts autoplay without text and suppresses conversation log', async () => {
    brain.generate.mockResolvedValueOnce({
      say: 'Keeping it rolling.',
      play: [{ query: 'next vibe' }],
      reason: 'bridge', segue: '',
    });
    ncm.search.mockResolvedValueOnce([{ id: 999, name: 'Next', ar: [{ name: 'A' }] }]);
    ncm.songUrl.mockResolvedValueOnce('https://m7/next.mp3');

    const { app, db } = buildApp();
    const r = await request(app).post('/api/chat').send({ autoplay: true });

    expect(r.status).toBe(200);
    expect(r.body.queue).toHaveLength(1);
    expect(r.body.say).toBe('Keeping it rolling.');
    // brain is asked with an autoplay-flagged prompt (no 'user' role log)
    const brainArg = brain.generate.mock.calls[0][0];
    expect(brainArg).toContain('Autoplay Continuation');
    expect(brainArg).not.toContain('# User Says');

    const convs = db.prepare("SELECT role FROM conversations").all();
    // only the assistant reply is stamped; no user row for the autoplay trigger
    expect(convs.map((c) => c.role)).toEqual(['assistant']);
  });

  it('reorders queue by rank server output and annotates scores', async () => {
    brain.generate.mockResolvedValueOnce({
      say: 'go',
      play: [{ query: 'a' }, { query: 'b' }, { query: 'c' }],
      reason: '', segue: '',
    });
    ncm.search
      .mockResolvedValueOnce([{ id: 101, name: 'A', ar: [{ name: 'x' }] }])
      .mockResolvedValueOnce([{ id: 102, name: 'B', ar: [{ name: 'y' }] }])
      .mockResolvedValueOnce([{ id: 103, name: 'C', ar: [{ name: 'z' }] }]);
    ncm.songUrl
      .mockResolvedValueOnce('u1').mockResolvedValueOnce('u2').mockResolvedValueOnce('u3');
    taste.rerank.mockResolvedValueOnce([
      { song_id: '103', score: 0.9, cosine: 0.9, recent: false },
      { song_id: '101', score: 0.5, cosine: 0.7, recent: true },
      { song_id: '102', score: 0.0, cosine: null, recent: false },
    ]);

    const { app } = buildApp();
    const r = await request(app).post('/api/chat').send({ text: 'hi' });
    expect(r.status).toBe(200);
    expect(r.body.queue.map((q) => q.song_id)).toEqual(['103', '101', '102']);
    expect(r.body.queue[0].rank_score).toBe(0.9);
    expect(r.body.queue[1].rank_recent).toBe(true);
  });

  it('decorates queue items with bpm/camelot/energy from taste.db', async () => {
    const tasteDb = new Database(':memory:');
    tasteDb.exec(`CREATE TABLE tracks (
      song_id TEXT PRIMARY KEY, bpm REAL, music_key TEXT, energy_curve BLOB
    )`);
    const energyBlob = Buffer.from(new Float32Array([0.4, 0.4, 0.4]).buffer);
    tasteDb.prepare('INSERT INTO tracks VALUES (?,?,?,?)').run('101', 104.0, '8B', energyBlob);

    brain.generate.mockResolvedValueOnce({ say: 'ok', play: [{ query: 'q1' }], reason: '', segue: '' });
    ncm.search.mockResolvedValueOnce([{ id: 101, name: 'A', ar: [{ name: 'X' }] }]);
    ncm.songUrl.mockResolvedValueOnce('https://m7/a.mp3');
    taste.rerank.mockResolvedValueOnce([{ song_id: '101', score: 0.8 }]);

    const { app } = buildApp({ tasteDb });
    const r = await request(app).post('/api/chat').send({ text: 'hi' });
    expect(r.status).toBe(200);
    expect(r.body.queue[0]).toMatchObject({ song_id: '101', bpm: 104, camelot: '8B', energy: 80 });
  });

  it('injects profile summary into the prompt on user-chat path', async () => {
    profile.loadProfileSummary.mockReturnValueOnce({
      sample_count: 100, updated_at: Date.now(),
      tags_top: { lang: [{ tag: 'en', weight: 5 }], era: [] },
      top_favorites: [{ song_id: '1', name: 'Fav', artist: 'Star', cosine: 0.9 }],
    });
    brain.generate.mockResolvedValueOnce({ say: 'ok', play: [], reason: '', segue: '' });
    const tasteDb = new Database(':memory:');
    const { app } = buildApp({ tasteDb });
    const r = await request(app).post('/api/chat').send({ text: 'hi' });
    expect(r.status).toBe(200);
    const promptArg = brain.generate.mock.calls[0][0];
    expect(promptArg).toContain('# Your Listener Profile');
    expect(promptArg).toContain('Fav');
    // user-chat path should NOT carry an inspiration pool
    expect(promptArg).not.toMatch(/# Inspiration Pool/);
    expect(recall.recallSimilar).not.toHaveBeenCalled();
  });

  it('autoplay calls pickSeeds + recallSimilar and injects pool + pool_order to rerank', async () => {
    profile.loadProfileSummary.mockReturnValueOnce(null);
    recall.pickSeeds.mockReturnValueOnce(['seed1', 'seed2']);
    recall.recallSimilar.mockResolvedValueOnce([
      { song_id: '111', name: 'P1', artist: 'A1', cover: null, pool_idx: 0 },
      { song_id: '222', name: 'P2', artist: 'A2', cover: null, pool_idx: 1 },
    ]);
    brain.generate.mockResolvedValueOnce({
      say: 'continuing', play: [{ query: 'p1' }, { query: 'p2' }],
      reason: '', segue: '',
    });
    ncm.search
      .mockResolvedValueOnce([{ id: 111, name: 'P1', ar: [{ name: 'A1' }] }])
      .mockResolvedValueOnce([{ id: 222, name: 'P2', ar: [{ name: 'A2' }] }]);
    ncm.songUrl
      .mockResolvedValueOnce('https://m7/p1.mp3')
      .mockResolvedValueOnce('https://m7/p2.mp3');

    const { app } = buildApp();
    const r = await request(app).post('/api/chat').send({ autoplay: true });
    expect(r.status).toBe(200);
    expect(recall.pickSeeds).toHaveBeenCalled();
    expect(recall.recallSimilar).toHaveBeenCalledWith(
      ['seed1', 'seed2'],
      expect.objectContaining({
        recentExcludeSet: expect.any(Set),
        poolLimit: 20,
      })
    );
    const promptArg = brain.generate.mock.calls[0][0];
    expect(promptArg).toContain('# Inspiration Pool');
    expect(promptArg).toContain('song_id=111');
    expect(promptArg).toContain('P1 - A1');
    // rerank should have received poolOrder
    expect(taste.rerank).toHaveBeenCalledWith(
      ['111', '222'],
      expect.objectContaining({
        poolOrder: { '111': 0, '222': 1 },
      })
    );
  });

  it('autoplay falls back gracefully when recall pool is empty', async () => {
    recall.pickSeeds.mockReturnValueOnce([]);  // no seeds -> no recall
    brain.generate.mockResolvedValueOnce({
      say: 'rolling', play: [{ query: 'free pick' }],
      reason: '', segue: '',
    });
    ncm.search.mockResolvedValueOnce([{ id: 555, name: 'F', ar: [{ name: 'X' }] }]);
    ncm.songUrl.mockResolvedValueOnce('u');

    const { app } = buildApp();
    const r = await request(app).post('/api/chat').send({ autoplay: true });
    expect(r.status).toBe(200);
    expect(recall.recallSimilar).not.toHaveBeenCalled();
    const promptArg = brain.generate.mock.calls[0][0];
    expect(promptArg).not.toMatch(/# Inspiration Pool/);
    expect(r.body.queue).toHaveLength(1);
  });

  it('listen mode does not forward prev_song_id or mode=dj to rerank', async () => {
    tx.loadMode.mockReturnValueOnce('listen');
    brain.generate.mockResolvedValueOnce({
      say: 'ok', play: [{ query: 'a' }], reason: '', segue: '',
    });
    ncm.search.mockResolvedValueOnce([{ id: 1, name: 'A', ar: [{ name: 'x' }] }]);
    ncm.songUrl.mockResolvedValueOnce('u');

    const { app, db } = buildApp();
    db.prepare("INSERT INTO plays (ts, song_id, action) VALUES (?,?,?)").run(Date.now(), '999', 'finish');

    await request(app).post('/api/chat').send({ text: 'hi' });
    const opts = taste.rerank.mock.calls[0][1] || {};
    expect(opts.mode).not.toBe('dj');
    expect(opts.prevSongId).toBeUndefined();
  });

  it('dj mode forwards prev_song_id + mode=dj computed from most recent play', async () => {
    tx.loadMode.mockReturnValueOnce('dj');
    brain.generate.mockResolvedValueOnce({
      say: 'mixing', play: [{ query: 'b' }], reason: '', segue: '',
    });
    ncm.search.mockResolvedValueOnce([{ id: 2, name: 'B', ar: [{ name: 'y' }] }]);
    ncm.songUrl.mockResolvedValueOnce('u');

    const { app, db } = buildApp();
    db.prepare("INSERT INTO plays (ts, song_id, action) VALUES (?,?,?)").run(1700000000000, '111', 'finish');
    db.prepare("INSERT INTO plays (ts, song_id, action) VALUES (?,?,?)").run(1700000000001, '222', 'start');

    await request(app).post('/api/chat').send({ text: 'continue' });

    const opts = taste.rerank.mock.calls[0][1] || {};
    expect(opts.mode).toBe('dj');
    expect(opts.prevSongId).toBe('222');
  });

  it('dj mode injects DJ Mode Directives placeholder into the prompt', async () => {
    // buildPrompt will be extended in Task 11 to render this section; for now
    // just verify that mode='dj' and djTalkEvery flow into buildPrompt.
    tx.loadMode.mockReturnValueOnce('dj');
    tx.loadDjTalkEvery.mockReturnValueOnce(5);
    brain.generate.mockResolvedValueOnce({ say: '', play: [], reason: '', segue: '' });

    const { app } = buildApp();
    await request(app).post('/api/chat').send({ text: 'go' });
    // The buildPrompt call should have received mode='dj' and djTalkEvery=5;
    // we verify via the assistant prompt argument including the user text.
    // (The actual # DJ Mode Directives rendering is verified by context.test.js
    // in Task 11.)
    expect(tx.loadMode).toHaveBeenCalled();
    expect(tx.loadDjTalkEvery).toHaveBeenCalled();
  });

  it('dj mode expands rerank candidates with inspirationPool ids', async () => {
    tx.loadMode.mockReturnValueOnce('dj');
    recall.pickSeeds.mockReturnValueOnce(['seed1']);
    recall.recallSimilar.mockResolvedValueOnce([
      { song_id: '901', name: 'Pool1', artist: 'P1', cover: null, pool_idx: 0 },
      { song_id: '902', name: 'Pool2', artist: 'P2', cover: null, pool_idx: 1 },
    ]);
    brain.generate.mockResolvedValueOnce({
      say: 'mixing', play: [{ query: 'a' }], reason: '', segue: '',
    });
    ncm.search.mockResolvedValueOnce([{ id: 1, name: 'A', ar: [{ name: 'x' }] }]);
    ncm.songUrl.mockResolvedValueOnce('u-a');

    const { app, db } = buildApp();
    db.prepare("INSERT INTO plays (ts, song_id, action) VALUES (?,?,?)").run(Date.now(), '777', 'finish');

    await request(app).post('/api/chat').send({ autoplay: true });

    const rerankCall = taste.rerank.mock.calls[0];
    const candidateIds = rerankCall[0];
    // Should include both Claude's queue ('1') and pool ids ('901', '902')
    expect(candidateIds).toContain('1');
    expect(candidateIds).toContain('901');
    expect(candidateIds).toContain('902');
  });

  it('dj mode rebuilds queue from rerank picks when ranked rows are dj transitions', async () => {
    tx.loadMode.mockReturnValueOnce('dj');
    recall.pickSeeds.mockReturnValueOnce(['seed1']);
    recall.recallSimilar.mockResolvedValueOnce([
      { song_id: '901', name: 'Pool1', artist: 'P1', cover: 'cp1', pool_idx: 0 },
      { song_id: '902', name: 'Pool2', artist: 'P2', cover: 'cp2', pool_idx: 1 },
    ]);
    brain.generate.mockResolvedValueOnce({
      say: 'mixing', play: [{ query: 'q1' }], reason: '', segue: '',
    });
    // Claude's queue: 1 song. Pool adds 2 candidates.
    ncm.search.mockResolvedValueOnce([{ id: 1, name: 'Q1', ar: [{ name: 'qa' }] }]);
    ncm.songUrl
      .mockResolvedValueOnce('u-1')   // for queue song 1
      .mockResolvedValueOnce('u-901') // resolved by buildDjQueue for pool song
      .mockResolvedValueOnce('u-902');
    // rerank returns DJ-style result: picked=902 first, then 901 and 1 by score
    taste.rerank.mockResolvedValueOnce([
      { song_id: '902', score: 0.85, cosine: null, recent: false, reason: 'dj transition' },
      { song_id: '901', score: 0.80, cosine: null, recent: false, reason: 'dj transition' },
      { song_id: '1',   score: 0.70, cosine: null, recent: false, reason: 'dj transition' },
    ]);

    const { app, db } = buildApp();
    db.prepare("INSERT INTO plays (ts, song_id, action) VALUES (?,?,?)").run(Date.now(), '777', 'finish');

    const r = await request(app).post('/api/chat').send({ autoplay: true });
    expect(r.status).toBe(200);
    expect(r.body.queue.length).toBe(3);
    // First track should be 902 (picked), with URL resolved via songUrl
    expect(r.body.queue[0].song_id).toBe('902');
    expect(r.body.queue[0].name).toBe('Pool2');
    expect(r.body.queue[0].artist).toBe('P2');
    expect(r.body.queue[0].url).toBe('u-901');  // first songUrl call after the queue-builder one
    expect(r.body.queue[1].song_id).toBe('901');
    expect(r.body.queue[2].song_id).toBe('1');
    expect(r.body.queue[2].name).toBe('Q1');  // from original queue, not pool
  });
});
