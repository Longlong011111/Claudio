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

function fmtTime(s) {
  if (!Number.isFinite(s)) return '0:00';
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, '0')}`;
}

export default function Player({ queue, djAudioUrl, onAutoplayRequest }) {
  const audioRef = useRef(null);
  const [idx, setIdx] = useState(0);
  // djPlayed 控制"先播 DJ 稿再播首曲"的播头顺序。初始 true 表示无需播 DJ。
  const [djPlayed, setDjPlayed] = useState(true);
  // UI: 当前是否在播；当前曲的心状态（从后端拉取）；进度时间；音量。
  const [isPlaying, setIsPlaying] = useState(false);
  const [hearted, setHearted] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [volume, setVolume] = useState(() => {
    const v = parseFloat(localStorage.getItem('claudio:volume') ?? '0.8');
    return Number.isFinite(v) ? v : 0.8;
  });
  const [showQueue, setShowQueue] = useState(false);
  // 最近已上报过 'start' 的 key，避免 buffer-stall/resume 或 src 重赋触发重复埋点。
  const lastStartKeyRef = useRef(null);
  // 记住上一次成功启播对应的 (queue, djAudioUrl) 引用，用来检测新一轮 chat。
  const playedForRef = useRef({ queue: null, djAudioUrl: null });

  // 订阅 audio 元素的原生事件以同步 UI 状态（播放/暂停/进度）。
  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    const onPlayState   = () => setIsPlaying(true);
    const onPauseState  = () => setIsPlaying(false);
    const onTime        = () => setProgress({ current: a.currentTime || 0, total: a.duration || 0 });
    const onDurChange   = () => setProgress((p) => ({ ...p, total: a.duration || 0 }));
    a.addEventListener('play', onPlayState);
    a.addEventListener('pause', onPauseState);
    a.addEventListener('timeupdate', onTime);
    a.addEventListener('durationchange', onDurChange);
    return () => {
      a.removeEventListener('play', onPlayState);
      a.removeEventListener('pause', onPauseState);
      a.removeEventListener('timeupdate', onTime);
      a.removeEventListener('durationchange', onDurChange);
    };
  }, []);

  // 换曲时从后端拉取真实 heart 状态（包含 NCM 历史的本地投影）。
  useEffect(() => {
    const track = queue[idx];
    if (!track || !djPlayed) { setHearted(false); return; }
    let cancelled = false;
    fetch(`${window.claudio.serverUrl}/api/heart/status?song_id=${encodeURIComponent(track.song_id)}`)
      .then((r) => r.ok ? r.json() : { hearted: false })
      .then((d) => { if (!cancelled) setHearted(!!d.hearted); })
      .catch(() => { if (!cancelled) setHearted(false); });
    return () => { cancelled = true; };
  }, [idx, queue, djPlayed]);

  // 音量：应用到 <audio> 元素，并持久化。
  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume;
    localStorage.setItem('claudio:volume', String(volume));
  }, [volume]);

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
    // 防守虚假 `ended`：只有 played 很接近 total 时才认为是真的播完。
    //   - played < 1s 覆盖 src 重赋 abort 的老情况
    //   - played < total - 1s 覆盖 CDN 流被截断、解码器在中途遇到 EOF
    // 两种都会被当成真 ended 导致 idx 误进位 + autoplay 替换队列，体感就是
    // "歌播一半，DJ 重播，跳回第一首"。
    if (total > 0 && played < total - 1) {
      console.warn('[player] ended prematurely; ignoring', {
        played: Math.round(played * 10) / 10,
        total: Math.round(total * 10) / 10,
      });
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
    } else if (queue.length > 0) {
      // 到队列末尾：请求 autoplay 续杯。不再用 fire-once 的 ref 锁死——如果
      // autoplay 失败，用户可以手动点 next 再触发一次（App 里的 inflight ref
      // 会去掉同一时刻的重复请求）。
      onAutoplayRequest?.();
    }
  }

  function onError() {
    console.warn('[player] audio error, advancing');
    if (!djPlayed) { setDjPlayed(true); return; }  // DJ 加载失败也跳过
    if (idx + 1 < queue.length) {
      setIdx(idx + 1);
    } else if (queue.length > 0) {
      // 队尾失败也要拿新队列——否则 NCM URL 过期后就静默停了。
      onAutoplayRequest?.();
    }
  }

  function togglePlay() {
    const a = audioRef.current;
    if (!a) return;
    if (a.paused) {
      a.play().catch((err) => {
        console.warn('[player] play rejected:', err);
        // src 已经处于不可加载状态（NCM URL 过期最常见），走 onError 的
        // 恢复链路（跳下一首或拿新队列）。
        if (err?.name === 'NotSupportedError' || a.networkState === a.NETWORK_NO_SOURCE) {
          onError();
        }
      });
    } else {
      a.pause();
    }
  }

  function seek(e) {
    const a = audioRef.current;
    if (!a || !(progress.total > 0)) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const frac = (e.clientX - rect.left) / rect.width;
    a.currentTime = Math.max(0, Math.min(progress.total, frac * progress.total));
  }

  function jumpTo(targetIdx) {
    if (!djPlayed || targetIdx === idx) return;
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
    setIdx(targetIdx);
  }

  function prevTrack() {
    if (!djPlayed) return;   // DJ 阶段没意义
    if (idx > 0) setIdx(idx - 1);
    // 回到 idx=0 就不再后退
  }

  function nextTrack() {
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
    if (idx + 1 < queue.length) {
      setIdx(idx + 1);
    } else if (queue.length > 0) {
      onAutoplayRequest?.();  // App 的 inflight ref 做去重
    }
  }

  function toggleHeart() {
    const track = queue[idx];
    if (!track || !djPlayed) return;
    const next = !hearted;
    postEvent({
      song_id: track.song_id,
      action:  next ? 'heart' : 'unheart',
      source:  'ui',
    });
    setHearted(next);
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
      <audio
        ref={audioRef}
        onPlay={onPlay}
        onEnded={onEnded}
        onError={onError}
      />

      {(current || isDj) && (
        <>
          <div className="progress-row">
            <span className="time">{fmtTime(progress.current)}</span>
            <div className="progress-bar" onClick={seek} title="click to seek">
              <div
                className="progress-fill"
                style={{
                  width: progress.total > 0
                    ? `${Math.min(100, (progress.current / progress.total) * 100)}%`
                    : '0%',
                }}
              />
            </div>
            <span className="time">{fmtTime(progress.total)}</span>
          </div>

          <div className="controls">
            <button
              className="ctrl-btn"
              title="previous"
              onClick={prevTrack}
              disabled={isDj || idx === 0}
            >⏮</button>
            <button
              className="ctrl-btn ctrl-btn-primary"
              title={isPlaying ? 'pause' : 'play'}
              onClick={togglePlay}
            >{isPlaying ? '⏸' : '▶'}</button>
            <button
              className="ctrl-btn"
              title="next"
              onClick={nextTrack}
              disabled={isDj}
            >⏭</button>
            <button
              className={`ctrl-btn heart-btn ${hearted ? 'hearted' : ''}`}
              title={hearted ? 'unheart (also removes from NCM)' : 'heart this (syncs to NCM)'}
              onClick={toggleHeart}
              disabled={isDj || !current}
            >{hearted ? '♥' : '♡'}</button>
            <button
              className={`ctrl-btn list-btn ${showQueue ? 'active' : ''}`}
              title={showQueue ? 'hide upcoming' : 'show upcoming'}
              onClick={() => setShowQueue((v) => !v)}
              disabled={isDj || queue.length <= idx + 1}
            >LIST</button>
          </div>

          <div className="vol-row">
            <span className="vol-label">VOL</span>
            <input
              type="range" min="0" max="1" step="0.01"
              value={volume}
              onChange={(e) => setVolume(parseFloat(e.target.value))}
              className="vol-slider"
              title={`volume ${Math.round(volume * 100)}%`}
            />
          </div>

          {!isDj && queue.length > idx + 1 && (
            <div className={`up-next ${showQueue ? 'open' : ''}`} aria-hidden={!showQueue}>
              <div className="up-next-inner">
                <div className="up-next-header">UP NEXT · {queue.length - idx - 1} queued</div>
                {queue.slice(idx + 1, idx + 6).map((t, i) => (
                  <button
                    key={`${idx + 1 + i}-${t.song_id}`}
                    className="up-next-item"
                    onClick={() => jumpTo(idx + 1 + i)}
                    tabIndex={showQueue ? 0 : -1}
                    title="jump to this track"
                  >
                    <span className="up-next-num">{idx + 2 + i}</span>
                    <span className="up-next-name">{t.name}</span>
                    <span className="up-next-artist">· {t.artist}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
