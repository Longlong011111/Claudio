import React from 'react';
import { formatRelative } from '../../utils/relativeTime.js';
import charmanderUrl from '../../assets/avatar-charmander.jpg';
import userUrl from '../../assets/avatar-user.jpg';

const LABELS = {
  assistant: 'CLAUDIO',
  user: 'longlong',
};

function Headphones() {
  // 收窄 + 上移 + 缩小：cup 落在 Charmander 头的两侧（不是脸颊），耳机更小不抢戏
  return (
    <svg className="headphones" viewBox="0 0 100 100" preserveAspectRatio="none">
      <path d="M 32 24 Q 50 10 68 24" stroke="#0a0a0a" strokeWidth="2.5" fill="none" strokeLinecap="round" />
      <ellipse cx="30" cy="30" rx="5" ry="7" fill="#1a1a1a" stroke="#0a0a0a" strokeWidth="1" />
      <circle cx="30" cy="30" r="1.5" fill="#4ade80" />
      <ellipse cx="70" cy="30" rx="5" ry="7" fill="#1a1a1a" stroke="#0a0a0a" strokeWidth="1" />
      <circle cx="70" cy="30" r="1.5" fill="#4ade80" />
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
