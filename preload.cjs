'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/* #397：这一份是**客户包**还是**测试包**（主进程按 tests/ 在不在算出来，见 main.cjs 的 additionalArguments）。
   渲染层只认这两个值，自己不碰盘 —— 客户机上这一格是 0，账号抽屉那一排标定入口就不给了。 */
const __acDev = process.argv.includes('--ac-dev=1');

contextBridge.exposeInMainWorld('desktop', {
  isElectron: true,
  /* 测试包 true / 客户包 false（不是 undefined —— 页面据此决定给不给那一排标定入口，见 AC.calibUi） */
  acDev: __acDev,
  readClipboardImage: () => ipcRenderer.invoke('desktop:readClipboardImage'),
  /* T5-B：服务器下发的“配方”（上次同步拿到的那个版本）；拿不到就是 null，页面用内置那份 */
  recipe: () => ipcRenderer.invoke('desktop:recipe'),
  readClipboardText: () => ipcRenderer.invoke('desktop:readClipboardText'),
  /* 同步：账号库的读写本来就是同步的，异步会留出"关窗前那一次没加密就落盘"的缝（审计 E） */
  secret: (op, text) => ipcRenderer.sendSync('desktop:secret', { op: String(op || ''), text: String(text || '') }),
  httpPost: (url, headers, body, timeoutMs) => ipcRenderer.invoke('desktop:httpPost', url, headers, body, +timeoutMs || 0),
  httpGet: (url, headers, timeoutMs) => ipcRenderer.invoke('desktop:httpGet', url, headers, +timeoutMs || 0),
  fetchAsDataUrl: (url, opts) => ipcRenderer.invoke('desktop:fetchAsDataUrl', url, opts),
  saveMedia: (url, ext, headers) => ipcRenderer.invoke('desktop:saveMedia', url, ext, headers),
  saveImage: (src, mime) => ipcRenderer.invoke('desktop:saveImage', src, mime),
  saveFile: (name, src) => ipcRenderer.invoke('desktop:saveFile', name, src),
  mediaPut: (kind, ref, dataUrl) => ipcRenderer.invoke('desktop:mediaPut', kind, ref, dataUrl),
  mediaRead: (kind, ref) => ipcRenderer.invoke('desktop:mediaRead', kind, ref),
  mediaRemove: (ref) => ipcRenderer.invoke('desktop:mediaRemove', ref),
  accountCookies: (id, provider) => ipcRenderer.invoke('desktop:accountCookies', id, provider),
  accountLoggedIn: (id, provider) => ipcRenderer.invoke('desktop:accountLoggedIn', id, provider),
  setAccountCookies: (id, cookies, defaultUrl, provider) => ipcRenderer.invoke('desktop:setAccountCookies', id, cookies, defaultUrl, provider),
  flushAccountCookies: (id, provider) => ipcRenderer.invoke('desktop:flushAccountCookies', id, provider),
  restoreAccountCookies: (id, provider) => ipcRenderer.invoke('desktop:restoreAccountCookies', id, provider),
  runInAccount: (id, script, navUrl, hardMs) => ipcRenderer.invoke('desktop:runInAccount', id, script, navUrl, hardMs),
  clearAccountCookies: (id) => ipcRenderer.invoke('desktop:clearAccountCookies', id),
  openExternal: (url) => ipcRenderer.invoke('desktop:openExternal', url),
  envInfo: () => ipcRenderer.invoke('desktop:envInfo'),
  openMediaDir: () => ipcRenderer.invoke('desktop:openMediaDir'),
  /* 启动各阶段花了多少毫秒交给主进程写日志（只有真慢才写，见 main.cjs 的 logBoot） */
  bootTiming: (r) => ipcRenderer.invoke('desktop:bootTiming', r),
  /* 每走到一个启动阶段就发一行：不等回信，所以后面真把主线程堵死了，这些行也已经落盘 */
  bootMark: (s) => ipcRenderer.send('desktop:bootMark', String(s)),
  setMediaDir: (dir) => ipcRenderer.invoke('desktop:setMediaDir', dir),
  partitionFor: (id) => ipcRenderer.invoke('desktop:partitionFor', id),
  /* 把"这一单要用哪一扇网页窗口"报给主进程：号 + 它的 partition（persist:doubao-<账号>）。
     账号池会留着最近用过的几扇不销毁，注入/抓包必须认准这一扇，不能"第一个是豆包域名的就算"；
     partition 是给那一扇**还在加载**时兜底用的（见 main.cjs 的 webGuest：宁可不发，也不发到别人账号上） */
  reportGuest: (id, part) => ipcRenderer.invoke('desktop:reportGuest', +id || 0, String(part || '')),
  evalInDoubao: (code) => ipcRenderer.invoke('desktop:evalInDoubao', code),
  /* 标定用：读「这一张卡」那一扇页的结构（按分区找，不筛域名），Muse / DOLA / GPT 也读得到 */
  evalInAccountPage: (id, code) => ipcRenderer.invoke('desktop:evalInAccountPage', id, code),
  pasteImageToDoubao: (src) => ipcRenderer.invoke('desktop:pasteImageToDoubao', src),
  /* 同一件事的按账号那一条：Muse / DOLA / GPT 那一页不在豆包那份域名名单里，只能按分区找页 */
  pasteImageToAccount: (id, src) => ipcRenderer.invoke('desktop:pasteImageToAccount', id, src),
  /* 把盘上那段视频**真交**给那一页自己的文件框（#338 参考视频：CDP 的 setFileInputFiles，
     页里 fetch 我们那条 acmedia 地址会被自己的 CORS 闸拦下 —— 那道闸是审计 E 加的，不动） */
  /* 第三个参数是文件框选择器（Muse 配方；豆包不传 = 主进程按老口径找） */
  fileToAccountPage: (id, src, sel) => ipcRenderer.invoke('desktop:fileToAccountPage', id, src, sel),
  /* 把那一页重载一次：Muse 停在根路径时上一单挂在框那一排的附件不会自己没（#342） */
  reloadAccountPage: (id) => ipcRenderer.invoke('desktop:reloadAccountPage', id),
  /* 发送最后那一回由主进程代打代按（受信事件）：{text, enter} → 粘贴那段字 + 按一次真回车 */
  doubaoTrusted: (opt) => ipcRenderer.invoke('desktop:doubaoTrusted', opt),
  saveToDownloads: (name, text) => ipcRenderer.invoke('desktop:saveToDownloads', name, text),
  pickDir: (title) => ipcRenderer.invoke('desktop:pickDir', title),
  saveMediaToDownloads: (name, src, dir) => ipcRenderer.invoke('desktop:saveMediaToDownloads', name, src, dir),
  /* 抓包按**账号一格**：start 带 id + 是不是标定那一趟（cal），peek/stop 也要带同一个 id ——
     不带的那些还是"此刻钉着的那一扇"那一格，行为跟以前一样。 */
  captureStart: (id, cal) => ipcRenderer.invoke("desktop:captureStart", id, cal),
  capturePeek: (id) => ipcRenderer.invoke('desktop:capturePeek', id),
  captureStop: (id) => ipcRenderer.invoke('desktop:captureStop', id),
  /* 原子文件工程存储（突破 localStorage 配额并支持异步落盘） */
  storeReadSync: (key) => ipcRenderer.sendSync('desktop:storeReadSync', String(key || '')),
  storeWrite: (key, text) => ipcRenderer.invoke('desktop:storeWrite', String(key || ''), String(text == null ? '' : text)),
  storeWriteSync: (key, text) => ipcRenderer.sendSync('desktop:storeWriteSync', String(key || ''), String(text == null ? '' : text)),
  storeRemove: (key) => ipcRenderer.invoke('desktop:storeRemove', String(key || '')),
  storeListKeys: () => ipcRenderer.invoke('desktop:storeListKeys'),
  /* 媒体库未使用素材扫描与回收站清理 */
  mediaScanOrphans: (activeRefs, minAgeDays) => ipcRenderer.invoke('desktop:mediaScanOrphans', Array.isArray(activeRefs) ? activeRefs : [], +minAgeDays || 0),
  mediaPruneOrphans: (names) => ipcRenderer.invoke('desktop:mediaPruneOrphans', Array.isArray(names) ? names : []),
  /* GitHub Releases 软件更新 */
  updateCheck: () => ipcRenderer.invoke('desktop:updateCheck'),
  updateApply: () => ipcRenderer.invoke('desktop:updateApply'),
  updateLastInfo: () => ipcRenderer.invoke('desktop:updateLastInfo'),
  onUpdateProgress: (cb) => {
    const h = (e, d) => { try { if (typeof cb === 'function') cb(d); } catch (err) { void err; } };
    ipcRenderer.on('desktop:updateProgress', h);
    return () => ipcRenderer.removeListener('desktop:updateProgress', h);
  }
});
