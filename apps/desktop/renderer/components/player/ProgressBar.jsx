import React, { useRef, useState, useEffect } from 'react';

function fmtTime(s) {
  if (!Number.isFinite(s)) return '0:00';
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, '0')}`;
}

// 纯函数：从鼠标 clientX 和 bar rect 算出 0-1 比例（clamp）
export function fracFromMouseX(clientX, rect) {
  if (!rect || rect.width <= 0) return 0;
  return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
}

export default function ProgressBar({ current, total, onSeek }) {
  const barRef = useRef(null);
  const [dragFrac, setDragFrac] = useState(null);  // null = 非拖动态
  const [hoverInfo, setHoverInfo] = useState(null); // { x, time } | null
  const dragging = dragFrac !== null;

  // 拖动中：监听 window mousemove/mouseup（避免离开 bar 时丢事件）
  useEffect(() => {
    if (!dragging) return;
    function onMove(e) {
      const rect = barRef.current?.getBoundingClientRect();
      setDragFrac(fracFromMouseX(e.clientX, rect));
    }
    function onUp(e) {
      const rect = barRef.current?.getBoundingClientRect();
      const frac = fracFromMouseX(e.clientX, rect);
      setDragFrac(null);
      if (Number.isFinite(total) && total > 0) {
        // 防止拖到末尾立刻触发 ended
        const target = Math.max(0, Math.min(total - 0.5, frac * total));
        onSeek?.(target);
      }
    }
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [dragging, total, onSeek]);

  const enabled = Number.isFinite(total) && total > 0;
  const fillFrac = dragging
    ? dragFrac
    : (enabled ? current / total : 0);

  function onMouseDown(e) {
    if (!enabled) return;
    const rect = e.currentTarget.getBoundingClientRect();
    setDragFrac(fracFromMouseX(e.clientX, rect));
  }

  function onMouseMove(e) {
    if (!enabled || dragging) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const frac = fracFromMouseX(e.clientX, rect);
    setHoverInfo({ x: frac * rect.width, time: fmtTime(frac * total) });
  }

  function onMouseLeave() { setHoverInfo(null); }

  return (
    <div className="progress-row">
      <span className="time">{fmtTime(dragging ? dragFrac * total : current)}</span>
      <div
        ref={barRef}
        className={`progress-bar ${enabled ? '' : 'disabled'}`}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseLeave={onMouseLeave}
      >
        <div className="progress-fill" style={{ width: `${fillFrac * 100}%` }} />
        <div className="progress-knob" style={{ left: `${fillFrac * 100}%` }} />
        {hoverInfo && (
          <div className="progress-tooltip" style={{ left: hoverInfo.x }}>{hoverInfo.time}</div>
        )}
      </div>
      <span className="time">{fmtTime(total)}</span>
    </div>
  );
}
