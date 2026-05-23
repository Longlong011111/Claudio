import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const personalFmMock = vi.fn();
const dailyRecommendSongsMock = vi.fn();
const simiArtistMock = vi.fn();
const artistTopSongsMock = vi.fn();
const artistRecentSongsMock = vi.fn();
const searchArtistMock = vi.fn();
const songDetailMock = vi.fn();

vi.mock('../ncm_api.js', () => ({
  personalFm:           (...a) => personalFmMock(...a),
  dailyRecommendSongs:  (...a) => dailyRecommendSongsMock(...a),
  simiArtist:           (...a) => simiArtistMock(...a),
  artistTopSongs:       (...a) => artistTopSongsMock(...a),
  artistRecentSongs:    (...a) => artistRecentSongsMock(...a),
  searchArtist:         (...a) => searchArtistMock(...a),
  songDetail:           (...a) => songDetailMock(...a),
  setCookie: vi.fn(),
  getCookie: vi.fn(() => ''),
}));

const { createApp } = await import('../index.js');
const { registerExpandRoutes } = await import('../expand_route.js');

function buildApp() {
  const app = createApp();
  registerExpandRoutes(app);
  return app;
}

beforeEach(() => {
  personalFmMock.mockReset();
  dailyRecommendSongsMock.mockReset();
  simiArtistMock.mockReset();
  artistTopSongsMock.mockReset();
  artistRecentSongsMock.mockReset();
  searchArtistMock.mockReset();
  songDetailMock.mockReset();
});

describe('GET /api/ncm/personal_fm', () => {
  it('returns {songs} on success', async () => {
    personalFmMock.mockResolvedValueOnce([{ id: 1 }, { id: 2 }]);
    const r = await request(buildApp()).get('/api/ncm/personal_fm');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ songs: [{ id: 1 }, { id: 2 }] });
  });

  it('returns 401 on not_logged_in', async () => {
    personalFmMock.mockRejectedValueOnce(new Error('not_logged_in'));
    const r = await request(buildApp()).get('/api/ncm/personal_fm');
    expect(r.status).toBe(401);
    expect(r.body).toEqual({ error: 'not_logged_in' });
  });

  it('returns 502 on other errors', async () => {
    personalFmMock.mockRejectedValueOnce(new Error('boom'));
    const r = await request(buildApp()).get('/api/ncm/personal_fm');
    expect(r.status).toBe(502);
  });
});

describe('GET /api/ncm/recommend_songs', () => {
  it('returns {songs}', async () => {
    dailyRecommendSongsMock.mockResolvedValueOnce([{ id: 7 }]);
    const r = await request(buildApp()).get('/api/ncm/recommend_songs');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ songs: [{ id: 7 }] });
  });
});

describe('GET /api/ncm/simi_artist', () => {
  it('400 when id missing', async () => {
    const r = await request(buildApp()).get('/api/ncm/simi_artist');
    expect(r.status).toBe(400);
  });

  it('returns {artists}', async () => {
    simiArtistMock.mockResolvedValueOnce([{ id: 2 }]);
    const r = await request(buildApp()).get('/api/ncm/simi_artist?id=42');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ artists: [{ id: 2 }] });
    expect(simiArtistMock).toHaveBeenCalledWith('42', 10);
  });
});

describe('GET /api/ncm/artist_top_song', () => {
  it('400 when id missing', async () => {
    const r = await request(buildApp()).get('/api/ncm/artist_top_song');
    expect(r.status).toBe(400);
  });

  it('returns {songs}', async () => {
    artistTopSongsMock.mockResolvedValueOnce([{ id: 3 }]);
    const r = await request(buildApp()).get('/api/ncm/artist_top_song?id=7&limit=5');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ songs: [{ id: 3 }] });
    expect(artistTopSongsMock).toHaveBeenCalledWith('7', 5);
  });
});

describe('GET /api/ncm/artist_songs', () => {
  it('400 when id missing', async () => {
    const r = await request(buildApp()).get('/api/ncm/artist_songs');
    expect(r.status).toBe(400);
  });

  it('returns {songs}', async () => {
    artistRecentSongsMock.mockResolvedValueOnce([{ id: 4 }]);
    const r = await request(buildApp()).get('/api/ncm/artist_songs?id=7&limit=5');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ songs: [{ id: 4 }] });
  });
});

describe('GET /api/ncm/search_artist', () => {
  it('400 when keywords missing', async () => {
    const r = await request(buildApp()).get('/api/ncm/search_artist');
    expect(r.status).toBe(400);
  });

  it('returns {artists}', async () => {
    searchArtistMock.mockResolvedValueOnce([{ id: 99, name: 'Foo' }]);
    const r = await request(buildApp()).get('/api/ncm/search_artist?keywords=Foo');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ artists: [{ id: 99, name: 'Foo' }] });
  });
});

describe('GET /api/ncm/song_detail', () => {
  it('400 when ids missing', async () => {
    const r = await request(buildApp()).get('/api/ncm/song_detail');
    expect(r.status).toBe(400);
  });

  it('returns {songs}', async () => {
    songDetailMock.mockResolvedValueOnce([{ id: 1, name: 'A' }]);
    const r = await request(buildApp()).get('/api/ncm/song_detail?ids=1,2');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ songs: [{ id: 1, name: 'A' }] });
  });
});
