import React, { useState, useEffect } from 'react';
import Chat from './components/Chat.jsx';
import Player from './components/Player.jsx';
import QrLogin from './components/QrLogin.jsx';
import Charmander from './components/Charmander.jsx';

export default function App() {
  const [queue, setQueue] = useState([]);
  const [say, setSay] = useState('');
  const [djAudioUrl, setDjAudioUrl] = useState(null);
  const [now, setNow] = useState(new Date());
  const [showLogin, setShowLogin] = useState(false);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <Charmander size={26} />
          <span className="logo">CLAUDIO</span>
        </div>
        <span className="on-air">● ON AIR</span>
      </header>

      <div className="clock">{now.toLocaleTimeString('en-GB', { hour12: false })}</div>

      <Player queue={queue} say={say} djAudioUrl={djAudioUrl} />

      <Chat
        onResponse={(r) => {
          setQueue(r.queue || []);
          setSay(r.say || '');
          setDjAudioUrl(r.dj_audio_url || null);
        }}
        onNeedLogin={() => setShowLogin(true)}
      />

      <footer className="footer">
        <button className="link-btn" onClick={() => setShowLogin(true)}>网易云扫码登录</button>
      </footer>

      {showLogin && <QrLogin onClose={() => setShowLogin(false)} />}
    </div>
  );
}
