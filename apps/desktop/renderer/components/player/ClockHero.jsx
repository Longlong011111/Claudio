// apps/desktop/renderer/components/player/ClockHero.jsx
import React, { useEffect, useState } from 'react';

function pad2(n) { return String(n).padStart(2, '0'); }

function formatDate(d) {
  const weekday = d.toLocaleDateString('en-GB', { weekday: 'long' }).toUpperCase();
  const day = pad2(d.getDate());
  const month = d.toLocaleDateString('en-GB', { month: 'short' }).toUpperCase();
  const year = d.getFullYear();
  return `${weekday} · ${day}-${month}-${year}`;
}

export default function ClockHero({ isPlaying }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  return (
    <div className="clock-hero">
      <div className="clock-digits">
        {pad2(now.getHours())}
        <span className="clock-colon">:</span>
        {pad2(now.getMinutes())}
      </div>
      <div className="clock-date">{formatDate(now)}</div>
      <div className={`clock-onair ${isPlaying ? 'live' : 'idle'}`}>
        <span className="dot"></span>ON AIR
      </div>
    </div>
  );
}
