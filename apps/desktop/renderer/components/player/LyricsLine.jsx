import React, { useRef, useEffect, useState } from 'react';

export default function LyricsLine({ text }) {
  const trackRef = useRef(null);
  const innerRef = useRef(null);
  const [overflowPx, setOverflowPx] = useState(0);

  useEffect(() => {
    if (!trackRef.current || !innerRef.current) return;
    const trackW = trackRef.current.clientWidth;
    const innerW = innerRef.current.scrollWidth;
    setOverflowPx(innerW > trackW ? innerW - trackW : 0);
  }, [text]);

  if (text == null) return null;

  const isMarquee = overflowPx > 0;
  const style = isMarquee
    ? { '--marquee-distance': `${overflowPx + 32}px`, '--marquee-duration': `${(overflowPx + 32) / 30}s` }
    : undefined;

  return (
    <div className="lyrics-line" key={text /* trigger fade on text change */}>
      <div className="lyrics-track" ref={trackRef}>
        <div className={`lyrics-inner ${isMarquee ? 'marquee' : ''}`} ref={innerRef} style={style}>
          {text}
        </div>
      </div>
    </div>
  );
}
