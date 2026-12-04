import { describe, it, expect, vi } from 'vitest';

vi.mock('../providers/claude_code.js', () => ({
  generate: vi.fn(async () => ({ say: 'mocked', play: [], reason: '', segue: '' })),
}));

const { generate, getProvider } = await import('../brain_adapter.js');
const claudeCode = await import('../providers/claude_code.js');

describe('brain_adapter', () => {
  it('returns claude_code provider by default', () => {
    const p = getProvider();
    expect(p).toBe(claudeCode);
  });

  it('throws on unknown provider name', () => {
    expect(() => getProvider('bogus')).toThrow(/unknown provider/);
  });

  it('generate() delegates to the selected provider', async () => {
    const out = await generate('hi');
    expect(claudeCode.generate).toHaveBeenCalledWith('hi', expect.any(Object));
    expect(out.say).toBe('mocked');
  });

  it('registers deepseek, openai, and openai_compat providers', () => {
    for (const name of ['deepseek', 'openai', 'openai_compat']) {
      const p = getProvider(name);
      expect(typeof p.generate).toBe('function');
    }
  });
});
