# Player 二次精修 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Player 升级为 Claudio 主面板，承载 welcome 屏的赛博视觉语言 —— 外halo + 大像素时钟 + 点阵底 + BPM/KEY/Energy 露出 + 真 VU + drag 进度条。

**Architecture:** Player.jsx 从单文件 616 行拆为 1 个编排 + 5 个展示子组件（ClockHero / TrackMeta / TrackData / ProgressBar / Vu），时钟从 App 移入 Player；服务端 chat_route 注入 audio_meta；Listen 模式音量从 audio.volume 迁到 GainNode 以支持 AnalyserNode。

**Tech Stack:** React 18 (hooks), Web Audio API (GainNode + AnalyserNode), better-sqlite3 (taste.db 读), Vite HMR, Press Start 2P pixel font, plain CSS（无新依赖）。

**Spec:** `docs/superpowers/specs/2026-05-18-player-polish-design.md`

---

## Task 1: 服务端 audio_meta 注入

**Files:**
- Create: `apps/server/audio_meta.js`
- Modify: `apps/server/chat_route.js:1-220`
- Test: `apps/server/test/audio_meta.test.js`
- Test: `apps/server/test/chat_route.test.js`（加 case）

`tracks` 表 schema 已有 `bpm INTEGER` / `music_key TEXT` / `energy_curve BLOB`。Node 侧 `chat_route.js` 拿到 tasteDb 后批量 SELECT，把 bpm/camelot/energy 注入到每个 queue item 上。Energy 为 0-100 整数，由 energy_curve（float32 RMS）求均值 × 200 + clamp 得到。

- [ ] **Step 1.1: 新建 audio_meta.js 失败测试**

写 `apps/server/test/audio_meta.test.js`：

```js
import { describe, it, expect, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import { decorateWithAudioMeta, computeEnergyMean } from '../audio_meta.js';

describe('computeEnergyMean', () => {
  it('returns null for empty/null buffer', () => {
    expect(computeEnergyMean(null)).toBeNull();
    expect(computeEnergyMean(Buffer.alloc(0))).toBeNull();
  });

  it('mean of float32 RMS samples, scaled and clamped 0-100', () => {
    // four 0.4 RMS samples → mean = 0.4 → ×200 → 80
    const f32 = new Float32Array([0.4, 0.4, 0.4, 0.4]);
    const buf = Buffer.from(f32.buffer);
    expect(computeEnergyMean(buf)).toBe(80);
  });

  it('clamps energy at 100 for loud tracks', () => {
    const f32 = new Float32Array([0.9, 0.9, 0.9]); // mean 0.9 × 200 = 180 → 100
    expect(computeEnergyMean(Buffer.from(f32.buffer))).toBe(100);
  });
});

describe('decorateWithAudioMeta', () => {
  let tasteDb;
  beforeEach(() => {
    tasteDb = new Database(':memory:');
    tasteDb.exec(`
      CREATE TABLE tracks (
        song_id TEXT PRIMARY KEY,
        bpm REAL,
        music_key TEXT,
        energy_curve BLOB
      );
    `);
    const energyBlob = Buffer.from(new Float32Array([0.4, 0.4, 0.4]).buffer);
    tasteDb.prepare('INSERT INTO tracks VALUES (?,?,?,?)').run('101', 104.3, '8B', energyBlob);
    tasteDb.prepare('INSERT INTO tracks VALUES (?,?,?,?)').run('102', null, null, null);
  });

  it('attaches bpm/camelot/energy to matching queue items', () => {
    const queue = [
      { song_id: '101', name: 'A', artist: 'X' },
      { song_id: '102', name: 'B', artist: 'Y' },
      { song_id: '999', name: 'C', artist: 'Z' },
    ];
    const out = decorateWithAudioMeta(queue, tasteDb);
    expect(out[0]).toMatchObject({ song_id: '101', bpm: 104, camelot: '8B', energy: 80 });
    expect(out[1]).toMatchObject({ song_id: '102', bpm: null, camelot: null, energy: null });
    expect(out[2]).toMatchObject({ song_id: '999', bpm: null, camelot: null, energy: null });
  });

  it('returns queue unchanged when tasteDb is null', () => {
    const queue = [{ song_id: '101', name: 'A' }];
    expect(decorateWithAudioMeta(queue, null)).toBe(queue);
  });
});
```

- [ ] **Step 1.2: 运行测试确认失败**

Run: `npm --prefix apps/server test -- audio_meta`
Expected: FAIL — `Cannot find module '../audio_meta.js'`

- [ ] **Step 1.3: 实现 audio_meta.js**

```js
// apps/server/audio_meta.js

/**
 * Compute a 0-100 energy scalar from a stored librosa RMS energy_curve blob.
 * Curve values are typically 0.0-0.5; we scale by 200 and clamp.
 * @param {Buffer|null} blob
 * @returns {number|null}
 */
export function computeEnergyMean(blob) {
  if (!blob || blob.length === 0) return null;
  const f32 = new Float32Array(blob.buffer, blob.byteOffset, blob.byteLength / 4);
  if (f32.length === 0) return null;
  let sum = 0;
  for (let i = 0; i < f32.length; i++) sum += f32[i];
  const mean = sum / f32.length;
  return Math.max(0, Math.min(100, Math.round(mean * 200)));
}

/**
 * Left-join queue items with audio_meta from taste.db tracks table.
 * Adds {bpm, camelot, energy} to each item; null for unmatched.
 * @param {Array<{song_id: string|number}>} queue
 * @param {import('better-sqlite3').Database|null} tasteDb
 * @returns {Array}
 */
export function decorateWithAudioMeta(queue, tasteDb) {
  if (!tasteDb || queue.length === 0) return queue;
  const ids = queue.map((q) => String(q.song_id));
  const placeholders = ids.map(() => '?').join(',');
  const rows = tasteDb
    .prepare(`SELECT song_id, bpm, music_key, energy_curve FROM tracks WHERE song_id IN (${placeholders})`)
    .all(...ids);
  const byId = new Map();
  for (const row of rows) {
    byId.set(String(row.song_id), {
      bpm: row.bpm ? Math.round(row.bpm) : null,
      camelot: row.music_key || null,
      energy: computeEnergyMean(row.energy_curve),
    });
  }
  return queue.map((q) => ({
    ...q,
    ...(byId.get(String(q.song_id)) || { bpm: null, camelot: null, energy: null }),
  }));
}
```

- [ ] **Step 1.4: 运行测试确认通过**

Run: `npm --prefix apps/server test -- audio_meta`
Expected: PASS, 5 tests

- [ ] **Step 1.5: chat_route.js 集成 decorate**

修改 `apps/server/chat_route.js`：

顶部 imports 加：
```js
import { decorateWithAudioMeta } from './audio_meta.js';
```

找到 `orderedQueue` 赋值后（约第 204 行）插入：
```js
    let orderedQueue;
    if (djFired) {
      orderedQueue = await buildDjQueue(ranked, queue, inspirationPool, 3);
    } else {
      orderedQueue = applyRank(queue, ranked);
    }
    // ↓ 新增
    orderedQueue = decorateWithAudioMeta(orderedQueue, tasteDb);
```

- [ ] **Step 1.6: chat_route.test.js 加 audio_meta 注入 case**

在 chat_route.test.js 现有 `'reorders queue using rerank scores'` 测试后追加：

```js
  it('decorates queue items with bpm/camelot/energy from taste.db', async () => {
    const tasteDb = new Database(':memory:');
    tasteDb.exec(`CREATE TABLE tracks (
      song_id TEXT PRIMARY KEY, bpm REAL, music_key TEXT, energy_curve BLOB
    )`);
    const energyBlob = Buffer.from(new Float32Array([0.4, 0.4, 0.4]).buffer);
    tasteDb.prepare('INSERT INTO tracks VALUES (?,?,?,?)').run('101', 104.0, '8B', energyBlob);

    brain.generate.mockResolvedValueOnce({ say: 'ok', play: [{ query: 'q1' }], reason: '', segue: '' });
    ncm.search.mockResolvedValueOnce([{ id: 101, name: 'A', ar: [{ name: 'X' }] }]);
    ncm.songUrl.mockResolvedValueOnce('https://m7/a.mp3');
    rank.rerank.mockResolvedValueOnce([{ song_id: '101', score: 0.8 }]);
    rank.applyRank.mockImplementation((q) => q);

    const { app } = buildApp({ tasteDb });
    const r = await request(app).post('/api/chat').send({ text: 'hi' });
    expect(r.status).toBe(200);
    expect(r.body.queue[0]).toMatchObject({ song_id: '101', bpm: 104, camelot: '8B', energy: 80 });
  });
```

- [ ] **Step 1.7: 运行全部 server test 确认绿**

Run: `npm --prefix apps/server test`
Expected: 全部 PASS（之前 109 个 + 6 个新的）

- [ ] **Step 1.8: 提交**

```bash
git add apps/server/audio_meta.js apps/server/test/audio_meta.test.js apps/server/chat_route.js apps/server/test/chat_route.test.js
git commit -m "feat(server): inject bpm/camelot/energy into queue items from taste.db tracks"
```

---

## Task 2: 移除 App.jsx 顶部 clock div

**Files:**
- Modify: `apps/desktop/renderer/App.jsx:143`

clock 从 App 层移除，由后续 Task 3 在 Player 内部重建为 hero。

- [ ] **Step 2.1: 删除 clock div**

修改 `apps/desktop/renderer/App.jsx`，删除第 143 行：

```jsx
          <div className="clock">{now.toLocaleTimeString('en-GB', { hour12: false })}</div>
```

完成后 142-145 行原本是 header → clock → Player，变为 header → Player。

- [ ] **Step 2.2: 在 dev 窗口确认 clock 消失**

启动：`npm --prefix apps/desktop run dev`（如果还没启动）
打开 Claudio，选择 Listen 模式进入主屏。
Expected: 原来的 clock 不再显示，Player 直接挨着 topbar。布局短暂"丑"。

- [ ] **Step 2.3: 提交**

```bash
git add apps/desktop/renderer/App.jsx
git commit -m "refactor(app): remove top-level clock div — Player will own clock hero"
```

---

## Task 3: 新建 player/ 子目录 + ClockHero 组件

**Files:**
- Create: `apps/desktop/renderer/components/player/ClockHero.jsx`
- Modify: `apps/desktop/renderer/components/Player.jsx`（顶部 import + 渲染区）
- Modify: `apps/desktop/renderer/styles.css`（追加 clock-hero 样式）

时钟字体 Press Start 2P 在 welcome 屏已经引入了（@import google fonts）。复用即可。

- [ ] **Step 3.1: 创建 ClockHero.jsx**

```jsx
// apps/desktop/renderer/components/player/ClockHero.jsx
import React, { useEffect, useState } from 'react';

function pad2(n) { return String(n).padStart(2, '0'); }

function formatDate(d) {
  const weekday = d.toLocaleDateString('en-GB', { weekday: 'long' }).toUpperCase();
  const day = pad2(d.getDate());
  const month = d.toLocaleDateString('en-GB', { month: 'short' }).toUpperCase();
  const year = d.getFullYear();
  return `${weekday} · ${day}-${month}-${year}`;
}

export default function ClockHero({ isPlaying }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  return (
    <div className="clock-hero">
      <div className="clock-digits">
        {pad2(now.getHours())}
        <span className="clock-colon">:</span>
        {pad2(now.getMinutes())}
      </div>
      <div className="clock-date">{formatDate(now)}</div>
      <div className={`clock-onair ${isPlaying ? 'live' : 'idle'}`}>
        <span className="dot"></span>ON AIR
      </div>
    </div>
  );
}
```

- [ ] **Step 3.2: Player.jsx 引入并渲染 ClockHero**

修改 `apps/desktop/renderer/components/Player.jsx`：

顶部 imports 加：
```jsx
import ClockHero from './player/ClockHero.jsx';
```

找到 `return (` 之后的 `<div className="player">`，在 `<div className="track-row">` 之前插入：

```jsx
      <ClockHero isPlaying={isPlaying} />
```

- [ ] **Step 3.3: styles.css 加 clock-hero 样式**

在 styles.css 文件末尾追加：

```css
/* ───────── Player · ClockHero ───────── */
.clock-hero {
  text-align: center;
  padding: 16px 0 10px;
}
.clock-digits {
  font-family: 'Press Start 2P', monospace;
  font-size: 44px;
  line-height: 1;
  color: #f0f4f0;
  letter-spacing: 4px;
  text-shadow:
    0 0 8px rgba(74, 222, 128, 0.4),
    0 0 16px rgba(74, 222, 128, 0.25);
}
.clock-colon {
  color: #4ade80;
  animation: clock-blink 1s steps(2) infinite;
}
@keyframes clock-blink { 50% { opacity: 0.3; } }
.clock-date {
  font-family: 'Courier New', monospace;
  font-size: 11px;
  letter-spacing: 3px;
  color: rgba(255, 255, 255, 0.55);
  margin-top: 10px;
}
.clock-onair {
  font-family: 'Courier New', monospace;
  font-size: 10px;
  letter-spacing: 2.5px;
  margin-top: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
.clock-onair .dot {
  display: inline-block;
  width: 6px; height: 6px;
  border-radius: 50%;
}
.clock-onair.live { color: #4ade80; text-shadow: 0 0 6px rgba(74, 222, 128, 0.4); }
.clock-onair.live .dot { background: #4ade80; box-shadow: 0 0 6px #4ade80; animation: clock-blink 1.5s ease-in-out infinite; }
.clock-onair.idle { color: rgba(255, 255, 255, 0.3); }
.clock-onair.idle .dot { background: rgba(255, 255, 255, 0.2); }
```

- [ ] **Step 3.4: 在窗口验证 clock 出现**

Expected: Player 内部出现大像素时钟 + 日期 + ON AIR（暂停时 idle 灰色，播放时 live 绿）。冒号每秒闪。

- [ ] **Step 3.5: 提交**

```bash
git add apps/desktop/renderer/components/player/ClockHero.jsx apps/desktop/renderer/components/Player.jsx apps/desktop/renderer/styles.css
git commit -m "feat(player): add ClockHero — pixel-LED clock + date + ON AIR badge"
```

---

## Task 4: 外halo + 点阵底 + top status row + footer 视觉骨架

**Files:**
- Modify: `apps/desktop/renderer/styles.css`（追加 .player 容器样式）
- Modify: `apps/desktop/renderer/components/Player.jsx`（加 top status row 和 footer）

把 Player 整体包上 halo glow，加点阵底纹，顶部加 `CLAUDIO · CH 01 / LISTEN MODE` 行，底部加 `● CONNECTED / STREAMING NCM` 行。

- [ ] **Step 4.1: styles.css 加 .player 容器样式**

styles.css 末尾追加：

```css
/* ───────── Player · 主容器 + halo ───────── */
.player {
  position: relative;
  background: #0a100c;
  border: 1px solid rgba(74, 222, 128, 0.18);
  border-radius: 14px;
  padding: 18px 16px 12px;
  margin: 14px 12px;
  color: #d4d8d4;
  background-image: radial-gradient(circle, rgba(255, 255, 255, 0.06) 1px, transparent 1.2px);
  background-size: 11px 11px;
  box-shadow:
    0 0 24px rgba(74, 222, 128, 0.22),
    0 0 48px rgba(74, 222, 128, 0.15),
    0 0 80px rgba(74, 222, 128, 0.08);
}

/* top status row */
.player-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-family: 'Courier New', monospace;
  font-size: 9px;
  letter-spacing: 2px;
  color: rgba(255, 255, 255, 0.4);
  margin-bottom: 4px;
}
.player-top .brand {
  color: #4ade80;
  font-weight: 600;
  text-shadow: 0 0 6px rgba(74, 222, 128, 0.4);
}

/* footer row */
.player-foot {
  display: flex;
  justify-content: space-between;
  font-family: 'Courier New', monospace;
  font-size: 8px;
  letter-spacing: 2px;
  color: rgba(255, 255, 255, 0.25);
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed rgba(255, 255, 255, 0.06);
}

/* 中段 divider（clock 和 track 之间） */
.player-divider {
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(74, 222, 128, 0.2), transparent);
  margin: 14px 0 12px;
}
```

- [ ] **Step 4.2: Player.jsx 在容器内加 top status / divider / footer**

在 Player.jsx 的 `return ( <div className="player">` 之内：

把当前结构改为：
```jsx
return (
    <div className="player">
      <div className="player-top">
        <span className="brand">CLAUDIO · CH 01</span>
        <span>{mode === 'dj' ? 'DJ MODE' : 'LISTEN MODE'}</span>
      </div>

      <ClockHero isPlaying={isPlaying} />

      <div className="player-divider"></div>

      {/* ↓ 这里是原来的 <div className="track-row"> 等渲染，保持不变 */}
      <div className="track-row">
        ...
      </div>

      {/* 其他 progress-row / controls / vol-row / up-next */}
      ...

      <div className="player-foot">
        <span>● CONNECTED</span>
        <span>STREAMING NCM</span>
      </div>
    </div>
);
```

注意：保留 `<audio>` 元素的位置，audio refs 不变。

- [ ] **Step 4.3: 在窗口验证 halo + 点阵底 + 状态行**

Expected: 整个 Player 周围浮出 3 层柔光绿 halo（外圈 80px 范围）；底纹是细密的白点；顶部 `CLAUDIO · CH 01` 绿色 mono + `LISTEN MODE` 灰色 mono；底部 `● CONNECTED` + `STREAMING NCM`。

**halo 风险点：** 如果 Electron transparent 窗把外延 shadow 切了（spec §实现风险 1），调大 `.player` 的 margin 让 shadow 有 30px 内边距即可。

- [ ] **Step 4.4: 提交**

```bash
git add apps/desktop/renderer/components/Player.jsx apps/desktop/renderer/styles.css
git commit -m "feat(player): halo glow + dot grid bg + top/footer status rows"
```

---

## Task 5: 抽出 TrackMeta 子组件（封面 + 标题 + 歌手 + VU 占位）

**Files:**
- Create: `apps/desktop/renderer/components/player/TrackMeta.jsx`
- Modify: `apps/desktop/renderer/components/Player.jsx`（替换原 track-row）
- Modify: `apps/desktop/renderer/styles.css`（追加新样式，删旧的 .track-row）

TrackMeta = cover + VU 占位 + 标题/歌手。VU 现在是装饰性 keyframe（Task 9 接入真 AnalyserNode）。

- [ ] **Step 5.1: 创建 TrackMeta.jsx**

```jsx
// apps/desktop/renderer/components/player/TrackMeta.jsx
import React from 'react';

export default function TrackMeta({ track, isDj }) {
  return (
    <div className="track-meta-row">
      {track?.cover && !isDj ? (
        <img className="tm-cover" src={track.cover} alt="" referrerPolicy="no-referrer" />
      ) : (
        <div className="tm-cover tm-cover-empty">{isDj ? '🎙' : '♪'}</div>
      )}
      <div className="tm-vu" aria-hidden="true">
        <span></span><span></span><span></span>
      </div>
      <div className="tm-text">
        <div className="tm-title">
          {isDj ? 'Claudio speaking…' : (track ? track.name : '(nothing playing)')}
        </div>
        <div className="tm-artist">
          {isDj ? 'DJ intro' : (track ? track.artist : '—')}
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 5.2: Player.jsx 替换原 track-row**

在 Player.jsx 顶部 imports 加：
```jsx
import TrackMeta from './player/TrackMeta.jsx';
```

把原 `<div className="track-row"> ... </div>`（约 495-515 行）整段替换为：
```jsx
      <TrackMeta track={current} isDj={isDj} />
```

- [ ] **Step 5.3: styles.css 加新样式**

styles.css 末尾追加：

```css
/* ───────── Player · TrackMeta ───────── */
.track-meta-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 10px;
}
.tm-cover {
  width: 44px; height: 44px;
  border-radius: 4px;
  background: linear-gradient(135deg, #1a2a20, #0a1a14);
  flex-shrink: 0;
  border: 1px solid rgba(74, 222, 128, 0.15);
  overflow: hidden;
  position: relative;
}
.tm-cover-empty {
  display: flex; align-items: center; justify-content: center;
  font-size: 18px; color: rgba(255,255,255,0.4);
}
.tm-cover::after {
  content: '';
  position: absolute; inset: 0;
  background: repeating-linear-gradient(0deg, transparent, transparent 2px, rgba(74,222,128,0.05) 2px, rgba(74,222,128,0.05) 3px);
  pointer-events: none;
}
.tm-vu {
  display: flex; gap: 2px; align-items: flex-end;
  width: 14px; height: 26px;
  flex-shrink: 0;
}
.tm-vu span {
  display: block; width: 3px;
  background: #4ade80;
  box-shadow: 0 0 4px #4ade80;
  height: 12px;
  animation: tm-vu 0.9s ease-in-out infinite;
}
.tm-vu span:nth-child(1) { animation-delay: 0s; }
.tm-vu span:nth-child(2) { animation-delay: 0.2s; }
.tm-vu span:nth-child(3) { animation-delay: 0.1s; }
@keyframes tm-vu {
  0%, 100% { height: 5px; }
  50%      { height: 24px; }
}
.tm-text { flex: 1; min-width: 0; }
.tm-title {
  font-size: 14px; font-weight: 600; color: #f0f4f0;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.tm-artist { font-size: 11px; opacity: 0.55; margin-top: 2px; }
```

可以同时删除 styles.css 旧的 `.track-row` / `.cover` / `.now-playing` / `.artist` 样式（grep 确认无其他引用后删）。

- [ ] **Step 5.4: 在窗口验证**

Expected: 封面 + 旁边 3 根装饰 VU 柱（CSS 动画跳）+ 标题歌手。布局更紧凑。

- [ ] **Step 5.5: 提交**

```bash
git add apps/desktop/renderer/components/player/TrackMeta.jsx apps/desktop/renderer/components/Player.jsx apps/desktop/renderer/styles.css
git commit -m "refactor(player): extract TrackMeta — cover + VU + title/artist"
```

---

## Task 6: TrackData 组件（BPM / KEY / E / MATCH）

**Files:**
- Create: `apps/desktop/renderer/components/player/TrackData.jsx`
- Modify: `apps/desktop/renderer/components/Player.jsx`
- Modify: `apps/desktop/renderer/styles.css`

展示 Task 1 注入的 audio_meta + 现有的 rank_score。缺数据显 `—`。

- [ ] **Step 6.1: 创建 TrackData.jsx**

```jsx
// apps/desktop/renderer/components/player/TrackData.jsx
import React from 'react';

function fmt(v, unit = '') {
  if (v === null || v === undefined || v === '') return '—';
  return `${v}${unit}`;
}

export default function TrackData({ track }) {
  if (!track) return <div className="track-data" />;
  const match = typeof track.rank_score === 'number'
    ? `${Math.round(track.rank_score * 100)}%`
    : null;
  return (
    <div className="track-data">
      <span>BPM <em>{fmt(track.bpm)}</em></span>
      <span>KEY <em>{fmt(track.camelot)}</em></span>
      <span>E <em>{fmt(track.energy)}</em></span>
      <span>MATCH <em>{fmt(match)}</em></span>
    </div>
  );
}
```

- [ ] **Step 6.2: Player.jsx 引入并渲染（删除原 .match-score 内联）**

顶部 imports：
```jsx
import TrackData from './player/TrackData.jsx';
```

在 `<TrackMeta />` 后面插入：
```jsx
      <TrackData track={isDj ? null : current} />
```

同时把 TrackMeta.jsx 里原本的 .match-score 行（在 5.1 我没保留，已删）确认已清掉。

- [ ] **Step 6.3: styles.css 加 .track-data 样式**

末尾追加：
```css
/* ───────── Player · TrackData ───────── */
.track-data {
  display: flex;
  gap: 14px;
  font-family: 'Courier New', monospace;
  font-size: 9px;
  letter-spacing: 1.5px;
  color: rgba(255, 255, 255, 0.4);
  margin-bottom: 12px;
  padding-left: 54px; /* 对齐 cover 之后 */
  min-height: 14px;
}
.track-data em {
  font-style: normal;
  color: #4ade80;
  margin-left: 3px;
}
```

- [ ] **Step 6.4: 在窗口验证**

Expected: cover 下方一行 `BPM 104 KEY 8B E 78 MATCH 87%`，数字绿色，标签灰白色，全 monospace 小写。当 audio_meta 缺失时显 `—`。

- [ ] **Step 6.5: 提交**

```bash
git add apps/desktop/renderer/components/player/TrackData.jsx apps/desktop/renderer/components/Player.jsx apps/desktop/renderer/styles.css
git commit -m "feat(player): TrackData row — BPM/KEY/E/MATCH metrics"
```

---

## Task 7: 抽出 ProgressBar（drag scrub + hover 预览）

**Files:**
- Create: `apps/desktop/renderer/components/player/ProgressBar.jsx`
- Modify: `apps/desktop/renderer/components/Player.jsx`
- Modify: `apps/desktop/renderer/styles.css`

drag scrub: mousedown 进 dragging 态，mousemove 计算 frac，mouseup 实际 seek。hover preview: 鼠标在条上 hover 时显示 `01:42` 时间。

- [ ] **Step 7.1: 创建 ProgressBar.jsx**

```jsx
// apps/desktop/renderer/components/player/ProgressBar.jsx
import React, { useRef, useState, useEffect } from 'react';

function fmtTime(s) {
  if (!Number.isFinite(s)) return '0:00';
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, '0')}`;
}

// 纯函数：从鼠标 clientX 和 bar rect 算出 0-1 比例（clamp）
export function fracFromMouseX(clientX, rect) {
  if (!rect || rect.width <= 0) return 0;
  return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
}

export default function ProgressBar({ current, total, onSeek }) {
  const barRef = useRef(null);
  const [dragFrac, setDragFrac] = useState(null);  // null = 非拖动态
  const [hoverInfo, setHoverInfo] = useState(null); // { x, time } | null
  const dragging = dragFrac !== null;

  // 拖动中：监听 window mousemove/mouseup（避免离开 bar 时丢事件）
  useEffect(() => {
    if (!dragging) return;
    function onMove(e) {
      const rect = barRef.current?.getBoundingClientRect();
      setDragFrac(fracFromMouseX(e.clientX, rect));
    }
    function onUp(e) {
      const rect = barRef.current?.getBoundingClientRect();
      const frac = fracFromMouseX(e.clientX, rect);
      setDragFrac(null);
      if (Number.isFinite(total) && total > 0) {
        // 防止拖到末尾立刻触发 ended
        const target = Math.max(0, Math.min(total - 0.5, frac * total));
        onSeek?.(target);
      }
    }
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [dragging, total, onSeek]);

  const enabled = Number.isFinite(total) && total > 0;
  const fillFrac = dragging
    ? dragFrac
    : (enabled ? current / total : 0);

  function onMouseDown(e) {
    if (!enabled) return;
    const rect = e.currentTarget.getBoundingClientRect();
    setDragFrac(fracFromMouseX(e.clientX, rect));
  }

  function onMouseMove(e) {
    if (!enabled || dragging) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const frac = fracFromMouseX(e.clientX, rect);
    setHoverInfo({ x: frac * rect.width, time: fmtTime(frac * total) });
  }

  function onMouseLeave() { setHoverInfo(null); }

  return (
    <div className="progress-row">
      <span className="time">{fmtTime(dragging ? dragFrac * total : current)}</span>
      <div
        ref={barRef}
        className={`progress-bar ${enabled ? '' : 'disabled'}`}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseLeave={onMouseLeave}
      >
        <div className="progress-fill" style={{ width: `${fillFrac * 100}%` }} />
        <div className="progress-knob" style={{ left: `${fillFrac * 100}%` }} />
        {hoverInfo && (
          <div className="progress-tooltip" style={{ left: hoverInfo.x }}>{hoverInfo.time}</div>
        )}
      </div>
      <span className="time">{fmtTime(total)}</span>
    </div>
  );
}
```

- [ ] **Step 7.2: Player.jsx 替换原 progress-row**

顶部 imports 加：
```jsx
import ProgressBar from './player/ProgressBar.jsx';
```

把 Player.jsx 现有的 `<div className="progress-row">` 块（含两个 fmtTime span + .progress-bar / .progress-fill + onClick seek）整段替换为：

```jsx
      <ProgressBar
        current={progress.current}
        total={progress.total}
        onSeek={(t) => {
          const a = getActive();
          if (a) a.currentTime = t;
        }}
      />
```

原 Player.jsx 的 `seek(e)` 函数和它的 fmtTime 局部函数可以删除。

- [ ] **Step 7.3: styles.css 加 ProgressBar 新样式**

末尾追加（同时替换/删除旧的 .progress-row 样式以避免冲突）：

```css
/* ───────── Player · ProgressBar ───────── */
.progress-row {
  display: flex;
  align-items: center;
  gap: 10px;
  font-family: 'Courier New', monospace;
  font-size: 10px;
  color: rgba(255, 255, 255, 0.5);
  margin-bottom: 12px;
}
.progress-row .time {
  font-variant-numeric: tabular-nums;
  min-width: 32px;
}
.progress-bar {
  flex: 1;
  height: 14px; /* 视觉条 2px，但热区拉到 14px 方便鼠标点 */
  position: relative;
  cursor: pointer;
  display: flex; align-items: center;
}
.progress-bar.disabled { cursor: not-allowed; opacity: 0.4; }
.progress-bar::before {
  content: '';
  position: absolute;
  left: 0; right: 0;
  top: 50%; transform: translateY(-50%);
  height: 2px;
  background: rgba(255, 255, 255, 0.08);
  border-radius: 1px;
}
.progress-fill {
  position: absolute;
  left: 0; top: 50%; transform: translateY(-50%);
  height: 2px;
  background: #4ade80;
  border-radius: 1px;
  box-shadow: 0 0 8px rgba(74, 222, 128, 0.6);
  pointer-events: none;
}
.progress-knob {
  position: absolute;
  top: 50%;
  width: 8px; height: 8px;
  transform: translate(-50%, -50%);
  background: #4ade80;
  border-radius: 50%;
  box-shadow: 0 0 8px #4ade80;
  pointer-events: none;
}
.progress-tooltip {
  position: absolute;
  bottom: 18px;
  transform: translateX(-50%);
  background: rgba(0, 0, 0, 0.8);
  border: 1px solid rgba(74, 222, 128, 0.3);
  color: #4ade80;
  font-family: 'Courier New', monospace;
  font-size: 10px;
  padding: 2px 6px;
  border-radius: 3px;
  pointer-events: none;
  white-space: nowrap;
}
```

- [ ] **Step 7.4: 在窗口验证 drag + hover**

Expected:
- 鼠标 hover 条上：上方浮出 `01:42` tooltip
- mousedown 拖动：knob 跟着鼠标，左侧时间数字也跟着变（预览）
- mouseup：实际 seek，音频跳转到对应位置
- duration 未知时：cursor 变 not-allowed，整条灰一点

- [ ] **Step 7.5: 提交**

```bash
git add apps/desktop/renderer/components/player/ProgressBar.jsx apps/desktop/renderer/components/Player.jsx apps/desktop/renderer/styles.css
git commit -m "feat(player): ProgressBar with drag scrub + hover time preview"
```

---

## Task 8: Listen 模式音量迁移到 GainNode

**Files:**
- Modify: `apps/desktop/renderer/components/Player.jsx`

VU 接 AnalyserNode 要求 Listen 模式也走 Web Audio 链路。现状 `ensureWebAudio()` 只在 DJ mode 首次 crossfade 时 lazy init。改为 Player 启动时（第一次 togglePlay 后）就 ensureWebAudio，并把 `audio.volume` 写入逻辑统一切到 `gainNode.gain.value`。

**关键约束：** `createMediaElementSource` 一旦调用，audio.volume 不再生效，必须走 GainNode。这是不可逆的，所以 ensureWebAudio 必须在第一次 user gesture 之后才能调用（避免 AudioContext 进入 suspended 状态）。

- [ ] **Step 8.1: 把 ensureWebAudio 在 togglePlay 里强制调用**

修改 Player.jsx 的 `togglePlay()`：

```jsx
function togglePlay() {
    const a = getActive();
    if (!a) return;
    // 第一次 togglePlay = 用户手势，确保 Web Audio 启动（Listen + DJ 都需要）
    ensureWebAudio();
    const ctx = audioCtxRef.current;
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch((err) => console.warn('[player] audioCtx resume failed:', err));
    }
    if (a.paused) {
      a.play().catch((err) => {
        console.warn('[player] play rejected:', err);
        if (err?.name === 'NotSupportedError' || a.networkState === a.NETWORK_NO_SOURCE) {
          onError();
        }
      });
    } else {
      a.pause();
    }
}
```

- [ ] **Step 8.2: 检查 volume useEffect 已经处理 GainNode**

读 Player.jsx 第 153-166 行 —— 现有 useEffect 已经先走 GainNode 再回退到 audio.volume。这层逻辑不需要改，但要确认 ensureWebAudio 在 togglePlay 启动后 gainRef 都已经存在。Run dev，按 ▶，看 console 是否有 `[player] play rejected` 或 silence。

- [ ] **Step 8.3: 在窗口验证 Listen 模式音量**

Expected:
- 启动 Claudio，Listen 模式
- 按 ▶ 播放第一首歌
- 拖 VOL slider，音量随之变化（GainNode 在工作）
- 不出现"开始播放但是静音"

- [ ] **Step 8.4: 提交**

```bash
git add apps/desktop/renderer/components/Player.jsx
git commit -m "refactor(player): ensure Web Audio init on togglePlay so Listen mode also routes through GainNode (prep for VU)"
```

---

## Task 9: Vu 组件（真接 AnalyserNode）

**Files:**
- Create: `apps/desktop/renderer/components/player/Vu.jsx`
- Modify: `apps/desktop/renderer/components/Player.jsx`（暴露 analyserRef + 传给 TrackMeta → Vu）
- Modify: `apps/desktop/renderer/components/player/TrackMeta.jsx`（用 `<Vu />` 替换装饰 `<div class="tm-vu">`）

把 source → gain 改造为 source → gain → analyser → destination。3 根柱按频段分（低/中/高），高度从 getByteFrequencyData 取。

- [ ] **Step 9.1: Player.jsx 在 ensureWebAudio 里加 analyser 节点**

修改 Player.jsx 中的 `ensureWebAudio()`，在 createGain 之后挂 analyser：

```jsx
  const analyserARef = useRef(null);
  const analyserBRef = useRef(null);

  function ensureWebAudio() {
    if (audioCtxRef.current) return audioCtxRef.current;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) {
      console.warn('[player] Web Audio not supported; DJ crossfade + VU disabled');
      return null;
    }
    const ctx = new Ctx();
    audioCtxRef.current = ctx;
    const setupChain = (audioEl) => {
      const src = ctx.createMediaElementSource(audioEl);
      const gain = ctx.createGain();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.8;
      src.connect(gain);
      gain.connect(analyser);
      analyser.connect(ctx.destination);
      return { gain, analyser };
    };
    if (audioARef.current && audioBRef.current) {
      const a = setupChain(audioARef.current);
      const b = setupChain(audioBRef.current);
      gainARef.current = a.gain;
      gainBRef.current = b.gain;
      analyserARef.current = a.analyser;
      analyserBRef.current = b.analyser;
      gainARef.current.gain.value = activeAudio === 'A' ? volume : 0;
      gainBRef.current.gain.value = activeAudio === 'B' ? volume : 0;
    }
    return ctx;
  }
```

- [ ] **Step 9.2: 创建 Vu.jsx**

```jsx
// apps/desktop/renderer/components/player/Vu.jsx
import React, { useEffect, useRef } from 'react';

/**
 * 真 VU：从 AnalyserNode.getByteFrequencyData 分 3 段映射为 3 根柱高。
 * Analyser 不可用时：CSS keyframe 装饰兜底（在 styles.css 已定义）。
 */
export default function Vu({ analyser, isPlaying }) {
  const aRef = useRef(null);
  const bRef = useRef(null);
  const cRef = useRef(null);
  const rafRef = useRef(0);

  useEffect(() => {
    if (!analyser || !isPlaying) return;
    const buf = new Uint8Array(analyser.frequencyBinCount); // 64
    function tick() {
      analyser.getByteFrequencyData(buf);
      // 分 3 段：低（0..7）/ 中（8..23）/ 高（24..63）
      const low  = sliceMax(buf, 0, 8);
      const mid  = sliceMax(buf, 8, 24);
      const hi   = sliceMax(buf, 24, 64);
      // 0..255 → 5..24px
      if (aRef.current) aRef.current.style.height = `${5 + (low  / 255) * 19}px`;
      if (bRef.current) bRef.current.style.height = `${5 + (mid  / 255) * 19}px`;
      if (cRef.current) cRef.current.style.height = `${5 + (hi   / 255) * 19}px`;
      rafRef.current = requestAnimationFrame(tick);
    }
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [analyser, isPlaying]);

  // 没有 analyser 时退化为纯装饰（class 不带 .live → 走 CSS keyframe）
  const live = !!analyser && isPlaying;
  return (
    <div className={`tm-vu ${live ? 'live' : ''}`} aria-hidden="true">
      <span ref={aRef}></span>
      <span ref={bRef}></span>
      <span ref={cRef}></span>
    </div>
  );
}

function sliceMax(buf, from, to) {
  let m = 0;
  for (let i = from; i < to; i++) if (buf[i] > m) m = buf[i];
  return m;
}
```

- [ ] **Step 9.3: TrackMeta.jsx 替换装饰 VU 为 `<Vu />`**

修改 `TrackMeta.jsx`：
```jsx
import React from 'react';
import Vu from './Vu.jsx';

export default function TrackMeta({ track, isDj, analyser, isPlaying }) {
  return (
    <div className="track-meta-row">
      {track?.cover && !isDj ? (
        <img className="tm-cover" src={track.cover} alt="" referrerPolicy="no-referrer" />
      ) : (
        <div className="tm-cover tm-cover-empty">{isDj ? '🎙' : '♪'}</div>
      )}
      <Vu analyser={analyser} isPlaying={isPlaying} />
      <div className="tm-text">
        <div className="tm-title">
          {isDj ? 'Claudio speaking…' : (track ? track.name : '(nothing playing)')}
        </div>
        <div className="tm-artist">
          {isDj ? 'DJ intro' : (track ? track.artist : '—')}
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 9.4: Player.jsx 传递 analyser 给 TrackMeta**

```jsx
const activeAnalyser = activeAudio === 'A' ? analyserARef.current : analyserBRef.current;

// ... 渲染处
<TrackMeta track={current} isDj={isDj} analyser={activeAnalyser} isPlaying={isPlaying} />
```

注意：`analyserARef.current` 在 ensureWebAudio 调用前是 null —— Vu 会自动降级到 CSS 装饰。

- [ ] **Step 9.5: styles.css 调整 .tm-vu 让 live 模式不跑 keyframe**

把 Task 5.3 写的 `.tm-vu span` 默认 animation 改为只在 idle（无 .live）时跑：

```css
.tm-vu span {
  display: block; width: 3px;
  background: #4ade80;
  box-shadow: 0 0 4px #4ade80;
  height: 12px;
  transition: height 60ms linear;
}
.tm-vu:not(.live) span {
  animation: tm-vu 0.9s ease-in-out infinite;
}
.tm-vu:not(.live) span:nth-child(1) { animation-delay: 0s; }
.tm-vu:not(.live) span:nth-child(2) { animation-delay: 0.2s; }
.tm-vu:not(.live) span:nth-child(3) { animation-delay: 0.1s; }
@keyframes tm-vu {
  0%, 100% { height: 5px; }
  50%      { height: 24px; }
}
```

- [ ] **Step 9.6: 在窗口验证 VU 真跳**

Expected:
- 第一次 ▶ 之前：VU 三柱按 CSS keyframe 循环跳（装饰模式）
- ▶ 之后：VU 跟随音乐节拍跳 —— 鼓点强 → 低频高、人声 → 中频高、镲片 → 高频高
- 暂停时：VU 停在当前高度
- DJ 播报阶段（cover 切 🎙）：VU 跟 DJ 嗓音跳

- [ ] **Step 9.7: 提交**

```bash
git add apps/desktop/renderer/components/player/Vu.jsx apps/desktop/renderer/components/player/TrackMeta.jsx apps/desktop/renderer/components/Player.jsx apps/desktop/renderer/styles.css
git commit -m "feat(player): Vu component reads AnalyserNode frequency data — real audio-reactive bars"
```

---

## Task 10: 控件行 restyle（扁平 icon + inline VOL）

**Files:**
- Modify: `apps/desktop/renderer/components/Player.jsx`（替换 controls + vol-row）
- Modify: `apps/desktop/renderer/styles.css`（删旧 .ctrl-btn / .vol-row，加新 .player-controls）

把现有的 5 个圆框按钮（⏮ ▶ ⏭ ♡ LIST）改成扁平 icon，无圆形外框，VOL slider 移到右侧 inline。

- [ ] **Step 10.1: Player.jsx 替换 controls + vol-row**

把现有的 `<div className="controls">...</div>` + `<div className="vol-row">...</div>`（约 549-590 行）整段替换为：

```jsx
      <div className="player-controls">
        <div className="ctrls-left">
          <button
            className="ctrl-icon"
            title="previous"
            onClick={prevTrack}
            disabled={isDj || idx === 0}
          >⏮</button>
          <button
            className="ctrl-icon ctrl-icon-play"
            title={isPlaying ? 'pause' : 'play'}
            onClick={togglePlay}
          >{isPlaying ? '⏸' : '▶'}</button>
          <button
            className="ctrl-icon"
            title="next"
            onClick={nextTrack}
            disabled={isDj}
          >⏭</button>
          <button
            className={`ctrl-icon ctrl-heart ${hearted ? 'on' : ''}`}
            title={hearted ? 'unheart' : 'heart this'}
            onClick={toggleHeart}
            disabled={isDj || !current}
          >{hearted ? '♥' : '♡'}</button>
          <button
            className={`ctrl-list ${showQueue ? 'active' : ''}`}
            title={showQueue ? 'hide upcoming' : 'show upcoming'}
            onClick={() => setShowQueue((v) => !v)}
            disabled={isDj || queue.length <= idx + 1}
          >LIST</button>
        </div>
        <div className="ctrls-right">
          <span className="vol-label">VOL</span>
          <input
            type="range" min="0" max="1" step="0.01"
            value={volume}
            onChange={(e) => setVolume(parseFloat(e.target.value))}
            className="vol-slider"
            title={`volume ${Math.round(volume * 100)}%`}
          />
        </div>
      </div>
```

- [ ] **Step 10.2: styles.css 删旧 + 加新**

删除（或 grep 确认无其他引用后删）：`.controls` / `.ctrl-btn` / `.ctrl-btn-primary` / `.heart-btn` / `.list-btn` / `.vol-row` / `.vol-label` / `.vol-slider` 旧样式。

末尾追加：
```css
/* ───────── Player · controls (flat) ───────── */
.player-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 4px;
  margin-bottom: 10px;
}
.ctrls-left {
  display: flex;
  align-items: center;
  gap: 18px;
}
.ctrls-right {
  display: flex;
  align-items: center;
  gap: 6px;
  font-family: 'Courier New', monospace;
  font-size: 9px;
  letter-spacing: 1.5px;
  color: rgba(255, 255, 255, 0.4);
}
.ctrl-icon {
  background: transparent;
  border: none;
  color: rgba(255, 255, 255, 0.7);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
  padding: 0;
  transition: color 0.15s, text-shadow 0.15s;
}
.ctrl-icon:hover { color: #4ade80; text-shadow: 0 0 6px rgba(74, 222, 128, 0.5); }
.ctrl-icon:disabled { color: rgba(255, 255, 255, 0.2); cursor: not-allowed; text-shadow: none; }
.ctrl-icon-play {
  color: #4ade80;
  font-size: 20px;
  text-shadow: 0 0 8px rgba(74, 222, 128, 0.5);
}
.ctrl-heart.on { color: #4ade80; text-shadow: 0 0 6px rgba(74, 222, 128, 0.5); }
.ctrl-list {
  background: transparent;
  border: 1px solid transparent;
  color: rgba(255, 255, 255, 0.5);
  font-family: 'Courier New', monospace;
  font-size: 9px;
  letter-spacing: 1.5px;
  padding: 3px 8px;
  cursor: pointer;
  border-radius: 3px;
}
.ctrl-list:hover { color: #4ade80; border-color: rgba(74, 222, 128, 0.3); }
.ctrl-list.active { color: #4ade80; border-color: rgba(74, 222, 128, 0.4); }
.ctrl-list:disabled { color: rgba(255, 255, 255, 0.2); cursor: not-allowed; }

.vol-label { font-variant-numeric: tabular-nums; }
.vol-slider {
  -webkit-appearance: none;
  width: 60px;
  height: 2px;
  background: rgba(255, 255, 255, 0.08);
  border-radius: 1px;
  outline: none;
  cursor: pointer;
}
.vol-slider::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 8px; height: 8px;
  border-radius: 50%;
  background: #4ade80;
  box-shadow: 0 0 6px #4ade80;
}
```

- [ ] **Step 10.3: 在窗口验证**

Expected:
- 5 个按钮全扁平，无圆框
- ▶ 是绿色发光，其他按钮 hover 时变绿
- ♡/♥ 喜欢时是绿色发光
- LIST 是 monospace 小标签
- VOL inline 在右侧，绿色发光小圆点 thumb

- [ ] **Step 10.4: 提交**

```bash
git add apps/desktop/renderer/components/Player.jsx apps/desktop/renderer/styles.css
git commit -m "feat(player): flat icon controls + inline VOL slider"
```

---

## Task 11: 真窗口最终 smoke test

**Files:** 无（只是手工 QA）

按 spec §测试 的视觉验收清单，整窗跑一遍。

- [ ] **Step 11.1: 全量重启 Claudio**

```bash
# 终止 npm dev
# 再启动
npm --prefix apps/desktop run dev
```

- [ ] **Step 11.2: Welcome → Listen 模式**

Welcome 屏点 Listen，进入主屏。

**Expected：**
- Player 整体被绿色 halo 包裹（box-shadow 没被切）
- 顶部 `CLAUDIO · CH 01` / `LISTEN MODE`
- 像素时钟 + 日期 + ON AIR（暂停时灰）
- 分割线
- 封面 + VU（CSS 装饰跳）+ 标题/歌手 + 数据行 + 进度条 + 控件 + footer

- [ ] **Step 11.3: ▶ 播放第一首**

Expected：
- 听到声音
- ON AIR 变绿色发光
- VU 改为真跟随音频跳（不是 CSS 装饰循环）
- progress 跟着走
- BPM/KEY/E 数字露出（若 audio_meta 命中）

- [ ] **Step 11.4: drag scrub**

鼠标按住进度条 knob 拖到 50%。

Expected：松手后音频跳到对应位置，没有触发 onEnded。

- [ ] **Step 11.5: hover preview**

鼠标在进度条上滑动（不按）。

Expected：上方出现绿色 `01:42` 时间预览 tooltip。

- [ ] **Step 11.6: heart**

点 ♡ 喜欢。

Expected：变 ♥ 绿色发光；服务器收到 heart 事件（看 console 或服务器日志）。

- [ ] **Step 11.7: LIST**

点 LIST 展开 UP NEXT。

Expected：折叠面板正常展开/收起（这块没改，应该照常工作）。

- [ ] **Step 11.8: DJ 介入**

等到自然过场时 Claudio 说话。

Expected：
- cover 区切到 🎙
- title 变 "Claudio speaking…"
- artist 变 "DJ intro"
- 时钟 hero 不动（spec 明确）
- VU 跟 DJ 嗓音跳
- 播完 DJ 自动续到下一首

- [ ] **Step 11.9: 模式标签**

修改 prefs.mode = 'dj' 通过 curl：
```bash
curl -X POST http://127.0.0.1:8080/api/prefs/mode -d '{"value":"dj"}'
```
刷新窗口或重启。

Expected：顶部 `LISTEN MODE` 变 `DJ MODE`。（切换按钮 spec 明确不做）

- [ ] **Step 11.10: 看 console 没报错**

devtools console 应该没有 React warning / TypeError / play rejected。

- [ ] **Step 11.11: 最终 commit + push 选项**

如果以上全过：

```bash
# 看看还有没有零碎改动
git status
# 没有就 OK；有就视情况补 commit
```

可选：合并到 main 是默认（已在 main），推到远端等用户决定。

---

## 完成判定

11 个 task 全部 commit；窗口手工验收 11.2-11.10 全过；所有 server test 仍绿（109+6=115 passing）。

无 DJ mode 切换按钮 / Energy 列调整 / channel 切换 — 这些都在 spec 范围外，是未来工作。
