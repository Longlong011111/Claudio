import { describe, it, expect, vi, beforeEach } from 'vitest';

const searchMock = vi.fn();
const songUrlMock = vi.fn();
const likeMock = vi.fn();
const simiSongMock = vi.fn();
const lyricMock = vi.fn();

vi.mock('NeteaseCloudMusicApi', () => ({
  cloudsearch: (...args) => searchMock(...args),
  search: (...args) => searchMock(...args),
  song_url_v1: (...args) => songUrlMock(...args),
  like: (...args) => likeMock(...args),
  simi_song: (...args) => simiSongMock(...args),
  lyric: (...args) => lyricMock(...args),
  login_qr_key: vi.fn(),
  login_qr_create: vi.fn(),
  login_qr_check: vi.fn(),
}));

const { search, songUrl, setCookie, like, simiSong } = await import('../ncm_api.js');

beforeEach(() => {
  searchMock.mockReset();
  songUrlMock.mockReset();
  likeMock.mockReset();
  simiSongMock.mockReset();
  lyricMock.mockReset();
  setCookie('');
});

describe('ncm_api.search', () => {
  it('returns the songs array from body.result.songs', async () => {
    searchMock.mockResolvedValueOnce({ body: { result: { songs: [{ id: 1, name: 'A' }] } } });
    const out = await search('test');
    expect(out).toEqual([{ id: 1, name: 'A' }]);
    expect(searchMock).toHaveBeenCalledWith(expect.objectContaining({ keywords: 'test' }));
  });

  it('returns [] when result is missing', async () => {
    searchMock.mockResolvedValueOnce({ body: {} });
    const out = await search('nothing');
    expect(out).toEqual([]);
  });

  it('forwards current cookie to the library', async () => {
    setCookie('COOKIE=abc');
    searchMock.mockResolvedValueOnce({ body: { result: { songs: [] } } });
    await search('x');
    expect(searchMock).toHaveBeenCalledWith(expect.objectContaining({ cookie: 'COOKIE=abc' }));
  });
});

describe('ncm_api.songUrl', () => {
  it('returns url when present', async () => {
    songUrlMock.mockResolvedValueOnce({ body: { data: [{ url: 'https://x/a.mp3' }] } });
    const u = await songUrl(123);
    expect(u).toBe('https://x/a.mp3');
  });

  it('returns null when no url (copyright block)', async () => {
    songUrlMock.mockResolvedValueOnce({ body: { data: [{ url: null }] } });
    const u = await songUrl(123);
    expect(u).toBeNull();
  });
});

describe('ncm_api.like', () => {
  it('throws when no cookie is set', async () => {
    await expect(like(42, true)).rejects.toThrow('not_logged_in');
    expect(likeMock).not.toHaveBeenCalled();
  });

  it('forwards id, like flag, and cookie; resolves on code 200', async () => {
    setCookie('COOKIE=abc');
    likeMock.mockResolvedValueOnce({ body: { code: 200 } });
    await expect(like(42, true)).resolves.toBe(true);
    expect(likeMock).toHaveBeenCalledWith(expect.objectContaining({
      id: 42, like: true, cookie: 'COOKIE=abc',
    }));
  });

  it('throws when NCM returns a non-200 code', async () => {
    setCookie('COOKIE=abc');
    likeMock.mockResolvedValueOnce({ body: { code: 301 } });
    await expect(like(42, false)).rejects.toThrow('ncm_code_301');
  });
});

describe('ncm_api.simiSong', () => {
  it('returns the songs array from body.songs', async () => {
    simiSongMock.mockResolvedValueOnce({
      body: { songs: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }] },
    });
    const out = await simiSong(123);
    expect(out).toEqual([{ id: 1, name: 'A' }, { id: 2, name: 'B' }]);
    expect(simiSongMock).toHaveBeenCalledWith(expect.objectContaining({ id: 123 }));
  });

  it('truncates to the requested limit', async () => {
    simiSongMock.mockResolvedValueOnce({
      body: { songs: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }] },
    });
    const out = await simiSong(123, 2);
    expect(out).toHaveLength(2);
    expect(out.map((s) => s.id)).toEqual([1, 2]);
    expect(simiSongMock).toHaveBeenCalledWith(expect.objectContaining({ limit: 2 }));
  });

  it('returns [] when body has no songs', async () => {
    simiSongMock.mockResolvedValueOnce({ body: {} });
    const out = await simiSong(123);
    expect(out).toEqual([]);
  });

  it('forwards the current cookie', async () => {
    setCookie('COOKIE=xyz');
    simiSongMock.mockResolvedValueOnce({ body: { songs: [] } });
    await simiSong(7);
    expect(simiSongMock).toHaveBeenCalledWith(expect.objectContaining({ cookie: 'COOKIE=xyz', id: 7, limit: 10 }));
  });
});
