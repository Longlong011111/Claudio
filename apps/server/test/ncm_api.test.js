import { describe, it, expect, vi, beforeEach } from 'vitest';

const searchMock = vi.fn();
const legacySearchMock = vi.fn();
const songUrlMock = vi.fn();
const legacySongUrlMock = vi.fn();
const likeMock = vi.fn();
const simiSongMock = vi.fn();
const lyricMock = vi.fn();
const personalFmMock = vi.fn();
const recommendSongsMock = vi.fn();
const simiArtistMock = vi.fn();
const artistTopSongMock = vi.fn();
const artistSongsMock = vi.fn();
const songDetailMock = vi.fn();

vi.mock('NeteaseCloudMusicApi', () => ({
  cloudsearch: (...args) => searchMock(...args),
  search: (...args) => legacySearchMock(...args),
  song_url_v1: (...args) => songUrlMock(...args),
  song_url: (...args) => legacySongUrlMock(...args),
  like: (...args) => likeMock(...args),
  simi_song: (...args) => simiSongMock(...args),
  lyric: (...args) => lyricMock(...args),
  personal_fm: (...args) => personalFmMock(...args),
  recommend_songs: (...args) => recommendSongsMock(...args),
  simi_artist: (...args) => simiArtistMock(...args),
  artist_top_song: (...args) => artistTopSongMock(...args),
  artist_songs: (...args) => artistSongsMock(...args),
  song_detail: (...args) => songDetailMock(...args),
  login_qr_key: vi.fn(),
  login_qr_create: vi.fn(),
  login_qr_check: vi.fn(),
}));

const {
  search, songUrl, setCookie, like, simiSong,
  personalFm, dailyRecommendSongs, simiArtist,
  artistTopSongs, artistRecentSongs, searchArtist, songDetail,
} = await import('../ncm_api.js');

beforeEach(() => {
  searchMock.mockReset();
  legacySearchMock.mockReset();
  songUrlMock.mockReset();
  legacySongUrlMock.mockReset();
  likeMock.mockReset();
  simiSongMock.mockReset();
  lyricMock.mockReset();
  personalFmMock.mockReset();
  recommendSongsMock.mockReset();
  simiArtistMock.mockReset();
  artistTopSongMock.mockReset();
  artistSongsMock.mockReset();
  songDetailMock.mockReset();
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

  it('falls back to legacy search when cloudsearch fails with -460', async () => {
    searchMock.mockRejectedValueOnce({ status: 400, body: { code: -460 } });
    legacySearchMock.mockResolvedValueOnce({
      body: { code: 200, result: { songs: [{ id: 99, name: 'Runaway' }] } },
    });
    songDetailMock.mockResolvedValueOnce({
      body: { songs: [{ id: 99, al: { picUrl: 'https://p1.music.126.net/cover.jpg' } }] },
    });
    const out = await search('Runaway');
    expect(out).toEqual([{ id: 99, name: 'Runaway', al: { picUrl: 'https://p1.music.126.net/cover.jpg' } }]);
    expect(legacySearchMock).toHaveBeenCalledTimes(1);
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
    legacySongUrlMock.mockResolvedValueOnce({ body: { data: [{ url: null }] } });
    const u = await songUrl(123);
    expect(u).toBeNull();
  });

  it('falls back to legacy song_url when song_url_v1 fails with -460', async () => {
    songUrlMock.mockRejectedValueOnce({ status: 400, body: { code: -460 } });
    legacySongUrlMock.mockResolvedValueOnce({ body: { data: [{ url: 'http://m8.music.126.net/fallback.mp3' }] } });
    const u = await songUrl(18969210);
    expect(u).toBe('http://m8.music.126.net/fallback.mp3');
    expect(legacySongUrlMock).toHaveBeenCalledTimes(1);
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

describe('ncm_api.personalFm', () => {
  it('throws when no cookie set', async () => {
    await expect(personalFm()).rejects.toThrow('not_logged_in');
  });

  it('returns body.data array', async () => {
    setCookie('COOKIE=x');
    personalFmMock.mockResolvedValueOnce({ body: { data: [{ id: 1 }, { id: 2 }] } });
    const out = await personalFm();
    expect(out).toEqual([{ id: 1 }, { id: 2 }]);
    expect(personalFmMock).toHaveBeenCalledWith(expect.objectContaining({ cookie: 'COOKIE=x' }));
  });

  it('returns [] when body has no data', async () => {
    setCookie('COOKIE=x');
    personalFmMock.mockResolvedValueOnce({ body: {} });
    expect(await personalFm()).toEqual([]);
  });
});

describe('ncm_api.dailyRecommendSongs', () => {
  it('throws when no cookie set', async () => {
    await expect(dailyRecommendSongs()).rejects.toThrow('not_logged_in');
  });

  it('returns body.data.dailySongs array', async () => {
    setCookie('COOKIE=x');
    recommendSongsMock.mockResolvedValueOnce({
      body: { data: { dailySongs: [{ id: 11 }, { id: 12 }] } },
    });
    const out = await dailyRecommendSongs();
    expect(out).toEqual([{ id: 11 }, { id: 12 }]);
  });

  it('forwards cookie', async () => {
    setCookie('COOKIE=xyz');
    recommendSongsMock.mockResolvedValueOnce({ body: { data: { dailySongs: [] } } });
    await dailyRecommendSongs();
    expect(recommendSongsMock).toHaveBeenCalledWith(expect.objectContaining({ cookie: 'COOKIE=xyz' }));
  });
});

describe('ncm_api.simiArtist', () => {
  it('returns body.artists capped at limit', async () => {
    simiArtistMock.mockResolvedValueOnce({
      body: { artists: [{ id: 1 }, { id: 2 }, { id: 3 }] },
    });
    const out = await simiArtist(42, 2);
    expect(out).toEqual([{ id: 1 }, { id: 2 }]);
    expect(simiArtistMock).toHaveBeenCalledWith(expect.objectContaining({ id: 42 }));
  });

  it('returns [] when missing', async () => {
    simiArtistMock.mockResolvedValueOnce({ body: {} });
    expect(await simiArtist(42)).toEqual([]);
  });
});

describe('ncm_api.artistTopSongs', () => {
  it('returns body.songs capped at limit', async () => {
    artistTopSongMock.mockResolvedValueOnce({
      body: { songs: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }, { id: 6 }] },
    });
    const out = await artistTopSongs(7, 3);
    expect(out).toHaveLength(3);
    expect(out.map((s) => s.id)).toEqual([1, 2, 3]);
  });
});

describe('ncm_api.artistRecentSongs', () => {
  it('forwards order=time and limit', async () => {
    artistSongsMock.mockResolvedValueOnce({ body: { songs: [{ id: 99 }] } });
    await artistRecentSongs(7, 5);
    expect(artistSongsMock).toHaveBeenCalledWith(expect.objectContaining({
      id: 7, order: 'time', limit: 5,
    }));
  });
});

describe('ncm_api.searchArtist', () => {
  it('calls cloudsearch with type=100 and reads body.result.artists', async () => {
    searchMock.mockResolvedValueOnce({
      body: { result: { artists: [{ id: 1, name: 'Foo' }] } },
    });
    const out = await searchArtist('Foo');
    expect(out).toEqual([{ id: 1, name: 'Foo' }]);
    expect(searchMock).toHaveBeenCalledWith(expect.objectContaining({
      keywords: 'Foo', type: 100,
    }));
  });

  it('returns [] when result missing', async () => {
    searchMock.mockResolvedValueOnce({ body: {} });
    expect(await searchArtist('x')).toEqual([]);
  });
});

describe('ncm_api.songDetail', () => {
  it('forwards ids csv', async () => {
    songDetailMock.mockResolvedValueOnce({ body: { songs: [{ id: 1 }, { id: 2 }] } });
    const out = await songDetail('1,2');
    expect(out).toEqual([{ id: 1 }, { id: 2 }]);
    expect(songDetailMock).toHaveBeenCalledWith(expect.objectContaining({ ids: '1,2' }));
  });
});
