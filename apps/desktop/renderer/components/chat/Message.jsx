import React from 'react';
import { formatRelative } from '../../utils/relativeTime.js';
import charmanderUrl from '../../assets/avatar-charmander.jpg';
import userUrl from '../../assets/avatar-user.jpg';

const LABELS = {
  assistant: 'CLAUDIO',
  user: 'longlong',
};

function Headphones() {
  // cup 落在脸颊位置（眼睛下方水平线附近），整体仍比初版小
  return (
    <svg className="headphones" viewBox="0 0 100 100" preserveAspectRatio="none">
      <path d="M 30 36 Q 50 18 70 36" stroke="#0a0a0a" strokeWidth="2.5" fill="none" strokeLinecap="round" />
      <ellipse cx="28" cy="44" rx="5" ry="7" fill="#1a1a1a" stroke="#0a0a0a" strokeWidth="1" />
      <circle cx="28" cy="44" r="1.5" fill="#4ade80" />
      <ellipse cx="72" cy="44" rx="5" ry="7" fill="#1a1a1a" stroke="#0a0a0a" strokeWidth="1" />
      <circle cx="72" cy="44" r="1.5" fill="#4ade80" />
    </svg>
  );
}

export default function Message({ role, text, ts, now }) {
  if (role === 'system') {
    return <div className="msg-system">{text}</div>;
  }

  const isDj = role === 'assistant';
  const avatarUrl = isDj ? charmanderUrl : userUrl;
  const fallbackChar = isDj ? '🔥' : '👤';

  const avatar = (
    <div className="msg-avatar">
      <span className="msg-avatar-fallback" aria-hidden="true">{fallbackChar}</span>
      <img
        src={avatarUrl}
        alt={isDj ? 'Claudio' : 'you'}
        onError={(e) => { e.currentTarget.style.display = 'none'; }}
      />
      {isDj && <Headphones />}
    </div>
  );

  const tsText = Number.isFinite(ts) ? formatRelative(ts, now) : null;

  return (
    <div className={`msg msg-${role}`}>
      {isDj && avatar}
      <div className="msg-body">
        <div className="msg-label">{LABELS[role]}</div>
        <div className="msg-bubble">{text}</div>
        {tsText && <div className="msg-ts">{tsText}</div>}
      </div>
      {!isDj && avatar}
    </div>
  );
}
