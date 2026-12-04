/**
 * OpenAI-compatible Chat Completions provider (DeepSeek / OpenAI / custom base URL).
 *
 * Uses Node's built-in `fetch` — zero extra runtime dependencies.
 * Reads credentials and endpoint settings from environment variables or opts,
 * never hardcoding secrets in source code.
 */

export const PRESETS = {
  deepseek: {
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    keyEnvs: ['DEEPSEEK_API_KEY', 'CLAUDIO_LLM_API_KEY'],
  },
  openai: {
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    keyEnvs: ['OPENAI_API_KEY', 'CLAUDIO_LLM_API_KEY'],
  },
  openai_compat: {
    baseUrl: '',
    model: '',
    keyEnvs: ['CLAUDIO_LLM_API_KEY', 'OPENAI_API_KEY', 'DEEPSEEK_API_KEY'],
  },
};

/**
 * Extract the first valid JSON object from model output
 * (handles plain JSON, ```json ... ``` fenced blocks, or surrounding prose).
 * @param {string} s
 * @returns {object}
 */
export function extractJson(s) {
  const trimmed = String(s ?? '').trim();
  try { return JSON.parse(trimmed); } catch {}
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) {
    try { return JSON.parse(fenced[1].trim()); } catch {}
  }
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first >= 0 && last > first) {
    try { return JSON.parse(trimmed.slice(first, last + 1)); } catch {}
  }
  throw new Error(`cannot parse JSON from model output: ${trimmed.slice(0, 200)}`);
}

function resolveApiKey(presetName, opts, env) {
  if (opts.apiKey) return opts.apiKey;
  const preset = PRESETS[presetName] || PRESETS.openai_compat;
  for (const envName of preset.keyEnvs) {
    if (env[envName]) return env[envName];
  }
  return '';
}

function resolveConfig(presetName, opts = {}, env = process.env) {
  const preset = PRESETS[presetName] || PRESETS.openai_compat;
  const apiKey = resolveApiKey(presetName, opts, env);
  const baseUrl = (opts.baseUrl || env.CLAUDIO_LLM_BASE_URL || preset.baseUrl || '').replace(/\/+$/, '');
  const model = opts.model || env.CLAUDIO_LLM_MODEL || preset.model || '';
  return { apiKey, baseUrl, model };
}

/**
 * Create a provider object matching brain_adapter's `{ generate(prompt, opts) }` contract.
 * @param {'deepseek' | 'openai' | 'openai_compat'} [presetName]
 */
export function createOpenAiCompatProvider(presetName = 'openai_compat') {
  return {
    /**
     * @param {string} prompt
     * @param {{timeoutMs?: number, apiKey?: string, baseUrl?: string, model?: string, fetch?: typeof globalThis.fetch, env?: NodeJS.ProcessEnv}} [opts]
     * @returns {Promise<{say:string, play:Array<{query:string}>, reason:string, segue:string}>}
     */
    async generate(prompt, opts = {}) {
      const env = opts.env || process.env;
      const { apiKey, baseUrl, model } = resolveConfig(presetName, opts, env);
      if (!apiKey) {
        const expected = (PRESETS[presetName]?.keyEnvs || ['CLAUDIO_LLM_API_KEY']).join(' or ');
        throw new Error(`${presetName} API key not configured (set ${expected} in .env)`);
      }
      if (!baseUrl) {
        throw new Error(`${presetName} base URL not configured (set CLAUDIO_LLM_BASE_URL in .env)`);
      }
      if (!model) {
        throw new Error(`${presetName} model not configured (set CLAUDIO_LLM_MODEL in .env)`);
      }

      const timeoutMs = opts.timeoutMs ?? 60000;
      const fetchFn = opts.fetch || globalThis.fetch;
      const endpoint = `${baseUrl}/chat/completions`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        console.error(`[${presetName}] request: model=${model}  promptLen=${prompt.length}`);
        const res = await fetchFn(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            messages: [{ role: 'user', content: prompt }],
            response_format: { type: 'json_object' },
            temperature: 0.7,
          }),
          signal: controller.signal,
        });

        if (!res.ok) {
          const errBody = await res.text().catch(() => '');
          throw new Error(`${presetName} HTTP ${res.status}: ${errBody.slice(0, 300)}`);
        }

        const data = await res.json();
        const content = data?.choices?.[0]?.message?.content;
        if (typeof content !== 'string' || !content.trim()) {
          throw new Error(`${presetName} returned empty completion`);
        }

        const inner = extractJson(content);
        const rawPlay = Array.isArray(inner.play) ? inner.play : [];
        const play = rawPlay
          .map((item) => (typeof item === 'string' ? { query: item } : item))
          .filter((item) => item && typeof item.query === 'string' && item.query.trim());
        return {
          say:    typeof inner.say === 'string' ? inner.say : '',
          play,
          reason: typeof inner.reason === 'string' ? inner.reason : '',
          segue:  typeof inner.segue === 'string' ? inner.segue : '',
        };
      } catch (err) {
        if (err?.name === 'AbortError') {
          throw new Error(`${presetName} timeout after ${timeoutMs}ms`);
        }
        throw err;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export const deepseek = createOpenAiCompatProvider('deepseek');
export const openai = createOpenAiCompatProvider('openai');
export const openaiCompat = createOpenAiCompatProvider('openai_compat');
