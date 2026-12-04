import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

/**
 * Parse a simple .env file into key-value pairs.
 * Supports comments (#), blank lines, optional `export ` prefix, and single/double quotes.
 * @param {string} content
 * @returns {Record<string, string>}
 */
export function parseEnv(content) {
  const out = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const stripped = line.startsWith('export ') ? line.slice(7).trim() : line;
    const eq = stripped.indexOf('=');
    if (eq <= 0) continue;
    const key = stripped.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let val = stripped.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

/**
 * Load `.env` and `.env.local` from repo root into `process.env` without
 * overwriting variables already provided by the parent shell.
 * Skipped automatically under Vitest unless `force: true`.
 * @param {{rootDir?: string, force?: boolean}} [opts]
 */
export function loadEnv(opts = {}) {
  if (process.env.VITEST && !opts.force) return;
  const rootDir = opts.rootDir || REPO_ROOT;
  for (const file of ['.env', '.env.local']) {
    const fullPath = path.join(rootDir, file);
    if (!fs.existsSync(fullPath)) continue;
    const parsed = parseEnv(fs.readFileSync(fullPath, 'utf-8'));
    for (const [k, v] of Object.entries(parsed)) {
      if (process.env[k] === undefined || process.env[k] === '') {
        process.env[k] = v;
      }
    }
  }
}
