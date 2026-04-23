# Claudio 设计文档

> 个人 AI 电台 · 桌面常驻陪伴 · Claude Code 大脑 + 网易云音乐 + 算法化品味画像
>
> 编写日期：2026-04-23 · 作者：jkkowo666 + Claude Opus 4.7 协作

---

## 1. 项目定位

Claudio 是一个跑在用户本机的桌面应用，形态为**悬浮迷你播放器 + 托盘驻留**，通过 Claude Code 驱动 DJ 式自然语言交互，以网易云音乐为音源，长期目标是基于用户播放行为构建真正的算法化个性化推荐（品味画像）。

**核心价值三要素**
- **陪伴感**：常驻桌面，`Ctrl+Alt+C` 随呼随到
- **对话式**：用自然语言告诉它你想听什么（"给我来点提神的"），由 Claude 大脑理解并编排 DJ 播报 + 歌单
- **专属性**：基于用户网易云历史 + 持续播放行为构建算法化品味画像，越用越"像你"

**参考基准**：某博主公开分享的"Claudio"PWA 版本（见 `E:\Claudio\15f75d7c4a1052a2d72ea69e08fa436f.jpg` 施工图与 `766405d5befc90eb117e141b23ab1fdd.jpg` 原理图）。本项目在架构思路上延续，在形态（桌面而非 PWA）和品味实现（算法化而非手写 taste.md）上做差异化。

**视觉参考**：`E:\Claudio\158271751e59f619fd7225de587fb2f9.jpg`（品味卡片）与 `d85c0082431acd734c6b6836c9395b21.jpg`（播放器主界面）—— 赛博复古终端 + 像素点阵字 + 深色主题 + ON AIR 绿强调色。

---

## 2. 非目标（Out of Scope · v1）

明确**不做**的事：

- ❌ UPnP / DLNA 推到家庭音响（用户是学生，无此设备）
- ❌ 飞书（Lark）日程集成（学生用不到）
- ❌ 动画桌宠 / Live2D 形象（UI 选了"悬浮迷你播放器"形态）
- ❌ 多用户 / 云同步 / 分享功能
- ❌ 移动端 / Web 版（纯桌面）
- ❌ 音频特征提取（BPM / 调性 / 响度）——有趣但 v1 不上，用户已明确愿意未来再磨
- ❌ 多语言 UI（只做中文 UI；DJ 播报是英文）
- ❌ 语音输入（Mic 图标 v1 只做视觉占位）

---

## 3. 整体架构

三进程 + 多本地存储：

```
┌──────────────────────────────────────────────────────────────────┐
│  桌面端 · Electron                                               │
│  Renderer: 420×740 悬浮窗 | 托盘 | 快捷键 | 对话 UI | HTML5 audio│
│  Main:     窗口生命周期 · 子进程编排 · safeStorage (API Keys)    │
└────────────────────────────┬─────────────────────────────────────┘
                             │ HTTP + WebSocket (localhost:8080)
                             ▼
┌──────────────────────────────────────────────────────────────────┐
│  中枢 · Node.js (localhost:8080)                                 │
│  router · context · brain_adapter(providers/*) · ncm_api · tts   │
│  scheduler · state (sqlite) · taste_client                       │
└─────┬──────────────────────────┬─────────────────────────────────┘
      │                          │ HTTP (localhost:8001)
      │                          ▼
      │    ┌─────────────────────────────────────────────────────┐
      │    │  品味服务 · Python FastAPI (localhost:8001)         │
      │    │  /rank · /update · /profile · /import              │
      │    │  core/: features · embed · profile · recall · rerank│
      │    └─────────────────────────────────────────────────────┘
      ▼ 外部
   ┌────────────────┐  ┌────────────────┐  ┌────────────────┐
   │ claude -p      │  │ NeteaseCloud-  │  │ Fish Audio TTS │
   │ subprocess     │  │ MusicApi       │  │ HTTP API       │
   │ (v1 默认大脑)  │  │ (内嵌 npm 包)  │  │ (v1 必需)      │
   └────────────────┘  └────────────────┘  └────────────────┘
```

**关键设计决策：**

1. **三进程架构** —— Electron / Node / Python。Electron 负责启动后两者并管理生命周期。
2. **网易云 API 不另起进程** —— 使用 [NeteaseCloudMusicApi](https://github.com/Binaryify/NeteaseCloudMusicApi) 作为 npm 依赖内嵌进 Node 中枢。
3. **大脑适配器 Provider 模式** —— 默认 `claude -p` 子进程；通过前端设置页可切换 Anthropic API / OpenAI / 自定义 OpenAI 兼容端点。Max 套餐过期无痛迁移。
4. **TTS 也是 Provider 模式** —— 默认 Fish Audio；可切 ElevenLabs 或本地 Edge-TTS。支持用户上传参考音频做 Fish Audio zero-shot voice clone。
5. **两个 SQLite 物理分离** —— `state.db` 由 Node 读写；`taste.db` 由 Python 读写，Node 不触碰。Python 以只读模式读 `state.db.plays` 作为画像输入。WAL 模式保证多进程读安全。

---

## 4. 典型数据流：一次"给我来点提神的"

```
[1] 用户 → Renderer 输入 "给我来点提神的"
[2] Renderer → POST /api/chat { text }
[3] Node router.js 判定意图: 自然语言 → brain 路径
[4] Node context.js 拼装 6 片 prompt:
    ① prompts/dj-persona.md (英文 DJ 人设)
    ② user/taste.md (v1 手写占位, v2 由画像生成)
    ③ 环境: { now, weekday, weather=null }
    ④ 记忆: 近 10 条对话 + 近 20 条 plays
    ⑤ 用户输入
    ⑥ 工具 schema: play/search/skip
[5] Node brain_adapter → provider (default: claude_code)
    spawn('claude', ['-p', '--output-format', 'json'], stdin=prompt)
    → 返回 { say, play[{query}], reason, segue }
[6] Node 并行:
    (a) tts.js synth(say) → cache/tts/<md5>.mp3
    (b) 对每个 play.query: ncm_api.search → song_url → lyric
[7] Node → Python POST /rank { candidates, context }
    → Python rerank → 返回排序后的 { ordered, scores, explanations }
    (Python 超时 30ms 则跳过精排，按原顺序播)
[8] Node → Renderer WebSocket push:
    { type: "session", tts_url, queue, say_text, explanations }
[9] Renderer 执行 DJ + 音乐节奏:
    播 TTS say → 完 → 播曲 1 → 近尾声插 segue TTS → 播曲 2 → ...
[10] 每次 play / skip / heart / unheart / finish:
    Renderer → POST /api/play_event
    Node 写 state.db.plays
    Python 定时 (每 5 分钟 或 每 20 条事件) 拉取新事件 → 更新 taste.db.profile
```

**异步边界：**
- 步骤 [5] 大脑调用非阻塞，UI 立即显示 "Claudio 正在思考…"；期间当前曲不打断
- 步骤 [10] 画像更新完全异步，不占用播放链路延迟

---

## 5. 模块拆分与文件结构

### 5.1 目录结构

```
E:\Claudio\
├── apps\
│   ├── desktop\                 Electron 前端
│   │   ├── main\
│   │   │   ├── index.js         窗口/托盘/快捷键/子进程
│   │   │   ├── tray.js
│   │   │   ├── shortcut.js
│   │   │   └── secureStore.js   safeStorage 封装
│   │   ├── renderer\
│   │   │   ├── index.html
│   │   │   ├── Player.jsx
│   │   │   ├── Chat.jsx
│   │   │   ├── Settings.jsx
│   │   │   └── audio-engine.js
│   │   └── package.json
│   ├── server\                  Node 中枢
│   │   ├── index.js             Express + ws
│   │   ├── router.js            意图分流
│   │   ├── context.js           prompt 组装
│   │   ├── brain_adapter.js     统一 generate()
│   │   ├── providers\
│   │   │   ├── claude_code.js   默认
│   │   │   ├── anthropic.js
│   │   │   ├── openai.js
│   │   │   └── custom.js        OpenAI 兼容 base_url
│   │   ├── ncm_api.js           对 NeteaseCloudMusicApi 的封装
│   │   ├── ncm_auth.js          QR 登录流程 + cookie 管理
│   │   ├── tts.js               统一 synth()
│   │   ├── tts_providers\
│   │   │   ├── fish.js
│   │   │   ├── fish_clone.js    克隆音色调用
│   │   │   └── elevenlabs.js    (v2 预留)
│   │   ├── scheduler.js         节律任务
│   │   ├── state.js             sqlite 操作
│   │   ├── taste_client.js      调 Python 服务的 HTTP 封装
│   │   └── lib\
│   │       ├── resilient_call.js   timeout+retry+退避
│   │       └── fallback.js         Kanye 兜底逻辑
│   └── taste\                   Python 品味服务
│       ├── main.py              FastAPI
│       ├── api\
│       │   ├── rank.py
│       │   ├── update.py
│       │   ├── profile.py
│       │   └── import_netease.py
│       ├── core\
│       │   ├── features.py
│       │   ├── embed.py         sentence-transformers 封装
│       │   ├── profile.py
│       │   ├── recall.py
│       │   └── rerank.py
│       ├── io\
│       │   ├── state_reader.py
│       │   └── taste_db.py
│       └── pyproject.toml       uv 管理
├── data\                        运行时（不入 git）
│   ├── state.db
│   ├── taste.db
│   ├── taste.npz
│   ├── ncm_cookie.txt
│   ├── cache\tts\*.mp3
│   ├── cache\cover\*.jpg
│   ├── pids\*.pid
│   ├── logs\YYYY-MM-DD.log
│   └── crashes\*.json
├── user\                        灵魂文件（用户可私库同步）
│   ├── taste.md
│   ├── routines.md
│   ├── mood-rules.md
│   └── prompts\
│       └── dj-persona.md        英文 DJ 人设 ★
├── scripts\
│   ├── start-all.ps1
│   ├── start-all.sh
│   └── import-history.py
├── docs\superpowers\
│   ├── specs\
│   └── plans\
├── package.json                 monorepo 根
├── .env.example
├── .gitignore
└── README.md
```

### 5.2 模块职责契约

| 模块 | 职责 | 接口 |
|---|---|---|
| `router.js` | 意图分流 | `route(text) → "ncm_direct" \| "brain"` |
| `context.js` | prompt 拼装 | `build(user_msg, session) → string` |
| `brain_adapter.js` | 统一大脑入口 | `generate(prompt) → {say, play[], reason, segue}` |
| `providers/*.js` | Provider 实现 | `generate()`, `testConnection()` |
| `ncm_api.js` | 网易云操作 | `search`, `song_url`, `lyric`, `recommend`, `simi_song`, `user_playlist`, `user_record` |
| `ncm_auth.js` | QR 登录 | `createLoginQR()`, `pollLoginStatus()`, `loadCookie()`, `saveCookie()` |
| `tts.js` | 文案 → mp3 | `synth(text, voice) → path` (带缓存) |
| `tts_providers/*` | TTS 后端 | `synth(text, voice_id) → Buffer` |
| `taste_client.js` | 调 Python | `rank`, `update`, `import`, `profile` |
| `taste/core/features.py` | 特征工程 | `featurize(track) → np.ndarray (452,)` |
| `taste/core/profile.py` | 画像计算 | `rebuild(plays) → vec, tag_weights` |
| `taste/core/recall.py` | 召回 | `recall(context) → List[candidate]` |
| `taste/core/rerank.py` | 精排 | `rerank(candidates, profile, ctx) → ordered` |

**设计原则：** 每个 `.js` / `.py` 文件 ≤ 200 行；所有"换别的实现"的地方（大脑、TTS、精排模型）用接口 + 工厂暴露。

---

## 6. 数据模型

### 6.1 `state.db`（Node 读写）

```sql
CREATE TABLE conversations (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  ts        INTEGER NOT NULL,
  role      TEXT NOT NULL,            -- 'user'|'assistant'
  text      TEXT NOT NULL,
  provider  TEXT,
  tokens_in INTEGER, tokens_out INTEGER
);

CREATE TABLE plays (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  ts                 INTEGER NOT NULL,
  song_id            TEXT NOT NULL,   -- 网易云 songId (字符串, 防溢出)
  action             TEXT NOT NULL,   -- 'start'|'finish'|'skip'|'heart'|'unheart'|'replay'
  duration_played_ms INTEGER,
  duration_total_ms  INTEGER,
  source             TEXT,            -- 'queue'|'chat_request'|'recommend'|'seed'
  context_json       TEXT             -- 情景快照
);

CREATE TABLE kv (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- 预留 key: provider.default, provider.{name}.model, provider.{name}.base_url,
--           shortcut.toggle, tts.voice, fallback.artist (默认 "Kanye West"),
--           rerank.weights_json, theme

CREATE TABLE tts_cache (
  hash       TEXT PRIMARY KEY,
  text       TEXT NOT NULL,
  voice_id   TEXT NOT NULL,
  file_path  TEXT NOT NULL,
  bytes      INTEGER,
  created_at INTEGER
);

CREATE INDEX idx_plays_ts   ON plays(ts);
CREATE INDEX idx_plays_song ON plays(song_id);
PRAGMA journal_mode=WAL;
```

### 6.2 `taste.db`（Python 读写，Node 只读）

```sql
CREATE TABLE tracks (
  song_id     TEXT PRIMARY KEY,
  name        TEXT, artist TEXT, album TEXT,
  duration_ms INTEGER,
  tags        TEXT,          -- JSON array
  language    TEXT,
  year        INTEGER,
  lyric       TEXT,
  lyric_vec   BLOB,           -- float32 × 384
  feat_vec    BLOB,           -- float32 × 452
  fetched_at  INTEGER
);

CREATE TABLE profile (
  id            INTEGER PRIMARY KEY CHECK (id=0),
  vec           BLOB,           -- float32 × 452
  tag_weights   TEXT,            -- JSON {"Jazz-HipHop":0.87,...}
  sample_count  INTEGER,
  updated_at    INTEGER
);

CREATE TABLE imports (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  source     TEXT,              -- 'liked'|'history'|'manual'
  done_at    INTEGER,
  song_count INTEGER,
  notes      TEXT
);

PRAGMA journal_mode=WAL;
```

### 6.3 特征向量结构（`feat_vec` 452 维）

```
[━━ tag_onehot (50) ━━][━lang(10)━][━era(8)━][━━━ lyric_embed (384) ━━━]
```

- `tag_onehot`：从用户"我喜欢的音乐"歌单全部 tag 按频率 Top-50 构建词汇表；multi-hot；OOV 一桶
- `lang` ∈ {zh, en, ja, ko, fr, es, de, instrumental, multi, other}
- `era` ∈ {pre-1980, 1980s, 1990s, 2000s, 2010-2014, 2015-2019, 2020-2022, 2023+}
- `lyric_embed`：`paraphrase-multilingual-MiniLM-L12-v2`（~120MB，CPU 可跑）；纯乐器填零 + mask

### 6.4 画像计算

```
profile_vec = Σ_i weight(action_i) · feat_vec_i    L2-归一化
              ──────────────────
              Σ_i |weight(action_i)|

action 权重:
  finish     : +1.0
  heart      : +2.0
  replay     : +0.8
  skip_late  : -0.3       (播放 >=30% 后跳)
  skip_early : -1.0       (< 10s 跳)
  unheart    : -1.5

时间衰减: weight *= exp(-days_ago / 90)    -- 3 个月半衰期
```

### 6.5 精排打分（v1）

```
score(track, profile, context) = 
    0.70 · cosine(track.feat_vec, profile.vec)
  + 0.20 · context_match(track, context)
  + 0.10 · diversity_bonus(track, recent_plays)
  - 0.50 · repeat_penalty(track, recent_plays)

四个系数存 taste.db.kv[rerank.weights_json]，设置页滑块可调
```

- `context_match`：时间段规则 + 用户 prompt 关键词匹配
- `diversity_bonus`：避免连续两首同歌手
- `repeat_penalty`：近 2 小时播过 -0.5
- v2 可整体替换为 LightGBM，训练集 = 历史 plays，标签 = finish/heart

---

## 7. 召回策略

```
候选池 = UNIQUE(
  ① Claude 推荐 query → ncm 搜索 (~3-5)
+ ② 网易云日推 /recommend/songs (~5)
+ ③ 近 5 首你喜欢的歌 /simi/song 各 1 (~5)
+ ④ 画像 Top-3 锚点歌手各抽 1 首新歌 (~3)
)  → 精排 → Top-N 进 queue
```

- 冷启动阶段（④ 不够）：只用 ①②③
- 去重：按 `song_id`，保留先出现的
- 目标候选池 ~15-20 首

---

## 8. 错误处理与降级

**核心原则：音乐永远不能停。用户兜底歌手 = Kanye West（可配置）。**

| 依赖挂 | 降级行为 |
|---|---|
| Claude 大脑超时 / 失败 (>10s) | 直接走召回 ②③④，精排后播；DJ 播报退化为 `"Now playing: {name} - {artist}"` 模板 |
| Python 品味服务挂 / 超时 30ms | 跳过精排，按 Claude 原顺序播 |
| Fish Audio TTS 挂 | 跳过口播，直接播乐；UI 显示文字版 DJ 稿 |
| 网易云 API 失败 | 重试 2 次；仍失败 → 从 `tracks` 本地表播过去听过的；再不行 → Kanye 兜底（`fallback.artist`） |
| Provider Key 失效 | 弹设置页提示；在此期间纯召回模式 |
| 状态库损坏 | `.db.bak` 备份，降级只读，前端横幅提示 |

**通用工具：** `lib/resilient_call.js` 对所有外部调用套 `timeout + retry(2) + 指数退避`。错误日志 `data/logs/YYYY-MM-DD.log`。

---

## 9. 三进程生命周期

**启动（Electron main.js）：**
1. 读 `kv` 配置
2. spawn Node 中枢，等 `/health` ≤5s
3. spawn Python 品味，等 `/health` ≤10s（首次加载模型慢）
4. 加载渲染窗口
5. 托盘 `● ON AIR`

**关闭：**
1. Renderer 停音频
2. Node 收 `/shutdown` 优雅关 ws
3. Python 收 SIGTERM，等 3s 未退则强杀
4. Node / Electron 退出

**僵尸进程防护：** PID 文件 `data/pids/*.pid`；启动前检测存活则先 kill。

**健康检查：** Node 每 30s 轮询 Python `/health`；连续 3 次失败 → 重启 Python，≤3 次；再失败 toast 提示。Electron 对 Node 同理。

**首次启动向导：**
1. 选大脑 provider + 填 API Key（可跳过用默认 `claude -p`）
2. 网易云扫码登录（跳过则只能播公开搜索）
3. 选 DJ 音色（3 个内置英语音色试听）
4. 完成

---

## 10. 里程碑路线图

### 🚩 M0.5 · 今日骨架（本日）
- Electron 窗口 + 暗色主题 + 基础布局（歌曲/对话区/输入框）
- 托盘收起 + `Ctrl+Alt+C`
- Node `/health /chat /play_event`
- Python `/health /rank`（`rank` 返回随机顺序）
- 主链路打通：文字输入 → Claude Code → ncm 搜/播 url → HTML5 audio 播放 → `say` 字幕显示
- `plays` 表埋点（start/finish/skip）
- **网易云 QR 码扫码登录**
- `state.db` 初始化
- **Exit：** 本机能用一个简陋的 Claudio 走完一轮"敲字 → 听歌"

### 🚩 M1 · v1 核心体验 + 冷启动导入（~1 周）
- UI 按样例图还原（像素字 / 深色 / ON AIR / 气泡 / REPLAY）
- Fish Audio TTS 接入 + 缓存
- 设置页：大脑 provider（+ Key + test connection）、快捷键、TTS 音色（试听 + 克隆上传）
- 完整网易云调用（recommend、simi、user_playlist、user_record）
- **冷启动导入工具**：扫码登录后自动拉 "我喜欢" + 最近播放 → 塞进 `tracks` → seed `plays`
- Kanye 兜底、resilient_call、错误日志
- **Exit：** 日常替代网易云桌面版连续用 1 周不崩

### 🚩 M2 · C 算法真正上线（~1-2 周）
- 实现 `features.py / embed.py / profile.py / recall.py / rerank.py`
- 画像持续更新 + 设置页"我的品味"可视化（tag chip 展示）
- rerank 权重滑块
- **Exit：** A/B 盲测 Claudio 在相同情景下给的歌比"无精排"更像你

### 🌠 未来（不在 v1 承诺内）
- 天气接入 + 情绪场景
- LightGBM 精排
- 语音输入（Mic 真生效）
- 更大句向量模型（BGE-M3 跑学校服务器 GPU）
- 音频特征提取（BPM / 调性 / 用 librosa）

---

## 11. 今日 MVP（M0.5）详细范围

**做：**
- Electron 空架 + 420×740 悬浮窗 + 暗色主题 + 基础 CSS（**不强求像素字体、可用系统等宽字体占位**）
- 主界面元素：顶栏 Claudio 字样 + 一个状态灯、中部时钟（数字时钟占位）、当前歌显示、聊天消息流、底部输入框
- 托盘图标 + 右键菜单（显示/隐藏/退出）+ `Ctrl+Alt+C` 全局快捷键
- Node 中枢：Express + ws，路由 `/api/health`, `/api/chat`, `/api/play_event`, `WS /stream`
- Python 服务：FastAPI，路由 `/health`, `/rank`（rank 返回 `{ordered, scores, explanations}` 结构，但 `ordered` 就是输入 `candidates` 原序、`scores` 全 `1.0`、`explanations` 全空 —— 占位实现，形状正确）
- Claude Code provider：`spawn('claude', ['-p', '--output-format', 'json'])` 接入
- 网易云 QR 登录页：前端展示二维码，后端轮询状态
- 主链路：chat → brain → ncm.search/url → HTML5 audio → say 作字幕
- `state.db` 初始化 + plays 埋点
- 启动脚本 `scripts/start-all.ps1`（Windows）

**不做：**
- Fish Audio TTS
- 冷启动导入（登录有了，导入留 M1）
- 任何设置页（provider / 快捷键 / 音色切换）
- 完整样例图 UI 还原（像素字体、ON AIR 精致化、气泡风格）
- Python 品味算法（服务活着即可）
- Kanye 兜底、resilient_call（错误处理最小化：try/catch + console.error）
- 打包分发（开发模式运行即可）

---

## 12. 风险清单

| 风险 | 等级 | 缓解 |
|---|---|---|
| 网易云 API 反爬 / 接口变动 | 🔴 致命 | 集中在 `ncm_api.js`；备选库 `wyy-api` 做评估 |
| Fish Audio 免费额度不够 | 🟡 中 | TTS 缓存命中率高；用户可降级到本地 Edge-TTS |
| Windows 上 `claude -p` subprocess 偶发退不出 | 🟡 中 | PID 文件 + 超时强杀 |
| 画像冷启动 bias | 🟢 低 | `source='seed'` 标记，精排时权重略低；真实播放逐步覆盖 |
| Electron 体积大 (~150MB) | 🟢 低 | 单机自用不在意；v2 可换 Tauri |
| QR 码扫码登录 cookie 过期 | 🟡 中 | 前端检测 401 自动弹登录 |
| Python 首次启动慢（加载 MiniLM） | 🟢 低 | 启动时 loading 提示；v2 懒加载 |

---

## 13. 待解决的开放问题

以下问题在 v1 实现过程中可能需要进一步决定，**不阻塞本 spec 通过**：

1. **像素字体选型**：VT323（免费 Google Fonts）vs Press Start 2P vs 自制 bitmap — M1 阶段再挑
2. **Fish Audio 默认音色** 需用户试听内置库后钦定；不满意就走 clone 上传
3. **Claudio 默认头像** — 使用占位猫头像，用户可在 M1 设置页自定义
4. **ncm cookie 过期策略** 是"自动重扫"还是"让用户手动"—— M1 决定

---

## 14. 附：关键技术选型确认

| 维度 | 选择 | 理由 |
|---|---|---|
| 桌面框架 | Electron | 用户无前端经验，Electron 生态/示例/调试资源最多 |
| 前端 UI | React + Vite | AI 时代示例最多，后续扩展好 |
| Node 中枢 | Express + ws | 轻量，与现有生态兼容 |
| Python 服务 | FastAPI | 类型友好，自动文档，异步支持 |
| Python 依赖管理 | uv | 快，比 pip/poetry 体验好 |
| 数据库 | SQLite (WAL) | 无服务器，多进程读安全 |
| 大脑默认 | `claude -p` subprocess | 利用用户 Max 订阅免 API Key |
| TTS 默认 | Fish Audio | 中英日多语种 + 支持声音克隆 |
| 句向量 | `paraphrase-multilingual-MiniLM-L12-v2` | 120MB CPU 可跑，多语言 |
| 精排 v1 | cosine + 规则加权 | 先跑通，v2 换 LightGBM |

---

## 15. 变更日志

- 2026-04-23 · 初版，基于与用户 brainstorming 结果 · Claude Opus 4.7
