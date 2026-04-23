import React, { useState } from 'react';
export default function Chat() {
  const [input, setInput] = useState('');
  return (
    <div className="chat">
      <div className="messages"><div className="msg msg-system">(chat not wired yet)</div></div>
      <div className="input-row">
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="say something..." />
        <button disabled>send</button>
      </div>
    </div>
  );
}
