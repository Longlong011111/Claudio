import { describe, it, expect, vi } from 'vitest';
import { createOpenAiCompatProvider, extractJson } from '../providers/openai_compat.js';
import { parseEnv } from '../load_env.js';

describe('openai_compat provider', () => {
  it('calls DeepSeek /v1/chat/completions with json_object and parses reply', async () => {
    const fakeFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            content: JSON.stringify({
              say: '给你找了两首深夜适合听的',
              play: [{ query: 'Nights - Frank Ocean' }],
              reason: 'late night chill',
              segue: 'next up',
            }),
          },
        }],
      }),
    }));

    const provider = createOpenAiCompatProvider('deepseek');
    const out = await provider.generate('来点深夜 chill 的歌', {
      fetch: fakeFetch,
      env: { DEEPSEEK_API_KEY: 'sk-test-123' },
    });

    expect(fakeFetch).toHaveBeenCalledTimes(1);
    const [url, init] = fakeFetch.mock.calls[0];
    expect(url).toBe('https://api.deepseek.com/v1/chat/completions');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer sk-test-123');
    const reqBody = JSON.parse(init.body);
    expect(reqBody.model).toBe('deepseek-chat');
    expect(reqBody.response_format).toEqual({ type: 'json_object' });
    expect(out).toEqual({
      say: '给你找了两首深夜适合听的',
      play: [{ query: 'Nights - Frank Ocean' }],
      reason: 'late night chill',
      segue: 'next up',
    });
  });

  it('tolerates markdown-fenced JSON in completion content', async () => {
    const fakeFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            content: '```json\n{"say":"hi","play":[]}\n```',
          },
        }],
      }),
    }));

    const provider = createOpenAiCompatProvider('deepseek');
    const out = await provider.generate('hello', {
      fetch: fakeFetch,
      env: { DEEPSEEK_API_KEY: 'sk-test' },
    });
    expect(out).toEqual({ say: 'hi', play: [], reason: '', segue: '' });
  });

  it('throws clear error when API key is missing', async () => {
    const provider = createOpenAiCompatProvider('deepseek');
    await expect(provider.generate('hi', { env: {} })).rejects.toThrow(/API key not configured/);
  });

  it('throws on non-2xx HTTP status', async () => {
    const fakeFetch = vi.fn(async () => ({
      ok: false,
      status: 401,
      text: async () => 'invalid api key',
    }));
    const provider = createOpenAiCompatProvider('deepseek');
    await expect(
      provider.generate('hi', { fetch: fakeFetch, env: { DEEPSEEK_API_KEY: 'bad' } })
    ).rejects.toThrow(/deepseek HTTP 401: invalid api key/);
  });

  it('supports custom baseUrl and model via openai_compat preset', async () => {
    const fakeFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: '{"say":"custom ok","play":[]}' } }],
      }),
    }));

    const provider = createOpenAiCompatProvider('openai_compat');
    const out = await provider.generate('ping', {
      fetch: fakeFetch,
      env: {
        CLAUDIO_LLM_API_KEY: 'sk-custom',
        CLAUDIO_LLM_BASE_URL: 'https://llm.example.com/v1/',
        CLAUDIO_LLM_MODEL: 'my-model',
      },
    });
    expect(fakeFetch.mock.calls[0][0]).toBe('https://llm.example.com/v1/chat/completions');
    expect(JSON.parse(fakeFetch.mock.calls[0][1].body).model).toBe('my-model');
    expect(out.say).toBe('custom ok');
  });

  it('extractJson extracts embedded object', () => {
    expect(extractJson('Here is JSON: {"say":"ok","play":[]}!')).toEqual({ say: 'ok', play: [] });
  });

  it('normalizes string items in play array into { query } objects', async () => {
    const fakeFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            content: JSON.stringify({
              say: 'coding vibes',
              play: ['Tycho - Awake', { query: 'Bonobo - Kerala' }, ''],
            }),
          },
        }],
      }),
    }));
    const provider = createOpenAiCompatProvider('deepseek');
    const out = await provider.generate('coding music', {
      fetch: fakeFetch,
      env: { DEEPSEEK_API_KEY: 'sk-test' },
    });
    expect(out.play).toEqual([
      { query: 'Tycho - Awake' },
      { query: 'Bonobo - Kerala' },
    ]);
  });
});

describe('load_env parseEnv', () => {
  it('parses comments, quotes, and export lines', () => {
    const parsed = parseEnv(`
      # comment
      CLAUDIO_BRAIN_PROVIDER=deepseek
      export DEEPSEEK_API_KEY="sk-abc123"
      SINGLE='hello world'
    `);
    expect(parsed).toEqual({
      CLAUDIO_BRAIN_PROVIDER: 'deepseek',
      DEEPSEEK_API_KEY: 'sk-abc123',
      SINGLE: 'hello world',
    });
  });
});
