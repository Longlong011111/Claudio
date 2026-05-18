import { describe, it, expect, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import { decorateWithAudioMeta, computeEnergyMean } from '../audio_meta.js';

describe('computeEnergyMean', () => {
  it('returns null for empty/null buffer', () => {
    expect(computeEnergyMean(null)).toBeNull();
    expect(computeEnergyMean(Buffer.alloc(0))).toBeNull();
  });

  it('mean of float32 RMS samples, scaled and clamped 0-100', () => {
    // four 0.4 RMS samples → mean = 0.4 → ×200 → 80
    const f32 = new Float32Array([0.4, 0.4, 0.4, 0.4]);
    const buf = Buffer.from(f32.buffer);
    expect(computeEnergyMean(buf)).toBe(80);
  });

  it('clamps energy at 100 for loud tracks', () => {
    const f32 = new Float32Array([0.9, 0.9, 0.9]); // mean 0.9 × 200 = 180 → 100
    expect(computeEnergyMean(Buffer.from(f32.buffer))).toBe(100);
  });
});

describe('decorateWithAudioMeta', () => {
  let tasteDb;
  beforeEach(() => {
    tasteDb = new Database(':memory:');
    tasteDb.exec(`
      CREATE TABLE tracks (
        song_id TEXT PRIMARY KEY,
        bpm REAL,
        music_key TEXT,
        energy_curve BLOB
      );
    `);
    const energyBlob = Buffer.from(new Float32Array([0.4, 0.4, 0.4]).buffer);
    tasteDb.prepare('INSERT INTO tracks VALUES (?,?,?,?)').run('101', 104.3, '8B', energyBlob);
    tasteDb.prepare('INSERT INTO tracks VALUES (?,?,?,?)').run('102', null, null, null);
  });

  it('attaches bpm/camelot/energy to matching queue items', () => {
    const queue = [
      { song_id: '101', name: 'A', artist: 'X' },
      { song_id: '102', name: 'B', artist: 'Y' },
      { song_id: '999', name: 'C', artist: 'Z' },
    ];
    const out = decorateWithAudioMeta(queue, tasteDb);
    expect(out[0]).toMatchObject({ song_id: '101', bpm: 104, camelot: '8B', energy: 80 });
    expect(out[1]).toMatchObject({ song_id: '102', bpm: null, camelot: null, energy: null });
    expect(out[2]).toMatchObject({ song_id: '999', bpm: null, camelot: null, energy: null });
  });

  it('returns queue unchanged when tasteDb is null', () => {
    const queue = [{ song_id: '101', name: 'A' }];
    expect(decorateWithAudioMeta(queue, null)).toBe(queue);
  });
});
