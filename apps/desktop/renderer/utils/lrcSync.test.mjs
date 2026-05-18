import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findActiveLine } from './lrcSync.js';

const lyrics = [
  { ts_ms: 1000, text: 'line a' },
  { ts_ms: 5000, text: 'line b' },
  { ts_ms: 9000, text: 'line c' },
];

test('returns -1 when currentMs before first line', () => {
  assert.equal(findActiveLine(lyrics, 0), -1);
  assert.equal(findActiveLine(lyrics, 999), -1);
});

test('returns 0 right when first line begins', () => {
  assert.equal(findActiveLine(lyrics, 1000), 0);
});

test('returns same line for the duration between two stamps', () => {
  assert.equal(findActiveLine(lyrics, 1500), 0);
  assert.equal(findActiveLine(lyrics, 4999), 0);
});

test('advances to next line at exact stamp', () => {
  assert.equal(findActiveLine(lyrics, 5000), 1);
  assert.equal(findActiveLine(lyrics, 9000), 2);
});

test('returns last line for currentMs past last stamp', () => {
  assert.equal(findActiveLine(lyrics, 99_000), 2);
});

test('empty lyrics returns -1', () => {
  assert.equal(findActiveLine([], 5000), -1);
});

test('single-element lyrics', () => {
  assert.equal(findActiveLine([{ ts_ms: 0, text: 'only' }], 0), 0);
  assert.equal(findActiveLine([{ ts_ms: 1000, text: 'only' }], 500), -1);
});
