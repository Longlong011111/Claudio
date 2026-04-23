import { describe, it, expect, vi, beforeEach } from 'vitest';

const searchMock = vi.fn();
const songUrlMock = vi.fn();

vi.mock('NeteaseCloudMusicApi', () => ({
  cloudsearch: (...args) => searchMock(...args),
  search: (...args) => searchMock(...args),
  song_url_v1: (...args) => songUrlMock(...args),
  login_qr_key: vi.fn(),
  login_qr_create: vi.fn(),
  login_qr_check: vi.fn(),
}));

const { search, songUrl, setCookie } = await import('../ncm_api.js');

beforeEach(() => {
  searchMock.mockReset();
  songUrlMock.mockReset();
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
