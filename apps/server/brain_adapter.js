import * as claudeCode from './providers/claude_code.js';

const PROVIDERS = {
  claude_code: claudeCode,
};

export function getProvider(name = 'claude_code') {
  const p = PROVIDERS[name];
  if (!p) throw new Error(`unknown provider: ${name}`);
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
