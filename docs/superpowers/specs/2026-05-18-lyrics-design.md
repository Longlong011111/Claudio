# Lyrics 浮动行设计

**Date:** 2026-05-18
**Status:** Approved (brainstorm)
**Owner:** longlong

## 背景

C 阶段把 Chat 升级为面板后，Player 跟 Chat 现在紧贴（间距 ~2px）。用户希望加一个 **LYRICS** 切换：点击后 Player ↔ Chat 之间撑开一段缝隙，浮现当前歌词。歌词跟着 audio.currentTime 自动切换。整个 expand / collapse / line-change 都要丝滑无卡顿。

NeteaseCloudMusicApi v4 包（已是依赖）提供 `lyric(song_id)` 返回标准 LRC 文本。无需新依赖。

## 视觉方向

- 触发：Player footer 右侧的 `STREAMING NCM` 文字改成 `LYRICS`，绿色（`#4ade80`）mono，字号不变。鼠标 hover 变亮 + 文字阴影发光，让它"看上去可点"
- 展开：`.app { gap }` 从 `0` 动画到 `36px`，`transition: gap 300ms cubic-bezier(0.2, 0, 0.2, 1)`
- 缝隙内容：浮动单行歌词，居中，13px 主色 `#e8e8ec`
- 缝隙外观透明 —— 桌面壁纸透上来，歌词文字浮在背景上（保持 Player + Chat 各自圆角面板感）
- 行切换：旧行 fade out 150ms（opacity + translateY -6px），新行 fade in 150ms（translateY +6px → 0）
- 长行 marquee：单行超出宽度时水平滚动 ~30px/s linear，左右各 12px mask fade

## 布局结构

```
┌─ Player ──────────────────────────────────┐
│ ...                                       │
│ ● CONNECTED                       LYRICS  │ ← footer，"LYRICS" 替换原 "STREAMING NCM"
└───────────────────────────────────────────┘
                                            ↓ gap 0px → 36px (transition 300ms)
        Wake up, look me in my eyes again              ← 浮动歌词行（绝对定位居中）
                                            ↑
┌─ Chat ────────────────────────────────────┐
│ ...                                       │
└───────────────────────────────────────────┘
```

折叠态：上图 gap=0，浮动歌词行不渲染（节省 DOM）
展开态：gap=36，浮动行绝对定位在 .app 内、Player 和 Chat 之间

## 行为规则

**仅当前一句**：缝隙里只显示一句，前后两句通过时间触发切换。不做"上句淡/当前亮/下句淡"三行式（前置 brainstorm 决议）。

**仅原文**：英文歌只显英文，中文歌只显中文。NCM 返回的"中文翻译"字段忽略（前置决议）。

**空态占位**（按场景）：
- 没歌词（NCM 返回空）→ `[本曲无歌词]`
- 加载中 → `loading...`
- 纯音乐（NCM 标记为 `klyric` 为空且 lyric 是空）→ `[纯音乐]`
- DJ 播报中（`isDj === true`）→ `Claudio speaking…`
- 没有 active track（queue 空）→ panel 自动折叠

## 组件 / 文件结构

```
apps/server/
  ncm_api.js                 # 加 lyric(song_id) → 返回 raw LRC 文本
  lyric_route.js             # 新建：GET /api/lyric/:song_id，LRU 200 首

apps/desktop/renderer/
  components/player/
    LyricsToggle.jsx         # footer 右侧的 LYRICS 按钮
    LyricsLine.jsx           # 浮动行（绝对定位 + marquee + line-change 动画）
  utils/
    lrcParser.js             # LRC 文本 → [{ts_ms, text}]
    lrcParser.test.mjs       # 单元测试（node --test）
    lrcSync.js               # 二分查找：currentMs → active line index
    lrcSync.test.mjs         # 单元测试
  components/Player.jsx
    # +state: lyricsOpen, lyrics, lyricsLoading, currentLineIdx
    # +effect: 切歌时 fetch /api/lyric, setLyrics
    # +在 onTime 中算 currentLineIdx
    # +渲染 LyricsToggle 给 footer
    # +当 lyricsOpen 时 portal-render LyricsLine 到 app 层
  App.jsx
    # +传 lyricsOpen state 到 className（控制 .app gap）
    # +承载浮动 LyricsLine slot 在 Player 和 Chat 之间
  styles.css
    # +.app.lyrics-open { gap: 36px } + transition gap 300ms
    # +.lyrics-toggle / .lyrics-line / marquee keyframes
    # +line-enter / line-leave 过渡
```

Lyrics state 归 Player.jsx 管理（Player 自然知道 currentTime + 当前 track + isDj）。App.jsx 仅通过 prop 接收 `lyricsOpen` 决定 className 和插槽布局。

## 数据流

**1. 切歌触发 fetch**
```
queue[idx] 变化 → useEffect 触发：
  setLyricsLoading(true)
  fetch('/api/lyric/' + song_id)
    .then(json => { setLyrics(json.lyrics); setLyricsLoading(false); })
    .catch(() => { setLyrics(null); setLyricsLoading(false); })
```

切歌之间未完成的请求用 AbortController 取消。

**2. 时间同步**
- 现有 `onTime` 事件（HTML5 timeupdate, ~250ms 一次）的 handler 加一句：
  ```js
  if (lyrics && !isDj) {
    const idx = findActiveLine(lyrics, currentTime * 1000);
    if (idx !== currentLineIdx) setCurrentLineIdx(idx);
  }
  ```
- `findActiveLine(lyrics, ms)`：二分查找返回最后一个 `lyrics[i].ts_ms <= ms` 的 i；若 ms < lyrics[0].ts_ms 返回 -1

**3. 服务端 /api/lyric/:song_id**
- LRU 200 entries（`Map` 维护 access order）
- 缓存命中：直接返回
- 缓存未命中：
  - 调 `lyric(song_id)` (NCM API)
  - 拿 `body.lrc.lyric` 字段
  - 解析（在服务端也用 `lrcParser`）
  - 存 cache：`{lyrics, hasLrc: lyrics.length > 0}`
  - 返回
- 失败：缓存 `{hasLrc: false, _failedAt: Date.now()}` 30 分钟内不重试，返回 `hasLrc: false`

**4. LRC parser**
```js
parseLrc(rawText) → Array<{ts_ms, text}>
```
- 拆 `\n`，逐行匹配 `^(\[\d+:\d+(?:\.\d+)?\])+(.*)$`
- 提取所有 `[mm:ss.xx]` 时间戳（一行可能多个），展开成多条相同 text 不同 ts 的条目
- 跳过元数据 `[ti:..]` `[ar:..]` `[by:..]` `[al:..]`（key 是字母不是数字）
- text 为空白时跳过
- 最后按 ts_ms 升序

## 错误处理

- NCM API 调用超时 / 失败 / 401 → 服务端短期黑名单 30min，客户端显占位 `[本曲无歌词]`
- 解析异常 → 整段当 hasLrc: false
- 切歌瞬间旧请求未回 → AbortController 取消，避免覆盖新 lyrics
- LRC 时间戳乱序（理论不该）→ 解析时 sort
- HTML5 audio 不在播放（暂停）→ currentTime 停在某 idx 上，不切换；恢复播放后继续

## 测试

**服务端：**
- `apps/server/test/lyric_route.test.js`
  - 第一次请求触发 NCM 调用 + cache 写入
  - 第二次请求直接命中 cache（NCM mock 不应被调）
  - NCM 失败缓存 30 分钟（30 分钟内不重试）
  - hasLrc=false 也走 cache 路径

**客户端 utils：**
- `apps/desktop/renderer/utils/lrcParser.test.mjs`（node --test 零依赖）
  - 标准多行 LRC
  - 元数据行跳过
  - 同行多 timestamp 拆分
  - 排序保证
  - 空文本 / 纯空白行跳过
  - 畸形输入不崩
- `apps/desktop/renderer/utils/lrcSync.test.mjs`
  - 二分查找：起始 / 末尾 / 中间精确命中 / 中间未命中（取前一行）
  - 空数组 / 单元素
  - currentMs 比第一行还小（返回 -1 或 0，文档化）

**视觉/手工：**
- toggle 展开 / 折叠丝滑（300ms cubic-bezier）
- 行切换 fade + slide 平顺，每首歌完整一首过一遍
- 长行 marquee 滚动
- DJ 切换占位文字
- 切歌空隙不闪烁
- 一首中后台 / 前台切窗不出现错位

## 范围外（未来）

- **Karaoke 高亮**（一个字一个字变色）：YAGNI，单行已足够
- **三行式上下淡入**：用户已明确选"仅当前一句"
- **中文翻译**：用户已明确选"仅原文"
- **歌词拖拽 seek**（点歌词跳到那一句）：未来 nice-to-have
- **歌词 dialog**（点击歌词面板放大成大视图）：未来
- **离线歌词搜索**（Lyricsify / Genius fallback）：当前只 NCM，未来扩展

## 实现风险

1. **LRU eviction race**：并发请求同一首未缓存歌词时可能触发 N 次 NCM 调用。简单方案：在 fetch 触发处加一个 `pendingFetches: Map<song_id, Promise>` 去重。
2. **toggle 时序**：LyricsLine 跟 .app gap 是两个独立 transition；如果 gap 还没展开完 LyricsLine 就 fade in，看起来会"挤出来"。解决：LyricsLine 渲染时延迟 50ms 再 trigger fade-in，让 gap 先撑出空间。或者 LyricsLine 用 transform clip 跟 gap 同步。
3. **marquee 速度**：30px/s 是粗略值，需要根据真实长行体感调整。
4. **AbortController 兼容**：现代 Node + Chromium 都支持，无问题。
5. **歌词时间戳跟实际音频不同步**：NCM LRC 可能跟实际音频差几百 ms。当前不做校正，接受这个误差。
