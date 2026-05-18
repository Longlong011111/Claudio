import React from 'react';
import { formatRelative } from '../../utils/relativeTime.js';
import charmanderUrl from '../../assets/avatar-charmander.jpg';
import userUrl from '../../assets/avatar-user.jpg';

const LABELS = {
  assistant: 'CLAUDIO',
  user: 'longlong',
};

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
