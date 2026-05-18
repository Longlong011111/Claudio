import React from 'react';
import { formatRelative } from '../../utils/relativeTime.js';
import charmanderUrl from '../../assets/avatar-charmander.jpg';
import userUrl from '../../assets/avatar-user.jpg';

const LABELS = {
  assistant: 'CLAUDIO',
  user: 'longlong',
};

function Headphones() {
  // 黑色头戴 + 绿色 LED；线条比 mockup 细一档（stroke 3 vs 5），跟原图笔触更协调
  return (
    <svg className="headphones" viewBox="0 0 100 100" preserveAspectRatio="none">
      <path d="M 28 30 Q 50 12 72 30" stroke="#0a0a0a" strokeWidth="3" fill="none" strokeLinecap="round" />
      <ellipse cx="26" cy="36" rx="7" ry="9" fill="#1a1a1a" stroke="#0a0a0a" strokeWidth="1.2" />
      <circle cx="26" cy="36" r="2" fill="#4ade80" />
      <ellipse cx="74" cy="36" rx="7" ry="9" fill="#1a1a1a" stroke="#0a0a0a" strokeWidth="1.2" />
      <circle cx="74" cy="36" r="2" fill="#4ade80" />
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
