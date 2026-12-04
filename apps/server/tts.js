import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { HttpsProxyAgent } from 'https-proxy-agent';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CACHE_DIR = path.resolve(__dirname, '../../data/cache/tts');

export const DEFAULT_VOICE = 'en-GB-RyanNeural';
const DEFAULT_FORMAT = OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3;
const RANK_URL = process.env.CLAUDIO_RANK_URL || 'http://127.0.0.1:5179';
const PIPER_TIMEOUT_MS = Number(process.env.CLAUDIO_PIPER_TIMEOUT_MS ?? 10000);
const EDGE_TIMEOUT_MS = 6000;
const COOLDOWN_MS = 10 * 60 * 1000;

let piperUnavailableUntil = 0;
let edgeUnavailableUntil = 0;
let cachedProxy;

function detectLocalProxy() {
  if (cachedProxy !== undefined) return cachedProxy;
  if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) {
    return (cachedProxy = process.env.HTTPS_PROXY || process.env.HTTP_PROXY);
  }
  if (process.platform !== 'win32') return (cachedProxy = null);
  try {
    const out = execFileSync('netstat.exe', ['-an'], { encoding: 'utf-8', timeout: 3000 });
    for (const port of [7897, 7890, 10809, 1080, 8080]) {
      const re = new RegExp(`\\s127\\.0\\.0\\.1:${port}\\s+[^\\n]*LISTENING`, 'i');
      if (re.test(out)) return (cachedProxy = `http://127.0.0.1:${port}`);
    }
  } catch {}
  return (cachedProxy = null);
}

function makeAgent() {
  const url = detectLocalProxy();
  return url ? new HttpsProxyAgent(url) : undefined;
}

function hashKey(text, voice) {
  return crypto.createHash('md5').update(`${voice}|${text}`).digest('hex');
}

async function synthPiper(text, filePath, piperVoice) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PIPER_TIMEOUT_MS);
  try {
    const body = piperVoice ? { text, voice: piperVoice } : { text };
    const res = await fetch(`${RANK_URL}/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      const msg = await res.text().catch(() => '');
      throw new Error(`piper http ${res.status}: ${msg.slice(0, 120)}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0) throw new Error('piper produced empty wav');
    fs.writeFileSync(filePath, buf);
  } finally {
    clearTimeout(timer);
  }
}

async function synthEdge(text, voice, filePath, agent) {
  const tts = new MsEdgeTTS(agent ? { agent } : {});
  await Promise.race([
    (async () => {
      await tts.setMetadata(voice, DEFAULT_FORMAT);
      const { audioStream } = tts.toStream(text);
      await new Promise((resolve, reject) => {
        const file = fs.createWriteStream(filePath);
        let settled = false;
        const finish = (err) => {
          if (settled) return;
          settled = true;
          file.end();
          err ? reject(err) : resolve();
        };
        audioStream.on('data', (b) => file.write(b));
        audioStream.on('close', () => finish());
        audioStream.on('end', () => finish());
        audioStream.on('error', finish);
        file.on('error', finish);
      });
    })(),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`edge tts timeout after ${EDGE_TIMEOUT_MS}ms`)), EDGE_TIMEOUT_MS)
    ),
  ]).finally(() => {
    try { tts.close?.(); } catch {}
  });

  if (!fs.existsSync(filePath) || fs.statSync(filePath).size === 0) {
    try { fs.unlinkSync(filePath); } catch {}
    throw new Error('tts produced empty file');
  }
}

/**
 * 合成 TTS 到缓存文件。
 * 优先调用本地常驻的 Piper VITS 开源神经网络语音服务（:5179/tts，中/英神经声线，离线无 403）；
 * 若 Piper 不可用则自动回退到 Edge TTS（msedge-tts）。
 * @param {string} text
 * @param {{voice?: string, piperVoice?: string, cacheDir?: string, agent?: any}} [opts]
 * @returns {Promise<{path: string, hash: string, file: string, cached: boolean}>}
 */
export async function synth(text, opts = {}) {
  const voice = opts.voice || DEFAULT_VOICE;
  const piperVoice = opts.piperVoice || process.env.CLAUDIO_PIPER_VOICE || '';
  const cacheDir = opts.cacheDir || DEFAULT_CACHE_DIR;

  const piperHash = hashKey(text, `piper2|${piperVoice || 'auto'}`);
  const wavFile = `${piperHash}.wav`;
  const wavPath = path.join(cacheDir, wavFile);

  const edgeHash = hashKey(text, voice);
  const mp3File = `${edgeHash}.mp3`;
  const mp3Path = path.join(cacheDir, mp3File);

  try {
    if (fs.existsSync(wavPath) && fs.statSync(wavPath).size > 0) {
      return { path: wavPath, hash: piperHash, file: wavFile, cached: true };
    }
    if (fs.existsSync(mp3Path) && fs.statSync(mp3Path).size > 0) {
      return { path: mp3Path, hash: edgeHash, file: mp3File, cached: true };
    }
  } catch { /* fall through */ }

  fs.mkdirSync(cacheDir, { recursive: true });

  // 1. Primary: Local Piper VITS neural TTS (high quality, offline, warm in apps/taste)
  if (Date.now() >= piperUnavailableUntil) {
    try {
      await synthPiper(text, wavPath, piperVoice || undefined);
      return { path: wavPath, hash: piperHash, file: wavFile, cached: false };
    } catch (err) {
      // Short cooldown on transient startup race (15s), longer on explicit 503 (10min)
      const is503 = /http 503/.test(String(err?.message || ''));
      piperUnavailableUntil = Date.now() + (is503 ? COOLDOWN_MS : 15000);
      console.warn(`[tts] piper unavailable (${err?.message || err}); trying Edge TTS fallback`);
    }
  }

  // 2. Fallback: Edge TTS
  if (Date.now() < edgeUnavailableUntil) {
    throw new Error('tts_all_engines_cooling_down');
  }
  try {
    const agent = opts.agent !== undefined ? opts.agent : makeAgent();
    await synthEdge(text, voice, mp3Path, agent);
    return { path: mp3Path, hash: edgeHash, file: mp3File, cached: false };
  } catch (err) {
    edgeUnavailableUntil = Date.now() + COOLDOWN_MS;
    throw err;
  }
}
