import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scratchDurationFromBpm } from './scratchTiming.js';

test('120 BPM → 1.00s (one scratch cycle = 2 beats)', () => {
  assert.equal(scratchDurationFromBpm(120, false), '1.00s');
});

test('60 BPM → 2.00s (slow scratch)', () => {
  assert.equal(scratchDurationFromBpm(60, false), '2.00s');
});

test('128 BPM → 0.94s (uptempo)', () => {
  assert.equal(scratchDurationFromBpm(128, false), '0.94s');
});

test('isDjSpeaking=true ignores bpm, uses 90 BPM (speech pace) → 1.33s', () => {
  assert.equal(scratchDurationFromBpm(140, true), '1.33s');
  assert.equal(scratchDurationFromBpm(null, true), '1.33s');
});

test('bpm null/undefined falls back to 120 BPM → 1.00s', () => {
  assert.equal(scratchDurationFromBpm(null, false), '1.00s');
  assert.equal(scratchDurationFromBpm(undefined, false), '1.00s');
});

test('bpm=-1 (V2.5.1 analysis-failed sentinel) falls back to 120 BPM', () => {
  assert.equal(scratchDurationFromBpm(-1, false), '1.00s');
});

test('bpm=0 falls back to 120 BPM (divide-by-zero guard)', () => {
  assert.equal(scratchDurationFromBpm(0, false), '1.00s');
});
