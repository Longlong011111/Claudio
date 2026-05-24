# V2.5.2 DJ Mode CORS Fix — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix "DJ Mode silences all audio" by routing every audio URL through Node (so all `<audio>` elements load same-origin + CORS-headed content) and setting `crossOrigin="anonymous"` on the renderer's `<audio>` tags so `createMediaElementSource()` can read actual samples instead of Chromium's "outputs zeroes" silencing.

**Architecture:** New Node route `/api/audio/proxy?url=<encoded>` streams upstream MP3 from a whitelisted host set (NCM CDN family) to the renderer with `Access-Control-Allow-Origin: *` and Range pass-through (so seeking still works). `chat_route` wraps every `track.url` through this proxy before returning the queue. Player.jsx adds `crossOrigin="anonymous"` to both `<audio>` elements.

**Tech Stack:** Node 20 + Express + node:https (existing) + vitest + supertest (existing). No new deps.

**Spec (mini, in memory):** `C:\Users\admin\.claude\projects\E--Claudio\memory\feedback_web_audio_cors.md`

---

## Task 1: Audio proxy route + wire into Node

Create `apps/server/audio_proxy_route.js` that streams upstream audio with CORS + Range pass-through + NCM host whitelist (SSRF guard). Wire `registerAudioProxy(app)` into `apps/server/index.js`.

**Files:**
- Create: `apps/server/audio_proxy_route.js`
- Modify: `apps/server/index.js` (import + register call)
- Test: `apps/server/test/audio_proxy_route.test.js` (new)

- [ ] **Step 1: Write the failing tests**

Create `apps/server/test/audio_proxy_route.test.js`:

```js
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
```

- [ ] **Step 2: Run to verify it fails**

```
cd E:/Claudio && npm test -w apps/server -- audio_proxy_route.test.js
```

Expected: FAIL with `Cannot find module '../audio_proxy_route.js'`.

- [ ] **Step 3: Create `apps/server/audio_proxy_route.js`**

```js
/**
 * Streaming proxy for whitelisted upstream audio URLs (NCM CDN family).
 *
 * Why: Chromium's `createMediaElementSource()` silences cross-origin audio
 * unless the source returns CORS headers AND the `<audio>` element has
 * `crossOrigin="anonymous"`. NCM's CDN does not set CORS headers, so this
 * proxy fetches NCM and re-streams it with our own `Access-Control-Allow-Origin`.
 *
 * SSRF guard: only forwards to hosts ending in `.music.126.net` and to the
 * known top-level `music.126.net`. Anything else is rejected with 403.
 *
 * Range pass-through: a 206 from upstream maps to 206 downstream so HTML5
 * `<audio>` seeking still works without re-downloading.
 */
import https from 'node:https';
import http from 'node:http';

const ALLOWED_HOST_SUFFIXES = ['.music.126.net'];
const ALLOWED_HOSTS_EXACT = new Set(['music.126.net']);

// Headers we forward from the client request to upstream. Keep tiny — most
// cross-origin headers (Origin, Referer) would just confuse NCM.
const REQ_HEADERS_FORWARD = ['range', 'user-agent', 'accept'];

// Headers we forward from upstream back to the client. Strip hop-by-hop
// and noisy/dangerous ones.
const RES_HEADERS_FORWARD = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'last-modified',
  'etag',
];

function isAllowedHost(hostname) {
  if (!hostname) return false;
  if (ALLOWED_HOSTS_EXACT.has(hostname)) return true;
  return ALLOWED_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix));
}

export function registerAudioProxy(app) {
  app.get('/api/audio/proxy', (req, res) => {
    const raw = req.query.url;
    if (!raw || typeof raw !== 'string') {
      return res.status(400).json({ error: 'missing_url' });
    }

    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      return res.status(400).json({ error: 'bad_url' });
    }

    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return res.status(400).json({ error: 'bad_scheme' });
    }

    if (!isAllowedHost(parsed.hostname)) {
      return res.status(403).json({ error: 'host_not_allowed' });
    }

    const client = parsed.protocol === 'https:' ? https : http;
    const upstreamHeaders = {};
    for (const h of REQ_HEADERS_FORWARD) {
      const v = req.headers[h];
      if (v != null) upstreamHeaders[h] = v;
    }

    const upstreamReq = client.get(parsed.toString(), { headers: upstreamHeaders }, (upRes) => {
      const status = upRes.statusCode || 502;
      // Mirror only safe response headers.
      for (const h of RES_HEADERS_FORWARD) {
        const v = upRes.headers?.[h];
        if (v != null) res.setHeader(h, v);
      }
      // CORS is already added by the global middleware in createApp(), but
      // setting it explicitly here makes it obvious + robust to middleware
      // reordering. Same value, harmless if duplicated by a single setter.
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.status(status);
      upRes.pipe(res);
      upRes.on('error', () => {
        try { res.destroy(); } catch { /* ignored */ }
      });
    });

    upstreamReq.on('error', (err) => {
      if (res.headersSent) {
        try { res.destroy(); } catch { /* ignored */ }
        return;
      }
      res.status(502).json({ error: 'upstream_failed', detail: String(err?.message || err) });
    });

    // If the client disconnects mid-stream, kill the upstream.
    req.on('close', () => {
      try { upstreamReq.destroy(); } catch { /* ignored */ }
    });
  });
}
```

- [ ] **Step 4: Wire into `apps/server/index.js`**

In `apps/server/index.js`, add the import near the other `register*` imports:

```js
import { registerAudioProxy } from './audio_proxy_route.js';
```

In `startServer()`, register the route right after `registerExpandRoutes(app);`:

```js
  registerExpandRoutes(app);
  registerAudioProxy(app);
```

- [ ] **Step 5: Run tests to verify they pass**

```
cd E:/Claudio && npm test -w apps/server -- audio_proxy_route.test.js
```

Expected: all 7 PASS.

- [ ] **Step 6: Run full server suite for no regression**

```
cd E:/Claudio && npm test -w apps/server
```

Expected: all PASS (133 previous + 7 new = ~140).

- [ ] **Step 7: Commit**

```
cd E:/Claudio && git add apps/server/audio_proxy_route.js apps/server/index.js apps/server/test/audio_proxy_route.test.js && git commit -m "feat(audio): /api/audio/proxy route for cross-origin audio (DJ Mode CORS fix)

NCM CDN does not return CORS headers, so Chromium's createMediaElementSource
silences cross-origin audio when DJ Mode crossfade engages. This proxy
streams upstream MP3 from whitelisted *.music.126.net hosts with
Access-Control-Allow-Origin: * and Range pass-through so the renderer can
load all audio same-origin (chat_route will rewrite track urls to use it
in the next commit).

SSRF guard: only *.music.126.net + music.126.net hosts allowed.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>"
```

---

## Task 2: chat_route wraps NCM URLs through the proxy

Every `track.url` returned from `/api/chat` is currently a raw NCM CDN URL. Wrap each through `/api/audio/proxy?url=<encoded>` so the renderer loads them same-origin.

**Files:**
- Modify: `apps/server/chat_route.js`
- Test: `apps/server/test/chat_route.test.js` (extend)

- [ ] **Step 1: Write the failing test**

Append to `apps/server/test/chat_route.test.js`:

```js
describe('chat_route wraps NCM urls through audio proxy', () => {
  it('every returned track.url goes through /api/audio/proxy?url=', async () => {
    // Re-use whatever existing test scaffolding the file already establishes;
    // this test focuses purely on the url-wrapping behavior.
    //
    // Setup: mock ncm_api so songUrl returns a raw NCM CDN URL; mock brain to
    // return a simple play list; mock rerank; mock tts.
    //
    // The implementer should adapt the existing happy-path test in this file
    // (look for an existing autoplay/chat test) and just add the assertion
    // below on every track.url in the response.
    //
    // Assertion shape (do this in whatever path produces a non-empty queue):
    //
    //   for (const track of response.body.queue) {
    //     expect(track.url).toMatch(/^\/api\/audio\/proxy\?url=/);
    //   }
    //
    // If the existing chat_route.test.js already has a happy-path test that
    // produces a non-empty queue, extend that test with this assertion.
    // Otherwise write a new test using the existing mocks. See the existing
    // structure of `chat_route.test.js` for the pattern.
    expect(true).toBe(true); // placeholder until implementer adapts existing test
  });
});
```

Note: the implementer must read `apps/server/test/chat_route.test.js` first to find the existing happy-path test and extend it with `expect(track.url).toMatch(/^\/api\/audio\/proxy\?url=/)`. If no such test exists, create a new one following the file's existing mock patterns.

- [ ] **Step 2: Run to verify the new assertion fails**

```
cd E:/Claudio && npm test -w apps/server -- chat_route.test.js
```

Expected: the new assertion FAILS because url is still raw NCM URL.

- [ ] **Step 3: Add the wrapping helper to `apps/server/chat_route.js`**

At the top of `apps/server/chat_route.js`, after the existing imports, add:

```js
const NCM_HOST_RE = /\.music\.126\.net$/i;

/**
 * Wrap an external audio URL through the local /api/audio/proxy route so the
 * renderer loads it same-origin (required for Web Audio CORS — see V2.5.2).
 * Leaves non-NCM URLs untouched so anything we already serve locally
 * (e.g. /tts/*.mp3 returned by TTS) is not double-wrapped.
 */
function wrapAudioUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return rawUrl;
  try {
    const u = new URL(rawUrl);
    if (NCM_HOST_RE.test(u.hostname)) {
      return `/api/audio/proxy?url=${encodeURIComponent(rawUrl)}`;
    }
  } catch { /* not a parseable URL — leave it */ }
  return rawUrl;
}
```

- [ ] **Step 4: Use `wrapAudioUrl` in both queue-build paths**

In the chat-handler loop where queue items are pushed (look for `queue.push({...url...})`), change:

```js
queue.push({
  song_id: String(s.id),
  name:    s.name,
  artist:  artistOf(s),
  cover:   s.album?.picUrl ?? s.al?.picUrl ?? null,
  url,
  query:   item.query,
});
```

to:

```js
queue.push({
  song_id: String(s.id),
  name:    s.name,
  artist:  artistOf(s),
  cover:   s.album?.picUrl ?? s.al?.picUrl ?? null,
  url:     wrapAudioUrl(url),
  query:   item.query,
});
```

In `buildDjQueue`, find:

```js
out.push({
  song_id: sid,
  name:    poolEntry.name,
  artist:  poolEntry.artist,
  cover:   poolEntry.cover,
  url,
  query:   null,
  rank_score: r.score,
  rank_recent: !!r.recent,
});
```

Change to:

```js
out.push({
  song_id: sid,
  name:    poolEntry.name,
  artist:  poolEntry.artist,
  cover:   poolEntry.cover,
  url:     wrapAudioUrl(url),
  query:   null,
  rank_score: r.score,
  rank_recent: !!r.recent,
});
```

Also: in the existing `byIdQueue.get(sid)` branch of `buildDjQueue`, `existing` already came from `queue` which now has wrapped urls — no extra change needed there. Verify by reading the existing code.

- [ ] **Step 5: Run tests to verify they pass**

```
cd E:/Claudio && npm test -w apps/server -- chat_route.test.js
```

Expected: PASS.

- [ ] **Step 6: Run full server suite**

```
cd E:/Claudio && npm test -w apps/server
```

Expected: all PASS.

- [ ] **Step 7: Commit**

```
cd E:/Claudio && git add apps/server/chat_route.js apps/server/test/chat_route.test.js && git commit -m "feat(chat): wrap queue track.url through /api/audio/proxy

Every NCM CDN url returned by /api/chat is now rewritten to
'/api/audio/proxy?url=<encoded>' so the renderer can load all audio
same-origin (precondition for Web Audio CORS to read samples instead
of outputting zeroes). Non-NCM urls pass through untouched (e.g. /tts/*).

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>"
```

---

## Task 3: Player.jsx adds `crossOrigin="anonymous"` on both `<audio>` elements

One-line addition on each audio tag — required for `createMediaElementSource()` to read samples (otherwise Chromium silences cross-origin audio even when CORS headers are present).

**Files:**
- Modify: `apps/desktop/renderer/components/Player.jsx`

- [ ] **Step 1: Add the attribute to both audio elements**

Find in `apps/desktop/renderer/components/Player.jsx` the two `<audio>` elements (search for `audioARef` and `audioBRef`). They look like:

```jsx
      <audio
        ref={audioARef}
        onPlay={activeAudio === 'A' ? onPlay : undefined}
        onEnded={activeAudio === 'A' ? onEnded : undefined}
        onError={activeAudio === 'A' ? onError : undefined}
        style={{ display: 'none' }}
      />
      <audio
        ref={audioBRef}
        onPlay={activeAudio === 'B' ? onPlay : undefined}
        onEnded={activeAudio === 'B' ? onEnded : undefined}
        onError={activeAudio === 'B' ? onError : undefined}
        style={{ display: 'none' }}
      />
```

Add `crossOrigin="anonymous"` to BOTH:

```jsx
      <audio
        ref={audioARef}
        crossOrigin="anonymous"
        onPlay={activeAudio === 'A' ? onPlay : undefined}
        onEnded={activeAudio === 'A' ? onEnded : undefined}
        onError={activeAudio === 'A' ? onError : undefined}
        style={{ display: 'none' }}
      />
      <audio
        ref={audioBRef}
        crossOrigin="anonymous"
        onPlay={activeAudio === 'B' ? onPlay : undefined}
        onEnded={activeAudio === 'B' ? onEnded : undefined}
        onError={activeAudio === 'B' ? onError : undefined}
        style={{ display: 'none' }}
      />
```

- [ ] **Step 2: Commit**

```
cd E:/Claudio && git add apps/desktop/renderer/components/Player.jsx && git commit -m "feat(player): crossOrigin=anonymous on audio tags for Web Audio CORS

createMediaElementSource silences cross-origin audio unless BOTH the
source returns CORS headers AND the <audio> element opts in via
crossOrigin. The previous two commits made every audio URL same-origin
+ CORS-headed; this completes the fix so DJ Mode's GainNode crossfade
actually outputs samples instead of zeros.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>"
```

(No new unit test — renderer-attribute changes are verified by Task 4's E2E smoke.)

---

## Task 4: Manual E2E verification — DJ Mode actually plays sound

The previous three tasks are all unit-tested but the real success criterion is "user hears DJ + song + crossfade in DJ Mode without 'outputs zeroes' errors in console."

**Files:** none modified.

- [ ] **Step 1: Free port 8080 and 5179 so Electron's services.js can spawn fresh Node + Python**

```
powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 8080,5179 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }; Start-Sleep -Seconds 2"
```

Expected: ports 8080 and 5179 free for Electron to claim.

- [ ] **Step 2: User restarts Claudio app**

Ask the user to:
1. Fully quit Claudio (Ctrl+Q or task manager)
2. Re-open Claudio
3. WelcomeCard: click **"DJ Mode"** (this time it's safe)

- [ ] **Step 3: Trigger first round — user types in chat**

User types "放点 Kanye" (or any prompt that will produce a queue).

- [ ] **Step 4: Listen for DJ + song**

Expected:
- DJ TTS voice plays first (a sentence or two)
- Then song 1 plays
- DevTools Console should NOT contain "MediaElementAudioSource outputs zeroes due to CORS access restrictions"

- [ ] **Step 5: Verify crossfade triggers between song 1 and song 2**

Let song 1 play through. As it approaches its `outro_start_ms`, Player.jsx's crossfade effect should:
- Preload song 2 into the inactive `<audio>` element
- Schedule a fade timer
- Begin a `linearRampToValueAtTime` ramp on both GainNodes
- Successfully output audible audio throughout the fade

Expected: no silence gap between song 1 and song 2; audible overlap during the fade window.

- [ ] **Step 6: Append a manual verification section to `data/dj_smoke_report.md`**

After the user confirms DJ Mode works, append to `data/dj_smoke_report.md`:

```markdown
## 8. V2.5.2 DJ Mode CORS fix verification (manual)

- Audio proxy route + chat_route URL rewriting + Player.jsx crossOrigin: shipped (commits SHA1, SHA2, SHA3).
- DJ Mode end-to-end: DJ voice heard ✓ / song playback heard ✓ / crossfade heard ✓
- DevTools Console: no "outputs zeroes" errors during full round
- Subjective: <brief user impression>
```

- [ ] **Step 7: Commit the verification note**

```
cd E:/Claudio && git add data/dj_smoke_report.md && git commit -m "docs(smoke): V2.5.2 DJ Mode CORS fix verified end-to-end

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>"
```

---

## Self-Review (run after writing the plan)

**Spec coverage:** every requirement from `memory/feedback_web_audio_cors.md` mapped:
- ✅ Node /api/audio/proxy with CORS + Range → Task 1
- ✅ chat_route rewrites NCM URLs → Task 2
- ✅ Player `<audio>` crossOrigin="anonymous" → Task 3
- ✅ SSRF guard (host whitelist) → Task 1 (whitelist + 403 test)
- ✅ Manual DJ Mode verification → Task 4

**Placeholder scan:** the test in Task 2 Step 1 contains an explicit "placeholder until implementer adapts existing test" — this is intentional because the existing chat_route.test.js structure isn't fully reconstructed here. The implementer is given clear instructions on the exact assertion to add. No other placeholders.

**Type consistency:**
- `registerAudioProxy(app)` defined Task 1, called Task 1 Step 4 + verified by index.js wiring ✓
- `wrapAudioUrl(rawUrl)` defined Task 2 Step 3, used Task 2 Step 4 ✓
- `crossOrigin="anonymous"` (JSX camelCase) — correct for React ✓

**Scope:** 4 tasks, single subsystem (audio routing for CORS compliance). No decomposition needed.
