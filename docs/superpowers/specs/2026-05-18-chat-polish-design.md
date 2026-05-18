# Chat 二次精修 · 赛博方向设计

**Date:** 2026-05-18
**Status:** Approved (brainstorm v4)
**Owner:** longlong

## 背景

B 阶段（Player 二次精修）刚把 Player 升级为 cyber 主面板（halo + 像素时钟 + 点阵底 + 绿色 accent）。Chat 当前还是早期的最小版：原生 `<input>`、扁平 `<button>send</button>`、消息只有 `♪ ` 前缀加颜色区分。一上一下视觉断层严重，必须配套。

C 阶段把 Chat 也做成跟 Player 同家族的圆角面板：

- 同色 halo（60% 强度，不抢戏）
- 同款点阵底 + border-radius + 1px 绿边
- 真气泡对话 + 头像 + 标签 + 相对时间
- 定制滚动条（瘦 4px 半透明绿）

V4 mockup 已用户确认（参考: `.superpowers/brainstorm/1635-1779102186/content/chat-v4.html`）。

## 视觉方向

跟 Player 同家族，但更"安静"：

| 元素 | Player | Chat |
|---|---|---|
| 容器 bg | `#0a100c` | 同 |
| 1px border | `rgba(74, 222, 128, 0.18)` | 同 |
| border-radius | `14px` | 同 |
| 点阵底 | 白 6% alpha, 11px 网格 | 同 |
| halo box-shadow alpha | `0.22 / 0.15 / 0.08` | `0.13 / 0.08 / 0.04`（60%）|
| halo blur | `24/48/80px` | `14/28/48px`（更紧）|

## 布局结构

```
┌────────────────────────────────────────┐
│ (halo 较弱)                              │
│ ┌────────────────────────────────────┐ │
│ │ 点阵底                              │ │
│ │  ┌─────────────────────────────┐   │ │
│ │  │ msg-list （定制滚动条）       │   │ │
│ │  │                              │   │ │
│ │  │  [Claudio] CLAUDIO          │   │ │
│ │  │   ╭─ 明白了，今天是周一… ─╮  │   │ │
│ │  │   ╰────────────────────╯   │   │ │
│ │  │   2 分钟前                  │   │ │
│ │  │                              │   │ │
│ │  │                longlong [hood]│   │ │
│ │  │   ╭─ 我今天要做内容… ─╮      │   │ │
│ │  │   ╰──────────────────╯      │   │ │
│ │  │                2 分钟前      │   │ │
│ │  └─────────────────────────────┘   │ │
│ │  ─────────── dashed ───────────    │ │
│ │  ┌──────────────────────┐  ┌──┐   │ │
│ │  │ Say something...     │  │ ↑│   │ │
│ │  └──────────────────────┘  └──┘   │ │
│ └────────────────────────────────────┘ │
└────────────────────────────────────────┘
```

**关键差异 vs 当前 Chat：**

- 加圆角面板容器（外halo + 点阵底 + 1px 绿边）—— 跟 Player 同语言
- 不在顶上放 "● Claudio · LIVE" 头 —— 跟 Player 自然衔接
- 消息变成气泡形态（DJ 左对齐 + 头像 + 标签 + 时间 + 暗框，用户右对齐 + 标签 + 微绿框 + 时间 + 头像）
- DJ 头像 = `avatar-charmander.jpg` + 黑色耳机 + 绿色 LED SVG 叠加
- 用户头像 = `avatar-user.jpg`（黑帽红眼图）
- 圆形头像 44×44，无外框
- 时间相对显示：`刚刚` / `N 分钟前` / `N 小时前` / `今天 HH:MM` / `MM-DD HH:MM`
- 输入框圆角 + 绿色发送圆角按钮，删除原生 `send` 文字按钮

## 组件拆分

Chat.jsx 当前 115 行。加完气泡 + 头像 + 时间后 ~180 行。建议小幅拆：

```
apps/desktop/renderer/components/
  Chat.jsx                # 编排：WS / state / submit / 暴露 appendAssistant
  chat/
    Message.jsx           # 单条消息：dj | user 双形态，含头像/标签/气泡/时间
    ChatInput.jsx         # 圆角 input + 绿色 ↑ send 按钮
```

不另开 `MessageList.jsx`/`ChatPanel.jsx` —— 列表逻辑 + 面板样式都很轻，留在 Chat.jsx 即可。

**Message 接口：**
```jsx
<Message role="assistant" text="..." ts={1747555200000} />
<Message role="user" text="..." ts={1747555200000} />
```

`role === 'system'` 暂不展示气泡，仍走简单灰字。

**资源文件：**
- `apps/desktop/renderer/assets/avatar-charmander.jpg` —— 来自 `建议/小火龙.jpg`
- `apps/desktop/renderer/assets/avatar-user.jpg` —— 来自 `建议/1aa3562ad7555c89a5959fc8fa366952.jpg`
- 头像耳机叠加：SVG inline 在 Message.jsx 内

## 数据流

**1. Timestamp 加到 message 对象**

现状 `messages` 是 `Array<{role, text}>`。加 `ts: number` 字段，在 `setMessages` 处统一赋值 `Date.now()`：

- `submit()` 用户消息：append `{role: 'user', text, ts: Date.now()}`
- `submit()` 内 assistant 回复：append `{role: 'assistant', text, ts: Date.now()}`
- `appendAssistant()` 自动续杯：append `{role: 'assistant', text, ts: Date.now()}`
- `pushSystem()` 系统消息：保留无 ts（不展示时间）

**2. 相对时间格式化**

新建 `apps/desktop/renderer/utils/relativeTime.js` 导出 `formatRelative(ts, now)`：

```js
export function formatRelative(ts, now = Date.now()) {
  const diffMs = now - ts;
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return '刚刚';
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  const d = new Date(ts);
  const sameDay = new Date().toDateString() === d.toDateString();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (sameDay) return `今天 ${hh}:${mm}`;
  const M = String(d.getMonth() + 1).padStart(2, '0');
  const D = String(d.getDate()).padStart(2, '0');
  return `${M}-${D} ${hh}:${mm}`;
}
```

**3. 每分钟重渲染相对时间**

Chat.jsx 加一个 `setInterval(60_000)` 维护 `now` state，触发 Message 重渲染让"N 分钟前"递增。

**4. WS 连接状态 → 系统消息？**

当前 WS 状态只 console.log，不显示。保持现状，不展示连接状态在面板上（避免噪音）。

## 错误处理 / 降级

- **头像图加载失败** → 显示透明圆 + emoji fallback（DJ: 🔥 / 用户: 👤）
- **timestamp 缺失**（老消息）→ 不显示时间行，气泡正常显示
- **输入超长**（>2000 字符）→ 输入框 maxLength 限制，不另外提示
- **submit 失败** → 现有 pushSystem 机制保留，灰字显示 `[error] ...`

## 测试

- `apps/desktop/renderer/utils/relativeTime.test.js` 新建 —— 纯函数易测
  - 注：renderer 目前无 test 框架。spec 文件先写出来，T 任务里讨论是否引入 Vitest（轻量）or 用脚本式 node 测试
  - 选择：用一个 `*.test.mjs` 文件 + node `--test` 自带的 test runner，零依赖
- Chat.jsx UI 改动靠真窗口手工验收

## 范围外（暂不做）

- **用户自定义头像 / 用户名上传** —— V3+ 功能。当前头像硬编码用户提供的黑帽图，username 硬编码 `longlong`
- **DJ Charmander 的 AI 重绘版**（带耳机 + DJ 台）—— 用户接受现在的"原图 + SVG 耳机叠加"凑合方案，未来 AI 出图后替换 jpg 文件即可
- **消息长按操作菜单**（复制 / 删除 / 重发） —— 未来
- **多条消息批量选择** —— 未来
- **消息搜索** —— 未来
- **`▶ REPLAY`** —— v4 mockup 已删，不做
- **🎤 录音** —— v4 mockup 已删，不做
- **输入框附件按钮** —— 不做
- **markdown 渲染** —— 消息保持纯文本，避免依赖 markdown lib

## 实现风险

1. **头像文件移动会改 git status**：把 `建议/` 下两张 jpg 复制到 `apps/desktop/renderer/assets/`，原文件夹的内容应保留（用户提交的原始材料）。复制不是移动。
2. **44×44 圆形头像 + JPG 渲染**：jpg 边缘要靠 `border-radius: 50%` + `overflow: hidden` 裁切。注意 `object-fit: cover` 防止变形。
3. **耳机 SVG overlay 跟 JPG 风格融合度**：mockup 里耳机线条比 JPG 的笔触粗。可以接受（用户 v3 已经看过），但实现时把耳机 stroke-width 降到 3 试试更协调。
4. **`setInterval(60s)` 重渲染**：组件卸载要 clearInterval；切到 DJ 模式 / welcome 屏时 Chat 仍挂载但不可见 —— OK 不影响（只是多了一些无意义的 re-render，开销可忽略）。
5. **WS 连接断开**：现状 Chat 自己重连；不影响 chat polish 设计。
