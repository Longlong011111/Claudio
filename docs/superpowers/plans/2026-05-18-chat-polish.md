# Chat 二次精修 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 Chat 升级为跟 Player 同家族的赛博圆角面板 —— 加 halo + 点阵底 + 气泡消息 + 头像 + 相对时间 + 定制滚动条 + 圆角发送按钮。

**Architecture:** Chat.jsx 保持编排者（WS、state、submit），抽出 2 个子组件（Message 单条气泡、ChatInput 输入区），加一个 relativeTime 纯函数 util。两张头像 JPG 复制到 assets/，DJ 头像在 Message.jsx 内做 SVG 耳机叠加。

**Tech Stack:** React 18 (hooks), Vite (asset import), 纯 CSS（无新依赖）, node `--test` runner（零依赖 mjs 测试）

**Spec:** `docs/superpowers/specs/2026-05-18-chat-polish-design.md`

---

## Task 1: 复制头像资源到 assets/

**Files:**
- Copy from `建议/小火龙.jpg` to: `apps/desktop/renderer/assets/avatar-charmander.jpg`
- Copy from `建议/1aa3562ad7555c89a5959fc8fa366952.jpg` to: `apps/desktop/renderer/assets/avatar-user.jpg`

资源就近，Vite 会自动 hash + serve。原文件夹保留作为材料归档。

- [ ] **Step 1.1: 检查 assets 目录是否已存在**

Run: `ls -la apps/desktop/renderer/assets/ 2>/dev/null || echo "NOT_EXIST"`
Expected: 目录可能不存在，先建。如果存在就跳到 1.2。

如果不存在：
```bash
mkdir -p apps/desktop/renderer/assets
```

- [ ] **Step 1.2: 复制两张 JPG**

```bash
cp "建议/小火龙.jpg" apps/desktop/renderer/assets/avatar-charmander.jpg
cp "建议/1aa3562ad7555c89a5959fc8fa366952.jpg" apps/desktop/renderer/assets/avatar-user.jpg
```

- [ ] **Step 1.3: 确认大小**

Run: `ls -la apps/desktop/renderer/assets/`
Expected: `avatar-charmander.jpg` 约 600KB, `avatar-user.jpg` 约 36KB

- [ ] **Step 1.4: 提交**

```bash
git add apps/desktop/renderer/assets/avatar-charmander.jpg apps/desktop/renderer/assets/avatar-user.jpg
git commit -m "feat(chat): add avatar assets — Charmander DJ + user hooded photo"
```

---

## Task 2: relativeTime 工具函数 + 测试

**Files:**
- Create: `apps/desktop/renderer/utils/relativeTime.js`
- Create: `apps/desktop/renderer/utils/relativeTime.test.mjs`

纯函数 `formatRelative(ts, now)` —— 返回 "刚刚" / "N 分钟前" / "N 小时前" / "今天 HH:MM" / "MM-DD HH:MM"。零依赖 node `--test` runner 测。

- [ ] **Step 2.1: 写失败测试**

创建 `apps/desktop/renderer/utils/relativeTime.test.mjs`：

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatRelative } from './relativeTime.js';

const now = new Date('2026-05-18T22:00:00').getTime();

test('刚刚 — under 1 minute', () => {
  assert.equal(formatRelative(now - 30_000, now), '刚刚');
  assert.equal(formatRelative(now - 59_000, now), '刚刚');
});

test('N 分钟前 — 1 to 59 minutes', () => {
  assert.equal(formatRelative(now - 60_000, now), '1 分钟前');
  assert.equal(formatRelative(now - 30 * 60_000, now), '30 分钟前');
  assert.equal(formatRelative(now - 59 * 60_000, now), '59 分钟前');
});

test('N 小时前 — 1 to 23 hours', () => {
  assert.equal(formatRelative(now - 60 * 60_000, now), '1 小时前');
  assert.equal(formatRelative(now - 5 * 60 * 60_000, now), '5 小时前');
  assert.equal(formatRelative(now - 23 * 60 * 60_000, now), '23 小时前');
});

test('今天 HH:MM — 24+ hours ago but same calendar day', () => {
  // 用一个肯定不到 24h 但 hour-diff > 23 不太好构造，跳过这个边界
  // 直接测一个明确 "今天早上 8:15" 的场景：now=22:00, ts=08:15 same day
  const today8 = new Date(now);
  today8.setHours(8, 15, 0, 0);
  assert.equal(formatRelative(today8.getTime(), now), '今天 08:15');
});

test('MM-DD HH:MM — past days', () => {
  const past = new Date('2026-05-10T14:30:00').getTime();
  assert.equal(formatRelative(past, now), '05-10 14:30');
});

test('未来时间也不崩 — clock skew defense', () => {
  // ts 比 now 大（轻微时钟偏移）— 走 "刚刚" 分支即可
  assert.equal(formatRelative(now + 5_000, now), '刚刚');
});
```

- [ ] **Step 2.2: 运行测试确认失败**

Run: `node --test apps/desktop/renderer/utils/relativeTime.test.mjs`
Expected: FAIL — `Cannot find module './relativeTime.js'`

- [ ] **Step 2.3: 实现 relativeTime.js**

```js
// apps/desktop/renderer/utils/relativeTime.js

function pad2(n) { return String(n).padStart(2, '0'); }

/**
 * Format a timestamp relative to "now" in Chinese:
 *   < 1 min      → "刚刚"
 *   < 60 min     → "N 分钟前"
 *   < 24 hours   → "N 小时前"
 *   same day     → "今天 HH:MM"
 *   else         → "MM-DD HH:MM"
 *
 * Future timestamps (clock skew) fall through to "刚刚".
 *
 * @param {number} ts    epoch ms of the message
 * @param {number} [now] epoch ms of "now" — defaults to Date.now()
 * @returns {string}
 */
export function formatRelative(ts, now = Date.now()) {
  const diffMs = now - ts;
  if (diffMs < 60_000) return '刚刚';

  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 60) return `${diffMin} 分钟前`;

  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;

  const d = new Date(ts);
  const nowD = new Date(now);
  const sameDay =
    d.getFullYear() === nowD.getFullYear() &&
    d.getMonth() === nowD.getMonth() &&
    d.getDate() === nowD.getDate();
  const hh = pad2(d.getHours());
  const mm = pad2(d.getMinutes());
  if (sameDay) return `今天 ${hh}:${mm}`;

  const M = pad2(d.getMonth() + 1);
  const D = pad2(d.getDate());
  return `${M}-${D} ${hh}:${mm}`;
}
```

- [ ] **Step 2.4: 运行测试确认通过**

Run: `node --test apps/desktop/renderer/utils/relativeTime.test.mjs`
Expected: 6/6 PASS

- [ ] **Step 2.5: 提交**

```bash
git add apps/desktop/renderer/utils/relativeTime.js apps/desktop/renderer/utils/relativeTime.test.mjs
git commit -m "feat(chat): formatRelative util for message timestamps (刚刚 / N 分钟前 / N 小时前 / 今天 HH:MM / MM-DD HH:MM)"
```

---

## Task 3: Chat 面板 CSS — halo + 点阵底 + 滚动条 + 输入

**Files:**
- Modify: `apps/desktop/renderer/styles.css`（追加 chat-panel + chat-input 块；删除 Task 11 残留的 .messages / .input-row 旧规则）

把 Chat 容器升级为跟 Player 同家族的圆角面板，删除老的过渡用临时样式。

- [ ] **Step 3.1: 删除老 chat 样式**

Read `apps/desktop/renderer/styles.css`。找到这些块（grep `'.messages'` `'.input-row'` `'.msg-'` 定位行号），DELETE：

```css
/* Chat 暂态：C 阶段会做正式圆角面板。现在保持透明，避免画出可见方框 */
.messages {
  flex: 1; overflow-y: auto;
  border: none;
  padding: 6px 12px;
  user-select: text;
}
.msg { margin: 4px 0; white-space: pre-wrap; word-break: break-word; }
.msg-avatar { margin-right: 6px; vertical-align: middle; }
.msg-user { color: #eaeaea; }
.msg-assistant { color: #0cff7f; }
.msg-assistant::before { content: '♪ '; }
.msg-system { color: #888; font-size: 11px; }

/* Chat input 暂态：透明输入框 + 小绿色发送，最小可视面。C 阶段重做 */
.input-row { display: flex; gap: 6px; padding: 0 12px 12px; }
.input-row input { ... }
.input-row input:focus { ... }
.input-row button { ... }
.input-row button:hover { ... }
.input-row button:disabled { ... }
```

全部删干净，准备让新的 chat 样式承接。

`.chat` 容器的 `flex: 1; display: flex; flex-direction: column; gap: 6px; min-height: 0;` 这个块保留 —— 还会用。

- [ ] **Step 3.2: 追加新 chat 面板样式到 styles.css 末尾**

```css
/* ───────── Chat · 主面板（跟 Player 同家族） ───────── */
.chat {
  /* 已存在的 flex 布局 + min-height 保留 */
  position: relative;
  background: #0a100c;
  border: 1px solid rgba(74, 222, 128, 0.18);
  border-radius: 14px;
  padding: 12px 14px;
  margin: 0 14px 14px;
  color: #d4d8d4;
  background-image: radial-gradient(circle, rgba(255, 255, 255, 0.06) 1px, transparent 1.2px);
  background-size: 11px 11px;
  /* halo 比 Player 弱 60% */
  box-shadow:
    0 0 14px rgba(74, 222, 128, 0.13),
    0 0 28px rgba(74, 222, 128, 0.08),
    0 0 48px rgba(74, 222, 128, 0.04);
}

/* 消息滚动区 */
.messages {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 16px;
  overflow-y: auto;
  padding: 4px 6px 4px 2px;
  user-select: text;
  min-height: 0;

  /* Firefox 滚动条 */
  scrollbar-width: thin;
  scrollbar-color: rgba(74, 222, 128, 0.25) transparent;
}
/* Chromium 滚动条 */
.messages::-webkit-scrollbar { width: 4px; }
.messages::-webkit-scrollbar-track { background: transparent; }
.messages::-webkit-scrollbar-thumb {
  background: rgba(74, 222, 128, 0.20);
  border-radius: 2px;
}
.messages::-webkit-scrollbar-thumb:hover {
  background: rgba(74, 222, 128, 0.45);
}

/* 单条消息基础布局 */
.msg { display: flex; gap: 12px; align-items: flex-start; }
.msg.msg-user { justify-content: flex-end; }

/* 头像 —— 44×44 圆形无外框，含加载失败 emoji 兜底 */
.msg-avatar {
  width: 44px; height: 44px;
  border-radius: 50%;
  flex-shrink: 0;
  overflow: hidden;
  position: relative;
  background: linear-gradient(135deg, #2a4030, #1a2820);
}
.msg-avatar img {
  position: relative;
  z-index: 1;
  width: 100%; height: 100%;
  object-fit: cover;
  display: block;
}
.msg-avatar-fallback {
  position: absolute;
  inset: 0;
  display: flex; align-items: center; justify-content: center;
  font-size: 22px;
  color: rgba(255, 255, 255, 0.55);
  z-index: 0;
}
.msg-avatar svg.headphones {
  position: absolute;
  inset: 0;
  width: 100%; height: 100%;
  pointer-events: none;
  z-index: 2;
}

/* DJ 消息（左对齐） */
.msg-body { flex: 1; min-width: 0; }
.msg.msg-user .msg-body {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  max-width: calc(100% - 56px);
}

.msg-label {
  font-family: 'Courier New', monospace;
  font-size: 9px;
  letter-spacing: 2px;
  color: rgba(255, 255, 255, 0.45);
  margin-bottom: 4px;
}

.msg-bubble {
  background: rgba(0, 0, 0, 0.4);
  border: 1px solid rgba(74, 222, 128, 0.10);
  border-radius: 10px;
  padding: 9px 12px;
  font-size: 13px;
  line-height: 1.55;
  color: #e8e8ec;
  white-space: pre-wrap;
  word-break: break-word;
}
.msg.msg-user .msg-bubble {
  background: rgba(74, 222, 128, 0.08);
  border-color: rgba(74, 222, 128, 0.15);
}

.msg-ts {
  margin-top: 5px;
  font-family: 'Courier New', monospace;
  font-size: 9px;
  letter-spacing: 1.5px;
  color: rgba(255, 255, 255, 0.32);
}

/* system 消息：朴素灰字，不走气泡 */
.msg-system {
  color: #888;
  font-size: 11px;
  font-family: 'Courier New', monospace;
}

/* ───────── Chat · 输入区 ───────── */
.input-row {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px dashed rgba(255, 255, 255, 0.06);
  display: flex;
  align-items: center;
  gap: 8px;
}
.input-row input {
  flex: 1;
  background: rgba(0, 0, 0, 0.4);
  border: 1px solid rgba(74, 222, 128, 0.15);
  border-radius: 8px;
  padding: 9px 12px;
  font-family: inherit;
  font-size: 13px;
  color: #e8e8ec;
  outline: none;
}
.input-row input::placeholder { color: rgba(255, 255, 255, 0.3); }
.input-row input:focus { border-color: rgba(74, 222, 128, 0.5); }
.input-row input:disabled { opacity: 0.5; cursor: not-allowed; }

.input-row button {
  width: 36px; height: 36px;
  border-radius: 10px;
  background: rgba(74, 222, 128, 0.18);
  border: 1px solid rgba(74, 222, 128, 0.5);
  display: flex; align-items: center; justify-content: center;
  font-size: 15px;
  color: #4ade80;
  cursor: pointer;
  text-shadow: 0 0 6px rgba(74, 222, 128, 0.5);
  padding: 0;
  font-family: inherit;
}
.input-row button:hover { background: rgba(74, 222, 128, 0.3); }
.input-row button:disabled {
  opacity: 0.35;
  cursor: not-allowed;
  background: rgba(255, 255, 255, 0.04);
  border-color: rgba(255, 255, 255, 0.1);
  color: rgba(255, 255, 255, 0.3);
  text-shadow: none;
}
```

- [ ] **Step 3.3: 提交**

```bash
git add apps/desktop/renderer/styles.css
git commit -m "feat(chat): cyber panel styles — halo + dot bg + custom scrollbar + rounded input"
```

---

## Task 4: Message 组件（dj | user 双形态）

**Files:**
- Create: `apps/desktop/renderer/components/chat/Message.jsx`

单条消息：根据 `role` prop 渲染 dj/user/system 三种。dj 用 Charmander 头像 + SVG 耳机叠加；user 用黑帽红眼头像。

- [ ] **Step 4.1: 创建目录 + Message.jsx**

```bash
mkdir -p apps/desktop/renderer/components/chat
```

文件 `apps/desktop/renderer/components/chat/Message.jsx`：

```jsx
import React from 'react';
import { formatRelative } from '../../utils/relativeTime.js';
import charmanderUrl from '../../assets/avatar-charmander.jpg';
import userUrl from '../../assets/avatar-user.jpg';

const LABELS = {
  assistant: 'CLAUDIO',
  user: 'longlong',
};

function Headphones() {
  // 黑色头戴 + 绿色 LED；线条比 mockup 细一档（stroke 3 vs 5），跟原图笔触更协调
  return (
    <svg className="headphones" viewBox="0 0 100 100" preserveAspectRatio="none">
      <path d="M 28 30 Q 50 12 72 30" stroke="#0a0a0a" strokeWidth="3" fill="none" strokeLinecap="round" />
      <ellipse cx="26" cy="36" rx="7" ry="9" fill="#1a1a1a" stroke="#0a0a0a" strokeWidth="1.2" />
      <circle cx="26" cy="36" r="2" fill="#4ade80" />
      <ellipse cx="74" cy="36" rx="7" ry="9" fill="#1a1a1a" stroke="#0a0a0a" strokeWidth="1.2" />
      <circle cx="74" cy="36" r="2" fill="#4ade80" />
    </svg>
  );
}

export default function Message({ role, text, ts, now }) {
  if (role === 'system') {
    return <div className="msg-system">{text}</div>;
  }

  const isDj = role === 'assistant';
  const avatarUrl = isDj ? charmanderUrl : userUrl;
  const fallbackChar = isDj ? '🔥' : '👤';

  const avatar = (
    <div className="msg-avatar">
      <span className="msg-avatar-fallback" aria-hidden="true">{fallbackChar}</span>
      <img
        src={avatarUrl}
        alt={isDj ? 'Claudio' : 'you'}
        onError={(e) => { e.currentTarget.style.display = 'none'; }}
      />
      {isDj && <Headphones />}
    </div>
  );

  const tsText = Number.isFinite(ts) ? formatRelative(ts, now) : null;

  return (
    <div className={`msg msg-${role}`}>
      {isDj && avatar}
      <div className="msg-body">
        <div className="msg-label">{LABELS[role]}</div>
        <div className="msg-bubble">{text}</div>
        {tsText && <div className="msg-ts">{tsText}</div>}
      </div>
      {!isDj && avatar}
    </div>
  );
}
```

注意 `import charmanderUrl from '../../assets/avatar-charmander.jpg'` —— Vite 把 jpg 当成 asset，import 返回最终 URL 字符串。

- [ ] **Step 4.2: 检查 Vite 是否需要配置 jpg import**

Vite 5+ 默认支持图片资源 import as URL，不需要额外配置。验证：grep `vite.config` 看现有配置。

Run: `cat apps/desktop/vite.config.js 2>/dev/null || ls apps/desktop/vite.config.*`
Expected: 配置文件存在或者没有特殊处理。如果有，确认 JPG 不在 `assetsInclude` exclusion 里。

- [ ] **Step 4.3: 提交**

```bash
git add apps/desktop/renderer/components/chat/Message.jsx
git commit -m "feat(chat): Message component with DJ/user bubbles + 44px round avatars + SVG headphones overlay"
```

---

## Task 5: ChatInput 组件

**Files:**
- Create: `apps/desktop/renderer/components/chat/ChatInput.jsx`

圆角 input + 圆角绿色 ↑ send 按钮。极简接口，全部 state 由父级 Chat 控制。

- [ ] **Step 5.1: 创建 ChatInput.jsx**

```jsx
// apps/desktop/renderer/components/chat/ChatInput.jsx
import React from 'react';

export default function ChatInput({ value, onChange, onSubmit, busy }) {
  function onKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      onSubmit();
    }
  }
  return (
    <div className="input-row">
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={busy ? 'Claudio is thinking...' : 'Say something to the DJ...'}
        disabled={busy}
        maxLength={2000}
      />
      <button onClick={onSubmit} disabled={busy || !value.trim()} title="send">↑</button>
    </div>
  );
}
```

- [ ] **Step 5.2: 提交**

```bash
git add apps/desktop/renderer/components/chat/ChatInput.jsx
git commit -m "feat(chat): ChatInput component — rounded input + green ↑ send button"
```

---

## Task 6: 重写 Chat.jsx —— 用新组件 + 加 ts + 60s interval

**Files:**
- Modify: `apps/desktop/renderer/components/Chat.jsx`

让 Chat.jsx 用新的 Message / ChatInput 组件；每条消息加 `ts: Date.now()`；加一个 60s interval 让 "N 分钟前" 自动更新。

- [ ] **Step 6.1: 重写 Chat.jsx**

完整替换 `apps/desktop/renderer/components/Chat.jsx` 内容为：

```jsx
import React, { useState, useEffect, useRef, forwardRef, useImperativeHandle } from 'react';
import Message from './chat/Message.jsx';
import ChatInput from './chat/ChatInput.jsx';

const Chat = forwardRef(function Chat({ onResponse }, ref) {
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState([]);
  const [busy, setBusy] = useState(false);
  // tick state 让相对时间每分钟刷新一次（"N 分钟前" 随时间递增）
  const [now, setNow] = useState(() => Date.now());
  const wsRef = useRef(null);
  const messagesEndRef = useRef(null);
  const reconnectTimer = useRef(null);

  useEffect(() => {
    function connect() {
      const ws = new WebSocket(window.claudio.wsUrl);
      wsRef.current = ws;
      // ws 状态只打 console，不塞进用户可见消息流（避免噪音挤压对话）。
      ws.onopen  = () => console.log('[ws] connected');
      ws.onclose = () => {
        console.log('[ws] disconnected, retrying in 3s');
        reconnectTimer.current = setTimeout(connect, 3000);
      };
      ws.onerror = () => { /* swallow, onclose will follow */ };
      ws.onmessage = (e) => {
        try {
          const m = JSON.parse(e.data);
          console.log('[ws]', m.type ?? 'msg', m);
        } catch {
          console.log('[ws] non-json');
        }
      };
    }
    connect();
    return () => {
      if (reconnectTimer.current) clearTimeout(reconnectTimer.current);
      try { wsRef.current?.close(); } catch {}
    };
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // 每分钟更新一次 now，让所有 Message 里的相对时间字符串递增
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  function pushSystem(text) {
    setMessages((m) => [...m, { role: 'system', text }]);
  }

  // Expose imperative methods so App can inject autoplay DJ replies
  // (which bypass the user-submit path and would otherwise not appear).
  useImperativeHandle(ref, () => ({
    appendAssistant(text) {
      const trimmed = (text || '').trim();
      if (!trimmed) return;
      setMessages((m) => [...m, { role: 'assistant', text: trimmed, ts: Date.now() }]);
    },
  }), []);

  async function submit() {
    const text = input.trim();
    if (!text || busy) return;
    setInput('');
    setBusy(true);
    setMessages((m) => [...m, { role: 'user', text, ts: Date.now() }]);
    try {
      const r = await fetch(`${window.claudio.serverUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (!r.ok) {
        const err = await r.json().catch(() => ({}));
        pushSystem(`[error] ${r.status} ${err.error || ''}`);
        return;
      }
      const data = await r.json();
      // DJ mode may return an intentionally-empty say between crossfades;
      // don't litter the chat with empty bubbles or "(no reply)" placeholders.
      const replyText = (data.say || '').trim();
      if (replyText) {
        setMessages((m) => [...m, { role: 'assistant', text: replyText, ts: Date.now() }]);
      }
      onResponse?.(data);
    } catch (err) {
      pushSystem(`[error] ${String(err)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="chat">
      <div className="messages">
        {messages.map((m, i) => (
          <Message key={i} role={m.role} text={m.text} ts={m.ts} now={now} />
        ))}
        <div ref={messagesEndRef} />
      </div>
      <ChatInput value={input} onChange={setInput} onSubmit={submit} busy={busy} />
    </div>
  );
});

export default Chat;
```

主要变化：
1. import Message + ChatInput
2. 加 `now` state + 60s interval
3. 所有 setMessages 处的对象加 `ts: Date.now()`
4. render 阶段把每条 message map 到 `<Message>`
5. input + send 改为 `<ChatInput>`

- [ ] **Step 6.2: 在窗口验证基本 chat 流程**

Don't try to start dev server in subagent. The user does smoke test in Task 7.

- [ ] **Step 6.3: 提交**

```bash
git add apps/desktop/renderer/components/Chat.jsx
git commit -m "refactor(chat): use Message + ChatInput components, add ts to messages, 60s tick for relative time"
```

---

## Task 7: 真窗口 smoke test

**Files:** 无（手工 QA）

按 spec 的视觉验收清单，整窗跑一遍。

- [ ] **Step 7.1: 全量重启 Claudio**

```bash
# 终止之前的 npm dev（托盘退出 + Ctrl+C）
npm --prefix apps/desktop run dev
```

- [ ] **Step 7.2: Welcome → Listen 模式**

进入主屏。

**Expected：**
- Player 在上半，halo 在桌面上
- Chat 在下半，同款圆角面板 + halo（弱 60%）+ 点阵底
- Chat 内还没消息，只显示输入框 "Say something to the DJ..."

- [ ] **Step 7.3: 触发 DJ 自动续杯**

如果 Player 已经在播，等到歌结束自动 autoplay 触发 DJ 串场。

**Expected：**
- DJ 消息出现在 Chat：左对齐头像（Charmander + 黑色耳机 + 绿色 LED）+ CLAUDIO 标 + 暗框气泡 + "刚刚"

- [ ] **Step 7.4: 用户输入消息**

在 input 里打 "推荐一首睡前的歌" 按 Enter 或点 ↑ 发送。

**Expected：**
- 用户消息右对齐：longlong 标 + 微绿气泡 + 黑帽红眼头像（右）+ "刚刚"
- 按钮变灰禁用，placeholder 变 "Claudio is thinking..."
- 服务器返回后，DJ 消息追加，按钮恢复

- [ ] **Step 7.5: 滚动条**

发送多条消息让 messages 超出可视高度。

**Expected：**
- 右侧出现 4px 半透明绿滚动条
- 悬停加亮（绿透明 0.20 → 0.45）
- 鼠标移开变淡

- [ ] **Step 7.6: 时间递增**

发完一条消息后等 1 分钟。

**Expected：**
- 时间从 "刚刚" → "1 分钟前"（无需任何操作，自动更新）

- [ ] **Step 7.7: 头像加载失败兜底**

可以临时把 `avatar-charmander.jpg` 重命名一下模拟加载失败。Expected: img 隐藏，emoji fallback 出现（不强求做这个）。

- [ ] **Step 7.8: Console 无报错**

devtools console 应该没有 React warning / TypeError / asset 404。

- [ ] **Step 7.9: 长消息换行**

发送一段超长 text （e.g. 500 字符）。

**Expected：**
- 气泡自动换行，不撑爆 chat 面板宽度
- pre-wrap 保留 `\n` 换行符

---

## 完成判定

7 个 task 全部 commit；Task 7 视觉验收 7.2-7.6 + 7.8-7.9 全过；relativeTime test 6/6 PASS。

无用户自定义头像 / AI 重绘 Charmander DJ / replay / 录音 —— 都在 spec 范围外，留给未来。
