# SanTian Canvas 项目介绍与代码架构全景

> **SanTian Canvas**（内部包名 `wuxian-huabu`，版本 `1.0.0`）是一款基于 Electron 33 构建的**节点式 AI 无限画布桌面软件**，面向 AI 漫剧、图片与视频工作流创作。

---

## 1. 项目概览

| 维度 | 说明 |
| :--- | :--- |
| **软件名称** | `SanTian Canvas`（内部 `package.json` 的 `name` 保留 `wuxian-huabu` 以兼容旧用户数据目录） |
| **版本号** | `1.0.0` |
| **运行框架** | Electron `^33.2.0`（原打包运行时为 `33.4.11`） |
| **技术栈** | 主进程：Node.js 内置模块 + Electron API；渲染进程：纯原生 JS + HTML5 Canvas 2D + DOM 浮层 + 原生 CSS |
| **构建与依赖** | **零第三方运行时 npm 依赖、零原生 `.node` 插件、零 Webpack/Vite 构建步骤**，所有文件即改即生效 |
| **模块组织方式** | 前端通过全局命名空间 `window.AC` 与 [index.html](index.html) 中严格的 `<script>` 加载顺序协作 |
| **代码规模** | 共 **33 个**代码/样式/配置文件（合计 **33,204 行**，约 **2.12 MB**）+ **2 个**图标资源（`assets/icon.png`、`assets/icon.ico`） |

---

## 2. 整体架构与核心机制

### 2.1 系统分层架构图

```mermaid
flowchart TD
    Boot["boot.cjs (启动入口与调试拦截)"] --> Guard["bootGuard.cjs (检查 argv / NODE_OPTIONS)"]
    Boot --> Main["main.cjs (Electron 主进程)"]
    Main --> Preload["preload.cjs (contextBridge 暴露 window.desktop)"]
    Preload <-->|"39 条 IPC 通道 / 40 个接口"| Index["index.html (渲染进程入口)"]

    subgraph Renderer["渲染进程 (window.AC 命名空间)"]
        Core["src/core/* (17 个核心引擎模块)"]
        UI["src/ui/* (8 个界面交互模块)"]
        App["src/app.js (Renderer 主循环与启动装配)"]
        Style["styles/app.css (暗色主题与浮层样式)"]
        Core --> UI --> App
    end

    Index --> Renderer

    subgraph Persistence["本地存储与外部交互"]
        LS["localStorage (项目清单 / 文档 JSON / 账号与偏好)"]
        MediaFS["userData/media + acmedia:// (媒体文件落盘)"]
        DPAPI["Electron safeStorage (Windows DPAPI 加密 apiKey)"]
        WebView["WebView 独立 partition (豆包 / DOLA / GPT / Muse)"]
        API["HTTP/HTTPS (火山方舟 Ark / OpenAI 兼容 / 视频任务接口)"]
    end

    Main --- MediaFS
    Main --- DPAPI
    Renderer --- LS
    Renderer --- WebView
    Main --- API
```

### 2.2 核心工程设计原则

1. **文档与媒体字节分离（`med://` + `acmedia://`）**
   - 画布 JSON 中不存 base64 大图，只保存短引用 `med://<id.ext>`。
   - 桌面端由主进程将图片/视频写入 `userData/media/`，并通过自定义 `acmedia://` 协议（附带仅限本地源的 CORS 头）回传给渲染进程；浏览器兼容模式降级为 IndexedDB。这样 1500 个节点的工程 JSON 也仅数百 KB，支持 120 步全量快照撤销而不内存爆炸。
2. **缩略图与字节级 LRU 缓存**
   - [src/core/util.js](src/core/util.js) 维护带字节预算的 `IMAGE_CACHE` 与 `VIDEO_CACHE`，配合后台小图档队列（`thumbPrefetch` / `thumbStep`），在「我的项目」首页与高密度画布缩放时保持流畅。
3. **接口密钥加密落盘**
   - [src/core/ai.js](src/core/ai.js) 的 `AC.Accounts` 结合主进程 `safeStorage`（Windows 下为系统 DPAPI）对 `apiKey` 进行加密存储（带 `enc:` 前缀），内存中保持明文供请求使用；当环境不支持系统钥匙环时可观测降级并保留原字段防止丢失。
4. **显示名与数据目录解耦**
   - [main.cjs](main.cjs) 调用 `app.setName('SanTian Canvas')` 改变系统/窗口显示名称，同时将 `userData` 与 `sessionData` 显式钉回 `%APPDATA%\wuxian-huabu`（除非启动时指定了 `--user-data-dir`），避免更名导致原有工程、媒体库与账号配置丢失。

---

## 3. 核心功能全景

1. **项目管理首页（「我的项目」，[projectsHome.js](src/ui/projectsHome.js) + [projects.js](src/core/projects.js)）**
   - 支持新建项目、新建文件夹、卡片重命名、移入文件夹、关键字搜索、多选批量删除。
   - 支持首次启动自动将旧版单文档键 `ac.canvas.v1` 迁移为首个项目；删除项目仅删除文档键，**绝不误删公共媒体库字节**，保护撤销栈和其他项目的共同引用。
2. **无限节点画布与交互编辑（`model.js` / `renderer.js` / `hit.js` / `commands.js` / `input.js`）**
   - **5 类画布节点**：`note`（便签）、`text`（文本卡，默认 `480×281`，超过 18 行转为框内滚动）、`image`（图片卡 `480×270`）、`video`（视频卡 `480×270`）、`frame`（编组框 `900×620`）。
   - **一键识别卡（`recog` 文本卡）**：固定 `480×270`，粘贴由 `---*` 分段的剧本文字后可一键解析：含 `@[角色/场景]` 段落生成图片节点，行首 `001-15秒` 段落生成视频节点并自动排版。
   - **画布操作**：`20% ~ 300%` 缩放（基于 `zoomBase` 换算显示百分比）、空格/中键平移、智能对齐吸附（`SNAP_PX = 7`）、贝塞尔曲线连线、节点左右 `+` 磁吸快捷建连线节点、双击连线剪断、3D 磁吸倾斜动效（Magnetic Tilt）、编组框整理/对齐/统一尺寸与一键批量生成、120 步快照式撤销/重做。
3. **视频节点控制条（[videoChrome.js](src/core/videoChrome.js) + [commands.js](src/core/commands.js)）**
   - 内置画布自绘播放条：播放/暂停、时间显示与进度条拖拽、悬停弹出竖向音量条与点击静音、悬停截取「当前帧 / 首帧 / 尾帧」生成新图片节点、卡片右上角全屏播放。
4. **三大 AI 生成渠道与配方体系（`ai.js` / `doubaoWeb.js` / `museWeb.js` / `recipe.js`）**
   - **豆包网页生成（[doubaoWeb.js](src/core/doubaoWeb.js)）**：向嵌入网页的 ProseMirror 富文本编辑器注入提示词、支持剪贴板粘贴参考图及通过 CDP `setFileInputFiles` 提交参考视频、识别字节 ImageX 域名与模板挑选最高清原图并支持去水印、支持多对话分时并发轮询、分账号抓包以及文本回答/反推回传。
   - **Muse 网页生成（[museWeb.js](src/core/museWeb.js)）**：面向 `https://muse.ai/` 的原生 `textarea` 自动化注入、参考图粘贴上传、blob/预览图片字节提取、文本回复读取及右键直接回传图片/视频。
   - **模型 API 生成（[ai.js](src/core/ai.js)）**：支持「火山方舟 Ark」与「OpenAI 兼容」网关；图片支持 `/images/generations` 与多模态 `chat/completions`；视频支持 `ark`、`minimax`、`dashscope`、`kling`、`media`（通用异步）、`ovideo` 共 6 套接口形态，仅在 `404/405` 时安全回退防止重复扣费；带请求并发闸门与超时管理。
   - **配方系统（[recipe.js](src/core/recipe.js)）**：将网页选择器与页面判定规则抽象为可校验、可远程下发的 JSON 数据，非法时自动回退内置默认配方。
5. **节点生成面板与 `@` 素材引用（[genPanel.js](src/ui/genPanel.js)）**
   - 选中图片/视频/文本节点后在下方跟随显示 DOM 面板；支持渠道切换（豆包生成 / API生成 / Muse生成）、比例选择（自适应、`9:16`、`16:9`、`1:1`、`3:4`、`4:3`、`21:9`，并兼容老工程中的 `2:3` / `3:2`）、出图张数（`1~4`）、模型/分辨率/视频时长联动。
   - 输入 `@` 弹出连线/画布/视频帧素材引用菜单，自动生成并维护 `【参考图N】` 高亮编号；支持 `⤢` 展开 35 行大编辑窗与编组内多卡一键派发。
6. **左侧账号池与多账号隔离（[accountPool.js](src/ui/accountPool.js)）**
   - 提供「豆包 / DOLA / GPT / Muse」4 个网页平台页签，每个账号使用独立 `persist:doubao-<id>` 分区隔离 Cookie。
   - 抽屉收起时将活跃 WebView 移至屏幕外寄养保活，避免中断运行中的生成任务；开发模式（`acDev`）下提供标定与抓包辅助入口。
7. **右侧资产管理栏（[assets.js](src/ui/assets.js)）**
   - 按「全部 / 导入图片 / 生成图片 / 导入视频 / 生成视频」分类筛选与关键字检索，同一媒体字节去重展示并统计「用在 N 张卡」，支持双击定位到画布对应节点、插入画布、批量勾选下载及删除引用。
8. **设置中心（[settings.js](src/ui/settings.js) + [prefs.js](src/core/prefs.js)）**
   - 三栏式配置界面，包含 **8 个页签**：`模型API`（服务商地址、密钥检测、模型同步与手动增删）、`图片模型`、`视频模型`、`文本模型`、`默认设置`（默认生成渠道）、`数据目录`（媒体落盘目录查看/迁移、工程 JSON 与画布 PNG 导入导出）、`提示音`（WebAudio 实时合成生成完成音效）、`关于`（出图说明与常用快捷键表）。

---

## 4. 逐文件代码详解（全项目 33 个文件 + `assets/`）

### 4.1 工程配置与主进程层（6 个）

| 文件 | 行数 | 字节 | 核心职责 |
| :--- | ---: | ---: | :--- |
| [package.json](package.json) | 15 | 302 | 项目元数据、`electron .` 启动入口与 `electron ^33.2.0` 开发依赖 |
| [boot.cjs](boot.cjs) | 26 | 1,185 | 启动前置入口：调用 `bootGuard.cjs` 拦截调试参数后加载 `main.cjs` |
| [bootGuard.cjs](bootGuard.cjs) | 48 | 2,693 | 纯逻辑启动参数与 `NODE_OPTIONS` 注入校验守卫 |
| [main.cjs](main.cjs) | 2,125 | 137,661 | Electron 主进程：窗口、IPC 桥、媒体协议、DPAPI 加密、网页/CDP 自动化、抓包、自检 |
| [preload.cjs](preload.cjs) | 68 | 5,870 | 通过 `contextBridge` 向渲染层安全暴露 `window.desktop`（40 个成员） |
| [index.html](index.html) | 52 | 1,907 | 渲染进程页面骨架、启动长任务/打点探针及 26 个 `<script>` 顺序加载 |

- **[package.json](package.json)**（15 行）：声明入口 `"main": "boot.cjs"`、脚本 `start` / `selftest`、`description` 为 `"SanTian Canvas：节点式 AI 画布桌面软件"`；故意保留 `"name": "wuxian-huabu"` 以免破坏旧版 `userData` 路径。
- **[boot.cjs](boot.cjs)**（26 行）：当本地不存在 `tests/interaction.js` 时执行 `拒绝调试启动()`，调用 `bootGuard.cjs` 检查参数，命中则追加 `%TEMP%\ac-boot.log`、弹出 `SanTian Canvas 起不来` 错误框并退出（exit code `9`）；通过后 `require('./main.cjs')`。
- **[bootGuard.cjs](bootGuard.cjs)**（48 行）：导出 `该拒吗({ argv, execArgv, env })`，零外部依赖，扫描命令行与 `NODE_OPTIONS` 中的 `--inspect`、`--inspect-brk`、`--inspect-port`、`--remote-debugging-port`、`--remote-debugging-pipe` 及 `--require`、`--import`、`--experimental-loader`。
- **[main.cjs](main.cjs)**（2,125 行）：全应用桌面能力中枢，主要分区如下：
  - **品牌与数据目录固定（L44–62）**：设置 `APP_NAME = 'SanTian Canvas'`，锁定 `userData` / `sessionData` 至 `%APPDATA%\wuxian-huabu`（不覆盖显式 `--user-data-dir`）。
  - **启动日志与窗口安全（L76–275）**：记录 `ac-boot.log` 慢启动与错误；创建主 `BrowserWindow`（`contextIsolation: true`、`nodeIntegration: false`、`webviewTag: true`），限制主窗口 `will-navigate` 仅允许本地 `file://` 并为外部账号 WebView 分区做会话加固（`hardenGuestSession`）。
  - **剪贴板、网络与文件导出 IPC（L277–515）**：`desktop:readClipboardImage` / `readClipboardText`、`desktop:secret`（同步调用 `safeStorage` 加解密）、`desktop:httpPost` / `httpGet` / `fetchAsDataUrl`、`desktop:saveMedia` / `saveFile` / `saveImage` / `saveToDownloads` / `pickDir` / `saveMediaToDownloads`。
  - **媒体库落盘与 `acmedia://` 协议（L516–656）**：实现 `desktop:mediaPut` / `mediaRead` / `mediaRemove` 与 `serveMedia`，支持原图与 `_t` 缩略图后缀，通过 `localOnlyCors` 限制仅本地页面可跨域读取。
  - **账号会话、网页注入与 CDP（L657–1412, L1596–1710）**：提供 `desktop:accountLoggedIn` / `runInAccount` / `accountCookies` / `clearAccountCookies`、`desktop:reportGuest`、`desktop:evalInDoubao` / `evalInAccountPage`、`desktop:pasteImageToDoubao` / `pasteImageToAccount`、`desktop:fileToAccountPage`（通过 Electron `debugger` CDP `DOM.setFileInputFiles` 绕过 CORS 上传视频）、`desktop:doubaoTrusted`（发送受信粘贴+回车）、以及按账号分格的网络抓包 `desktop:captureStart` / `capturePeek` / `captureStop`。
  - **自检与探针入口（L1413–2125）**：含 `runSelfTest`（仅当 `tests/interaction.js` 存在且传入 `--selftest` 时触发，引用原工程外置 `makeIco.cjs` / `douProbe.cjs`）。
- **[preload.cjs](preload.cjs)**（68 行）：读取主进程注入的 `--ac-dev=1` 生成 `desktop.acDev`，并通过 `contextBridge.exposeInMainWorld('desktop', ...)` 暴露 40 个桌面桥接口（覆盖剪贴板、加密、HTTP、媒体读写、账号 WebView 控制、CDP 文件注入、抓包和启动打点）。
- **[index.html](index.html)**（52 行）：标题为 `SanTian Canvas`，内联 `PerformanceObserver` 监控超过 200ms 的长任务写入 `window.__btLong`，随后严格按 `src/core/*` -> `src/ui/*` -> `src/app.js` 顺序引入 26 个前端脚本。

---

### 4.2 样式与前端总装层（2 个）

| 文件 | 行数 | 字节 | 核心职责 |
| :--- | ---: | ---: | :--- |
| [styles/app.css](styles/app.css) | 1,221 | 77,730 | 全局暗色主题 CSS 变量、画布/浮层/首页/双侧栏/设置页完整样式 |
| [src/app.js](src/app.js) | 536 | 28,836 | Canvas `Renderer` 主渲染循环、DOM 装配 `ensureDom`、初始画布 `seed` 与容错启动 |

- **[styles/app.css](styles/app.css)**（1,221 行）：定义 `--bg: #0a0a0a`、`--panel: #141414`、`--panel-2: #1f1f1f`、`--accent: #4d6dff` 等变量，依次覆盖画布舞台 `#stage`、顶栏 `#topbar`、右下角 HUD `#hud` 与空画布引导 `#cvHint`、右键菜单、文本内联编辑器、Toast、编组工具条 `#grpbar`、生成面板与 `@` 引用弹层、左右侧栏（账号池与资产管理）、我的项目首页与设置弹窗样式。
- **[src/app.js](src/app.js)**（536 行）：
  - 定义 `Renderer` 类：`frame()` 结合 `requestAnimationFrame` 实现按需重绘与动效驱动（连线闪光 `flashEdge`、剪断动画 `playCut`、`+` 钮展开收缩 `layoutDotAnim`、3D 倾斜插值 `layoutTilt`、播放中视频连续刷新），并对单帧渲染异常做节流 Toast 容错防止整个画布死掉。
  - `ensureDom()` 负责构建 `#stage`、`#topbar`、`#chrome` 容器，并依次实例化 `History`、`Storage`、`Camera`、`Renderer`、`Cmd`、`Input`、`UI`、`GenPanel`、`GroupBar`、`Menu`、`Assets`、`Home`、`Pool`、`Settings`。
  - `seed()` 创建新项目首次示例节点（含 `SanTian Canvas` 标题卡、黄色操作说明便签及图片/视频节点连线）。
  - 启动容错：文档损坏时记录诊断并自动降级备份继续进入「我的项目」首页，保证软件可用。

---

### 4.3 核心引擎层 `src/core/`（17 个，按 `index.html` 加载顺序）

| 序号 | 文件 | 行数 | 核心职责 |
| :---: | :--- | ---: | :--- |
| 1 | [src/core/util.js](src/core/util.js) | 930 | 基础工具、启动打点、几何/文本换行、字节级媒体缓存与后台缩略图队列 |
| 2 | [src/core/recipe.js](src/core/recipe.js) | 192 | 网页自动化「配方」数据结构校验、合并、本地缓存与兜底 |
| 3 | [src/core/media.js](src/core/media.js) | 471 | `med://` 媒体引用抽象层（桌面文件系统 / 浏览器 IndexedDB 双后端） |
| 4 | [src/core/camera.js](src/core/camera.js) | 151 | 视口坐标变换、`zoomBase` 默认基准缩放换算与 `20%~300%` 边界 |
| 5 | [src/core/prefs.js](src/core/prefs.js) | 121 | 跨工程全局偏好（默认生成渠道、WebAudio 提示音合成） |
| 6 | [src/core/model.js](src/core/model.js) | 627 | 节点/连线/编组数据模型、默认尺寸规范、`Doc` 与 `Selection` |
| 7 | [src/core/videoChrome.js](src/core/videoChrome.js) | 264 | 视频节点底部自绘控制条与音量/截图弹出菜单的几何布局与命中计算 |
| 8 | [src/core/history.js](src/core/history.js) | 103 | 120 步全量 JSON 快照式撤销/重做栈 |
| 9 | [src/core/storage.js](src/core/storage.js) | 307 | 防抖自动保存、`.bak` 备份轮转、配额满降级 `liteDoc`、工程导入导出与 PNG 导出 |
| 10 | [src/core/projects.js](src/core/projects.js) | 246 | 多项目与文件夹账本管理、旧工程 `ac.canvas.v1` 自动迁移 |
| 11 | [src/core/renderer.js](src/core/renderer.js) | 2,130 | 全画布 2D 绘制引擎（节点、文字、图片/视频、编组、连线、状态覆盖层、3D 倾斜） |
| 12 | [src/core/hit.js](src/core/hit.js) | 526 | 屏幕/世界坐标命中测试（缩放角、端口、连线、编组边、视频条、右键目标） |
| 13 | [src/core/commands.js](src/core/commands.js) | 1,336 | 画布编辑命令集（增删改、一键识别切分、视频操作、吸附、编组整理、连线） |
| 14 | [src/core/ai.js](src/core/ai.js) | 1,923 | 平台定义、接口请求并发闸、文生图/图生图/6 种视频任务协议、`AC.Accounts` 加密存储 |
| 15 | [src/core/doubaoWeb.js](src/core/doubaoWeb.js) | 7,147 | 豆包网页自动化全链路（注入、参考图/视频提交、原图与去水印提取、多对话轮询与抓包） |
| 16 | [src/core/museWeb.js](src/core/museWeb.js) | 3,241 | Muse 网页自动化链路（新建对话、参考图粘贴、结果图/视频/文本提取与右键回传） |
| 17 | [src/core/input.js](src/core/input.js) | 855 | 统一鼠标/指针/滚轮/键盘/粘贴/拖放交互状态机 |

各文件详细说明：

1. **[src/core/util.js](src/core/util.js)**（930 行）：提供 `AC.uid`、`AC.clamp`、启动打点与诊断导出（`AC.bt` / `AC.bootReport` / `AC.dumpDiag`）、文本自动换行（`AC.wrapText`）、AABB 与几何校验台账（`AC.geomOk`）；维护 `AC.IMAGE_CACHE` 与 `AC.VIDEO_CACHE` 字节级 LRU 淘汰（`AC.CACHE_BUDGET`），以及后台缩略图生成与队列调度（`AC.thumb` / `AC.thumbPrefetch` / `AC.thumbStep`）。
2. **[src/core/recipe.js](src/core/recipe.js)**（192 行）：导出 `AC.Recipe`，对主进程下发的网页选择器/判定配方进行结构白名单清洗（`洗`），并与内置配方合并（`合`）及持久化（`ac.recipe.v1`），任何字段非法均整版丢弃以保证可用性。
3. **[src/core/media.js](src/core/media.js)**（471 行）：统一将图片/视频二进制转为 `med://<id.ext>` 引用，在桌面端走 `desktop.mediaPut`/`mediaRead` 与 `acmedia://`，在浏览器端走 IndexedDB；支持缺失追踪（`markLost`）和迁移到新目录时的数据回填。
4. **[src/core/camera.js](src/core/camera.js)**（151 行）：定义 `AC.Camera`，内置 `zoomBase`（当前为 `0.8235`）换算接口 `pctOf` / `scaleOf`，使界面上的 `20%~300%` 始终对齐人眼习惯倍率，并提供世界/屏幕坐标互转及适应画布（`fitBounds`）计算。
5. **[src/core/prefs.js](src/core/prefs.js)**（121 行）：导出 `AC.Prefs` 与 `AC.chime`，管理跨工程全局配置（默认生成渠道、生成完成提示音类型），其中提示音完全由 WebAudio API 现场合成，无需外部音频文件。
6. **[src/core/model.js](src/core/model.js)**（627 行）：定义 5 种节点默认属性 `AC.DEFAULTS`、节点工厂 `AC.makeNode`、一键识别卡片规范 `AC.RECOG`（固定 `480×270`）、编组内边距 `AC.GROUP_PAD = 40`、文档容器 `AC.Doc`（节点增删、Z 序、连线、序列化）与选择集 `AC.Selection`。
7. **[src/core/videoChrome.js](src/core/videoChrome.js)**（264 行）：纯几何与命中模块，定义 `AC.VBAR`、`AC.vbarLayout`、`AC.vbarHit`、`AC.vbarPop` 等，将视频控制条按“基准像素 × 缩放补偿”精确映射到画布世界坐标，处理播放钮、进度条、音量悬停条与截图菜单的命中区域。
8. **[src/core/history.js](src/core/history.js)**（103 行）：定义 `AC.History`，在每次手势/操作前执行 `snapshot()`、结束无变化则 `drop()`，上限 120 步，支持 `undo()` / `redo()` 整档状态回滚。
9. **[src/core/storage.js](src/core/storage.js)**（307 行）：定义 `AC.Storage`，负责 600ms 防抖自动保存、`.bak` 备份轮转、配额满时退回无图 `liteDoc` 保底、启动加载与损坏锁定 `_blockWrites`，以及工程 `.json` 导入导出和高倍透明/深底 PNG 导出。
10. **[src/core/projects.js](src/core/projects.js)**（246 行）：导出 `AC.Projects`，维护项目与文件夹树状清单、最近打开记录、按工程独立键隔离存储，以及首次启动将旧键 `ac.canvas.v1` 自动纳入第一个项目的迁移逻辑。
11. **[src/core/renderer.js](src/core/renderer.js)**（2,130 行）：画布核心渲染器，涵盖布局计算 `AC.layoutNode`、文本卡片自动增高 `AC.autoHeight`、贝塞尔连线计算 `AC.edgePath` 与裁剪 `AC.edgeVis`、各种节点空态/媒体/文本/一键识别卡绘制、生成状态指示器（排队/等待确认/失败重试/取消按钮）、编组框抬头与磁吸 3D 倾斜变换。
12. **[src/core/hit.js](src/core/hit.js)**（526 行）：导出 `AC.Hit`，按视觉层级优先级（视频控制条 -> 全屏钮 -> 文本展开钮/识别钮 -> 四角圆弧句柄 -> 左右 `+` 端口 -> 编组抬头/边框 -> 节点主体 -> 连线）完成精准指针命中检测与拖放吸附计算。
13. **[src/core/commands.js](src/core/commands.js)**（1,336 行）：封装画布全部业务命令 `Cmd`：选中、增删复制、**一键识别 `recognize`**（按 `---*` 分块解析 `@[角色]` 与 `001-15秒` 分镜并自动排布节点）、视频控制（播放/定位/音量/静音/首尾当前帧截图/全屏）、智能吸附移动、缩放置顶、编组与多种自动整理排版（网格/横排/竖排/统一尺寸）及连线管理。
14. **[src/core/ai.js](src/core/ai.js)**（1,923 行）：
    - 定义 `PROVIDERS`（`doubao`、`dola`、`gpt`、`muse`、`ark`、`openai`）与 `SIZES`（含 `21:9` 及兼容老工程的 `2:3`/`3:2`）。
    - 实现 API 并发闸门与模型解析，支持 `generateImage`（`/images/generations` 与多模态 `chat/completions`）、`generateVideo`（轮询异步任务并适配 Ark/MiniMax/DashScope/Kling/通用 `/media/generate`/OVideo 6 种协议）、`generateText`（文本对话与图片反推）以及 `AC.Accounts` 的加载/加密保存/状态检测。
15. **[src/core/doubaoWeb.js](src/core/doubaoWeb.js)**（7,147 行）：体积最大的单文件，封装 `AC.webGen` 实现豆包网页端的完整自动化：构造页内注入脚本操作 ProseMirror 输入框、粘贴参考图或通过 CDP 传视频文件、解析 `~tplv-` 图片模板选最高清版本与去水印、识别视频与文本回答结果、管理多条对话分时轮询窗口、支持每账号独立抓包以及下载资源落入媒体库。
16. **[src/core/museWeb.js](src/core/museWeb.js)**（3,241 行）：封装 `AC.museWeb` 对接 `https://muse.ai/` 网页版：检测新对话页就绪、向原生 `textarea` 写词并提交、通过粘贴发送参考图、从气泡与预览框读取生成的图片/视频/文本回复字节，并提供右键菜单直接「回传图片 / 回传视频」的补救链路与并行探针。
17. **[src/core/input.js](src/core/input.js)**（855 行）：封装 `AC.Input` 状态机，统一处理指针按下/移动/松开/取消（含 Pointer Capture 释放）、画布框选、平移、节点缩放、拖拉连线与剪线、悬停视频控制条实时预览、双击进入文本编辑或视频播放、Ctrl+滚轮缩放、全局快捷键以及剪贴板粘贴/本地文件拖入建卡。

---

### 4.4 UI 界面层 `src/ui/`（8 个，按 `index.html` 加载顺序）

| 序号 | 文件 | 行数 | 核心职责 |
| :---: | :--- | ---: | :--- |
| 1 | [src/ui/contextMenu.js](src/ui/contextMenu.js) | 292 | 画布空白处、节点、多选、连线等场景的动态右键菜单 |
| 2 | [src/ui/chrome.js](src/ui/chrome.js) | 465 | 顶栏工具条、右下角 HUD、空画布引导、Toast 与画布内联文本编辑浮层 |
| 3 | [src/ui/genPanel.js](src/ui/genPanel.js) | 3,857 | 节点下方生成面板、`@` 素材引用与 `【参考图N】` 联动、35 行展开大编辑窗 |
| 4 | [src/ui/groupBar.js](src/ui/groupBar.js) | 85 | 选中编组框上方悬浮操作条（整理 / 一键生成） |
| 5 | [src/ui/accountPool.js](src/ui/accountPool.js) | 1,840 | 左侧网页账号池侧栏、独立 WebView 登录抽屉、保活寄养与开发标定面板 |
| 6 | [src/ui/assets.js](src/ui/assets.js) | 416 | 右侧资产管理栏：按来源筛选、引用统计、双击定位与批量导出 |
| 7 | [src/ui/projectsHome.js](src/ui/projectsHome.js) | 337 | 「我的项目」首页网格视图、文件夹导航、搜索、重命名与多选管理 |
| 8 | [src/ui/settings.js](src/ui/settings.js) | 1,251 | 8 页签设置弹窗（API/模型管理、默认设置、数据目录、提示音、关于） |

各文件详细说明：

1. **[src/ui/contextMenu.js](src/ui/contextMenu.js)**（292 行）：导出 `AC.Menu`，根据点击对象分别生成节点菜单（生成/更换图片或视频、全屏、复制、设为便签/文本颜色、回传豆包/Muse 结果、删除）、多选对齐菜单、空白处新建菜单（含仅在空白处右键出现的「一键识别」入口）以及连线右键菜单。
2. **[src/ui/chrome.js](src/ui/chrome.js)**（465 行）：导出 `AC.UI`、`AC.Editor`、`AC.iconSvg`，装配顶栏（返回「我的项目」、工程标题就地修改、工具切换、保存状态、导出/打开、账号池与设置入口）、右下角 HUD（回原点、资产开关、适应画布、缩放百分比）、空画布三行居中引导（`SanTian Canvas` / `画布已准备好`）、Toast 提示以及双击节点弹出的 DOM 文本编辑器。
3. **[src/ui/genPanel.js](src/ui/genPanel.js)**（3,857 行）：渲染选中卡片下方的悬浮控制面板，处理提示词自适应宽高（42→54 字、5→15 行，展开窗固定 35 行）、输入 `@` 呼出连线/画布图片与视频帧列表并实时同步 `【参考图N】` 高亮映射、渠道/模型/比例/张数/分辨率/时长切换，以及单卡派发与编组批量生成调度。
4. **[src/ui/groupBar.js](src/ui/groupBar.js)**（85 行）：导出 `AC.GroupBar`，当且仅当选中单个编组框时在其顶边上方浮现「整理」与「一键生成」两颗按钮，坐标每帧随画布实时同步。
5. **[src/ui/accountPool.js](src/ui/accountPool.js)**（1,840 行）：导出 `AC.Pool`，提供豆包 / DOLA / GPT / Muse 分页签网页账号管理与新建、登录态探测绿/黄/灰灯、独立 `partition` 的 `<webview>` 登录窗抽屉；面板关闭时将 WebView 移至屏幕外寄养以防中断后台生成；在开发模式下显示标定与抓包按钮。
6. **[src/ui/assets.js](src/ui/assets.js)**（416 行）：导出 `AC.Assets`，扫描当前工程全部 `image` / `video` 节点按媒体引用聚合去重，统计「用在 N 张卡」，支持 5 档来源筛选、搜索、缩略图懒加载、双击定位画布居中以及多选批量下载到指定目录。
7. **[src/ui/projectsHome.js](src/ui/projectsHome.js)**（337 行）：导出 `AC.Home`，实现启动第一屏「我的项目」卡片流、文件夹层级面包屑、搜索过滤、卡片右键菜单（重命名/移入文件夹/删除）、就地改名与打开工程进入画布。
8. **[src/ui/settings.js](src/ui/settings.js)**（1,251 行）：导出 `AC.Settings`，构建左导航 + 中列表 + 右详情三栏设置窗，管理 API 服务商草稿保存与自动拉取模型、图片/视频/文本默认模型选择、默认生成渠道、数据目录迁移/导出、WebAudio 提示音试听与「关于」页（仅含出图两条路说明与快捷键速查，已移除微信卡片）。

---

### 4.5 静态资源目录 `assets/`

- **[assets/icon.png](assets/icon.png)**（93,832 字节）：256×256 PNG 软件窗口图标，由 [main.cjs](main.cjs) 启动时加载为 `APP_ICON`。
- **[assets/icon.ico](assets/icon.ico)**（115,259 字节）：多尺寸（256/48/32/16）Windows 图标文件，供打包生成 `.exe` 与快捷方式时使用。

---

## 5. 二次开发指南与注意事项

### 5.1 本地开发与调试运行
1. 在项目根目录执行：
   ```bash
   npm install
   npm start
   ```
2. **关于启动调试限制**：当前 [boot.cjs](boot.cjs) 会在不存在 `tests/interaction.js` 时调用 [bootGuard.cjs](bootGuard.cjs) 拦截 `--inspect` / `--remote-debugging-port` 等调试参数；本地开发阶段如需附加 Node Inspector，可在开发期临时注释 [boot.cjs](boot.cjs) 中的 `拒绝调试启动()` 调用（发布前再恢复）。

### 5.2 常见二开切入点

| 改造目标 | 重点关注文件 | 说明 |
| :--- | :--- | :--- |
| **修改界面主题 / 布局样式** | [styles/app.css](styles/app.css)、[src/ui/chrome.js](src/ui/chrome.js) | 修改顶部 CSS 变量或对应模块选择器即可，无需编译 |
| **新增画布节点类型** | [src/core/model.js](src/core/model.js)、[src/core/renderer.js](src/core/renderer.js)、[src/core/hit.js](src/core/hit.js)、[src/core/commands.js](src/core/commands.js)、[src/ui/contextMenu.js](src/ui/contextMenu.js) | 依次补充默认尺寸、绘制逻辑、命中测试、创建命令和菜单项 |
| **扩展新的 AI API 协议** | [src/core/ai.js](src/core/ai.js)、[src/ui/settings.js](src/ui/settings.js) | 在 `PROVIDERS` / `VIDEO_SHAPE` / `generateImage` / `generateVideo` 中添加协议分支 |
| **新增或调整网页出图渠道** | [src/core/doubaoWeb.js](src/core/doubaoWeb.js)、[src/core/museWeb.js](src/core/museWeb.js)、[src/core/recipe.js](src/core/recipe.js)、[src/ui/accountPool.js](src/ui/accountPool.js) | 在 `accountPool.js` 注册平台页签并实现对应 WebView 注入与结果抓取逻辑 |
| **调整生成面板参数或提示词逻辑** | [src/ui/genPanel.js](src/ui/genPanel.js) | 修改 `RATIOS`、`COUNTS`、`@` 引用过滤或派发参数组装 |
| **修改快捷键** | [src/core/input.js](src/core/input.js)、[src/ui/settings.js](src/ui/settings.js) | 修改 `Input.prototype.keydown` 并同步更新设置「关于」页的快捷键说明 |
| **重新打包回原绿色版** | [package.json](package.json) | 使用 `npx @electron/asar pack . <目标路径>/resources/app.asar` 覆盖即可（原 exe 未开启 ASAR 完整性校验） |

### 5.3 坑点与保留项提醒
- **严格保持 `<script>` 加载顺序**：前端未使用 ES Module / 打包器，[index.html](index.html) 中 26 个脚本按依赖先后向 `window.AC` 挂载，新增文件需插在正确位置。
- **UTF-8 编码与中文标识符**：源码大量使用中文变量名、函数名与注释，编辑或搜索时请务必保证编辑器和脚本统一使用 UTF-8（避免 GBK 乱码导致语法错误）。
- **勿随意修改 `package.json` 的 `name`**：`"wuxian-huabu"` 与 [main.cjs](main.cjs) 的 `%APPDATA%\wuxian-huabu` 路径逻辑绑定，若同步改动会导致已有用户的工程和媒体库目录变更。
- **原版开发脚本未随包附带**：`main.cjs` 中自检与探针引用的 `tests/interaction.js`、`./makeIco.cjs`、`./douProbe.cjs` 并不在本解包工程中，因此 `npm run selftest` 无法跑通原版自检套件，不影响日常应用运行与功能二开。
- **遗留历史标识注释**：[src/app.js](src/app.js)、[src/core/renderer.js](src/core/renderer.js)、[src/core/util.js](src/core/util.js) 首尾仍带有历史水印注释 `/* MG-WM:MG-MPSK-KMKY-TDQC-QW3L:微信-叁天 */` 及 `globalThis.__MG_WM`，对功能无影响，二开时可视需要清理或保留。
