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
