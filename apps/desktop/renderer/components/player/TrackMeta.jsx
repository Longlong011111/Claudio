// apps/desktop/renderer/components/player/TrackMeta.jsx
import React from 'react';
import Vu from './Vu.jsx';

export default function TrackMeta({ track, isDj, analyser, isPlaying }) {
  return (
    <div className="track-meta-row">
      {track?.cover && !isDj ? (
        <img className="tm-cover" src={track.cover} alt="" referrerPolicy="no-referrer" />
      ) : (
        <div className="tm-cover tm-cover-empty">{isDj ? '🎙' : '♪'}</div>
      )}
      <Vu analyser={analyser} isPlaying={isPlaying} />
      <div className="tm-text">
        <div className="tm-title">
          {isDj ? 'Claudio speaking…' : (track ? track.name : '(nothing playing)')}
        </div>
        <div className="tm-artist">
          {isDj ? 'DJ intro' : (track ? track.artist : '—')}
        </div>
      </div>
    </div>
  );
}
