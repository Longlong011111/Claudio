import React from 'react';

/**
 * Pure-presentational DJ Charmander pixel-art figure.
 *
 * No vinyl/turntable here — the vinyl lives as an HTML div in CharmanderDeck
 * (CSS 3D transforms on SVG <g> are unreliable in Chromium; verified during
 * the V2.6 brainstorm).
 *
 * Animations are class-driven: c-sway (whole figure rock), c-hand (right arm
 * scratch), c-flame (tail flicker). Classes are defined in styles.css alongside
 * the rest of .charmander-deck / .cd-* rules.
 */
export default function CharmanderSvg({ width = 180, height = 180 }) {
  return (
    <svg
      className="charmander-svg"
      viewBox="0 0 44 44"
      width={width}
      height={height}
      shapeRendering="crispEdges"
      aria-label="DJ Charmander"
    >
      <g className="c-sway">
        {/* Horns */}
        <rect x="14" y="4" width="2" height="3" fill="#ff7a1a" />
        <rect x="24" y="4" width="2" height="3" fill="#ff7a1a" />
        {/* Head */}
        <rect x="13" y="7" width="14" height="11" fill="#ff7a1a" />
        <rect x="12" y="8" width="1" height="9" fill="#ff7a1a" />
        <rect x="27" y="8" width="1" height="9" fill="#ff7a1a" />
        <rect x="13" y="7" width="14" height="1" fill="#c94e00" />
        {/* Belly */}
        <rect x="15" y="13" width="10" height="5" fill="#ffd28c" />
        {/* Eyes */}
        <rect x="15" y="10" width="3" height="3" fill="#0a0a0a" />
        <rect x="22" y="10" width="3" height="3" fill="#0a0a0a" />
        <rect x="16" y="10" width="1" height="1" fill="#ffffff" />
        <rect x="23" y="10" width="1" height="1" fill="#ffffff" />
        {/* Nostrils + smile */}
        <rect x="17" y="16" width="1" height="1" fill="#8a3600" />
        <rect x="22" y="16" width="1" height="1" fill="#8a3600" />
        <rect x="18" y="17" width="4" height="1" fill="#8a3600" />
        {/* Headphones band */}
        <rect x="12" y="3" width="16" height="1" fill="#1a1a1a" />
        <rect x="11" y="4" width="2" height="2" fill="#1a1a1a" />
        <rect x="27" y="4" width="2" height="2" fill="#1a1a1a" />
        {/* Ear cups */}
        <rect x="10" y="6" width="3" height="4" fill="#5ce29a" />
        <rect x="27" y="6" width="3" height="4" fill="#5ce29a" />
        <rect x="11" y="7" width="1" height="2" fill="#2a8a4d" />
        <rect x="28" y="7" width="1" height="2" fill="#2a8a4d" />
        {/* Body torso */}
        <rect x="15" y="19" width="10" height="6" fill="#ff7a1a" />
        <rect x="16" y="20" width="8" height="4" fill="#ffd28c" />
        <rect x="15" y="19" width="10" height="1" fill="#c94e00" />
        {/* Static left arm */}
        <rect x="11" y="22" width="4" height="2" fill="#ff7a1a" />
        <rect x="10" y="23" width="4" height="3" fill="#ff7a1a" />
        {/* Scratching right arm — animated */}
        <g className="c-hand">
          <rect x="25" y="22" width="4" height="2" fill="#ff7a1a" />
          <rect x="28" y="23" width="4" height="6" fill="#ff7a1a" />
          <rect x="29" y="29" width="3" height="3" fill="#ffd28c" />
        </g>
        {/* Flame accent */}
        <g className="c-flame">
          <rect x="28" y="1" width="1" height="2" fill="#ffcc00" />
          <rect x="29" y="2" width="1" height="2" fill="#ff6a00" />
          <rect x="28" y="3" width="2" height="1" fill="#ffaa00" />
        </g>
      </g>
    </svg>
  );
}
