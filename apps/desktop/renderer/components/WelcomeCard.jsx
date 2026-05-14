import React, { useEffect, useRef, useState } from 'react';

const GENRE_TAGS = [
  'BULLY',
  'Kanye',
  'Arfo',
  'R&B',
  'JAZZ-HIPHOP',
  'NEO-CLASSICAL',
  'AMBIENT 白噪音',
  '90S 华语',
];

/**
 * Welcome modal shown on every launch.
 * Renders profile card; clicking a mode button calls onModeSelect and dismisses.
 *
 * Props:
 *   listenerCount — number, displayed under LISTENER stat
 *   onModeSelect(next) — called with 'dj' or 'listen'
 */
export default function WelcomeCard({ listenerCount, onModeSelect }) {
  const cardRef = useRef(null);
  const [now, setNow] = useState(new Date());

  // Tick the clock every 30s — only HH:MM is shown.
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  // Mouse-follow spotlight: update CSS vars on the card on mousemove.
  useEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const onMove = (e) => {
      const r = card.getBoundingClientRect();
      card.style.setProperty('--mx', (e.clientX - r.left) + 'px');
      card.style.setProperty('--my', (e.clientY - r.top) + 'px');
    };
    const onLeave = () => {
      card.style.setProperty('--mx', '-200px');
      card.style.setProperty('--my', '-200px');
    };
    card.addEventListener('mousemove', onMove);
    card.addEventListener('mouseleave', onLeave);
    return () => {
      card.removeEventListener('mousemove', onMove);
      card.removeEventListener('mouseleave', onLeave);
    };
  }, []);

  const hhmm =
    String(now.getHours()).padStart(2, '0') + ':' +
    String(now.getMinutes()).padStart(2, '0');

  return (
    <div className="welcome-overlay">
      <div className="welcome-bg-clock" aria-hidden="true">{hhmm}</div>

      <div className="welcome-card" ref={cardRef}>
        <div className="welcome-title-row">
          <div className="welcome-avatar">
            <svg viewBox="0 0 32 32" shapeRendering="crispEdges" aria-label="Claudio">
              {/* Horns */}
              <rect x="10" y="7"  width="2" height="3" fill="#ff7a1a" />
              <rect x="20" y="7"  width="2" height="3" fill="#ff7a1a" />
              {/* Head */}
              <rect x="9"  y="10" width="14" height="11" fill="#ff7a1a" />
              <rect x="8"  y="11" width="1"  height="9"  fill="#ff7a1a" />
              <rect x="23" y="11" width="1"  height="9"  fill="#ff7a1a" />
              <rect x="9"  y="10" width="14" height="1"  fill="#c94e00" />
              {/* Belly */}
              <rect x="11" y="16" width="10" height="5"  fill="#ffd28c" />
              {/* Eyes */}
              <rect x="11" y="13" width="3"  height="3"  fill="#0a0a0a" />
              <rect x="18" y="13" width="3"  height="3"  fill="#0a0a0a" />
              <rect x="12" y="13" width="1"  height="1"  fill="#ffffff" />
              <rect x="19" y="13" width="1"  height="1"  fill="#ffffff" />
              {/* Smile + nostrils */}
              <rect x="13" y="19" width="1"  height="1"  fill="#8a3600" />
              <rect x="18" y="19" width="1"  height="1"  fill="#8a3600" />
              <rect x="14" y="20" width="4"  height="1"  fill="#8a3600" />
              {/* Flame accent */}
              <rect x="24" y="9"  width="1" height="2" fill="#ffcc00" />
              <rect x="25" y="10" width="1" height="2" fill="#ff6a00" />
            </svg>
          </div>
          <div className="welcome-brand">
            <h1>Claudio</h1>
            <div className="welcome-tagline">
              <span className="welcome-on-air-dot"></span>一开机我就打碟
            </div>
          </div>
        </div>

        <div className="welcome-bio-row">
          <div className="welcome-bio-text">
            <p>longlong 的私人 dj，会打碟的 taste.md 🎧</p>
            <p>Your mood is my prompt.</p>
            <p>I hate algorithm. I have taste.</p>
          </div>
          <div className="welcome-dj-station">
            <svg className="welcome-dj-svg" viewBox="0 0 44 44" shapeRendering="crispEdges" aria-label="DJ Charmander">
              <g className="welcome-dj-sway">
                {/* Vinyl turntable */}
                <g className="welcome-dj-vinyl">
                  <rect x="14" y="34" width="16" height="2" fill="#0a0a0a" />
                  <rect x="12" y="35" width="20" height="3" fill="#0a0a0a" />
                  <rect x="14" y="38" width="16" height="2" fill="#0a0a0a" />
                  <rect x="15" y="36" width="14" height="1" fill="#222" />
                  <rect x="21" y="36" width="2"  height="2" fill="#ff3a3a" />
                </g>
                {/* Horns */}
                <rect x="14" y="4"  width="2" height="3" fill="#ff7a1a" />
                <rect x="24" y="4"  width="2" height="3" fill="#ff7a1a" />
                {/* Head */}
                <rect x="13" y="7"  width="14" height="11" fill="#ff7a1a" />
                <rect x="12" y="8"  width="1"  height="9"  fill="#ff7a1a" />
                <rect x="27" y="8"  width="1"  height="9"  fill="#ff7a1a" />
                <rect x="13" y="7"  width="14" height="1"  fill="#c94e00" />
                {/* Belly */}
                <rect x="15" y="13" width="10" height="5"  fill="#ffd28c" />
                {/* Eyes */}
                <rect x="15" y="10" width="3"  height="3"  fill="#0a0a0a" />
                <rect x="22" y="10" width="3"  height="3"  fill="#0a0a0a" />
                <rect x="16" y="10" width="1"  height="1"  fill="#ffffff" />
                <rect x="23" y="10" width="1"  height="1"  fill="#ffffff" />
                {/* Nostrils + smile */}
                <rect x="17" y="16" width="1"  height="1"  fill="#8a3600" />
                <rect x="22" y="16" width="1"  height="1"  fill="#8a3600" />
                <rect x="18" y="17" width="4"  height="1"  fill="#8a3600" />
                {/* Headphones band */}
                <rect x="12" y="3"  width="16" height="1"  fill="#1a1a1a" />
                <rect x="11" y="4"  width="2"  height="2"  fill="#1a1a1a" />
                <rect x="27" y="4"  width="2"  height="2"  fill="#1a1a1a" />
                {/* Ear cups */}
                <rect x="10" y="6"  width="3"  height="4"  fill="#5ce29a" />
                <rect x="27" y="6"  width="3"  height="4"  fill="#5ce29a" />
                <rect x="11" y="7"  width="1"  height="2"  fill="#2a8a4d" />
                <rect x="28" y="7"  width="1"  height="2"  fill="#2a8a4d" />
                {/* Body torso */}
                <rect x="15" y="19" width="10" height="6"  fill="#ff7a1a" />
                <rect x="16" y="20" width="8"  height="4"  fill="#ffd28c" />
                <rect x="15" y="19" width="10" height="1"  fill="#c94e00" />
                {/* Static left arm */}
                <rect x="11" y="22" width="4"  height="2"  fill="#ff7a1a" />
                <rect x="10" y="23" width="4"  height="3"  fill="#ff7a1a" />
                {/* Scratching right arm — animated */}
                <g className="welcome-dj-hand">
                  <rect x="25" y="22" width="4"  height="2"  fill="#ff7a1a" />
                  <rect x="28" y="23" width="4"  height="6"  fill="#ff7a1a" />
                  <rect x="29" y="29" width="3"  height="3"  fill="#ffd28c" />
                </g>
                {/* Flame */}
                <g className="welcome-flame">
                  <rect x="28" y="1" width="1" height="2" fill="#ffcc00" />
                  <rect x="29" y="2" width="1" height="2" fill="#ff6a00" />
                  <rect x="28" y="3" width="2" height="1" fill="#ffaa00" />
                </g>
              </g>
            </svg>
          </div>
        </div>

        <div className="welcome-stats-row">
          <div className="welcome-stat">
            <div className="welcome-stat-label">ON AIR</div>
            <div className="welcome-stat-value">24/7</div>
          </div>
          <div className="welcome-stat">
            <div className="welcome-stat-label">GENRES</div>
            <div className="welcome-stat-value">∞</div>
          </div>
          <div className="welcome-stat">
            <div className="welcome-stat-label">LISTENER</div>
            <div className="welcome-stat-value welcome-stat-dynamic">{listenerCount}</div>
          </div>
        </div>

        <div className="welcome-genre-row">
          {GENRE_TAGS.map((tag) => (
            <span key={tag} className="welcome-tag">{tag}</span>
          ))}
        </div>

        <div className="welcome-modes">
          <button
            className="welcome-mode-btn"
            onClick={() => onModeSelect('dj')}
            type="button"
          >
            <div className="welcome-mode-label">DJ Mode</div>
            <div className="welcome-mode-sub">BPM-matched, crossfade</div>
          </button>
          <button
            className="welcome-mode-btn"
            onClick={() => onModeSelect('listen')}
            type="button"
          >
            <div className="welcome-mode-label">Listen Mode</div>
            <div className="welcome-mode-sub">full tracks</div>
          </button>
        </div>

        <div className="welcome-attribution">CLAUDE × LONGLONG</div>
      </div>
    </div>
  );
}
