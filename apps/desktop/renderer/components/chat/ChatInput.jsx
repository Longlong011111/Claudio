// apps/desktop/renderer/components/chat/ChatInput.jsx
import React from 'react';

export default function ChatInput({ value, onChange, onSubmit, busy }) {
  function onKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      onSubmit();
    }
  }
  return (
    <div className="input-row">
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={busy ? 'Claudio is thinking...' : 'Say something to the DJ...'}
        disabled={busy}
        maxLength={2000}
      />
      <button onClick={onSubmit} disabled={busy || !value.trim()} title="send">↑</button>
    </div>
  );
}
