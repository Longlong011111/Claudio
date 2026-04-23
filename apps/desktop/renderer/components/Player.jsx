import React, { useEffect, useRef, useState } from 'react';

function postEvent(body) {
  fetch(`${window.claudio.serverUrl}/api/play_event`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => { /* ignore */ });
}

function absoluteUrl(maybeRelative) {
  if (!maybeRelative) return null;
  if (/^https?:/i.test(maybeRelative)) return maybeRelative;
  return `${window.claudio.serverUrl}${maybeRelative}`;
}

export default function Player({ queue, say, djAudioUrl }) {
  const audioRef = useRef(null);
  const [idx, setIdx] = useState(0);
  // djPlayed 控制"先播 DJ 稿再播首曲"的播头顺序。初始 true 表示无需播 DJ。
  const [djPlayed, setDjPlayed] = useState(true);

  // 新 queue 到来：idx 回到首曲；若这一轮带 DJ 音频，先播 DJ
  useEffect(() => {
    setIdx(0);
    setDjPlayed(!djAudioUrl);
  }, [queue, djAudioUrl]);

  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    if (!djPlayed && djAudioUrl) {
      a.src = absoluteUrl(djAudioUrl);
      a.play().catch((err) => console.warn('[player] dj play rejected:', err));
      return;
    }
    const track = queue[idx];
    if (!track) return;
    a.src = track.url;
    a.play().catch((err) => console.warn('[player] play rejected:', err));
  }, [queue, idx, djAudioUrl, djPlayed]);

  function onPlay() {
    if (!djPlayed) return;  // DJ 播报阶段不埋点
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
    if (!djPlayed) {
      setDjPlayed(true);  // DJ 结束，下一个 effect 会播 queue[0]
      return;
    }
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
    if (!djPlayed) { setDjPlayed(true); return; }  // DJ 加载失败也跳过
    if (idx + 1 < queue.length) setIdx(idx + 1);
  }

  function skipNext() {
    if (!djPlayed) { setDjPlayed(true); return; }  // 跳过 DJ 直接进歌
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
  const isDj = !djPlayed && djAudioUrl;

  return (
    <div className="player">
      <div className="track-row">
        {current?.cover && !isDj ? (
          <img className="cover" src={current.cover} alt="" referrerPolicy="no-referrer" />
        ) : (
          <div className="cover cover-empty">{isDj ? '🎙' : '♪'}</div>
        )}
        <div className="track-meta">
          <div className="now-playing">
            {isDj ? 'Claudio speaking…' : (current ? current.name : '(nothing playing)')}
          </div>
          <div className="artist">{isDj ? 'DJ intro' : (current ? current.artist : '—')}</div>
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
      {(current || isDj) && (
        <button className="link-btn" style={{ marginTop: 4 }} onClick={skipNext}>skip ▶</button>
      )}
    </div>
  );
}
