// apps/desktop/renderer/utils/relativeTime.js

function pad2(n) { return String(n).padStart(2, '0'); }

/**
 * Format a timestamp relative to "now" in Chinese:
 *   < 1 min                       → "刚刚"
 *   < 60 min                      → "N 分钟前"
 *   < 6 hours OR cross-day < 24h  → "N 小时前"
 *   same day (>= 6 hours ago)     → "今天 HH:MM"
 *   else                          → "MM-DD HH:MM"
 *
 * Rationale: short same-day deltas (a few hours) feel natural as "N 小时前",
 * but once a same-day message is from this morning, an absolute "今天 HH:MM"
 * is more readable than "13 小时前". For different-day timestamps within 24h
 * (e.g. late last night), "N 小时前" still wins over jumping straight to
 * "MM-DD HH:MM".
 *
 * Future timestamps (clock skew) fall through to "刚刚".
 *
 * @param {number} ts    epoch ms of the message
 * @param {number} [now] epoch ms of "now" — defaults to Date.now()
 * @returns {string}
 */
export function formatRelative(ts, now = Date.now()) {
  const diffMs = now - ts;
  if (diffMs < 60_000) return '刚刚';

  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 60) return `${diffMin} 分钟前`;

  const diffHr = Math.floor(diffMin / 60);

  const d = new Date(ts);
  const nowD = new Date(now);
  const sameDay =
    d.getFullYear() === nowD.getFullYear() &&
    d.getMonth() === nowD.getMonth() &&
    d.getDate() === nowD.getDate();
  const hh = pad2(d.getHours());
  const mm = pad2(d.getMinutes());

  // Long same-day deltas read better as an absolute clock time.
  if (sameDay && diffHr >= 6) return `今天 ${hh}:${mm}`;

  if (diffHr < 24) return `${diffHr} 小时前`;

  // Defensive: if it's still somehow "today" (e.g. timezone-edge), keep 今天.
  if (sameDay) return `今天 ${hh}:${mm}`;

  const M = pad2(d.getMonth() + 1);
  const D = pad2(d.getDate());
  return `${M}-${D} ${hh}:${mm}`;
}
