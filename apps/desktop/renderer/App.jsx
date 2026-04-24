import React, { useState, useEffect, useRef } from 'react';
import Chat from './components/Chat.jsx';
import Player from './components/Player.jsx';
import QrLogin from './components/QrLogin.jsx';

export default function App() {
  const [queue, setQueue] = useState([]);
  const [say, setSay] = useState('');
  const [djAudioUrl, setDjAudioUrl] = useState(null);
  const [now, setNow] = useState(new Date());
  const [showLogin, setShowLogin] = useState(false);
  const autoplayInflightRef = useRef(false);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  function applyChatResponse(r) {
    setQueue(r.queue || []);
    setSay(r.say || '');
    setDjAudioUrl(r.dj_audio_url || null);
  }

  async function requestAutoplay() {
    if (autoplayInflightRef.current) return;
    autoplayInflightRef.current = true;
    try {
      const r = await fetch(`${window.claudio.serverUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoplay: true }),
      });
      if (!r.ok) {
        console.warn('[autoplay] server rejected', r.status);
        return;
      }
      const data = await r.json();
      if (!data.queue || data.queue.length === 0) {
        console.warn('[autoplay] empty queue from server; stopping');
        return;
      }
      applyChatResponse(data);
    } catch (err) {
      console.warn('[autoplay] fetch failed', err);
    } finally {
      autoplayInflightRef.current = false;
    }
  }

  return (
    <div className="app">
      <header className="topbar">
        <span className="logo">CLAUDIO</span>
        <span className="on-air">● ON AIR</span>
      </header>

      <div className="clock">{now.toLocaleTimeString('en-GB', { hour12: false })}</div>

      <Player
        queue={queue}
        say={say}
        djAudioUrl={djAudioUrl}
        onAutoplayRequest={requestAutoplay}
      />

      <Chat
        onResponse={applyChatResponse}
        onNeedLogin={() => setShowLogin(true)}
      />

      <footer className="footer">
        <button className="link-btn" onClick={() => setShowLogin(true)}>网易云扫码登录</button>
      </footer>

      {showLogin && <QrLogin onClose={() => setShowLogin(false)} />}
    </div>
  );
}
