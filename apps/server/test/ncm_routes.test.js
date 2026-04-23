import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

vi.mock('../ncm_auth.js', () => ({
  createLoginQR: vi.fn(),
  pollLoginStatus: vi.fn(),
  saveCookie: vi.fn(),
  loadCookie: vi.fn(() => ''),
}));
vi.mock('../ncm_api.js', () => ({
  setCookie: vi.fn(),
  getCookie: vi.fn(() => ''),
  search: vi.fn(),
  songUrl: vi.fn(),
}));

const { createApp } = await import('../index.js');
const { registerNcmRoutes } = await import('../ncm_routes.js');
const auth = await import('../ncm_auth.js');
const api = await import('../ncm_api.js');

function buildApp() {
  const app = createApp();
  registerNcmRoutes(app);
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /api/ncm/qr', () => {
  it('returns key and qrImg', async () => {
    auth.createLoginQR.mockResolvedValueOnce({ key: 'K', qrImg: 'data:image/png;base64,X' });
    const r = await request(buildApp()).post('/api/ncm/qr');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ key: 'K', qrImg: 'data:image/png;base64,X' });
  });
});

describe('POST /api/ncm/qr/poll', () => {
  it('passes through status when not yet authorized', async () => {
    auth.pollLoginStatus.mockResolvedValueOnce({ code: 801, cookie: null, message: 'waiting' });
    const r = await request(buildApp()).post('/api/ncm/qr/poll').send({ key: 'K' });
    expect(r.status).toBe(200);
    expect(r.body.code).toBe(801);
    expect(auth.saveCookie).not.toHaveBeenCalled();
    expect(api.setCookie).not.toHaveBeenCalled();
  });

  it('persists cookie and propagates to ncm_api on success (803)', async () => {
    auth.pollLoginStatus.mockResolvedValueOnce({ code: 803, cookie: 'C=1', message: 'ok' });
    const r = await request(buildApp()).post('/api/ncm/qr/poll').send({ key: 'K' });
    expect(r.status).toBe(200);
    expect(auth.saveCookie).toHaveBeenCalledWith('C=1');
    expect(api.setCookie).toHaveBeenCalledWith('C=1');
  });
});
