# Review Studio · 本地审片工作台

> **Local-first video review workbench with frame-accurate timeline annotations, canvas frame markup, and pluggable batch dispatch to AI editing agents — including Orca, Claude Code, Codex, Hermes, WorkBuddy, Antigravity, 豆包工作, custom CLIs, HTTP Webhooks, and zero-config copy mode.**

纯本地运行的视频审片与批量派单工作台：**零外部 npm 依赖**（基于 Node.js 内置 `node:http` 与 `node:sqlite`），不上传原片、不篡改桌面文件。看完片直接在时间线上帧级打点、画面画框圈选，全部标完后一键打包成结构化修改单，交给你的 AI 剪辑智能体（支持 **Orca**、**Claude Code**、**Codex**、**Hermes**、**WorkBuddy**、**豆包工作**、**Antigravity** 等主流智能体与自定义 CLI、**HTTP Webhook**，或零配置**一键复制 Markdown/JSON**）。

![Review Studio 主工作台](docs/screenshots/workbench.png)

![Review Studio 批量派单预览](docs/screenshots/dispatch-preview.png)

## 核心亮点

- **零拷贝秒开与多版本切换**：本机绝对路径直连播放（HTTP `206 / 416` Range 分片），支持拖放/上传副本；同名项目按 `v1 / v2 / v3` 切换，标注与派单历史逐版独立留存。
- **帧级时间线标注（单点 + 区间）**：空格播放、`,` / `.` 逐帧微调、`M` 键秒打点、`I / O` 键框选区间，按 `avg_frame_rate` 分数精确换算 `MM:SS.s` 与帧号 `fXXX`。
- **画面暂停直接圈选画框**：矩形、箭头、画笔实时绘制（支持撤销/清空），保存时与原视频帧按原画幅合成为 PNG，附进修改单让 AI 剪辑师直接看见改哪里；同时在标注与修改单中输出圈选框的归一化坐标 `(x, y, w, h)`。
- **两阶段批量派单与防重锁**：默认勾选全部待发送标注，先预览生成 Markdown/JSON 与凭据，再显式勾选确认派发；内置并发 `409` 防重锁、失败明确回滚、回执不明人工核对恢复与完整派单历史。
- **可插拔智能体 + 本机安全边界**：默认只监听 `127.0.0.1`，严格校验 `Host / Origin / CSRF / Content-Type` 并拒绝符号链接与路径穿越；换任何 AI 智能体只需改一份本地配置或环境变量。

## 1 分钟快速启动

### 让智能体帮你一键安装（推荐）

把下面这句提示词发给你的智能体（如 **Hermes**、**WorkBuddy**、**豆包工作**、**Antigravity**、**Claude Code**、**Codex**、**Orca** 等），它就会自动完成克隆、环境检查、配置适配与启动：

```text
请帮我在本地安装并启动 Review Studio（视频审片工作台）：
1. 克隆 https://github.com/ffan008/review-studio 到本地目录（如 ~/review-studio；若目录已存在则先检查状态）。
2. 检查本地环境：确认 Node.js >= 22.13 且支持内置 node:sqlite，并检查 ffprobe（必需）与 ffmpeg（可选）；如有缺失请协助安装或给出明确安装命令。
3. 根据我当前使用的智能体环境，参考 review-studio.config.example.json 生成合适的本地 review-studio.config.json（优先匹配当前智能体的接入模式：orca / command / webhook；若为对话式桌面或网页智能体，直接设为 copy 纯复制模式即可）。
4. 在本机启动服务（默认 ./start.sh 监听 127.0.0.1:8790；若 8790 已被占用，自动选用空闲端口以 PORT=<端口> ./start.sh 启动，切勿暴露到公网）。
5. 确认服务可正常访问后，把访问地址（默认 http://127.0.0.1:8790）、已启用的适配模式以及停止/重启方式回报给我。
```

### 手动安装与启动

#### 环境要求

- **Node.js** `>= 22.13`（实测 `v24.22.1`，需内置 `node:sqlite`）
- **ffprobe**（导入视频读取分辨率、帧率与编码；可通过 `command -v ffprobe` 确认）
- **ffmpeg**（可选，仅在运行自包含测试 `tests/verify.mjs` 自动生成合成视频时需要）
- 浏览器推荐使用 Chrome / Chromium（播放解码能力取决于系统与浏览器，推荐 H.264 + AAC MP4）

#### 启动

```sh
git clone https://github.com/ffan008/review-studio.git
cd review-studio
./start.sh
```

打开 [http://127.0.0.1:8790](http://127.0.0.1:8790)。如需更换端口：

```sh
PORT=8791 ./start.sh
```

> 仅监听 `127.0.0.1`，请勿直接暴露到公网。`start.sh` 不会安装任何系统级自启或后台守护进程，前台 `Ctrl+C` 即可停止。

## 接入你自己的智能体

工作台通过本地未追踪的 `review-studio.config.json`（可从 `review-studio.config.example.json` 复制）或环境变量切换 4 种模式，**环境变量优先于配置文件**。

### 支持的智能体与推荐模式

| 智能体 / 平台 | 推荐模式 | 接入方式说明 |
| --- | --- | --- |
| **Orca** | `orca`（`auto` 自动识别） | 自动读取 `orca bot list --json`，在审片界面下拉选 Bot 一键派单 |
| **Claude Code** / **Codex** | `command` | 无 shell 调用本地 CLI，通过 `stdin` 直接传入结构化 Markdown 修改单 |
| **Hermes** / **Antigravity** | `command` 或 `copy` | 命令行/脚本自动触发走 `command`（传入 `{markdownFile}` / `{jsonFile}`）；对话窗口直接审改走 `copy` 零配置 |
| **WorkBuddy** / **豆包工作** | `copy` 或 `webhook` | 对话式工作台直接用 `copy` 一键复制 Markdown/JSON 粘贴；接入自动化机器人或工作流时走 `webhook` |
| **n8n / Dify / 飞书 / Slack 等** | `webhook` | 向自定义接收端发送 `POST` JSON（`{ dispatchId, markdown, json }`） |

```sh
cp review-studio.config.example.json review-studio.config.json
```

| 环境变量 | 说明 |
| --- | --- |
| `REVIEW_AGENT_ADAPTER` | `auto`（默认）、`orca`、`command`、`webhook`、`copy` |
| `REVIEW_PREFERRED_BOTS` | `orca` 模式下置顶排序的 Bot 名称，逗号分隔 |
| `ORCA_CLI_COMMAND` | 自定义 `orca` 可执行文件绝对路径 |
| `REVIEW_ORCA_FROM` | `orca` 模式下独立终端缺少 `ORCA_TERMINAL_HANDLE` 时显式指定的 `--from` 发送方句柄（对应配置项 `orcaFrom`） |
| `REVIEW_AGENT_TARGET` | `command` / `webhook` 模式下界面展示的目标名称 |
| `REVIEW_AGENT_COMMAND` | `command` 模式可执行文件名或绝对路径（`execFile`，无 shell） |
| `REVIEW_AGENT_ARGS` | `command` 模式参数 JSON 数组，支持 `{markdownFile}` / `{jsonFile}` 占位 |
| `REVIEW_AGENT_STDIN` | `command` 模式标准输入内容：`none`、`markdown`、`json` |
| `REVIEW_AGENT_TIMEOUT_MS` | `command` 模式超时毫秒数（`100`–`3600000`，默认 `180000`） |
| `REVIEW_WEBHOOK_URL` | `webhook` 模式接收地址（`https://` 或本机 `127.0.0.1` / `localhost`） |
| `REVIEW_WEBHOOK_HEADERS` | `webhook` 模式额外请求头 JSON（值可用 `{"env":"VAR"}` 引用环境变量） |
| `REVIEW_WEBHOOK_BEARER_ENV` | `webhook` 模式 Bearer Token 所在环境变量名 |

### 模式 1：纯复制模式（`copy`，零配置）

未安装 Orca 且未指定适配器时，`auto` 会自动回退为 `copy`。点击「批量处理修改单」可一键复制或导出结构化 Markdown / JSON（内含时间点、帧号、修改意见与本机圈选截图路径），直接粘贴给 **WorkBuddy**、**豆包工作**、**Antigravity**、**Hermes** 或任意网页/桌面端 AI 智能体即可开工。

```json
{
  "adapter": "copy"
}
```

### 模式 2：Orca（`orca`）

当 `auto` 检测到 `orca` CLI（默认 `/Applications/Orca.app/Contents/Resources/bin/orca` 或 `PATH` 中的 `orca`）时自动启用，动态读取 `orca bot list --json` 并在界面提供下拉选择。

```json
{
  "adapter": "orca",
  "preferredBots": ["editor-agent", "review-agent"]
}
```

### 模式 3：通用 CLI 智能体（`command`）

严格使用 `execFile(..., { shell: false })` 调用本地 CLI，彻底避免命令注入。可用占位符 `{markdownFile}` 和 `{jsonFile}` 传递修改单文件绝对路径，或通过 `stdin` 传入 `markdown` / `json`：

**示例 A — Codex CLI**

```json
{
  "adapter": "command",
  "target": "codex-editor",
  "command": {
    "file": "codex",
    "args": ["exec", "--sandbox", "read-only", "-"],
    "stdin": "markdown",
    "timeoutMs": 180000
  }
}
```

**示例 B — Claude Code**

```json
{
  "adapter": "command",
  "target": "claude-editor",
  "command": {
    "file": "claude",
    "args": ["-p"],
    "stdin": "markdown",
    "timeoutMs": 180000
  }
}
```

**示例 C — Hermes / Antigravity 或自定义脚本（读取 JSON 与 Markdown 修改单文件）**

```json
{
  "adapter": "command",
  "target": "my-agent-hook",
  "command": {
    "file": "/absolute/path/to/dispatch-hook.sh",
    "args": ["--order", "{jsonFile}", "--markdown", "{markdownFile}"],
    "stdin": "none",
    "timeoutMs": 120000
  }
}
```

### 模式 4：HTTP Webhook（`webhook`）

向 **WorkBuddy / 豆包工作** 关联工作流、n8n、Dify、飞书/Slack 机器人或自建服务发送 `POST` 请求，JSON 请求体为 `{ dispatchId, markdown, json }`。为防止密钥写入仓库或配置，请只写环境变量名：

```json
{
  "adapter": "webhook",
  "target": "n8n-editor",
  "webhook": {
    "url": "https://your-endpoint.example.com/review-hook",
    "headers": {
      "X-Review-Channel": "video",
      "X-Client-ID": { "env": "REVIEW_CLIENT_ID" }
    },
    "bearerEnv": "REVIEW_WEBHOOK_TOKEN"
  }
}
```

启动前在终端导出对应环境变量（如 `export REVIEW_WEBHOOK_TOKEN='...'`）。服务端不会回显密钥、响应体或自定义请求头，遇到重定向（`3xx`）会主动拦截。

## 导入视频与 CLI 用法

在网页右上角点击「导入视频」或直接拖入视频文件（支持 `MP4` / `M4V` / `MOV` / `WebM` / `MKV` / `AVI`）。本机路径模式仅只读引用，文件大小、inode 或修改时间发生变化时拒绝继续播放。

也可以用 CLI 自动把新剪好的成片推入工作台：

```sh
node cli.mjs add \
  --file "/absolute/path/to/video.mp4" \
  --title "demo-project" \
  --version v2 \
  --editor-bot editor-agent \
  --chatcut-project "project-id" \
  --chatcut-timeline "timeline-id" \
  --item 2
```

仅 `--file` 和 `--title` 必填，`--version` 默认 `v1`。成功后输出包含版本 ID、帧率分数、时长、宽高与音视频编码的 JSON，刷新网页即可看到。

## 脚本与分镜审校

工作台支持「脚本 → 分镜 → 成片」全流程审校，顶部可按 `全部 / 成片审片 / 脚本分镜` 筛选。

### CLI 导入脚本

```sh
node cli.mjs add-script "/absolute/path/to/project/脚本.md" \
  --title "第01期-产品介绍" \
  --version v1 \
  --editor-bot editor-agent \
  --item 24
```

- 默认将脚本所在目录作为项目目录（也可用 `--dir` 显式指定），自动安全挂载同级 `平台文案.md`、`封面/` 与 `参考/` 下的白名单文件（`.md` / `.png` / `.jpg` / `.jpeg` / `.webp`，拒绝符号链接与目录穿越）。
- 支持团队标准分镜格式（`> 全局规格：...`、`**[MM:SS–MM:SS｜段落名]**`、反引号口播、括号内联导演注与 `【实拍】/【录屏】/【截图】/【动画】/【素材】` 标签、`## 素材分工清单` 表格）；非标准 Markdown 自动按标题或空行切段降级。
- 打开脚本版本后，可点击分镜卡批注，或**拖选口播/导演注任意文字一键带原句引用批注**；批注分类默认 `钩子 / 口径 / 画面 / 节奏 / 文案 / 删改 / 其他`。
- 批量派单复用两阶段预览、勾选确认与 `409` 防重锁，生成的修改单包含脚本路径、逐条 `[序号｜时间段｜段落名｜分类｜优先级]`、`原句引用` 与 `修改意见`。

新增接口：

- `POST /api/scripts`：按本机绝对路径导入脚本分镜版本
- `GET /api/versions/:id/asset/:key`：只读返回已登记白名单附件（严格校验项目目录边界、扩展名与非符号链接）

新增自动化测试：

```sh
PORT=18790 node tests/script-review.mjs
```

## 快捷键

| 操作 | 快捷键 |
| --- | --- |
| 播放 / 暂停 | `Space` 或点击画面 |
| 上一帧 / 下一帧 | `,` / `.` |
| 设置入点 / 出点 | `I` / `O` |
| 添加标注 | `M` |
| 撤销最近一笔圈选 | `⌘ Z` / `Ctrl Z` |
| 保存当前标注 | `⌘ Enter` / `Ctrl Enter` |
| 退出绘制 / 取消编辑 / 关闭弹窗 | `Esc` |

## 修改单结构与圈选框坐标

每次预览或派发生成的 `.json` / `.md` 修改单包含逐条标注。若标注附有画面圈选，`notes[i]` 会额外携带归一化圈选框 `box`（相对视频原始画幅，原点在左上角，取值 `0–1`）：

```json
{
  "snapshot": "/path/to/data/snapshots/xxxx.png",
  "snapshotFrame": 39,
  "box": { "x": 0.24, "y": 0.535, "w": 0.53, "h": 0.344 }
}
```

- `x, y`：圈选框左上角相对原始画幅宽高的归一化坐标；
- `w, h`：圈选框相对原始画幅宽高的归一化尺寸；
- 圈选框为本次标注全部矩形 / 箭头 / 画笔笔画的外接矩形；无圈选时为 `null`。

Markdown 修改单会在对应意见的圈选截图路径下附带一行，便于智能体直接定位画面区域：

```text
圈选框（归一化 x, y, w, h）：0.24, 0.535, 0.53, 0.344
```

## 数据目录与 API 概览

运行数据统一保存在项目 `data/` 下（已列入 `.gitignore`）：

| 路径 | 用途 |
| --- | --- |
| `data/review.sqlite`（含 WAL / SHM） | 项目版本、标注、派单历史与待核对锁 |
| `data/uploads/` | 网页上传/拖放生成的视频副本 |
| `data/snapshots/` | 原画幅圈选合成 PNG |
| `data/dispatches/` | 每次干跑与派单生成的 `.md` / `.json` 快照 |

主要接口：

| 接口 | 说明 |
| --- | --- |
| `GET /api/versions` | 列出所有项目版本 |
| `POST /api/versions` | 按本机绝对路径登记新版本 |
| `POST /api/upload` | 原始视频流上传（需 `Content-Length`） |
| `GET /api/versions/:id` | 获取版本详情、标注、历史摘要与待核对锁 |
| `POST /api/versions/:id/notes` | 新增单点或区间标注（可附 PNG 与截图帧号） |
| `PATCH / DELETE /api/notes/:id` | 修改、解决或删除标注（需带 `revision`） |
| `GET / HEAD /media/:id` | HTTP Range 视频流（越界返回 `416`） |
| `GET /snapshot/:noteId` | 读取圈选合成 PNG |
| `GET /api/bots` | 返回当前适配器模式与可用目标 |
| `POST /api/versions/:id/dispatch` | 预览干跑（`dryRun: true`）或确认真实派发 |
| `GET /api/history/:id` | 读取历史修改单原文与回执 |
| `POST /api/versions/:id/recover` | 回执不明时人工核实登记送达或解除锁定 |

> 写入接口统一要求同源 `Origin`、`X-Review-Studio: 1` 与对应 `Content-Type`（`application/json` 或上传时的 `application/octet-stream`）。本服务面向本机单用户可信环境设计。

## 失败恢复机制

- 若 CLI 明确返回非零错误码、Orca 返回明确的 `ok: false` 拒绝（含缺少发送终端 `no_active_sender_terminal`）或 Webhook 返回 `3xx / 4xx`（不含 `408`），工作台会自动释放锁定并提示脱敏后的失败原因，标注保持「待发送」，修复后可直接重试。
- 若超时、进程中断、回执格式异常、临时错误或 Webhook 返回 `5xx` 导致是否送达未知，工作台会用持久锁暂停该版本的修改与重复派单，并在「派单记录」中记录脱敏后的错误摘要（及 Orca `requestId`）；请在接收端核对后选择「已核实送达，登记回执 ID」或「已核实未发送，解除锁定」。

## 自包含测试

测试默认使用 `ffmpeg` 在临时目录生成 5 秒合成竖屏视频并在结束后自动清理，不依赖任何本地私人文件，也不会向真实智能体发送消息：

```sh
PORT=18790 node tests/verify.mjs
```

如需验证你自己的视频文件（仅只读），可传入 `TEST_VIDEO=/absolute/path/to/sample.mp4`；如需重新生成 `docs/screenshots/` 演示截图，可传入 `REVIEW_SCREENSHOTS=1`。测试覆盖安全拒绝、Range 分片、CRUD 与跨版本隔离、Playwright 浏览器交互、圈选 PNG 像素比对、假 Orca CLI 并发 `409` 防重、以及 `copy` / `command` / `webhook` 全链路。

## License

[MIT](LICENSE)
