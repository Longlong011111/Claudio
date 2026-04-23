import React from 'react';
export default function Player({ queue, say }) {
  const current = queue?.[0];
  return (
    <div className="player">
      <div className="now-playing">{current ? current.name : '(nothing playing)'}</div>
      <div className="artist">{current ? current.artist : '—'}</div>
      <div className="dj-say">{say}</div>
    </div>
  );
}
