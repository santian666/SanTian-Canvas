# SanTian Canvas 项目介绍与代码架构全景

> **SanTian Canvas**（内部包名 `wuxian-huabu`，版本 `1.0.0`）是一款基于 Electron 33 构建的**节点式 AI 无限画布桌面软件**，面向 AI 漫剧、图片与视频工作流创作。

---

## 1. 项目概览

| 维度 | 说明 |
| :--- | :--- |
| **软件名称** | `SanTian Canvas`（内部 `package.json` 的 `name` 保留 `wuxian-huabu` 以兼容旧用户数据目录 `%APPDATA%\wuxian-huabu`） |
| **版本号** | `1.0.0` |
| **运行框架** | Electron `^33.2.0`（原打包运行时为 `33.4.11`） |
| **技术栈** | 主进程：Node.js 内置模块 + Electron API；渲染进程：纯原生 JS + HTML5 Canvas 2D + DOM 浮层 + 原生 CSS |
| **构建与依赖** | **零第三方运行时 npm 依赖、零原生 `.node` 插件、零 Webpack/Vite 构建步骤**，所有文件即改即生效 |
| **模块组织方式** | 主进程采用模块化 CommonJS（`main/*.cjs`）；渲染进程通过全局命名空间 `window.AC` 与 [index.html](index.html) 中按顺序加载的 32 个 `<script>` 协作 |
| **代码规模** | 共 **51 个**源码/配置/样式/脚本/测试文件（合计 **34,214 行**，约 **2.09 MB**）+ **2 个**图标资源（`assets/icon.png`、`assets/icon.ico`） |

---

## 2. 整体架构与核心机制

### 2.1 系统分层架构图

```mermaid
flowchart TD
    Boot["boot.cjs (启动入口与调试拦截)"] --> Guard["bootGuard.cjs (检查 argv / NODE_OPTIONS)"]
    Boot --> Main["main.cjs (主进程装配入口)"]

    subgraph MainMods["main/* (8 个主进程模块)"]
        Config["config.cjs (品牌/路径/日志)"]
        Security["security.cjs (IPC 发送方校验/会话加固)"]
        ProjStore["projectsStore.cjs (工程原子 JSON 存储)"]
        MediaSvc["media.cjs (媒体落盘/acmedia://与孤儿GC)"]
        NetFiles["netAndFiles.cjs (HTTP/剪贴板/DPAPI/对话框)"]
        GuestCdp["guestCdp.cjs (账号分区注入与 CDP)"]
        Capture["capture.cjs (按账号分格抓包)"]
        WindowMgr["window.cjs (sandbox 主窗与单实例锁)"]
    end

    Main --> MainMods
    MainMods --> Preload["preload.cjs (contextBridge 暴露 window.desktop 47 个接口)"]
    Preload <-->|"IPC 安全桥"| Index["index.html (渲染进程入口)"]

    subgraph Renderer["渲染进程 (window.AC 命名空间)"]
        Core["src/core/* (20 个核心引擎模块)"]
        Inject["src/inject/* (2 个外置网页注入脚本)"]
        UI["src/ui/* (9 个界面交互模块)"]
        App["src/app.js (Renderer 主循环与启动装配)"]
        Style["styles/app.css (暗色主题与浮层样式)"]
        Core --> Inject --> UI --> App
    end

    Index --> Renderer

    subgraph Persistence["本地存储与外部交互"]
        ProjFS["userData/projects/* (原子文件工程与 .bak 备份)"]
        MediaFS["userData/media + acmedia:// (媒体文件落盘)"]
        DPAPI["Electron safeStorage (Windows DPAPI 加密 apiKey)"]
        WebView["WebView 独立 partition (豆包 / DOLA / GPT / Muse)"]
        API["HTTP/HTTPS (火山方舟 Ark / OpenAI 兼容 / 视频任务接口)"]
    end

    ProjStore --- ProjFS
    MediaSvc --- MediaFS
    NetFiles --- DPAPI
    Renderer --- WebView
    NetFiles --- API
```

### 2.2 核心工程设计原则

1. **原子文件工程存储 + 兼容迁移**
   - 桌面端由 [main/projectsStore.cjs](main/projectsStore.cjs) 将项目清单与每个工程落盘到 `userData/projects/`（先写临时文件、备份 `.bak`、再 `rename` 原子替换），突破 `localStorage` 5~10 MB 容量限制并消除主线程阻塞。
   - 首次读取新库若为空，自动从旧 `localStorage` 迁移数据；无桌面桥的纯浏览器模式仍无缝回退 `localStorage`。
2. **文档与媒体字节分离（`med://` + `acmedia://`）与未使用素材清理**
   - 画布 JSON 中不存 base64 大图，只保存短引用 `med://<id.ext>`；桌面端由 [main/media.cjs](main/media.cjs) 落盘到 `userData/media/` 并通过自定义 `acmedia://` 协议提供读取。
   - 结合 `AC.Media.collectLiveRefs` 跨当前画布、撤销历史、全部已存项目及「未落卡」清单收集活跃引用，可在「设置 · 数据目录」扫描未引用的孤儿素材并安全移入系统回收站。
3. **增量撤销栈与空间网格索引**
   - [src/core/history.js](src/core/history.js) 采用“每 15 步关键帧 + 中间增量 Delta”压缩存储（保留 120 步），并提供 `collectRefs()` 保护撤销历史中的媒体不被误清理。
   - [src/core/spatialIndex.js](src/core/spatialIndex.js) 在节点数达到 120 以上时自动启用 512px 均匀网格加速 `nodeAt` 与框选 `nodesInRect`，并按原 Z 序返回候选节点。
4. **IPC 安全校验与沙盒隔离**
   - 主进程所有 IPC 统一经 [main/security.cjs](main/security.cjs) 的 `createIpcGuards` 校验发送窗口必须为主画布窗口且来源为本地 `file://` 应用根目录；主窗口与离屏辅助窗口均启用 `sandbox: true`。
5. **密钥安全与显示名解耦**
   - `AC.Accounts` 结合主进程 `safeStorage`（Windows DPAPI）加密落盘 `apiKey`（`enc:` 前缀）；`main/config.cjs` 通过 `app.setName('SanTian Canvas')` 更新软件显示名，同时将 `userData` 钉回 `%APPDATA%\wuxian-huabu` 保护既有数据。

---

## 3. 核心功能全景

1. **项目管理首页（「我的项目」，[projectsHome.js](src/ui/projectsHome.js) + [projects.js](src/core/projects.js)）**
   - 新建项目/文件夹、卡片重命名、移入文件夹、搜索、多选删除，并自动迁移旧单文档 `ac.canvas.v1`。
2. **无限节点画布与交互编辑（`model.js` / `spatialIndex.js` / `renderer.js` / `hit.js` / `commands.js` / `input.js`）**
   - 5 类节点：`note`（便签）、`text`（文本卡 480×281）、`image`（480×270）、`video`（480×270）、`frame`（编组框 900×620）；以及固定 480×270 的**一键识别卡（`recog`）**，按 `---*` 分段解析 `@[角色]` 图片卡和 `001-15秒` 视频分镜卡。
   - 支持 20%~300% 缩放、对齐吸附、贝塞尔连线、左右 `+` 快捷建节点、双击剪线、3D 磁吸倾斜动效、编组整理/一键批量生成、120 步关键帧增量撤销/重做。
3. **视频节点控制条（[videoChrome.js](src/core/videoChrome.js) + [commands.js](src/core/commands.js)）**
   - 播放/暂停、进度条拖拽、悬停竖向音量条与静音、悬停截取「当前帧 / 首帧 / 尾帧」、右上角全屏播放。
4. **三大 AI 生成渠道与统一注册表（`channels.js` / `ai.js` / `doubaoWeb.js` / `museWeb.js` / `src/inject/*`）**
   - **豆包网页（[doubaoWeb.js](src/core/doubaoWeb.js) + [doubaoInject.js](src/inject/doubaoInject.js)）**：ProseMirror 富文本注入、CDP 传参考视频 / 剪贴板粘参考图、ImageX 原图分辨率择优与去水印、多对话分时轮询与分账号抓包。
   - **Muse 网页（[museWeb.js](src/core/museWeb.js) + [museInject.js](src/inject/museInject.js)）**：原生 `textarea` 提交、参考图粘/传、blob 字节读取与文本回复提取。
   - **模型 API（[ai.js](src/core/ai.js)）**：火山方舟 Ark + OpenAI 兼容网关；文生图/图生图；6 种视频任务协议（`ark`、`minimax`、`dashscope`、`kling`、`media`、`ovideo`）并仅在 404/405 时回退防止重复扣费。
   - **渠道适配器注册表（[channels.js](src/core/channels.js)）**：标准化管理生成渠道元数据与适配器，方便扩展 DOLA / GPT / 本地 ComfyUI 等渠道。
5. **生成面板与 `@` 素材引用（[genPanel.js](src/ui/genPanel.js) + [genPanelMention.js](src/ui/genPanelMention.js)）**
   - 支持自适应及 `9:16` / `16:9` / `1:1` / `3:4` / `4:3` / `21:9`（兼容旧 `2:3` / `3:2`）、张数 `1~4`、模型/分辨率/时长联动、`@` 素材引用弹层与 `【参考图N】` 自动编号高亮、35 行展开大编辑窗与编组批量派发。
6. **左侧账号池（[accountPool.js](src/ui/accountPool.js)）与右侧资产管理栏（[assets.js](src/ui/assets.js)）**
   - 豆包 / DOLA / GPT / Muse 独立 `partition` 隔离登录与离屏保活；资产管理按来源筛选、引用统计、双击定位画布与批量下载。
7. **设置中心（[settings.js](src/ui/settings.js) + [prefs.js](src/core/prefs.js)）**
   - 9 个页签：`模型API`、`图片模型`、`视频模型`、`文本模型`、`默认设置`、`数据目录`（含媒体路径迁移、工程存档目录展示与「扫描未引用素材 / 清理到回收站」）、`提示音`（WebAudio 合成）、`软件更新`（GitHub Releases 检测、断点下载、SHA-256 校验与一键启动安装程序）、`关于`（出图说明与快捷键）。

---

## 4. 逐文件代码详解（全项目 52 个文件 + `assets/`）

### 4.1 工程配置、主进程与自动化脚本（18 个）

| 文件 | 行数 | 字节 | 核心职责 |
| :--- | ---: | ---: | :--- |
| [package.json](package.json) | 59 | 1,246 | 项目元数据、`start` / `dev` / `check` / `test` / `pack:asar` / `build:exe` 脚本及 `electron-builder` 配置 |
| [boot.cjs](boot.cjs) | 29 | 1,235 | 启动入口：支持 `SANTIAN_DEV=1` 开发态，否则由 `bootGuard` 拦截调试参数 |
| [bootGuard.cjs](bootGuard.cjs) | 48 | 2,693 | 纯逻辑命令行与 `NODE_OPTIONS` 调试/注入参数检查 |
| [main.cjs](main.cjs) | 97 | 3,777 | 主进程总装入口：组装 `main/*` 各模块并管理生命周期 |
| [main/config.cjs](main/config.cjs) | 130 | 3,970 | 品牌名、`userData` 固定、图标加载、启动日志与配方文件读取 |
| [main/security.cjs](main/security.cjs) | 87 | 2,848 | `isMainSender`、IPC 安全守卫工厂 `createIpcGuards`、访客会话权限加固 |
| [main/projectsStore.cjs](main/projectsStore.cjs) | 180 | 5,508 | 原子文件工程存储（临时文件 + `.bak` + `rename`）及 `desktop:store*` IPC |
| [main/media.cjs](main/media.cjs) | 366 | 13,560 | 媒体落盘、`acmedia://` 协议服务、`scanOrphansInDir` 与 `pruneOrphansInDir` |
| [main/netAndFiles.cjs](main/netAndFiles.cjs) | 312 | 13,150 | 剪贴板、`safeStorage` DPAPI、HTTP 转发、保存/选目录对话框、`envInfo` |
| [main/guestCdp.cjs](main/guestCdp.cjs) | 336 | 14,181 | 账号分区查询、Cookie/无头运行、JS 注入、剪贴板粘图与 CDP `setFileInputFiles` |
| [main/capture.cjs](main/capture.cjs) | 194 | 6,962 | 按账号分格的 CDP 网络抓包、自动超时释放与页销毁切换 |
| [main/updater.cjs](main/updater.cjs) | 373 | 12,812 | GitHub Releases 版本检测、受信任域名/重定向校验、断点下载、SHA-256 校验与安装拉起 |
| [main/window.cjs](main/window.cjs) | 119 | 3,944 | `sandbox: true` 主窗口创建、本地导航守卫、单实例锁与 ACK 握手 |
| [preload.cjs](preload.cjs) | 77 | 6,801 | 通过 `contextBridge` 暴露 `window.desktop`（47 个桌面桥接口） |
| [index.html](index.html) | 58 | 2,208 | 渲染进程页面骨架、长任务探针及 32 个 `<script>` 顺序加载 |
| [scripts/check.cjs](scripts/check.cjs) | 69 | 2,234 | 全库语法检查、`index.html` 脚本存在性校验与遗留水印检查 |
| [scripts/dev.cjs](scripts/dev.cjs) | 28 | 835 | 注入 `SANTIAN_DEV=1` 启动本地 Electron 开发调试 |
| [scripts/pack-asar.cjs](scripts/pack-asar.cjs) | 118 | 3,671 | 纯 Node ASAR 打包与逐字节校验器，输出至 `dist/app.asar` |

### 4.2 样式与前端总装层（2 个）

| 文件 | 行数 | 字节 | 核心职责 |
| :--- | ---: | ---: | :--- |
| [styles/app.css](styles/app.css) | 1,221 | 77,730 | 全局暗色主题 CSS 变量、画布/浮层/首页/双侧栏/设置页完整样式 |
| [src/app.js](src/app.js) | 531 | 28,643 | Canvas `Renderer` 主循环、单帧异常容错、DOM 装配、`seed` 与启动开档容错 |

### 4.3 核心引擎层 `src/core/` 与注入脚本 `src/inject/`（22 个，按加载顺序）

| 序号 | 文件 | 行数 | 核心职责 |
| :---: | :--- | ---: | :--- |
| 1 | [src/core/util.js](src/core/util.js) | 927 | 基础工具、启动打点、几何/换行、字节级 LRU 缓存与后台缩略图队列 |
| 2 | [src/core/recipe.js](src/core/recipe.js) | 192 | 网页自动化配方校验、合并与持久化 |
| 3 | [src/core/media.js](src/core/media.js) | 525 | `med://` 媒体引用抽象层（桌面文件 / IndexedDB）及 `collectLiveRefs` |
| 4 | [src/core/camera.js](src/core/camera.js) | 151 | 视口坐标变换、`zoomBase` 换算与 `20%~300%` 缩放限制 |
| 5 | [src/core/prefs.js](src/core/prefs.js) | 121 | 跨工程全局偏好与 WebAudio 提示音实时合成 |
| 6 | [src/core/model.js](src/core/model.js) | 635 | 节点/连线/编组数据模型、`Doc`（含 `_ver`/`bump()`）与 `Selection` |
| 7 | [src/core/spatialIndex.js](src/core/spatialIndex.js) | 106 | 512px 均匀网格空间索引，大画布（>=120 节点）加速命中与框选 |
| 8 | [src/core/videoChrome.js](src/core/videoChrome.js) | 264 | 视频节点底部自绘控制条与音量/截图弹出面板几何计算 |
| 9 | [src/core/history.js](src/core/history.js) | 237 | 120 步关键帧 + 增量 Delta 撤销/重做栈与 `collectRefs` 引用收集 |
| 10 | [src/core/storage.js](src/core/storage.js) | 353 | 桌面原子文件持久化 + `localStorage` 迁移与浏览器降级、工程/PNG 导出 |
| 11 | [src/core/projects.js](src/core/projects.js) | 266 | 多项目与文件夹账本管理（桌面文件存储 + 旧工程 `ac.canvas.v1` 迁移） |
| 12 | [src/core/renderer.js](src/core/renderer.js) | 2,127 | 全画布 2D 绘制引擎（节点、媒体、状态骨架、连线、编组与 3D 倾斜） |
| 13 | [src/core/hit.js](src/core/hit.js) | 537 | 基于空间索引的屏幕/世界坐标精确命中测试（角、端口、连线、编组、控制条） |
| 14 | [src/core/commands.js](src/core/commands.js) | 1,337 | 画布编辑命令集、一键识别切分、视频操作、吸附对齐、编组整理与连线 |
| 15 | [src/core/ai.js](src/core/ai.js) | 1,923 | 平台定义、并发闸、图文生图、6 种视频任务协议与 DPAPI `AC.Accounts` |
| 16 | [src/core/webChannelBase.js](src/core/webChannelBase.js) | 58 | 网页渠道公共底座：`buildInjectScript`、`evalPartIsolated` 与 `getDesktop` |
| 17 | [src/inject/doubaoInject.js](src/inject/doubaoInject.js) | 3,710 | 豆包网页页面侧纯注入函数集、`PARTS` 与配方选择器读取 |
| 18 | [src/core/doubaoWeb.js](src/core/doubaoWeb.js) | 3,504 | 豆包网页宿主调度、多对话分时轮询、抓包认领与图片/视频落盘 |
| 19 | [src/inject/museInject.js](src/inject/museInject.js) | 1,529 | Muse 网页页面侧纯注入函数集、`PARTS` 与配方默认值 |
| 20 | [src/core/museWeb.js](src/core/museWeb.js) | 1,724 | Muse 网页宿主调度、并发队列、参考图/视频提交与右键回传 |
| 21 | [src/core/channels.js](src/core/channels.js) | 85 | 统一 AI 渠道适配器注册表 `AC.Channels`（预注册 `doubao` / `api` / `muse`） |
| 22 | [src/core/input.js](src/core/input.js) | 856 | 统一鼠标/指针/滚轮/键盘/粘贴/拖放交互状态机（已接入 `hit.nodesInRect`） |

### 4.4 UI 界面层 `src/ui/`（9 个，按加载顺序）

| 序号 | 文件 | 行数 | 核心职责 |
| :---: | :--- | ---: | :--- |
| 1 | [src/ui/contextMenu.js](src/ui/contextMenu.js) | 292 | 节点、多选、空白处与连线场景的动态右键菜单 |
| 2 | [src/ui/chrome.js](src/ui/chrome.js) | 465 | 顶栏、右下角 HUD、空画布引导、Toast 与画布内联文本编辑浮层 |
| 3 | [src/ui/genPanelMention.js](src/ui/genPanelMention.js) | 407 | `@` 素材引用解析、`【参考图N】` 编号维护与引用弹层交互 `AC.GenMention` |
| 4 | [src/ui/genPanel.js](src/ui/genPanel.js) | 3,400 | 节点生成面板（基于 `AC.Channels` 与 `AC.GenMention`）、展开窗与派发调度 |
| 5 | [src/ui/groupBar.js](src/ui/groupBar.js) | 85 | 选中编组框上方悬浮操作条（整理 / 一键生成） |
| 6 | [src/ui/accountPool.js](src/ui/accountPool.js) | 1,840 | 左侧网页账号池侧栏、独立 WebView 登录抽屉、离屏寄养与开发标定入口 |
| 7 | [src/ui/assets.js](src/ui/assets.js) | 416 | 右侧资产管理栏：来源筛选、引用统计、双击定位与批量导出 |
| 8 | [src/ui/projectsHome.js](src/ui/projectsHome.js) | 337 | 「我的项目」首页网格视图、文件夹导航、搜索、重命名与多选管理 |
| 9 | [src/ui/settings.js](src/ui/settings.js) | 1,300 | 8 页签设置弹窗，含工程存档目录展示与未引用媒体扫描/清理操作 |

### 4.5 自动化测试与静态资源

- **[tests/smoke.test.cjs](tests/smoke.test.cjs)**（494 行）：零依赖 Node 冒烟与单元测试集（覆盖 `bootGuard`、`main/security`、`main/projectsStore`、`main/media` 孤儿扫描清理、`AC.History`、`AC.SpatialIndex`、`AC.Storage` + `AC.Projects`、`AC.Media.collectLiveRefs`、`AC.Channels`、`AC.Inject.*` 隔离作用域与 `AC.GenMention`）。
- **[assets/icon.png](assets/icon.png)**（99,873 字节）与 **[assets/icon.ico](assets/icon.ico)**（112,812 字节）：应用窗口图标与 Windows 可执行文件图标。

---

## 5. 二次开发与工程命令

```bash
# 1. 安装开发依赖（首次运行）
npm.cmd install

# 2. 启动开发模式（自动设置 SANTIAN_DEV=1 放行调试）
npm.cmd run dev

# 3. 运行语法、脚本引用与水印检查
npm.cmd run check

# 4. 运行自动化单元测试与冒烟测试
npm.cmd test

# 5. 打包并校验 dist/app.asar（可直接替换绿色版 resources/app.asar）
npm.cmd run pack:asar

# 6. 构建 Windows NSIS .exe 安装包（输出至 dist-release/）
npm.cmd run build:exe
```

### 常见二开注意点
- **PowerShell 执行策略**：若本机禁用 `npm.ps1`，在 PowerShell 中请使用 `npm.cmd` 或直接运行 `node scripts/...` / `node tests/...`。
- **保持 `<script>` 加载顺序**：前端通过 `window.AC` 挂载，新增模块需按依赖顺序加入 [index.html](index.html)。
- **保持 `package.json` 的 `name`**：`"wuxian-huabu"` 与 `%APPDATA%\wuxian-huabu` 数据目录绑定，请勿修改。
