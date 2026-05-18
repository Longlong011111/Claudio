import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

vi.mock('../ncm_api.js', () => ({
  setCookie: vi.fn(),
  getCookie: vi.fn(() => ''),
  lyric: vi.fn(),
}));

import { registerLyric, _resetCache } from '../lyric_route.js';
import * as ncm from '../ncm_api.js';
import express from 'express';

function buildApp() {
  const app = express();
  app.use(express.json());
  registerLyric(app);
  return app;
}

describe('GET /api/lyric/:song_id', () => {
  beforeEach(() => { vi.clearAllMocks(); _resetCache(); });

  it('fetches from NCM and parses LRC on cache miss', async () => {
    ncm.lyric.mockResolvedValueOnce('[00:01.00]hello\n[00:05.00]world\n');
    const app = buildApp();
    const r = await request(app).get('/api/lyric/101');
    expect(r.status).toBe(200);
    expect(r.body.hasLrc).toBe(true);
    expect(r.body.lyrics).toEqual([
      { ts_ms: 1000, text: 'hello' },
      { ts_ms: 5000, text: 'world' },
    ]);
    expect(ncm.lyric).toHaveBeenCalledTimes(1);
  });

  it('serves from LRU cache on second call without hitting NCM', async () => {
    ncm.lyric.mockResolvedValueOnce('[00:01.00]hello\n');
    const app = buildApp();
    await request(app).get('/api/lyric/202');
    await request(app).get('/api/lyric/202');
    expect(ncm.lyric).toHaveBeenCalledTimes(1);
  });

  it('returns hasLrc:false when NCM returns empty lyric', async () => {
    ncm.lyric.mockResolvedValueOnce('');
    const app = buildApp();
    const r = await request(app).get('/api/lyric/303');
    expect(r.status).toBe(200);
    expect(r.body.hasLrc).toBe(false);
    expect(r.body.lyrics).toEqual([]);
  });

  it('caches NCM failure for 30 minutes (no retry)', async () => {
    ncm.lyric.mockRejectedValueOnce(new Error('network'));
    const app = buildApp();
    const r1 = await request(app).get('/api/lyric/404');
    expect(r1.status).toBe(200);
    expect(r1.body.hasLrc).toBe(false);
    const r2 = await request(app).get('/api/lyric/404');
    expect(r2.body.hasLrc).toBe(false);
    expect(ncm.lyric).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid song_id with 400', async () => {
    const app = buildApp();
    const r = await request(app).get('/api/lyric/abc%20xyz');
    expect(r.status).toBe(400);
  });
});
