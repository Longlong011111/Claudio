import React from 'react';

// 圆形白底像素风小龙——用户头像（发消息时显示在左侧）。
// 纯 rect + crispEdges，避免抗锯齿让像素感丢失。
export default function Charmander({ size = 22, className = '' }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      xmlns="http://www.w3.org/2000/svg"
      shapeRendering="crispEdges"
      className={className}
      style={{ verticalAlign: 'middle', flexShrink: 0, display: 'inline-block' }}
      aria-label="user"
    >
      {/* White round background */}
      <circle cx="16" cy="16" r="15" fill="#ffffff" stroke="#0cff7f44" strokeWidth="1" />

      {/* Small horns */}
      <rect x="10" y="7"  width="2" height="3" fill="#ff7a1a" />
      <rect x="20" y="7"  width="2" height="3" fill="#ff7a1a" />

      {/* Head main block */}
      <rect x="9"  y="10" width="14" height="11" fill="#ff7a1a" />
      {/* Head rounded corners (fake rounding with extra rects) */}
      <rect x="8"  y="11" width="1"  height="9"  fill="#ff7a1a" />
      <rect x="23" y="11" width="1"  height="9"  fill="#ff7a1a" />

      {/* Darker outline on top */}
      <rect x="9"  y="10" width="14" height="1"  fill="#c94e00" />

      {/* Belly patch */}
      <rect x="11" y="16" width="10" height="5"  fill="#ffd28c" />

      {/* Eyes (big cute black + white highlight) */}
      <rect x="11" y="13" width="3"  height="3"  fill="#0a0a0a" />
      <rect x="18" y="13" width="3"  height="3"  fill="#0a0a0a" />
      <rect x="12" y="13" width="1"  height="1"  fill="#ffffff" />
      <rect x="19" y="13" width="1"  height="1"  fill="#ffffff" />

      {/* Nostrils */}
      <rect x="13" y="19" width="1"  height="1"  fill="#8a3600" />
      <rect x="18" y="19" width="1"  height="1"  fill="#8a3600" />

      {/* Tiny smile */}
      <rect x="14" y="20" width="4"  height="1"  fill="#8a3600" />

      {/* Little flame accent (top-right, hints at dragon nature) */}
      <rect x="24" y="9"  width="1"  height="2"  fill="#ffcc00" />
      <rect x="25" y="10" width="1"  height="2"  fill="#ff6a00" />
    </svg>
  );
}
