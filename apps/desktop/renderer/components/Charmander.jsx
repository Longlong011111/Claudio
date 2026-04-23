import React from 'react';

// 简化像素卡通风小火龙头像。非 Nintendo 原版，自己画，避免版权；保留橙身+火焰尾标志性元素。
export default function Charmander({ size = 28 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      xmlns="http://www.w3.org/2000/svg"
      style={{ verticalAlign: 'middle', flexShrink: 0 }}
      aria-label="Claudio"
    >
      {/* Tail */}
      <path d="M48,38 Q56,32 58,24" stroke="#ff8c1a" strokeWidth="5" strokeLinecap="round" fill="none"/>
      {/* Flame (outer + inner) */}
      <path d="M53,20 Q58,22 61,15 Q63,24 57,30 Q52,26 53,20Z" fill="#ffcc00"/>
      <path d="M55,22 Q58,23 60,18 Q61,24 57,28 Q54,25 55,22Z" fill="#ff6a00"/>
      {/* Body */}
      <ellipse cx="28" cy="44" rx="15" ry="13" fill="#ff8c1a"/>
      <ellipse cx="28" cy="48" rx="9" ry="8" fill="#ffd28c"/>
      {/* Head */}
      <ellipse cx="28" cy="24" rx="16" ry="14" fill="#ff8c1a"/>
      {/* Eyes */}
      <circle cx="22" cy="22" r="2.6" fill="#0a0a0a"/>
      <circle cx="34" cy="22" r="2.6" fill="#0a0a0a"/>
      <circle cx="23" cy="21" r="0.9" fill="#fff"/>
      <circle cx="35" cy="21" r="0.9" fill="#fff"/>
      {/* Smile */}
      <path d="M22,28 Q28,32 34,28" stroke="#8a3600" strokeWidth="1.3" fill="none" strokeLinecap="round"/>
      {/* Feet */}
      <ellipse cx="20" cy="56" rx="5" ry="3" fill="#ff8c1a"/>
      <ellipse cx="36" cy="56" rx="5" ry="3" fill="#ff8c1a"/>
      {/* Arms */}
      <ellipse cx="13" cy="40" rx="4" ry="3" fill="#ff8c1a" transform="rotate(-25 13 40)"/>
      <ellipse cx="43" cy="40" rx="4" ry="3" fill="#ff8c1a" transform="rotate(25 43 40)"/>
    </svg>
  );
}
