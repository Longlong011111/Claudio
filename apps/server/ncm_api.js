import * as ncmNs from 'NeteaseCloudMusicApi';
// CJS interop: when Node loads the CJS module, only the default export is populated.
// Vitest's mock provides named exports directly. Handle both.
const ncm = (typeof ncmNs.cloudsearch === 'function' || typeof ncmNs.search === 'function') ? ncmNs : ncmNs.default;
// 用 cloudsearch 而不是 search —— cloudsearch 响应里直接带 al.picUrl（封面 URL）；老 search 端点没有。
const _search = ncm.cloudsearch || ncm.search;
const song_url_v1 = ncm.song_url_v1;
const _like = ncm.like;
const _simi_song = ncm.simi_song;
const _lyric = ncm.lyric;
const _personal_fm     = ncm.personal_fm;
const _recommend_songs = ncm.recommend_songs;
const _simi_artist     = ncm.simi_artist;
const _artist_top_song = ncm.artist_top_song;
const _artist_songs    = ncm.artist_songs;
const _song_detail     = ncm.song_detail;

let currentCookie = '';

/** @param {string} cookie */
export function setCookie(cookie) {
  currentCookie = cookie || '';
}

export function getCookie() {
  return currentCookie;
}

/**
 * @param {string} keywords
 * @returns {Promise<Array<{id:number, name:string, ar?:Array<{name:string}>, artists?:Array<{name:string}>}>>}
 */
export async function search(keywords) {
  const r = await _search({ keywords, cookie: currentCookie });
  return r?.body?.result?.songs ?? [];
}

/**
 * @param {number|string} id
 * @returns {Promise<string|null>}
 */
export async function songUrl(id) {
  const r = await song_url_v1({ id, level: 'standard', cookie: currentCookie });
  const url = r?.body?.data?.[0]?.url ?? null;
  return url;
}

/**
 * Toggle like status for a song on the user's NCM "我喜欢的音乐" playlist.
 * Throws if no cookie is set or the API returns non-200.
 * @param {number|string} id
 * @param {boolean} isLike
 */
export async function like(id, isLike) {
  if (!currentCookie) throw new Error('not_logged_in');
  if (typeof _like !== 'function') throw new Error('ncm_like_unavailable');
  const r = await _like({ id, like: !!isLike, cookie: currentCookie });
  const code = r?.body?.code;
  if (code !== 200) throw new Error(`ncm_code_${code}`);
  return true;
}

/**
 * Fetch up to `limit` similar songs to the given song id from NCM.
 * @param {number|string} id
 * @param {number} limit  default 10
 * @returns {Promise<Array<{id:number, name:string, ar?:Array<{name:string}>, artists?:Array<{name:string}>, album?:object, al?:object}>>}
 */
export async function simiSong(id, limit = 10) {
  if (typeof _simi_song !== 'function') return [];
  const r = await _simi_song({ id, limit, cookie: currentCookie });
  const songs = r?.body?.songs ?? [];
  return songs.slice(0, limit);  // belt-and-suspenders if server returns more
}

/**
 * Fetch raw LRC lyrics for a NCM song id.
 * @param {number|string} id
 * @returns {Promise<string>} raw LRC text (may be empty for instrumental / unavailable)
 */
export async function lyric(id) {
  if (typeof _lyric !== 'function') return '';
  const r = await _lyric({ id, cookie: currentCookie });
  return r?.body?.lrc?.lyric ?? '';
}

/**
 * Personal FM stream — needs cookie. Returns ~3-5 songs per call; call repeatedly
 * for more (de-dupe by id on the caller side).
 */
export async function personalFm() {
  if (!currentCookie) throw new Error('not_logged_in');
  if (typeof _personal_fm !== 'function') return [];
  const r = await _personal_fm({ cookie: currentCookie });
  return r?.body?.data ?? [];
}

/**
 * NCM "每日歌曲推荐" — ~25 songs per day, refreshed each NCM day.
 */
export async function dailyRecommendSongs() {
  if (!currentCookie) throw new Error('not_logged_in');
  if (typeof _recommend_songs !== 'function') return [];
  const r = await _recommend_songs({ cookie: currentCookie });
  return r?.body?.data?.dailySongs ?? [];
}

/**
 * Similar artists to a given artist id.
 */
export async function simiArtist(artistId, limit = 10) {
  if (typeof _simi_artist !== 'function') return [];
  const r = await _simi_artist({ id: artistId, cookie: currentCookie });
  return (r?.body?.artists ?? []).slice(0, limit);
}

/**
 * Top N tracks of an artist (per NCM's "热门 50 首").
 */
export async function artistTopSongs(artistId, limit = 5) {
  if (typeof _artist_top_song !== 'function') return [];
  const r = await _artist_top_song({ id: artistId, cookie: currentCookie });
  return (r?.body?.songs ?? []).slice(0, limit);
}

/**
 * Artist's full song list, newest first.
 */
export async function artistRecentSongs(artistId, limit = 5) {
  if (typeof _artist_songs !== 'function') return [];
  const r = await _artist_songs({ id: artistId, order: 'time', limit, cookie: currentCookie });
  return (r?.body?.songs ?? []).slice(0, limit);
}

/**
 * Search artists by name (cloudsearch type=100). Used for name→id resolution.
 */
export async function searchArtist(keywords, limit = 3) {
  if (typeof _search !== 'function') return [];
  const r = await _search({ keywords, type: 100, limit, cookie: currentCookie });
  return r?.body?.result?.artists ?? [];
}

/**
 * Hydrate song metadata for a csv of ids (e.g. '123,456').
 */
export async function songDetail(idsCsv) {
  if (typeof _song_detail !== 'function') return [];
  const r = await _song_detail({ ids: idsCsv, cookie: currentCookie });
  return r?.body?.songs ?? [];
}
