import { describe, it, expect } from 'vitest';
import { build } from '../context.js';

describe('context.build', () => {
  it('includes user message verbatim', () => {
    const p = build({ userMsg: '给我来点提神的' });
    expect(p).toContain('给我来点提神的');
  });

  it('includes persona, environment, and output schema sections', () => {
    const p = build({ userMsg: 'hi' });
    expect(p).toMatch(/Persona/i);
    expect(p).toMatch(/Environment/i);
    expect(p).toMatch(/Output Format/i);
    expect(p).toMatch(/"say"/);
    expect(p).toMatch(/"play"/);
  });

  it('renders recent conversation history in order', () => {
    const history = [
      { role: 'user', text: 'first' },
      { role: 'assistant', text: 'reply' },
    ];
    const p = build({ userMsg: 'now', history });
    expect(p.indexOf('first')).toBeLessThan(p.indexOf('reply'));
    expect(p.indexOf('reply')).toBeLessThan(p.indexOf('now'));
  });

  it('caps history at last 10 and plays at last 20', () => {
    const history = Array.from({ length: 25 }, (_, i) => ({ role: 'user', text: `h${i}` }));
    const plays = Array.from({ length: 40 }, (_, i) => ({ action: 'finish', song_id: `s${i}` }));
    const p = build({ userMsg: 'x', history, plays });
    expect(p).not.toContain('h0');
    expect(p).toContain('h24');
    expect(p).not.toContain('s0');
    expect(p).toContain('s39');
  });

  it('handles empty history and plays without crashing', () => {
    const p = build({ userMsg: 'hi' });
    expect(p).toContain('(none)');
  });
});
