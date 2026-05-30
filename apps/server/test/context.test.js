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

describe('context.build profile injection', () => {
  it('omits profile section when profileSummary is null', () => {
    const p = build({ userMsg: 'hi', profileSummary: null });
    expect(p).not.toMatch(/Your Listener Profile/);
  });

  it('renders profile sample_count, top tags, and top favorites', () => {
    const summary = {
      sample_count: 187,
      updated_at:   1700000000000,
      tags_top: {
        lang: [{ tag: 'en', weight: 12.4 }, { tag: 'zh', weight: 3.1 }],
        era:  [{ tag: '2020-2022', weight: 8.7 }, { tag: '2010-2014', weight: 6.5 }],
      },
      top_favorites: [
        { song_id: '1', name: 'Bound 2',    artist: 'Kanye West',    cosine: 0.91 },
        { song_id: '2', name: 'SICKO MODE', artist: 'Travis Scott',  cosine: 0.87 },
      ],
    };
    const p = build({ userMsg: 'hi', profileSummary: summary });
    expect(p).toMatch(/# Your Listener Profile/);
    expect(p).toContain('sample_count: 187');
    expect(p).toContain('en');
    expect(p).toContain('2020-2022');
    expect(p).toContain('Bound 2');
    expect(p).toContain('Kanye West');
    expect(p).toContain('0.91');
  });
});

describe('context.build inspiration pool', () => {
  const pool = [
    { song_id: '12345', name: 'Mercy',    artist: 'Kanye West, Big Sean' },
    { song_id: '67890', name: 'Father Stretch My Hands Pt. 1', artist: 'Kanye West' },
  ];

  it('omits inspiration pool on user-chat path', () => {
    const p = build({ userMsg: 'hi', autoplay: false, inspirationPool: pool });
    expect(p).not.toMatch(/# Inspiration Pool/);
  });

  it('renders inspiration pool on autoplay path with pool', () => {
    const p = build({ userMsg: '', autoplay: true, inspirationPool: pool });
    expect(p).toMatch(/# Inspiration Pool/);
    expect(p).toContain('song_id=12345');
    expect(p).toContain('Mercy - Kanye West, Big Sean');
    expect(p).toContain('Father Stretch My Hands Pt. 1');
  });

  it('omits section when autoplay is true but pool is null/empty', () => {
    expect(build({ userMsg: '', autoplay: true, inspirationPool: null }))
      .not.toMatch(/# Inspiration Pool/);
    expect(build({ userMsg: '', autoplay: true, inspirationPool: [] }))
      .not.toMatch(/# Inspiration Pool/);
  });
});

describe('context.build DJ mode directives', () => {
  it('omits directives when mode is listen', () => {
    const p = build({ userMsg: 'hi', mode: 'listen' });
    expect(p).not.toMatch(/# DJ Mode Directives/);
  });

  it('renders directives when mode is dj', () => {
    const p = build({ userMsg: 'hi', mode: 'dj', djTalkEvery: 4 });
    expect(p).toMatch(/# DJ Mode Directives/);
    expect(p).toContain('1 say block per 4 tracks');
    expect(p).toContain('BPM steady');  // jargon hint
  });

  it('respects djTalkEvery in the directive text', () => {
    const p = build({ userMsg: 'hi', mode: 'dj', djTalkEvery: 7 });
    expect(p).toContain('1 say block per 7 tracks');
  });

  it('defaults djTalkEvery to 4 when not provided', () => {
    const p = build({ userMsg: 'hi', mode: 'dj' });
    expect(p).toContain('1 say block per 4 tracks');
  });

  it('handles djTalkEvery=null gracefully (listen path with conditional)', () => {
    const p = build({ userMsg: 'hi', mode: 'dj', djTalkEvery: null });
    // null falls back to default 4
    expect(p).toContain('1 say block per 4 tracks');
  });
});

describe('context.build persona by mode', () => {
  it('DJ mode prompt carries the DJ persona', () => {
    const p = build({ userMsg: 'hi', mode: 'dj' });
    expect(p).toMatch(/radio DJ|personal radio/i);
  });

  it('Listen mode prompt carries the assistant persona (Chinese)', () => {
    const p = build({ userMsg: 'hi', mode: 'listen' });
    expect(p).toContain('私人音乐助理');
  });

  it('defaults to the assistant persona when mode is omitted', () => {
    const p = build({ userMsg: 'hi' });
    expect(p).toContain('私人音乐助理');
  });

  it('both personas still ship the JSON output schema', () => {
    const dj = build({ userMsg: 'hi', mode: 'dj' });
    const listen = build({ userMsg: 'hi', mode: 'listen' });
    for (const p of [dj, listen]) {
      expect(p).toMatch(/"say"/);
      expect(p).toMatch(/"play"/);
    }
  });
});
