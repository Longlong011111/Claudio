import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import Database from 'better-sqlite3';
import { createApp } from '../index.js';
import { registerPlayEvent } from '../play_event_route.js';

function buildApp() {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE plays (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, song_id TEXT NOT NULL, action TEXT NOT NULL,
    duration_played_ms INTEGER, duration_total_ms INTEGER, source TEXT, context_json TEXT
  );`);
  const app = createApp();
  registerPlayEvent(app, db);
  return { app, db };
}

describe('POST /api/play_event', () => {
  it('rejects 400 when song_id or action missing', async () => {
    const { app } = buildApp();
    const r1 = await request(app).post('/api/play_event').send({ action: 'start' });
    const r2 = await request(app).post('/api/play_event').send({ song_id: 'x' });
    expect(r1.status).toBe(400);
    expect(r2.status).toBe(400);
  });

  it('inserts a plays row with provided fields', async () => {
    const { app, db } = buildApp();
    const r = await request(app).post('/api/play_event').send({
      song_id: '42',
      action: 'start',
      duration_total_ms: 180000,
      source: 'chat_request',
      context: { mood: 'wired' },
    });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true });

    const row = db.prepare('SELECT * FROM plays').get();
    expect(row.song_id).toBe('42');
    expect(row.action).toBe('start');
    expect(row.duration_total_ms).toBe(180000);
    expect(row.source).toBe('chat_request');
    expect(JSON.parse(row.context_json)).toEqual({ mood: 'wired' });
  });

  it('coerces numeric song_id to string', async () => {
    const { app, db } = buildApp();
    await request(app).post('/api/play_event').send({ song_id: 42, action: 'finish' });
    const row = db.prepare('SELECT song_id FROM plays').get();
    expect(row.song_id).toBe('42');
  });

  it('accepts minimal payload (only song_id + action)', async () => {
    const { app, db } = buildApp();
    const r = await request(app).post('/api/play_event').send({ song_id: 'x', action: 'skip' });
    expect(r.status).toBe(200);
    const row = db.prepare('SELECT * FROM plays').get();
    expect(row.duration_played_ms).toBeNull();
    expect(row.context_json).toBeNull();
  });
});
