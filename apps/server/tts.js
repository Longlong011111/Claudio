import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { HttpsProxyAgent } from 'https-proxy-agent';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CACHE_DIR = path.resolve(__dirname, '../../data/cache/tts');

// Davis: 成熟、低沉、略带思考感的男声，DJ 口播适配。
// 其他候选：en-US-BrandonNeural（温暖年轻）、en-GB-RyanNeural（英音温和）、
//          en-US-AvaMultilingualNeural（女声自然温暖）、en-US-EmmaMultilingualNeural（女声略低）。
// 改这里切换音色；文件缓存按 voice 哈希，换音色不会污染旧缓存。
export const DEFAULT_VOICE = 'en-US-DavisNeural';
const DEFAULT_FORMAT = OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3;  // 96kbps：人声清晰度明显改善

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

/**
 * 合成 TTS 到缓存文件，返回文件路径 + 文件名（不含扩展）。命中则直接返回，不重复合成。
 * @param {string} text
 * @param {{voice?: string, cacheDir?: string, agent?: any}} [opts]
 * @returns {Promise<{path: string, hash: string, cached: boolean}>}
 */
export async function synth(text, opts = {}) {
  const voice = opts.voice || DEFAULT_VOICE;
  const cacheDir = opts.cacheDir || DEFAULT_CACHE_DIR;
  const hash = hashKey(text, voice);
  const filePath = path.join(cacheDir, `${hash}.mp3`);

  try {
    if (fs.existsSync(filePath) && fs.statSync(filePath).size > 0) {
      return { path: filePath, hash, cached: true };
    }
  } catch { /* stat may race, fall through to resynth */ }

  fs.mkdirSync(cacheDir, { recursive: true });

  const agent = opts.agent !== undefined ? opts.agent : makeAgent();
  const tts = new MsEdgeTTS(agent ? { agent } : {});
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

  try { tts.close?.(); } catch {}

  // 合成完毕后再次确认文件非空，避免空 mp3 占位
  if (!fs.existsSync(filePath) || fs.statSync(filePath).size === 0) {
    throw new Error('tts produced empty file');
  }
  return { path: filePath, hash, cached: false };
}
