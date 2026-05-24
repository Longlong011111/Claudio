import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import request from 'supertest';

// Mock node:https before importing the route; the route uses https.get for upstream.
const httpsGetMock = vi.fn();
vi.mock('node:https', () => ({
  default: { get: (...args) => httpsGetMock(...args) },
  get: (...args) => httpsGetMock(...args),
}));
vi.mock('node:http', () => ({
  default: { get: (...args) => httpsGetMock(...args) },
  get: (...args) => httpsGetMock(...args),
}));

const { createApp } = await import('../index.js');
const { registerAudioProxy } = await import('../audio_proxy_route.js');

function buildApp() {
  const app = createApp();
  registerAudioProxy(app);
  return app;
}

function fakeUpstream({ status = 200, headers = {}, body = Buffer.from('mp3-bytes'), onRequest } = {}) {
  // Mimics Node's https.get callback shape: cb(res) where res is a Readable.
  httpsGetMock.mockImplementationOnce((url, opts, cb) => {
    // node:https.get supports both (url, cb) and (url, opts, cb)
    const callback = typeof opts === 'function' ? opts : cb;
    const reqOpts = typeof opts === 'function' ? {} : (opts || {});
    if (onRequest) onRequest(url, reqOpts);
    const res = new PassThrough();
    res.statusCode = status;
    res.headers = headers;
    // Emit callback async so the request returns first
    setImmediate(() => {
      callback(res);
      res.end(body);
    });
    const req = new EventEmitter();
    req.end = () => {};
    req.destroy = () => {};
    return req;
  });
}

beforeEach(() => {
  httpsGetMock.mockReset();
});

describe('GET /api/audio/proxy', () => {
  it('400 when url query missing', async () => {
    const r = await request(buildApp()).get('/api/audio/proxy');
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('missing_url');
  });

  it('400 when url is not a parseable URL', async () => {
    const r = await request(buildApp()).get('/api/audio/proxy?url=not-a-url');
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('bad_url');
  });

  it('400 when url scheme is not http/https', async () => {
    const r = await request(buildApp()).get('/api/audio/proxy?url=' + encodeURIComponent('file:///etc/passwd'));
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('bad_scheme');
  });

  it('403 when host is not in NCM whitelist', async () => {
    const r = await request(buildApp()).get('/api/audio/proxy?url=' + encodeURIComponent('https://example.com/a.mp3'));
    expect(r.status).toBe(403);
    expect(r.body.error).toBe('host_not_allowed');
  });

  it('200 + CORS header + body on successful NCM upstream', async () => {
    fakeUpstream({
      status: 200,
      headers: { 'content-type': 'audio/mpeg', 'content-length': '9' },
      body: Buffer.from('mp3-bytes'),
    });
    const r = await request(buildApp())
      .get('/api/audio/proxy?url=' + encodeURIComponent('https://m7.music.126.net/foo.mp3'));
    expect(r.status).toBe(200);
    expect(r.headers['access-control-allow-origin']).toBe('*');
    expect(r.headers['content-type']).toBe('audio/mpeg');
    expect(r.body.toString()).toBe('mp3-bytes');
  });

  it('forwards Range header to upstream and propagates 206 + Content-Range', async () => {
    let seenRange = null;
    fakeUpstream({
      status: 206,
      headers: {
        'content-type': 'audio/mpeg',
        'content-range': 'bytes 0-499/9999',
        'content-length': '500',
      },
      body: Buffer.alloc(500, 0x41),
      onRequest: (_url, opts) => { seenRange = opts.headers?.range || opts.headers?.Range; },
    });
    const r = await request(buildApp())
      .get('/api/audio/proxy?url=' + encodeURIComponent('https://m7.music.126.net/foo.mp3'))
      .set('Range', 'bytes=0-499');
    expect(seenRange).toBe('bytes=0-499');
    expect(r.status).toBe(206);
    expect(r.headers['content-range']).toBe('bytes 0-499/9999');
    expect(r.body.length).toBe(500);
  });

  it('502 when upstream errors', async () => {
    httpsGetMock.mockImplementationOnce((_url, opts, _cb) => {
      const req = new EventEmitter();
      req.end = () => {};
      req.destroy = () => {};
      setImmediate(() => req.emit('error', new Error('connreset')));
      return req;
    });
    const r = await request(buildApp())
      .get('/api/audio/proxy?url=' + encodeURIComponent('https://m7.music.126.net/foo.mp3'));
    expect(r.status).toBe(502);
    expect(r.body.error).toBe('upstream_failed');
  });

  it('accepts subdomains under *.music.126.net', async () => {
    fakeUpstream({ status: 200, headers: { 'content-type': 'audio/mpeg' }, body: Buffer.from('ok') });
    const r = await request(buildApp())
      .get('/api/audio/proxy?url=' + encodeURIComponent('https://m701.music.126.net/x.mp3'));
    expect(r.status).toBe(200);
  });
});
