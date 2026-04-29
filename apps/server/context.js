import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PERSONA_PATH = path.resolve(__dirname, '../../user/prompts/dj-persona.md');

const FALLBACK_PERSONA = 'You are Claudio, a personal radio DJ. Keep intros short (1-2 sentences). Return strictly a JSON object.';

const OUTPUT_SCHEMA = `Return ONLY a single JSON object (no markdown fencing, no prose) of shape:
{
  "say":    "<DJ intro spoken to the listener, English>",
  "play":   [ { "query": "<song title - artist for NetEase search>" } ],
  "reason": "<one short internal note>",
  "segue":  "<optional short transition line between songs>"
}`;

function loadPersona() {
  try {
    return fs.readFileSync(PERSONA_PATH, 'utf-8').trim();
  } catch {
    return FALLBACK_PERSONA;
  }
}

export function build({
  userMsg,
  history          = [],
  plays            = [],
  now              = new Date(),
  autoplay         = false,
  profileSummary   = null,
  inspirationPool  = null,
}) {
  const persona = loadPersona();
  const env = [
    `Current time: ${now.toISOString()}`,
    `Weekday: ${now.toLocaleDateString('en-US', { weekday: 'long' })}`,
  ].join('\n');

  const histLines = history.slice(-10).map(h => `${h.role}: ${h.text}`);
  const histText = histLines.length ? histLines.join('\n') : '(none)';

  const playLines = plays.slice(-20).map(p => `${p.action}: ${p.song_id}`);
  const playText = playLines.length ? playLines.join('\n') : '(none)';

  const profileBlock = profileSummary ? renderProfile(profileSummary, now) : null;

  const poolBlock = (autoplay && Array.isArray(inspirationPool) && inspirationPool.length)
    ? renderPool(inspirationPool)
    : null;

  const userSection = autoplay
    ? [
        '# Autoplay Continuation',
        'The listener did not speak — the previous queue just finished playing.',
        'Pick the show back up: briefly reference what was just played',
        '(see Recent Plays above) in the `say` field, then queue 2-3 more',
        'tracks that follow the same vibe.',
        '',
        'CRITICAL RULES for the continuation queue:',
        '- Do NOT repeat any song that appears in Recent Plays.',
        '- Prefer tracks by artists not yet heard in this session, or at',
        '  least different songs from artists already seen.',
        '- 2-3 tracks is the sweet spot; fewer than 2 is not enough.',
        '',
        'Keep the DJ intro short (1-2 sentences) and make it feel like a',
        'seamless bridge rather than a fresh greeting.',
      ].join('\n')
    : ['# User Says', userMsg].join('\n');

  const sections = [
    '# Persona', persona, '',
    '# Environment', env, '',
    '# Recent Conversation', histText, '',
    '# Recent Plays', playText, '',
  ];
  if (profileBlock) sections.push(profileBlock, '');
  if (poolBlock)    sections.push(poolBlock, '');
  sections.push(userSection, '');
  sections.push('# Output Format', OUTPUT_SCHEMA);
  return sections.join('\n');
}

function renderPool(pool) {
  const lines = [
    '# Inspiration Pool',
    'The following tracks are similar to what you have been playing.',
    'You may queue any of them, mix them with new picks, or ignore them',
    'entirely. The pool is just for inspiration.',
    '',
  ];
  for (const t of pool) {
    const name = t.name ?? '(unknown)';
    const artist = t.artist ? ` - ${t.artist}` : '';
    lines.push(`  - song_id=${t.song_id}  ${name}${artist}`);
  }
  return lines.join('\n');
}

function renderProfile(s, now) {
  const ageH = s.updated_at
    ? Math.max(0, Math.round((now.getTime() - s.updated_at) / 3600000))
    : null;
  const lines = ['# Your Listener Profile'];
  lines.push(
    `sample_count: ${s.sample_count}` +
    (ageH != null ? ` (last rebuild ${ageH}h ago)` : '')
  );
  if (s.tags_top?.lang?.length) {
    lines.push(
      'top languages: ' +
      s.tags_top.lang.map((t) => `${t.tag} (${t.weight.toFixed(1)})`).join(', ')
    );
  }
  if (s.tags_top?.era?.length) {
    lines.push(
      'top eras: ' +
      s.tags_top.era.map((t) => `${t.tag} (${t.weight.toFixed(1)})`).join(', ')
    );
  }
  if (s.top_favorites?.length) {
    lines.push('your favorite-fitting tracks (cosine, name - artist):');
    for (const f of s.top_favorites) {
      const fav = `  ${f.cosine.toFixed(2)}  ${f.name ?? '(unknown)'}` +
                  (f.artist ? ` - ${f.artist}` : '');
      lines.push(fav);
    }
  }
  return lines.join('\n');
}
