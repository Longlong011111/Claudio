import React from 'react';

export default function LyricsToggle({ open, onToggle, disabled }) {
  return (
    <button
      type="button"
      className={`lyrics-toggle ${open ? 'on' : ''}`}
      onClick={onToggle}
      disabled={disabled}
      title={open ? 'hide lyrics' : 'show lyrics'}
    >LYRICS</button>
  );
}
