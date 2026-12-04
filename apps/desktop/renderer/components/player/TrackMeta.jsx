// apps/desktop/renderer/components/player/TrackMeta.jsx
import React, { useEffect, useState } from 'react';
import Vu from './Vu.jsx';

function resolveCoverUrl(raw) {
  if (!raw) return null;
  if (/^https?:/i.test(raw)) return raw;
  return `${window.claudio.serverUrl}${raw}`;
}

export default function TrackMeta({ track, isDj, analyser, isPlaying }) {
  const [coverBroken, setCoverBroken] = useState(false);
  const coverSrc = resolveCoverUrl(track?.cover);

  useEffect(() => {
    setCoverBroken(false);
  }, [coverSrc]);

  return (
    <div className="track-meta-row">
      {coverSrc && !coverBroken && !isDj ? (
        <img
          className="tm-cover"
          src={coverSrc}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setCoverBroken(true)}
        />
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
