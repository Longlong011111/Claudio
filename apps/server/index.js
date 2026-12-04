import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Database from 'better-sqlite3';
import { initDb } from './state.js';
import { registerChat } from './chat_route.js';
import { registerPlayEvent } from './play_event_route.js';
import { registerNcmRoutes } from './ncm_routes.js';
import { registerPrefs } from './prefs_route.js';
import { registerLyric } from './lyric_route.js';
import { registerExpandRoutes } from './expand_route.js';
import { registerAudioProxy } from './audio_proxy_route.js';
import { attachWs } from './ws_hub.js';
import { setCookie } from './ncm_api.js';
import { loadCookie } from './ncm_auth.js';
import { loadEnv } from './load_env.js';

loadEnv();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DB_PATH = path.resolve(__dirname, '../../data/state.db');
const DEFAULT_TTS_CACHE_DIR = path.resolve(__dirname, '../../data/cache/tts');
const DEFAULT_TASTE_DB_PATH = path.resolve(__dirname, '../../data/taste.db');

export function createApp() {
  const app = express();
  // 允许 Electron renderer（dev: http://localhost:5173, prod: file://）跨域访问
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });
  app.use(express.json({ limit: '1mb' }));
  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  return app;
}

export function startServer({
  port = 8080,
  dbPath = DEFAULT_DB_PATH,
  tasteDbPath = DEFAULT_TASTE_DB_PATH,
} = {}) {
  const db = initDb(dbPath);
  setCookie(loadCookie()); // 上次扫过码的话直接恢复

  // taste.db is opened read-only — the rank/build pipeline owns writes via apps/taste.
  // Failure here just disables profile injection; chat keeps working.
  let tasteDb = null;
  try {
    tasteDb = new Database(tasteDbPath, { readonly: true, fileMustExist: true });
  } catch (err) {
    console.warn(
      `[server] taste.db unavailable (${err.message}); profile injection disabled. ` +
      `To enable: python apps/taste/scripts/build_profile.py --taste-db data/taste.db --state-db data/state.db`
    );
  }

  const app = createApp();
  // 把 TTS 缓存目录作为静态资源暴露；/tts/<hash>.mp3 直接被前端 <audio> 加载
  fs.mkdirSync(DEFAULT_TTS_CACHE_DIR, { recursive: true });
  app.use('/tts', express.static(DEFAULT_TTS_CACHE_DIR, { maxAge: '1d', fallthrough: false }));
  registerChat(app, db, { tasteDb });
  registerPlayEvent(app, db);
  registerNcmRoutes(app);
  registerPrefs(app, db);
  registerLyric(app);
  registerExpandRoutes(app);
  registerAudioProxy(app);

  const server = http.createServer(app);
  const hub = attachWs(server);

  return new Promise((resolve) => {
    server.listen(port, () => {
      const brainProvider = process.env.CLAUDIO_BRAIN_PROVIDER || 'claude_code';
      console.log(`[server] listening on :${port}  db=${dbPath}  brain=${brainProvider}`);
      resolve({ app, server, db, tasteDb, hub });
    });
  });
}

const isDirectRun = !!process.argv[1]
  && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  // Prevent transient third-party network/WebSocket errors (e.g. NCM ECONNRESET,
  // Edge TTS 403) from tearing down the local API server mid-request.
  process.on('unhandledRejection', (reason) => {
    console.error('[server] unhandledRejection:', reason?.stack || reason);
  });
  process.on('uncaughtException', (err) => {
    console.error('[server] uncaughtException:', err?.stack || err);
  });
  const port = Number(process.env.PORT ?? 8080);
  startServer({ port }).catch((err) => {
    console.error('[server] failed to start:', err);
    process.exit(1);
  });
}
