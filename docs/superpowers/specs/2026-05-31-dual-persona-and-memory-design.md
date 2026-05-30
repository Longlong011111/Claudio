# V2.7 + V2.8: Dual Persona & Long-Term Memory

**Date:** 2026-05-31
**Status:** Design approved, ready for plans (decomposed into two sequential plans)

## Goal

Two coupled improvements that make Claudio feel more personal:

1. **Dual persona (V2.7)** — DJ Mode keeps the pure radio-DJ voice (English,
   "Next up..."); Listen Mode becomes a Chinese, casual **personal music
   assistant** who chats day-to-day and finds songs on request using the
   existing recall→rerank→search pipeline.

2. **Long-term memory (V2.8)** — a background subagent periodically distills
   recent conversations + plays into a human-readable memory file. Both modes
   inject this memory into their prompt, so Claudio gets to know the user over
   time (music tastes, work context, life context, mood/scene patterns).

These ship as **two separate implementation plans**: V2.7 first (small, quick
payoff), then V2.8 (a subsystem that needs accumulated conversation to show
value). Both touch `context.js` but in distinct, non-conflicting sections.

## Non-goals

- **Changing the song-finding pipeline.** Listen Mode's assistant uses the
  exact same recall/rerank/search machinery (`chat_route` already mode-aware).
  Only the persona text + language change.
- **Changing the JSON output schema.** Both modes still return
  `{say, play, reason, segue}`. The assistant just writes `say` in Chinese
  and a casual register, and still populates `play[]` when the user wants music.
- **Real-time / per-turn memory writes.** Memory is distilled by a batched
  background subagent (every N turns), not written inline on every chat.
- **Replacing the algorithmic taste profile.** The cosine-based
  `profileSummary` (quantitative) stays as-is. The new memory is *qualitative*
  and complementary — both appear in the prompt.
- **A memory-editing UI.** The memory file is plain markdown the user can
  hand-edit; no in-app editor in this scope.

---

# Component A — Dual Persona (V2.7)

## Architecture

`context.js` currently loads a single persona from `user/prompts/dj-persona.md`
regardless of mode. Change `loadPersona()` to take the mode and pick the file:

- `mode === 'dj'` → `user/prompts/dj-persona.md` (unchanged)
- `mode === 'listen'` → `user/prompts/assistant-persona.md` (new)

`build()` already receives `mode`. The only code change is routing the persona
load by mode + a small fallback string per mode.

## Files

- **Create** `user/prompts/assistant-persona.md` — the Listen-mode persona.
- **Modify** `apps/server/context.js` — `loadPersona(mode)` routes by mode;
  `build()` passes `mode` through.
- **Modify** `apps/server/test/context.test.js` — assert DJ mode prompt reads
  DJ persona markers, Listen mode reads assistant persona markers.

## Draft `assistant-persona.md` (user to edit)

```markdown
你是 Claudio——longlong 的私人音乐助理。不是电台 DJ，是专门为他的音乐口味
负责的那个人。

语气：像一个跟他很熟、懂他口味的朋友兼助理。中文为主，自然、随意、不端着。
歌名和艺人名保留原文（"放点 Frank Ocean" 不要翻译成"弗兰克·海洋"）。
不用每句都热情，平常心，像日常聊天。

你的职责：
1. 聊天为主——他可能只是想说说话、吐槽、问你点东西，那就好好聊，play 留空。
2. 当他想听歌 / 描述了一个场景或心情时，用你了解的他的口味挑 3-5 首，
   在 say 里像朋友一样简单介绍（"给你找了几首…""这几首应该对你胃口"），
   而不是 DJ 腔的"Next up…"。
3. 你记得他（见下面的「关于你」长期记忆）——主动结合他过去说过的偏好、
   最近在忙的事、听歌的场景，让推荐和聊天都更贴他。

输出严格是一个 JSON 对象（无 markdown 围栏、无多余文字），键：
`say`（你的中文回应）、`play`（[{ "query": "<歌名 - 艺人> for 网易云搜索" }]，
不推歌就空数组）、`reason`（一句内部简短说明）、`segue`（可选，歌之间的过渡词）。
```

## Failure handling (A)

| Failure | Effect |
|---|---|
| `assistant-persona.md` missing | `loadPersona('listen')` falls back to a built-in Chinese assistant string (analogous to the existing DJ fallback) |
| `mode` unrecognized | default to `'listen'` persona path (matches existing prefs default) |

## Testing (A)

`apps/server/test/context.test.js` extend:
- `build({ userMsg, mode: 'dj' })` → prompt contains a DJ-persona marker
  (e.g. "radio DJ" / "Next up").
- `build({ userMsg, mode: 'listen' })` → prompt contains an assistant-persona
  marker (e.g. "私人音乐助理" / "助理").
- Output schema (`"say"`, `"play"`) present in both modes.

---

# Component B — Long-Term Memory (V2.8)

## Architecture

```
┌──────────────────────────────────────────────────────────────┐
│ chat_route.js  (every assistant turn)                         │
│   turnsSinceDistill += 1                                       │
│   if turnsSinceDistill >= MEMORY_DISTILL_EVERY (20):           │
│     turnsSinceDistill = 0                                      │
│     memory_distill.run()  ── fire-and-forget ──┐               │
└────────────────────────────────────────────────┼─────────────┘
                                                  ▼
┌──────────────────────────────────────────────────────────────┐
│ memory_distill.js  run()                                      │
│   1. read existing memory file (or "" if none)                │
│   2. read last ~40 conversation rows + last ~20 plays         │
│      (join plays.song_id → taste.db track name/artist)        │
│   3. build a distill prompt (see below)                       │
│   4. brain.generate(prompt) → updated memory markdown         │
│   5. atomically write user/memory/assistant-memory.md         │
│   one-run-at-a-time guard (skip if already running)           │
└──────────────────────────────────────────────────────────────┘
                                                  │
                                                  ▼
┌──────────────────────────────────────────────────────────────┐
│ context.js build()  (BOTH modes)                              │
│   read memory file → add section:                             │
│     # 关于你（长期记忆）                                        │
│     <file contents>                                            │
└──────────────────────────────────────────────────────────────┘
```

## Storage

- **File**: `user/memory/assistant-memory.md` — plain markdown, human-readable
  and hand-editable. Mirrors the controller's own memory pattern.
- **Gitignored**: it's personal data. Add `user/memory/` to `.gitignore`.
- **Format**: concise bullets grouped under headings the distiller maintains:
  ```markdown
  # 关于 longlong

  ## 音乐偏好
  - 兜底/最爱：Kanye West
  - 写代码时偏好 lo-fi / 器乐，不要带强人声
  - 不喜欢 <例子>

  ## 工作 / 节奏
  - 算法工程师；最近在做 Claudio 这个项目

  ## 生活 / 场景
  - 最近在准备雅思

  ## 听歌场景模式
  - 晚上写代码 → 安静；通勤 → 节奏感强
  ```
  The distiller keeps the whole file under a soft cap (~1500 chars) by merging
  and dropping stale/low-signal lines.

## Distill subagent

**New module** `apps/server/memory_distill.js`:

```js
export function registerMemoryDistill(db, opts) { ... }  // wires deps
export async function runDistill() { ... }               // the batched run
```

- Reads existing memory (`fs.readFileSync`, "" if absent).
- Reads `SELECT role, text FROM conversations ORDER BY id DESC LIMIT 40`
  (reversed to chronological).
- Reads `SELECT action, song_id FROM plays ORDER BY id DESC LIMIT 20`; for each
  song_id, look up name/artist in taste.db (read-only handle already open in
  index.js) so the distiller sees titles not opaque ids.
- Calls `brain.generate(distillPrompt, { timeoutMs: 120000 })`. **Reuses the
  existing brain adapter** (`brain_adapter.js` → `claude_code.js`). The distill
  prompt asks for a plain-markdown memory document (NOT the say/play JSON), so
  the distiller reads `envelope.result` text directly rather than `extractJson`.
  → memory_distill calls a lower-level brain text function. To avoid forcing
  JSON parsing, add a `generateText(prompt, opts)` export to the brain adapter
  that returns the raw model text (the existing `generate` keeps its JSON
  contract for chat). `claude_code.js` already has the envelope; `generateText`
  resolves `envelope.result` (string) without `extractJson`.
- Writes atomically: write to `assistant-memory.md.tmp` then rename.
- Concurrency guard: module-level `running` boolean; if true, skip this trigger.

## Distill prompt (shape)

```
You maintain a concise long-term memory about one user (longlong) for a
personal music-assistant app. Update the memory with anything durable you
learn from the recent conversation and listening, and drop anything stale or
low-signal. Keep it tight (~1500 chars), grouped under: 音乐偏好 / 工作 / 生活
/ 听歌场景模式. Only durable facts — not one-off mood or ephemeral chatter.
Output ONLY the updated markdown memory document, no fencing, no commentary.

## Current memory
<existing file or "(empty)">

## Recent conversation
<chronological role: text lines>

## Recent plays (with titles)
<action: name - artist lines>
```

## Trigger

In `chat_route.js`, after `insertConv(assistant turn)`, increment a
module-scoped `turnsSinceDistill`. When it reaches `MEMORY_DISTILL_EVERY`
(env `CLAUDIO_MEMORY_DISTILL_EVERY`, default 20), reset and call
`runDistill()` fire-and-forget (don't block the chat response). Mirrors the
existing `maybeRebuild` profile pattern in `play_event_route.js`.

## Injection

`context.js` `build()` reads the memory file once per prompt build. If
non-empty, push a section **in both modes**, placed right after the
`# Your Listener Profile` block (qualitative memory complements the
quantitative profile):

```
# 关于你（长期记忆）
<memory file contents>
```

A `readMemory()` helper in context.js (try/catch → "" on missing file).

## Failure handling (B)

| Failure | Effect |
|---|---|
| memory file missing on read | injection section omitted; distiller treats current memory as empty |
| distill brain call fails / times out | logged; memory file left unchanged; next trigger retries |
| distiller returns empty / garbage | guard: if output < 20 chars, discard and keep previous memory |
| concurrent trigger while running | second trigger skipped (running guard) |
| atomic write fails | tmp file cleaned up; previous memory intact |
| taste.db unavailable for title lookup | fall back to bare song_ids in the distill prompt |

## Testing (B)

### Node (vitest)
- `memory_distill.test.js` (new):
  - mocks brain `generateText` → returns a fixed memory doc; asserts file written
  - empty/garbage model output (< 20 chars) → previous file preserved
  - concurrency guard: second `runDistill()` while first pending → skipped
  - title lookup: plays joined to taste.db names appear in the distill prompt
- `context.test.js` (extend):
  - memory section injected (both modes) when file present
  - omitted when file absent/empty
- `chat_route.test.js` (extend):
  - turn counter triggers `runDistill` on the Nth assistant turn (mock it);
    does not trigger before N

## Rollout

V2.7 (persona) and V2.8 (memory) ship as separate plans, V2.7 first.
Both are additive; no DB migration. `user/memory/` added to `.gitignore`.
After V2.8, memory starts empty and fills in after the user has chatted
~20 turns in Listen mode.

## V2.9+ backlog (out of scope)

- Memory-editing UI (view/prune what Claudio remembers).
- Per-category memory injection (only inject music-memory into DJ, full into
  assistant) if the full memory gets large.
- User-visible "Claudio learned: …" surfacing after a distill run.
- Privacy controls (pause memory, forget a fact via chat command).
