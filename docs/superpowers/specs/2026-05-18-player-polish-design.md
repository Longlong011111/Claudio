# Player 二次精修 · 赛博方向设计

**Date:** 2026-05-18
**Status:** Approved (brainstorm)
**Owner:** longlong

## 背景

V2.5 完成 + welcome 屏定稿后，Player 仍是早期的紧凑布局：48px 封面 + 歌名 + 进度条 + 5 个圆框按钮 + VOL slider + 折叠 UP NEXT。已经能跑通核心需求，但跟 welcome 屏定下的视觉语言（点阵底 / 像素字 / 绿色 spotlight / 透明窗）不在一个家族。

二次精修目标：把 Player 升级为 Claudio 主面板，承载 welcome 屏的视觉语言，并把 V2.5 backfill 出来的音频特征（BPM/Key/Energy）露出来。

视觉锚点参考用户提供的 image6 reference（外圈柔光 halo + 大像素 LED 时钟 + 点阵底 + monospace 元信息）。

## 视觉方向：赛博 / 科技感 / 未来感

**保留：**
- 外圈柔光 halo（3 段 box-shadow：24/48/80px）
- 点阵底纹（半径 1px 白点，11px 网格，比 welcome 略密）
- 像素字（Press Start 2P，仅用于大时钟和品牌字）
- 绿色高亮 #4ade80（与 welcome 同色）
- monospace 元信息（Courier New，全大写 + letter-spacing）

**排除：**
- 4 角 bracket（halo 即框）
- 复古设备感（不要琥珀色 LED / walkman 边框）
- 圆框按钮（按钮全扁平 SVG icon）

## 布局结构

App.jsx 原来的 `<div className="clock">` 删除，时钟吸纳进 Player 内部。Player 升级为 App 主面板。

```
┌────────────────────────────────────────┐
│ (halo glow，外圈 box-shadow)            │
│ ┌────────────────────────────────────┐ │
│ │ CLAUDIO · CH 01       LISTEN MODE  │ │ ← top status row
│ │                                    │ │
│ │           22:47                    │ │ ← clock hero (像素字, 48px)
│ │     MONDAY · 18-MAY-2026           │ │
│ │           ● ON AIR                 │ │
│ │ ─────────────────────────          │ │ ← gradient divider
│ │ [cover][VU] Stronger               │ │ ← track meta
│ │             Kanye West             │ │
│ │ BPM 104 · KEY 8B · E 78 · 87%      │ │ ← data row
│ │ 01:42 ────────●──── 05:11          │ │ ← progress (drag)
│ │ ⏮ ▶ ⏭ ♥ LIST       VOL ───        │ │ ← controls + inline vol
│ │ ─────────────────────────          │ │ ← dashed divider
│ │ ● CONNECTED      STREAMING NCM     │ │ ← footer
│ └────────────────────────────────────┘ │
└────────────────────────────────────────┘
```

时钟字号：48px（v3 mockup 用了 56px，用户要求"稍微小一点"）。

## 组件拆分

Player.jsx 当前 616 行，加完所有改动会到 ~850 行。拆为 1 个编排 + 5 个展示子组件：

```
apps/desktop/renderer/components/
  Player.jsx              # 编排：audio refs / state / effects / event handlers
  player/
    ClockHero.jsx         # 像素时钟 + 日期 + ● ON AIR
    TrackMeta.jsx         # 小封面 + VU + 歌名/歌手
    TrackData.jsx         # BPM / KEY / E / MATCH metrics
    ProgressBar.jsx       # drag scrub + hover 预览时间
    Vu.jsx                # AnalyserNode 实时频谱（3 柱）
```

样式：styles.css 加 ~250 行 `/* player */` 区段，不另开文件（保持当前单一全局 css 约定）。

**子组件接口（细节）：**

```jsx
<ClockHero />
  // 无 props。内部 setInterval(30s) 维护 now state。
  // 副信息日期靠 toLocaleDateString('en-GB', { weekday: 'long', day: '2-digit', month: 'short', year: 'numeric' })
  // ON AIR 状态从 prop 或全局取（参见数据流）

<TrackMeta track={current} isDj={isDj} audioRef={activeAudioRef} />
  // current: queue[idx] 或 null（占位 ♪）
  // isDj: bool，true 时显示 🎙 + "Claudio speaking…"
  // audioRef: 传给 Vu 用于挂 AnalyserNode

<TrackData track={current} />
  // 展示 BPM / KEY / E / MATCH。缺数据时显 "—"

<ProgressBar audioRef={activeAudioRef} duration={total} current={current} onSeek={fn} />
  // 内部 useState 管 dragging / dragPosition / hoverPosition
  // onSeek(seconds) 由 Player 处理 audioEl.currentTime = ...

<Vu audioRef={activeAudioRef} isPlaying={isPlaying} />
  // 内部 rAF 循环读 AnalyserNode.getByteFrequencyData
  // 把 freq 数组分 3 段映射成 3 个柱高
  // 若 AnalyserNode 不可用：CSS keyframe 装饰兜底
```

## 数据流

**1. BPM / Key / Energy 注入到 queue item**

现状 `apps/server/chat_route.js` 给前端的 queue item 含：
```
{song_id, name, artist, cover, url, rank_score, cosine, rank_recent,
 outro_start_ms, outro_duration_ms}
```

新增：左连接 `audio_meta_by_sid` 表，把 `bpm` / `camelot` / `energy` 注入：
```
{...原字段, bpm, camelot, energy}
```

约束：缺数据时这三个字段为 `null`，前端显示 `—`。

涉及文件：`apps/server/chat_route.js` 和它使用的 queue 构造路径（包括 `buildDjQueue` 中的 inspirationPool 补充）。

**2. VU 接 AnalyserNode**

当前 `ensureWebAudio()` 只在 DJ mode 第一次需要 crossfade 时 lazy 初始化。

改造：
- VU 也是 AnalyserNode 的下游
- 初始化时机：第一次 togglePlay（user gesture）后 ensureWebAudio
- gain chain 加 analyser 节点：

```
source → gain → analyser → destination
                  ↓
              .getByteFrequencyData() → Vu rAF loop
```

参数：fftSize=128（够 3 根柱），smoothingTimeConstant=0.8。频谱数组分 3 段（低/中/高），每段取 max 映射成柱高。

**3. Clock**

Player 内部 `useEffect setInterval(30s)` 即可。秒级冒号 `:` 闪烁纯靠 CSS animation（`animation: blink 1s steps(2) infinite`），不需要 setState。

**4. ON AIR 状态**

`● ON AIR` 仅当 `isPlaying === true` 时显示绿点 + 文字；否则文字降到 50% 透明，绿点不闪。

## 错误处理 / 降级

- **AnalyserNode 不可用**（旧 Chromium / Web Audio API 未支持）→ Vu 自动退化为 CSS keyframe 装饰
- **AudioContext suspended**（autoplay policy）→ 现有 togglePlay 里的 `ctx.resume()` 已覆盖；VU 在 ctx.state !== 'running' 时也退化为 CSS
- **audio_meta 缺失**（约 2% 歌曲未 backfill）→ 显示 `BPM —` / `KEY —` / `E —`，布局不变
- **歌曲 duration 未知**（NCM 元数据延迟）→ ProgressBar 拖动禁用，cursor: not-allowed
- **drag scrub 拖到末尾** → 数学上 clamp 到 `duration - 0.5s`，避免立刻触发 ended

## 测试

**单测：**
- `apps/server/test/chat_route.test.js` 加一组 case：queue item 含 `bpm/camelot/energy`（命中 + 未命中两个 case）
- 渲染层暂无 test 框架（无 Vitest/Jest）。ProgressBar 的 frac → seconds 提取为纯函数 export，但暂不加渲染层 test 基建；靠手工窗口验收。

**视觉/手工验收（jsdom 无法仿真，必须在真窗口跑）：**
- VU 三柱真随音频幅度跳（清唱 vs 鼓点对比）
- Progress drag 顺滑，hover 浮出 `01:42` 预览
- 像素时钟冒号每秒闪一次
- halo 在透明 Electron 窗背景上 glow 正确（不被 Electron transparent 切掉）
- DJ 播报时 cover 切到 🎙，时钟保持不动
- 模式切换接口保留（mode prop 可读，但暂不渲染切换按钮）

## 范围外（暂不做，留接口）

- **DJ mode 切换 UI**：保留 mode prop，仍在 top status 显示 `LISTEN MODE` / `DJ MODE`，但不做点击切换按钮。未来再加（来自 V2 backlog 的延后项）
- **CLAUDIO · CH 01 频道号**：纯装饰，未来若做 mood/playlist 切换可以激活
- **footer 的 STREAMING NCM**：纯装饰，未来 V3 接其他源时变 STREAMING SPOTIFY etc.
- **listener_count 在 Player 显示**：welcome 已显示，Player 不重复

## 实现风险

1. **Electron transparent 窗 + box-shadow halo**：Windows 上 BrowserWindow transparent: true 在边缘有可能切掉外延 shadow。需要先在实窗口验证。若被切，方案 B：halo 内移到 Player border + 增大 padding，给 shadow 留 30px 内边距。
2. **AnalyserNode 在 Listen mode 接入**：现状 Listen mode 不走 Web Audio（直接走 audio.volume）。VU 接入意味着 Listen mode 也要 createMediaElementSource。createMediaElementSource 是不可逆的（一旦 capture，audio.volume 不再生效，全部走 GainNode）。需要把音量逻辑统一从 `audio.volume` 改为 `gainNode.gain.value`。这块已经有部分代码，但要做完整迁移。
3. **VU rAF loop 在 tab 不可见时**：requestAnimationFrame 在窗口隐藏时自动暂停。OK，预期行为。
