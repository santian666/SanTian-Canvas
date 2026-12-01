(function (AC) {
  'use strict';

  /* ---------------- 媒体库：图片 / 视频的字节不进文档 ----------------
     节点里只存 med://<id.ext>（三十来个字符），字节放在后端：
     桌面版 = userData/media 里的一个文件（画的时候直接走 acmedia://），浏览器版 = IndexedDB。
     为什么要这么绕：一张 2560×1440 存成 dataURL 是 0.4~0.9MB（PNG 截图 3~8MB），
     8 张就是 7.1MB 的整档 JSON，而撤销历史保留 120 份整档快照 —— 850MB 起步的字符串，
     这就是"连 8 张图就卡顿、然后崩溃"的根因。换成引用之后 1500 个节点的 JSON 只有几百 KB。
     为什么桌面版必须落文件：桌面版是 file:// 打开的，Chromium 在这个来源下禁 IndexedDB，
     写库静默失败，字节就只活在内存里 —— 一重开工程报「这张图的内容没找到」（2026-10-13 真机）。 */

  var DB_NAME = 'ac-media', STORE = 'bytes', VER = 1;
  var mem = new Map();       // ref -> dataURL：画的时候只能同步取，读过的都留在这儿
  var memT = new Map();      // 'T|' + ref -> 小图档地址（二十来 KB，开档靠它，不用碰原图）
  var inflight = {};         // ref -> Promise，避免同一张图被反复问后端
  var dbPromise = null;
  var lost = {};             // 后端读不到的引用（图丢了，画布上显示占位而不是空白）
  var lostN = {};            // ref -> 已经试过几次：退避越拖越久，别每帧去敲一次盘
  var readErr = {};          // ref -> 后端说的"为什么读不到"（ENOENT 真没有 / EIO 外接盘掉了一下，排查上是两回事）
  /* 一次读失败**不许永久判死**（审计 B5）：外接盘 / OneDrive 掉一帧、或者字节的落盘比这次读晚了一步，
     以前这条引用到重启之前都画不出来（卡片黑着、又没有一句提示，看着他像软件坏了）。
     现在按 6 秒起退避重试，最多拖到 1 分钟一次 —— 几百张丢字的卡也不会变成后台狂敲磁盘。 */
  var LOST_FIRST_MS = 6000, LOST_MAX_MS = 60000;
  function markLost(ref, why) {
    var n = (lostN[ref] || 0) + 1;
    lostN[ref] = n;
    lost[ref] = AC.now() + Math.min(LOST_MAX_MS, (M.lostFirstMs || LOST_FIRST_MS) * Math.pow(2, n - 1));
    if (why) readErr[ref] = String(why);
  }
  function lostHold(ref) { return !!lost[ref] && AC.now() < lost[ref]; }
  function forgetLost(ref) { delete lost[ref]; delete lostN[ref]; delete readErr[ref]; }
  /* 只在内存里、两个后端都没落成的那几条（审计 B4）：文档里已经写了 med:// 引用，
     一崩/一关就剩下一个解不出来的引用。以前一声不吭 —— 现在让体检和现场文件能点名它有几条。 */
  var atRisk = {};
  var TKEY = 'T|';           // 小图在后端里的键前缀（跟引用本身区分开，别互相认错）
  var TMAX = 1500;           // 内存里留多少条小图地址（一条二十来 KB，1500 条约 30MB）
  var dur = {};              // ref -> 1：字节确实落在后端上了。放掉内存那份之前必须先问它，
                             // 否则"做完小图就放原图"这条优化会在后端没通时把唯一的字节清掉
  var writes = {};           // ref -> Promise：落盘/落库的收尾，谁想放内存就得先等它
  var pending = {};          // ref -> 1：那条收尾还挂着的（此时放内存 = 万一两个后端都没成，字节就真没了）
  var fileUrl = {};          // ref -> acmedia://…：字节在磁盘上，画它只要这一串短地址
  var store = '';            // 'file' | 'idb'：最近一次实际写成的是哪个后端
  /* 两个后端各记各的第一次失败原文。以前只有一份 storeErr：桌面版一开就去开 IndexedDB
     （file:// 上多半直接 Internal error），那句先把唯一的格子占了，真正要看的「落盘为什么不通」
     一个字都留不下来 —— 体检和自测都只能看到那句必然出现的库错。（用户 2026-10-21 #95 那条常红自测项） */
  var errFile = '', errIdb = '';
  function noteFile(msg) { if (!errFile) errFile = String(msg || ''); }
  function noteIdb(msg) { if (!errIdb) errIdb = String(msg || ''); }

  function rememberT(k, v) {
    memT.set(k, v);
    if (memT.size > TMAX) {
      var it = memT.keys();
      for (var i = 0, n = memT.size - TMAX; i < n; i++) memT.delete(it.next().value);
    }
  }

  /** 桌面桥的媒体落盘三个方法齐了才算有这个后端（浏览器版、以及还开着旧版的桌面窗口都没有） */
  function bridge() {
    if (AC.forceWeb) return null;
    var d = AC.desktopApi && AC.desktopApi();
    return (d && d.mediaPut && d.mediaRead && d.mediaRemove) ? d : null;
  }

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (res, rej) {
      if (!window.indexedDB) { rej(new Error('没有 IndexedDB')); return; }
      var rq = indexedDB.open(DB_NAME, VER);
      rq.onupgradeneeded = function () { if (!rq.result.objectStoreNames.contains(STORE)) rq.result.createObjectStore(STORE); };
      rq.onsuccess = function () { res(rq.result); };
      rq.onerror = function () { rej(rq.error || new Error('打不开媒体库')); };
    });
    dbPromise.catch(function (e) { noteIdb(String((e && e.message) || e)); });
    return dbPromise;
  }

  /* IndexedDB 这一路可能**永远不回话**：桌面版那一页是 file:// 开起来的，Chromium 在那个来源下
     要么直接把库禁掉，要么被另一份用着同一个 userData、已经开着的进程（用户自己的软件 + 自测那一开）
     把 LevelDB 的锁拿走 —— 锁没放时那个 open 请求既不 onsuccess 也不 onerror，就一直挂着。
     挂着不等于"没有"：读字节的每一路都得先等它一句，于是
     「先问后端有没有现成小图档」卡死 → 原图永远不现做小图 → 卡片黑着、开千张图那档全堵在这（#95
     那条常红自测项，2026-10-21 量到的就是这一句 hang：该补的两帧一帧没补）。
     所以只给它一次、最多这么多毫秒：过了就当这台机器没有库，落盘 / 内存那两档照旧走。
     真开回来了（锁放了）再把这面旗翻回去，不永久放弃。 */
  var IDB_PROBE_MS = 800, idbOk = null;
  function idbReady() {
    if (idbOk === true) return Promise.resolve(true);
    if (idbOk === false) return Promise.resolve(false);
    return new Promise(function (d) {
      var over = false;
      var t = setTimeout(function () {
        if (over) return; over = true;
        idbOk = false;
        noteIdb('开不起来：' + Math.round(IDB_PROBE_MS / 1000) + ' 秒没回音（这一页是 file://，或被另一个开着的窗口拿住了锁）');
        d(false);
      }, IDB_PROBE_MS);
      openDb().then(function () {
        if (over) { idbOk = true; return; }        // 迟到但真开起来了：把旗翻回来
        over = true; clearTimeout(t); idbOk = true; d(true);
      }, function () {
        if (over) return;
        over = true; clearTimeout(t); idbOk = false; d(false);
      });
    });
  }

  /* 读：先过 idbReady 这道"最多等一次"的闸（上面那段），超时就当这台机器没有库，答"没有"。
     写：**不闸**。写慢一点只等于这份字节暂时多留在内存里，而把它跳过 = 浏览器版那一档重开就没了，
     那个代价比"多等一句回音"大得多。开回来了就把旗翻回可用，下一次读也就不必再等。 */
  function tx(mode, fn) {
    var pre = mode === 'readonly'
      ? idbReady().then(function (ok) {
          if (!ok) throw new Error('这台机器用不了 IndexedDB（见体检里「落库」那句）');
          return openDb();
        })
      : openDb().then(function (db) { idbOk = true; return db; });
    return pre.then(function (db) {
      return new Promise(function (res, rej) {
        var t = db.transaction(STORE, mode);
        t.oncomplete = function () { res(); };
        t.onerror = function () { rej(t.error); };
        t.onabort = function () { rej(t.error); };
        fn(t.objectStore(STORE));
      });
    });
  }

  /* 并发读多条时不能把结果挂在共享对象上（谁后完成就把别人的值盖掉了），所以每次调用自带闭包 */
  function txGet(key) {
    var got;
    return tx('readonly', function (s) {
      var r = s.get(key);
      r.onsuccess = function () { got = r.result || null; };
    }).then(function () { return got || null; });
  }

  /** 地址到手：磁盘上的是短地址（只记串，不占字节），IndexedDB 里的是 dataURL（进 mem） */
  function keepAddr(ref, v, isThumb) {
    if (isThumb) { rememberT(TKEY + ref, v); return; }
    if (/^data:/i.test(v)) mem.set(ref, v); else fileUrl[ref] = v;
    dur[ref] = 1;
  }

  /** 实际写成一个就把"哪个后端"记下来，失败原因作废 —— 否则落盘坏了、落库却正常，
      体检会报"不通"，看着像图要丢了（真不该报，字节确实落了） */
  function wrote(which) { store = which; if (which === 'file') errFile = ''; else errIdb = ''; }

  /** 从后端取一条：桌面版先问磁盘，再问 IndexedDB。返回地址或 null */
  function readBack(ref, kind) {
    var isThumb = kind === 'thumb';
    var d = bridge();
    var p = d ? d.mediaRead(kind, ref).then(function (r) {
      if (r && r.src) { wrote('file'); keepAddr(ref, r.src, isThumb); return r.src; }
      /* 主进程把"为什么读不到"一起带回来：真没有（ENOENT）和盘掉了一下（EIO/EBUSY）
         在排查上是两回事，全吞成 null 就只能看着一句"丢了"猜（审计 B5） */
      if (r && r.error) readErr[isThumb ? TKEY + ref : ref] = String(r.error);
      return null;
    }, function (e) { readErr[isThumb ? TKEY + ref : ref] = '问后端失败：' + String((e && e.message) || e); return null; }) : Promise.resolve(null);
    return p.then(function (v) {
      if (v) return v;
      return txGet(isThumb ? TKEY + ref : ref).then(function (v2) {
        if (!v2) return null;
        if (isThumb) rememberT(TKEY + ref, v2); else { mem.set(ref, v2); dur[ref] = 1; }
        store = store || 'idb';
        return v2;
      }, function () { return null; });
    });
  }

  /** 落盘（桌面版）：成了就返回 true，让调用方不用再试 IndexedDB */
  function storePut(ref, dataUrl, kind) {
    var d = bridge();
    if (!d) return Promise.resolve(false);
    return d.mediaPut(kind, ref, dataUrl).then(function (r) {
      if (r && r.src) { keepAddr(ref, r.src, kind === 'thumb'); wrote('file'); return true; }
      noteFile(((r && r.error) || '没回地址'));
      return false;
    }, function (e) { noteFile(String((e && e.message) || e)); return false; });
  }

  var M = AC.Media = {

    isRef: function (v) { return /^med:\/\//i.test(String(v || '')); },

    /** 第一次读失败之后隔多久再去敲一次盘（自测把它调小，真机就按 6 秒起退避） */
    lostFirstMs: LOST_FIRST_MS,

    /** 塞进媒体库：立刻返回引用，字节异步落后端。
        引用尾巴带扩展名（med://m…jpg）—— 右键"导出素材"要靠它知道存成什么格式 */
    put: function (dataUrl) {
      var m = /^data:([a-z]+)\/([a-z0-9.+-]+)/i.exec(String(dataUrl || ''));
      var ext = m ? (m[2] === 'jpeg' ? 'jpg' : m[2]) : 'bin';
      var ref = 'med://' + AC.uid('m') + '.' + ext;
      mem.set(ref, dataUrl);
      pending[ref] = 1;
      writes[ref] = storePut(ref, dataUrl, 'orig').then(function (ok) {
        if (ok) return;
        return tx('readwrite', function (s) { s.put(dataUrl, ref); }).then(function () {
          dur[ref] = 1; wrote('idb');
        }, function (e) { noteIdb(String((e && e.message) || e)); });
      }, function (e) { noteFile(String((e && e.message) || e)); }).then(function () {
        delete pending[ref];
        /* 落盘收尾之后把"读不到"那句印象作废：开档时字节还没落下来，M.url() 先去读了一趟扑空，
           这一条就被记成丢了 —— 不清掉的话，字节明明几毫秒后落成了，卡片却再也不去问一句（审计 B4/B5）。 */
        if (lost[ref]) { forgetLost(ref); if (AC.mediaReady) AC.mediaReady(); }
        /* 两个后端都没成 = 这一条只剩内存里这一份，崩了/关了就是文档里一个解不出来的引用（审计 B4）。
           以前一声不吭；现在点名到体检和现场文件里，让人知道有几张悬着。 */
        if (!dur[ref]) atRisk[ref] = 1; else delete atRisk[ref];
      });
      /* 新进来的图立刻排队做小图档：拖 100 张进来的那一刻不卡，后台慢慢补齐 */
      if (AC.thumbPrefetch) AC.thumbPrefetch([ref]);
      return ref;
    },

    /** 要这张图**本身**的 base64（接口那条路要用：远端服务器读不到我们磁盘上的 acmedia:// 文件）。
        内存里有现成的（med:// 引用刚存进来那一阵）直接给；落在文件上的去 fetch 一趟 ——
        acmedia 注册了 supportFetchAPI，主进程对每个响应都回了 Access-Control-Allow-Origin: *。
        拿不到就交空串，让调用方照实说"这张没带上"，绝不悄悄少带一张。 */
    dataUrl: function (src) {
      if (!src) return Promise.resolve('');
      var u = M.url(src);
      if (!u) return Promise.resolve('');
      if (/^data:/i.test(u)) return Promise.resolve(u);
      if (!M.isRef(src) && !/^acmedia:/i.test(u)) return Promise.resolve('');   // 远端 http 地址：不代下（那是别人的服务器）
      return fetch(u).then(function (r) {
        if (!r.ok) return '';
        return r.blob();
      }).then(function (b) {
        if (!b || !b.size) return '';
        return new Promise(function (res) {
          var fr = new FileReader();
          fr.onload = function () { res(String(fr.result || '')); };
          fr.onerror = function () { res(''); };
          fr.readAsDataURL(b);
        });
      }, function () { return ''; });
    },

    /** 这条引用落后端落成了没有（放掉内存那份之前必须先问一句） */
    durable: function (ref) { return !!dur[ref]; },
    /** 落盘/落库那件事的收尾 Promise：想"放内存"，先等它 */
    settled: function (ref) { return writes[ref] || Promise.resolve(); },

    /** 引用 → 扩展名（'jpg' / 'mp4'）；不是引用返回空串，让调用方去看地址本身 */
    extOf: function (ref) {
      var m = /^med:\/\/[^?]*\.([a-z0-9]+)$/i.exec(String(ref || ''));
      return m ? m[1].toLowerCase() : '';
    },

    /** 画之前同步要地址：引用没到位就发起加载并返回 null，到位后 mediaReady() 会重画一次 */
    url: function (src) {
      if (!src) return null;
      if (!M.isRef(src)) return String(src);      // data: / blob: / acmedia:// / https: 原样用
      var hit = mem.get(src) || fileUrl[src];
      if (hit) { if (lost[src]) forgetLost(src); return hit; }
      if (lostHold(src)) return null;            // 退避期里不再敲盘，到点自动再读一次
      if (!inflight[src]) {
        inflight[src] = readBack(src, 'orig').then(function (v) {
          delete inflight[src];
          if (!v) markLost(src); else forgetLost(src);
          /* 读回来（或确认读不到）都必须补一帧：渲染器停在"还不知道"的那一帧就是黑卡片 */
          if (AC.mediaReady) AC.mediaReady();
          return v || null;
        }, function () {
          delete inflight[src]; markLost(src);
          if (AC.mediaReady) AC.mediaReady();
          return null;
        });
      }
      return null;
    },

    /** 地址到手没有（导出、下载、播放这些异步的地方先问一句） */
    ensure: function (src) {
      if (!src) return Promise.resolve(null);
      if (!M.isRef(src)) return Promise.resolve(String(src));
      var hit = mem.get(src) || fileUrl[src];
      if (hit) return Promise.resolve(hit);
      M.url(src);                                  // 触发加载
      return (inflight[src] || Promise.resolve(null)).then(function () {
        return mem.get(src) || fileUrl[src] || null;
      });
    },

    /** 只放掉原图字节那份（小图档留着、后端还在）：小图做完之后原图就没用了，
        放大到要看原画质时再读回来 —— 一千张 2K 的 base64 留在内存里是几百兆。
        落成文件的图不用放：内存里本来就只有一串 acmedia:// 地址。 */
    dropOriginal: function (ref) { mem.delete(ref); forgetLost(ref); },

    /** 内存里的几份都放掉（原图字节 + 小图档 + 文件地址），后端还在 —— 用来验"重新打开工程能不能取回" */
    forget: function (ref) {
      M.dropOriginal(ref);
      var tk = TKEY + ref;
      memT.delete(tk); forgetLost(tk);
      delete fileUrl[ref];
    },

    /** 小图档落后端（AC.thumb 生成完调它）：下次开这个工程只读二十来 KB 的小图，
        不用为每张 2K 原图各解一次码 —— 千张级工程开档那十几秒就是这么省掉的 */
    putThumb: function (ref, url) {
      if (!M.isRef(ref) || !url) return;
      var k = TKEY + ref;
      forgetLost(k);                  // 之前"没找到小图档"的印象跟着作废，否则永远不再来读
      rememberT(k, url);
      storePut(ref, url, 'thumb').then(function (ok) {
        if (ok) return;
        tx('readwrite', function (s) { s.put(url, k); }).catch(function (e) {
          noteIdb(String((e && e.message) || e));
        });
      });
    },

    /** 库里到底有没有这张的小图档（Promise 版）。
        补图档队列必须先问这一句再动手：不问就是"开一次工程，把 500 张 2K 原图全解一遍码重做小图档"，
        而小图档本来早就躺在磁盘上 —— 这就是"打开软件要等好一阵"的那一段（2026-10-20 量出来的）。 */
    thumbOf: function (ref) {
      if (!M.isRef(ref)) return Promise.resolve(null);
      var k = TKEY + ref;
      var hit = memT.get(k);
      if (hit) return Promise.resolve(hit);
      if (lostHold(k)) return Promise.resolve(null);     // 退避期里不去敲盘，到点自己再读一次
      if (inflight[k]) return inflight[k];
      inflight[k] = readBack(ref, 'thumb').then(function (v) {
        delete inflight[k];
        if (!v) markLost(k); else forgetLost(k);
        /* 后端确认没有小图档 —— 必须补一帧：渲染器下一帧才会改走"从原图现做一张"。
           不补就是真机那个现象：图确实回传了、字节就在库里，卡片却一直黑着 */
        if (AC.mediaReady) AC.mediaReady();
        return v || null;
      }, function () {
        delete inflight[k]; markLost(k);
        if (AC.mediaReady) AC.mediaReady();
        return null;
      });
      return inflight[k];
    },

    /** 同步拿已落盘的小图档：还没读回来就先返回 null 并发起读取（到位会补画一帧） */
    storedThumb: function (ref) {
      if (!M.isRef(ref)) return null;
      var hit = memT.get(TKEY + ref);
      if (hit) return hit;
      if (!lostHold(TKEY + ref)) M.thumbOf(ref);   // 发起读取（结果自己会补一帧）
      return null;
    },

    /** 后端确认这张图没有存过的小图档（读回来是空的）—— 该按老办法从原图生成一张了。
        读取还没回来时这个必须是 false，否则开档时会抢先把原图全解一遍码 */
    thumbMissing: function (ref) { return !!lost[TKEY + ref]; },

    /** 节点删了 / 换了图：字节和它的小图档一起从后端清掉，不然只增不减会撑爆磁盘 */
    drop: function (src) {
      if (!M.isRef(src)) return;
      var tk = TKEY + src;
      mem.delete(src); delete fileUrl[src]; forgetLost(src);
      memT.delete(tk); forgetLost(tk);
      delete dur[src]; delete writes[src]; delete pending[src]; delete atRisk[src];
      if (AC.thumbForget) AC.thumbForget(src);
      var d = bridge();
      if (d) d.mediaRemove(src).then(null, function () { void 0; });
      tx('readwrite', function (s) { s.delete(src); s.delete(tk); }).catch(function () { void 0; });
    },

    /** 谁给字节就收谁：dataURL 一律换成引用存进媒体库；
        已经是引用 / 文件地址 / 远程地址的原样返回 */
    keep: function (src) {
      if (src && /^data:/i.test(String(src))) return M.put(src);
      return src;
    },

    /** 老工程 / 导入的 JSON：还塞着整条 dataURL 的格子迁进媒体库，换成引用。
        ⚠ 不能只盯 `src`：老版本把视频卡的参考图直接写进 `ref`，一格就是 5MB —— 只认 src 的话
        这 10MB 永远留在工程 JSON 里，每次开机都得把整份本地存储读进内存才碰得到第一帧
        （2026-10-20 他真机：第一句 localStorage 649ms、解析工程 81ms，全为这个）。
        所以按"任何一个字符串字段是 data: 开头"来搬，字段名叫什么、以后再加什么都不漏。
        不管新老，开档时都把所有图片的引用交给小图档队列后台补齐 ——
        分档之后远景不请求图，不主动补的话，放大那一下会现场解一千张原图 */
    migrate: function (doc) {
      var n = 0, queue = [];
      (doc.nodes || []).forEach(function (nd) {
        Object.keys(nd).forEach(function (f) {
          var v = nd[f];
          if (typeof v === 'string' && v.length > 512 && /^data:/i.test(v)) { nd[f] = M.put(v); n++; }
        });
        if (nd.type === 'image' && M.isRef(nd.src)) queue.push(nd.src);
        /* #500：视频也交给同一个队列。以前这一行只认图片 —— 所以"抽第一帧做小图档"那条
           （util.js 的 videoThumb）虽然早就写好了，**从来没人把视频交给它**，
           资产管理里那 320 段视频整排是「缩略图还没好」。队列自己会跳过已有档/判过的。 */
        else if (nd.type === 'video' && M.isRef(nd.src)) queue.push(nd.src);
      });
      if (AC.thumbPrefetch) AC.thumbPrefetch(queue);
      return n;
    },

    /** 那几条"只在内存里"的引用（两个后端都没落成）。体检/现场文件点名用 */
    atRisk: function () { return Object.keys(atRisk); },

    /** 这条引用在内存里还留着原图字节吗（体检/自测用：放掉之后画它只要那串短地址） */
    held: function (ref) { return mem.has(ref); },

    /** 后端确实答过"这条读不到"（还在退避期里，到点会自己去再读一次）。
        渲染器用它决定卡片上要不要写那一句 —— 「有引用但读不到」以前只画一块底色，
        跟"还在加载"长得一模一样，谁也不知道该等还是该管（审计 B5）。 */
    missing: function (src) { return !!lost[src] && !mem.has(src) && !fileUrl[src]; },

    /** 那一句读不到的原因（主进程带回来的：真没有 / 空的 / 读不了 EIO…） */
    readError: function (src) { return String(readErr[src] || ''); },

    /** 这一份文档还用得着的引用（src / poster / 参考图那一排……任何一层字符串都算）。
        只盯 nd.src 会漏：视频卡的首帧、老工程塞在数组里的引用，漏一个就是把它当"没人要"回收掉。 */
    refsOf: function (doc) {
      var keep = {};
      var scan = function (v, d) {
        if (typeof v === 'string') { if (M.isRef(v)) keep[v] = 1; return; }
        if (!v || typeof v !== 'object' || d > 2) return;
        if (Array.isArray(v)) { for (var i = 0; i < v.length; i++) scan(v[i], d + 1); return; }
        var ks = Object.keys(v);
        for (var j = 0; j < ks.length; j++) scan(v[ks[j]], d + 1);
      };
      ((doc && doc.nodes) || []).forEach(function (nd) { scan(nd, 0); });
      return keep;
    },

    /** 换工程之后回收内存（审计 B12）：keep 里没有的那些引用，把 mem 那份**原图字节**放掉。
        ⚠ 只放「后端确实落成了」的（dur）—— 浏览器版 file:// 下 IndexedDB 开不起来时，
        内存这一份就是唯一的字节，放了卡片当场变黑，撤销都救不回来（2026-10-13 真机那句
        「这张图的内容没找到」就是这么来的）。后端有的那份不动，卡片被撤销/切回来时
        M.url() 会自己读回来并补一帧。
        一千张 2K 各留一份 base64 是几百兆，来回切三次工程就把整台机器吃满了。 */
    release: function (keep) {
      keep = keep || {};
      var gone = 0, bytes = 0, ks = Array.from(mem.keys());
      for (var i = 0; i < ks.length; i++) {
        var ref = ks[i];
        if (keep[ref] || !dur[ref] || pending[ref]) continue;
        bytes += String(mem.get(ref) || '').length;
        mem.delete(ref);
        delete writes[ref]; delete inflight[ref]; forgetLost(ref);
        gone++;
      }
      return { held: mem.size, released: gone, bytes: bytes };
    },

    stats: function () {
      return {
        cached: mem.size, thumbs: memT.size, inflight: Object.keys(inflight).length,
        落盘中: Object.keys(pending).length,
        lost: Object.keys(lost).length, 落库成功: Object.keys(dur).length,
        /* 只有内存这一份的有几条（落盘和落库都没成）—— 关窗就丢，体检必须看得见 */
        只在内存: Object.keys(atRisk).length,
        /* 有多少张已经在磁盘上：这些重开工程还在，而且不占内存 */
        文件: Object.keys(fileUrl).length,
        /* 后端到底通不通：写成过什么、那两条路各自第一次失败是什么原因
           （落盘坏了和落库坏了要分开看：桌面版 file:// 上 IndexedDB 本来就开不起来，
             一句库错把"落盘为什么没成"盖掉，就等于什么也没告诉排查的人） */
        后端: store === 'file' ? '文件（重开还在）'
          : store === 'idb' ? 'IndexedDB'
            : (errFile || errIdb) ? '不通：落盘 ' + (errFile || '没试过') + ' ｜落库 ' + (errIdb || '没试过')
              : '还没写过',
        落盘: errFile || '', 落库: errIdb || '',
        /* 那一页到底有没有库（体检要能一眼看出"这台机器只靠落盘"） */
        库: idbOk === true ? '可用' : idbOk === false ? '开不起来' : '还没试',
        /* 原图字节在内存里占多少字符（一张 2K 约 30 万字符），体检用 */
        bytes: (() => { let t = 0; mem.forEach((v) => { t += v.length; }); return t; })()
      };
    },

    /** 跨当前文档、撤销历史、全部已存项目及「未落卡」清单收集仍在使用的 med:// 引用 */
    collectLiveRefs: function (app) {
      var refs = new Set();
      var scan = function (v, d) {
        if (!v || d > 5) return;
        if (typeof v === 'string') {
          if (M.isRef(v)) refs.add(v);
          return;
        }
        if (Array.isArray(v)) {
          for (var i = 0; i < v.length; i++) scan(v[i], d + 1);
          return;
        }
        if (typeof v === 'object') {
          var ks = Object.keys(v);
          for (var j = 0; j < ks.length; j++) scan(v[ks[j]], d + 1);
        }
      };

      if (app && app.doc) scan(app.doc.toJSON(false), 0);
      if (app && app.history && app.history.collectRefs) app.history.collectRefs(refs);

      var unreadableProjects = [];
      var list = (AC.Projects && AC.Projects.list) ? AC.Projects.list() : [];
      var projCount = 0;
      for (var i = 0; i < list.length; i++) {
        var rec = list[i];
        if (!rec || rec.kind !== 'proj') continue;
        projCount++;
        if (rec.cover && M.isRef(rec.cover)) refs.add(rec.cover);
        var key = AC.Projects.docKey(rec);
        var raw = AC.Projects.readDocRaw ? AC.Projects.readDocRaw(key) : null;
        if (raw == null) continue;
        try {
          scan(JSON.parse(raw), 0);
        } catch (err) {
          unreadableProjects.push(rec.name || rec.id);
        }
      }

      if (AC.未落卡 && AC.未落卡.清单) {
        var orphans = AC.未落卡.清单();
        for (var k = 0; k < orphans.length; k++) {
          if (orphans[k] && orphans[k].ref && M.isRef(orphans[k].ref)) refs.add(orphans[k].ref);
        }
      }

      return {
        refs: Array.from(refs),
        projectCount: projCount,
        unreadableProjects: unreadableProjects
      };
    }
  };
})(window.AC = window.AC || {});
