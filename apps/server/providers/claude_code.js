import { spawn } from 'node:child_process';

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
    const proc = spawn('claude', ['-p', '--output-format', 'json']);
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
