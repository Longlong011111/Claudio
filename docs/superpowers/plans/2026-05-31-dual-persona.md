# V2.7 Dual Persona Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** DJ Mode keeps the English radio-DJ persona; Listen Mode loads a new Chinese casual personal-music-assistant persona. Same song-finding pipeline + JSON output schema for both — only the persona text and language differ.

**Architecture:** `context.js`'s `loadPersona()` becomes mode-aware: `dj` → existing `user/prompts/dj-persona.md`, `listen` → new `user/prompts/assistant-persona.md`, each with its own built-in fallback string. `build()` already receives `mode` and just threads it into `loadPersona(mode)`.

**Tech Stack:** Node 20 ESM + vitest. No new deps. No DB changes.

**Spec:** [docs/superpowers/specs/2026-05-31-dual-persona-and-memory-design.md](../specs/2026-05-31-dual-persona-and-memory-design.md) (Component A)

---

## File Structure

```
user/prompts/
├── dj-persona.md            # unchanged (English DJ)
└── assistant-persona.md     # NEW (Chinese assistant)
apps/server/
├── context.js               # MODIFY: loadPersona(mode) routes by mode
└── test/context.test.js     # MODIFY: assert per-mode persona markers
```

---

## Task 1: Create the assistant persona file

**Files:**
- Create: `user/prompts/assistant-persona.md`

- [ ] **Step 1: Create the file**

Create `user/prompts/assistant-persona.md` with exactly this content:

```markdown
你是 Claudio——longlong 的私人音乐助理。不是电台 DJ，是专门为他的音乐口味负责的那个人。

语气：像一个跟他很熟、懂他口味的朋友兼助理。中文为主，自然、随意、不端着。歌名和艺人名保留原文（"放点 Frank Ocean" 不要翻译成"弗兰克·海洋"）。不用每句都热情，平常心，像日常聊天。

你的职责：
1. 聊天为主——他可能只是想说说话、吐槽、问你点东西，那就好好聊，play 留空。
2. 当他想听歌 / 描述了一个场景或心情时，用你了解的他的口味挑 3-5 首，在 say 里像朋友一样简单介绍（"给你找了几首…""这几首应该对你胃口"），而不是 DJ 腔的"Next up…"。
3. 你记得他（见上面的「关于你」长期记忆，如果有的话）——主动结合他过去说过的偏好、最近在忙的事、听歌的场景，让推荐和聊天都更贴他。

输出严格是一个 JSON 对象（无 markdown 围栏、无多余文字），键：`say`（你的中文回应）、`play`（[{ "query": "<歌名 - 艺人> for 网易云搜索" }]，不推歌就空数组）、`reason`（一句内部简短说明）、`segue`（可选，歌之间的过渡词）。
```

- [ ] **Step 2: Verify the file is non-empty and readable**

Run:
```
cd E:/Claudio && wc -c user/prompts/assistant-persona.md && head -1 user/prompts/assistant-persona.md
```

Expected: a positive byte count and the first line `你是 Claudio——longlong 的私人音乐助理...`.

- [ ] **Step 3: Commit**

```
cd E:/Claudio && git add user/prompts/assistant-persona.md && git commit -m "feat(persona): add Chinese personal-music-assistant persona for Listen Mode

Listen Mode's persona — casual Chinese assistant who chats day-to-day and
finds songs on request (same pipeline), distinct from the English DJ voice.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>"
```

---

## Task 2: Make `loadPersona` mode-aware in context.js

**Files:**
- Modify: `apps/server/context.js`
- Test: `apps/server/test/context.test.js`

- [ ] **Step 1: Write the failing tests**

Append to `apps/server/test/context.test.js` (inside the file, after the existing `describe` blocks):

```javascript
describe('context.build persona by mode', () => {
  it('DJ mode prompt carries the DJ persona', () => {
    const p = build({ userMsg: 'hi', mode: 'dj' });
    // dj-persona.md describes a "radio DJ"
    expect(p).toMatch(/radio DJ|personal radio/i);
  });

  it('Listen mode prompt carries the assistant persona (Chinese)', () => {
    const p = build({ userMsg: 'hi', mode: 'listen' });
    expect(p).toContain('私人音乐助理');
  });

  it('defaults to the assistant persona when mode is omitted', () => {
    // build() default mode is 'listen' (matches prefs default)
    const p = build({ userMsg: 'hi' });
    expect(p).toContain('私人音乐助理');
  });

  it('both personas still ship the JSON output schema', () => {
    const dj = build({ userMsg: 'hi', mode: 'dj' });
    const listen = build({ userMsg: 'hi', mode: 'listen' });
    for (const p of [dj, listen]) {
      expect(p).toMatch(/"say"/);
      expect(p).toMatch(/"play"/);
    }
  });
});
```

- [ ] **Step 2: Run to verify they fail**

```
cd E:/Claudio && npm test -w apps/server -- context.test.js
```

Expected: the new "Listen mode... 私人音乐助理" and "defaults to..." tests FAIL
(current `loadPersona()` always loads dj-persona.md regardless of mode, so the
Chinese marker is absent). The DJ-mode test may already pass.

- [ ] **Step 3: Make `loadPersona` take a mode + route the file**

In `apps/server/context.js`, replace the persona path constant + `loadPersona` + the `build()` call site.

Find these lines near the top:

```javascript
const PERSONA_PATH = path.resolve(__dirname, '../../user/prompts/dj-persona.md');

const FALLBACK_PERSONA = 'You are Claudio, a personal radio DJ. Keep intros short (1-2 sentences). Return strictly a JSON object.';
```

Replace with:

```javascript
const DJ_PERSONA_PATH        = path.resolve(__dirname, '../../user/prompts/dj-persona.md');
const ASSISTANT_PERSONA_PATH = path.resolve(__dirname, '../../user/prompts/assistant-persona.md');

const DJ_FALLBACK_PERSONA = 'You are Claudio, a personal radio DJ. Keep intros short (1-2 sentences). Return strictly a JSON object.';
const ASSISTANT_FALLBACK_PERSONA = '你是 Claudio——longlong 的私人音乐助理。中文为主，自然随意地聊天；他想听歌时用他的口味挑几首。严格返回一个 JSON 对象。';
```

Find the existing `loadPersona`:

```javascript
function loadPersona() {
  try {
    return fs.readFileSync(PERSONA_PATH, 'utf-8').trim();
  } catch {
    return FALLBACK_PERSONA;
  }
}
```

Replace with:

```javascript
function loadPersona(mode) {
  const isDj = mode === 'dj';
  const personaPath = isDj ? DJ_PERSONA_PATH : ASSISTANT_PERSONA_PATH;
  const fallback    = isDj ? DJ_FALLBACK_PERSONA : ASSISTANT_FALLBACK_PERSONA;
  try {
    return fs.readFileSync(personaPath, 'utf-8').trim();
  } catch {
    return fallback;
  }
}
```

- [ ] **Step 4: Pass `mode` into `loadPersona` inside `build()`**

In `build()`, find:

```javascript
  const persona = loadPersona();
```

Replace with:

```javascript
  const persona = loadPersona(mode);
```

(`mode` is already a destructured parameter of `build()` with default `'listen'`.)

- [ ] **Step 5: Run the new tests to verify they pass**

```
cd E:/Claudio && npm test -w apps/server -- context.test.js
```

Expected: all context tests PASS (existing + 4 new).

- [ ] **Step 6: Run the full server suite for no regression**

```
cd E:/Claudio && npm test -w apps/server
```

Expected: all PASS.

- [ ] **Step 7: Commit**

```
cd E:/Claudio && git add apps/server/context.js apps/server/test/context.test.js && git commit -m "feat(context): mode-aware persona — DJ vs Chinese assistant

loadPersona(mode) loads dj-persona.md for mode='dj' and assistant-persona.md
for mode='listen' (the default), each with its own fallback string. build()
threads its existing mode param through. Output JSON schema unchanged for
both modes.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>"
```

---

## Task 3: Manual E2E verification

No automated coverage for the live LLM voice — verify in the running app.

**Files:** none modified.

- [ ] **Step 1: Ensure servers + app are running**

If not already up: in the dev cmd window `npm run -w apps/desktop dev` (Vite now
on 5174). Electron's services.js spawns Node(8080) + Python(5179). If a port is
held by a stale process, free it first:
```
powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 8080,5179,5174 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }"
```

- [ ] **Step 2: Listen Mode — assistant voice**

In the app, pick **Listen Mode**. Type a casual message in chat, e.g. `今天有点累`.

Expected: the reply (`say`) comes back in **Chinese**, casual/assistant register
(not "Next up..." DJ English). If the user asks for music (`放点轻松的`), it should
still return a `play` queue using the normal pipeline.

- [ ] **Step 3: DJ Mode — unchanged DJ voice**

Switch to DJ Mode (WelcomeCard, or `curl --noproxy "*" -X POST
http://127.0.0.1:8080/api/prefs/mode -H "Content-Type: application/json"
-d '{"value":"dj"}'` then restart app). Trigger autoplay/chat.

Expected: `say` is still **English DJ** voice ("Next up...", short intros) —
no Chinese, behavior identical to before this change.

- [ ] **Step 4: Quick sanity via curl (optional, faster than UI)**

```
cd E:/Claudio && curl -s --noproxy "*" -X POST http://127.0.0.1:8080/api/prefs/mode -H "Content-Type: application/json" -d '{"value":"listen"}' && curl -s --noproxy "*" -X POST http://127.0.0.1:8080/api/chat -H "Content-Type: application/json" -d '{"text":"今天有点累"}' --max-time 120 | python -c "import json,sys; d=json.load(sys.stdin); print('say:', d.get('say','')[:200])"
```

Expected: `say:` text is Chinese, conversational. (Then set mode back to dj if
desired for a DJ-voice spot check.)

- [ ] **Step 5: Note the result**

If both modes behave correctly, V2.7 is done. (No smoke-report append needed for
this small change; the git history + this checkbox suffice. V2.8 memory work
will add its own verification.)

---

## Self-Review (plan author)

**Spec coverage (Component A):**
- ✅ New `assistant-persona.md` (Chinese assistant) → Task 1
- ✅ `loadPersona(mode)` routes dj/listen + per-mode fallback → Task 2
- ✅ `build()` passes mode through → Task 2 Step 4
- ✅ Output JSON schema unchanged for both → Task 2 test (Step 1) asserts it
- ✅ Failure handling: missing file → fallback string per mode → Task 2 Step 3
- ✅ unrecognized mode → assistant persona (non-'dj' → assistant) → Task 2 Step 3 logic
- ✅ Tests assert per-mode markers → Task 2 Step 1

**Placeholder scan:** none — all code + commands shown verbatim.

**Type/signature consistency:**
- `loadPersona(mode)` — defined Task 2 Step 3, called Task 2 Step 4 ✓
- Constants `DJ_PERSONA_PATH` / `ASSISTANT_PERSONA_PATH` / `DJ_FALLBACK_PERSONA` /
  `ASSISTANT_FALLBACK_PERSONA` — defined + used in Task 2 Step 3 ✓
- `build({ mode })` default `'listen'` — pre-existing in context.js signature,
  test "defaults to assistant persona" (Task 2 Step 1) relies on it ✓
