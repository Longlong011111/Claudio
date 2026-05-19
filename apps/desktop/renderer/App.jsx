import React, { useState, useEffect, useRef } from 'react';
import Chat from './components/Chat.jsx';
import Player from './components/Player.jsx';
import QrLogin from './components/QrLogin.jsx';
import WelcomeCard from './components/WelcomeCard.jsx';
import LyricsLine from './components/player/LyricsLine.jsx';

export default function App() {
  const [queue, setQueue] = useState([]);
  const [djAudioUrl, setDjAudioUrl] = useState(null);
  const [showLogin, setShowLogin] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [mode, setMode] = useState('listen');
  const [djTalkEvery, setDjTalkEvery] = useState(4);
  const [showWelcome, setShowWelcome] = useState(true);
  const [listenerCount, setListenerCount] = useState(1);
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const [lyricLineText, setLyricLineText] = useState(null);
  const autoplayInflightRef = useRef(false);
  const chatRef = useRef(null);

  function togglePin() {
    const next = !pinned;
    setPinned(next);
    window.claudio.window?.setAlwaysOnTop(next);
  }

  // 必须跟 styles.css 的 .app.lyrics-open gap 保持一致。
  // 切换时同时增/减窗口高度，让 Chat 不被挤压而是"下弹"。
  const LYRICS_GAP_PX = 52;
  function toggleLyrics() {
    setLyricsOpen((prev) => {
      const next = !prev;
      window.claudio.window?.resizeBy(next ? LYRICS_GAP_PX : -LYRICS_GAP_PX);
      return next;
    });
  }

  useEffect(() => {
    fetch(`${window.claudio.serverUrl}/api/prefs`)
      .then((r) => r.ok ? r.json() : {})
      .then((prefs) => {
        if (prefs.mode === 'dj' || prefs.mode === 'listen') setMode(prefs.mode);
        const n = Number(prefs.dj_talk_every);
        if (Number.isInteger(n) && n >= 1 && n <= 20) setDjTalkEvery(n);
        const lc = Number(prefs.listener_count);
        if (Number.isInteger(lc) && lc >= 1) setListenerCount(lc);
      })
      .catch(() => { /* keep defaults on error */ });
  }, []);

  // Exposed for a future UI mode-toggle button (deferred per V2.5 spec).
  // For now, operators change mode via:
  //   curl -X POST http://127.0.0.1:8080/api/prefs/mode -d '{"value":"dj"}'
  // eslint-disable-next-line no-unused-vars
  async function changeMode(next) {
    if (next !== 'listen' && next !== 'dj') return;
    setMode(next);
    try {
      await fetch(`${window.claudio.serverUrl}/api/prefs/mode`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: next }),
      });
    } catch { /* persistence is best-effort; UI state is the source of truth */ }
  }

  async function pickMode(next) {
    await changeMode(next);
    setShowWelcome(false);
  }

  function applyChatResponse(r) {
    setQueue(r.queue || []);
    setDjAudioUrl(r.dj_audio_url || null);
  }

  async function requestAutoplay(reason = 'end') {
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
      // 出错触发的续杯（reason='error'）：用户正听到一半被中断，再插一段 DJ
      // 等于雪上加霜，强制静音 DJ 也不把 say 追加到聊天流（既然没播报，
      // 文字也不该出现，否则用户会困惑"为什么这段话没念"）。
      // 自然过场（reason='end'）和用户主动续杯保留 DJ。
      if (reason === 'error') {
        applyChatResponse({ ...data, dj_audio_url: null });
      } else {
        applyChatResponse(data);
        if (data.say) chatRef.current?.appendAssistant(data.say);
      }
    } catch (err) {
      console.warn('[autoplay] fetch failed', err);
    } finally {
      autoplayInflightRef.current = false;
    }
  }

  return (
    <div className={`app${showWelcome ? ' welcome-transparent' : ''}${lyricsOpen ? ' lyrics-open' : ''}`}>
      {showWelcome ? (
        <WelcomeCard
          listenerCount={listenerCount}
          onModeSelect={pickMode}
        />
      ) : (
        <>
          <Player
            queue={queue}
            djAudioUrl={djAudioUrl}
            onAutoplayRequest={requestAutoplay}
            mode={mode}
            pinned={pinned}
            onTogglePin={togglePin}
            onMinimize={() => window.claudio.window?.minimize()}
            lyricsOpen={lyricsOpen}
            onToggleLyrics={toggleLyrics}
            onLyricsLineChange={setLyricLineText}
          />

          {lyricsOpen && <LyricsLine text={lyricLineText} />}

          <Chat
            ref={chatRef}
            onResponse={applyChatResponse}
            onNeedLogin={() => setShowLogin(true)}
          />

          <footer className="footer">
            <button className="link-btn" onClick={() => setShowLogin(true)}>网易云扫码登录</button>
          </footer>
        </>
      )}
      {showLogin && <QrLogin onClose={() => setShowLogin(false)} />}
    </div>
  );
}
