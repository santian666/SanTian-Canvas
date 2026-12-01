'use strict';

const { app, BrowserWindow, ipcMain, clipboard, shell, session, webContents, protocol, net, dialog, nativeImage, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

/* ⚠ 2026-11-07 T1：下面这四个开发开关一律要"测试台真在这台机器上"才算数。
   以前它们只看命令行 —— 而客户机上那份 app.asar 里 main.cjs 整份都在，谁都能敲
   `ManGoo.exe --selftest`：过去那样一来授权闸不拦、还跑一趟自测往 %TEMP% 写报告（我今天在试打包出来的包里
   亲眼看着它 total=126 跑完了）。tests/ 这一版起不进包，所以拿它当"这是开发机"的证据，开发上一切照旧、包里全哑。 */
const __测试台在 = (function () {
  try {
    return fs.existsSync(path.join(__dirname, 'tests', 'interaction.js'));
  } catch (e) { return false; }
})();
const SELFTEST = __测试台在 && process.argv.includes('--selftest');
/* 压测模式：极端规模的那套数字（500 张 2K 图 + 300 段 1080p 视频 + 5000 条线）落到 %TEMP%/ac-perf.json。
   浏览器页在后台会被限流，异步补图档根本推不动、量出来的是假数字，所以压测只在桌面版跑。 */
const PERF = __测试台在 && process.argv.includes('--perf');
/* 豆包参考视频「探针」（--douprobe，2026-11-05 他点的 B 方案）：只量三件事 —— 那一页有没有收视频的框、
   CDP 交不交得进去、页上认不认。生成链路一行都不碰，细节写在 douProbe.cjs 文件头。
   --douprobe=D:\一段.mp4 指定要交的那段（不给就从素材库里挑最小的一枚）；--douprobe-手点=秒 改人工档时长。 */
const PROBE = __测试台在 && process.argv.some((a) => a.startsWith('--douprobe'));
const PROBE_MP4 = (function () {
  const a = process.argv.find((x) => x.startsWith('--douprobe='));
  if (!a) return '';
  const p = path.resolve(a.slice(11));
  try { return fs.statSync(p).isFile() ? p : ''; } catch (e) { return ''; }
})();
const PROBE_手点 = Math.min(300, Math.max(10, +( (process.argv.find((a) => a.startsWith('--douprobe-手点=')) || '').split('=')[1] || 60 ) || 60));
/* 压测参数：--perf-opt={big:0,frames:40} 原样交给 window.acPerf(...)。
   只认这一串里能出现的字符，别的直接不收（这是拼进 executeJavaScript 的，不能让人乱塞代码）。 */
const PERF_OPT_RAW = (process.argv.find((a) => a.startsWith('--perf-opt=')) || '').slice(11);
const PERF_OPT = /^[\w:,.\s{}=[\]'=-]*$/.test(PERF_OPT_RAW) ? PERF_OPT_RAW : '';
/* Windows 会自己算"这扇窗口被别的内容挡住了没有"，一旦判成挡住就当它看不见 → 一帧都不再出。
   自测那一开窗口是在后面的（尤其他软件正开着的时候），于是面板量出来全是 0 高、整趟半路抛错
   —— 2026-10-24 23:09 那次 8 条红就是这么来的，不是代码坏了。`backgroundThrottling:false` 管的是
   "后台限流"，管不了这个原生遮挡判定，得单独把这个特性关掉。只对自测生效，平时和压测一律不动。 */
if (SELFTEST || PROBE) app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
const DOUBAO_HOST = 'https://www.doubao.com';

/* ---------------- 软件名 / 图标（他 2026-10-25 定：ManGoo，图标用他给的那张） ----------------
   ⚠ package.json 里那个 `name: "wuxian-huabu"` 故意不改：Electron 拿 app.getName() 当
   userData 的文件夹名（%APPDATA%\wuxian-huabu），一改，他现有的工程、素材、授权账本当场"看不见了"
   —— 那不是丢数据，是没人找得回来。界面上看得见的名字一律走下面这一行，出包时 exe 也叫 ManGoo。
   图标那两份由 iconBuild.cjs 从他给的 jpg 打出来（256 的 png + 四档 ico），别手改。 */
const APP_NAME = 'SanTian Canvas';
/* 显示名与数据目录分开：app.setName('ManGoo') 让任务管理器/系统弹窗显示 ManGoo，
   但 userData 必须钉回旧目录 `%APPDATA%\wuxian-huabu` —— 那是他现有工程、素材、账号、
   授权账本真正待着的地方，改名/换目录等于让它们"消失"。
   ⚠ `--user-data-dir`（自测/压测/临时 profile）优先：传了自定义目录就保留它，不要钉回旧目录。 */
const 旧数据目录 = path.join(app.getPath('appData'), 'wuxian-huabu');
const 启动数据目录 = app.getPath('userData');
try {
  app.setName(APP_NAME);
  const 保留数据目录 = path.resolve(启动数据目录).toLowerCase() !== path.resolve(旧数据目录).toLowerCase()
    ? 启动数据目录 : 旧数据目录;
  app.setPath('userData', 保留数据目录);
  app.setPath('sessionData', 保留数据目录);
} catch (e) { /* 只是显示名/缓存目录，失败也不能把软件挡在启动之外 */ }
/* 图标 APP_ICON 在 boot() 那一段之后建（要往启动日志里写一句"图标读不到"，得等 BOOT_LOG 就绪）。 */

/* 配方（T5-B）：页面知识（选择器/判定规则）落在这儿；页面启动时问一次，问不到就用自带的兜底。
   ⚠ 这个文件只是**数据**，不含密钥、也不参与任何授权判定。 */
const 配方文件 = path.join(app.getPath('userData'), 'ac-recipe.json');
function 读配方文件() {
  try {
    const j = JSON.parse(fs.readFileSync(配方文件, 'utf8'));
    return (j && j.数据) ? j : null;
  } catch (e) { return null; }
}


/* electron.exe 是 GUI 子系统：从别处拉起来时 stdout 整个丢掉，桌面版出问题连一行都看不到。
   所以主进程只把"出错"和自检结论写进临时文件，平时一个字都不写。 */
const BOOT_LOG = path.join(require('os').tmpdir(), 'ac-boot.log');   // 审计 B14：以前写死 '\\'，非 Windows 上变成一个带反斜杠的怪文件名，还把异常吞了
function boot(msg) {
  try {
    /* 这文件只写"出错 / 慢启动"，一年也写不了几行；真到爆量的那一天砍掉旧的一半，别把它撑成几十兆 */
    if (fs.existsSync(BOOT_LOG) && fs.statSync(BOOT_LOG).size > 256 * 1024) {
      const keep = fs.readFileSync(BOOT_LOG, 'utf8').split('\n').slice(-200).join('\n');
      fs.writeFileSync(BOOT_LOG, keep);
    }
    fs.appendFileSync(BOOT_LOG, new Date().toISOString() + ' ' + msg + '\n');
  } catch (e) { void e; }
}
/* 软件图标（他给的那张 → iconBuild.cjs 打的 assets/icon.png）。
   2026-10-25 量过：出包以后这条路径落在 app.asar 里面，nativeImage 照样读得开
   （探针：包里的 assets/icon.png 按路径读出来 256×256，跟按字节读一模一样）—— 所以直接给路径。
   为什么给 .png 不给 .ico：走 nativeImage 这条路时 .ico 只会被解成最大那一档（量过：
   哪怕文件里只留 16 那档，getSize() 也报 256×256），多档的便宜占不到，不如两平台同一份 png。
   .ico 那份照样留着，但它服务的是 exe 和快捷方式（#321 出包时挂文件图标靠那一份）。
   ⚠ 兜住"读出来是空图"：图标只是装饰，缺它绝不能把软件挡在启动之外（「可以慢，但必须看得见首页」）。 */
let APP_ICON = null;
try {
  const 图标文件 = path.join(__dirname, 'assets', 'icon.png');
  APP_ICON = nativeImage.createFromPath(图标文件);
  if (APP_ICON.isEmpty()) APP_ICON = null;
} catch (e) { boot('ICON 读不到 ' + String((e && e.message) || e)); }

/* 主进程这一侧的启动时间线：先攒在内存，只有启动真慢才随 BOOT 那行一起落盘（平时日志一个字不多写）。
   渲染进程的 performance.now() 是从"文档开始加载"算的，看不到进程起、建窗那一段，两边对齐才分得清钱花在哪。 */
const MAIN_BT = [
  { n: '进程起点', t: Math.round(Date.now() - process.uptime() * 1000) },
  { n: '主进程脚本', t: Date.now() }
];
function mmark(n) { MAIN_BT.push({ n: n, t: Date.now() }); }
process.on('uncaughtException', (e) => boot('UNCAUGHT ' + ((e && (e.stack || e.message)) || e)));
process.on('unhandledRejection', (e) => boot('REJECT ' + String((e && (e.stack || e.message)) || e)));

/* 本地媒体：豆包给的是会过期的点播链接，落成本地文件才能离线看、重载还在。
   用自定义协议而不是 file://：file:// 的视频画到 canvas 上会被判跨域污染。 */
const MEDIA_DIR_DEFAULT = path.join(app.getPath('userData'), 'media');
let MEDIA_DIR = MEDIA_DIR_DEFAULT;

/* 「工程素材存储路径」换到别的盘之后，下一次开机怎么找得回来？靠 userData 里这一个锚点文件 ——
   它自己不搬（搬走了就没人知道上一次换到了哪儿）。坏掉 / 没换过就用默认那一个。 */
const STORE_CONF = path.join(app.getPath('userData'), 'ac-storage.json');
let mediaAnchorError = '';       // 这个锚点坏掉的原因（体检 + 启动日志都要看得见，审计 B13）
function readMediaDir() {
  let raw = null;
  try { raw = fs.readFileSync(STORE_CONF, 'utf8'); } catch (e) { return; }   // 没有这个文件 = 没换过目录，正常
  let v = null;
  try {
    v = JSON.parse(raw).mediaDir;
  } catch (e) {
    /* 半份 / 撕裂：先把原文留一份底，再退回默认目录。
       以前这里一声不吭 —— 结果就是"素材目录突然回到默认那个"，整批 acmedia:// 地址读不到，
       用户看到的是一画布的图没了，而真正坏的是这一行小 JSON。 */
    try { fs.writeFileSync(STORE_CONF + '.corrupt', raw); } catch (e2) { void e2; }
    mediaAnchorError = '素材目录锚点解析不了（原件已留到 ' + path.basename(STORE_CONF) + '.corrupt）：' + String((e && e.message) || e);
    boot('MEDIA-ANCHOR ' + mediaAnchorError);
    return;
  }
  if (typeof v === 'string' && path.isAbsolute(v) && v.length > 3) MEDIA_DIR = v;
  else {
    mediaAnchorError = '素材目录锚点里的 mediaDir 不像绝对路径：' + String(v).slice(0, 80);
    boot('MEDIA-ANCHOR ' + mediaAnchorError);
  }
}
function writeMediaDir(dir) {
  if (!dir || dir === MEDIA_DIR_DEFAULT) {
    /* 改回默认 = 把这笔账销掉。文件本来就不在（没换过）算成；在却删不掉就得喊出来 ——
       留着它，下次开机又会偷偷跑回那个自定义文件夹，界面上显示的却明明是默认那个。 */
    try { fs.unlinkSync(STORE_CONF); } catch (e) { if (fs.existsSync(STORE_CONF)) throw e; }
    mediaAnchorError = '';
    return;
  }
  /* 先写临时文件再改名：这一份是"自定义素材目录在哪"唯一的凭据，崩在半路留下半份 JSON，
     下次开机就退回默认目录，整套 acmedia:// 地址当场读不到（审计 B13）。 */
  const tmp = STORE_CONF + '.tmp';
  fs.mkdirSync(path.dirname(STORE_CONF), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify({ mediaDir: dir }));
  fs.renameSync(tmp, STORE_CONF);
  mediaAnchorError = '';
}
protocol.registerSchemesAsPrivileged([{
  scheme: 'acmedia',
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true }
}]);

/* 每个豆包账号一个独立 partition，登录态互不干扰 */
function accountPartition(id) {
  return 'persist:doubao-' + String(id || 'default').replace(/[^a-z0-9_-]/gi, '');
}

/* 第三方页面（豆包）里任何下载一律拦掉：它右上角那个「下载电脑版」点了就会弹
   Windows 保存对话框，而且藏在我们的窗口后面关不掉 —— 更不能让它顺手落一个 .exe。
   只作用于账号分区（webview / 后台窗口），我们自己那条 <a download> 导出照常。 */
function hardenGuestSession(ses) {
  if (!ses || ses.__guestHard) return;
  ses.__guestHard = true;
  ses.on('will-download', (event) => { event.preventDefault(); });
  /* 第三方页（豆包那一扇）开口要权限，一律拦（审计 E）。
     只留三样：fullscreen（看视频）、剪贴板"写"（页里的复制按钮）、media（豆包语音/相机那条口 ——
     拦了会当场不好用，你要连这个也不给，跟我说一句就把它去掉）。
     参考图那条链不经这里：那是主进程写系统剪贴板 + wc.paste()，不是页面读剪贴板。 */
  const GUEST_OK = { fullscreen: 1, 'clipboard-sanitized-write': 1, media: 1 };
  try {
    ses.setPermissionRequestHandler((wc, permission, cb, details) => {
      if (!GUEST_OK[permission]) {
        boot('GUEST-PERM-DENY ' + permission + ' ' + String((details && details.requestingUrl) || '').slice(0, 120));
        cb(false);
        return;
      }
      cb(true);
    });
    ses.setPermissionCheckHandler((wc, permission) => !!GUEST_OK[permission]);
  } catch (e) { boot('PERM-HANDLER-FAIL ' + String((e && e.message) || e)); }
}

app.on('web-contents-created', (event, wc) => {
  try {
    if (wc.session && wc.session !== session.defaultSession) {
      hardenGuestSession(wc.session);
      /* 不拦弹窗（抖音/飞书一键登录要走第三方窗口），但装客户端的跳转一律掐掉 */
      wc.on('will-navigate', (e, url) => {
        if (/installer|\.exe(\?|$)|ugapk|apk\.cn|down\.load/i.test(String(url))) e.preventDefault();
      });
    }
  } catch (e) { void e; }
});

function mainWindows() {
  /* ⚠ 只算我们自己那扇画布窗口：主进程还有几扇"看不见的帮手"（runInAccount 那种 offscreen:true 的
     无头窗口、后台核对水印的窗口）。对它们调 show() 会把 Chromium 那句
     "No content under offscreen mode" 直接摆到屏幕上（离屏窗口没人推画面）—— 2026-10-20 就是这么
     让他的软件"点开是一句英文、打不开"的。 */
  return BrowserWindow.getAllWindows().filter((w) => w.__acMain && !w.isDestroyed());
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#0a0a0a',
    autoHideMenuBar: true,
    title: APP_NAME,
    icon: APP_ICON,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true,
      /* 自测那一趟：窗口被别的应用挡住时 Chromium 会把定时器钳到约一分钟一档，
         整套 await 的 setTimeout 全在爬，看起来像"卡死"（2026-10-15 三趟都白等）。
         只在 --selftest 下关掉，用户日常那份不动。 */
      backgroundThrottling: !(SELFTEST || PERF || PROBE),
      /* #397（用户 2026-11-08 点名）：客户包里账号抽屉那一排标定入口整块去掉，测试包照旧。
         页面自己看不到 tests/ 在不在，所以主进程用这把尺递一个串给 preload ——
         ⚠ 判据必须是「测试台在这台机器上有没有」（跟 #386 那条同一口径），不是命令行开关：
            客户那份包里 main.cjs 整份都在，任何看 argv 的口子都等于送出一条后门。 */
      additionalArguments: ['--ac-dev=' + (__测试台在 ? '1' : '0')]
    }
  });
  /* 自测 / 压测要带上那两套测试脚本，平时启动一行都不解析（index.html 认这个 query） */
  /* --page=index-diag.html：量启动时用的"每个脚本都打点"的那份副本（只认 indexxxx.html 这种名字） */
  const pageArg = (process.argv.find((a) => a.startsWith('--page=')) || '').slice(7);
  /* 只认这几个文件名（不能让人拿 --page= 塞别的路径进来）。
     ⚠ 没授权时**不许用 --page=index.html 绕过激活页**（他定的"完全拦在激活页"）——
     以前这一句是 `!pageArg && …`，等于随便加个参数就能进画布。自测/压测那两开例外（它们要停在 index 上跑测试）。 */
  let pageFile = /^index[\w-]*\.html$/.test(pageArg) ? pageArg : 'index.html';
  mmark('建好窗口');
  win.loadFile(path.join(__dirname, pageFile),
    /* ac=test 那个查询串只让测试页自己加载 tests/interaction.js —— 客户包里根本没有 tests/，
       所以这一句也要跟着测试台走（⚠ 别拿 免拦 当条件：探针那一开 免拦 也算，但它从来不要测试页，
       带上 ac=test 会让画布那 740 条在探针窗里跑起来）。 */
    ((SELFTEST || PERF) && __测试台在) ? { query: { ac: 'test' } } : undefined);
  win.__acMain = true;
  /* 审计 E：这扇画布窗口带着整套桌面桥（preload 的 window.desktop），只该待在 file:// 上自己那份页面 ——
     被任何东西导航到远端，那个远端页就拿到 bridge 了。
     账号管理器那颗「弹出窗口」开的是**另外的窗**（没有 preload），不受这里影响。 */
  win.webContents.on('will-navigate', (e, url) => {
    const u = String(url || '');
    if (/^about:blank/i.test(u)) return;
    const mine = pathToFileURL(__dirname).toString();
    if (/^file:/i.test(u) && u.indexOf(mine.replace(/\/+$/, '')) === 0) return;
    e.preventDefault();
    boot('MAIN-NAV-DENY ' + u.slice(0, 140));
  });
  /* 画布窗口关完 = 软件该退。不能只靠 window-all-closed：那一句要等**所有**窗口关完才响，
     而主进程还有几扇看不见的帮手窗（runInAccount 那种 offscreen 窗）—— 它们之中只要有一扇没关掉，
     进程就留在后台：一扇窗都没有、点图标又被这一开的单实例锁接走，看着就是"软件打不开"。
     自测 / 压测那一开不动它：它们自己会出报告再退。 */
  win.on('closed', () => {
    if (SELFTEST || PERF || PROBE) return;
    if (!mainWindows().length) app.quit();
  });
  return win;
}

/* ---------------- 主进程能力：渲染进程没有权限的那些 ---------------- */

ipcMain.handle('desktop:readClipboardImage', () => {
  const img = clipboard.readImage();
  if (img.isEmpty()) return null;
  return img.toDataURL();
});

ipcMain.handle('desktop:hasClipboardText', () => !!clipboard.readText().trim());

/* 配方（T5-B）：页面启动时问一次。没有就回 null —— 页面据此用内置那份，绝不因为这条把人挡在门外 */
ipcMain.handle('desktop:recipe', () => 读配方文件());

ipcMain.handle('desktop:readClipboardText', () => clipboard.readText());

/* 接口密钥不落明文（审计 E）：Windows 上 safeStorage 走系统的 DPAPI —— 同一台机器 + 同一个登录用户才解得开，
   所以工程/账号库被拷到别人手里也读不出密钥。做成**同步** IPC 是因为账号库的读写本来就是同步的
   （设置里填完一下就 save）：异步会留一道"关窗前那一次没加密就落盘"的缝。
   这台机器给不了加密（比如没有钥匙环的 Linux）就**如实降级**成明文并把原因带回去 ——
   宁可降级，也绝不让密钥凭空丢掉。 */
ipcMain.on('desktop:secret', (event, msg) => {
  const op = msg && msg.op === 'dec' ? 'dec' : (msg && msg.op === 'enc' ? 'enc' : '');
  const text = String((msg && msg.text) || '');
  if (!op) { event.returnValue = { ok: false, why: '只认 enc / dec' }; return; }
  let av = false;
  try { av = !!(safeStorage && safeStorage.isEncryptionAvailable()); } catch (e) { av = false; }
  if (!av) { event.returnValue = { ok: false, plain: true, why: '这台机器的系统钥匙环用不了' }; return; }
  try {
    event.returnValue = op === 'enc'
      ? { ok: true, data: safeStorage.encryptString(text).toString('base64') }
      : { ok: true, text: safeStorage.decryptString(Buffer.from(text, 'base64')) };
  } catch (err) {
    event.returnValue = { ok: false, why: String((err && err.message) || err) };
  }
});

/** 出图请求走主进程（没有 CORS 限制）。
    ⚠ 一律带超时（审计 B10）：裸 fetch 在服务商挂住 / 半开连接上可以永远不回话，
    渲染进程那一头的看门狗放开之后，这条连接还占着 —— 一边是 socket 越攒越多，
    一边是那一单其实已经在接口那边扣了费，谁也不知道。到点就断，并把"是超时不是没扣费"说清楚。 */
const HTTP_MS = { post: 240000, get: 30000, bytes: 60000 };
function abortAfter(ms) {
  const n = Math.max(1000, +ms || 0) || HTTP_MS.post;
  try { return { signal: AbortSignal.timeout(n), ms: n }; } catch (e) { return { signal: undefined, ms: n }; }
}
function whyFailed(err, ms) {
  const name = String((err && err.name) || ''), msg = String((err && err.message) || err);
  if (name === 'TimeoutError' || /timeout|timed out/i.test(name + msg)) return '等不到回音（' + Math.round(ms / 1000) + ' 秒超时：这一发可能已经计费，先去服务商后台看一眼再重发）';
  return msg;
}

ipcMain.handle('desktop:httpPost', async (event, url, headers, body, timeoutMs) => {
  const sig = abortAfter(timeoutMs || HTTP_MS.post);
  try {
    const res = await fetch(url, { method: 'POST', headers, body, signal: sig.signal });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  } catch (err) {
    return { ok: false, status: 0, text: whyFailed(err, sig.ms), timeout: sig.signal ? sig.signal.aborted === true : false };
  }
});

/** 方舟视频任务要轮询状态，那是 GET */
ipcMain.handle('desktop:httpGet', async (event, url, headers, timeoutMs) => {
  const sig = abortAfter(timeoutMs || HTTP_MS.get);
  try {
    const res = await fetch(url, { method: 'GET', headers: headers || {}, signal: sig.signal });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  } catch (err) {
    return { ok: false, status: 0, text: whyFailed(err, sig.ms), timeout: sig.signal ? sig.signal.aborted === true : false };
  }
});

/** 把远端图片字节抓回来转 dataURL，绕开网页里的跨域限制 */
ipcMain.handle('desktop:fetchAsDataUrl', async (event, url, opts) => {
  const sig = abortAfter((opts && opts.timeoutMs) || HTTP_MS.bytes);
  try {
    const init = { signal: sig.signal };
    if (opts && opts.referer) init.headers = { Referer: opts.referer, Accept: 'image/avif,image/webp,image/*,*/*' };
    const res = await fetch(url, init);
    if (!res.ok) return { error: 'HTTP ' + res.status };
    const buf = Buffer.from(await res.arrayBuffer());
    const type = (res.headers.get('content-type') || 'image/png').split(';')[0];
    /* ⚠ 0 字节也要当失败（审计 B11）：以前照样拼出一条 'data:image/png;base64,'，那是"有地址、没字节"，
       后面每一关看它都是 truthy 就放行 —— 卡片画出来是坏图，像素闸那边 0×0 又只算"不知道"。 */
    if (!buf.length) return { error: '抓回来是 0 字节（' + (type || '未知类型') + '：那一页不给这个地址）' };
    return { src: 'data:' + type + ';base64,' + buf.toString('base64'), size: buf.length, type: type };
  } catch (err) {
    return { error: whyFailed(err, sig.ms) };
  }
});

/** 主进程取远端字节。net.fetch 会带上 Origin 头，豆包 CDN 有时因此直接 403
    （真机就是这样：结果图落不了文件，只能退回几 MB 的 dataURL 走内存），
    所以失败再用普通 fetch 试一次 —— 主进程发请求没有 CORS 限制，两条都不行才叫抓不到。 */
async function fetchBytes(url, headers) {
  const h = Object.assign({ Referer: DOUBAO_HOST + '/', Accept: '*/*' }, headers || {});
  let why = '';
  try {
    const res = await net.fetch(url, { headers: h });
    if (res.ok) return { buf: Buffer.from(await res.arrayBuffer()), type: res.headers.get('content-type') || '' };
    why = 'HTTP ' + res.status;
  } catch (err) { why = String((err && err.message) || err); }
  try {
    const res = await fetch(url, { headers: h });
    if (!res.ok) return { error: why || ('HTTP ' + res.status) };
    return { buf: Buffer.from(await res.arrayBuffer()), type: res.headers.get('content-type') || '' };
  } catch (err) {
    return { error: (why ? why + '；' : '') + String((err && err.message) || err) };
  }
}

/* 把远端视频存进 userData/media，返回 acmedia:// 地址：离线可看、重载还在 */
ipcMain.handle('desktop:saveMedia', async (event, url, ext, headers) => {
  try {
    if (!/^https?:/i.test(String(url || ''))) return { error: '地址不合法' };
    /* headers：OpenAI 那一套视频口的成片是"带密钥才能下的字节流"（/v1/videos/{号}/content），
       没有公开地址可下；渲染进程 fetch 会被跨域挡，所以密钥由这里带下去 —— 只发到用户自己填的那个地址。 */
    const got = await fetchBytes(url, headers);
    if (got.error) return { error: got.error };
    const buf = got.buf;
    if (!buf.length) return { error: '下载回来是空的' };
    if (buf.length > 300 * 1024 * 1024) return { error: '视频超过 300MB，不存本地' };
    const kind = got.type;
    /* 扩展名是渲染进程传进来的，只收 [a-z0-9]{1,6}：别的（带 ../ 或斜杠的）一律不按它拼名，
       改按真类型猜（审计 E —— 拼出 "../x" 就能把文件写到素材目录外面） */
    const safeExt = /^[a-z0-9]{1,6}$/i.test(String(ext || '')) ? String(ext).toLowerCase()
      : (kind.indexOf('mp4') >= 0 ? 'mp4' : 'webm');
    const name = 'm' + Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex') +
      '.' + safeExt;
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
    fs.writeFileSync(path.join(MEDIA_DIR, name), buf);
    return { src: 'acmedia://media/' + name, size: buf.length, type: kind, file: path.join(MEDIA_DIR, name) };
  } catch (err) {
    return { error: String((err && err.message) || err) };
  }
});

/* 右键节点「导出图片 / 导出视频」要拿到字节。
   远端地址在渲染进程 fetch 会被 CORS 挡，所以由主进程取；本地文件直接读。 */
function localMediaFile(src) {
  const name = path.basename(new URL(src).pathname);
  if (!/^[\w.-]+\.(mp4|webm|mov|m4v|mkv|png|jpe?g|webp|gif|avif)$/i.test(name)) return null;
  return path.join(MEDIA_DIR, name);
}

async function nodeMediaBytes(src) {
  const s = String(src || '');
  if (/^acmedia:\/\//i.test(s)) {
    const file = localMediaFile(s);
    if (!file) throw new Error('本地媒体文件名不合法');
    return fs.readFileSync(file);
  }
  if (/^data:/i.test(s)) {
    const i = s.indexOf(',');
    if (i < 0 || !/;base64$/i.test(s.slice(0, i))) throw new Error('不是 base64 数据');
    return Buffer.from(s.slice(i + 1), 'base64');
  }
  if (/^https?:\/\//i.test(s)) {
    const got = await fetchBytes(s);
    if (got.error) throw new Error(got.error);
    return got.buf;
  }
  throw new Error('无法识别的媒体地址');
}

ipcMain.handle('desktop:saveFile', async (event, name, src) => {
  try {
    const win = BrowserWindow.fromWebContents(event.sender);
    const safe = path.basename(String(name || 'media'));
    const ext = path.extname(safe).replace('.', '');
    const opts = {
      title: '导出到本地文件',
      defaultPath: path.join(app.getPath('downloads'), safe)
    };
    if (ext) opts.filters = [{ name: ext.toUpperCase(), extensions: [ext] }, { name: '所有文件', extensions: ['*'] }];
    const { canceled, filePath } = await dialog.showSaveDialog(win, opts);
    if (canceled || !filePath) return { canceled: true };
    const buf = await nodeMediaBytes(src);
    if (!buf.length) return { error: '内容为空' };
    fs.writeFileSync(filePath, buf);
    return { path: filePath, size: buf.length };
  } catch (err) {
    return { error: String((err && err.message) || err) };
  }
});

const MIME_OF = {
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif'
};
/* MIME_OF 是「扩展名 → 类型」，下面 saveImage 拿到的是**类型**要反查扩展名，得用这张反表。
   以前直接写 MIME_OF[子类型]（比如 'png'），取回来的是整串 'image/png' —— 拼出来的文件名成了
   「i123.image/png」，写盘必然 ENOENT，图只能退回几 MB 的 dataURL 走内存和文档
   （2026-10-20 他那份 豆包回传链路.json 里「没能存成本地文件：ENOENT …media\imvgikwl4-00b8db.image\png」
   就是这一条；#189/#192 最怕的就是文档里再塞满 base64）。 */
const EXT_OF = {};
Object.keys(MIME_OF).forEach(function (e) { if (!EXT_OF[MIME_OF[e]]) EXT_OF[MIME_OF[e]] = e; });
function extOfMime(mime) { return EXT_OF[String(mime || '').toLowerCase()] || ''; }

/* 生成的图也落文件：几 MB 的 dataURL 塞进文档里，光是自动保存就要阻塞 70ms（实测） */
ipcMain.handle('desktop:saveImage', async (event, src, mimeHint) => {
  try {
    const s = String(src || '');
    let buf, ext = extOfMime(mimeHint);
    if (/^data:/i.test(s)) {
      const i = s.indexOf(',');
      const mime = (s.slice(0, i).split(';')[0] || '').split(':')[1] || '';
      ext = extOfMime(mime) || ext || 'png';
      buf = Buffer.from(s.slice(i + 1), 'base64');
    } else if (/^https?:/i.test(s)) {
      const got = await fetchBytes(s, { Accept: 'image/avif,image/webp,image/*,*/*' });
      if (got.error) return { error: got.error };
      buf = got.buf;
      ext = extOfMime((got.type || '').split(';')[0]) || ext || 'png';
    } else if (/^image\//i.test(String(mimeHint || '')) && s.length > 64) {
      /* 接口直接给 base64（b64_json）：让渲染进程把裸串交过来，省得先拼成几 MB 的 dataURL */
      ext = extOfMime(mimeHint) || 'png';
      buf = Buffer.from(s, 'base64');
    } else return { error: '地址不合法' };
    if (!buf || !buf.length) return { error: '图片是空的' };
    if (buf.length > 60 * 1024 * 1024) return { error: '图片超过 60MB，不存本地' };
    const name = 'i' + Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex') + '.' + ext;
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
    fs.writeFileSync(path.join(MEDIA_DIR, name), buf);
    /* 顺手报真像素：这是"下载回来的字节到底是多大"唯一说了算的地方（地址上的模板名会骗人 ——
       豆包的对话封面/头像那种没带模板，按模板打分反而比真成果还高，2026-10-21 他就是被这么坑的：
       卡片上回了张 320×320 的对话图标）。解不出来（avif 之类 nativeImage 不认）就报 0 = 不知道，
       调用方**不能**把"不知道"当成"太小"。 */
    let dim = { width: 0, height: 0 };
    try { const ni = nativeImage.createFromBuffer(buf); dim = ni.getSize() || dim; } catch (e) { void e; }
    return { src: 'acmedia://media/' + name, size: buf.length, type: 'image/' + (ext === 'jpg' ? 'jpeg' : ext),
      w: dim.width || 0, h: dim.height || 0 };
  } catch (err) {
    return { error: String((err && err.message) || err) };
  }
});

/* ---------------- 媒体库落盘：一个引用一个文件 ----------------
   桌面版的页面是 file:// 打开的，Chromium 在这个来源下禁 IndexedDB —— 浏览器版"字节进库"
   那套在这里根本写不进去，图只活在内存里，一重开工程就报「这张图的内容没找到」（真机踩过）。
   所以桌面版把字节落成文件，名字**完全由引用推出来**（med://m1a2b.png → r-m1a2b.png，
   小图档 r-m1a2b.t.png），不需要任何索引表，重开也能找回来；画的时候直接走 acmedia://，
   几 MB 的 base64 不再进内存 —— 一个工程一千张 2K 图靠的就是这一条。 */
const STORE_MAX = 200 * 1024 * 1024;

function stemOf(ref) {
  const raw = String(ref || '').replace(/^med:\/\//i, '');
  const i = raw.lastIndexOf('.');
  return (i > 0 ? raw.slice(0, i) : raw).replace(/[^A-Za-z0-9._-]/g, '').slice(0, 80);
}
function extOfRef(ref) {
  const raw = String(ref || '').replace(/^med:\/\//i, '');
  const m = /\.([A-Za-z0-9]+)$/.exec(raw);
  return m ? m[1].toLowerCase() : '';
}
function extOfDataUrl(s) {
  const m = /^data:[a-z0-9.+-]+\/([a-z0-9.+-]+)/i.exec(String(s || ''));
  let e = m ? m[1].toLowerCase() : '';
  if (e === 'jpeg') e = 'jpg';
  return MIME_OF[e] ? e : '';
}
function origName(ref) {
  const stem = stemOf(ref), ext = extOfRef(ref);
  return (stem && MIME_OF[ext]) ? 'r-' + stem + '.' + ext : null;
}
function thumbName(ref, dataUrl) {
  const stem = stemOf(ref), ext = extOfDataUrl(dataUrl);
  return (stem && ext) ? 'r-' + stem + '.t.' + ext : null;
}
/* 读小图档时不知道当时压成了 PNG 还是 JPEG（透明素材才留 PNG），把可能的都试一遍 */
function thumbNames(ref) {
  const stem = stemOf(ref);
  return stem ? ['png', 'jpg', 'webp'].map(e => 'r-' + stem + '.t.' + e) : [];
}

ipcMain.handle('desktop:mediaPut', async (event, kind, ref, dataUrl) => {
  try {
    const s = String(dataUrl || '');
    if (!/^data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,/i.test(s)) return { error: '不是 base64 数据' };
    const name = kind === 'thumb' ? thumbName(ref, s) : origName(ref);
    if (!name) return { error: '这种格式（' + (extOfRef(ref) || extOfDataUrl(s) || '未知') + '）没法落盘' };
    const buf = Buffer.from(s.slice(s.indexOf(',') + 1), 'base64');
    if (!buf.length) return { error: '内容是空的' };
    if (buf.length > STORE_MAX) return { error: '超过 200MB，不落盘' };
    await fs.promises.mkdir(MEDIA_DIR, { recursive: true });
    const file = path.join(MEDIA_DIR, name), tmp = file + '.tmp';
    /* 先写临时文件再改名：中途崩了不会留下半张图，下次读要么完整要么没有 */
    await fs.promises.writeFile(tmp, buf);
    await fs.promises.rename(tmp, file);
    return { src: 'acmedia://media/' + name, size: buf.length, file: file };
  } catch (err) {
    return { error: String((err && err.message) || err) };
  }
});

/** 引用 → 已经落成的文件地址（只回一串地址，字节不过 IPC）；没落过回 src:null */
ipcMain.handle('desktop:mediaRead', async (event, kind, ref) => {
  const list = kind === 'thumb' ? thumbNames(ref) : [origName(ref)];
  let why = '';
  for (const name of list) {
    if (!name) continue;
    try {
      if (fs.statSync(path.join(MEDIA_DIR, name)).size > 0) return { src: 'acmedia://media/' + name };
      why = '那个文件是空的（0 字节）';
    } catch (err) {
      /* 没有这个文件 = 正常答案（还有别的候选名要试）；其余是盘出问题（外接盘拔了一下、EBUSY），
         必须带回去：一律吞掉的话，渲染进程把它记成"这张图丢了"并且从此不再来读（审计 B5） */
      if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) continue;
      why = '读不了：' + ((err && err.code) || err);
    }
  }
  return { src: null, error: why };
});

/* 节点删了 / 换了图：原图和小图档一起清掉，不然只增不减会撑爆磁盘 */
ipcMain.handle('desktop:mediaRemove', async (event, ref) => {
  const list = [origName(ref)].concat(thumbNames(ref));
  let gone = 0;
  for (const name of list) {
    if (!name) continue;
    try { fs.unlinkSync(path.join(MEDIA_DIR, name)); gone++; } catch (err) { void err; }
  }
  return { removed: gone };
});

/* file:// 那一开发跨源请求时 Origin 是 "null"（或干脆没带）；带真 origin 的都是别人 */
function localOnlyCors(request) {
  let o = '';
  try { o = String((request.headers && request.headers.get('origin')) || ''); } catch (e) { void e; }
  if (o && !/^(null|file:|acmedia:)/i.test(o)) return {};
  return { 'Access-Control-Allow-Origin': '*' };
}

function serveMedia(request) {
  const name = path.basename(new URL(request.url).pathname);
  /* 只允许这一个目录里的固定后缀，防目录穿越 */
  if (!/^[\w.-]+\.(mp4|webm|mov|m4v|mkv|png|jpe?g|webp|gif|avif)$/i.test(name)) {
    return new Response('forbidden', { status: 403 });
  }
  const mime = MIME_OF[path.extname(name).slice(1).toLowerCase()] || 'application/octet-stream';
  /* 谁能把这份字节当"跨源但可读"取走：只有我们自己那一开（file:// 的 Origin 是 null 或空）。
     以前一律 '*' —— 第三方页（豆包那一扇也是 https://www.doubao.com）猜中一次文件名就能把你的
     素材整张读走（审计 E）。不给 ACAO，浏览器自己就把"读像素"那一步拦了，卡片显示照常。 */
  const cors = localOnlyCors(request);
  const file = path.join(MEDIA_DIR, name);
  let size;
  try { size = fs.statSync(file).size; } catch (e) { return new Response('not found', { status: 404 }); }
  /* 视频元素靠分段请求取数据，file:// 不支持 Range，所以这里自己实现 */
  const rg = /bytes=(\d*)-(\d*)/.exec(request.headers.get('range') || '');
  if (rg) {
    const start = rg[1] ? parseInt(rg[1], 10) : 0;
    const end = rg[2] ? parseInt(rg[2], 10) : size - 1;
    if (start >= size || end >= size || end < start) {
      return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size, ...cors } });
    }
    const buf = Buffer.alloc(end - start + 1);
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
    return new Response(buf, { status: 206, headers: {
      'Content-Length': String(buf.length),
      'Content-Range': 'bytes ' + start + '-' + end + '/' + size,
      'Accept-Ranges': 'bytes',
      'Content-Type': mime,
      ...cors
    } });
  }
  return net.fetch(pathToFileURL(file).toString()).then(function (res) {
    /* 页面是 file://，acmedia:// 算跨源：没有这个头，图片画到 canvas 上会被判污染。
       但这个头只发给"我们自己那一开"（Origin 空 / null），别的一律不给 —— 见上面 localOnlyCors */
    const h = new Headers(res.headers);
    if (cors['Access-Control-Allow-Origin']) h.set('Access-Control-Allow-Origin', cors['Access-Control-Allow-Origin']);
    else h.delete('Access-Control-Allow-Origin');
    h.set('Content-Type', mime);
    return new Response(res.body, { status: res.status, headers: h });
  });
}

/** 这个账号是不是真的登录了：ByteDance passport 登录后才会种下这几个 cookie */
ipcMain.handle('desktop:accountLoggedIn', async (event, id) => {
  const ses = session.fromPartition(accountPartition(id));
  const cs = await ses.cookies.get({ url: DOUBAO_HOST });
  const names = cs.map((c) => String(c.name).toLowerCase());
  const key = ['sessionid', 'sid_tt', 'uid_tt', 'n_mvt', 'passport_auth_status', 'bd_sso'];
  return { logged: names.some((n) => key.some((k) => n.indexOf(k) >= 0)), count: names.length };
});

/* 给一个 promise 装上"最迟这么久必须有个说法"：到点就 reject，让调用方能走 finally 把窗口拆掉。
   （race 里的定时器要记得清，别让一次正常返回留下一枚 20 秒的哑弹吊着消息循环。） */
function bounded(p, ms, what) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(what + '：超过 ' + Math.round(ms / 1000) + ' 秒没回话')), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

/* 在同一个账号分区里开一个看不见的窗口，把豆包自己的设置点完就关掉。
   用户眼前那个窗口完全不碰 —— 他手动停在哪个页面，就还是哪个页面。
   ⚑ 每一步都必须限时：这扇窗是"看不见的帮手"，await 一旦挂在永不落地的导航 / 脚本上，
   finally 里那句 destroy 就跑不到 —— 进程就留下这么一扇永不关门的隐形窗，
   window-all-closed 再也不响（它要等**所有**窗口关完），于是"画布窗口全关了、软件还在后台活着"。
   2026-10-22 他报"打开软件无法使用"：13:55 起来的那一开活了 1 小时，8 扇窗全是不可见的、
   一个渲染进程都没有，他连点 4 次启动 .bat 只换来日志里 4 行「补开一扇」 —— 每次都被这一开吞掉。 */
ipcMain.handle('desktop:runInAccount', async (event, id, script, navUrl, hardMs) => {
  /* hardMs：那三步上限的缩放档（默认 20 秒 / 8 秒 / 45 秒）。自测要当场看到"到点拆窗"，
     拿它催到 1 秒档，不然验一次拆窗得先干等 20 秒。 */
  const k = (hardMs && +hardMs > 0) ? Math.min(1, Math.max(0.01, (+hardMs) / 45000)) : 1;
  const lim = (p, ms, what) => bounded(p, Math.max(250, Math.round(ms * k)), what);
  const win = new BrowserWindow({
    show: false, width: 1280, height: 900, skipTaskbar: true,
    webPreferences: { partition: accountPartition(id), sandbox: false, offscreen: true }
  });
  try {
    await lim(win.loadURL(String(navUrl || DOUBAO_HOST + '/chat/')), 20000, '无头窗打不开那一页');
    await lim(new Promise((r) => setTimeout(r, 3000)), 8000, '无头窗等页面渲染');   // 等 SPA 把侧栏和入口渲染出来
    const result = await lim(win.webContents.executeJavaScript(String(script), true), 45000, '无头窗里那段脚本');
    return { result };
  } catch (err) {
    return { error: String((err && err.message) || err) };
  } finally {
    try { if (!win.isDestroyed()) win.destroy(); }
    catch (e) { boot('RUN-IN-ACCOUNT 拆窗失败 ' + String((e && e.message) || e)); }
  }
});

/* 豆包账号：读某个 partition 里的 Cookie */
ipcMain.handle('desktop:accountCookies', async (event, id) => {
  const ses = session.fromPartition(accountPartition(id));
  const cookies = await ses.cookies.get({ url: DOUBAO_HOST });
  return { partition: accountPartition(id), cookies };
});

ipcMain.handle('desktop:clearAccountCookies', async (event, id) => {
  await session.fromPartition(accountPartition(id)).clearStorage();
  return true;
});

ipcMain.handle('desktop:openExternal', async (event, url) => {
  if (!/^https?:\/\//i.test(String(url))) return false;
  await shell.openExternal(url);
  return true;
});

/* ---------------- 「设置 · 数据目录 / 关于」要看的东西 ----------------
   渲染进程没有 nodeIntegration，路径和版本只能由主进程报给它。
   素材目录顺手数一下文件（只在打开设置时跑一次，几千个也就几十毫秒）。 */

/* 这扇窗跑的是哪一份代码：主进程一起来就记下"我起来的时间"，另一头问 src 上最新的改动时间。
   两个数一比就知道他看着的那扇窗是不是旧的 —— 他连着几轮报"改了没生效"，根子都在旧窗口上：
   开着的应用不会自己换代码，必须整个退出再用「启动桌面版.bat」重开。 */
const BOOT_AT = Date.now();
function newestUnder(dir, depth) {
  let out = 0, es = [];
  try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return 0; }
  for (const en of es) {
    const p = path.join(dir, en.name);
    if (en.isDirectory()) { if (depth > 0) out = Math.max(out, newestUnder(p, depth - 1)); continue; }
    if (!/\.(js|cjs|mjs|html|css)$/.test(en.name)) continue;
    try { const m = fs.statSync(p).mtimeMs; if (m > out) out = m; } catch (e) { void e; }
  }
  return out;
}
function srcNewestMs() {
  let m = Math.max(newestUnder(path.join(__dirname, 'src'), 3), newestUnder(path.join(__dirname, 'styles'), 2));
  for (const f of ['index.html', 'main.cjs', 'preload.cjs']) {
    try { m = Math.max(m, fs.statSync(path.join(__dirname, f)).mtimeMs); } catch (e) { void e; }
  }
  return m;
}

ipcMain.handle('desktop:envInfo', () => {
  let files = 0, bytes = 0;
  try {
    for (const f of fs.readdirSync(MEDIA_DIR)) {
      try { bytes += fs.statSync(path.join(MEDIA_DIR, f)).size; files++; } catch (e) { void e; }
    }
  } catch (e) { void e; }        // 目录还没建出来：如实报 0
  return {
    name: APP_NAME, version: app.getVersion(),
    /* 内部名（package.json 的 name）：它决定 userData 那个文件夹叫什么，出问题时按这一行去找目录。
       图标只报"挂上没挂上、多大"：NativeImage 本身过不了 IPC。 */
    internalName: app.getName(), icon: APP_ICON ? APP_ICON.getSize().width + '×' + APP_ICON.getSize().height : '没挂上',
    userData: app.getPath('userData'), media: MEDIA_DIR, downloads: app.getPath('downloads'),
    mediaDefault: MEDIA_DIR_DEFAULT, mediaCustom: MEDIA_DIR !== MEDIA_DIR_DEFAULT,
    /* 锚点文件坏没坏、坏成什么样：体检里要看得见（看不见就等于"素材自己消失了"，审计 B13） */
    mediaAnchor: mediaAnchorError || '', mediaAnchorFile: STORE_CONF,
    files, bytes,
    /* 主进程此刻手里有几扇窗、其中几扇是看得见的画布窗：无头帮手窗没拆干净，这里就看得见。
       （2026-10-22 那次"软件打不开"留下的正是 wins > mains 的形态：两扇 offscreen 窗吊着进程，
       画布窗一扇都没有，点图标还被这一开的单实例锁吞掉。） */
    wins: BrowserWindow.getAllWindows().length, mains: mainWindows().length,
    bootAt: BOOT_AT, srcAt: srcNewestMs(),
    electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node
  };
});

/** 改「工程素材存储路径」：先把旧文件夹里的素材一个个复制到新文件夹，全副本都成了才换地址。
    为什么不删旧的那一份：字节是工程里所有节点共用的，删错了就是满画布黑图；留在原处，
    他自己确认新地方没问题再清。acmedia:// 地址本身不带目录，换完照样读得出。
    传空 = 改回默认那一个。 */
ipcMain.handle('desktop:setMediaDir', async (event, dir) => {
  try {
    const from = MEDIA_DIR;
    const want = String(dir || '').trim();
    const to = want ? path.resolve(want) : MEDIA_DIR_DEFAULT;
    if (to.toLowerCase() === from.toLowerCase()) return { error: '这已经是现在存素材的文件夹了' };
    /* 盘根（D:\ 这种）不收：几千个 r-xxxx.png 撒在根上，既难找又容易被当垃圾清掉 */
    if (to.length < 4 || to === path.parse(to).root) return { error: '这个位置太靠上了，选一个具体的文件夹' };
    await fs.promises.mkdir(to, { recursive: true });
    /* 先验新地方真能写（只读盘、盘满都在这一步拦住，不用等图画黑了才发现） */
    const probe = path.join(to, '.ac-write-test');
    await fs.promises.writeFile(probe, '1');
    await fs.promises.unlink(probe);
    let names = [];
    try {
      names = (await fs.promises.readdir(from, { withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name);
    } catch (e) { void e; }        // 旧文件夹本来就不存在 / 还没建：没什么要搬的
    let copied = 0, kept = 0;
    const bad = [];
    for (const name of names) {
      try {
        const src = path.join(from, name);
        const dst = path.join(to, name);
        const s = await fs.promises.stat(src);
        let have = -1;
        try { have = (await fs.promises.stat(dst)).size; } catch (e) { void e; }
        if (have === s.size) { kept++; continue; }        // 新文件夹里已经有一份了（来回改过）
        await fs.promises.copyFile(src, dst);
        copied++;
      } catch (err) { bad.push(name + '：' + String((err && err.message) || err)); }
    }
    /* 有一个没成就别换：换了那张图就再也读不回来，宁可原地不动并说清是哪一个 */
    if (bad.length) return { error: '有 ' + bad.length + ' 个文件没能复制过去，先不换地方。第一个：' + bad[0] };
    /* 先记账再换地址：账没记上（写不进 userData）就一切照旧，不能出现"这一趟用新文件夹、
       下次开机又回默认"那种两边都有半套的情况 */
    writeMediaDir(to === MEDIA_DIR_DEFAULT ? '' : to);
    MEDIA_DIR = to;
    boot('setMediaDir ' + from + ' → ' + to + '（复制 ' + copied + ' 个，那边已有 ' + kept + ' 个）');
    return { ok: true, dir: to, from, copied, kept, custom: to !== MEDIA_DIR_DEFAULT };
  } catch (err) {
    return { error: String((err && err.message) || err) };
  }
});

ipcMain.handle('desktop:openMediaDir', async () => {
  try { fs.mkdirSync(MEDIA_DIR, { recursive: true }); } catch (e) { void e; }
  const err = await shell.openPath(MEDIA_DIR);
  return err ? { ok: false, error: String(err) } : { ok: true };
});

/* ---------------- 标定用：在豆包窗口里注入脚本 + 抓它发的请求 ---------------- */

/** 找当前那个网页平台账号窗口（豆包 / DOLA / GPT / Muse）的 guest webContents。
    渲染进程挂好一扇页面会用 `desktop:reportGuest` 把它的 webContentsId 报过来 —— **优先按这个号找**。
    为什么要报号：账号池现在会把最近用过的两三扇页面都寄养着不销毁（换来换去就不用重新加载，
    用户 2026-10-21 要的"切账号立马出画面"），可"第一个匹配豆包域名的页面"这种找法会把**别人那扇**
    当成当前账号用 —— 注入、抓包、跳对话全会打到错的账号上（以前正是为了躲这个才只留一扇）。 */
/* ⚠ 这份名单**只给豆包那条自动化链挑页用**（webGuest → evalInDoubao / 粘贴参考图 / 抓包附着）：
   没钉住号的时候底下那句 `find(onWebHost)` 会"随便挑一扇像的"。所以**只有接了自动化的平台才配进来** ——
   账号管理器现在有四颗平台页签（豆包 / DOLA / GPT / Muse），我 14:4x 加 Muse 页签时顺手把 muse.ai
   放了进来，于是豆包那一单被注进了 Muse 那一页（2026-10-31 15:19 他那份现场：钉页写的是豆包 04，
   「新对话」量到的 url 却是 https://muse.ai/ → 弹"页面上没有写着「新对话」的按钮"）。已摘掉。
   DOLA / GPT 这两条是以前就在的（它们那两页同样会被"随便挑一扇"挑到 —— 他场上这两家零个账号，
   等真要接它们的自动化时再一起重做这份名单，别顺手加新平台）。 */
const WEB_GUEST_HOSTS = [/doubao\./i, /dola\./i, /chatgpt\./i, /oai\.singapore/i];
let mountedGuestId = 0;
let mountedPart = '';            /* 钉住那一扇属于哪个分区（persist:doubao-<账号 id>）*/
let mountedReported = false;     /* 渲染层到底报过没有：报过（哪怕报的是“没有页”）就不许再自动挑一扇 */
ipcMain.handle('desktop:reportGuest', (e, id, part) => {
  mountedGuestId = +id || 0; mountedPart = String(part || ''); mountedReported = true; return 1;
});
function onWebHost(wc) {
  if (!wc || wc.isDestroyed()) return false;
  let u = '';
  try { u = wc.getURL(); } catch (err) { return false; }
  return /^https:\/\//i.test(u) && WEB_GUEST_HOSTS.some(re => re.test(u));
}
/** 这一扇页是哪个分区（每个豆包账号一个）；取不到就当没有 */
function partOf(wc) {
  try { return session.fromWebContents(wc).partition || ''; } catch (err) { return ''; }
}
function webGuest() {
  const pinned = mountedGuestId ? webContents.fromId(mountedGuestId) : null;
  const live = pinned && !pinned.isDestroyed() ? pinned : null;
  if (live && onWebHost(live)) return live;
  /* 钉的是某一账号那一区的页，可它还没加载到豆包域名（刚在后台替用户开起来）：
     只认同一个 partition 的页，**绝不**退成"随便一扇豆包页" —— 那是把这一单发到别人账号上
     （用户 2026-10-21 深夜那份「按了发送、输入框没清空、图也回不来」就是这个形状）。
     没有号可退就照实回 null，让渲染进程报"没找到网页窗口"。 */
  if (mountedPart) {
    const same = webContents.getAllWebContents().find((wc) => onWebHost(wc) && partOf(wc) === mountedPart) || null;
    if (same) mountedGuestId = same.id;
    return same;
  }
  /* 渲染层明确报过“这一账号此刻没有页”（`reportGuest(0, '')`）时**必须交 null**：
     旧写法在这一支退成“随便找一扇像豆包的页”，于是选中的 02 没页、04 的页活着，
     单子就写进了 04（2026-11-07 现场）。没报过才允许走老的自动挑页（标定/旧调用）。 */
  if (mountedReported) { mountedGuestId = 0; return null; }
  if (!live) mountedGuestId = 0;
  return webContents.getAllWebContents().find(onWebHost) || null;
}
const NO_GUEST = '没找到网页窗口：先在左边「账号管理器」点开一张卡（豆包 / DOLA / GPT / Muse），等页面加载出来';

/** 标定用的那一条路：**照账号 id → 分区**去找那一扇页，一个域名都不筛。
    为什么不能走上面那个 webGuest()：那份名单（WEB_GUEST_HOSTS）是**给豆包自动化挑页**的，
    故意不收 muse.ai —— 收了以后豆包那一单会被"随便挑一扇像的"挑到 Muse 那一页上（#322 就是这份现场）。
    可"导出页面结构"这颗就是要读**他眼前这一张卡**那一页，按分区找本来就比按域名找准：
    既不猜、也不会挑错人。没有这一条，Muse（和以后任何新平台）永远点不出结构，标定无从下手。 */
/** 按**账号分区**找那一扇活页（只给标定用：导出结构 / 开始抓取）。
    第一顺位是渲染进程报过来的那枚号 —— `session.fromWebContents(guest)` 对 <webview> 的 guest
    不总拿得到分区，只靠它会把"页面明明展开着"判成"还没挂出来"（2026-10-31 17:5x 那份截图）。
    ⚠ 发豆包那一单走的仍是 webGuest() + 那份域名名单，两件事不许混：把 muse.ai 加回名单，
    豆包那一单就会被"随便挑一扇像的"挑到 Muse 那一页上（#322 的成因）。 */
function accountGuest(id) {
  const want = accountPartition(id);
  let wc = (mountedPart === want && mountedGuestId) ? webContents.fromId(mountedGuestId) : null;
  if (wc && wc.isDestroyed()) wc = null;
  if (!wc) {
    wc = webContents.getAllWebContents().find(
      (w) => !w.isDestroyed() && partOf(w) === want && /^https?:/i.test(w.getURL() || '')) || null;
  }
  return wc;
}
function accountGuestDiag(id) {
  return '要的是分区 ' + accountPartition(id) + '；钉着的是 ' + (mountedPart || '没报号') +
    '；活页 ' + webContents.getAllWebContents().filter((w) => !w.isDestroyed()).length + ' 扇';
}

ipcMain.handle('desktop:evalInAccountPage', async (event, id, code) => {
  const wc = accountGuest(id);
  if (!wc) {
    /* 报不出来也要能看出**为什么**：钉着的那一扇是哪个分区、这边一共认到几扇活页 */
    return { error: '这一张卡的页面还没挂出来（' + accountGuestDiag(id) + '）：' +
      '先点一下这张卡（那颗写着「收纳」就是还没挂）、等页面出来再点这一颗' };
  }
  try {
    return { ok: true, result: await wc.executeJavaScript(String(code), true), 停在: wc.getURL() };
  } catch (err) {
    return { error: String((err && err.message) || err) };
  }
});

ipcMain.handle('desktop:partitionFor', (event, id) => accountPartition(id));

ipcMain.handle('desktop:evalInDoubao', async (event, code) => {
  const wc = webGuest();
  if (!wc) return { error: NO_GUEST };
  try {
    return { ok: true, result: await wc.executeJavaScript(code, true) };
  } catch (err) {
    return { error: String((err && err.message) || err) };
  }
});

/* 把一张参考图当「粘贴」送进豆包输入框。豆包的输入框收粘贴图片，这比去点它那个「+」
   再应付系统文件框可靠得多 —— 原生文件框注入脚本根本碰不到，只能从外面喂。
   来源可以是 med://（渲染进程已经 ensure 成 dataURL 了）、acmedia://、http(s) 或直接 data:。 */
ipcMain.handle('desktop:pasteImageToDoubao', async (event, src) => {
  const wc = webGuest();
  if (!wc) return { ok: false, error: NO_GUEST };
  try {
    const buf = await nodeMediaBytes(src);
    const img = nativeImage.createFromBuffer(buf);
    if (img.isEmpty()) return { ok: false, error: '这张图解不开（' + buf.length + ' 字节）' };
    /* ⚠ Windows 上别的进程正占着剪贴板时，clipboard.writeImage 会**一声不吭什么都不写**（Electron 不抛错）。
       旧写法写完就 paste + 照回 ok:true —— 11-12 那两份「主进程粘上 2 张、页上认下 0 张」里有一种就是这个形状，
       而我们那句 ok 从头到尾没证明过剪贴板里真有这张图。现在写完当场回读一遍：空的就重来（最多三回、隔 60ms），
       三回都空才报失败（因=粘不上，跟"页面上没出现"分开）。`剪贴板` 那一格把写了多少、回读多大、重试几回带进现场。 */
    const sz = img.getSize();
    let back = null, tries = 0;
    for (let i = 0; i < 3; i++) {
      tries = i + 1;
      clipboard.writeImage(img);
      back = clipboard.readImage();
      if (back && !back.isEmpty()) break;
      if (i < 2) await new Promise((r) => setTimeout(r, 60));
    }
    if (!back || back.isEmpty()) {
      return { ok: false, error: '剪贴板没写进去（这张图 ' + buf.length + ' 字节，写完回读是空的 —— 多半有别的东西正占着剪贴板）',
        剪贴板: { 写了: buf.length, 回读: '空', 重试: tries } };
    }
    const bs = back.getSize();
    try { wc.focus(); } catch (e) { void e; }      // 同 doubaoTrusted：没焦点的那一扇收不到粘贴
    wc.paste();
    return { ok: true, bytes: buf.length, w: sz.width, h: sz.height,
      剪贴板: { 写了: buf.length, 回读: bs.width + 'x' + bs.height, 重试: tries,
        比得上: bs.width === sz.width && bs.height === sz.height } };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

/* 同一件事的**按账号分区**那一条：给 Muse 这类不在 WEB_GUEST_HOSTS 里的页传参考图。
   为什么不能复用上面那条：它挑页走 webGuest()，那份域名名单故意不收 muse.ai（收了豆包那一单
   会被"随便挑一扇像的"挑到 Muse 那一页上 —— #322 就是那份现场）。这一条跟「导出页面结构」同一条路：
   accountGuest(id) 认分区不认域名，既不猜、也不会挑错人。闸仍按 pasteImageToDoubao 那一名算（同一件事）。 */
ipcMain.handle('desktop:pasteImageToAccount', async (event, id, src) => {
  const wc = accountGuest(id);
  if (!wc) return { ok: false, error: '这一张卡的页面还没挂出来（' + accountGuestDiag(id) + '）：先点一下这张卡（那颗写着「收纳」就是还没挂）' };
  try {
    const buf = await nodeMediaBytes(src);
    const img = nativeImage.createFromBuffer(buf);
    if (img.isEmpty()) return { ok: false, error: '这张图解不开（' + buf.length + ' 字节）' };
    try { wc.focus(); } catch (e) { void e; }      // 没焦点的那一扇收不到粘贴（同豆包那一条）
    clipboard.writeImage(img);
    wc.paste();
    const sz = img.getSize();
    return { ok: true, bytes: buf.length, w: sz.width, h: sz.height };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

/* 把一段本地视频**真交**给那一页自己的文件框（#338：Muse 要的就是整段视频，一张首帧它只能猜画面之外的东西）。
   为什么不在页里 fetch 我们那条 acmedia:// 地址再塞进去：那条地址的回包按审计 E 只给自己那一开读
   （localOnlyCors —— 第三方页猜中一次文件名就能把你的素材整段读走，这道闸绝不能松）。
   11-01 23:15 那份现场里 `把视频交给那一页时没成：Failed to fetch (media)` 就是这道闸把自己人拦下了。
   所以这里走 CDP 的 DOM.setFileInputFiles（浏览器自动化的正规那一条，Playwright 塞文件也是它）：
   主进程交的是**盘上的真路径**，页面自己的上传流程原样跑起来，change 是它自己那套里受信任的一手 ——
   不冒充用户、不绕它的限制。⚠ 这里只报"文件交出去了没、页上有几枚文件框"，
   它到底收没收下由调用点在页面上数（多出来几段视频/几张缩略图），这里不许宣布成功。 */
ipcMain.handle('desktop:fileToAccountPage', async (event, id, src, 选) => {
  const wc = accountGuest(id);
  if (!wc) return { ok: false, error: '这一张卡的页面还没挂出来（' + accountGuestDiag(id) + '）：先点一下这张卡（那颗写着「收纳」就是还没挂）' };
  /* 一件或多件都收（2026-11-08：Muse 参考图改走这条路 —— 以前是写系统剪贴板 + wc.paste()，
     那条会把图**粘到有焦点的窗口**上（真机上粘回了画布：参考图没进 Muse，画布上倒多出/换掉节点）。
     交给页面自己的文件框是受信任的一手，不碰剪贴板、也不要求焦点。 */
  const list = (Array.isArray(src) ? src : [src]).map((x) => String(x || '')).filter(Boolean);
  if (!list.length) return { ok: false, error: '没有要交的文件' };
  const files = [], 备 = [], 临时 = [];
  /* 写进系统临时夹的那几份（data:/http(s) 取来的字节）交完就删 —— 以前从不删，
     每交一次参考图/视频就在 %TEMP% 留一份，机器越跑越满。CDP 那一步是浏览器进程
     当场把字节读走的，命令回来之后盘上那份就没人要了。 */
  const 清临时 = function (迟ms) {
    const 删 = function () { for (const p of 临时) { try { fs.unlinkSync(p); } catch (e) { void e; } } };
    /* 交出去之后缓一分钟再删：页面那边可能是拿着 File 对象稍后才读字节（上传那一刻），
       当场删会把正在传的那一件抽掉；没交出去的错误路径立刻删。 */
    if (迟ms) setTimeout(删, 迟ms); else 删();
  };
  try {
    for (const s of list) {
      if (/^acmedia:\/\//i.test(s)) {
        const f = localMediaFile(s);
        if (!f) { 清临时(); return { ok: false, error: '本地媒体文件名不合法，交不了文件' }; }
        let size = 0;
        try { size = fs.statSync(f).size; } catch (e) { 清临时(); return { ok: false, error: '盘上那份文件读不到（' + path.basename(f) + '）' }; }
        files.push(f); 备.push({ bytes: size, 名: path.basename(f) });
        continue;
      }
      /* data: / http(s)：主进程取字节写成临时文件再交（不进系统剪贴板） */
      const buf = await nodeMediaBytes(s);
      if (!buf || !buf.length) { 清临时(); return { ok: false, error: '这一件取不到字节（' + s.slice(0, 24) + '）' }; }
      const mt = /^data:([a-z]+)\/([a-z0-9.+-]+)/i.exec(s);
      const ext = mt ? (mt[2] === 'jpeg' ? 'jpg' : mt[2].toLowerCase()) : 'png';
      const p = path.join(app.getPath('temp'), 'ac-ref-' + Date.now() + '-' + files.length + '.' + ext);
      fs.writeFileSync(p, buf);
      临时.push(p);
      files.push(p); 备.push({ bytes: buf.length, 名: path.basename(p) });
    }
  } catch (err) {
    清临时();
    return { ok: false, error: '这一件取不到字节：' + String((err && err.message) || err) };
  }
  /* debugger 一处只能有一个主人：抓包那一趟（标定或某一账号那一格）正挂着同一扇时**借来用一下**，
     绝不把人家那份解附 */
  const 借 = !!capHolding(wc) && wc.debugger.isAttached();
  if (!借) {
    try { wc.debugger.attach('1.3'); } catch (err) {
      清临时();
      return { ok: false, error: '接管调试协议失败：' + String((err && err.message) || err) };
    }
  }
  const 收 = function () {
    if (借) return;
    try { if (wc.debugger.isAttached()) wc.debugger.detach(); } catch (e) { void e; }
  };
  try {
    await wc.debugger.sendCommand('DOM.enable');
    const doc = await wc.debugger.sendCommand('DOM.getDocument', { depth: -1 });
    const 找 = async function (selector) {
      const r = await wc.debugger.sendCommand('DOM.querySelectorAll', { nodeId: doc.root.nodeId, selector: selector });
      return (r && r.nodeIds) || [];
    };
    /* 配方（T5-B 第三段）：Muse 传进来的文件框选择器先试（页面改版时只改服务器那一份）。
       没传/没命中才退回旧口径：豆包那段探头自己点出来的那一枚（data-ac-p）→ 页上第一枚。
       ⚠ 选择器只在主进程这边拼进 CDP 查询，不拼进任何页面脚本；长度/条数照配方那份卡过。 */
    const 选框 = (Array.isArray(选) ? 选 : []).map((x) => String(x || '')).filter((x) => x && x.length <= 120).slice(0, 8);
    let ids = [], 交的哪枚 = '页上第一枚（没有探头标记）';
    for (const sel of 选框) {
      try { ids = await 找(sel); } catch (e) { ids = []; }
      if (ids.length) { 交的哪枚 = '配方给的文件框（' + sel + '）'; break; }
    }
    if (!ids.length) {
      ids = await 找('input[type=file][data-ac-p="1"]');
      交的哪枚 = '探头点出来的那一枚（data-ac-p）';
    }
    if (!ids.length) {
      ids = await 找('input[type=file]');
      交的哪枚 = '页上第一枚（没有探头标记）';
    }
    if (!ids.length) { 清临时(); return { ok: false, error: '那一页上没有文件框（input[type=file] 一枚都没找到）', 几枚: 0 }; }
    let 挑 = null;
    for (const nid of ids) {
      try { await wc.debugger.sendCommand('DOM.getBoxModel', { nodeId: nid }); 挑 = nid; break; }
      catch (e) { void e; }
    }
    if (挑 == null) 挑 = ids[0];
    try {
      await wc.debugger.sendCommand('DOM.setFileInputFiles', { files: files, nodeId: 挑 });
    } catch (err) {
      /* 那一枚文件框不是多选：退成一件一件交（Muse 收下一件会自己把框清空，下一件再交） */
      if (files.length > 1) {
        for (const f of files) await wc.debugger.sendCommand('DOM.setFileInputFiles', { files: [f], nodeId: 挑 });
      } else {
        throw err;
      }
    }
    收();
    清临时(60000);
    return { ok: true, bytes: 备.reduce((n, x) => n + x.bytes, 0), 几件: files.length, 几枚: ids.length,
      交的哪枚: 交的哪枚, 每件: 备, 名: 备.map((x) => x.名) };
  } catch (err) {
    收();
    清临时(60000);
    return { ok: false, error: '把文件交给那一页那一步没成：' + String((err && err.message) || err) };
  }
});

/* 把账号那一页重载一次（#342：Muse 停在根路径时上一单挂在输入框那一排的附件不会自己没，
   我们按回车就等于把上一单的东西一起发出去了 —— 11-01 16:03 那份现场 Muse 回的「这张是单帧截图
   （512×288，正好 16:9）」就是上一单退路送进去的那张帧）。
   为什么由主进程做而不是往页里注一句 location.reload()：注进页面的那一段在自测里会在**自己这一页**
   真刷新，整条自测当场没了；主进程这一条只动那一扇账号页，自测拿假桥冒充就行。 */
ipcMain.handle('desktop:reloadAccountPage', async (event, id) => {
  const wc = accountGuest(id);
  if (!wc) return { ok: false, error: '这一张卡的页面还没挂出来（' + accountGuestDiag(id) + '）：先点一下这张卡（那颗写着「收纳」就是还没挂）' };
  let 停在 = ''; try { 停在 = wc.getURL() || ''; } catch (e) { void e; }
  try { wc.reload(); } catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
  return { ok: true, 从: String(停在).slice(0, 70) };
});

/* 发送的最后一次尝试由主进程代劳：把提示词写进剪贴板 → 粘进那一页（替换页面里先选中的那一段）→
   用 sendInputEvent 按一次**真**回车。
   为什么要走这条：页面里自己 dispatch 的键盘事件是"不受信任"的，寄养 / 收起的那一扇常常
   document.hasFocus()=false，豆包的编辑器根本不认（2026-10-22 15:27 那份现场：字在框里、回车没反应、
   退路只摸到「模型 Seedream」那颗）。参考图那条链之所以一直成，就是因为它用的是这里的 clipboard + wc.paste()。
   ⚠ 成没成不由这里说 —— 回到页面用同一份凭据（那段字离开框 + 出现在对话里）判，所以这条不会把
   "没送出去"报成成功；调用方也只在"字还原封不动在框里"时才走到这一回，不会重复提交同一单。 */
ipcMain.handle('desktop:doubaoTrusted', async (event, opt) => {
  const wc = webGuest();
  if (!wc) return { ok: false, error: NO_GUEST };
  const text = String((opt && opt.text) || '');
  const did = [];
  try {
    /* 先把焦点给那一扇页：`wc.paste()` 打的是那一页里**当前活动**的元素，
       寄养在屏幕外、从没被点过的页常常 `document.hasFocus()=false`，粘贴和回车都会落空
       （用户 2026-10-22 20:03 那份现场：焦点=doc有焦点=false，粘贴回报成功、字却还在框里）。 */
    try { wc.focus(); } catch (e) { void e; }
    if (text) {
      clipboard.writeText(text);
      wc.paste();
      did.push('粘贴' + text.length + '字');
      await new Promise((r) => setTimeout(r, 140));      // 让豆包把粘贴处理完再按键，不然回车会打在粘贴之前
    }
    if (!opt || opt.enter !== false) {
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
      wc.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
      did.push('真回车');
    }
    return { ok: true, did: did.join('+') || '什么都没做' };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err), did: did.join('+') };
  }
});

/* 在某个文件夹里挑一个不撞名的路径（同名自动加 (2)、(3)…）。 */
function fileInDownloads(dir, name, fallback) {
  const safe = String(name || fallback).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(-120) || fallback;
  fs.mkdirSync(dir, { recursive: true });
  let file = path.join(dir, safe), n = 1;
  /* 同名就加 (2)、(3) —— 别覆盖上一次发我的现场 */
  while (fs.existsSync(file)) {
    const ext = path.extname(safe), stem = path.basename(safe, ext);
    file = path.join(dir, stem + ' (' + (++n) + ')' + ext);
    if (n > 50) break;
  }
  return { dir: dir, file: file };
}
function downloadsDir() {
  const dir = app.getPath('downloads');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/* 诊断现场（水印开关现场、豆包设置核对、出图失败现场…）静默写进「下载」文件夹。
   以前这些文件走 <a download>，Electron 每次都会弹一个"另存为"框 —— 用户正在登录豆包时
   那个框直接压在登录页上面，既挡路又吓人。导出用户自己的东西（图片 / 工程 / CK）仍然走保存框，
   那些是他主动要选地方的。 */
ipcMain.handle('desktop:saveToDownloads', (event, name, text) => {
  try {
    const at = fileInDownloads(downloadsDir(), name, '现场.json');
    fs.writeFileSync(at.file, String(text == null ? '' : text), 'utf8');
    return { ok: true, path: at.file, dir: at.dir };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

/* 选一个文件夹：资产管理里「勾几条 → 下载」用。**只弹这一个框**，选完把勾中的都写进那个文件夹。
   （批量下载原来是静默进「下载」夹，用户 2026-10-17 说要跟单条「下载」一样由他指定地方。） */
ipcMain.handle('desktop:pickDir', async (event, title) => {
  try {
    const win = BrowserWindow.fromWebContents(event.sender);
    const r = await dialog.showOpenDialog(win, {
      title: String(title || '选一个文件夹'),
      defaultPath: downloadsDir(),
      properties: ['openDirectory', 'createDirectory']
    });
    if (r.canceled || !r.filePaths.length) return { canceled: true };
    return { dir: r.filePaths[0] };
  } catch (err) {
    return { canceled: true, error: String((err && err.message) || err) };
  }
});

/* 批量下载素材（资产管理那一栏勾了多条）：给定文件夹就写进那里，同名自动加 (2)。
   没给目录才回落到系统「下载」夹（诊断现场那条老路）。 */
ipcMain.handle('desktop:saveMediaToDownloads', async (event, name, src, dir) => {
  try {
    const buf = await nodeMediaBytes(src);
    if (!buf.length) return { ok: false, error: '内容为空' };
    const at = fileInDownloads(String(dir || '') || downloadsDir(), name, '素材.png');
    fs.writeFileSync(at.file, buf);
    return { ok: true, path: at.file, dir: at.dir, size: buf.length };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

/* ---------------- 抓包：按账号一格（多账号同时在飞的前提）----------------
   原来全局只有这一份：B 那一单 peek 一眼，`ensureCapture` 就把附着换到 B 那一扇，`startCapture`
   顺手把缓冲清成新的 Map —— A 那边图其实早就回来了，我们却只能说"没等到"（视频更致命：
   结果地址就在那份响应体里）。现在每个键一格：一扇页、一份请求缓冲、各自的 8 分钟自动松手。
   键 = 这一单的账号 id（豆包那条每一枪之前都把自己那一扇钉回去，见 AC.Pool.pin）；
   调用方没带账号时落在空串那一格，跟原来一样只认"此刻钉着的那一扇"。
   ⚠ **挑页那一步没动**：标定那一路（cal）按分区认页；自动化那条照旧走 webGuest() 那份域名名单 ——
   把 muse.ai 收进名单，豆包那一单就会被"随便挑一扇像的"挑到 Muse 那一页上（#322 的成因）。 */
const caps = new Map();
/* 附着了却这么久没人来看一眼：一定是哪一单没走到收尾（面板放手 / 半路崩了）。
   自己松开 —— debugger 常驻在人家页面上不是件小事（审计 B9）。每一格各算各的。 */
const CAP_IDLE_MS = 8 * 60000;
function capSlot(key, cal) {
  const k = String(key || '');
  let c = caps.get(k);
  if (!c) {
    c = { key: k, cal: false, wc: null, reqs: new Map(), onMsg: null, onDead: null, idle: null,
      switched: '', error: '', wantId: '', switches: 0, offBy: '', whyOff: '' };
    caps.set(k, c);
  }
  if (cal !== undefined) c.cal = !!cal;
  return c;
}
/** 这一扇此刻被哪一格抓着：交参考视频那条要"借"同一扇的 debugger，一处只能有一个主人 */
function capHolding(wc) {
  let hit = null;
  caps.forEach((c) => { if (c.wc === wc) hit = c; });
  return hit;
}
function endCapture(c) {
  /* 「是谁把抓取放掉的」：这一句只能在这里抓调用栈 —— 放掉它的有四处（8 分钟定时器 /
     ensureCapture 认不到页 / ensureCapture 换页 / 停止导出），不标出来下次那份文件还是只能看到"没了"，
     看不出是被谁拿走的（2026-10-31 那份「开始挂上了、停止时却说压根没挂上」就是这么卡住的）。 */
  c.offBy = String((new Error()).stack || '').split('\n').slice(1, 4)
    .map((s) => String(s).trim()).join(' ← ');
  if (c.idle) { clearTimeout(c.idle); c.idle = null; }
  if (c.wc && c.onMsg) {
    try { c.wc.debugger.removeListener('message', c.onMsg); } catch (e) { void e; }
    try { if (c.wc.debugger.isAttached()) c.wc.debugger.detach(); } catch (e) { void e; }
  }
  if (c.wc && c.onDead) { try { c.wc.removeListener('destroyed', c.onDead); } catch (e) { void e; } }
  c.wc = null;
  c.onMsg = null;
  c.onDead = null;
  c.reqs = new Map();      /* 放手就把缓冲一起清掉；换扇要留的那条（标定）自己先抄走再装回来 */
}
function touchCapture(c) {
  if (c.idle) clearTimeout(c.idle);
  c.idle = setTimeout(function () { c.whyOff = '没人来看，自动松开（' + Math.round(CAP_IDLE_MS / 60000) + ' 分钟）'; endCapture(c); }, CAP_IDLE_MS);
}

/** 挂 CDP 到这一格的那一扇（这一格的缓冲换新：上一扇的流量跟这一单没关系） */
async function startCapture(c, wc) {
  if (!wc) return null;
  try {
    wc.debugger.attach('1.3');
  } catch (err) {
    c.error = '接管调试协议失败：' + ((err && err.message) || err);
    return null;
  }
  c.error = '';
  c.whyOff = '';
  c.offBy = '';
  c.wc = wc;
  c.reqs = new Map();
  c.onMsg = function (event, method, params) {
    if (method === 'Network.requestWillBeSent') {
      const r = params.request;
      if (r.method === 'GET' && !/upload|signed/i.test(r.url)) return;
      /* 页面上有流量 = 这一扇还活着，把"没人来看就自动松开"那 8 分钟重新计时。
         标定那一路（人工点开始 → 在页面里生成一张 → 人工点停止）中间**没有人 peek**，
         出图慢过 8 分钟就会被这个定时器自己拆掉 —— 2026-10-31 那份「开始挂上了、停止时那一扇没了」正是这个形状。 */
      touchCapture(c);
      c.reqs.set(params.requestId, {
        id: params.requestId, url: r.url, method: r.method, type: params.type,
        /* 这条请求是**几点发出去的**（同一台机器的钟，直接 Date.now()）：几单并行等结果时，
           光看正文里的提示词分不清哪条请求属于哪一单（他把同一段词复制给几张卡），时刻能分清。 */
        t: Date.now(),
        headers: r.headers, postData: r.postData ? String(r.postData).slice(0, 12000) : ''
      });
    } else if (method === 'Network.responseReceived') {
      const rec = c.reqs.get(params.requestId);
      if (rec) { rec.status = params.response.status; rec.mimeType = params.response.mimeType; }
    }
  };
  wc.debugger.on('message', c.onMsg);
  /* 那一扇被关掉（切工程 / 收起账号 / 崩了）就跟着松手，别留一个指向死窗口的附着。
     ⚠ 但**标定那一路**（cal）不能就这么死：Muse 这类站，你发出第一句话的那一刻
     会把原来那一扇换成 thread 那一扇（2026-10-31 第 6 份现场：开始挂上 `https://muse.ai/`，
     几秒后 `destroyed` 把抓取带走了，一条生成请求都没留下）。所以换同一账号的另一扇活页接着挂，
     已抓到的那几条留着，最多换 3 扇。自动化那条照旧直接松手，行为不变。 */
  c.onDead = function () {
    if (!c.cal || c.switches >= 3) { endCapture(c); return; }
    const 已抓 = c.reqs;
    c.switches++;
    endCapture(c);
    c.reqs = 已抓;
    const nw = accountGuest(c.key);
    if (!nw) { c.offBy = '那一扇页被销毁了，且这一家没有别的活页可换（第 ' + c.switches + ' 次）'; return; }
    startCapture(c, nw).then(function (ok) {
      if (ok) c.switched = '第 ' + c.switches + ' 次换扇';
    });
  };
  wc.once('destroyed', c.onDead);
  try {
    await wc.debugger.sendCommand('Network.enable', { maxTotalBufferSize: 20000000 });
  } catch (err) {
    c.error = '打开 Network 事件失败：' + ((err && err.message) || err);
    endCapture(c);
    return null;
  }
  touchCapture(c);
  return wc;
}

/** 抓包要跟的是**此刻这一单钉着的那一扇**，不是"第一次 captureStart 时那一扇"（审计 B9）：
    多账号并发时渲染进程会换钉，不重新挂就是在读另一个账号的流量 —— 回传错图那一家门的根之一。
    ⚠ 每一格只跟自己那一扇：B 那一单换钉不会把 A 那一格的缓冲冲掉 —— 多账号同时在飞的地基就在这儿。 */
async function ensureCapture(c) {
  /* cal = 标定那一路（抽屉头上那颗「开始抓取」）：照账号分区找那一扇，Muse / DOLA / GPT 也 attach 得上。
     不带账号的自动化那条还是老规矩走 webGuest()（豆包自动化），那份域名名单**不动** —— 见 #322。 */
  const wc = c.cal ? accountGuest(c.key) : webGuest();
  /* 记下这一趟是"标定（认账号那一扇，页被换掉要跟着换）"还是"自动化（只认豆包那一扇）" */
  c.wantId = c.cal ? c.key : '';
  if (!wc) { if (c.wc) endCapture(c); return null; }
  if (c.wc === wc && !c.wc.isDestroyed()) { touchCapture(c); return c.wc; }
  const old = c.wc ? (c.wc.getURL && c.wc.getURL()) || '' : '';
  endCapture(c);
  const ok = await startCapture(c, wc);
  if (ok) c.switched = old ? '从 ' + String(old).slice(0, 60) + ' 换到这一扇' : '';
  return ok;
}

ipcMain.handle('desktop:captureStart', async (event, id, cal) => {
  const c = capSlot(id, cal);
  c.switches = 0;
  const wc = await ensureCapture(c);
  if (!wc) return { error: c.error || (c.cal ? '这一张卡的页面还没挂出来（' + accountGuestDiag(c.key) + '）：先点一下这张卡等页面出来（那颗写着「收纳」就是还没挂）' : NO_GUEST) };
  let 停在 = ''; try { 停在 = wc.getURL() || ''; } catch (e) { void e; }
  /* 「停在」这一栏是给他那份文件用的：开始 attach 上的是哪一扇、停在哪个地址，
     跟停止时那一栏一比，就知道中途是页换了还是压根没挂上；「哪一格」= 这一份缓冲记在哪个账号名下 */
  return { ok: true, 换页: c.switched || '', 停在: 停在, 有扇: true, 一格: c.key || '（钉着的那一扇）' };
});

/* 中途看一眼已抓到的请求（不分离调试器、不清空）：视频是异步任务，结果要边等边查 */
async function grabBodies(wc, list) {
  for (const rec of list) {
    if (rec.body !== undefined) continue;
    if (!/json|text|event-stream/i.test(rec.mimeType || '')) continue;
    try {
      const r = await wc.debugger.sendCommand('Network.getResponseBody', { requestId: rec.id });
      /* ⚠ CDP 会把某些响应体按 base64 交回来（`base64Encoded: true`）：以前这里直接 String() 存，
         存进去的就是一串 base64 字母 —— 后面"按正文认领这一单的请求"（askInReqs / mineFromReqs）
         拿中文句子去比，永远比不中，症状长成"豆包早就回话了、我们说没等到"。 */
      const raw = r.base64Encoded
        ? (function () {
            try { return Buffer.from(String(r.body || ''), 'base64').toString('utf8'); }
            catch (e) { return String(r.body || ''); }
          })()
        : String(r.body || '');
      rec.body = raw.slice(0, 200000);
      rec.bodyTruncated = raw.length >= 200000;
    } catch (e) { void e; }
  }
}

ipcMain.handle('desktop:capturePeek', async (event, id) => {
  /* 每看一眼都先对一下"该跟哪一扇"：渲染进程中途换了钉（#256/#257 那一条），
     不重新挂就是在读另一个账号的流量（审计 B9）。**只换自己这一格** —— 别的账号那一格
     的缓冲一条都不会被这眼冲掉（多账号同时在飞靠的就是这一句）。 */
  const c = capSlot(id);
  const wc = await ensureCapture(c);
  if (!wc) return { error: '没在抓取' + (c.error ? '：' + c.error : '') };
  const list = Array.from(c.reqs.values());
  await grabBodies(wc, list);
  const sw = c.switched; c.switched = '';
  return { requests: list, 换页: sw || '', 一格: c.key || '（钉着的那一扇）' };
});

ipcMain.handle('desktop:captureStop', async (event, id) => {
  const c = capSlot(id);
  const list = Array.from(c.reqs.values());
  const wc = c.wc;
  let 停在 = '';
  try { 停在 = (wc && !wc.isDestroyed() && wc.getURL()) || ''; } catch (e) { void e; }
  if (wc && !wc.isDestroyed()) await grabBodies(wc, list);
  /* 这一栏是给"点了停止却没东西"用的：死因（8 分钟自动松开 / 页面被换掉 / 压根没挂上）先抄下来再放手 */
  const 诊断 = { 有这一扇: !!(wc && !wc.isDestroyed()), 停在, 记了几条: list.length,
    中途放掉的调用处: String(c.offBy || ''), 换扇次数: c.switches || 0,
    怎么断的: c.whyOff || (wc ? (wc.isDestroyed() ? '那一扇页被销毁了（页面换了/重新挂了）' : '还活着')
      : (c.offBy ? '挂上过，但中途被放掉了（看「中途放掉的调用处」那一栏）' : '压根没挂上')) };
  endCapture(c);
  return { requests: list, 有扇: 诊断.有这一扇, 停在: 诊断.停在, 断因: 诊断.怎么断的,
    中途放掉的调用处: 诊断.中途放掉的调用处, 换扇次数: 诊断.换扇次数, 一格: c.key || '（钉着的那一扇）' };
});

/* ---------------- 自检模式 ---------------- */

async function runSelfTest(win) {
  const out = { electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node };
  try {
    await win.webContents.executeJavaScript(
      'typeof window.acTest === "function"', true
    ).then((ok) => { out.acTestLoaded = ok; });

    if (out.acTestLoaded) {
      /* 自测在页面里跑，主进程拿不到 stdout（GUI 子系统），卡住了根本看不出来。
         每 8 秒问一句"跑到哪一条了"，写进 ac-boot.log —— 断在哪一条就修哪一条。 */
      const poke = win.webContents.executeJavaScript('window.acTest()', true);
      let last = '', tries = 0;
      /* 预算给到 40 分钟：整套在桌面版里正常要 5~7 分钟，但窗口不在前台时定时器被钳到 1 秒一档能翻一倍，
         2026-10-15 加到 300 项之后实测就是卡在 20 分钟这道闸上被误判成"卡死"的 */
      while (tries++ < 300) {
        const ended = await Promise.race([
          poke.then(function () { return true; }, function () { return true; }),
          new Promise(function (r) { setTimeout(function () { r(false); }, 8000); })
        ]);
        if (ended) break;
        let p = '';
        /* 这一句问的是渲染进程：它主线程要是有个同步死循环（正则没带 g 那种），executeJavaScript
           永远不回来，日志就静音 —— 2026-10-24 那次三趟都停在同一个地方、一个字没留，靠这个才看出来。 */
        try {
          const ask = win.webContents.executeJavaScript('String(window.__acTestProgress || "（还没开始）")', true);
          ask.catch(function () {});       /* 6 秒到点时这一头还在挂着，回头再拒绝不能让它没人接 */
          p = await Promise.race([ask, new Promise(function (_, rej) { setTimeout(function () { rej(new Error('6 秒没回音')); }, 6000); })]);
        } catch (e) { p = String((e && e.message) || e) + '（页面主线程八成卡在同步死循环里 —— 查最近新加的 while / exec 循环）'; }
        boot((p === last ? '还卡在 ' : '进度 → ') + p);
        last = p;
      }
      if (tries >= 300) boot('自测 40 分钟没跑完，放弃等待');
      const rows = await poke;
      const list = Array.isArray(rows) ? rows : [];
      out.total = list.length;
      out.passed = list.filter(r => r.pass).length;
      out.fails = list.filter(r => !r.pass).map(r => r.name + ' :: ' + r.info);
    }
    /* 软件名 / 图标 / 版本号（他 2026-10-25 定稿：ManGoo + 他给的那张图 + 1.0.0）。
       这三样飘了的代价都很实在：客服问"你哪一版"对不上号、任务栏上还是 Electron 那颗默认蓝原子、
       而 package.json 的 name 被顺手改掉 = 他所有工程和素材当场"看不见"。所以每条都判红。
       ⚠ 图标那几条走"读字节 + 自己那个 PNG 解码器"来量，不走 nativeImage：要看的是 .ico 里面
       那四档目录（nativeImage 只会给你最大那一档，量不出目录），而这两份文件出包以后在 app.asar 里。 */
    try {
      const MI = require('./makeIco.cjs');
      const 读B = (f) => { try { return fs.readFileSync(path.join(__dirname, f)); } catch (e) { return null; } };
      const 读S = (f) => { const b = 读B(f); return b ? b.toString('utf8') : ''; };
      const br = [];
      const rep3 = (n, p, i) => br.push({ name: n, pass: !!p, info: String(i == null ? '' : i) });
      const pkg = (() => { try { return JSON.parse(读S('package.json')); } catch (e) { return {}; } })();
      const 主源 = 读S('main.cjs'), 首 = 读S('index.html');
      const 题 = (s) => (s.match(/<title>([^<]*)<\/title>/) || ['', ''])[1];
      rep3('软件名两处都是 SanTian Canvas：主窗口标题 + 首页那一行（旧名不许还赖在标题里）',
        主源.indexOf("const APP_NAME = 'SanTian Canvas'") >= 0 && /title: APP_NAME/.test(主源) &&
        题(首) === 'SanTian Canvas',
        '首页=' + 题(首) + ' 主进程=' + ((主源.match(/title: ([\w'']+)/) || [])[1] || '?'));
      rep3('package.json 的 name 还是 wuxian-huabu（改了它 = %APPDATA% 下换了个文件夹，他现有的工程和素材当场"消失"）',
        pkg.name === 'wuxian-huabu', 'name=' + String(pkg.name));
      const 版 = String(pkg.version || '');
      rep3('版本号是 x.y.z 三档，而且主进程报出来的就是 package.json 那一行（现场导出、客服对版本都靠它）',
        /^\d+\.\d+\.\d+$/.test(版) && app.getVersion() === 版,
        'package.json=' + 版 + ' app.getVersion()=' + app.getVersion());
      const pngB = 读B(path.join('assets', 'icon.png')), icoB = 读B(path.join('assets', 'icon.ico'));
      let 大图 = null; try { 大图 = pngB && MI.解码PNG(pngB); } catch (e) { 大图 = null; }
      let 均 = 0, 最亮 = 0, 不透明 = 0;
      if (大图) {
        for (let i = 0; i < 大图.px.length; i += 4) {
          const v = 大图.px[i] + 大图.px[i + 1] + 大图.px[i + 2];
          均 += v; if (v > 最亮) 最亮 = v; if (大图.px[i + 3] > 128) 不透明++;
        }
        均 = Math.round(均 / (大图.px.length / 4) / 3); 最亮 = Math.round(最亮 / 3);
      }
      rep3('assets/icon.png 在、256×256、不是一张黑图（我自己那个 PNG 解码器解得开 Chromium 编出来的那份）',
        !!大图 && 大图.w === 256 && 大图.h === 256 && 均 > 12 && 最亮 > 200,
        大图 ? 大图.w + '×' + 大图.h + ' 均色=' + 均 + ' 最亮=' + 最亮 + ' 字节=' + pngB.length : '解不开');
      const 目 = icoB ? MI.读ICO(icoB) : [];
      let 每档 = [], 全对 = 目.length === 4 && 目.map((x) => x.尺寸).join(',') === '256,48,32,16';
      let 档256 = null;
      for (const x of 目) {
        try {
          const p = MI.解码PNG(icoB.subarray(x.起, x.起 + x.字节));
          每档.push(x.尺寸 + '=' + p.w + '×' + p.h);
          if (p.w !== x.尺寸 || p.h !== x.尺寸) 全对 = false;
          if (x.尺寸 === 256) 档256 = p;
        } catch (e) { 全对 = false; 每档.push(x.尺寸 + ' 解不开'); }
      }
      rep3('assets/icon.ico 四档齐（256/48/32/16），每档抠出来都解得开、尺寸跟目录写的一致（Windows 就是这么读的）',
        全对, 每档.join(' ') + ' 文件 ' + (icoB ? icoB.length : 0) + ' 字节');
      let 像素差 = -1;
      if (档256 && 大图 && 档256.px.length === 大图.px.length) {
        像素差 = 0;
        for (let i = 0; i < 档256.px.length; i++) if (档256.px[i] !== 大图.px[i]) 像素差++;
      }
      rep3('.ico 里 256 那一档跟 icon.png 是同一张图（逐像素不差 → 打 ico 没把颜色弄花）',
        像素差 === 0, 像素差 < 0 ? '没法比' : '不差 ' + 像素差 + ' 处（共 ' + (大图.px.length / 4) + ' 像素）');
      /* 最后两条：一条量"这颗图标真读得开"，一条量"这扇窗自己报出来的标题就是 ManGoo"。
         ⚠ Electron 33 的 BrowserWindow 只有 setIcon，没有 getIcon（量过：win.getIcon is not a function），
            所以"挂没挂上"只能数源码 —— 判据钉在 title / icon 成对那两行上：只写 `icon: APP_ICON` 太松，
            连 envInfo 里那句 `icon: APP_ICON ? …` 都能把它喂绿。 */
      const 挂了 = /title: APP_NAME,\s*\n\s*icon: APP_ICON,/.test(主源);
      rep3('这颗图标真读得开、256×256，而且建窗那一段确实挂上了（漏挂 = 任务栏还是 Electron 那颗默认蓝原子）',
        !!APP_ICON && !APP_ICON.isEmpty() && APP_ICON.getSize().width === 256 && 挂了,
        '图标=' + (APP_ICON ? APP_ICON.getSize().width + '×' + APP_ICON.getSize().height : '没读到') + ' 挂上=' + (挂了 ? '是' : '否'));
      rep3('这扇窗的标题栏写的就是 SanTian Canvas（窗口自己报出来的，不是源码里数出来的）',
        win.getTitle() === 'SanTian Canvas', '标题=' + win.getTitle());
      const bp = br.filter((r) => r.pass).length;
      out.brand = br.length + ' 条过了 ' + bp + ' 条';
      out.total = (+out.total || 0) + br.length;
      out.passed = (+out.passed || 0) + bp;
      out.fails = (out.fails || []).concat(br.filter((r) => !r.pass).map((r) => '[品牌] ' + r.name + ' :: ' + r.info));
    } catch (e) {
      out.brand = '跑不起来';
      out.total = (+out.total || 0) + 1;        /* 整趟崩了也要占一格，不然 total 和 passed 对不上，
                                                    "730 全绿 + 一条红" 这种数字没人看得出来 */
      out.fails = (out.fails || []).concat(['[品牌] 跑不起来 :: ' + ((e && e.message) || e)]);
    }
    /* 起动前那道闸（#398）：判据是纯函数，直接喂假 argv / 假 env 验两档。
       ⚠ 真起一个带 --inspect 的进程太重、还会把这一趟自测带跑偏；"包里真的带着它"那条在发布体检里验（明文可查）。 */
    try {
      const 闸 = require('./bootGuard.cjs');
      const 案 = [
        [{ argv: ['ManGoo.exe'], execArgv: [], env: {} }, false, '干净启动'],
        /* ⚠ 这一档是**实测形状**：Electron 把 --inspect 放在 process.argv 上，execArgv 反而是空的
           （2026-11-08 打包版实测）。第一版只扫 execArgv，真包里那道闸等于没装，就是这一档揪出来的。 */
        [{ argv: ['C:\\x\\ManGoo.exe', '--inspect=9229'], execArgv: [], env: {} }, true, 'argv 里的 --inspect'],
        [{ argv: ['electron.exe', '.', '--inspect-brk'], execArgv: [], env: {} }, true, 'argv 里的 --inspect-brk'],
        [{ argv: ['ManGoo.exe'], execArgv: ['--inspect=9229'], env: {} }, true, 'execArgv 里的 --inspect'],
        [{ argv: ['ManGoo.exe', '--remote-debugging-port=9222'], execArgv: [], env: {} }, true, '远程调试口'],
        [{ argv: ['ManGoo.exe'], execArgv: [], env: { NODE_OPTIONS: '--require ./x.js' } }, true, 'NODE_OPTIONS --require'],
        [{ argv: ['ManGoo.exe'], execArgv: [], env: { NODE_OPTIONS: '--max-old-space-size=4096' } }, false, '普通内存档放行'],
        [{ argv: ['ManGoo.exe', '--selftest'], execArgv: [], env: {} }, false, '自测参数不误伤'],
        [{ argv: ['C:\\Program Files\\ManGoo\\ManGoo.exe'], execArgv: [], env: {} }, false, '带空格的真路径不误伤']
      ];
      const 错 = 案.filter((x) => 闸(x[0]).拒 !== x[1]).map((x) => x[2]);
      const 样 = 案.map((x) => x[2] + '=' + (闸(x[0]).拒 ? '拒' : '放')).join(' ');
      out.启动闸 = 样;
      out.total = (+out.total || 0) + 1;
      if (错.length) out.fails = (out.fails || []).concat(['[启动闸] 该拒/该放的判反了 :: ' + 错.join('、') + '（' + 样 + '）']);
      else out.passed = (+out.passed || 0) + 1;
    } catch (e) {
      out.启动闸 = '跑不起来';
      out.total = (+out.total || 0) + 1;
      out.fails = (out.fails || []).concat(['[启动闸] 跑不起来 :: ' + ((e && e.message) || e)]);
    }
    out.canvas = await win.webContents.executeJavaScript(
      'JSON.stringify({w: app.canvas.clientWidth, h: app.canvas.clientHeight, nodes: app.doc.nodes.length, pool: !!document.getElementById("accpool"), secure: window.isSecureContext, desktop: !!window.desktop})', true);
    /* 选中图片节点后，生成面板必须出现（面板靠渲染帧驱动，桌面端单独验一次） */
    out.panel = await win.webContents.executeJavaScript(
      '(function(){ var n = app.doc.nodes.filter(function(x){return x.type==="image";})[0];' +
      ' app.cmd.selectOnly(n.id); var el=document.getElementById("genpanel");' +
      ' return new Promise(function(r){ requestAnimationFrame(function(){ requestAnimationFrame(function(){' +
      ' r(JSON.stringify({display: getComputedStyle(el).display, bound: app.genPanel.nodeId === n.id, sel: app.selection.size}));' +
      ' }); }); }); })()', true);
    out.desktopApi = await win.webContents.executeJavaScript(
      '(function(){var k=["readClipboardImage","httpPost","fetchAsDataUrl","saveMedia","saveImage","mediaPut","mediaRead","mediaRemove","accountCookies","accountLoggedIn","clearAccountCookies",' +
      '"partitionFor","evalInDoubao","evalInAccountPage","pasteImageToAccount","captureStart","capturePeek","captureStop","openExternal","envInfo","openMediaDir","setMediaDir","pickDir","saveMediaToDownloads","saveFile","saveToDownloads","bootTiming","bootMark","reportGuest","isElectron"];' +
      'var miss=k.filter(function(n){return typeof window.desktop[n]!=="function";});' +
      'return JSON.stringify(miss.filter(function(n){return n!=="isElectron"||window.desktop.isElectron!==true;})); })()', true);
    /* 这一条以前只往报告里写一行字，没人判红 —— 少暴露一条照样全绿。现在让它真拦一次：
       改 preload 时手滑覆盖掉一行（我这次就撞过：openMediaDir 被整行顶掉）当场见底。 */
    out.total = (+out.total || 0) + 1;
    if (out.desktopApi && out.desktopApi !== '[]') {
      out.fails = (out.fails || []).concat(['[桥接] preload 少暴露了这些方法 :: ' + out.desktopApi]);
    } else out.passed = (+out.passed || 0) + 1;
    /* 真挂一个 webview，看主进程能不能看到它的 guest 页面 */
    const wcBefore = webContents.getAllWebContents().length;
    await win.webContents.executeJavaScript(
      '(function(){var w=document.createElement("webview");w.src="https://example.com/";' +
      'w.style.cssText="position:fixed;left:-2000px;width:400px;height:300px";document.body.appendChild(w);return 1;})()', true);
    await new Promise(r => setTimeout(r, 3500));
    const guests = webContents.getAllWebContents().filter(wc => !wc.isDestroyed() && /example\.com/i.test(wc.getURL()));
    out.webview = {
      guests: guests.length,
      url: guests[0] ? guests[0].getURL() : null,
      wcDelta: webContents.getAllWebContents().length - wcBefore
    };
    /* 没有豆包窗口时，注入脚本必须给出明确错误而不是静默失败 */
    out.evalGuard = await win.webContents.executeJavaScript(
      'window.desktop.evalInDoubao("1+1").then(function(r){return JSON.stringify(r);})', true);
    await win.webContents.executeJavaScript(
      '(function(){var w=document.querySelector("webview");if(w)w.remove();return 1;})()', true);
    /* ---------------- 抓包分格（#349 多账号同时在飞，主进程这一半）----------------
       这一段是**真两扇页、真 CDP**：假账号 id 开两扇不同分区的 webview，A 先开抓、A 导航出自己那条请求，
       然后 B 才开自己那一格 —— 旧代码就在这一刻把全局那份缓冲换成 B 的，A 再 peek 是 0 条，
       症状长成"豆包那边图早就回来了，卡片却说没等到"。所以核心那一条判的是 **B 开抓之后 A 还在不在**。
       ⚠ 用的 id 只落在这个自测自己的 user-data-dir 里（跑自测都带 --user-data-dir），碰不到你的账号。 */
    const cap行 = [];
    const cap记 = (n, p, i) => cap行.push({ name: n, pass: !!p, info: String(i == null ? '' : i) });
    const 甲 = 'selftest-a', 乙 = 'selftest-b';
    const 问 = (js) => win.webContents.executeJavaScript(js, true);
    const 址 = (r) => (((r && r.requests) || []).map((q) => String(q.url || ''))).join(',');
    /* 现场清单：每扇活页在哪个分区、停在哪个地址 —— 找不到页时这一栏直接说出为什么，
       不用再跑一趟去猜是分区没设上、页没加载、还是挑页那一步认不出 guest */
    const 活页清单 = () => webContents.getAllWebContents().filter((w) => !w.isDestroyed())
      .map((w) => (partOf(w) || '（默认分区）') + ' @ ' + String(w.getURL() || '').slice(0, 34)).join(' ｜ ');
    const 歇 = (ms) => new Promise((r) => setTimeout(r, ms));
    try {
      /* 两扇 guest 各自的分区串（跟账号池建页算的是同一个），各给一个固定 id。
         ⚠ 注入那段脚本里只用 id 取元素：上一版把主进程的变量拼进了字符串（`'...[data-cap="' + p + '"]...'`），
         跑出来就是「p is not defined」—— 拼进注入串的东西一律先写成值，别留标识符。 */
      const 分区甲 = accountPartition(甲), 分区乙 = accountPartition(乙);
      await 问('(function(){function mk(p,i){var w=document.createElement("webview");w.setAttribute("partition",p);' +
        'w.setAttribute("src","https://example.com/");w.setAttribute("data-cap",p);w.id=i;' +
        'w.style.cssText="position:fixed;left:-2000px;width:400px;height:300px";document.body.appendChild(w);}' +
        'mk("' + 分区甲 + '","acCapA");mk("' + 分区乙 + '","acCapB");return 1;})()');
      /* 等的是状态（两扇都拿到了自己的 webContents 号），不是死等几秒 —— 新分区第一次加载没有缓存，快慢不稳。
         ⚠ 为什么不等"按分区认得到页"：`session.fromWebContents(guest).partition` 对 <webview> 的 guest 读出来
         是空的（这一趟的现场清单里六扇全写着「默认分区」，连本来就在账号分区里的那两扇豆包页也一样），
         所以认页只能像真实链路那样**每一枪先把自己那一扇钉回去**（reportGuest 报 号 + 分区）——
         下面 钉() 干的就是 AC.Pool.pin 那句话。 */
      const 有号 = () => 问('(function(){function n(i){try{var w=document.getElementById(i);' +
        'return (w && w.getWebContentsId) ? w.getWebContentsId() : 0;}catch(e){return 0;}}' +
        'return !!(n("acCapA") && n("acCapB"));})()');
      const 钉 = (i, 分区) => 问('(function(){var w=document.getElementById("' + i + '");' +
        'window.desktop.reportGuest(w.getWebContentsId(),"' + 分区 + '");return 1;})()');
      const 走 = (i, 路) => 问('document.getElementById("' + i + '").src="' + 路 + '";1');
      let 等页 = 0;
      while (!(await 有号()) && 等页++ < 32) await 歇(250);
      await 钉('acCapA', 分区甲);
      const 起甲 = await 问('window.desktop.captureStart("' + 甲 + '", true)');
      /* 导航要发生在 attach **之后**才进得了这份缓冲（URL 里带 upload：那条 GET 不会被域名闸筛掉） */
      await 走('acCapA', 'https://example.com/upload-' + 甲);
      await 歇(1500);
      await 钉('acCapA', 分区甲);
      const 看甲 = await 问('window.desktop.capturePeek("' + 甲 + '")');
      await 钉('acCapB', 分区乙);
      const 起乙 = await 问('window.desktop.captureStart("' + 乙 + '", true)');
      /* 关键这一眼：钉号此刻指着 B，A 那一格回头 peek 必须还看得见自己已经抓到的那些 */
      await 钉('acCapA', 分区甲);
      const 看甲2 = await 问('window.desktop.capturePeek("' + 甲 + '")');
      await 钉('acCapB', 分区乙);
      await 走('acCapB', 'https://example.com/upload-' + 乙);
      await 歇(1500);
      const 看乙 = await 问('window.desktop.capturePeek("' + 乙 + '")');
      cap记('B 那一格开抓之后，A 那一格已经抓到的请求一条都不许少（旧代码在这里整份冲掉 → 「图早回来了却说没等到」）',
        起甲 && 起甲.ok === true && 起乙 && 起乙.ok === true &&
        址(看甲).indexOf('upload-' + 甲) >= 0 && 址(看甲2).indexOf('upload-' + 甲) >= 0,
        '等了两扇页挂载=' + (等页 * 250) + ' 毫秒｜A 开=' + JSON.stringify(起甲).slice(0, 70) +
        '｜B 开=' + JSON.stringify(起乙).slice(0, 70) +
        '｜B 开之前 A 看到=' + 址(看甲).slice(0, 60) + '｜B 开之后 A 看到=' + 址(看甲2).slice(0, 60) +
        '｜活页=' + 活页清单().slice(0, 260));
      cap记('各拿各的：B 那一格只看得见 B 那条请求，不会把 A 那一格的流量读进自己（并发时不串号）',
        址(看乙).indexOf('upload-' + 乙) >= 0 && 址(看乙).indexOf('upload-' + 甲) < 0,
        'B 看到=' + 址(看乙).slice(0, 120) + '｜A 看到=' + 址(看甲2).slice(0, 70));
      const 停甲 = await 问('window.desktop.captureStop("' + 甲 + '")');
      const 停乙 = await 问('window.desktop.captureStop("' + 乙 + '")');
      let 还挂着 = 0;
      caps.forEach((c) => { try { if (c.wc && !c.wc.isDestroyed() && c.wc.debugger.isAttached()) 还挂着++; } catch (e) { void e; } });
      cap记('停止各收自己那一格；跑完之后一格都不许还附着 debugger（debugger 常驻在人家页面上是审计 B9 那条）',
        !!停甲 && Array.isArray(停甲.requests) && !!停乙 && Array.isArray(停乙.requests) && 还挂着 === 0,
        'A 停回 ' + ((停甲.requests || []).length) + ' 条（' + String((停甲.一格 || '')).slice(0, 20) + '）｜B 停回 ' +
        ((停乙.requests || []).length) + ' 条（' + String((停乙.一格 || '')).slice(0, 20) + '）｜还附着=' + 还挂着);
      /* 顺手量一件决定修法的事：把一扇 <webview> 从它此刻那格搬到另一格（账号池 parkFrame 那一手），
         guest 还是不是原来那个、页里我们写的变量还在不在。搬一次就换 guest = 切账号会把正在等图
         那一单的页重新加载一遍，症状就是「没找到网页窗口」（用户 2026-11-03 11:58 那份现场：
         新对话 ok（等了 1458 毫秒），他切到账号 B，紧接着 stage=window）。 */
      const 取号 = '(function(){try{return document.getElementById("acCapA").getWebContentsId()}catch(e){return 0}})()';
      const 号前 = await 问(取号);
      let 字前 = '（写不进去）';
      try { await webContents.fromId(号前).executeJavaScript('window.__搬="在";1', false); 字前 = '在'; } catch (e) { void e; }
      await 问('(function(){var h=document.createElement("div");h.id="acCapMove";' +
        'h.style.cssText="position:fixed;left:-21000px;top:0;width:400px;height:300px";' +
        'document.body.appendChild(h);h.appendChild(document.getElementById("acCapA"));return 1;})()');
      await 歇(1500);
      const 号后 = await 问(取号);
      let 字后 = '';
      try { 字后 = String(await webContents.fromId(号后).executeJavaScript('String(window.__搬||"没了")', false)); }
      catch (e) { 字后 = '读不到：' + String((e && e.message) || e).slice(0, 46); }
      out.搬页实测 = 'guest 号：搬前=' + 号前 + ' 搬后=' + 号后 +
        (号前 > 0 && 号前 === 号后 ? '（同一个）' : '（不是同一个）') + '｜页里那个变量：搬前=' + 字前 + ' 搬后=' + 字后;
      /* 这条量的是"为什么页不许搬"：搬一次 = 换 guest + 页面重新加载（11-03 实测号 62 → 64、变量没了）。
         断言按**实测到的事实**写（搬了就坏），哪天 Electron 改了行为、这一条变红，就是提醒我们可以重新考虑搬页。 */
      cap记('搬一扇 <webview> 到另一格（老 parkFrame 那一手）就是会换网页进程 + 重新加载 —— ' +
        '这条记下"页不许搬"的根据，账号池现在只改那一格的位置（下一条验它）',
        号前 > 0 && (号后 !== 号前 || 字后 !== '在'), out.搬页实测);
      /* 新设计靠的是"只改位置、不搬元素"：拿没被搬过的那一扇（B）验 —— 页里写一个变量，
         只改 style（placeShow / placePark 干的事），号必须还是那个号、变量必须还在。 */
      const 号B前 = await 问('(function(){try{return document.getElementById("acCapB").getWebContentsId()}catch(e){return 0}})()');
      try { await webContents.fromId(号B前).executeJavaScript('window.__位="在";1', false); } catch (e) { void e; }
      await 问('(function(){var w=document.getElementById("acCapB");' +
        'w.style.left="-25000px";w.style.width="620px";w.style.height="700px";return 1;})()');
      await 歇(800);
      const 号B后 = await 问('(function(){try{return document.getElementById("acCapB").getWebContentsId()}catch(e){return 0}})()');
      let 位后 = '';
      try { 位后 = String(await webContents.fromId(号B后).executeJavaScript('String(window.__位||"没了")', false)); }
      catch (e) { 位后 = '读不到：' + String((e && e.message) || e).slice(0, 46); }
      out.搬页实测 += '｜只改 CSS 那一扇：号 ' + 号B前 + ' → ' + 号B后 + '，页里那个变量=' + 位后;
      cap记('只改那一格的位置和尺寸（账号池现在唯一的动作）：网页进程必须是同一个、页里那个变量必须还在 —— ' +
        '这条绿了才说明"切账号 / 收抽屉不打断在飞的单子"是真成立',
        号B前 > 0 && 号B后 === 号B前 && 位后 === '在',
        '号 改前=' + 号B前 + ' 改后=' + 号B后 + '｜页里那个变量=' + 位后);
    } catch (e) {
      cap记('抓包分格这一趟跑得起来（两扇假分区页 + 真 CDP）', false, String((e && e.message) || e));
    }
    try { await 问('(function(){[].slice.call(document.querySelectorAll("[data-cap]")).forEach(function(w){w.remove();});return 1;})()'); } catch (e) { void e; }
    const cap过 = cap行.filter((r) => r.pass).length;
    out.抓包分格 = cap行.length + ' 条过了 ' + cap过 + ' 条';
    out.total = (+out.total || 0) + cap行.length;
    out.passed = (+out.passed || 0) + cap过;
    out.fails = (out.fails || []).concat(cap行.filter((r) => !r.pass).map((r) => '[抓包分格] ' + r.name + ' :: ' + r.info));
    /* 豆包探针（--douprobe）页里跑的那几段：在这儿拿**我们自己的页面**先跑一遍。
       真跑那一趟要是量到"0 件 / 没认出"，根本分不出是探针拼错了还是豆包页上真没有 —— 这几条钉的就是这一件事。
       ⚠ 不许在这一趟里碰任何第三方页：只用我们这扇画布窗（假 input 现造现删，系统文件框用桩顶住）。 */
    const DP = require('./douProbe.cjs');
    const 探源 = {};
    Object.keys(DP.探针).forEach((k) => { 探源[k] = String(DP.探针[k]); });
    const p行 = [];
    const p记 = (name, pass, info) => p行.push({ name: name, pass: !!pass, info: String(info == null ? '' : info) });
    const 探表 = JSON.stringify(探源);
    try {
      const 纯读 = JSON.parse(await win.webContents.executeJavaScript(
        '(function(){var S=' + 探表 + ';var 坏=[],出={},错=[];' +
        'Object.keys(S).forEach(function(k){try{出[k]=eval("("+S[k]+")");}catch(e){坏.push(k+" 编译不过："+e.message)}});' +
        '["pg快照","pg附件计数","pg菜单项","pg字底基","pg新句子","pg框清单","pg那一排","pg词底基","pg新短词"].forEach(function(k){' +
        '  try{var v=出[k]();if(!v||typeof v!=="object")错.push(k+" 回的不是对象");}catch(e){错.push(k+" 抛错："+e.message);}});' +
        'var 快=null;try{快=出.pg快照();}catch(e){}' +
        'return JSON.stringify({坏:坏,错:错,有文件框:Array.isArray(快&&快.文件框),址:String((快&&快.址)||"").slice(0,20),' +
        '有卡字段:!!(快&&("那一排卡" in 快)),底基:(function(){try{return 出.pg字底基()}catch(e){return null}})()}); })()', true));
      p记('探针那几段拼出去都编译得过（拼错一个变量名，真跑只会量到 0 件、不会点名）', 纯读.坏.length === 0, JSON.stringify(纯读.坏).slice(0, 200));
      p记('纯读那几段在我们页面上跑得不抛错、回的是对象', 纯读.错.length === 0, JSON.stringify(纯读.错).slice(0, 200));
      p记('pg快照 那份带得出"文件框清单"和"那一排卡"（结论全靠这两格）', 纯读.有文件框 === true && 纯读.有卡字段 === true, '址=' + 纯读.址);
      p记('pg字底基 抄得出一页短句的底账（拒绝句要比差值，不能把聊天内容当它回的话）',
        !!(纯读.底基 && 纯读.底基.条数 >= 0), JSON.stringify(纯读.底基));
      const 探跑 = JSON.parse(await win.webContents.executeJavaScript(
        '(function(){var S=' + 探表 + ';var P=HTMLInputElement.prototype,原=P.click,开了=0;' +
        'function 桩(){开了++;}' +
        'P.click=桩;window.__acP=undefined;' +
        'try{eval("("+S.pg探头+")")();' +
        ' var i=document.createElement("input");i.type="file";i.accept="video/mp4,.mp4";document.body.appendChild(i);' +
        ' i.click();var 抓=eval("("+S.pg探头读数+")")().抓;var 标=i.getAttribute("data-ac-p")==="1";' +
        ' eval("("+S.pg摘探头+")")();var 恢=(P.click===桩);i.remove();' +
        ' return JSON.stringify({几条:抓.length,accept:(抓[0]&&抓[0].accept)||"",收视频:/video|\\.mp4/i.test((抓[0]&&抓[0].accept)||""),标:标,原生几回:开了,恢复:恢});' +
        '}finally{P.click=原;}})()', true));
      p记('探头把文件框那一次 click 接下来（系统文件框一次都不许开）',
        探跑.几条 === 1 && 探跑.原生几回 === 0, JSON.stringify(探跑));
      p记('探头抄回那枚框的 accept（"收不收视频"就判这一格）', 探跑.收视频 === true, 探跑.accept);
      p记('探头给那枚框打上标记（CDP 才交得准是哪一枚，不会偷偷交给别的）', 探跑.标 === true, '标=' + 探跑.标);
      p记('摘探头把原型还回原来那一份（桩不许留在页上）', 探跑.恢复 === true, '恢复=' + 探跑.恢复);
      const 段 = DP.挑一段(MEDIA_DIR);
      p记('挑一段：从素材库里挑出来的一定是盘上真在的那一段（交文件要的是真路径）',
        段 === null || (段 && fs.existsSync(段.径) && 段.大小 >= 50 * 1024 && 段.大小 <= 30 * 1024 * 1024),
        段 ? (path.basename(段.径) + ' ' + Math.round(段.大小 / 1024) + 'KB') : ('素材库里没有 50KB~30MB 的视频：' + MEDIA_DIR));
    } catch (e) {
      p记('豆包探针这一趟自测跑得起来', false, String((e && e.message) || e));
    }
    const p过 = p行.filter((r) => r.pass).length;
    out.豆包探针 = p行.length + ' 条过了 ' + p过 + ' 条';
    out.total = (+out.total || 0) + p行.length;
    out.passed = (+out.passed || 0) + p过;
    out.fails = (out.fails || []).concat(p行.filter((r) => !r.pass).map((r) => '[豆包探针] ' + r.name + ' :: ' + r.info));
    out.clipboard = await win.webContents.executeJavaScript(
      'window.desktop.readClipboardImage().then(function(r){ return "bridge:" + (r === null ? "empty" : String(r).slice(0, 22)); }).catch(function(e){ return "ERR " + e.message; })', true);
  } catch (err) {
    out.error = String((err && err.message) || err);
  }
  console.log('SELFTEST ' + JSON.stringify(out, null, 2));
  boot('SELFTEST total=' + out.total + ' passed=' + out.passed +
    ' fails=' + JSON.stringify(out.fails || []) + ' desktopApi=' + (out.desktopApi || ''));
  /* electron.exe 是 GUI 子系统，从别处拉起来时 stdout 会丢（真机踩过：跑完了但一个字都看不到）。
     结果同时落一份到临时目录，自测才有条能看的出口。 */
  try {
    fs.writeFileSync(path.join(app.getPath('temp'), 'ac-selftest.json'), JSON.stringify(out, null, 2), 'utf8');
    boot('wrote ac-selftest.json');
  } catch (e) { console.log('SELFTEST WRITE FAIL ' + (e && e.message)); boot('WRITE FAIL ' + (e && e.message)); }
  app.quit();
}

/* 启动有多慢：渲染进程第一帧上屏后把打点交回来（AC.bootReport，见 src/core/util.js）。
   只有真慢（项目主页超过 1.2 秒才出现）才往 %TEMP%\ac-boot.log 写一行阶段拆解 ——
   用户不用复现，日志里就写着"是哪一步挡住了项目主页"。 */
function logBoot(r) {
  if (!r || !r.homeFirstFrame) return r;
  const t0 = Math.min(MAIN_BT[0].t, r.origin || MAIN_BT[0].t);
  const line = 'BOOT 项目主页 ' + r.homeFirstFrame + 'ms ｜ 页面跑第一行 JS 之前 ' + (r.preDoc == null ? '?' : r.preDoc) +
    'ms ｜ 主进程 ' + MAIN_BT.map((x) => x.n + '=' + (x.t - t0) + 'ms').join(' → ') +
    ' ｜ 步骤 ' + (r.steps || '') +
    (r.longTasks && r.longTasks.length ? ' ｜ 长任务 ' + r.longTasks.join(',') : '');
  /* 每次开机都留这一行（%TEMP% 里、一行、超过 256KB 自动砍旧）：他说"今天开得好慢"时不用复现，
     日志里就写着这一次慢在哪一段。真慢的那一行前面会多一个「★慢」的记号，方便一眼看到。 */
  boot((r.homeFirstFrame > 1200 || r.ms > 4000 ? '★慢 ' : '') + line);
  return r;
}

ipcMain.handle('desktop:bootTiming', (e, r) => { try { logBoot(r); } catch (err) { void err; } return 1; });

/* 启动阶段的"实时"落点：渲染进程发一行我记一行。它要是后面把自己堵死了，这些行还在 */
ipcMain.on('desktop:bootMark', (e, s) => { if (SELFTEST || PERF) boot('  · ' + s); });

async function reportBoot(win) {
  try {
    const s = await win.webContents.executeJavaScript(
      'JSON.stringify(window.AC && AC.bootReport ? AC.bootReport() : {}) || "{}"', true);
    let r = {};
    try { r = JSON.parse(s) || {}; } catch (e) { r = { parseFail: String(s).slice(0, 200) }; }
    return r;
  } catch (e) { return { err: String((e && e.message) || e) }; }
}

/* 压测模式下给启动装几个"快照"：页面 load 事件迟迟不来时（用户的"等好一阵"就是这种），
   光等 did-finish-load 什么也看不到，所以按点到页面里问一次现状 —— 走到第几步、几个 <img> 没回来。 */
function bootSnaps(win) {
  [2000, 5000, 10000, 20000, 40000].forEach((ms) => setTimeout(() => {
    win.webContents.executeJavaScript(
      '(function(){ var q = function (n) { return n ? n() : null; };' +
      ' return JSON.stringify({ ready: document.readyState,' +
      ' bt: (window.__bt || []).map(function (m) { return m.n + "=" + m.t; }).slice(-4),' +
      ' imgs: document.images.length,' +
      ' notDone: Array.prototype.filter.call(document.images, function (i) { return !i.complete; }).length,' +
      ' head: (document.images[0] && String(document.images[0].src).slice(0, 28)) || "",' +
      ' media: (window.AC && AC.Media && q(AC.Media.stats)) || null }); })()', true)
      .then((s) => boot('BOOT 快照@' + ms + 'ms ' + String(s).slice(0, 420)))
      .catch((e) => boot('BOOT 快照@' + ms + 'ms 取不到：' + (e && e.message)));
  }, ms));
}

/* 豆包参考视频探针（--douprobe）：只量不改，细节在 douProbe.cjs 文件头。
   结论 %TEMP%\ac-douprobe.json + 实拍 %TEMP%\ac-douprobe.png，跑完自己关。
   ⚠ 这一趟用的是他**真那份**账号页（cookies 在真 userData 里），所以不带 --user-data-dir，
     而且必须先把软件关掉再跑（同一份数据目录开两开会抢 LevelDB 锁）。 */
async function runProbe(win) {
  const 说 = (s) => {
    boot(s); console.log(s);
    /* electron.exe 是 GUI 子系统，从 .bat 里拉起来 stdout 他一个字都看不见 —— 同一句话也打到界面上，
       尤其"请你自己在豆包那一页点一下"那一句，看不见就等于这一趟白跑。 */
    try {
      win.webContents.executeJavaScript('try{AC.ui.toast(' + JSON.stringify(String(s)) + ',1);}catch(e){}', true);
    } catch (e) { void e; }
  };
  说('DOUPROBE 开始（这一趟不打字、不按回车、不点发送）');
  let r = null;
  try {
    r = await require('./douProbe.cjs').run({
      win: win, getGuest: webGuest, byId: accountGuest, capHolding: capHolding,
      mediaDir: MEDIA_DIR, 说: 说, 人工秒: PROBE_手点, 指定文件: PROBE_MP4
    });
  } catch (e) {
    说('DOUPROBE 抛错 ' + String((e && e.message) || e));
  }
  await new Promise((r2) => setTimeout(r2, 300));
  app.quit();
  return r;
}

/* 压测：跑 tests/perf.js 那一套场景，报告落 %TEMP%/ac-perf.json。
   窗口不在前台时 Chromium 会把定时器钳到一分钟一档，异步补图档就停住了 —— 上面的
   backgroundThrottling 已经给压测关掉，这里再每 8 秒念一次进度，好看出卡在哪个场景。 */
async function runPerf(win) {
  const out = { when: new Date().toISOString() };
  try {
    boot('PERF start');
    /* --perf-opt={seed:500}：先给这份临时目录造一个 500 张 2K 图的工程（原图 + 小图档都落盘）再退，
       后面拿同一份目录量启动 —— 启动快不快，只有在真规模的工程上量才算数。 */
    const mSeed = /["'{,]?seed:(\d+)/.exec(PERF_OPT);
    if (mSeed) {
      out.seed = await win.webContents.executeJavaScript('window.AC.Perf.seed(' + mSeed[1] + ')', true);
      boot('SEED 完成 ' + JSON.stringify(out.seed));
      app.quit();
      return;
    }
    if (/\bboot:1\b/.test(PERF_OPT)) {
      /* 只量启动：等"主页第一帧"那个点落进数组再收（渲染进程排两帧 rAF 才上屏） */
      await new Promise((r) => setTimeout(r, 2600));
      out.boot = await reportBoot(win);
      console.log('BOOT ' + JSON.stringify(out, null, 2));
      boot('BOOT 报告：' + JSON.stringify((out.boot && out.boot.steps) || out.boot).slice(0, 700));
      try { fs.writeFileSync(path.join(app.getPath('temp'), 'ac-perf.json'), JSON.stringify(out, null, 2), 'utf8'); } catch (e) { void e; }
      app.quit();
      return;
    }
    out.boot = await reportBoot(win);
    const poke = win.webContents.executeJavaScript(
      '((window.acPerf && window.acPerf(' + (PERF_OPT || '{}') + ')) || Promise.resolve(\'{"error":"没有压测台 tests/perf.js"}\'))', true);
    let last = '', tries = 0;
    while (tries++ < 450) {
      const ended = await Promise.race([
        poke.then(function () { return true; }, function () { return true; }),
        new Promise(function (r) { setTimeout(function () { r(false); }, 8000); })
      ]);
      if (ended) break;
      let p = '';
      try { p = await win.webContents.executeJavaScript('String(window.__perfNote || "压测还没开始")', true); }
      catch (e) { p = '读进度失败：' + (e && e.message); }
      boot((p === last ? '还在 ' : '压测 → ') + p);
      last = p;
    }
    if (tries >= 450) boot('压测 60 分钟没跑完，放弃等待');
    const raw = await poke;
    try { out.report = typeof raw === 'string' ? JSON.parse(raw) : raw; }
    catch (e) { out.raw = String(raw).slice(0, 4000); }
  } catch (err) {
    out.error = String((err && err.message) || err);
  }
  console.log('PERF ' + JSON.stringify(out, null, 2));
  boot('PERF done ' + (out.error || ''));
  try {
    fs.writeFileSync(path.join(app.getPath('temp'), 'ac-perf.json'), JSON.stringify(out, null, 2), 'utf8');
    boot('wrote ac-perf.json');
  } catch (e) { boot('PERF WRITE FAIL ' + (e && e.message)); }
  app.quit();
}

/* 截图模式：把窗口内容存成 PNG，便于我核对桌面版实际长相。
   --pool 时打开登录窗口；账号库是空的话临时挂一个预览账号，截完还原，不留在用户数据里 */
async function shoot(win, file, withPool) {
  let temp = null;
  try {
    if (withPool) {
      temp = await win.webContents.executeJavaScript(
        '(function(){' +
        ' if (AC.Accounts.list().length) return "keep";' +
        ' window.__accBefore = localStorage.getItem("ac.accounts.v1");' +
        ' var a = AC.Accounts.add({ name: "预览", provider: "doubao", loginUrl: "https://www.doubao.com/" });' +
        ' AC.Accounts.setActive(a.id); AC.Pool.open();' +
        ' return "temp";' +
        ' })()', true);
      await new Promise(r => setTimeout(r, 8000));   /* 等豆包页面加载 */
    }
    /* --seedhome：往这份临时 profile 里垫几个文件夹和项目，好核对「我的项目」那一屏的长相。
       只活在 --user-data-dir 指过来的临时目录里，正式用法碰不到。 */
    if (process.argv.includes('--seedhome')) {
      win.setContentSize(2400, 1320);   /* 按参考截图那种宽窗口看居中效果 */
      await win.webContents.executeJavaScript(
        '(function(){' +
        ' var d1 = AC.Projects.createFolder(null); AC.Projects.createFolder(null);' +
        ' var nm = ["未命名项目", "3D预演台", "创作剧本", "拆分分镜"];' +
        ' nm.forEach(function (s, i) {' +
        '   var p = AC.Projects.createProject(s, i === 3 ? d1.id : null);' +
        '   p.mtime = Date.now() - (i + 1) * 3600e3 * 6;' +
        ' });' +
        ' AC.Projects.save ? AC.Projects.save() : 0;' +
        (process.argv.includes('--into')
          ? ' AC.Home.hide(); app.openProject(AC.Projects.children(null).filter(function (x) { return x.kind === "proj"; })[0]);' +
            ' var nn = app.cmd.addNode("image", -190, -110, {}); nn.name = "图片5";' +
            ' app.cmd.selectOnly(nn.id); app.camera.setScale(1.6);' +
            ' app.camera.x = nn.x - 90; app.camera.y = nn.y - 170; app.renderer.invalidate();'
          : ' AC.Home.show();') +
        ' return JSON.stringify([AC.Projects.list().length, AC.Home.debug()]);' +
        ' })()', true).then((r) => boot('seedhome ok ' + r), (e) => boot('seedhome FAIL ' + (e && e.message)));
      await new Promise(r => setTimeout(r, 1200));
    }
    /* --seedapi：往这份临时 profile 里垫两个接口账号 + 几条模型，好核对「设置」三栏那一屏的长相。
       真实 profile 里已经有账号时直接跳过，不会把探针账号塞进用户数据。--pg= 指到哪一页。 */
    if (process.argv.includes('--seedapi')) {
      const rawPg = (process.argv.find(a => a.startsWith('--pg=')) || '--pg=api').slice(5);
      const pg = ['api', 'image', 'video', 'dir', 'about'].includes(rawPg) ? rawPg : 'api';
      /* --empty：选中的是那条"没起名、也没填地址"的账号 —— 用来看空着的那一格长什么样（眼睛平时也在） */
      const open = pg === 'api'
        ? (process.argv.includes('--empty') ? 'AC.Settings.show("api", AC.Accounts.list()[2].id);' : 'AC.Settings.show("api", a.id);')
        : 'AC.Settings.show(' + JSON.stringify(pg) + ');';
      const seedJs =
        '(function(){ try {' +
        ' if (AC.Accounts.list().length) return "keep";' +
        ' var a = AC.Accounts.add({ name: "apinebula", provider: "openai", base: "https://apinebula.ai/v1",' +
        '   apiKey: "sk-abcdef123456", status: "通了",' +
        '   models: [{ id: "gpt-6.1-sol666", image: true, video: false, fromApi: true },' +
        '     { id: "claude-opus-4.6", image: true, video: false, fromApi: true },' +
        '     { id: "doubao-seedream-4-0", image: true, video: true, fromApi: true },' +
        /* 这一条没打 fromApi = 手动填的模型 ID，「图片模型」那一页它的点是灰的 */
        '     { id: "shoutian-de-self", image: true, video: false }],' +
        '   model: "gpt-6.1-sol666", videoModel: "doubao-seedream-4-0" });' +
        ' AC.Accounts.add({ name: "中转站", provider: "openai", base: "https://lokali.se/v1",' +
        '   apiKey: "sk-lokaliiiiii77", status: "未测试",' +
        '   models: [{ id: "jimeng-4-0", image: true, video: false }], model: "jimeng-4-0" });' +
        /* 第三条故意不起名字、也没拉到模型：核对「服务商N」和那颗灰点 */
        ' AC.Accounts.add({ name: "", provider: "openai", base: "", apiKey: "", models: [] });' +
        ' AC.Home.hide(); ' + open +
        /* --dirty：往名字格里打几个字（不点保存）+ 把光标放进密钥格，
           用来核对"未保存"和"聚焦时是打点不是原文"那两副长相 */
        (process.argv.includes('--dirty')
          ? ' var nm = document.querySelector(\'.st-api[data-id="\' + a.id + \'"] [data-a="rename"]\');' +
            ' nm.value = "apinebula 改到一半";' +
            ' nm.dispatchEvent(new Event("input", { bubbles: true }));' +
            ' var kf = document.querySelector(\'.st-api[data-id="\' + a.id + \'"] [data-a="key"]\');' +
            ' kf.focus();'
          : '') +
        ' return "seeded";' +
        ' } catch (e) { return "ERR " + (e && e.message) + " @ " + String((e && e.stack) || "").split("\\n")[1]; }' +
        ' })()';
      await win.webContents.executeJavaScript(seedJs, true)
        .then((r) => boot('seedapi ok ' + r),
          /* 拼出来的那段脚本自己出语法错时，Electron 只回一句"failed to execute"，
             什么也看不出来 —— 所以失败就把脚本原文吐进日志，一眼看到断在哪一行 */
          (e) => boot('seedapi FAIL ' + (e && e.message) + '\n' + seedJs));
      await new Promise(r => setTimeout(r, 900));
    }
    const img = await win.webContents.capturePage();
    require('fs').writeFileSync(file, img.toPNG());
    console.log('SHOT ' + file + ' ' + img.getSize().width + 'x' + img.getSize().height);
  } catch (err) {
    console.log('SHOT ERROR ' + (err && err.message));
  }
  if (temp === 'temp') {
    try {
      await win.webContents.executeJavaScript(
        'AC.Pool.close(); AC.Accounts.list().forEach(function (a) { AC.Accounts.remove(a.id); });' +
        'if (window.__accBefore === null) localStorage.removeItem("ac.accounts.v1");' +
        'else localStorage.setItem("ac.accounts.v1", window.__accBefore); 1;', true);
      await new Promise(r => setTimeout(r, 300));
    } catch (err) { void err; }
  }
  app.quit();
}

/* 一个数据目录只许开一个实例（2026-10-20 那条"打开软件黑屏 6 秒"的真因）：
   第二个实例起来时，两个进程抢同一份 Local Storage 的 LevelDB 锁 —— 实测第二开那一次
   页面第一句 `localStorage.getItem` 要等 5593 毫秒（整扇窗黑着），第一开只要 37 毫秒。
   更别说是把工程清单写坏的风险。所以第二开默认不再另起一扇，只把已经开着的那扇提到前面。

   ⚑ 但"抢不到锁就闷头退出"不行（用户 2026-10-20 硬要求：启动可以慢，「我的项目」那一屏必须显示出来）：
   占着锁的那一开要是已经僵住、或者一扇窗都没有（他机器上挂着 10/13、10/14 的僵尸实例就是这么来的），
   点图标就会"什么也没发生"。所以第二开先**等对方应一声** —— 收到 second-instance 的那一开往临时目录
   写一张回执；2.5 秒内等到回执才退（它的窗口会被提到前面），等不到就自己起来。
   最坏情况是慢一点（那一开没起来，本开要重走一遍），但绝不会没有画面。 */
const ACK = path.join(require('os').tmpdir(), 'ac-huabu-ack-' +
  crypto.createHash('md5').update(String(app.getPath('userData'))).digest('hex').slice(0, 10) + '.tmp');
/* ⚠ 这个起点必须取在 requestSingleInstanceLock() **之前**：抢锁那一句当场就会惊动对面，
   对面的回执可能在我们进 whenReady 之前就落好了（实测早 82 毫秒）—— 起点取晚了就把"已经应过"
   当成"没应"，白等 2.5 秒还多开一扇。 */
const START_AT = Date.now();
function ackNow() { try { fs.writeFileSync(ACK, String(Date.now())); } catch (e) { void e; } }
function ackSince(t0) { try { return fs.statSync(ACK).mtimeMs > t0; } catch (e) { return false; } }

/* 自测 / 压测那一开**绝不参与**"第二开把窗口提给已经开着的那一开"这套交接：
   它自己跑完就该自己出报告。跟着交接走的话，只要他软件正开着，自测那一开就一声不出地退掉
   （2026-10-20 他真机测并行那几轮，我这边两次跑自测都是空的 —— 窗口被他那一开接走了）。 */
const ONLY = (SELFTEST || PERF || PROBE) ? true : app.requestSingleInstanceLock();
if (ONLY) {
  app.on('second-instance', () => {
    ackNow();                        // 先应一声：新来的那一开看见回执才肯退
    const ws = mainWindows();
    if (!ws.length) {
      /* 一扇画布窗都没有：当场补一扇，并且**把它摆到他眼前** —— 后台进程新开的窗默认不抢前台，
         他点了图标却看不见，就又是一次"软件打不开"。（show()/focus() 只对自己这扇画布窗做，
         无头帮手窗碰不得，见 mainWindows() 上面那段。） */
      const w = createWindow();
      w.show(); w.focus();
      try { app.focus({ steal: true }); } catch (e) { void e; }
      boot('第二开来了但这边一扇画布窗口都没有 —— 当场补开一扇，并把它提到前面');
      return;
    }
    for (let i = 0; i < ws.length; i++) {
      if (ws[i].isMinimized()) ws[i].restore();
      ws[i].show();
      ws[i].focus();
    }
  });
}

let startedUp = false;
function startUp() {
  if (startedUp) return;
  startedUp = true;
  mmark('whenReady');
  readMediaDir();          // 他换过素材文件夹的话，这里先把它读回来（后面协议、落盘、报数都问这一个变量）
  /* 换到的是外接盘、那次没插上：这里绝不能崩，一崩整扇窗口都起不来。
     建不出来就先开着，落盘那一步自己会报错 —— 反正原处那份没删，点「改回默认路径」就全回来了。 */
  try { fs.mkdirSync(MEDIA_DIR, { recursive: true }); } catch (e) { boot('MEDIA-DIR ' + String((e && e.message) || e)); }
  protocol.handle('acmedia', serveMedia);
  mmark('协议就位');
  const win = createWindow();
  mmark('已发导航');
  /* 导航到哪儿了：主进程这边看到的这几个点，跟渲染进程那句「页面跑第一行 JS 之前」对起来，
     才知道那 6 秒是"窗口开出来了页面还没来"还是"页面自己没跑起来" */
  win.webContents.once('did-start-navigation', () => mmark('开始导航'));
  win.webContents.once('dom-ready', () => mmark('DOM就绪'));
  win.webContents.once('did-finish-load', () => mmark('load完'));
  if (PERF) bootSnaps(win);
  win.webContents.on('render-process-gone', (e, d) => boot('RENDERER GONE ' + JSON.stringify(d)));
  win.webContents.on('did-fail-load', (e, code, text) => boot('FAIL-LOAD ' + code + ' ' + text));
  const shotArg = process.argv.find(a => a.startsWith('--shot='));
  win.webContents.once('did-finish-load', () => {
    setTimeout(() => {
      if (SELFTEST) runSelfTest(win);
      else if (PERF) runPerf(win);
      else if (PROBE) runProbe(win);
      else if (shotArg) shoot(win, path.resolve(__dirname, shotArg.slice(7)), process.argv.includes('--pool'));
      /* 平时开软件不用主进程去问：页面第一帧上屏后自己把启动打点递回来（desktop.bootTiming → logBoot） */
    }, 700);
  });
  app.on('activate', () => {
    if (!mainWindows().length) {
      const w = createWindow();
    }
  });
}

app.whenReady().then(() => {
  if (ONLY) { startUp(); return; }
  /* 没抢到锁：等已开着的那一开应一声（它收到 second-instance 会写这张回执）。
     等到 → 这一开退，画面交给它；2.5 秒等不到 → 那一开僵了或根本没窗口，这一开自己起来。
     回执新不新跟 START_AT（抢锁之前那一刻）比，不是跟现在比 —— 见上面那段注释。 */
  const deadline = Date.now() + 2500;
  const waitAck = () => {
    if (ackSince(START_AT)) { boot('第二开已退：已开的那一开回应了（它的窗口已经提到前面）'); app.quit(); return; }
    if (Date.now() > deadline) {
      let why = '';
      try { const st = fs.statSync(ACK); why = '回执在但过期 mtime=' + Math.round(st.mtimeMs) + ' 起点=' + START_AT; }
      catch (e) { why = '没这张回执文件：' + ACK; }
      boot('第二开接管：2.5 秒没等到已开那一开的回应（' + why + '）—— 它八成僵住了，这一开自己起来把页面显示出来');
      startUp();
      return;
    }
    setTimeout(waitAck, 150);
  };
  waitAck();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
