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
}));
vi.mock('../tts.js', () => ({
  synth: vi.fn(async () => ({ path: '/tmp/fake.mp3', hash: 'deadbeef', cached: true })),
  DEFAULT_VOICE: 'test-voice',
}));

const { createApp } = await import('../index.js');
const { registerChat } = await import('../chat_route.js');
const brain = await import('../brain_adapter.js');
const ncm = await import('../ncm_api.js');
const tts = await import('../tts.js');

function buildApp() {
  const db = new Database(':memory:');
  initDbOnHandle(db);
  const app = createApp();
  registerChat(app, db);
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
      .mockResolvedValueOnce('https://m7/a.mp3')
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
      url: 'https://m7/a.mp3',
    });
    expect(r.body.reason).toBe('vibes');
    expect(r.body.segue).toBe('next');
    expect(r.body.dj_audio_url).toBe('/tts/deadbeef.mp3');
    expect(tts.synth).toHaveBeenCalledWith('Here we go');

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
});
