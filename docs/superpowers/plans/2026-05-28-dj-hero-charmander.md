# V2.6 DJ Hero Charmander Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace ClockHero with a DJ Charmander figure when `mode === 'dj'`: pixel-art SVG of the WelcomeCard's DJ Charmander layered above a CSS-3D-tilted vinyl whose yellow marker scratches at the current track's BPM.

**Architecture:** Three new renderer files split by responsibility — `scratchTiming.js` (pure BPM→CSS-duration math, tested with `node:test`), `CharmanderSvg.jsx` (presentational figure, no logic), `CharmanderDeck.jsx` (composition of figure + vinyl + ON AIR + BPM wiring). Player.jsx wraps the hero region in a `.player-hero` fixed-height container so flipping modes doesn't change Player height.

**Tech Stack:** React 18 + Vite + vanilla CSS (3D transforms). Tests use `node:test` + `node:assert/strict` (matches the existing `relativeTime.test.mjs` / `lrcSync.test.mjs` convention).

**Spec:** [docs/superpowers/specs/2026-05-28-dj-hero-charmander-design.md](../specs/2026-05-28-dj-hero-charmander-design.md)

---

## File Structure

```
apps/desktop/renderer/
├── utils/
│   ├── scratchTiming.js          # NEW: BPM → CSS animation-duration
│   └── scratchTiming.test.mjs     # NEW: node:test cases
├── components/
│   ├── Player.jsx                 # MODIFY: import + .player-hero wrapper + conditional render
│   └── player/
│       ├── ClockHero.jsx          # unchanged
│       ├── CharmanderSvg.jsx      # NEW: presentational pixel-art figure
│       └── CharmanderDeck.jsx     # NEW: composes SVG + 3D vinyl + ON AIR
└── styles.css                     # MODIFY: append .player-hero / .charmander-deck / .cd-* classes
```

---

## Task 1: scratchTiming utility + tests

Pure function `scratchDurationFromBpm(bpm, isDjSpeaking)` returns a CSS-ready duration string (e.g. `"1.33s"`). One full marker scratch cycle (back + forth) = 2 beats. Fallbacks: dj-speaking → 90 BPM, missing/invalid bpm → 120 BPM.

**Files:**
- Create: `apps/desktop/renderer/utils/scratchTiming.js`
- Create: `apps/desktop/renderer/utils/scratchTiming.test.mjs`

- [ ] **Step 1: Write the failing tests**

Create `apps/desktop/renderer/utils/scratchTiming.test.mjs`:

```js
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run from project root:
```
cd E:/Claudio && node --test apps/desktop/renderer/utils/scratchTiming.test.mjs
```

Expected: FAIL with `Cannot find module './scratchTiming.js'`.

- [ ] **Step 3: Create the utility**

Create `apps/desktop/renderer/utils/scratchTiming.js`:

```js
// One scratch cycle = marker swings -60° → +60° → -60° (back-and-forth).
// That's 2 beats of music. So:
//   beats_per_second = bpm / 60
//   cycle_seconds    = 2 / beats_per_second = 120 / bpm

const SCRATCH_DEFAULT_BPM         = 90;   // human-speech cadence for DJ TTS phase
const SCRATCH_LISTEN_FALLBACK_BPM = 120;  // generic upbeat fallback for missing track BPM

/**
 * @param {number|null|undefined} bpm        Current track BPM (or null if unknown).
 * @param {boolean}               isDjSpeaking  True during the TTS narration phase.
 * @returns {string}  CSS animation-duration value, e.g. "1.00s".
 */
export function scratchDurationFromBpm(bpm, isDjSpeaking) {
  const effectiveBpm =
    isDjSpeaking          ? SCRATCH_DEFAULT_BPM :
    (bpm && bpm > 0)      ? bpm :
                            SCRATCH_LISTEN_FALLBACK_BPM;
  const seconds = 120 / effectiveBpm;
  return `${seconds.toFixed(2)}s`;
}
```

- [ ] **Step 4: Run tests to verify they pass**

```
cd E:/Claudio && node --test apps/desktop/renderer/utils/scratchTiming.test.mjs
```

Expected: all 7 tests PASS.

- [ ] **Step 5: Run the full desktop utils test suite to confirm no regression**

```
cd E:/Claudio && node --test apps/desktop/renderer/utils/*.test.mjs
```

Expected: all PASS (existing relativeTime + lrcSync + new scratchTiming).

- [ ] **Step 6: Commit**

```
cd E:/Claudio && git add apps/desktop/renderer/utils/scratchTiming.js apps/desktop/renderer/utils/scratchTiming.test.mjs && git commit -m "feat(player): scratchDurationFromBpm utility for DJ marker timing

One scratch cycle = 2 beats → CSS animation duration. Fallbacks: 90 BPM
during DJ TTS narration, 120 BPM when track has no bpm (or bpm=-1 sentinel).
Used by the upcoming CharmanderDeck component.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>"
```

---

## Task 2: CharmanderSvg presentational component

Extract the WelcomeCard DJ Charmander's SVG markup (head/horns/eyes/headphones/arms/flame) into its own component — **without** the vinyl group, since the vinyl is moving to a separate HTML div for CSS 3D.

**Files:**
- Create: `apps/desktop/renderer/components/player/CharmanderSvg.jsx`

- [ ] **Step 1: Create the component**

Create `apps/desktop/renderer/components/player/CharmanderSvg.jsx`:

```jsx
import React from 'react';

/**
 * Pure-presentational DJ Charmander pixel-art figure.
 *
 * No vinyl/turntable here — the vinyl lives as an HTML div in CharmanderDeck
 * (CSS 3D transforms on SVG <g> are unreliable in Chromium; verified during
 * the V2.6 brainstorm).
 *
 * Animations are class-driven: c-sway (whole figure rock), c-hand (right arm
 * scratch), c-flame (tail flicker). Classes are defined in styles.css alongside
 * the rest of .charmander-deck / .cd-* rules.
 */
export default function CharmanderSvg({ width = 180, height = 180 }) {
  return (
    <svg
      className="charmander-svg"
      viewBox="0 0 44 44"
      width={width}
      height={height}
      shapeRendering="crispEdges"
      aria-label="DJ Charmander"
    >
      <g className="c-sway">
        {/* Horns */}
        <rect x="14" y="4" width="2" height="3" fill="#ff7a1a" />
        <rect x="24" y="4" width="2" height="3" fill="#ff7a1a" />
        {/* Head */}
        <rect x="13" y="7" width="14" height="11" fill="#ff7a1a" />
        <rect x="12" y="8" width="1" height="9" fill="#ff7a1a" />
        <rect x="27" y="8" width="1" height="9" fill="#ff7a1a" />
        <rect x="13" y="7" width="14" height="1" fill="#c94e00" />
        {/* Belly */}
        <rect x="15" y="13" width="10" height="5" fill="#ffd28c" />
        {/* Eyes */}
        <rect x="15" y="10" width="3" height="3" fill="#0a0a0a" />
        <rect x="22" y="10" width="3" height="3" fill="#0a0a0a" />
        <rect x="16" y="10" width="1" height="1" fill="#ffffff" />
        <rect x="23" y="10" width="1" height="1" fill="#ffffff" />
        {/* Nostrils + smile */}
        <rect x="17" y="16" width="1" height="1" fill="#8a3600" />
        <rect x="22" y="16" width="1" height="1" fill="#8a3600" />
        <rect x="18" y="17" width="4" height="1" fill="#8a3600" />
        {/* Headphones band */}
        <rect x="12" y="3" width="16" height="1" fill="#1a1a1a" />
        <rect x="11" y="4" width="2" height="2" fill="#1a1a1a" />
        <rect x="27" y="4" width="2" height="2" fill="#1a1a1a" />
        {/* Ear cups */}
        <rect x="10" y="6" width="3" height="4" fill="#5ce29a" />
        <rect x="27" y="6" width="3" height="4" fill="#5ce29a" />
        <rect x="11" y="7" width="1" height="2" fill="#2a8a4d" />
        <rect x="28" y="7" width="1" height="2" fill="#2a8a4d" />
        {/* Body torso */}
        <rect x="15" y="19" width="10" height="6" fill="#ff7a1a" />
        <rect x="16" y="20" width="8" height="4" fill="#ffd28c" />
        <rect x="15" y="19" width="10" height="1" fill="#c94e00" />
        {/* Static left arm */}
        <rect x="11" y="22" width="4" height="2" fill="#ff7a1a" />
        <rect x="10" y="23" width="4" height="3" fill="#ff7a1a" />
        {/* Scratching right arm — animated */}
        <g className="c-hand">
          <rect x="25" y="22" width="4" height="2" fill="#ff7a1a" />
          <rect x="28" y="23" width="4" height="6" fill="#ff7a1a" />
          <rect x="29" y="29" width="3" height="3" fill="#ffd28c" />
        </g>
        {/* Flame accent */}
        <g className="c-flame">
          <rect x="28" y="1" width="1" height="2" fill="#ffcc00" />
          <rect x="29" y="2" width="1" height="2" fill="#ff6a00" />
          <rect x="28" y="3" width="2" height="1" fill="#ffaa00" />
        </g>
      </g>
    </svg>
  );
}
```

- [ ] **Step 2: Commit**

```
cd E:/Claudio && git add apps/desktop/renderer/components/player/CharmanderSvg.jsx && git commit -m "feat(player): CharmanderSvg — presentational DJ figure for the deck

Extracts the WelcomeCard DJ Charmander pixel art (head/horns/eyes/
headphones/arms/flame) as a reusable React component. No vinyl group —
that lives as a separate HTML div in CharmanderDeck because CSS 3D
transforms on SVG <g> elements are unreliable in Chromium.

Animation classes (c-sway, c-hand, c-flame) defined in styles.css in
the next task.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>"
```

(No unit test — pure JSX markup. Visual smoke covered by Task 6.)

---

## Task 3: CharmanderDeck composition component

Composes `<CharmanderSvg />` (front layer) + 3D-tilted HTML vinyl div with marker (back layer) + ON AIR indicator. Wires `scratchDurationFromBpm` to the marker's inline `animationDuration` style.

**Files:**
- Create: `apps/desktop/renderer/components/player/CharmanderDeck.jsx`

- [ ] **Step 1: Create the component**

Create `apps/desktop/renderer/components/player/CharmanderDeck.jsx`:

```jsx
import React from 'react';
import CharmanderSvg from './CharmanderSvg.jsx';
import { scratchDurationFromBpm } from '../../utils/scratchTiming.js';

/**
 * DJ Mode hero: pixel-art Charmander scratching a CSS-3D-tilted vinyl,
 * with an ON AIR indicator below. Drop-in replacement for ClockHero
 * when `mode === 'dj'` in Player.jsx.
 *
 * @param {object} props
 * @param {boolean} props.isPlaying     True while audio is actively playing.
 * @param {number|null} props.bpm        Current track BPM, or null if unknown.
 * @param {boolean} props.isDjSpeaking   True during the TTS narration phase.
 */
export default function CharmanderDeck({ isPlaying, bpm, isDjSpeaking }) {
  const scratchDuration = scratchDurationFromBpm(bpm, isDjSpeaking);
  const markerClass = `cd-marker${isPlaying ? '' : ' paused'}`;

  return (
    <div className="charmander-deck">
      <div className="cd-stage">
        <div className="cd-vinyl">
          <div
            className={markerClass}
            style={{ animationDuration: scratchDuration }}
          />
        </div>
        <CharmanderSvg width={180} height={180} />
      </div>
      <div className={`cd-on-air ${isPlaying ? 'live' : 'idle'}`}>
        <span className="cd-on-air-dot" />ON AIR
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```
cd E:/Claudio && git add apps/desktop/renderer/components/player/CharmanderDeck.jsx && git commit -m "feat(player): CharmanderDeck — composes figure + 3D vinyl + ON AIR

Drop-in replacement for ClockHero when mode==='dj'. Vinyl is an HTML div
underneath the figure (3D-tilted via CSS); marker animation duration is
computed from queue[idx].bpm via scratchDurationFromBpm. ON AIR matches
ClockHero's green-blink idiom for mode-toggle visual consistency.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>"
```

(No unit test — render-only composition. The BPM math it depends on is
covered by scratchTiming.test.mjs. Visual smoke in Task 6.)

---

## Task 4: styles.css — `.player-hero` wrapper + `.charmander-deck` / `.cd-*` rules

Append the new CSS rules. Re-uses the existing `clock-blink` keyframe (already in styles.css for ClockHero's ON AIR dot).

**Files:**
- Modify: `apps/desktop/renderer/styles.css` (append at end)

- [ ] **Step 1: Append CSS rules**

Open `apps/desktop/renderer/styles.css` and append at the very end:

```css
/* ───────── Player · DJ Hero (V2.6) ───────── */

/* Fixed-height wrapper so flipping mode doesn't change Player height.
   ClockHero is ~90px tall, CharmanderDeck is ~140px — wrapper picks the
   larger and vertically centers both. */
.player-hero {
  height: 140px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.charmander-deck {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}

/* Perspective container: enables CSS 3D children (vinyl). */
.cd-stage {
  position: relative;
  width: 200px;
  height: 110px;
  perspective: 600px;
}

/* Charmander SVG sits in front of the tilted vinyl in 2D. */
.cd-stage .charmander-svg {
  position: absolute;
  top: -16px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 2;
}

/* Vinyl: HTML div with radial-gradient body + concentric grooves.
   3D-tilted via rotateX so it looks like a horizontal turntable. */
.cd-vinyl {
  position: absolute;
  bottom: 0;
  left: 50%;
  width: 130px;
  height: 130px;
  border-radius: 50%;
  background:
    radial-gradient(
      circle at center,
      #ff3a3a 0 12%,
      #0a0a0a 12% 13%,
      #1a1a1a 13% 100%
    );
  box-shadow:
    inset 0 0 0 1px #2a2a2a,
    0 0 30px rgba(255, 122, 26, 0.15);
  transform: translateX(-50%) rotateX(65deg);
  transform-style: preserve-3d;
}

/* Concentric vinyl grooves: 1px rings at 5px spacing inside an inset ring. */
.cd-vinyl::before {
  content: '';
  position: absolute;
  inset: 8%;
  border-radius: 50%;
  border: 1px solid #2a2a2a;
  background: repeating-radial-gradient(
    circle at center,
    transparent 0 4px,
    #1f1f1f 4px 5px
  );
}

/* Yellow scratch marker: a short bar from vinyl center outward.
   Animation-duration is injected via inline style by CharmanderDeck. */
.cd-marker {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 40%;
  height: 3%;
  background: #ffcc00;
  transform-origin: 0 50%;
  animation: cd-scratch 1s ease-in-out infinite;
  /* base transform also used by 0% / 100% keyframes for translateY centering */
}
.cd-marker.paused {
  animation-play-state: paused;
}

@keyframes cd-scratch {
  0%   { transform: translateY(-50%) rotate(-60deg); }
  50%  { transform: translateY(-50%) rotate( 60deg); }
  100% { transform: translateY(-50%) rotate(-60deg); }
}

/* Charmander figure animations (referenced by classes inside CharmanderSvg). */
@keyframes c-sway   { 0%, 100% { transform: rotate(-3deg); } 50% { transform: rotate(3deg); } }
@keyframes c-scratch { 0%, 100% { transform: translateX(0); } 50% { transform: translateX(2px); } }
@keyframes c-flame-flicker { 0%, 100% { opacity: 1; transform: scaleY(1); } 50% { opacity: 0.7; transform: scaleY(1.2); } }

.charmander-svg .c-sway  { animation: c-sway 1.8s ease-in-out infinite; transform-origin: 50% 90%; transform-box: fill-box; }
.charmander-svg .c-hand  { animation: c-scratch 0.3s ease-in-out infinite; transform-origin: center; transform-box: fill-box; }
.charmander-svg .c-flame { animation: c-flame-flicker 0.5s ease-in-out infinite; transform-origin: 50% 100%; transform-box: fill-box; }

/* ON AIR — matches ClockHero's green-blink visual idiom. */
.cd-on-air {
  font-family: 'Courier New', monospace;
  font-size: 10px;
  letter-spacing: 2.5px;
  display: flex;
  align-items: center;
  gap: 6px;
}
.cd-on-air-dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 50%;
}
.cd-on-air.live {
  color: #4ade80;
  text-shadow: 0 0 6px rgba(74, 222, 128, 0.4);
}
.cd-on-air.live .cd-on-air-dot {
  background: #4ade80;
  box-shadow: 0 0 6px #4ade80;
  animation: clock-blink 1.5s ease-in-out infinite;  /* reuse existing keyframe */
}
.cd-on-air.idle {
  color: rgba(255, 255, 255, 0.3);
}
.cd-on-air.idle .cd-on-air-dot {
  background: rgba(255, 255, 255, 0.2);
}
```

- [ ] **Step 2: Commit**

```
cd E:/Claudio && git add apps/desktop/renderer/styles.css && git commit -m "style(player): DJ Hero CSS — .player-hero wrapper + .charmander-deck + .cd-*

Adds the styling for the V2.6 DJ Hero:
- .player-hero: 140px fixed-height wrapper (centers ClockHero or
  CharmanderDeck so mode toggle doesn't shift Player height)
- .cd-stage: perspective container for 3D vinyl
- .cd-vinyl: HTML div with radial-gradient body, ::before grooves,
  rotateX(65deg) tilt for horizontal-turntable visual
- .cd-marker: yellow scratch bar; animation-duration injected per-track
  by CharmanderDeck based on BPM
- .charmander-svg .c-sway/.c-hand/.c-flame: figure animations
- .cd-on-air: green-blink matching ClockHero's idiom (reuses clock-blink
  keyframe)

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>"
```

---

## Task 5: Player.jsx integration

Wrap the hero region in `.player-hero` + conditionally render CharmanderDeck vs ClockHero based on `mode`.

**Files:**
- Modify: `apps/desktop/renderer/components/Player.jsx` (around line 647)

- [ ] **Step 1: Add the import**

Open `apps/desktop/renderer/components/Player.jsx`. Find the existing imports near the top (look for `import ClockHero from './player/ClockHero.jsx';`). Add the CharmanderDeck import directly below it:

```jsx
import ClockHero from './player/ClockHero.jsx';
import CharmanderDeck from './player/CharmanderDeck.jsx';
```

- [ ] **Step 2: Replace the bare `<ClockHero />` line with the conditional wrapper**

In `apps/desktop/renderer/components/Player.jsx`, locate this line (around line 647 in the JSX `return`):

```jsx
      <ClockHero isPlaying={isPlaying} />
```

Replace it with:

```jsx
      <div className="player-hero">
        {mode === 'dj'
          ? <CharmanderDeck
              isPlaying={isPlaying}
              bpm={(queue[idx]?.bpm && queue[idx].bpm > 0) ? queue[idx].bpm : null}
              isDjSpeaking={!djPlayed && !!djAudioUrl}
            />
          : <ClockHero isPlaying={isPlaying} />
        }
      </div>
```

- [ ] **Step 3: Smoke check — build doesn't break**

Vite has HMR; if `dev` is running it will hot-reload. If not, do a syntax sanity check:

```
cd E:/Claudio && node -e "import('./apps/desktop/renderer/components/Player.jsx').catch(e => { console.error(e); process.exit(1); })"
```

Expected: parse succeeds (or errors only on unrelated React/JSX runtime expectations — the goal is to catch typos before manual smoke). If this dynamic import errors with `Cannot find module 'react'` or similar JSX-runtime issues, that's fine — Vite handles those at bundle time. What we don't want is a syntax error in our edit.

A simpler check that always works:
```
cd E:/Claudio && node --check apps/desktop/renderer/components/Player.jsx
```

`node --check` doesn't understand JSX; expect a "Unexpected token" error pointing to JSX, NOT a `SyntaxError` pointing to the lines you just edited. If the error message references your new lines, fix the typo.

Practical: just trust HMR. If `dev` is running, switch to Claudio app and look for the change. If anything is broken, the dev console / Vite overlay will show it.

- [ ] **Step 4: Commit**

```
cd E:/Claudio && git add apps/desktop/renderer/components/Player.jsx && git commit -m "feat(player): wire CharmanderDeck for DJ Mode hero

DJ Mode (mode==='dj') now renders <CharmanderDeck /> in the hero region
instead of <ClockHero />. Listen Mode unchanged. Both heroes share a
fixed-height .player-hero wrapper so mode toggle doesn't shift the
Player's vertical layout.

Passes track BPM (queue[idx].bpm filtered for >0) and isDjSpeaking
(!djPlayed && djAudioUrl present) for marker timing.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>"
```

---

## Task 6: Manual E2E visual verification

No automated tests for visual rendering — verify in the running Claudio app.

**Files:** none modified.

- [ ] **Step 1: Confirm dev server + Electron are running**

If you stopped them earlier:
```
cd E:/Claudio && npm run dev
```

Or restart Claudio.exe (it auto-spawns Node + Python via services.js).

- [ ] **Step 2: Open the app, pick "DJ Mode" on WelcomeCard**

Expected:
- WelcomeCard disappears
- Player hero region shows Charmander (the pixel-art DJ pokémon with green headphones + flame) **layered above** a tilted ellipse (the vinyl)
- A small yellow bar (the marker) swings back and forth across the vinyl center
- "● ON AIR" green-blinks below the figure

- [ ] **Step 3: Trigger a chat / autoplay so a track loads**

Send any chat ("放点 Kanye") to get a queue with real BPM values.

Expected:
- Marker swing speed should visibly change between tracks of different BPM
  - Slow track (e.g. BPM 80) → marker takes ~1.5s per back-and-forth
  - Fast track (e.g. BPM 140) → marker zips faster (~0.85s per cycle)

- [ ] **Step 4: Pause playback (click ⏸)**

Expected:
- Marker freezes mid-swing (because `isPlaying === false` → `.paused` class → `animation-play-state: paused`)
- ON AIR dot turns dim grey

- [ ] **Step 5: Resume — marker unfreezes**

Expected:
- Click ▶ → marker resumes from where it stopped
- ON AIR dot goes green-blink again

- [ ] **Step 6: Verify DJ TTS narration phase uses 90 BPM**

When a new chat returns with a `dj_audio_url`, the TTS narration plays first.
During that phase `isDjSpeaking === true` → marker should swing at 90 BPM
pace (~1.33s per cycle), independent of any track's BPM.

- [ ] **Step 7: Switch back to Listen Mode**

Way to switch mid-session:
```
curl --noproxy "*" -X POST http://127.0.0.1:8080/api/prefs/mode -H "Content-Type: application/json" -d '{"value":"listen"}'
```
Then fully quit Claudio.exe and re-open. WelcomeCard appears; click "Listen Mode".

Expected:
- Player hero region now shows the digital clock (HH:MM + date + ON AIR)
- Player overall height is unchanged from DJ Mode (the `.player-hero` wrapper keeps it stable)

- [ ] **Step 8: Confirm WelcomeCard's DJ Charmander still works**

Open the WelcomeCard one more time (re-pick mode). The DJ Charmander on
the right side of the welcome screen should still animate the same as
before — this refactor only added new files; nothing in WelcomeCard.jsx
was changed.

- [ ] **Step 9: If all green, write a note in the smoke report**

Append a new section to `data/dj_smoke_report.md`:

```markdown
## 9. V2.6 DJ Hero Charmander manual verification

- DJ Mode hero region shows the pixel-art Charmander + 3D vinyl + green-blink ON AIR ✓
- Marker swing tempo audibly tracks queue[idx].bpm (faster on fast tracks, slower on slow tracks) ✓
- DJ TTS narration phase uses 90 BPM scratch pace ✓
- Pause freezes marker (animation-play-state: paused) ✓
- Listen Mode keeps ClockHero; Player height stable across mode toggle ✓
- WelcomeCard's own Charmander unaffected ✓

Commits: <SHA1 scratchTiming> <SHA2 CharmanderSvg> <SHA3 CharmanderDeck> <SHA4 CSS> <SHA5 Player wire>
```

- [ ] **Step 10: Commit the smoke note**

```
cd E:/Claudio && git add data/dj_smoke_report.md && git commit -m "docs(smoke): V2.6 DJ Hero Charmander verified end-to-end

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>"
```

---

## Self-Review (run by plan author after writing)

**Spec coverage check:**

| Spec requirement | Implemented in |
|---|---|
| `<CharmanderDeck>` component, `{isPlaying, bpm, isDjSpeaking}` props | Task 3 |
| `<CharmanderSvg>` reusable presentational figure | Task 2 |
| Vinyl as HTML div + CSS 3D `rotateX(65deg)` | Task 4 (CSS) + Task 3 (markup) |
| Charmander stays SVG, `position: absolute; z-index: 2` | Task 4 (CSS) |
| Marker `cd-scratch` keyframe ±60° swing | Task 4 |
| `scratchDurationFromBpm(bpm, isDjSpeaking)` BPM math + 90/120 fallbacks + bpm≤0 guard | Task 1 |
| `.player-hero` 140px fixed-height wrapper | Task 4 (CSS) + Task 5 (markup) |
| `mode === 'dj'` conditional render in Player.jsx | Task 5 |
| ON AIR matches ClockHero green-blink | Task 4 (reuses `clock-blink` keyframe) |
| `.paused` class on marker when `!isPlaying` | Task 3 (markerClass concat) + Task 4 (CSS rule) |
| `bpm === -1` sentinel falls back | Task 1 (test + impl) |
| Listen Mode untouched | Task 5 (only changes hero region) |
| WelcomeCard untouched | No task touches WelcomeCard.jsx |

**Placeholder scan:** none — all code blocks contain full code, all commands shown verbatim.

**Type / signature consistency:**
- `scratchDurationFromBpm(bpm, isDjSpeaking)` — defined Task 1, imported in Task 3 ✓
- `CharmanderSvg({width, height})` — defined Task 2, used in Task 3 with `width={180} height={180}` ✓
- `CharmanderDeck({isPlaying, bpm, isDjSpeaking})` — defined Task 3, used in Task 5 ✓
- Class names `.player-hero`, `.charmander-deck`, `.cd-stage`, `.cd-vinyl`, `.cd-marker`, `.cd-on-air`, `.cd-on-air-dot`, `.c-sway`, `.c-hand`, `.c-flame` — consistent across CSS (Task 4) + JSX (Tasks 2, 3) ✓
