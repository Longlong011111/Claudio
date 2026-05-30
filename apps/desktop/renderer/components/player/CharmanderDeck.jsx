import React from 'react';
import CharmanderSvg from './CharmanderSvg.jsx';
import { scratchDurationFromBpm } from '../../utils/scratchTiming.js';

/**
 * DJ Mode hero: pixel-art Charmander scratching a CSS-3D-tilted vinyl,
 * with an ON AIR indicator below. Drop-in replacement for ClockHero
 * when `mode === 'dj'` in Player.jsx.
 *
 * @param {object} props
 * @param {boolean} props.isPlaying     True while audio is actively playing.
 * @param {number|null} props.bpm        Current track BPM, or null if unknown.
 * @param {boolean} props.isDjSpeaking   True during the TTS narration phase.
 */
export default function CharmanderDeck({ isPlaying, bpm, isDjSpeaking }) {
  const scratchDuration = scratchDurationFromBpm(bpm, isDjSpeaking);
  const markerClass = `cd-marker${isPlaying ? '' : ' paused'}`;

  return (
    <div className="charmander-deck">
      <div className="cd-stage">
        <div className="cd-vinyl">
          <div
            className={markerClass}
            style={{ animationDuration: scratchDuration }}
          />
        </div>
        <CharmanderSvg width={232} height={232} />
      </div>
      <div className={`cd-on-air ${isPlaying ? 'live' : 'idle'}`}>
        <span className="cd-on-air-dot" />ON AIR
      </div>
    </div>
  );
}
