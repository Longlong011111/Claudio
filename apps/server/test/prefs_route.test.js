import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import Database from 'better-sqlite3';

const { createApp } = await import('../index.js');
const { registerPrefs } = await import('../prefs_route.js');

function buildApp() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE prefs (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO prefs (key, value) VALUES ('mode', 'listen');
    INSERT INTO prefs (key, value) VALUES ('dj_talk_every', '4');
  `);
  const app = createApp();
  registerPrefs(app, db);
  return { app, db };
}

describe('GET /api/prefs', () => {
  it('returns all keys', async () => {
    const { app } = buildApp();
    const r = await request(app).get('/api/prefs');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ mode: 'listen', dj_talk_every: '4' });
  });
});

describe('POST /api/prefs/:key', () => {
  it('updates mode to dj', async () => {
    const { app, db } = buildApp();
    const r = await request(app).post('/api/prefs/mode').send({ value: 'dj' });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true });
    const value = db.prepare("SELECT value FROM prefs WHERE key='mode'").get().value;
    expect(value).toBe('dj');
  });

  it('rejects invalid mode', async () => {
    const { app } = buildApp();
    const r = await request(app).post('/api/prefs/mode').send({ value: 'something' });
    expect(r.status).toBe(400);
  });

  it('rejects non-integer dj_talk_every', async () => {
    const { app } = buildApp();
    const r = await request(app).post('/api/prefs/dj_talk_every').send({ value: 'abc' });
    expect(r.status).toBe(400);
  });

  it('rejects dj_talk_every out of [1..20]', async () => {
    const { app } = buildApp();
    const r = await request(app).post('/api/prefs/dj_talk_every').send({ value: '0' });
    expect(r.status).toBe(400);
    const r2 = await request(app).post('/api/prefs/dj_talk_every').send({ value: '21' });
    expect(r2.status).toBe(400);
  });

  it('rejects unknown key', async () => {
    const { app } = buildApp();
    const r = await request(app).post('/api/prefs/something_random').send({ value: 'x' });
    expect(r.status).toBe(400);
  });

  it('rejects non-string value', async () => {
    const { app } = buildApp();
    const r = await request(app).post('/api/prefs/mode').send({ value: 123 });
    expect(r.status).toBe(400);
  });
});
