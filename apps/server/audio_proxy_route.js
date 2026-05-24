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
  'cache-control',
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
