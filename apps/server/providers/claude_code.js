import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';

let cachedBashPath = null;
let cachedProxy;  // undefined = 未探测；null = 无；string = 已命中

/**
 * 探测本机常见 HTTP 代理监听端口（Clash/V2Ray 等）。
 * 用于 Windows 上 Explorer 双击启动时，env 里没有 HTTPS_PROXY 但 Clash 在跑的场景。
 * @returns {string|null}
 */
function detectLocalProxy() {
  if (cachedProxy !== undefined) return cachedProxy;
  if (process.platform !== 'win32') return (cachedProxy = null);
  try {
    const out = execFileSync('netstat.exe', ['-an'], { encoding: 'utf-8', timeout: 3000 });
    for (const port of [7897, 7890, 10809, 1080, 8080]) {
      const re = new RegExp(`\\s127\\.0\\.0\\.1:${port}\\s+[^\\n]*LISTENING`, 'i');
      if (re.test(out)) return (cachedProxy = `http://127.0.0.1:${port}`);
    }
  } catch { /* netstat missing or slow */ }
  return (cachedProxy = null);
}

/**
 * 在 Windows 上，claude CLI 需要 git-bash。探测 bash.exe 位置，供 CLAUDE_CODE_GIT_BASH_PATH 使用。
 * 搜索顺序：已有 env → 常见安装路径 → `where bash` 过滤 System32/WindowsApps。
 * @returns {string|null}
 */
function findGitBash() {
  if (cachedBashPath !== null) return cachedBashPath;
  if (process.platform !== 'win32') return (cachedBashPath = '');

  // 1. 已设好的 env
  const existing = process.env.CLAUDE_CODE_GIT_BASH_PATH;
  if (existing && fs.existsSync(existing)) return (cachedBashPath = existing);

  // 2. 常见绝对路径
  const fixed = [
    'C:\\Program Files\\Git\\bin\\bash.exe',
    'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
    process.env.LOCALAPPDATA && `${process.env.LOCALAPPDATA}\\Programs\\Git\\bin\\bash.exe`,
  ].filter(Boolean);
  for (const p of fixed) if (fs.existsSync(p)) return (cachedBashPath = p);

  // 3. 扫 PATH：找直接包含 bash.exe 的目录（排除 WSL/Store stub），或位于 ...\Git\cmd|bin 的 Git 安装
  const pathDirs = (process.env.PATH || '').split(';').filter(Boolean);
  for (const dir of pathDirs) {
    const direct = `${dir}\\bash.exe`;
    if (fs.existsSync(direct) && !/\\System32\\|\\WindowsApps\\/i.test(direct)) {
      return (cachedBashPath = direct);
    }
    const gitRoot = dir.match(/^(.*\\Git)(?:\\[^\\]+)?\\?$/i);
    if (gitRoot) {
      const guess = `${gitRoot[1]}\\bin\\bash.exe`;
      if (fs.existsSync(guess)) return (cachedBashPath = guess);
    }
  }

  // 4. where.exe 兜底
  try {
    const out = execFileSync('where.exe', ['bash'], { encoding: 'utf-8' });
    for (const line of out.split(/\r?\n/).map(s => s.trim()).filter(Boolean)) {
      if (/\\System32\\/i.test(line)) continue;
      if (/\\WindowsApps\\/i.test(line)) continue;
      if (fs.existsSync(line)) return (cachedBashPath = line);
    }
  } catch { /* ignored */ }

  // 5. 暴力扫常见安装前缀（含非标位置如 E:\via\Git）
  const drives = ['C:', 'D:', 'E:', 'F:', 'G:'];
  const rels = [
    '\\Git\\bin\\bash.exe',
    '\\via\\Git\\bin\\bash.exe',
    '\\Program Files\\Git\\bin\\bash.exe',
    '\\Tools\\Git\\bin\\bash.exe',
  ];
  for (const d of drives) for (const r of rels) {
    const p = d + r;
    if (fs.existsSync(p)) return (cachedBashPath = p);
  }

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
  const timeoutMs = opts.timeoutMs ?? 120000;
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    if (!env.HTTPS_PROXY && !env.https_proxy) {
      const proxy = detectLocalProxy();
      if (proxy) { env.HTTPS_PROXY = proxy; env.HTTP_PROXY = proxy; }
    }
    const bash = findGitBash();
    if (bash) env.CLAUDE_CODE_GIT_BASH_PATH = bash;
    console.error(`[claude_code] spawn: bash=${bash || '(none)'}  proxy=${env.HTTPS_PROXY || '(none)'}  promptLen=${prompt.length}`);
    // Windows 下 spawn 不走 PATHEXT，直接 spawn('claude') 会 ENOENT 找不到 claude.cmd。
    // 用 shell:true 交给 cmd.exe 解析，prompt 仅经 stdin 注入，不入 argv，无注入风险。
    const proc = spawn('claude', ['-p', '--output-format', 'json'], { env, shell: true });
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
        return reject(new Error(
          `claude exited ${code}\n  stderr: ${stderr.slice(0, 500) || '(empty)'}\n  stdout: ${stdout.slice(0, 500) || '(empty)'}`
        ));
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
