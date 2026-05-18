import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatRelative } from './relativeTime.js';

const now = new Date('2026-05-18T22:00:00').getTime();

test('刚刚 — under 1 minute', () => {
  assert.equal(formatRelative(now - 30_000, now), '刚刚');
  assert.equal(formatRelative(now - 59_000, now), '刚刚');
});

test('N 分钟前 — 1 to 59 minutes', () => {
  assert.equal(formatRelative(now - 60_000, now), '1 分钟前');
  assert.equal(formatRelative(now - 30 * 60_000, now), '30 分钟前');
  assert.equal(formatRelative(now - 59 * 60_000, now), '59 分钟前');
});

test('N 小时前 — 1 to 23 hours', () => {
  assert.equal(formatRelative(now - 60 * 60_000, now), '1 小时前');
  assert.equal(formatRelative(now - 5 * 60 * 60_000, now), '5 小时前');
  assert.equal(formatRelative(now - 23 * 60 * 60_000, now), '23 小时前');
});

test('今天 HH:MM — 24+ hours ago but same calendar day', () => {
  // 直接测一个明确 "今天早上 8:15" 的场景：now=22:00, ts=08:15 same day
  const today8 = new Date(now);
  today8.setHours(8, 15, 0, 0);
  assert.equal(formatRelative(today8.getTime(), now), '今天 08:15');
});

test('MM-DD HH:MM — past days', () => {
  const past = new Date('2026-05-10T14:30:00').getTime();
  assert.equal(formatRelative(past, now), '05-10 14:30');
});

test('未来时间也不崩 — clock skew defense', () => {
  // ts 比 now 大（轻微时钟偏移）— 走 "刚刚" 分支即可
  assert.equal(formatRelative(now + 5_000, now), '刚刚');
});
