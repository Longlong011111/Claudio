# V2.6 DJ Hero: Charmander on the Decks

**Date:** 2026-05-28
**Status:** Design approved (visual companion brainstorm), ready for plan

## Goal

Give DJ Mode a distinct visual identity by replacing the ClockHero with a
hero-sized Charmander DJ figure — turntable visualization synced to the
current track's BPM, mode-indicating animations, and a clear contrast
against Listen Mode (which keeps the existing ClockHero).

## Non-goals

- **Realtime audio amplitude reactivity.** Marker movement is driven by
  the track's BPM metadata, not by a Web Audio AnalyserNode reading the
  current waveform. Connecting the marker to the analyser is V2.7+ polish.
- **Listen Mode visual changes.** The ClockHero (HH:MM + date + ON AIR
  light) keeps its current behavior. Charmander only renders when
  `mode === 'dj'`.
- **Dynamic Charmander costume / mood reactions.** No swapping outfits by
  genre, no facial expression changes on skip / heart. Pure DJ-on-decks loop.
- **DJ Mode landing-screen Charmander redesign.** The existing
  WelcomeCard's DJ Charmander stays as-is; this work is about the Player.

## Architecture

```
Player.jsx (mode='dj' && djPlayed)        Player.jsx (mode='listen' OR DJ-speak)
┌────────────────────────────┐            ┌────────────────────────────┐
│  CLAUDIO·CH 01    DJ MODE  │            │  CLAUDIO·CH 01  LISTEN MODE│
│                            │            │                            │
│      ╱ ╲   (Charmander     │            │        14:32               │
│     ( ▼ )  on decks)       │            │     WED · 28-MAY-2026      │
│      ╲_╱                   │            │        ● ON AIR             │
│   ╭───────╮ (vinyl 3D      │            │                            │
│   ╰───────╯  ellipse with  │            │                            │
│       ▬       marker)      │            │                            │
│     ● ON AIR               │            │                            │
│ ────────────────────────── │            │ ────────────────────────── │
│ [cover] Track Name         │            │ [cover] Track Name         │
│ controls...                │            │ controls...                │
└────────────────────────────┘            └────────────────────────────┘
```

Hero region renders:

- **Listen Mode**: existing `<ClockHero />` unchanged.
- **DJ Mode**: new `<CharmanderDeck />` component.

**Layout stability**: ClockHero's natural height is ~90px (40px digits +
12px date + 12px ON AIR + padding). CharmanderDeck needs more vertical room
for the vinyl + figure (~140px). To avoid Player height jumping when the
user flips modes, **both heroes inhabit a fixed-height wrapper `.player-hero`
(140px) added in Player.jsx**. ClockHero gets vertically centered inside it
(unchanged otherwise); CharmanderDeck fills it.

Both components consume `isPlaying`; CharmanderDeck additionally consumes
`bpm` (from current track meta) and an `isDjSpeaking` flag (for the TTS
narration phase when no track BPM is available).

## Components

### 1. `apps/desktop/renderer/components/player/CharmanderDeck.jsx` (new)

Drop-in replacement for ClockHero when `mode === 'dj'`. Public props:

```jsx
<CharmanderDeck
  isPlaying={boolean}     // true while audio is playing (mute / pause aware)
  bpm={number | null}     // current track BPM from queue[idx].bpm
  isDjSpeaking={boolean}  // true while the TTS narration audio is the active source
/>
```

Internal structure:

```jsx
<div className="charmander-deck">
  <div className="cd-stage">              {/* perspective container */}
    <div className="cd-vinyl">              {/* HTML div, CSS 3D */}
      <div className="cd-marker" style={{ animationDuration: scratchDuration }} />
    </div>
    <CharmanderSvg />                       {/* 2D pixel-art SVG, position:absolute, z-index:2 */}
  </div>
  <div className={`cd-on-air ${isPlaying ? 'live' : 'idle'}`}>
    <span className="cd-on-air-dot" />ON AIR
  </div>
</div>
```

**Why vinyl is HTML div + CSS, not SVG**: SVG `<g>` elements have inconsistent
support for CSS 3D `transform-style: preserve-3d` + `rotateX/rotateZ` in
Chromium. Verified empirically during brainstorm — the SVG-internal 3D version
didn't render. An HTML div with `border-radius: 50%` + `radial-gradient`
backgrounds renders the same vinyl visual and supports 3D transforms cleanly.

**Why Charmander stays SVG**: it's intentional 2D pixel art (44×44 viewBox).
3D would distort the pixel grid. Charmander uses `position: absolute; z-index: 2`
to layer above the vinyl div without entering its 3D context.

### 2. `apps/desktop/renderer/components/player/CharmanderSvg.jsx` (new)

Pure-presentational extraction of the WelcomeCard's existing DJ Charmander
SVG markup. Just the body / horns / belly / eyes / nose / headphones / arms /
flame — **no vinyl group, no static turntable rectangles**. Animations
(`c-sway`, `c-hand`, `c-flame`) stay class-driven from CSS so the same SVG
can be reused if needed elsewhere.

Splitting this out means:
- WelcomeCard can keep its existing inline SVG (no breaking change there)
  OR migrate to the shared component (V2.7 cleanup)
- CharmanderDeck imports just the figure, composes its own vinyl below
- Tests / Storybook of CharmanderSvg are trivial (no parent dependencies)

### 3. CSS: `apps/desktop/renderer/styles.css` (extend)

New classes (namespaced `charmander-deck` / `cd-*` to avoid clashing with
`welcome-dj-*`):

```css
.charmander-deck {
  display: flex;
  flex-direction: column;
  align-items: center;
  /* same vertical footprint as .clock-hero — measure existing and match */
}

.cd-stage {
  position: relative;
  width: 200px;
  height: 160px;
  perspective: 600px;       /* enables 3D children */
}

.cd-vinyl {
  position: absolute;
  bottom: 0;
  left: 50%;
  transform: translateX(-50%) rotateX(65deg);  /* tilt to horizontal */
  transform-style: preserve-3d;
  width: 130px;
  height: 130px;
  border-radius: 50%;
  background:
    radial-gradient(circle at center,
      #ff3a3a 0 12%,             /* red label */
      #0a0a0a 12% 13%,           /* label edge */
      #1a1a1a 13% 100%);         /* main vinyl body */
  box-shadow:
    inset 0 0 0 1px #2a2a2a,
    0 0 30px rgba(255,122,26,0.15);
}

.cd-vinyl::before {
  /* concentric grooves */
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

.cd-marker {
  /* yellow scratch bar from vinyl center outward */
  position: absolute;
  top: 50%;
  left: 50%;
  width: 40%;
  height: 3%;
  background: #ffcc00;
  transform-origin: 0 50%;
  /* JS sets animation-duration from track BPM; default to 1s = 60 BPM scratch */
  animation: cd-scratch 1s ease-in-out infinite;
}

@keyframes cd-scratch {
  0%   { transform: translateY(-50%) rotate(-60deg); }
  50%  { transform: translateY(-50%) rotate( 60deg); }
  100% { transform: translateY(-50%) rotate(-60deg); }
}

.cd-marker.paused {
  animation-play-state: paused;
}

/* Charmander SVG sits in front of the tilted vinyl, in 2D */
.cd-stage .charmander-svg {
  position: absolute;
  top: 0;
  left: 50%;
  transform: translateX(-50%);
  z-index: 2;
}

/* Wrapper added in Player.jsx so ClockHero / CharmanderDeck don't make the
   player jump height when toggling mode. Both heroes live inside it. */
.player-hero {
  height: 140px;
  display: flex;
  align-items: center;
  justify-content: center;
}

/* ON AIR styled identically to .clock-onair to keep the live/idle dot
   familiar — green blink when isPlaying, dim when paused. */
.cd-on-air {
  font-family: 'Courier New', monospace;
  font-size: 10px;
  letter-spacing: 2.5px;
  margin-top: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
.cd-on-air-dot {
  display: inline-block;
  width: 6px; height: 6px;
  border-radius: 50%;
}
.cd-on-air.live      { color: #4ade80; text-shadow: 0 0 6px rgba(74,222,128,0.4); }
.cd-on-air.live .cd-on-air-dot {
  background: #4ade80;
  box-shadow: 0 0 6px #4ade80;
  animation: clock-blink 1.5s ease-in-out infinite;  /* reuse existing keyframe */
}
.cd-on-air.idle      { color: rgba(255, 255, 255, 0.3); }
.cd-on-air.idle .cd-on-air-dot { background: rgba(255, 255, 255, 0.2); }
```

### 4. `Player.jsx` integration

Three small changes:

**(a)** Import the new component:
```jsx
import CharmanderDeck from './player/CharmanderDeck.jsx';
```

**(b)** Compute current BPM + speaking flag:
```jsx
const currentTrack = queue[idx];
const currentBpm   = (currentTrack?.bpm && currentTrack.bpm > 0) ? currentTrack.bpm : null;
const isDjSpeaking = !djPlayed && !!djAudioUrl;
```

**(c)** Conditional render in the JSX, wrapped in the fixed-height hero:
```jsx
<div className="player-hero">
  {mode === 'dj'
    ? <CharmanderDeck isPlaying={isPlaying} bpm={currentBpm} isDjSpeaking={isDjSpeaking} />
    : <ClockHero isPlaying={isPlaying} />
  }
</div>
```

The previous bare `<ClockHero isPlaying={isPlaying} />` line is replaced by
the wrapper above. No other Player logic changes — the audio plumbing,
crossfade, prefs read are all unchanged.

## Marker timing logic

`CharmanderDeck` computes the marker's CSS animation-duration from BPM:

```js
const SCRATCH_DEFAULT_BPM = 90;       // mid-tempo "DJ talking pace" fallback
const SCRATCH_LISTEN_FALLBACK_BPM = 120;  // when track has no bpm at all

function durationFromBpm(bpm) {
  // animation = one full back-and-forth scratch. Use BPM/60 Hz = beats/sec,
  // and one scratch cycle = 2 beats (one swing each way), so:
  //   period_seconds = 2 / (bpm/60) = 120 / bpm
  return `${(120 / bpm).toFixed(2)}s`;
}

const effectiveBpm =
  isDjSpeaking ? SCRATCH_DEFAULT_BPM :
  bpm          ? bpm :
                 SCRATCH_LISTEN_FALLBACK_BPM;

const scratchDuration = durationFromBpm(effectiveBpm);
```

Applied via inline `style={{ animationDuration: scratchDuration }}` on
`.cd-marker`. When `isPlaying === false`, also add `.paused` class to
freeze the animation.

This handles the three cases:
- **Track has BPM** (98% of library after V2.5.1 backfill): marker swings
  at that BPM. Fast techno → fast scratching; slow ballad → slow scratching.
- **DJ TTS speaking phase**: `isDjSpeaking === true` → 90 BPM (human speech
  cadence). Smooth handoff into the next track's real BPM when the song
  starts.
- **Track BPM missing** (the 2% backfill misses): falls back to 120 BPM —
  a generic upbeat pace.

## Failure handling

| Failure | Effect |
|---|---|
| `queue[idx].bpm` is `null` / undefined | Use `SCRATCH_LISTEN_FALLBACK_BPM` (120) — visually fine |
| `queue[idx]` itself undefined (queue empty) | Same fallback path; no crash |
| Chromium too old / 3D unsupported | Vinyl renders as flat circle (no `rotateX`), still spins via marker animation — degrades gracefully |
| `bpm === -1` (analysis-failed sentinel) | Treat as missing → fallback BPM |
| User minimizes window | CSS animation pauses with the tab per browser; resumes on focus |

## Testing strategy

### Component tests (Vitest + jsdom)

- `CharmanderDeck.test.jsx`:
  - Renders without crash given `{isPlaying:true, bpm:120, isDjSpeaking:false}`
  - Marker `animation-duration` reflects BPM via inline style (1s for 120 BPM)
  - `isPlaying=false` adds `.paused` class to marker
  - `isDjSpeaking=true` overrides BPM to 90
  - `bpm=null` falls back to 120
  - `bpm=-1` (sentinel) falls back to 120
  - ON AIR live/idle class toggles with `isPlaying`

- `CharmanderSvg.test.jsx`:
  - Renders the expected SVG markup (snapshot)
  - Animation classes (`c-sway`, `c-hand`, `c-flame`) present on the right elements

### Manual visual check

1. Switch to DJ Mode via WelcomeCard → confirm Charmander appears in hero
   region (where ClockHero was)
2. Play a known fast track (BPM ≥ 130) → marker should visibly scratch
   faster than on a slow track (BPM ≤ 80)
3. Trigger DJ TTS narration (chat-driven new queue) → during the speak
   phase marker swings at 90 BPM pace; transitions to the song's BPM when
   playback starts
4. Switch back to Listen Mode → ClockHero returns, Charmander gone, no layout
   jump
5. Pause via the player ⏸ button → marker freezes, charmander still
   visible (mood: "decks paused, DJ standing by")

## Migration / rollout

1. Land the new files + Player.jsx edit + CSS.
2. Restart Electron + Vite — HMR will swap the components live for
   already-open sessions.
3. No DB / server changes; pure UI.
4. WelcomeCard's existing inline Charmander SVG stays intact — V2.7 can
   refactor it to import the shared `CharmanderSvg` component.

## V2.7 / future

- **AnalyserNode-driven marker**: tap into Player's existing `analyserARef` /
  `analyserBRef` (already feeding VU bars), drive marker swing amplitude /
  speed from realtime bass frequency energy. More dynamic, more DJ-feel.
- **Charmander mood reactions**: facial expression / pose changes on user
  skip, heart, mode toggle.
- **Genre-tinted vinyl label**: red label dynamically colored by inferred
  genre or mood from current track's feat_vec.
- **Compact mode**: smaller Charmander when window is minimized to dock-pet
  size.
