import * as claudeCode from './providers/claude_code.js';
import { deepseek, openai, openaiCompat } from './providers/openai_compat.js';

const PROVIDERS = {
  claude_code: claudeCode,
  deepseek,
  openai,
  openai_compat: openaiCompat,
};

export function getDefaultProviderName(env = process.env) {
  return (env.CLAUDIO_BRAIN_PROVIDER || 'claude_code').trim();
}

export function getProvider(name = getDefaultProviderName()) {
  const p = PROVIDERS[name];
  if (!p) {
    throw new Error(`unknown provider: ${name} (available: ${Object.keys(PROVIDERS).join(', ')})`);
  }
  return p;
}

/**
 * @param {string} prompt
 * @param {{provider?: string, timeoutMs?: number}} [opts]
 */
export function generate(prompt, opts = {}) {
  const p = getProvider(opts.provider);
  return p.generate(prompt, opts);
}
