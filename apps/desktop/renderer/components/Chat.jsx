import React, { useState, useEffect, useRef } from 'react';
import Charmander from './Charmander.jsx';

export default function Chat({ onResponse }) {
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState([]);
  const [busy, setBusy] = useState(false);
  const wsRef = useRef(null);
  const messagesEndRef = useRef(null);
  const reconnectTimer = useRef(null);

  useEffect(() => {
    function connect() {
      const ws = new WebSocket(window.claudio.wsUrl);
      wsRef.current = ws;
      ws.onopen = () => pushSystem('[ws connected]');
      ws.onclose = () => {
        pushSystem('[ws disconnected, retrying in 3s]');
        reconnectTimer.current = setTimeout(connect, 3000);
      };
      ws.onerror = () => { /* swallow, onclose will follow */ };
      ws.onmessage = (e) => {
        try {
          const m = JSON.parse(e.data);
          pushSystem(`[ws] ${m.type ?? 'msg'}`);
        } catch {
          pushSystem('[ws] (non-json)');
        }
      };
    }
    connect();
    return () => {
      if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
      try { wsRef.current?.close(); } catch {}
    };
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  function pushSystem(text) {
    setMessages((m) => [...m, { role: 'system', text }]);
  }

  async function submit() {
    const text = input.trim();
    if (!text || busy) return;
    setInput('');
    setBusy(true);
    setMessages((m) => [...m, { role: 'user', text }]);
    try {
      const r = await fetch(`${window.claudio.serverUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (!r.ok) {
        const err = await r.json().catch(() => ({}));
        pushSystem(`[error] ${r.status} ${err.error || ''}`);
        return;
      }
      const data = await r.json();
      setMessages((m) => [...m, { role: 'assistant', text: data.say || '(no reply)' }]);
      onResponse?.(data);
    } catch (err) {
      pushSystem(`[error] ${String(err)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="chat">
      <div className="messages">
        {messages.map((m, i) => (
          <div key={i} className={`msg msg-${m.role}`}>
            {m.role === 'user' && <Charmander size={18} className="msg-avatar" />}
            {m.text}
          </div>
        ))}
        <div ref={messagesEndRef} />
      </div>
      <div className="input-row">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
          placeholder={busy ? 'Claudio is thinking...' : 'say something...'}
          disabled={busy}
        />
        <button onClick={submit} disabled={busy}>send</button>
      </div>
    </div>
  );
}
