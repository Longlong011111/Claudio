import React from 'react';

function fmt(v, unit = '') {
  if (v === null || v === undefined || v === '') return '—';
  return `${v}${unit}`;
}

export default function TrackData({ track }) {
  if (!track) return <div className="track-data" />;
  const match = typeof track.rank_score === 'number'
    ? `${Math.round(track.rank_score * 100)}%`
    : null;
  return (
    <div className="track-data">
      <span>BPM <em>{fmt(track.bpm)}</em></span>
      <span>KEY <em>{fmt(track.camelot)}</em></span>
      <span>E <em>{fmt(track.energy)}</em></span>
      <span>MATCH <em>{fmt(match)}</em></span>
    </div>
  );
}
