# Welcome Screen Design

**Date:** 2026-05-12
**Status:** Design approved, ready for plan

## Goal

A profile-card welcome screen shown as a modal overlay on every Claudio launch.
Click **DJ Mode** or **Listen Mode** to dismiss and enter the app. No
auto-dismiss — user must explicitly pick a mode (Plan A).

The card serves two purposes:
- **Personality showcase**: hand-curated bio, genre tags, animated DJ
  Charmander, pixel-art "Claudio" lettering with a peeking background clock —
  establishes "this is a personal radio with taste, not Spotify".
- **Mode picker**: forces an intentional choice every session. LISTENER count
  ticks up per-launch so the user sees their own "audience size".

## Non-goals

- **Auto-dismiss / countdown.** Plan B from brainstorming was rejected; user
  must click to proceed.
- **About panel / manual recall of the welcome card.** The card only appears
  at launch. No top-bar button or settings entry to re-trigger it.
- **Real genre-tag computation from `profile.tag_weights`.** The 8 displayed
  tags are a curated static list (user authored): `BULLY / Kanye / Arfo /
  R&B / JAZZ-HIPHOP / NEO-CLASSICAL / AMBIENT 白噪音 / 90S 华语`. Data-driven
  tags are V2.
- **Real `ON AIR` and `GENRES` values.** `24/7` and `∞` are decorative.
- **Esc-to-dismiss / backdrop click-to-dismiss.** Same reason as no
  auto-dismiss: the choice is the point.
- **DJ-mode algorithm fixes.** The DJ button persists the pref via the
  existing `POST /api/prefs/mode` route; downstream DJ-mode behavior is
  governed by the V2.5 spec and its known limitations.

## Architecture

```
                   ┌────────────────────────────────┐
                   │  state.js initDb()             │
                   │   on every Node boot:          │
                   │     INSERT INTO prefs          │
                   │       ('listener_count', '1')  │
                   │     ON CONFLICT DO             │
                   │       UPDATE SET value = +1    │
                   └──────────────┬─────────────────┘
                                  │
                          GET /api/prefs (already exists)
                                  │
                                  ▼
                   ┌────────────────────────────────┐
                   │  App.jsx                       │
                   │   state: showWelcome (true)    │
                   │   state: listenerCount         │
                   │   onModeSelect(next):          │
                   │     setMode(next)              │
                   │     changeMode(next) → POST    │
                   │     setShowWelcome(false)      │
                   └──────────────┬─────────────────┘
                                  │
                                  ▼
                   ┌────────────────────────────────┐
                   │  WelcomeCard.jsx               │
                   │   Modal overlay + card         │
                   │   Mode buttons + onSelect cb   │
                   │   Pixel clock background       │
                   │   DJ Charmander animations     │
                   │   Mouse-follow spotlight       │
                   └────────────────────────────────┘
```

The welcome card is a self-contained component invoked by App; it doesn't read
or write prefs directly, just renders props and calls back on selection.
App.jsx owns the welcome lifecycle (`showWelcome` flag, pref read/write).

## Schema

`state.db.prefs` gains one new key:

| Key | Default | Lifecycle |
|---|---|---|
| `listener_count` | `'1'` on first ever launch | Auto-incremented on every Node boot |

No new tables. The increment uses SQLite UPSERT semantics so a single
statement handles both first-run and subsequent runs:

```sql
INSERT INTO prefs (key, value) VALUES ('listener_count', '1')
ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT);
```

Runs once per `initDb()` call (i.e., once per Node startup, i.e., once per
Electron launch).

## Components

### 1. `apps/server/state.js` — pref autoincrement

Inside `initDb(dbPath)`, after the existing `ensurePrefsTable` block, add the
UPSERT statement shown above. Idempotent across runs because the row always
exists after the first call.

### 2. `apps/server/prefs_route.js` — read-side only

`GET /api/prefs` already returns all rows from the prefs table; no change
needed. The frontend reads `prefs.listener_count` directly from this response.

POST does NOT need to whitelist `listener_count` (the frontend never writes
it; server-side autoincrement is the only writer). Keep the existing
`KNOWN_KEYS = {'mode', 'dj_talk_every'}` whitelist as-is.

### 3. `apps/desktop/renderer/components/WelcomeCard.jsx` — new

```jsx
function WelcomeCard({ listenerCount, onModeSelect }) {
  const cardRef = useRef(null);
  const [now, setNow] = useState(new Date());

  // Real-time clock updates every 30s.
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

  const hhmm = `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`;

  return (
    <div className="welcome-overlay">
      <div className="welcome-bg-clock">{hhmm}</div>
      <div className="welcome-card" ref={cardRef}>
        {/* avatar + title + tagline */}
        {/* bio + DJ Charmander */}
        {/* stats (LISTENER uses listenerCount prop) */}
        {/* genre tags */}
        {/* mode buttons → onModeSelect('dj') or 'listen' */}
        <div className="attribution">CLAUDE × LONGLONG</div>
      </div>
    </div>
  );
}
```

Visual details (per approved v7 mockup):
- Modal backdrop: `rgba(0,0,0,0.5)` covering the whole app, click does NOT dismiss
- Card width: 100% of available width, max 380px (fits 桌宠 420×740 frame)
- Card has a base radial-gradient dot stipple (`8px` grid, `0.06` opacity)
- A `::before` pseudo-element renders a denser GREEN dot pattern, masked by a
  `radial-gradient(circle 110px at var(--mx) var(--my), black, transparent)`
  so dots only show within 110px of the cursor
- Title: `Press Start 2P` from Google Fonts, 22px, white, solid (no dot fill
  inside letter shapes)
- Tagline: `● 一开机我就打碟` with a green pulsing dot (1.6s breathe animation)
- DJ Charmander: extended SVG (44×44 viewBox) with head + headphones + body +
  static left arm + animated right arm (`dj-scratch` 0.3s) + vinyl (`dj-spin`
  2.5s linear) + flicker flame (`flame` 0.5s). Wrapped in a `dj-body-sway`
  group (1.8s ease-in-out rotate ±3°) and the outer `dj-svg` itself does
  `dj-bob` (0.5s translateY ±2px). Five concurrent animations.
- Pixel clock (`welcome-bg-clock`): `Press Start 2P`, 90px, opacity 0.13,
  centered above the card, positioned absolutely so the card's top edge
  occludes the lower third of the digits (creates the "peeking out" effect
  from the reference image)
- Tags: 8 pills, `4px 11px` padding, `9.5px` font, `16px` radius. Default
  state: dark background `#15171b`, border `rgba(255,255,255,0.08)`. Hover:
  background tinted green-dark, text green `#5ce29a`, border green-tinted,
  `translateY(-1.5px)` lift, soft green shadow.
- Mode buttons: equally weighted (neither default-highlighted), with subtitle
  text. Hover: border-color shifts green.
- Attribution: `CLAUDE × LONGLONG` micro-text bottom-left, 9px gray.

### 4. `apps/desktop/renderer/App.jsx` — wire welcome lifecycle

```jsx
const [showWelcome, setShowWelcome] = useState(true);
const [listenerCount, setListenerCount] = useState(1);

// In the existing /api/prefs fetch effect, also read listener_count:
useEffect(() => {
  fetch(`${window.claudio.serverUrl}/api/prefs`)
    .then((r) => r.ok ? r.json() : {})
    .then((prefs) => {
      // ... existing mode + djTalkEvery reads ...
      const n = Number(prefs.listener_count);
      if (Number.isInteger(n) && n >= 1) setListenerCount(n);
    })
    .catch(() => { /* keep default */ });
}, []);

async function pickMode(next) {
  await changeMode(next);          // existing helper: POST /api/prefs/mode
  setShowWelcome(false);
}

return (
  <div className="app">
    {showWelcome && (
      <WelcomeCard
        listenerCount={listenerCount}
        onModeSelect={pickMode}
      />
    )}
    {/* existing topbar / Player / Chat */}
  </div>
);
```

`showWelcome` defaults to `true` and is reset on every mount (i.e., every
Vite-served reload). It is NOT persisted — the welcome card is meant to show
every launch. Refreshing in dev tools also re-shows it.

### 5. `apps/desktop/renderer/styles.css` — welcome card styles

A new section (~150 lines) lifted from the v7 mockup, prefixed with
`.welcome-*`. The DJ Charmander SVG ships inside `WelcomeCard.jsx` as JSX
rects, not as an external asset.

Add the Google Fonts import to the top of `index.html` or via CSS:

```css
@import url('https://fonts.googleapis.com/css2?family=Press+Start+2P&display=swap');
```

For offline / CDN-blocked builds, `Courier New` is the fallback in the font
stack — the layout still works but loses the arcade aesthetic.

## Data flow

```
Electron launch
    │
    ▼
Node boot → state.js initDb() → UPSERT listener_count
    │
    ▼
Frontend mount → GET /api/prefs → { mode, dj_talk_every, listener_count }
    │
    ▼
App.jsx setShowWelcome(true), setListenerCount(n)
    │
    ▼
<WelcomeCard /> renders with current listenerCount
    │
    │ user clicks DJ Mode or Listen Mode
    ▼
App.pickMode('dj' | 'listen')
  ├── changeMode(next) → POST /api/prefs/mode
  └── setShowWelcome(false)
    │
    ▼
Player/Chat now visible, mode prop = picked value
```

## Failure handling

| Failure | Effect |
|---|---|
| Google Fonts CDN unreachable | Falls back to `Courier New` monospace; layout intact, less pixelated |
| `prefs.listener_count` query fails | Frontend defaults to `1`; cosmetic only |
| `GET /api/prefs` 500s entirely | Welcome card still renders; listener defaults to 1, mode props inherit prior session pick |
| `POST /api/prefs/mode` fails on user click | Welcome dismisses optimistically (UI state already changed); pref restoration to prior value happens silently on retry next launch. Acceptable — single-session inconsistency. |
| Window too narrow (< 400px wide) | Card max-width is 380px with 16px side padding inside 420-wide window; safe. Genre tags wrap naturally. |
| `<WelcomeCard>` throws | App-level ErrorBoundary (does not yet exist — out of scope) would catch; until then, mounting failure crashes the renderer. Risk accepted given small surface. |

## Testing

### Component test
- `WelcomeCard.test.jsx`: render with `listenerCount={17}`, assert tag count = 8,
  assert mode button labels, assert clicking DJ button calls `onModeSelect('dj')`,
  assert clicking Listen button calls `onModeSelect('listen')`.

### State test
- `state.test.js` extension: after two consecutive `initDb()` calls on the same
  in-memory db, `prefs.listener_count` should be `'2'`. After three: `'3'`.
  Verify first call from a fresh db creates the row with value `'1'`.

### Smoke (manual)
- Restart Claudio, observe welcome card visible
- Click Listen Mode, card dismisses, Player visible
- Restart Claudio again, observe listener count incremented by 1
- Hover mouse over card, observe green spotlight dots
- Hover mouse over a genre tag, observe green tint + lift

## Migration / rollout

1. Land code on `main`
2. Restart Claudio
3. First time after update: `listener_count` row didn't exist → UPSERT
   creates it as `'1'`. User sees `LISTENER 1`.
4. Each subsequent launch: increment. User sees count growing.

No data backfill or migration tool needed.

## Open questions

None at design time. Two parameters likely to want tuning post-ship:

1. **Card max-width 380px**: matches the 420×740 Claudio window with 16px
   side padding. If the window is resized larger, the card stays narrow
   (good for focus) — but a wider card might feel better. Adjust at
   implementation time after looking on real hardware.
2. **Pixel clock opacity 0.13**: visible enough to read, faint enough to
   not compete with the card. If it reads as "broken/leftover content"
   rather than "atmospheric watermark", drop to 0.08.

## Future work (V2 of welcome screen)

- About panel: surface the same card from a top-bar logo click, so user can
  show off their station to a friend mid-session
- Real genre tags from `profile.tag_weights` (top-9)
- Real `GENRES` count from `tag_weights` non-empty keys
- Real `ON AIR` showing actual session duration (`SET LENGTH 12h 34m`)
- Esc key as "click Listen Mode" shortcut for keyboard users
- A subtle CRT scanline overlay (currently considered "too much")
