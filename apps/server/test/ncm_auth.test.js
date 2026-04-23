import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const keyMock = vi.fn();
const createMock = vi.fn();
const checkMock = vi.fn();

vi.mock('NeteaseCloudMusicApi', () => ({
  search: vi.fn(),
  song_url_v1: vi.fn(),
  login_qr_key: (...args) => keyMock(...args),
  login_qr_create: (...args) => createMock(...args),
  login_qr_check: (...args) => checkMock(...args),
}));

// 把 cookie 落盘到 tmp，避免污染仓库
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claudio-auth-'));
process.env.CLAUDIO_DATA_DIR = tmpDir;

const { createLoginQR, pollLoginStatus, saveCookie, loadCookie } = await import('../ncm_auth.js');

beforeEach(() => {
  keyMock.mockReset();
  createMock.mockReset();
  checkMock.mockReset();
});

describe('createLoginQR', () => {
  it('returns { key, qrImg }', async () => {
    keyMock.mockResolvedValueOnce({ body: { data: { unikey: 'K1' } } });
    createMock.mockResolvedValueOnce({ body: { data: { qrimg: 'data:image/png;base64,AAA' } } });
    const out = await createLoginQR();
    expect(out).toEqual({ key: 'K1', qrImg: 'data:image/png;base64,AAA' });
  });
});

describe('pollLoginStatus', () => {
  it('surfaces code / cookie / message from the library', async () => {
    checkMock.mockResolvedValueOnce({ body: { code: 803, cookie: 'C=1', message: 'ok' } });
    const s = await pollLoginStatus('K1');
    expect(s).toEqual({ code: 803, cookie: 'C=1', message: 'ok' });
  });

  it('returns null cookie when still waiting', async () => {
    checkMock.mockResolvedValueOnce({ body: { code: 801, message: 'waiting' } });
    const s = await pollLoginStatus('K1');
    expect(s.code).toBe(801);
    expect(s.cookie).toBeNull();
  });
});

describe('saveCookie / loadCookie round-trip', () => {
  it('persists and reloads', () => {
    saveCookie('HELLO=1; WORLD=2');
    expect(loadCookie()).toBe('HELLO=1; WORLD=2');
  });

  it('loadCookie returns empty string when file absent', () => {
    const file = path.join(tmpDir, 'ncm_cookie.txt');
    if (fs.existsSync(file)) fs.unlinkSync(file);
    expect(loadCookie()).toBe('');
  });
});
