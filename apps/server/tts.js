import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { HttpsProxyAgent } from 'https-proxy-agent';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFile, execFileSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CACHE_DIR = path.resolve(__dirname, '../../data/cache/tts');

export const DEFAULT_VOICE = 'en-GB-RyanNeural';
const DEFAULT_FORMAT = OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3;
const EDGE_COOLDOWN_MS = 10 * 60 * 1000;
const EDGE_TIMEOUT_MS = 8000;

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
 * Offline Windows SAPI fallback using System.Speech.Synthesis.
 * Text and output path are passed strictly via environment variables (no shell interpolation).
 */
function synthWindowsSapi(text, filePath) {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') {
      return reject(new Error('windows SAPI fallback only available on win32'));
    }
    const wantsZh = /[\u4e00-\u9fff]/.test(text);
    const culturePrefix = wantsZh ? 'zh' : 'en';
    const psScript = [
      'Add-Type -AssemblyName System.Speech',
      '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
      `$v = $s.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name.ToLower().StartsWith('${culturePrefix}') } | Select-Object -First 1`,
      'if ($v) { $s.SelectVoice($v.VoiceInfo.Name) }',
      '$s.Rate = 1',
      '$s.SetOutputToWaveFile($env:CLAUDIO_TTS_OUT)',
      '$s.Speak($env:CLAUDIO_TTS_TEXT)',
      '$s.Dispose()',
    ].join('; ');

    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      {
        env: { ...process.env, CLAUDIO_TTS_TEXT: text, CLAUDIO_TTS_OUT: filePath },
        timeout: 15000,
        windowsHide: true,
      },
      (err) => {
        if (err) {
          try { fs.unlinkSync(filePath); } catch {}
          return reject(err);
        }
        if (!fs.existsSync(filePath) || fs.statSync(filePath).size === 0) {
          try { fs.unlinkSync(filePath); } catch {}
          return reject(new Error('sapi produced empty wav'));
        }
        resolve();
      }
    );
  });
}

/**
 * 合成 TTS 到缓存文件。优先 Edge TTS（mp3），若服务端 403/不可达则自动降级到 Windows 离线 SAPI（wav），
 * 并在 10 分钟内跳过故障端点以降低延迟。
 * @param {string} text
 * @param {{voice?: string, cacheDir?: string, agent?: any}} [opts]
 * @returns {Promise<{path: string, hash: string, file: string, cached: boolean}>}
 */
export async function synth(text, opts = {}) {
  const voice = opts.voice || DEFAULT_VOICE;
  const cacheDir = opts.cacheDir || DEFAULT_CACHE_DIR;
  const hash = hashKey(text, voice);
  const mp3File = `${hash}.mp3`;
  const mp3Path = path.join(cacheDir, mp3File);
  const wavHash = hashKey(text, `sapi|${voice}`);
  const wavFile = `${wavHash}.wav`;
  const wavPath = path.join(cacheDir, wavFile);

  try {
    if (fs.existsSync(mp3Path) && fs.statSync(mp3Path).size > 0) {
      return { path: mp3Path, hash, file: mp3File, cached: true };
    }
  } catch { /* fall through */ }

  fs.mkdirSync(cacheDir, { recursive: true });

  const skipEdge = Date.now() < edgeUnavailableUntil;
  if (!skipEdge) {
    try {
      const agent = opts.agent !== undefined ? opts.agent : makeAgent();
      await synthEdge(text, voice, mp3Path, agent);
      return { path: mp3Path, hash, file: mp3File, cached: false };
    } catch (edgeErr) {
      edgeUnavailableUntil = Date.now() + EDGE_COOLDOWN_MS;
      console.warn(`[tts] edge failed (${edgeErr?.message || edgeErr}); falling back to offline SAPI for 10min`);
    }
  }

  try {
    if (fs.existsSync(wavPath) && fs.statSync(wavPath).size > 0) {
      return { path: wavPath, hash: wavHash, file: wavFile, cached: true };
    }
  } catch { /* fall through */ }

  await synthWindowsSapi(text, wavPath);
  return { path: wavPath, hash: wavHash, file: wavFile, cached: false };
}
