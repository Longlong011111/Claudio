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

/**
 * @param {{
 *   userMsg: string,
 *   history?: Array<{role:string, text:string}>,
 *   plays?: Array<{action:string, song_id:string}>,
 *   now?: Date,
 * }} args
 * @returns {string}
 */
export function build({ userMsg, history = [], plays = [], now = new Date() }) {
  const persona = loadPersona();
  const env = [
    `Current time: ${now.toISOString()}`,
    `Weekday: ${now.toLocaleDateString('en-US', { weekday: 'long' })}`,
  ].join('\n');

  const histLines = history.slice(-10).map(h => `${h.role}: ${h.text}`);
  const histText = histLines.length ? histLines.join('\n') : '(none)';

  const playLines = plays.slice(-20).map(p => `${p.action}: ${p.song_id}`);
  const playText = playLines.length ? playLines.join('\n') : '(none)';

  return [
    '# Persona',
    persona,
    '',
    '# Environment',
    env,
    '',
    '# Recent Conversation',
    histText,
    '',
    '# Recent Plays',
    playText,
    '',
    '# User Says',
    userMsg,
    '',
    '# Output Format',
    OUTPUT_SCHEMA,
  ].join('\n');
}
