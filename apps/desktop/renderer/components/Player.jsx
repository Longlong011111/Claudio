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

export default function Player({ queue, say, djAudioUrl, onAutoplayRequest }) {
  const audioRef = useRef(null);
  const [idx, setIdx] = useState(0);
  // djPlayed 控制"先播 DJ 稿再播首曲"的播头顺序。初始 true 表示无需播 DJ。
  const [djPlayed, setDjPlayed] = useState(true);
  // 最近已上报过 'start' 的 key，避免 buffer-stall/resume 或 src 重赋触发重复埋点。
  const lastStartKeyRef = useRef(null);
  // 记住上一次成功启播对应的 (queue, djAudioUrl) 引用，用来检测新一轮 chat。
  const playedForRef = useRef({ queue: null, djAudioUrl: null });
  // 对于当前 queue 是否已经触发过一次 autoplay 续杯，避免重复请求。
  const autoplayFiredForRef = useRef(null);

  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;

    // New round detection: queue or djAudioUrl reference changed. Reset the
    // playhead state (idx=0, djPlayed=!djAudioUrl) and bail out — on the
    // follow-up render this effect will see the settled state and actually
    // start playback. Doing the reset in a sibling effect caused this
    // effect to fire first with stale state, pick the wrong src, and get
    // its play() aborted by a second src assignment on the next render.
    const isNewRound =
      playedForRef.current.queue !== queue ||
      playedForRef.current.djAudioUrl !== djAudioUrl;
    if (isNewRound) {
      playedForRef.current = { queue, djAudioUrl };
      lastStartKeyRef.current = null;
      const wantDj = !djAudioUrl;
      let changed = false;
      if (idx !== 0) { setIdx(0); changed = true; }
      if (djPlayed !== wantDj) { setDjPlayed(wantDj); changed = true; }
      if (changed) return;
    }

    let targetSrc = null;
    if (!djPlayed && djAudioUrl) {
      targetSrc = absoluteUrl(djAudioUrl);
    } else {
      const track = queue[idx];
      if (track) targetSrc = track.url;
    }
    if (!targetSrc) return;
    if (a.src === targetSrc) return;
    a.src = targetSrc;
    a.play().catch((err) => console.warn('[player] play rejected:', err));
  }, [queue, idx, djAudioUrl, djPlayed]);

  function onPlay() {
    if (!djPlayed) return;  // DJ 播报阶段不埋点
    const track = queue[idx];
    if (!track) return;
    const key = `${idx}:${track.song_id}`;
    // 同一首歌的 pause→resume / 网络恢复也会触发 onPlay，这里只记第一次。
    if (lastStartKeyRef.current === key) return;
    lastStartKeyRef.current = key;
    postEvent({
      song_id: track.song_id,
      action: 'start',
      duration_total_ms: Math.round((audioRef.current?.duration || 0) * 1000) || null,
      source: 'chat_request',
    });
  }

  function onEnded() {
    const a = audioRef.current;
    const played = a?.currentTime || 0;
    const total = a?.duration || 0;
    if (!djPlayed) {
      setDjPlayed(true);  // DJ 结束，下一个 effect 会播 queue[0]
      return;
    }
    // Defend against spurious `ended` events that fire with currentTime=0
    // (happens when a concurrent src reassignment aborts an in-flight load).
    // If the element didn't actually get past the first second, ignore.
    if (total > 0 && played < 1) {
      console.warn('[player] spurious ended ignored', { played, total });
      return;
    }
    const track = queue[idx];
    if (track) {
      postEvent({
        song_id: track.song_id,
        action: 'finish',
        duration_played_ms: Math.round(played * 1000) || null,
        duration_total_ms: Math.round(total * 1000) || null,
        source: 'chat_request',
      });
    }
    if (idx + 1 < queue.length) {
      setIdx(idx + 1);
    } else if (queue.length > 0 && autoplayFiredForRef.current !== queue) {
      // Last track just finished — request an autoplay continuation.
      // Guard by queue reference so we only fire once per batch.
      autoplayFiredForRef.current = queue;
      onAutoplayRequest?.();
    }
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
          {!isDj && current && typeof current.rank_score === 'number' && (
            <div className="match-score" style={{ fontSize: 11, opacity: 0.7, marginTop: 2 }}>
              {current.cosine == null
                ? 'new find'
                : `${Math.round(current.rank_score * 100)}% match`}
              {current.rank_recent ? ' · recent' : ''}
            </div>
          )}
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
