import * as ncmNs from 'NeteaseCloudMusicApi';
// CJS interop: when Node loads the CJS module, only the default export is populated.
// Vitest's mock provides named exports directly. Handle both.
const ncm = (typeof ncmNs.search === 'function') ? ncmNs : ncmNs.default;
const _search = ncm.search;
const song_url_v1 = ncm.song_url_v1;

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
