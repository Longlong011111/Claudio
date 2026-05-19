import React, { useState, useEffect, useRef, forwardRef, useImperativeHandle } from 'react';
import Message from './chat/Message.jsx';
import ChatInput from './chat/ChatInput.jsx';

const Chat = forwardRef(function Chat({ onResponse }, ref) {
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState([]);
  const [busy, setBusy] = useState(false);
  // tick state 让相对时间每分钟刷新一次（"N 分钟前" 随时间递增）
  const [now, setNow] = useState(() => Date.now());
  const wsRef = useRef(null);
  const messagesEndRef = useRef(null);
  const reconnectTimer = useRef(null);
  const chatPanelRef = useRef(null);

  useEffect(() => {
    function connect() {
      const ws = new WebSocket(window.claudio.wsUrl);
      wsRef.current = ws;
      // ws 状态只打 console，不塞进用户可见消息流（避免噪音挤压对话）。
      ws.onopen  = () => console.log('[ws] connected');
      ws.onclose = () => {
        console.log('[ws] disconnected, retrying in 3s');
        reconnectTimer.current = setTimeout(connect, 3000);
      };
      ws.onerror = () => { /* swallow, onclose will follow */ };
      ws.onmessage = (e) => {
        try {
          const m = JSON.parse(e.data);
          console.log('[ws]', m.type ?? 'msg', m);
        } catch {
          console.log('[ws] non-json');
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

  // 每分钟更新一次 now，让所有 Message 里的相对时间字符串递增
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  // 鼠标 spotlight：在 .chat div 上设 --mx/--my，让 ::before pseudo 跟着画绿点
  useEffect(() => {
    const el = chatPanelRef.current;
    if (!el) return;
    const onMove = (e) => {
      const r = el.getBoundingClientRect();
      el.style.setProperty('--mx', (e.clientX - r.left) + 'px');
      el.style.setProperty('--my', (e.clientY - r.top) + 'px');
    };
    const onLeave = () => {
      el.style.setProperty('--mx', '-200px');
      el.style.setProperty('--my', '-200px');
    };
    el.addEventListener('mousemove', onMove);
    el.addEventListener('mouseleave', onLeave);
    return () => {
      el.removeEventListener('mousemove', onMove);
      el.removeEventListener('mouseleave', onLeave);
    };
  }, []);

  function pushSystem(text) {
    setMessages((m) => [...m, { role: 'system', text }]);
  }

  // Expose imperative methods so App can inject autoplay DJ replies
  // (which bypass the user-submit path and would otherwise not appear).
  useImperativeHandle(ref, () => ({
    appendAssistant(text) {
      const trimmed = (text || '').trim();
      if (!trimmed) return;
      setMessages((m) => [...m, { role: 'assistant', text: trimmed, ts: Date.now() }]);
    },
  }), []);

  async function submit() {
    const text = input.trim();
    if (!text || busy) return;
    setInput('');
    setBusy(true);
    setMessages((m) => [...m, { role: 'user', text, ts: Date.now() }]);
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
      // DJ mode may return an intentionally-empty say between crossfades;
      // don't litter the chat with empty bubbles or "(no reply)" placeholders.
      const replyText = (data.say || '').trim();
      if (replyText) {
        setMessages((m) => [...m, { role: 'assistant', text: replyText, ts: Date.now() }]);
      }
      onResponse?.(data);
    } catch (err) {
      pushSystem(`[error] ${String(err)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="chat" ref={chatPanelRef}>
      <div className="messages">
        {messages.map((m, i) => (
          <Message key={i} role={m.role} text={m.text} ts={m.ts} now={now} />
        ))}
        <div ref={messagesEndRef} />
      </div>
      <ChatInput value={input} onChange={setInput} onSubmit={submit} busy={busy} />
    </div>
  );
});

export default Chat;
