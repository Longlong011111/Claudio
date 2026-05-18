import React from 'react';

export default function LyricsLine({ text }) {
  if (text == null) return null;
  return (
    <div className="lyrics-line" key={text /* trigger fade on text change */}>
      <div className="lyrics-inner">{text}</div>
    </div>
  );
}
