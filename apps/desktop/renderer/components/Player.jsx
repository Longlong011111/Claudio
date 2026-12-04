import React, { useEffect, useRef, useState } from 'react';
import ClockHero from './player/ClockHero.jsx';
import CharmanderDeck from './player/CharmanderDeck.jsx';
import TrackMeta from './player/TrackMeta.jsx';
import TrackData from './player/TrackData.jsx';
import ProgressBar from './player/ProgressBar.jsx';
import LyricsToggle from './player/LyricsToggle.jsx';
import { findActiveLine } from '../utils/lrcSync.js';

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

export default function Player({ queue, djAudioUrl, onAutoplayRequest, mode = 'listen', pinned = false, onTogglePin, onMinimize, lyricsOpen = false, onToggleLyrics, onLyricsLineChange }) {
  const audioARef = useRef(null);
  const audioBRef = useRef(null);
  const playerRef = useRef(null);
  const [activeAudio, setActiveAudio] = useState('A');
  // Web Audio API for sample-accurate fades (DJ mode only).
  const audioCtxRef = useRef(null);
  const gainARef = useRef(null);
  const gainBRef = useRef(null);
  const analyserARef = useRef(null);
  const analyserBRef = useRef(null);
  const fadeTimerRef = useRef(null);

  function getActive()       { return activeAudio === 'A' ? audioARef.current : audioBRef.current; }
  function getInactive()     { return activeAudio === 'A' ? audioBRef.current : audioARef.current; }
  function getActiveGain()   { return activeAudio === 'A' ? gainARef.current : gainBRef.current; }
  function getInactiveGain() { return activeAudio === 'A' ? gainBRef.current : gainARef.current; }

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
  // NCM CDN 偶发 502：同 URL 给两次重试再 advance。计数在换曲/启播成功时归零。
  const retryCountRef = useRef(0);
  const retryTimerRef = useRef(null);
  // Crossfade race guard: while a fade is in-flight, the outgoing audio
  // element keeps playing (gain=0) and will naturally fire 'ended' near
  // total duration. Without this flag, onEnded would advance idx and the
  // setTimeout below would advance it again → idx jumps by 2 + audioB.src
  // gets stomped mid-fade. Set true at startCrossfade, false in its setTimeout.
  const crossfadingRef = useRef(false);
  // Handle for the swap+advance setTimeout in startCrossfade so deps changes
  // (user pressed next, autoplay returned early, mode flipped) can cancel
  // the pending advance and avoid double-bumping idx.
  const swapTimeoutRef = useRef(null);
  // Lyrics: [{ts_ms, text}] | null。null = 未加载/无歌词；空数组 = 已确认无 LRC。
  const [lyrics, setLyrics] = useState(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  // 当前活跃歌词行 index；-1 = 在第一行之前
  const [currentLineIdx, setCurrentLineIdx] = useState(-1);
  const lyricsAbortRef = useRef(null);
  // refs 镜像最新值，让闭包内的 onTime 不依赖过期 closure
  const lyricsRef = useRef(null);
  const currentLineIdxRef = useRef(-1);

  // Web Audio init is LAZY — only happens when DJ mode is actually needed.
  // In Listen mode the audio elements play through the default browser audio
  // path (audio.volume controls volume). createMediaElementSource() steals the
  // audio output and routes it through Web Audio, which is useless and silent
  // when the AudioContext is suspended by Chromium's autoplay policy.
  function ensureWebAudio() {
    if (audioCtxRef.current) return audioCtxRef.current;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) {
      console.warn('[player] Web Audio not supported; DJ crossfade + VU disabled');
      return null;
    }
    const ctx = new Ctx();
    audioCtxRef.current = ctx;
    const setupChain = (audioEl) => {
      const src = ctx.createMediaElementSource(audioEl);
      const gain = ctx.createGain();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.8;
      src.connect(gain);
      gain.connect(analyser);
      analyser.connect(ctx.destination);
      return { gain, analyser };
    };
    if (audioARef.current && audioBRef.current) {
      const a = setupChain(audioARef.current);
      const b = setupChain(audioBRef.current);
      gainARef.current = a.gain;
      gainBRef.current = b.gain;
      analyserARef.current = a.analyser;
      analyserBRef.current = b.analyser;
      // Mirror current volume to the active gain so the level doesn't jump
      // when we switch into DJ mode.
      gainARef.current.gain.value = activeAudio === 'A' ? volume : 0;
      gainBRef.current.gain.value = activeAudio === 'B' ? volume : 0;
    }
    return ctx;
  }

  // 订阅两个 audio 元素的原生事件以同步 UI 状态（播放/暂停/进度）。
  // activeAudio 换向后重新绑定，确保 getActive() 指向正确的元素。
  useEffect(() => {
    const onTime = () => {
      const a = getActive();
      const cur = a?.currentTime || 0;
      setProgress({ current: cur, total: a?.duration || 0 });
      // Lyrics sync via refs (closure stays stable across track changes)
      const lyr = lyricsRef.current;
      if (lyr && lyr.length > 0) {
        const idx2 = findActiveLine(lyr, cur * 1000);
        if (idx2 !== currentLineIdxRef.current) {
          currentLineIdxRef.current = idx2;
          setCurrentLineIdx(idx2);
        }
      }
    };
    const onPlayState  = () => setIsPlaying(true);
    const onPauseState = () => setIsPlaying(false);
    const onDurChange  = () => {
      const a = getActive();
      setProgress((p) => ({ ...p, total: a?.duration || 0 }));
    };
    // Buffer-underrun diagnostics — confirms whether mid-song stutter is HTML5
    // audio waiting on the CDN. Remove once root cause is pinned.
    const onWaiting  = () => {
      const a = getActive();
      console.warn('[audio] waiting (buffer underrun) @', a?.currentTime?.toFixed(2), 'readyState=', a?.readyState);
    };
    const onStalled  = () => {
      const a = getActive();
      console.warn('[audio] stalled (no data) @', a?.currentTime?.toFixed(2), 'networkState=', a?.networkState);
    };
    const onPlaying  = () => {
      const a = getActive();
      console.log('[audio] playing/resumed @', a?.currentTime?.toFixed(2));
    };
    const elements = [audioARef.current, audioBRef.current].filter(Boolean);
    elements.forEach((el) => {
      el.addEventListener('play', onPlayState);
      el.addEventListener('pause', onPauseState);
      el.addEventListener('timeupdate', onTime);
      el.addEventListener('durationchange', onDurChange);
      el.addEventListener('waiting', onWaiting);
      el.addEventListener('stalled', onStalled);
      el.addEventListener('playing', onPlaying);
    });
    return () => {
      elements.forEach((el) => {
        el.removeEventListener('play', onPlayState);
        el.removeEventListener('pause', onPauseState);
        el.removeEventListener('timeupdate', onTime);
        el.removeEventListener('durationchange', onDurChange);
        el.removeEventListener('waiting', onWaiting);
        el.removeEventListener('stalled', onStalled);
        el.removeEventListener('playing', onPlaying);
      });
    };
  }, [activeAudio]);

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

  // Lyrics: 切歌时取消上一个未完成的 lyrics 请求，重置 state，按当前 track 触发新 fetch
  useEffect(() => {
    // 取消旧请求
    if (lyricsAbortRef.current) {
      lyricsAbortRef.current.abort();
      lyricsAbortRef.current = null;
    }
    const track = queue[idx];
    const isDjNow = !djPlayed && djAudioUrl;
    if (!track || isDjNow) {
      setLyrics(null);
      lyricsRef.current = null;
      setLyricsLoading(false);
      setCurrentLineIdx(-1);
      currentLineIdxRef.current = -1;
      return;
    }
    setLyrics(null);
    lyricsRef.current = null;
    setLyricsLoading(true);
    setCurrentLineIdx(-1);
    currentLineIdxRef.current = -1;
    const ctl = new AbortController();
    lyricsAbortRef.current = ctl;
    fetch(`${window.claudio.serverUrl}/api/lyric/${encodeURIComponent(track.song_id)}`, { signal: ctl.signal })
      .then((r) => r.ok ? r.json() : { hasLrc: false, lyrics: [] })
      .then((data) => {
        if (ctl.signal.aborted) return;
        const arr = data.hasLrc ? (data.lyrics || []) : [];
        setLyrics(arr);
        lyricsRef.current = arr;
        setLyricsLoading(false);
      })
      .catch((err) => {
        if (err?.name === 'AbortError') return;
        setLyrics([]);
        lyricsRef.current = [];
        setLyricsLoading(false);
      });
    return () => { ctl.abort(); };
  }, [idx, queue, djPlayed, djAudioUrl]);

  // 鼠标 spotlight：在 .player div 上设 --mx/--my，让 ::before pseudo 跟着画绿点
  useEffect(() => {
    const el = playerRef.current;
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

  // 音量：优先走 GainNode（Web Audio），回退到 audio.volume。
  useEffect(() => {
    const activeGain = getActiveGain();
    const inactiveGain = getInactiveGain();
    if (audioCtxRef.current && activeGain && inactiveGain) {
      activeGain.gain.value = volume;
      // Inactive gain is intentionally left alone here — a crossfade ramp
      // may already be in progress; overwriting it would break the fade.
    } else {
      const a = getActive();
      if (a) a.volume = volume;
    }
    localStorage.setItem('claudio:volume', String(volume));
  }, [volume, activeAudio]);

  useEffect(() => {
    const a = getActive();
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
      if (track) targetSrc = absoluteUrl(track.url);
    }
    if (!targetSrc) return;
    if (a.src === targetSrc) return;
    // 换曲/换 DJ 稿：取消上一首的待重试，重置重试计数。
    if (retryTimerRef.current) { clearTimeout(retryTimerRef.current); retryTimerRef.current = null; }
    retryCountRef.current = 0;
    a.src = targetSrc;
    a.currentTime = 0;
    a.load();
    // Ensure active GainNode is back at full target volume (in case a prior
    // crossfade ramp touched it) and wait for AudioContext.resume() before play()
    // so the opening words of a DJ intro aren't swallowed silently.
    const ctx = audioCtxRef.current;
    const activeGain = getActiveGain();
    if (ctx && activeGain) {
      try {
        activeGain.gain.cancelScheduledValues(ctx.currentTime);
        activeGain.gain.setValueAtTime(volume, ctx.currentTime);
      } catch { /* ignore */ }
    }
    const startPlay = () => {
      if (a.src !== targetSrc) return;
      a.play().catch((err) => console.warn('[player] play rejected:', err));
    };
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().then(startPlay, (err) => {
        console.warn('[player] audioCtx resume failed:', err);
        startPlay();
      });
    } else {
      startPlay();
    }
  }, [queue, idx, djAudioUrl, djPlayed, activeAudio]);

  // DJ mode: preload next track + schedule crossfade timer.
  useEffect(() => {
    // Cancel any pending fade when deps change (mode switch, track advance, new queue).
    if (fadeTimerRef.current) {
      clearInterval(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }
    if (mode !== 'dj') return;
    if (!djPlayed) return;
    const cur = queue[idx];
    const next = queue[idx + 1];
    if (!cur || !next) return;

    const a = getActive();
    if (!a) return;
    // Lazy-init Web Audio the first time DJ mode actually needs a crossfade.
    // This runs after the user has interacted (toggling mode = a user gesture),
    // so the AudioContext can be unsuspended.
    const ctx = ensureWebAudio();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch((err) => console.warn('[player] audioCtx resume failed:', err));
    }

    // Preload next into inactive element so it can start instantly at fade time.
    const inactive = getInactive();
    const nextSrc = absoluteUrl(next.url);
    if (inactive && nextSrc && inactive.src !== nextSrc) {
      inactive.src = nextSrc;
      inactive.load();
    }

    // Fade timing from track's outro markers (set by chat_route from rank server).
    const outroStartMs = Number(cur.outro_start_ms);
    const outroDurMs   = Number(cur.outro_duration_ms);
    const fadeDurMs    = Number.isFinite(outroDurMs) && outroDurMs >= 4_000
      ? Math.min(12_000, outroDurMs)
      : 6_000;

    // Poll for fade trigger every 250ms — Web Audio handles the ramp itself
    // once started, but we need to know WHEN to start.
    const tick = () => {
      if (!a || !Number.isFinite(a.duration)) return;
      const totalMs = a.duration * 1000;
      const fadeStartMs = Number.isFinite(outroStartMs) && outroStartMs > 0
        ? outroStartMs
        : Math.max(0, totalMs - 6_000);
      if (a.currentTime * 1000 >= fadeStartMs) {
        clearInterval(fadeTimerRef.current);
        fadeTimerRef.current = null;
        startCrossfade(fadeDurMs);
      }
    };
    fadeTimerRef.current = setInterval(tick, 250);
    return () => {
      if (fadeTimerRef.current) clearInterval(fadeTimerRef.current);
      fadeTimerRef.current = null;
      // If a fade was already in-flight and deps changed (user pressed next /
      // new queue / mode flip), cancel the pending swap+advance to avoid
      // double-bumping idx after the new effect already established the right state.
      if (swapTimeoutRef.current) {
        clearTimeout(swapTimeoutRef.current);
        swapTimeoutRef.current = null;
        crossfadingRef.current = false;
      }
    };
  }, [mode, idx, queue, djPlayed]);

  function startCrossfade(fadeDurMs) {
    const ctx = audioCtxRef.current;
    if (!ctx) return;
    const t0       = ctx.currentTime;
    const t1       = t0 + fadeDurMs / 1000;
    const fromGain = getActiveGain();
    const toGain   = getInactiveGain();
    const fromAudio = getActive();
    const toAudio  = getInactive();
    if (!fromGain || !toGain || !toAudio) return;

    fromGain.gain.cancelScheduledValues(t0);
    fromGain.gain.setValueAtTime(volume, t0);
    fromGain.gain.linearRampToValueAtTime(0, t1);

    toGain.gain.cancelScheduledValues(t0);
    toGain.gain.setValueAtTime(0, t0);
    toGain.gain.linearRampToValueAtTime(volume, t1);

    crossfadingRef.current = true;
    toAudio.play().catch((err) => console.warn('[player] crossfade play rejected:', err));

    if (swapTimeoutRef.current) clearTimeout(swapTimeoutRef.current);
    swapTimeoutRef.current = setTimeout(() => {
      swapTimeoutRef.current = null;
      crossfadingRef.current = false;
      try { fromAudio?.pause(); } catch { /* ignore */ }
      setActiveAudio((cur) => cur === 'A' ? 'B' : 'A');
      setIdx((i) => i + 1);
    }, fadeDurMs);
  }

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
      duration_total_ms: Math.round((getActive()?.duration || 0) * 1000) || null,
      source: 'chat_request',
    });
  }

  function onEnded() {
    const a = getActive();
    const played = a?.currentTime || 0;
    const total  = a?.duration   || 0;
    if (!djPlayed) {
      setDjPlayed(true);  // DJ 结束，下一个 effect 会播 queue[0]
      return;
    }
    // 抑制 crossfade 期间的虚假 ended：fade out 的 audio 元素以 gain=0 继续
    // 推进 currentTime，最终自然触发 'ended'。此时 startCrossfade 的 setTimeout
    // 才是 idx 推进的唯一权威——这里 advance 会让 idx 跳 2 + 打断淡入的 audioB。
    if (crossfadingRef.current) return;
    // 防守虚假 `ended`：只有 played 很接近 total 时才认为是真的播完。
    //   - played < 1s 覆盖 src 重赋 abort 的老情况
    //   - played < total - 1s 覆盖 CDN 流被截断、解码器在中途遇到 EOF
    // 两种都会被当成真 ended 导致 idx 误进位 + autoplay 替换队列，体感就是
    // "歌播一半，DJ 重播，跳回第一首"。
    if (total > 0 && played < total - 1) {
      console.warn('[player] ended prematurely; ignoring', {
        played: Math.round(played * 10) / 10,
        total:  Math.round(total  * 10) / 10,
      });
      return;
    }
    const track = queue[idx];
    if (track) {
      postEvent({
        song_id: track.song_id,
        action: 'finish',
        duration_played_ms: Math.round(played * 1000) || null,
        duration_total_ms:  Math.round(total  * 1000) || null,
        source: 'chat_request',
      });
    }
    if (idx + 1 < queue.length) {
      setIdx(idx + 1);
    } else if (queue.length > 0) {
      // 到队列末尾：请求 autoplay 续杯。不再用 fire-once 的 ref 锁死——如果
      // autoplay 失败，用户可以手动点 next 再触发一次（App 里的 inflight ref
      // 会去掉同一时刻的重复请求）。'end' = 节目自然过场，可以放 DJ 串场。
      onAutoplayRequest?.('end');
    }
  }

  function onError() {
    const a = getActive();
    if (!djPlayed) { setDjPlayed(true); return; }  // DJ 加载失败也跳过

    const track = queue[idx];
    const err   = a?.error;
    // err.code: 2=MEDIA_ERR_NETWORK, 4=MEDIA_ERR_SRC_NOT_SUPPORTED。
    // NCM CDN 偶发 502 会被浏览器映射成 code=4（响应不是合法音频流），
    // 同 URL 重试一两次通常就过。code=3(DECODE) 不重试，文件本身坏。
    const transient = err && (err.code === 2 || err.code === 4);

    if (transient && track && retryCountRef.current < 2) {
      const attempt = retryCountRef.current + 1;
      retryCountRef.current = attempt;
      const delay = attempt === 1 ? 600 : 1200;
      // 出错瞬间的进度——load() 会清零，重试成功后 seek 回去，避免"从头重播"。
      const savedTime = a?.currentTime || 0;
      console.warn(`[player] transient error (code=${err.code}) on "${track.name}" @ ${savedTime.toFixed(2)}s; retry #${attempt} in ${delay}ms`);
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      retryTimerRef.current = setTimeout(() => {
        retryTimerRef.current = null;
        const a2 = getActive();
        if (!a2) return;
        // 直接重置 src 触发重新拉流；load() 强制清掉上一次的 error 状态。
        // 等 metadata 到位后先 seek 再 play——避免"先从 0 播几帧再跳转"的瑕疵。
        a2.src = absoluteUrl(track.url);
        a2.load();
        const onMeta = () => {
          if (savedTime > 1) {
            try { a2.currentTime = savedTime; }
            catch (e) { console.warn('[player] seek-after-retry failed:', e); }
          }
          a2.play().catch((e) => console.warn('[player] retry play rejected:', e));
        };
        a2.addEventListener('loadedmetadata', onMeta, { once: true });
      }, delay);
      return;
    }

    console.warn(`[player] giving up after ${retryCountRef.current} retries; advancing`);
    retryCountRef.current = 0;
    if (idx + 1 < queue.length) {
      setIdx(idx + 1);
    } else if (queue.length > 0) {
      // 队尾失败也要拿新队列——否则 NCM URL 过期后就静默停了。'error' 让 App
      // 把这次续杯的 DJ 稿丢掉，避免"歌中断 → DJ 又响 → 歌重播"的体验。
      onAutoplayRequest?.('error');
    }
  }

  function togglePlay() {
    const a = getActive();
    if (!a) return;
    // 不在这里调用 ensureWebAudio —— Chromium 在 createMediaElementSource 之后
    // 重赋 audio.src 会导致 source 跟新音频流断开，第二首歌静音。
    // Listen 模式保持走原生 audio.volume 路径；Web Audio 只在 DJ crossfade
    // 时才 lazy 初始化（同一 audio 元素只赋一次 src）。
    // 代价：Listen 模式下 VU 只能 CSS 装饰跳，进 DJ 模式后才接 AnalyserNode。
    const ctx = audioCtxRef.current;
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch((err) => console.warn('[player] audioCtx resume failed:', err));
    }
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

  function jumpTo(targetIdx) {
    if (!djPlayed || targetIdx === idx) return;
    const track = queue[idx];
    if (track) {
      const a = getActive();
      postEvent({
        song_id: track.song_id,
        action: 'skip',
        duration_played_ms: Math.round((a?.currentTime || 0) * 1000),
        duration_total_ms:  Math.round((a?.duration   || 0) * 1000) || null,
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
      const a = getActive();
      postEvent({
        song_id: track.song_id,
        action: 'skip',
        duration_played_ms: Math.round((a?.currentTime || 0) * 1000),
        duration_total_ms:  Math.round((a?.duration   || 0) * 1000) || null,
        source: 'chat_request',
      });
    }
    if (idx + 1 < queue.length) {
      setIdx(idx + 1);
    } else if (queue.length > 0) {
      onAutoplayRequest?.('end');  // 用户主动续杯，等同节目自然过场，可带 DJ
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

  // 把当前应该展示的歌词文字（或 null）推给 App
  useEffect(() => {
    if (!onLyricsLineChange) return;
    const track = queue[idx];
    const hasTrack = !!track;
    const isDjNow = !djPlayed && djAudioUrl;
    let text;
    if (!hasTrack) text = null;
    else if (isDjNow) text = 'Claudio speaking…';
    else if (lyricsLoading) text = 'loading...';
    else if (lyrics === null) text = null;
    else if (lyrics.length === 0) text = '[本曲无歌词]';
    else if (currentLineIdx < 0) text = lyrics[0]?.text || '...';
    else text = lyrics[currentLineIdx]?.text || '...';
    onLyricsLineChange(text);
  }, [queue, idx, djPlayed, djAudioUrl, lyricsLoading, lyrics, currentLineIdx, onLyricsLineChange]);

  const current = queue[idx];
  const isDj = !djPlayed && djAudioUrl;
  const activeAnalyser = activeAudio === 'A' ? analyserARef.current : analyserBRef.current;

  return (
    <div className="player" ref={playerRef}>
      <div className="player-top">
        <span className="brand">CLAUDIO · CH 01</span>
        <div className="player-top-right">
          <span className="player-top-mode">{mode === 'dj' ? 'DJ MODE' : 'LISTEN MODE'}</span>
          <button
            type="button"
            className={`win-icon ${pinned ? 'on' : ''}`}
            title={pinned ? 'unpin' : 'pin on top'}
            onClick={onTogglePin}
          >{'⇧︎'}</button>
          <button
            type="button"
            className="win-icon"
            title="minimize"
            onClick={onMinimize}
          >{'─'}</button>
        </div>
      </div>

      <div className="player-hero">
        {mode === 'dj'
          ? <CharmanderDeck
              isPlaying={isPlaying}
              bpm={(queue[idx]?.bpm && queue[idx].bpm > 0) ? queue[idx].bpm : null}
              isDjSpeaking={!djPlayed && !!djAudioUrl}
            />
          : <ClockHero isPlaying={isPlaying} />
        }
      </div>

      <div className="player-divider"></div>

      <TrackMeta track={current} isDj={isDj} analyser={activeAnalyser} isPlaying={isPlaying} />
      <TrackData track={isDj ? null : current} />

      <audio
        ref={audioARef}
        crossOrigin="anonymous"
        onPlay={activeAudio === 'A' ? onPlay : undefined}
        onEnded={activeAudio === 'A' ? onEnded : undefined}
        onError={activeAudio === 'A' ? onError : undefined}
        style={{ display: 'none' }}
      />
      <audio
        ref={audioBRef}
        crossOrigin="anonymous"
        onPlay={activeAudio === 'B' ? onPlay : undefined}
        onEnded={activeAudio === 'B' ? onEnded : undefined}
        onError={activeAudio === 'B' ? onError : undefined}
        style={{ display: 'none' }}
      />

      {(current || isDj) && (
        <>
          {/* DJ Mode hands timing + track selection to the DJ — no seek bar,
              no prev/next/LIST. Listen Mode keeps the full transport. */}
          {mode !== 'dj' && (
            <ProgressBar
              current={progress.current}
              total={progress.total}
              onSeek={(t) => {
                const a = getActive();
                if (a) a.currentTime = t;
              }}
            />
          )}

          <div className="player-controls">
            <div className="ctrls-left">
              {mode !== 'dj' && (
                <button
                  className="ctrl-icon"
                  title="previous"
                  onClick={prevTrack}
                  disabled={isDj || idx === 0}
                >{'⏮︎'}</button>
              )}
              <button
                className="ctrl-icon ctrl-icon-play"
                title={isPlaying ? 'pause' : 'play'}
                onClick={togglePlay}
              >{isPlaying ? '⏸︎' : '▶︎'}</button>
              {mode !== 'dj' && (
                <button
                  className="ctrl-icon"
                  title="next"
                  onClick={nextTrack}
                  disabled={isDj}
                >{'⏭︎'}</button>
              )}
              <button
                className={`ctrl-icon ctrl-heart ${hearted ? 'on' : ''}`}
                title={hearted ? 'unheart' : 'heart this'}
                onClick={toggleHeart}
                disabled={isDj || !current}
              >{hearted ? '♥︎' : '♡︎'}</button>
              {mode !== 'dj' && (
                <button
                  className={`ctrl-list ${showQueue ? 'active' : ''}`}
                  title={showQueue ? 'hide upcoming' : 'show upcoming'}
                  onClick={() => setShowQueue((v) => !v)}
                  disabled={isDj || queue.length <= idx + 1}
                >LIST</button>
              )}
            </div>
            <div className="ctrls-right">
              <span className="vol-label">VOL</span>
              <input
                type="range" min="0" max="1" step="0.01"
                value={volume}
                onChange={(e) => setVolume(parseFloat(e.target.value))}
                className="vol-slider"
                title={`volume ${Math.round(volume * 100)}%`}
              />
            </div>
          </div>

          {mode !== 'dj' && !isDj && queue.length > idx + 1 && (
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

      <div className="player-foot">
        <span>● CONNECTED</span>
        <LyricsToggle
          open={lyricsOpen}
          onToggle={onToggleLyrics}
          disabled={!current || isDj}
        />
      </div>
    </div>
  );
}
