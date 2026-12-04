<div align="center">

# 🎧 Claudio

**个人 AI 桌面电台 & 私人音乐助理**

*Your mood is my prompt. I hate algorithm. I have taste.*

[![Electron](https://img.shields.io/badge/Electron-30-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Node.js](https://img.shields.io/badge/Node.js-Express%20%2B%20SQLite-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Python](https://img.shields.io/badge/Python-3.11%2B%20%7C%20NumPy%20%2B%20librosa-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

</div>

---

## 🎬 实机演示与界面预览

<div align="center">

<img src="docs/assets/claudio-demo.gif" width="340" alt="Claudio Live Demo — Welcome, DJ Mode, DeepSeek Chat, Album Cover & Live Lyrics" />

<br />

🔊 **完整带声音高清演示视频（含 Piper 神经男声 DJ 口播 + 音乐播放）**：[点击下载/观看 `claudio-demo.mp4`（v2.7.0 Release）](https://github.com/Longlong011111/Claudio/releases/download/v2.7.0/claudio-demo.mp4)

<br />

| 启动欢迎页 · 模式选择 | DJ Mode · 小火龙打碟机 | Listen Mode · 时钟与对话 |
| :---: | :---: | :---: |
| <img src="docs/assets/claudio-welcome.png" width="240" alt="Claudio Welcome Card" /> | <img src="docs/assets/claudio-dj-mode.png" width="240" alt="Claudio DJ Mode" /> | <img src="docs/assets/claudio-player.png" width="240" alt="Claudio Listen Mode" /> |

</div>

---

## ✨ 项目简介

**Claudio** 是一个运行在本地桌面的 AI 个人电台与音乐陪伴应用，形态为**赛博复古风悬浮迷你播放器 + 系统托盘常驻**（`Ctrl+Alt+C` 随时呼出）。

它不仅是一个接入大模型的点歌壳，而是一套完整的 **Electron + Node.js + Python 三进程协同系统**：通过可插拔的 **Brain Provider 适配层**（支持 **DeepSeek API / OpenAI / 任意 OpenAI 兼容接口 / Claude Code CLI**），结合 **网易云音乐** 音源、**Edge TTS** 语音口播，以及自研的 **1042 维向量音乐品味画像与 DJ 混音精排引擎**，让 AI 真正理解你的音乐口味，并像专业电台 DJ 一样无缝衔接每一首歌。

---

## 🔥 核心亮点

### 1. 双模式人格与桌面沉浸体验
- **DJ Mode（电台打碟模式）**：
  - 像素风小火龙打碟机（`CharmanderDeck`），黑胶唱片与搓碟动画随当前曲目 **BPM 实时同步**，配 `ON AIR` 呼吸指示灯。
  - 基于 **Web Audio API** 实现双音轨无缝 **Crossfade** 淡入淡出切歌。
  - 英文电台 DJ 风格语音播报（优先本地开源 **Piper VITS** 神经网络声线 `en_US-ryan-high` / `zh_CN-huayan-medium`，自动回退 Edge TTS，带本地缓存）。
- **Listen Mode（日常听歌 & 私人助理模式）**：
  - 复古点阵时钟主视觉 + 可动态展开的实时 LRC 滚动歌词栏（窗口高度自适应弹性伸缩）。
  - 切换为自然随性的**中文私人音乐助理人格**，支持闲聊吐槽与场景化推歌。
- **轻量常驻体验**：无边框透明悬浮窗（`420×740`）、窗口置顶、关闭最小化到托盘、全局快捷键 `Ctrl+Alt+C` 一键切换显隐。

### 2. 算法化音乐品味引擎（1042 维特征 + DJ 混音精排）
- **1042 维曲目特征向量**：`语种 One-Hot (10)` + `年代 One-Hot (8)` + `BGE-M3 歌词语义 Embedding (1024)`。
- **动态用户品味画像**：聚合本地播放行为（红心 `+2.5`、完播 `+1.0`、起播 `+0.1`、切歌 `-1.0`）并引入 **30 天半衰期时间衰减**，实时维护 L2 归一化用户偏好向量，越听越懂你。
- **Listen 模式精排**：余弦相似度打分 + **72 小时近期播放软衰减（×0.7）** + 未入库新歌探索分（`0.5`），兼顾贴合度与新歌发现。
- **DJ 模式专业切歌排序**：
  - **硬门控**：BPM 差值 `≤ ±6%` 且通过 **Camelot Wheel 调性兼容性检查**（同调 / 相邻五度 / 关系大小调）。
  - **多目标软打分**：`BPM 接近度` + `Outro/Intro 1Hz 能量曲线衔接` + `品味画像余弦相似度` + `未播新鲜度 (Novelty)`。
  - **Top-K Softmax 采样**：保证切歌平滑的同时避免歌单僵化重复。
- **后台音频 DSP 分析与曲库扩充**：利用 `librosa` 后台异步提取每首歌的 BPM、调性（Camelot）、1Hz 能量曲线与 Outro 区间；支持从日推、私人 FM、相似艺人自动扩库。

### 3. 关键工程设计
- **本地音频 CORS 代理（`/api/audio/proxy`）**：为解决 Web Audio `createMediaElementSource()` 的跨域限制，Node 层实现流式音频代理，支持 `Range` 请求透传与 `*.music.126.net` 域名白名单（防 SSRF）。
- **双 SQLite 物理隔离**：`state.db`（对话、播放事件、偏好）归 Node 读写，`taste.db`（曲库特征、音频元信息、品味画像）归 Python 读写，Node 仅以只读模式读取画像摘要，配合 WAL 模式避免多进程写锁冲突。
- **优雅降级与容错**：Electron 主进程托管 Node/Python 生命周期并支持服务崩溃自动重启；精排服务或画像缺失时自动平滑降级，不影响正常点歌与播放。
- **系统化文档与测试**：完整的 Spec / Plan 演进记录（`docs/superpowers/`）与覆盖 Node、Python、前端工具函数的单元测试套件。

---

## 🏗️ 系统架构

```mermaid
flowchart TB
    subgraph Desktop["桌面端 · Electron + React + Vite (apps/desktop)"]
        UI["悬浮迷你窗 (420×740)<br/>WelcomeCard / Player / CharmanderDeck / Chat / LRC"]
        Audio["Web Audio Engine<br/>双音轨 Crossfade + TTS 播报队列"]
        Main["Electron Main<br/>托盘 · Ctrl+Alt+C · 子进程托管 · safeStorage"]
    end

    subgraph Server["中枢服务 · Node.js Express + WS (apps/server :8080)"]
        Router["REST & WS API<br/>/api/chat · /api/play_event · /api/prefs · /api/lyric"]
        Context["Context Builder<br/>双人格 Prompt + 画像摘要 + 近期对话/播放记忆"]
        Brain["Brain Adapter<br/>DeepSeek / OpenAI 兼容 API / Claude Code CLI"]
        NCM["NeteaseCloudMusicApi<br/>扫码登录 · 搜索 · 歌词 · 相似召回 · 红心同步"]
        Proxy["Audio CORS Proxy (/api/audio/proxy)<br/>SSRF 白名单 + Range 透传"]
        TTS["Neural TTS<br/>Piper VITS 本地神经语音 + Edge TTS 回退"]
    end

    subgraph Taste["品味与精排服务 · Python (apps/taste :5179)"]
        Rank["Ranking HTTP Server<br/>/rank (Listen & DJ) · /rebuild · /reload · /health"]
        DSP["Audio Feature Backfill<br/>librosa (BPM / Camelot Key / Energy / Outro)"]
        Profile["Taste Profile Pipeline<br/>1042-dim 特征 + 30天时间衰减画像"]
    end

    StateDB[("data/state.db<br/>conversations · plays · prefs")]
    TasteDB[("data/taste.db<br/>tracks · feat_vec · audio_meta · profile")]

    UI <-->|HTTP / WS| Router
    Audio -->|Same-Origin Audio & TTS| Proxy
    Audio -->|/tts/*.mp3| TTS
    Main -.->|spawn & supervise| Server
    Main -.->|spawn & supervise| Taste

    Router --> Context --> Brain
    Router --> NCM
    Router --> TTS
    Router -->|POST /rank| Rank

    Router <--> StateDB
    Router -.->|readonly| TasteDB
    Rank <--> TasteDB
    Rank -.->|readonly plays| StateDB
    DSP --> TasteDB
    Profile --> TasteDB
```

---

## 🔄 一次自然语言点歌的数据流

1. 用户输入自然语言（如「深夜写代码，来点 chill 一点的」）或触发自动续播（Autoplay）。
2. Node `context.js` 根据当前模式（`dj` / `listen`）加载对应人格 Prompt，拼装用户品味摘要、近期对话与播放记录，调用 `claude -p` 输出结构化 JSON（`{ say, play, reason, segue }`）。
3. 并行执行：
   - **语音合成**：调用 `msedge-tts` 将 `say` 合成为本地缓存 MP3（`/tts/<md5>.mp3`）。
   - **候选召回**：通过网易云 API 检索推荐曲目，同时结合用户近期播放种子做相似歌曲召回（`inspirationPool`）。
4. Node 调用 Python `/rank` 对候选池重排（Listen 模式按品味余弦 + 近期衰减排序；DJ 模式结合上一首曲目的 BPM、Camelot 调性、能量曲线与新鲜度筛选）。
5. 曲目音频流经 `/api/audio/proxy` 返回给前端，播放器依次播报 DJ 语音并按模式执行 Crossfade 或完整播放，同时将 `start / finish / skip / heart` 事件回传写入 `state.db` 反哺画像。

---

## 🛠️ 技术栈

| 层级 | 技术选型 | 说明 |
|---|---|---|
| **桌面端** | Electron 30, React 18, Vite 5, Web Audio API | 无边框透明悬浮窗、像素风 SVG/3D CSS 动效、跨曲 Crossfade |
| **后端中枢** | Node.js (ESM), Express 4, `ws`, `better-sqlite3` | 意图编排、LLM 适配、本地状态管理、音频流代理 |
| **AI 与音源** | DeepSeek / OpenAI 兼容 API / Claude Code CLI, `NeteaseCloudMusicApi`, Piper VITS / `msedge-tts` | 可插拔多模型结构化编排、扫码鉴权与音乐检索、本地神经语音合成 |
| **推荐与 DSP** | Python 3.11+, NumPy, `librosa`, `soundfile`, SQLite | 1042 维特征向量、时间衰减画像、Camelot/BPM/能量 DJ 精排 |
| **测试体系** | Vitest, Supertest, `node --test`, pytest, httpx | 路由集成测试、精排与调性算法测试、前端工具函数单测 |

---

## 📁 项目结构

```text
Claudio/
├── apps/
│   ├── desktop/              # Electron 主进程 + React 渲染进程
│   │   ├── main/             # 窗口、系统托盘、全局快捷键、子进程托管、safeStorage
│   │   └── renderer/         # Player / CharmanderDeck / Chat / WelcomeCard / QrLogin / LRC
│   ├── server/               # Node.js 中枢服务 (:8080)
│   │   ├── providers/        # 大脑适配层（当前实现 Claude Code CLI）
│   │   ├── scripts/          # 网易云历史数据导入脚本
│   │   └── test/             # Vitest 单元测试与路由集成测试
│   └── taste/                # Python 品味画像与精排服务 (:5179)
│       ├── server.py         # 内存向量加载、/rank、/rebuild、后台音频分析线程
│       ├── scripts/          # 特征工程、画像构建、音频回填、曲库扩充、Camelot 调性
│       └── tests/            # pytest 单元测试
├── user/
│   └── prompts/              # DJ 英文人格与 Listen 中文助理人格 Prompt
├── scripts/                  # 启动脚本、快捷方式安装、后台回填与冒烟测试工具
├── docs/superpowers/         # 架构设计文档（specs）与分阶段实现计划（plans）
├── data/                     # 本地运行时目录（SQLite、Cookie、TTS 缓存，已加入 .gitignore）
├── .env.example              # 可选环境变量配置模板
└── package.json              # npm workspaces 根配置
```

---

## 🚀 快速开始

### 前置依赖

- **Node.js** `>= 18`（含 `npm`）
- **Python** `>= 3.11`（推荐使用 [`uv`](https://docs.astral.sh/uv/) 或标准虚拟环境）
- **LLM 大脑（任选其一）**：
  - **DeepSeek / OpenAI / 任意 OpenAI 兼容 API**（推荐，在 `.env` 中配置 `CLAUDIO_BRAIN_PROVIDER=deepseek` 和 `DEEPSEEK_API_KEY` 即可）
  - **Claude Code CLI**（默认模式，需确保命令行可执行 `claude -p`）

### 1. 克隆并安装依赖

```bash
git clone https://github.com/Longlong011111/Claudio.git
cd Claudio

# 安装根工作区（apps/desktop + apps/server）Node 依赖
npm install

# 安装 Python 品味服务依赖（任选一种）
cd apps/taste
uv sync
# 或使用 pip:
# pip install numpy librosa soundfile pytest
cd ../..
```

### 2. 配置环境变量（推荐配置 DeepSeek / OpenAI API）

复制模板文件为 `.env`（已被 `.gitignore` 忽略，不会泄露密钥）：

```bash
cp .env.example .env
```

以 DeepSeek 为例，在 `.env` 中填入：

```env
CLAUDIO_BRAIN_PROVIDER=deepseek
DEEPSEEK_API_KEY=sk-your-deepseek-api-key
CLAUDIO_LLM_MODEL=deepseek-chat
```

服务端启动时会自动加载根目录 `.env`，也支持切换为 `openai`、`openai_compat`（自定义 `CLAUDIO_LLM_BASE_URL`）或 `claude_code`。

### 3. 启动应用

```bash
# 方式一：一键启动桌面端（Electron 主进程会自动拉起 Node 中枢与 Python 精排服务）
npm run dev
```

Windows 用户也可以直接双击根目录的 `Claudio.cmd`，或运行 `scripts\start-all.ps1`；运行 `setup.cmd` 可自动在桌面与开始菜单生成快捷方式。

### 4. 首次使用

1. 启动后在欢迎卡片选择 **DJ Mode** 或 **Listen Mode**。
2. 点击底部「网易云扫码登录」，使用网易云音乐 App 扫码（登录态仅保存在本地 `data/ncm_cookie.txt`，不上传任何第三方）。
3. 直接在聊天框输入你想听的心情或场景即可开始体验；按 `Ctrl+Alt+C` 可随时全局呼出/隐藏悬浮窗。

### 5. （可选）导入网易云历史并构建个人品味画像

完成扫码登录后，可导入你的红心歌单与听歌排行，解锁完整向量精排与 DJ 调性混音：

```bash
# 1. 从网易云导出个人历史曲目到 data/import/
node apps/server/scripts/import-netease.mjs

# 2. 写入 taste.db 并构建 1042 维特征与个人画像
python apps/taste/scripts/import_from_json.py
python apps/taste/scripts/build_features.py
python apps/taste/scripts/build_profile.py

# 3. 后台提取 BPM / 调性 / 能量曲线（也可由精排服务后台线程自动增量完成）
python apps/taste/scripts/backfill_audio_features.py
```

---

## 🧪 运行测试

```bash
# 1. Node 中枢测试（Vitest + Supertest）
npm test -w apps/server

# 2. 前端工具函数测试（LRC 同步、相对时间、BPM 搓碟节奏）
node --test apps/desktop/renderer/utils/*.test.mjs

# 3. Python 品味与精排服务测试（pytest）
cd apps/taste && pytest -v
```

---

## 🗺️ 迭代演进与设计文档

本项目采用 Spec-First 迭代开发，完整设计文档与实施计划均沉淀在 [`docs/superpowers/specs/`](docs/superpowers/specs/)：

- [x] **M0.5 – V1**：三进程基础框架、Electron 悬浮窗与托盘、Claude Code 大脑、网易云扫码与播控、Edge TTS 播报
- [x] **Phase G**：1042 维特征工程、时间衰减品味画像、余弦精排与 Prompt 画像注入
- [x] **V2.5**：DJ Mode 核心引擎（BPM / Camelot 调性门控、能量衔接、`librosa` 音频特征回填、Web Audio Crossfade）
- [x] **V2.5.1 – V2.5.2**：多路曲库扩充、Novelty 新鲜度打分、本地音频 CORS 代理、Crossfade 竞态修复
- [x] **V2.6**：欢迎模式选择页、实时歌词展开、像素风小火龙打碟机（`CharmanderDeck`）
- [x] **V2.7**：双模式人格分离（DJ 英文口播 vs Listen 中文私人助理）
- [ ] **V2.8（规划中）**：用户长期对话记忆提炼与动态注入（见 [V2.7/V2.8 设计文档](docs/superpowers/specs/2026-05-31-dual-persona-and-memory-design.md)）
- [ ] **V3（规划中）**：多 LLM Provider 切换面板（Anthropic / OpenAI / 兼容端点）与打包分发

---

## 📄 声明与开源协议

- 本项目仅作为个人技术展示与本地学习工具，网易云音乐接口调用依赖开源社区项目 [NeteaseCloudMusicApi](https://github.com/Binaryify/NeteaseCloudMusicApi)，请尊重音乐版权并仅用于个人合法账号。
- 本项目基于 [MIT License](LICENSE) 开源。
