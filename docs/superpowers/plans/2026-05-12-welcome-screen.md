# Welcome Screen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the modal welcome card shown on every Claudio launch — profile card with pixel-art "Claudio" title, animated DJ Charmander, mouse-follow green spotlight, peeking pixel clock, 8 genre tags, and DJ/Listen mode buttons that dismiss the card.

**Architecture:** New React component `WelcomeCard.jsx` rendered conditionally by `App.jsx`. Mode buttons call back to App which uses the existing `changeMode` helper to persist the choice via `POST /api/prefs/mode`. LISTENER count auto-increments per Electron launch via a SQLite UPSERT in `apps/server/state.js initDb()`. No new routes, no schema migration scripts — just one new prefs key managed entirely server-side.

**Tech Stack:** React 18, Vite, Express, better-sqlite3, vitest, supertest, Google Fonts (Press Start 2P), Web Audio (already in place from V2.5, untouched).

**Spec:** `docs/superpowers/specs/2026-05-12-welcome-screen-design.md`

---

## File Structure

| File | Status | Responsibility |
|---|---|---|
| `apps/server/state.js` | modify | UPSERT `prefs.listener_count` on every Node boot |
| `apps/server/test/state.test.js` | modify | Test the autoincrement semantics |
| `apps/desktop/renderer/components/WelcomeCard.jsx` | create | Modal overlay component (structure + DJ Charmander SVG + clock + mousemove handler) |
| `apps/desktop/renderer/styles.css` | modify | All `.welcome-*` styles, animations, font import |
| `apps/desktop/renderer/App.jsx` | modify | `showWelcome` state, fetch `listener_count`, `pickMode` handler, conditional render |

---

## Task 1: state.js — listener_count autoincrement

**Files:**
- Modify: `apps/server/state.js`
- Modify: `apps/server/test/state.test.js`

- [ ] **Step 1: Write the failing test**

Append to `apps/server/test/state.test.js`:

```javascript
describe('state.initDb listener_count', () => {
  it('initializes listener_count to "1" on first run', () => {
    const db = initDb(':memory:');
    const row = db.prepare("SELECT value FROM prefs WHERE key = 'listener_count'").get();
    expect(row.value).toBe('1');
  });

  it('increments listener_count on subsequent initDb calls against same file', () => {
    const tmpPath = path.join(os.tmpdir(), `claudio-state-test-${Date.now()}.db`);
    try {
      let db = initDb(tmpPath);
      expect(db.prepare("SELECT value FROM prefs WHERE key='listener_count'").get().value).toBe('1');
      db.close();

      db = initDb(tmpPath);
      expect(db.prepare("SELECT value FROM prefs WHERE key='listener_count'").get().value).toBe('2');
      db.close();

      db = initDb(tmpPath);
      expect(db.prepare("SELECT value FROM prefs WHERE key='listener_count'").get().value).toBe('3');
      db.close();
    } finally {
      try { fs.unlinkSync(tmpPath); } catch {}
    }
  });
});
```

Add these imports at the top of `state.test.js` if not already present:

```javascript
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
```

- [ ] **Step 2: Run test to verify it fails**

Run from `apps/server`:
```
npx vitest run test/state.test.js
```

Expected: 2 new tests fail (no `listener_count` row in prefs).

- [ ] **Step 3: Add UPSERT to state.js initDb()**

In `apps/server/state.js`, find the `initDb(dbPath)` function. After the existing `INSERT OR IGNORE INTO prefs ...` lines that seed `mode` and `dj_talk_every`, add:

```javascript
  // Bump listener_count on every Node boot (= every Electron launch).
  // First-ever run creates the row with value '1'; subsequent runs +1.
  db.prepare(`
    INSERT INTO prefs (key, value) VALUES ('listener_count', '1')
    ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT)
  `).run();
```

- [ ] **Step 4: Run test to verify it passes**

Run from `apps/server`:
```
npx vitest run test/state.test.js
```

Expected: all state tests pass.

- [ ] **Step 5: Run full server suite to confirm no regression**

Run from `apps/server`:
```
npx vitest run
```

Expected: 109 passed (was 107, +2 new).

- [ ] **Step 6: Commit**

```bash
cd /e/Claudio
git add apps/server/state.js apps/server/test/state.test.js
git commit -m "feat(state): autoincrement prefs.listener_count on each Node boot"
```

---

## Task 2: WelcomeCard component

**Files:**
- Create: `apps/desktop/renderer/components/WelcomeCard.jsx`

(No automated tests — frontend lacks test infra. Verified via smoke in Task 5.)

- [ ] **Step 1: Create the component file**

Create `apps/desktop/renderer/components/WelcomeCard.jsx`:

```jsx
import React, { useEffect, useRef, useState } from 'react';

const GENRE_TAGS = [
  'BULLY',
  'Kanye',
  'Arfo',
  'R&B',
  'JAZZ-HIPHOP',
  'NEO-CLASSICAL',
  'AMBIENT 白噪音',
  '90S 华语',
];

/**
 * Welcome modal shown on every launch.
 * Renders profile card; clicking a mode button calls onModeSelect and dismisses.
 *
 * Props:
 *   listenerCount — number, displayed under LISTENER stat
 *   onModeSelect(next) — called with 'dj' or 'listen'
 */
export default function WelcomeCard({ listenerCount, onModeSelect }) {
  const cardRef = useRef(null);
  const [now, setNow] = useState(new Date());

  // Tick the clock once a minute is enough; we only show HH:MM.
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  // Mouse-follow spotlight: update CSS vars on the card on mousemove.
  useEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const onMove = (e) => {
      const r = card.getBoundingClientRect();
      card.style.setProperty('--mx', (e.clientX - r.left) + 'px');
      card.style.setProperty('--my', (e.clientY - r.top) + 'px');
    };
    const onLeave = () => {
      card.style.setProperty('--mx', '-200px');
      card.style.setProperty('--my', '-200px');
    };
    card.addEventListener('mousemove', onMove);
    card.addEventListener('mouseleave', onLeave);
    return () => {
      card.removeEventListener('mousemove', onMove);
      card.removeEventListener('mouseleave', onLeave);
    };
  }, []);

  const hhmm =
    String(now.getHours()).padStart(2, '0') + ':' +
    String(now.getMinutes()).padStart(2, '0');

  return (
    <div className="welcome-overlay">
      <div className="welcome-bg-clock" aria-hidden="true">{hhmm}</div>

      <div className="welcome-card" ref={cardRef}>
        <div className="welcome-title-row">
          <div className="welcome-avatar">
            <svg viewBox="0 0 32 32" shapeRendering="crispEdges" aria-label="Claudio">
              {/* Horns */}
              <rect x="10" y="7"  width="2" height="3" fill="#ff7a1a" />
              <rect x="20" y="7"  width="2" height="3" fill="#ff7a1a" />
              {/* Head */}
              <rect x="9"  y="10" width="14" height="11" fill="#ff7a1a" />
              <rect x="8"  y="11" width="1"  height="9"  fill="#ff7a1a" />
              <rect x="23" y="11" width="1"  height="9"  fill="#ff7a1a" />
              <rect x="9"  y="10" width="14" height="1"  fill="#c94e00" />
              {/* Belly */}
              <rect x="11" y="16" width="10" height="5"  fill="#ffd28c" />
              {/* Eyes */}
              <rect x="11" y="13" width="3"  height="3"  fill="#0a0a0a" />
              <rect x="18" y="13" width="3"  height="3"  fill="#0a0a0a" />
              <rect x="12" y="13" width="1"  height="1"  fill="#ffffff" />
              <rect x="19" y="13" width="1"  height="1"  fill="#ffffff" />
              {/* Smile + nostrils */}
              <rect x="13" y="19" width="1"  height="1"  fill="#8a3600" />
              <rect x="18" y="19" width="1"  height="1"  fill="#8a3600" />
              <rect x="14" y="20" width="4"  height="1"  fill="#8a3600" />
              {/* Flame accent */}
              <rect x="24" y="9"  width="1" height="2" fill="#ffcc00" />
              <rect x="25" y="10" width="1" height="2" fill="#ff6a00" />
            </svg>
          </div>
          <div className="welcome-brand">
            <h1>Claudio</h1>
            <div className="welcome-tagline">
              <span className="welcome-on-air-dot"></span>一开机我就打碟
            </div>
          </div>
        </div>

        <div className="welcome-bio-row">
          <div className="welcome-bio-text">
            <p>longlong 的私人 dj，会打碟的 taste.md 🎧</p>
            <p>Your mood is my prompt.</p>
            <p>I hate algorithm. I have taste.</p>
          </div>
          <div className="welcome-dj-station">
            <svg className="welcome-dj-svg" viewBox="0 0 44 44" shapeRendering="crispEdges" aria-label="DJ Charmander">
              <g className="welcome-dj-sway">
                {/* Vinyl turntable */}
                <g className="welcome-dj-vinyl">
                  <rect x="14" y="34" width="16" height="2" fill="#0a0a0a" />
                  <rect x="12" y="35" width="20" height="3" fill="#0a0a0a" />
                  <rect x="14" y="38" width="16" height="2" fill="#0a0a0a" />
                  <rect x="15" y="36" width="14" height="1" fill="#222" />
                  <rect x="21" y="36" width="2"  height="2" fill="#ff3a3a" />
                </g>
                {/* Horns */}
                <rect x="14" y="4"  width="2" height="3" fill="#ff7a1a" />
                <rect x="24" y="4"  width="2" height="3" fill="#ff7a1a" />
                {/* Head */}
                <rect x="13" y="7"  width="14" height="11" fill="#ff7a1a" />
                <rect x="12" y="8"  width="1"  height="9"  fill="#ff7a1a" />
                <rect x="27" y="8"  width="1"  height="9"  fill="#ff7a1a" />
                <rect x="13" y="7"  width="14" height="1"  fill="#c94e00" />
                {/* Belly */}
                <rect x="15" y="13" width="10" height="5"  fill="#ffd28c" />
                {/* Eyes */}
                <rect x="15" y="10" width="3"  height="3"  fill="#0a0a0a" />
                <rect x="22" y="10" width="3"  height="3"  fill="#0a0a0a" />
                <rect x="16" y="10" width="1"  height="1"  fill="#ffffff" />
                <rect x="23" y="10" width="1"  height="1"  fill="#ffffff" />
                {/* Nostrils + smile */}
                <rect x="17" y="16" width="1"  height="1"  fill="#8a3600" />
                <rect x="22" y="16" width="1"  height="1"  fill="#8a3600" />
                <rect x="18" y="17" width="4"  height="1"  fill="#8a3600" />
                {/* Headphones band */}
                <rect x="12" y="3"  width="16" height="1"  fill="#1a1a1a" />
                <rect x="11" y="4"  width="2"  height="2"  fill="#1a1a1a" />
                <rect x="27" y="4"  width="2"  height="2"  fill="#1a1a1a" />
                {/* Ear cups */}
                <rect x="10" y="6"  width="3"  height="4"  fill="#5ce29a" />
                <rect x="27" y="6"  width="3"  height="4"  fill="#5ce29a" />
                <rect x="11" y="7"  width="1"  height="2"  fill="#2a8a4d" />
                <rect x="28" y="7"  width="1"  height="2"  fill="#2a8a4d" />
                {/* Body torso */}
                <rect x="15" y="19" width="10" height="6"  fill="#ff7a1a" />
                <rect x="16" y="20" width="8"  height="4"  fill="#ffd28c" />
                <rect x="15" y="19" width="10" height="1"  fill="#c94e00" />
                {/* Static left arm */}
                <rect x="11" y="22" width="4"  height="2"  fill="#ff7a1a" />
                <rect x="10" y="23" width="4"  height="3"  fill="#ff7a1a" />
                {/* Scratching right arm — animated */}
                <g className="welcome-dj-hand">
                  <rect x="25" y="22" width="4"  height="2"  fill="#ff7a1a" />
                  <rect x="28" y="23" width="4"  height="6"  fill="#ff7a1a" />
                  <rect x="29" y="29" width="3"  height="3"  fill="#ffd28c" />
                </g>
                {/* Flame */}
                <g className="welcome-flame">
                  <rect x="28" y="1" width="1" height="2" fill="#ffcc00" />
                  <rect x="29" y="2" width="1" height="2" fill="#ff6a00" />
                  <rect x="28" y="3" width="2" height="1" fill="#ffaa00" />
                </g>
              </g>
            </svg>
          </div>
        </div>

        <div className="welcome-stats-row">
          <div className="welcome-stat">
            <div className="welcome-stat-label">ON AIR</div>
            <div className="welcome-stat-value">24/7</div>
          </div>
          <div className="welcome-stat">
            <div className="welcome-stat-label">GENRES</div>
            <div className="welcome-stat-value">∞</div>
          </div>
          <div className="welcome-stat">
            <div className="welcome-stat-label">LISTENER</div>
            <div className="welcome-stat-value welcome-stat-dynamic">{listenerCount}</div>
          </div>
        </div>

        <div className="welcome-genre-row">
          {GENRE_TAGS.map((tag) => (
            <span key={tag} className="welcome-tag">{tag}</span>
          ))}
        </div>

        <div className="welcome-modes">
          <button
            className="welcome-mode-btn"
            onClick={() => onModeSelect('dj')}
            type="button"
          >
            <div className="welcome-mode-label">DJ Mode</div>
            <div className="welcome-mode-sub">BPM-matched, crossfade</div>
          </button>
          <button
            className="welcome-mode-btn"
            onClick={() => onModeSelect('listen')}
            type="button"
          >
            <div className="welcome-mode-label">Listen Mode</div>
            <div className="welcome-mode-sub">full tracks</div>
          </button>
        </div>

        <div className="welcome-attribution">CLAUDE × LONGLONG</div>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
cd /e/Claudio
git add apps/desktop/renderer/components/WelcomeCard.jsx
git commit -m "feat(welcome): WelcomeCard component with DJ Charmander + clock + spotlight"
```

---

## Task 3: styles.css — welcome card visuals

**Files:**
- Modify: `apps/desktop/renderer/styles.css`

- [ ] **Step 1: Append welcome-card styles to styles.css**

Add at the END of `apps/desktop/renderer/styles.css`:

```css
/* ========================================================================
   Welcome Card (modal overlay shown on every Claudio launch)
   ======================================================================== */

@import url('https://fonts.googleapis.com/css2?family=Press+Start+2P&display=swap');

.welcome-overlay {
  position: fixed;
  inset: 0;
  z-index: 1000;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding: 16px;
  overflow: hidden;
}

/* Big pixel clock peeking from above the card */
.welcome-bg-clock {
  position: absolute;
  top: 30px; left: 50%;
  transform: translateX(-50%);
  font-family: 'Press Start 2P', monospace;
  font-size: 80px;
  color: rgba(220, 220, 228, 0.13);
  pointer-events: none;
  letter-spacing: 4px;
  white-space: nowrap;
  line-height: 1;
  z-index: 0;
}

.welcome-card {
  width: 100%;
  max-width: 380px;
  margin-top: 70px;
  background: linear-gradient(180deg, rgba(26, 28, 32, 0.97) 0%, rgba(20, 22, 26, 0.98) 100%);
  border-radius: 18px;
  padding: 22px 22px 26px;
  position: relative;
  overflow: hidden;
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.04), 0 20px 40px rgba(0, 0, 0, 0.6);
  font-family: -apple-system, sans-serif;
  color: #e8e8ec;
  background-image:
    radial-gradient(circle at 1px 1px, rgba(255, 255, 255, 0.06) 1px, transparent 0),
    linear-gradient(180deg, rgba(26, 28, 32, 0.97) 0%, rgba(20, 22, 26, 0.98) 100%);
  background-size: 8px 8px, 100% 100%;
  z-index: 1;
  --mx: -200px;
  --my: -200px;
}

/* Mouse-follow green spotlight: brighter dots within 110px of cursor */
.welcome-card::before {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 0;
  background-image: radial-gradient(circle at 1px 1px, rgba(92, 226, 154, 0.6) 1px, transparent 0);
  background-size: 8px 8px;
  -webkit-mask: radial-gradient(circle 110px at var(--mx) var(--my), black 0%, transparent 75%);
          mask: radial-gradient(circle 110px at var(--mx) var(--my), black 0%, transparent 75%);
}

.welcome-card > * { position: relative; z-index: 1; }

.welcome-title-row {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-bottom: 14px;
}

/* Clean Charmander avatar — no white bg, no status dot */
.welcome-avatar {
  width: 64px;
  height: 64px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}
.welcome-avatar svg {
  width: 64px;
  height: 64px;
}

.welcome-brand h1 {
  margin: 0;
  font-family: 'Press Start 2P', 'Courier New', monospace;
  font-size: 22px;
  font-weight: 400;
  letter-spacing: 2px;
  line-height: 1;
  color: #e8e8ec;
}
.welcome-tagline {
  font-size: 12px;
  color: #5ce29a;
  margin-top: 10px;
  letter-spacing: 0.4px;
  display: flex;
  align-items: center;
  gap: 6px;
}
.welcome-on-air-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #5ce29a;
  box-shadow: 0 0 0 0 rgba(92, 226, 154, 0.6);
  animation: welcome-pulse 1.6s ease-out infinite;
}
@keyframes welcome-pulse {
  0%   { box-shadow: 0 0 0 0    rgba(92, 226, 154, 0.6); }
  70%  { box-shadow: 0 0 0 8px  rgba(92, 226, 154, 0); }
  100% { box-shadow: 0 0 0 0    rgba(92, 226, 154, 0); }
}

.welcome-bio-row {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px 0 14px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
  margin-bottom: 12px;
  font-size: 13px;
  line-height: 1.6;
}
.welcome-bio-row p { margin: 0; }
.welcome-bio-text { flex: 1; opacity: 0.85; }
.welcome-bio-text p:nth-child(1) { color: #bdbdc4; }
.welcome-bio-text p:nth-child(2),
.welcome-bio-text p:nth-child(3) {
  color: #8a8a92;
  font-style: italic;
  font-size: 11.5px;
}

/* DJ Charmander station — multi-layer animation */
.welcome-dj-station {
  width: 96px;
  height: 96px;
  flex-shrink: 0;
  position: relative;
}
.welcome-dj-svg {
  width: 100%;
  height: 100%;
  animation: welcome-dj-bob 0.5s ease-in-out infinite;
}
@keyframes welcome-dj-bob { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-2px); } }
@keyframes welcome-dj-sway { 0%, 100% { transform: rotate(-3deg); } 50% { transform: rotate(3deg); } }
@keyframes welcome-dj-scratch { 0%, 100% { transform: translateX(0); } 25% { transform: translateX(2px); } 75% { transform: translateX(-2px); } }
@keyframes welcome-dj-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
@keyframes welcome-flame-flicker { 0%, 100% { opacity: 1; transform: scaleY(1); } 50% { opacity: 0.7; transform: scaleY(1.2); } }
.welcome-dj-sway   { animation: welcome-dj-sway 1.8s ease-in-out infinite; transform-origin: 50% 90%; }
.welcome-dj-hand   { animation: welcome-dj-scratch 0.3s ease-in-out infinite; transform-origin: center; }
.welcome-dj-vinyl  { animation: welcome-dj-spin 2.5s linear infinite; transform-origin: 22px 36px; }
.welcome-flame     { animation: welcome-flame-flicker 0.5s ease-in-out infinite; transform-origin: 50% 100%; }

.welcome-stats-row {
  display: flex;
  gap: 8px;
  margin-bottom: 14px;
}
.welcome-stat {
  flex: 1;
  padding: 8px 10px;
}
.welcome-stat-label {
  font-size: 9.5px;
  letter-spacing: 1.5px;
  color: #6a6a72;
  text-transform: uppercase;
}
.welcome-stat-value {
  font-size: 22px;
  font-weight: 600;
  color: #e8e8ec;
  line-height: 1.1;
  margin-top: 2px;
  font-family: 'Courier New', monospace;
}
.welcome-stat-dynamic { color: #5ce29a; }

.welcome-genre-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 10px;
  margin-bottom: 22px;
}
.welcome-tag {
  padding: 4px 11px;
  border-radius: 16px;
  background: #15171b;
  color: #c8c8d0;
  font-size: 9.5px;
  letter-spacing: 0.6px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  transition: all 0.22s ease;
  user-select: none;
}
.welcome-tag:hover {
  background: #1a2422;
  color: #5ce29a;
  transform: translateY(-1.5px);
  border-color: rgba(92, 226, 154, 0.4);
  box-shadow: 0 4px 14px rgba(92, 226, 154, 0.15);
}

.welcome-modes {
  display: flex;
  gap: 10px;
  margin-bottom: 4px;
}
.welcome-mode-btn {
  flex: 1;
  padding: 14px 12px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 10px;
  cursor: pointer;
  text-align: center;
  transition: all 0.18s ease;
  color: #e8e8ec;
  font-family: inherit;
}
.welcome-mode-btn:hover {
  background: rgba(255, 255, 255, 0.07);
  border-color: rgba(92, 226, 154, 0.35);
}
.welcome-mode-label {
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.4px;
  color: #e8e8ec;
}
.welcome-mode-sub {
  font-size: 10px;
  color: #8a8a92;
  margin-top: 3px;
}

.welcome-attribution {
  position: absolute;
  bottom: 8px;
  left: 22px;
  font-size: 9px;
  letter-spacing: 1.5px;
  color: #4a4a52;
  z-index: 1;
}
```

- [ ] **Step 2: Commit**

```bash
cd /e/Claudio
git add apps/desktop/renderer/styles.css
git commit -m "feat(welcome): card styles + Press Start 2P font + 5 animations"
```

---

## Task 4: App.jsx — wire welcome lifecycle

**Files:**
- Modify: `apps/desktop/renderer/App.jsx`

- [ ] **Step 1: Read current App.jsx state-and-effects shape**

Run:
```
cat /e/Claudio/apps/desktop/renderer/App.jsx | head -80
```

Confirm the file currently has:
- `import` for Player, Chat, QrLogin
- `useState` for `queue`, `djAudioUrl`, `now`, `showLogin`, `pinned`, `mode`, `djTalkEvery`
- A `useEffect` that fetches `/api/prefs` and reads `mode` + `dj_talk_every`
- A `changeMode(next)` async function

- [ ] **Step 2: Add WelcomeCard import**

At the top of `apps/desktop/renderer/App.jsx`, after the existing component imports:

```javascript
import WelcomeCard from './components/WelcomeCard.jsx';
```

- [ ] **Step 3: Add showWelcome + listenerCount state**

Near the other `useState` calls, add:

```javascript
  const [showWelcome, setShowWelcome] = useState(true);
  const [listenerCount, setListenerCount] = useState(1);
```

- [ ] **Step 4: Read listener_count in the existing prefs useEffect**

Find the existing `useEffect` that fetches `/api/prefs`. It currently looks like:

```javascript
useEffect(() => {
  fetch(`${window.claudio.serverUrl}/api/prefs`)
    .then((r) => r.ok ? r.json() : {})
    .then((prefs) => {
      if (prefs.mode === 'dj' || prefs.mode === 'listen') setMode(prefs.mode);
      const n = Number(prefs.dj_talk_every);
      if (Number.isInteger(n) && n >= 1 && n <= 20) setDjTalkEvery(n);
    })
    .catch(() => { /* keep defaults on error */ });
}, []);
```

Add reading of `listener_count` inside the `.then((prefs) => { ... })` block:

```javascript
      const lc = Number(prefs.listener_count);
      if (Number.isInteger(lc) && lc >= 1) setListenerCount(lc);
```

So the full block becomes:

```javascript
useEffect(() => {
  fetch(`${window.claudio.serverUrl}/api/prefs`)
    .then((r) => r.ok ? r.json() : {})
    .then((prefs) => {
      if (prefs.mode === 'dj' || prefs.mode === 'listen') setMode(prefs.mode);
      const n = Number(prefs.dj_talk_every);
      if (Number.isInteger(n) && n >= 1 && n <= 20) setDjTalkEvery(n);
      const lc = Number(prefs.listener_count);
      if (Number.isInteger(lc) && lc >= 1) setListenerCount(lc);
    })
    .catch(() => { /* keep defaults on error */ });
}, []);
```

- [ ] **Step 5: Add pickMode handler**

After the existing `changeMode` function, add:

```javascript
  async function pickMode(next) {
    await changeMode(next);
    setShowWelcome(false);
  }
```

- [ ] **Step 6: Render WelcomeCard conditionally at the top of return**

Find the existing `return ( <div className="app"> ...`. Add a fragment at the top of `.app` div:

```jsx
    <div className="app">
      {showWelcome && (
        <WelcomeCard
          listenerCount={listenerCount}
          onModeSelect={pickMode}
        />
      )}
      <header className="topbar">
        {/* existing topbar contents — unchanged */}
      </header>
      {/* rest unchanged */}
    </div>
```

- [ ] **Step 7: Run full server tests to confirm no regression on the Node side**

```
cd /e/Claudio/apps/server && npx vitest run
```

Expected: still 109 passed (frontend changes don't affect Node tests).

- [ ] **Step 8: Commit**

```bash
cd /e/Claudio
git add apps/desktop/renderer/App.jsx
git commit -m "feat(app): show WelcomeCard on launch, dismiss on mode pick"
```

---

## Task 5: Smoke test

(Manual — not delegable to a subagent.)

- [ ] **Step 1: Restart Claudio**

Tray → Quit → double-click desktop icon. Wait for both `8080` and `5179` to be listening.

- [ ] **Step 2: Observe welcome card appears**

Expected:
- A modal overlay covers the app
- Pixel-art "Claudio" title visible
- Two cat-pokemon-ish avatars (left small, right with headphones + spinning vinyl + scratching arm + flicker flame + body sway + head bob — five concurrent animations)
- "21:HH" pixel clock in the background above the card (real current time)
- 8 genre pills (BULLY / Kanye / Arfo / R&B / JAZZ-HIPHOP / NEO-CLASSICAL / AMBIENT 白噪音 / 90S 华语)
- Stats: ON AIR 24/7, GENRES ∞, LISTENER N (where N is the launch count)
- Two mode buttons: DJ Mode + Listen Mode
- Attribution `CLAUDE × LONGLONG` bottom-left

- [ ] **Step 3: Hover mouse over the card**

Expected: a green dot spotlight (~110px radius) follows the cursor, brightening dots near it.

- [ ] **Step 4: Hover mouse over a genre tag**

Expected: tag border + text turn green, the tag lifts ~1.5px with a soft green shadow.

- [ ] **Step 5: Click Listen Mode**

Expected: welcome card dismisses; Player + Chat panels visible underneath; mode pref is now `'listen'`.

Verify via curl:
```
python -X utf8 -c "import urllib.request as u, json; op = u.build_opener(u.ProxyHandler({})); print(json.loads(op.open('http://127.0.0.1:8080/api/prefs', timeout=3).read()))"
```
Expected output contains `'mode': 'listen'`.

- [ ] **Step 6: Restart Claudio, observe LISTENER count incremented**

Tray → Quit → reopen. LISTENER should now show N+1.

- [ ] **Step 7: Click DJ Mode this time**

Expected: welcome dismisses; mode pref is `'dj'` (note known V2.5 behavior: Web Audio captures audio elements, first track may need a manual play-click to break suspended-context silence).

- [ ] **Step 8: If any visual element is off, report findings; otherwise no commit needed**

Smoke verification doesn't produce code changes by itself. If a fix was needed, commit it as a separate `fix(welcome): ...` commit.

---

## Self-review

- ✅ **Spec coverage**:
  - listener_count autoincrement → Task 1
  - WelcomeCard component → Task 2
  - Welcome card styles + font + animations + spotlight + clock → Task 3
  - App.jsx wire-in (showWelcome state, listener_count read, pickMode handler, conditional render) → Task 4
  - Smoke verification → Task 5
- ✅ **No placeholders**: every step contains concrete code or commands.
- ✅ **Type consistency**: prop names (`listenerCount`, `onModeSelect`) match between WelcomeCard definition and App.jsx caller.
- ⚠️ **Known caveat** (acknowledged in spec): clicking DJ Mode entering app may produce silent first track due to V2.5 Web Audio AudioContext suspended-state quirk. Not solved here; documented in spec's Failure Handling and V2.5 spec.
- ⚠️ **Frontend has no automated test infra**; relying on smoke test only. Component test would require setting up vitest-dom or similar — out of scope for this plan.
