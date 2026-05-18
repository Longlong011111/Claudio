// apps/desktop/renderer/components/player/Vu.jsx
import React, { useEffect, useRef } from 'react';

/**
 * 真 VU：从 AnalyserNode.getByteFrequencyData 分 3 段映射为 3 根柱高。
 * Analyser 不可用或暂停时：CSS keyframe 装饰兜底（在 styles.css 已定义）。
 */
export default function Vu({ analyser, isPlaying }) {
  const aRef = useRef(null);
  const bRef = useRef(null);
  const cRef = useRef(null);
  const rafRef = useRef(0);

  useEffect(() => {
    if (!analyser || !isPlaying) return;
    const buf = new Uint8Array(analyser.frequencyBinCount); // 64
    function tick() {
      analyser.getByteFrequencyData(buf);
      // 分 3 段：低（0..7）/ 中（8..23）/ 高（24..63）
      const low  = sliceMax(buf, 0, 8);
      const mid  = sliceMax(buf, 8, 24);
      const hi   = sliceMax(buf, 24, 64);
      // 0..255 → 5..24px
      if (aRef.current) aRef.current.style.height = `${5 + (low  / 255) * 19}px`;
      if (bRef.current) bRef.current.style.height = `${5 + (mid  / 255) * 19}px`;
      if (cRef.current) cRef.current.style.height = `${5 + (hi   / 255) * 19}px`;
      rafRef.current = requestAnimationFrame(tick);
    }
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [analyser, isPlaying]);

  // 没有 analyser 时退化为纯装饰（class 不带 .live → 走 CSS keyframe）
  const live = !!analyser && isPlaying;
  return (
    <div className={`tm-vu ${live ? 'live' : ''}`} aria-hidden="true">
      <span ref={aRef}></span>
      <span ref={bRef}></span>
      <span ref={cRef}></span>
    </div>
  );
}

function sliceMax(buf, from, to) {
  let m = 0;
  for (let i = from; i < to; i++) if (buf[i] > m) m = buf[i];
  return m;
}
