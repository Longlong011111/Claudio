import { login_qr_key, login_qr_create, login_qr_check } from 'NeteaseCloudMusicApi';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DATA_DIR = path.resolve(__dirname, '../../data');

function cookiePath() {
  const dir = process.env.CLAUDIO_DATA_DIR || DEFAULT_DATA_DIR;
  return path.join(dir, 'ncm_cookie.txt');
}

export async function createLoginQR() {
  const keyResp = await login_qr_key({});
  const key = keyResp.body.data.unikey;
  const qrResp = await login_qr_create({ key, qrimg: true });
  return { key, qrImg: qrResp.body.data.qrimg };
}

/**
 * @param {string} key
 * @returns {Promise<{code:number, cookie:string|null, message:string}>}
 */
export async function pollLoginStatus(key) {
  const r = await login_qr_check({ key });
  return {
    code: r.body.code,
    cookie: r.body.cookie ?? null,
    message: r.body.message ?? '',
  };
}

export function saveCookie(cookie) {
  const p = cookiePath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, cookie, 'utf-8');
}

export function loadCookie() {
  const p = cookiePath();
  if (!fs.existsSync(p)) return '';
  return fs.readFileSync(p, 'utf-8');
}
