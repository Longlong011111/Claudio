import { search as _search, song_url_v1 } from 'NeteaseCloudMusicApi';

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
