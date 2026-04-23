import React, { useEffect, useRef, useState } from 'react';

function postEvent(body) {
  fetch(`${window.claudio.serverUrl}/api/play_event`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => { /* ignore */ });
}

export default function Player({ queue, say }) {
  const audioRef = useRef(null);
  const [idx, setIdx] = useState(0);

  // 新 queue 到来：重置到第一首并尝试播放
  useEffect(() => {
    setIdx(0);
  }, [queue]);

  useEffect(() => {
    const a = audioRef.current;
    const track = queue[idx];
    if (!a || !track) return;
    a.src = track.url;
    a.play().catch((err) => {
      console.warn('[player] play rejected:', err);
    });
  }, [queue, idx]);

  function onPlay() {
    const track = queue[idx];
    if (!track) return;
    postEvent({
      song_id: track.song_id,
      action: 'start',
      duration_total_ms: Math.round((audioRef.current?.duration || 0) * 1000) || null,
      source: 'chat_request',
    });
  }

  function onEnded() {
    const track = queue[idx];
    if (track) {
      postEvent({
        song_id: track.song_id,
        action: 'finish',
        duration_played_ms: Math.round((audioRef.current?.duration || 0) * 1000) || null,
        duration_total_ms: Math.round((audioRef.current?.duration || 0) * 1000) || null,
        source: 'chat_request',
      });
    }
    if (idx + 1 < queue.length) setIdx(idx + 1);
  }

  function onError() {
    console.warn('[player] audio error, skipping');
    if (idx + 1 < queue.length) setIdx(idx + 1);
  }

  function skipNext() {
    const track = queue[idx];
    if (track) {
      const played = audioRef.current?.currentTime || 0;
      postEvent({
        song_id: track.song_id,
        action: 'skip',
        duration_played_ms: Math.round(played * 1000),
        duration_total_ms: Math.round((audioRef.current?.duration || 0) * 1000) || null,
        source: 'chat_request',
      });
    }
    if (idx + 1 < queue.length) setIdx(idx + 1);
  }

  const current = queue[idx];

  return (
    <div className="player">
      <div className="track-row">
        {current?.cover ? (
          <img className="cover" src={current.cover} alt="" referrerPolicy="no-referrer" />
        ) : (
          <div className="cover cover-empty">♪</div>
        )}
        <div className="track-meta">
          <div className="now-playing">{current ? current.name : '(nothing playing)'}</div>
          <div className="artist">{current ? current.artist : '—'}</div>
        </div>
      </div>
      <div className="dj-say">{say}</div>
      <audio
        ref={audioRef}
        onPlay={onPlay}
        onEnded={onEnded}
        onError={onError}
        controls
        style={{ width: '100%', marginTop: 8, filter: 'invert(1) hue-rotate(180deg)' }}
      />
      {current && (
        <button className="link-btn" style={{ marginTop: 4 }} onClick={skipNext}>skip ▶</button>
      )}
    </div>
  );
}
