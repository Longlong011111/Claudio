// One scratch cycle = marker swings -60° → +60° → -60° (back-and-forth).
// That's 2 beats of music. So:
//   beats_per_second = bpm / 60
//   cycle_seconds    = 2 / beats_per_second = 120 / bpm

const SCRATCH_DEFAULT_BPM         = 90;   // human-speech cadence for DJ TTS phase
const SCRATCH_LISTEN_FALLBACK_BPM = 120;  // generic upbeat fallback for missing track BPM

/**
 * @param {number|null|undefined} bpm        Current track BPM (or null if unknown).
 * @param {boolean}               isDjSpeaking  True during the TTS narration phase.
 * @returns {string}  CSS animation-duration value, e.g. "1.00s".
 */
export function scratchDurationFromBpm(bpm, isDjSpeaking) {
  const effectiveBpm =
    isDjSpeaking          ? SCRATCH_DEFAULT_BPM :
    (bpm && bpm > 0)      ? bpm :
                            SCRATCH_LISTEN_FALLBACK_BPM;
  const seconds = 120 / effectiveBpm;
  return `${seconds.toFixed(2)}s`;
}
