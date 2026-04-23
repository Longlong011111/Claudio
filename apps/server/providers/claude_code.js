import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';

let cachedBashPath = null;

/**
 * 在 Windows 上，claude CLI 需要 git-bash。探测 bash.exe 位置，供 CLAUDE_CODE_GIT_BASH_PATH 使用。
 * 搜索顺序：已有 env → 常见安装路径 → `where bash` 过滤 System32/WindowsApps。
 * @returns {string|null}
 */
function findGitBash() {
  if (cachedBashPath !== null) return cachedBashPath;
  if (process.platform !== 'win32') return (cachedBashPath = '');

  const existing = process.env.CLAUDE_CODE_GIT_BASH_PATH;
  if (existing && fs.existsSync(existing)) return (cachedBashPath = existing);

  const candidates = [
    'C:\\Program Files\\Git\\bin\\bash.exe',
    'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
    process.env.LOCALAPPDATA && `${process.env.LOCALAPPDATA}\\Programs\\Git\\bin\\bash.exe`,
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return (cachedBashPath = p);
  }

  try {
    const out = execFileSync('where.exe', ['bash'], { encoding: 'utf-8' });
    for (const line of out.split(/\r?\n/).map(s => s.trim()).filter(Boolean)) {
      if (/\\System32\\/i.test(line)) continue;      // WSL
      if (/\\WindowsApps\\/i.test(line)) continue;   // Store stub
      if (fs.existsSync(line)) return (cachedBashPath = line);
    }
  } catch { /* where missing or bash absent */ }

  return (cachedBashPath = '');
}

/**
 * 从字符串中提取第一个合法 JSON 对象（兼容 ```json ... ``` 代码块、前后 whitespace）。
 * @param {string} s
 * @returns {object}
 */
function extractJson(s) {
  const trimmed = s.trim();
  // 直接尝试
  try { return JSON.parse(trimmed); } catch {}
  // 剥代码块围栏
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) {
    try { return JSON.parse(fenced[1].trim()); } catch {}
  }
  // 抓第一个 { ... } 对
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first >= 0 && last > first) {
    try { return JSON.parse(trimmed.slice(first, last + 1)); } catch {}
  }
  throw new Error(`cannot parse JSON from model output: ${trimmed.slice(0, 200)}`);
}

/**
 * @param {string} prompt
 * @param {{timeoutMs?: number}} [opts]
 * @returns {Promise<{say:string, play:Array<{query:string}>, reason:string, segue:string}>}
 */
export function generate(prompt, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 30000;
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    const bash = findGitBash();
    if (bash) env.CLAUDE_CODE_GIT_BASH_PATH = bash;
    console.error(`[claude_code] spawn: bash=${bash || '(none)'}  timeout=${timeoutMs}ms  promptLen=${prompt.length}`);
    const proc = spawn('claude', ['-p', '--output-format', 'json'], { env });
    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { proc.kill('SIGKILL'); } catch {}
      reject(new Error(`claude timeout after ${timeoutMs}ms`));
    }, timeoutMs);

    proc.stdout.on('data', (b) => { stdout += b.toString(); });
    proc.stderr.on('data', (b) => { stderr += b.toString(); });
    proc.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    proc.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0) {
        return reject(new Error(`claude exited ${code}: ${stderr.slice(0, 500)}`));
      }
      try {
        const envelope = JSON.parse(stdout);
        const inner = typeof envelope.result === 'string' ? extractJson(envelope.result) : envelope;
        resolve({
          say:    inner.say    ?? '',
          play:   inner.play   ?? [],
          reason: inner.reason ?? '',
          segue:  inner.segue  ?? '',
        });
      } catch (err) {
        reject(err);
      }
    });

    proc.stdin.write(prompt);
    proc.stdin.end();
  });
}
