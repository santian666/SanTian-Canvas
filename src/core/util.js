/* MG-WM:MG-MPSK-KMKY-TDQC-QW3L:微信-叁天 */
((AC) => {
  'use strict';

  let seq = 0;

  AC.uid = (prefix) => {
    seq += 1;
    return (prefix || 'n') + Date.now().toString(36) + seq.toString(36);
  };

  AC.clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  /* ---------------- 启动打了点 ----------------
     "打开软件要等好一阵才出项目主页"这种毛病，不打卡就说不清是谁慢。
     用法：AC.bt('阶段名') 一路记；AC.bootReport() 交出全部阶段 + 每个脚本各自加载了多少毫秒。
     两个出口：① 桌面版 --perf --perf-opt={boot:1} 把报告写进 %TEMP%\ac-perf.json（我拿它量改动前后）；
     ② 平时第一屏超过 1.2 秒，主进程往 %TEMP%\ac-boot.log 写一行阶段拆解 —— 你不用复现，日志里就有。 */
  AC.bt = function (name, extra) {
    var a = (window.__bt || (window.__bt = []));
    if (a.length > 90) a.shift();          // 启动打点够看就行，别让它一直长
    a.push({ n: name, t: Math.round(performance.now()), x: extra === undefined ? undefined : extra });
    /* 顺手同步发给主进程（send 不等回信）：万一后面某一步把主线程堵死，
       堵住之前发出去的这些行还在主进程日志里 —— 拿 executeJavaScript 问一个卡死的页面是问不出来的 */
    try {
      if (window.desktop && window.desktop.bootMark) {
        window.desktop.bootMark(name + '=' + a[a.length - 1].t + 'ms' + (extra ? ' ' + extra : ''));
      }
    } catch (e) { void e; }
    return a;
  };

  AC.bootReport = function () {
    var marks = (window.__bt || []).slice();
    var out = { marks: marks, ms: marks.length ? marks[marks.length - 1].t : null, scripts: [], slow: null };
    try {
      var res = performance.getEntriesByType('resource') || [];
      for (var i = 0; i < res.length; i++) {
        var e = res[i];
        if (!/\.js$|\.css$/.test(e.name)) continue;
        out.scripts.push({ f: e.name.split('/').pop().split('?')[0], ms: Math.round(e.duration) });
      }
      out.scripts.sort(function (a, b) { return b.ms - a.ms; });
      var nav = (performance.getEntriesByType('navigation') || [])[0];
      if (nav) {
        out.domReady = Math.round(nav.domContentLoadedEventEnd);
        out.loadEnd = Math.round(nav.loadEventEnd);
      }
      var paint = performance.getEntriesByType('paint') || [];
      for (i = 0; i < paint.length; i++) out[paint[i].name] = Math.round(paint[i].startTime);
    } catch (err) { out.reportErr = String((err && err.message) || err); }
    /* 阶段之间的间隔比总长有用：找出"这一步之前很快、这一步之后突然多了 800 毫秒" */
    var steps = [];
    for (i = 1; i < marks.length; i++) steps.push(marks[i].n + '=' + (marks[i].t - marks[i - 1].t) + 'ms');
    out.steps = steps.join(' → ');
    var f = 0;
    for (i = 0; i < marks.length; i++) if (marks[i].n === '主页第一帧') f = marks[i].t;
    out.homeFirstFrame = f;
    /* 页面时钟零点的墙上时间：拿它跟主进程那串打点对齐，才分得清"6 秒"花在进程起、建窗、
       导航，还是花在页面自己的脚本里（file:// 下面 resource 计时是空的，别指望 scripts 字段） */
    out.origin = Math.round(performance.timeOrigin);
    out.preDoc = marks.length ? marks[0].t : null;
    out.longTasks = (window.__btLong || []).slice(0, 12);
    return out;
  };

  /** 文件名当节点名用：只削最后一段扩展名，「小禾-童装.jpg」→「小禾-童装」，
      名字里带点的（v1.2.3.png）不会被削成 v1 */
  AC.baseName = (name) => String(name || '').replace(/\.[^.\\/]+$/, '').trim();

  const CJK = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u3040-\u30FF\uAC00-\uD7AF\uFF00-\uFF60]/;
  const SPACE = /\s/;

  /** 把文本切成换行候选单元：中日韩单字、拉丁单词（带尾随空格）、空白 */
  AC.tokenize = (s) => {
    const out = [];
    let i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (CJK.test(ch)) { out.push(ch); i += 1; continue; }
      if (SPACE.test(ch)) {
        let j = i;
        while (j < s.length && SPACE.test(s[j])) j++;
        out.push(s.slice(i, j));
        i = j;
        continue;
      }
      let k = i;
      while (k < s.length && !CJK.test(s[k]) && !SPACE.test(s[k])) k++;
      out.push(s.slice(i, k));
      i = k;
    }
    return out;
  };

  /** 按最大宽度折行，返回行数组。会考虑显式换行符。 */
  AC.wrapText = (ctx, text, maxWidth) => {
    const lines = [];
    for (const para of String(text == null ? '' : text).split('\n')) {
      if (!para) { lines.push(''); continue; }
      let line = '';
      for (const tk of AC.tokenize(para)) {
        const test = line + tk;
        if (line && ctx.measureText(test).width > maxWidth) {
          lines.push(line.replace(/\s+$/, ''));
          line = /^\s/.test(tk) ? '' : tk;
        } else {
          line = test;
        }
      }
      lines.push(line.replace(/\s+$/, ''));
    }
    return lines;
  };

  /** 这几个数是不是都能当坐标/尺寸用（审计①）。
      NaN 或 Infinity 一旦落进 `node.x`，那张卡片从此画不出来、也点不着，而人只会看到"卡片人间蒸发"
      （#213-1 一整个编组就是这么没的）；更糟的是它还会顺着包围盒传染：`AC.aabb` 一旦被它脏了，
      `clampIntoGroup`、`growBox`、对齐吸附拿到的全是坏数，好卡片会被推到无穷远处。
      所以"把手算出来的数写到节点上"之前一律过这一遍，不合格的那一笔整笔丢掉。 */
  AC.numOk = (...vs) => vs.every((v) => typeof v === 'number' && isFinite(v));

  /* 被这一闸挡下来的写入记在这儿（最多 30 条）：「导出工程」那颗会把它作为 `坏几何` 一起写进
     那份 .canvas.json（见 storage.exportJSON），他发我文件就知道是哪一处、哪一刻算坏的。 */
  const 坏几何 = { 次数: 0, 清单: [] };
  AC.geomLedger = () => ({ 次数: 坏几何.次数, 清单: 坏几何.清单.slice(0, 12) });
  AC.geomResetLedger = () => { 坏几何.次数 = 0; 坏几何.清单.length = 0; };

  /** 写入前的检查：vals 里全是有限数才放行。挡下来时记账，并只在前两次吭一声
      （他拖了、卡片没动 = "那件事没发生"，按 #250 的判据该弹；但同一个坏值一帧能挡几十次，不能刷屏）。 */
  AC.geomOk = function (app, 处, vals) {
    const 坏 = [];
    for (let i = 0; i < vals.length; i++) {
      const v = vals[i];
      if (!(typeof v === 'number' && isFinite(v))) 坏.push(String(v));
    }
    if (!坏.length) return true;
    坏几何.次数++;
    if (坏几何.清单.length < 30) {
      坏几何.清单.push({ 处: 处, 值: 坏.join(', '), at: new Date().toISOString() });
    }
    if (坏几何.次数 <= 2) {
      try { app && app.ui && app.ui.toast('有一处位置算出来是坏数（' + 处 + '），已按原地放下，卡片没有被推到看不见的地方', 1); }
      catch (e) { void e; }
    }
    return false;
  };

  AC.pointInRect = (px, py, r) => px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;

  AC.rectsOverlap = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

  AC.fromPoints = (x1, y1, x2, y2) => ({
    x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1)
  });

  /* 包围盒：成员里有一张坐标是坏数的，就把**它**跳过，而不是让整个盒子变坏（审计②）。
     以前一张坏卡能把整个编组框弄没（#213-1），盒子是"这一组"的地基，宁可不带那张。 */
  AC.aabb = (list) => {
    if (!list.length) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, 收了 = 0;
    for (const r of list) {
      if (!r || !AC.numOk(r.x, r.y, r.w, r.h)) continue;
      收了++;
      x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y);
      x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h);
    }
    return 收了 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
  };

  AC.roundRectPath = (ctx, x, y, w, h, r) => {
    const rr = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
  };

  /** 依据背景亮度给出可读的前景色 */
  AC.readableOn = (hex) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
    if (!m) return '#222';
    const n = parseInt(m[1], 16);
    const lum = (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
    return lum > 0.55 ? '#1b1b1f' : '#ffffff';
  };

  AC.download = (filename, blob) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  };

  /** 现场里过长的那几串（成果 dataURL、整页文字）折成"开头 + 共几字"：
      11-02 14:51 那份 豆包回传链路.json 有 4.3 MB，全是 `等结果.items[0].src` 那一枚 dataURL（一整张 PNG 的 base64），
      他发一份文件要传半天，而我要看的从来不是那串字节，是它开头是什么、多长。 */
  const 现场串限 = 2000;
  const 现场缩 = (v, 见) => {
    if (typeof v === 'string') {
      return v.length > 现场串限
        ? v.slice(0, 160) + '…（这里截了，全文 ' + v.length + ' 字）'
        : v;
    }
    if (!v || typeof v !== 'object' || 见.has(v)) return v;
    见.add(v);
    if (Array.isArray(v)) return v.map((x) => 现场缩(x, 见));
    const o = {};
    Object.keys(v).forEach((k) => { o[k] = 现场缩(v[k], 见); });
    return o;
  };

  /** 给我看诊断现场用的：桌面版**静默**写进「下载」文件夹，网页版退回浏览器下载。
      别用 AC.download 发这些 —— Electron 里每次 <a download> 都弹一个"另存为"框，
      用户正在登录豆包 / 正在等出图的时候，那个框会压在页面上挡路（2026-10-13 就是这么报上来的）。
      用户主动要选地方的导出（图片、工程、CK）仍然走 AC.download。 */
  /** 现场那份 JSON 的成品文字（先折掉超长那几串）：单独露出来是给自测直接量的，不写文件 */
  AC.diagText = (obj) => {
    const 净 = typeof obj === 'string' ? obj : 现场缩(obj, new WeakSet());
    return typeof 净 === 'string' ? 净 : JSON.stringify(净, null, 2);
  };

  AC.dumpDiag = (filename, obj) => {
    const text = AC.diagText(obj);
    const d = AC.desktopApi && AC.desktopApi();
    if (d && d.saveToDownloads) {
      return Promise.resolve(d.saveToDownloads(filename, text)).then((r) => {
        if (r && r.ok) return r.path || '';
        AC.download(filename, new Blob([text], { type: 'application/json' }));
        return '';
      }, () => {
        AC.download(filename, new Blob([text], { type: 'application/json' }));
        return '';
      });
    }
    AC.download(filename, new Blob([text], { type: 'application/json' }));
    return Promise.resolve('');
  };

  const MIME_EXT = {
    'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/webp': 'webp',
    'image/gif': 'gif', 'image/avif': 'avif', 'image/heic': 'heic', 'image/bmp': 'bmp',
    'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/x-m4v': 'm4v', 'video/x-matroska': 'mkv'
  };
  const EXT_OK = /^(png|jpe?g|webp|gif|avif|bmp|heic|mp4|webm|mov|m4v|mkv)$/;

  /** 从素材地址里推后缀：dataURL 看 MIME，远端看路径或 mime_type 参数，都没有就按节点类型兜底 */
  AC.extOf = (src, type) => {
    const s = String(src || '');
    const data = /^data:([^;,]+)/.exec(s);
    if (data) return MIME_EXT[data[1].toLowerCase()] || (type === 'video' ? 'mp4' : 'png');
    const mt = /mime_type=(\w+)/.exec(s);
    if (mt) {
      const guess = MIME_EXT[mt[1].toLowerCase().replace('_', '/')];
      if (guess) return guess;
    }
    const tail = /\.([a-z0-9]{2,4})$/i.exec(s.split('?')[0].split('#')[0]);
    if (tail && EXT_OK.test(tail[1].toLowerCase())) {
      const e = tail[1].toLowerCase();
      return e === 'jpeg' ? 'jpg' : e;
    }
    return type === 'video' ? 'mp4' : 'png';
  };

  AC.readFileAsText = (file) => new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result));
    fr.onerror = () => rej(fr.error);
    fr.readAsText(file, 'utf-8');
  });

  AC.readFileAsDataURL = (file) => new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result));
    fr.onerror = () => rej(fr.error);
    fr.readAsDataURL(file);
  });

  AC.IMAGE_CACHE = new Map();
  AC.VIDEO_CACHE = new Map();

  /* 缓存必须封顶：一份解码后的 2K 位图约 15MB，1000 个节点全留着会把内存吃光（500 个视频
     元素更是直接拖垮解码器）。图片按「位图字节」封而不是按条数 —— 一张 2K 和一张 512 小图
     差 25 倍内存，按条数封会出现两个毛病：小图几百条还留着不放、大图十几条就把正在看的踢掉
     （踢掉下一帧要重新解码，平移时就越划越卡）。正在播的视频不丢，不然用户会看到画面突然黑掉。
     2026-10-20 按"一个工程 500 张 2K 图"那档重算过：小图一张 512×288 解码后约 0.6MB，
     中景一屏能铺 400 张卡 → 预算太小的话刚建好的元素会被当场回收，下一帧再解一次，
     平移就变成了"越划越卡"，所以从 48MB 提到 160MB（约 270 张小图常驻）。 */
  const IMG_MAX = 60, VID_MAX = 24;
  const IMG_BYTES = 200 << 20;        // 原图档位图预算（≈ 13 张 2K，放大看那几屏用不满）
  const THUMB_BYTES = 160 << 20;      // 小图档位图预算（一张 512 约 0.6MB）
  var imgBytes = 0, thumbBytes = 0;
  AC.CACHE_BUDGET = { img: IMG_BYTES, thumb: THUMB_BYTES, imgMax: IMG_MAX, vidMax: VID_MAX };

  /** 缓存现在占了多少：出问题时的第一手证据（账算歪就是"越划越卡"那种，光看画面看不出来） */
  AC.cacheStats = function () {
    return {
      img: AC.IMAGE_CACHE.size, imgMB: Math.round(imgBytes / 1048576),
      thumb: thumbs.size, thumbBusy: Object.keys(thumbBusy).length, thumbNo: Object.keys(thumbNo).length,
      vid: AC.VIDEO_CACHE.size, queue: tq.length, making: tRun
    };
  };

  /** 一个元素大概占多少解码内存：没解码完就先按地址长度估（等它 load 完再补正） */
  function bytesOf(el) {
    if (el.__bytes) return el.__bytes;
    var w = el.naturalWidth || el.videoWidth || 0, h = el.naturalHeight || el.videoHeight || 0;
    el.__bytes = (w && h) ? w * h * 4 : Math.max(8192, (String(el.src || '').length * 3) >> 2);
    return el.__bytes;
  }

  function reweight(el) {
    var before = el.__bytes || 0;
    el.__bytes = 0;
    var now = bytesOf(el);
    imgBytes += now - before;
    return now;
  }

  function evictOldest(map, max, skip, release) {
    if (map.size <= max) return;
    const ks = Array.from(map.keys());
    for (let i = 0; i < ks.length && map.size > max; i++) {
      const v = map.get(ks[i]);
      if (skip && v && skip(v)) continue;
      map.delete(ks[i]);
      if (release && v) release(v);
    }
  }

  /** 按字节把原图档压回预算内；断掉 src 是让浏览器真能把位图收走。
      ⚠ 顺序必须是「先销账 + 打作废标记，再断 src」：断 src 会让浏览器补发一次 load/error 回调，
      回调里又把这份字节记回去（旧写法就是这样），imgBytes 只涨不落 → 预算从此永远超支 →
      每进来一张图就把整包缓存清空 → 每张卡每帧重新解码一次。画布"越划越卡、卡片一直黑着"
      就是这么来的（2026-10-20 用 500 张 2K 图压出来实测：getImage 820 次、一次都没拿到过图）。 */
  function evictImageBytes() {
    if (imgBytes <= IMG_BYTES && AC.IMAGE_CACHE.size <= IMG_MAX) return;
    var ks = Array.from(AC.IMAGE_CACHE.keys());
    for (var i = 0; i < ks.length; i++) {
      if (imgBytes <= IMG_BYTES && AC.IMAGE_CACHE.size <= IMG_MAX) break;
      var v = AC.IMAGE_CACHE.get(ks[i]);
      AC.IMAGE_CACHE.delete(ks[i]);
      if (!v) continue;
      imgBytes -= (v.__bytes || 0);
      v.__bytes = 0;
      v.__dead = 1;
      try { v.src = ''; } catch (e) { void e; }
    }
  }

  /** 收好一份原图档：记账 + 进缓存 + 压回预算，两个取图入口共用一份，别各写各的账 */
  function cacheImage(k, el) {
    AC.IMAGE_CACHE.set(k, el);
    imgBytes += bytesOf(el);
    evictImageBytes();
  }

  /** 这份取不到了（真错、或中途被作废）：销账要按元素对，别把别人那份踢掉 */
  function dropImage(k, el) {
    el.__dead = 1;
    if (AC.IMAGE_CACHE.get(k) === el) {
      AC.IMAGE_CACHE.delete(k);
      imgBytes -= (el.__bytes || 0);
    }
    el.__bytes = 0;
    try { el.src = ''; } catch (e) { void e; }
    if (AC.mediaReady) AC.mediaReady();
  }

  /**
   * 取得（或异步加载）图片对象；加载完成时回调。
   * key 要传节点的媒体引用（med://… / acmedia://…），别传整条 dataURL ——
   * 缓存拿一兆长的字符串当 key，每帧每个节点都要哈希一遍，图一多连线就开始发涩
   */
  AC.getImage = (src, onDone, key) => {
    if (!src) return null;
    const k = key || src;
    const hit = AC.IMAGE_CACHE.get(k);
    if (hit) {
      AC.IMAGE_CACHE.delete(k); AC.IMAGE_CACHE.set(k, hit);   // 用过的挪到队尾，别按"最早插进来的"错杀
      return hit.complete || hit.naturalWidth ? hit : null;
    }
    const img = new Image();
    /* data:/blob: 是同源的；acmedia://（本地文件）和远程地址都要按匿名 CORS 取，
       否则画到 canvas 上会被判跨域污染，导出 PNG 直接失败 */
    const corsWant = !/^(data:|blob:)/i.test(src);
    if (corsWant) img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (img.__dead) return;              // 等的路上被回收了：别再把账记回去
      bytesOf(img);          // 先记一次（__bytes 为空时按地址估）
      reweight(img);         // 解码完拿到了真实宽高 → 按位图字节补正
      if (onDone) onDone(img);
      if (AC.mediaReady) AC.mediaReady();
    };
    /* 带 CORS 取不到就再按普通方式取一次：宁可这张画到画布上被判污染（导出 PNG 会失败），
       也不能让卡片整块空白 —— 空白比导不出严重得多（真机：图确实回传了，节点却是黑的）。 */
    img.onerror = () => {
      if (img.__dead) return;
      if (!corsWant) { dropImage(k, img); return; }
      const im2 = new Image();
      im2.onload = () => {
        if (im2.__dead) return;
        bytesOf(im2); reweight(im2);       // 跟 img 那一趟同一个口径：cacheImage 已经记过估算值，这里只补差
        if (onDone) onDone(im2);
        if (AC.mediaReady) AC.mediaReady();
      };
      im2.onerror = () => { if (!im2.__dead) dropImage(k, im2); };
      im2.src = src;
      cacheImage(k, im2);
    };
    img.src = src;
    cacheImage(k, img);
    return img.complete || img.naturalWidth ? img : null;
  };

  /* ---------------- 小图档（缩略图） ----------------
     画布上一张卡片在屏幕上往往只有几十到几百像素，面板里的参考图更是 66 像素见方，
     可它们拿的是整张 2K 原图：一份解码后的 2560×1440 位图约 15MB，点一次「匹配素材」
     挂十几张就是两三百兆，解码还要占主线程 —— 这就是"连上之后要几秒才反应过来"。
     所以原图只解一次码，立刻缩成 ≤512 的小图存着，往后所有"看"的路径都用小图；
     右键导出素材、提交给出图接口这些要原画质的地方才去取原图。 */
  var THUMB_MAX = 512;      // 小图最长边（屏幕上是 512 像素宽的卡片才开始觉得糊）
  var THUMB_URL_MAX = 1200; // 存多少条小图地址（一条二十来 KB）
  var thumbs = new Map();   // src -> { url, el }
  var thumbBusy = {};       // 正在生成的，别重复开工
  var thumbNo = {};         // 做不出小图的（远端图被判定污染），别再试
  AC.THUMB_MAX_EDGE = THUMB_MAX;

  function rememberThumb(src, url) {
    thumbs.set(src, { url: url, el: null });
    evictOldest(thumbs, THUMB_URL_MAX, function (r) { return false; }, function (r) { if (r && r.el) r.el.src = ''; });
  }

  /** 生成小图：Media.ensure 拿到原图地址 → 解码 → 缩到 512 → 存地址 + 落盘。
      done 回调给后台队列数在制品用（谁发起都无所谓，所以生成期间 thumbBusy 占着位） */
  function makeThumb(src, done) {
    thumbBusy[src] = AC.now();          // 记时间而不是记 1：卡死了外面能按超时放掉重来
    var finished = false;
    function fin() {
      if (finished) return;           // 一个活只能减一次在制品计数
      finished = true;
      delete thumbBusy[src];
      /* 成功、失败、拿不到原图，三种收尾都要补一帧：小图档做不出来时渲染器要改走原图档，
         没人重画的话就是"图在库里、卡片一直黑着"（真机踩过这种：只在下次点击才亮） */
      if (AC.mediaReady) AC.mediaReady();
      if (done) done();
    }
    /* 「现做一张小图档」这一步：读原图 → 解码 → 缩到 512 → 编码。
       单独拎出来是因为下面得先问后端一句，有现成的就不必走这一趟。 */
    function looksVideo(a) { return /\.(mp4|webm|mov|m4v)(\?|$)/i.test(String(a || '')); }
    /** 视频的小图档 = **第一帧**（用户 2026-10-21：资产管理里视频缩略图一直空着）。
        画布上那张首帧是渲染器直接挂着 <video> 播出来的，面板不能照抄 —— 六十行就是六十个解码器。
        所以这里取一次帧、压成 JPEG 落进媒体库，以后大家都读这张小图（跟图片那条同一套）。 */
    function videoThumb(addr) {
      var grabbed = false, vv = null;
      function grab(v) {
        if (grabbed) return;
        /* 元素从**回调的参数**里拿：上一版用的是 `var vid = AC.getVideo(...)` 那个返回值，
           而 getVideo 新建元素时返回 null（要等 loadeddata 才递回来）—— 于是这里永远读到 null，
           当场把这张判成"做不出小图档"（thumbNo=1，永久不再试）。
           真机上磁盘里 112 段生成的视频一张首帧都没有、资产管理整排空着、
           远看时卡片只剩一块底色，就是这一句。（用户 2026-10-23 22:4x 报的两条同一个根） */
        var el = (v && v.videoWidth) ? v : null;
        if (!el) return;                 /* 首帧还没解出来：不收场也不判死，4 秒那一刀才收场 */
        grabbed = true;
        var w = el.videoWidth, h = el.videoHeight;
        var s = Math.min(1, THUMB_MAX / Math.max(w, h));
        var cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(w * s));
        cv.height = Math.max(1, Math.round(h * s));
        try {
          cv.getContext('2d').drawImage(el, 0, 0, cv.width, cv.height);
          var url = cv.toDataURL('image/jpeg', 0.72);
          rememberThumb(src, url);
          if (AC.Media.isRef(src)) AC.Media.putThumb(src, url);
        } catch (err) { thumbNo[src] = 1; }
        if (AC.mediaReady) AC.mediaReady();
        fin();
        if (vv) { try { vv.removeAttribute('src'); vv.load(); } catch (e) { void e; } }
      }
      /* 自己建一个一次性的 <video>，不蹭渲染器那一池缓存元素：
         ① 那一池是按"看得见在播"来管淘汰的，取首帧这种活不该插进去；
         ② 取帧要 `crossOrigin`（acmedia:// 主进程回了 CORS 头，带上这个标记画布才不被判污染），
            而渲染器那批元素不带 —— 改它会牵动所有卡片的播放，风险太大，只在这个一次性元素上试。
         解不出来（onerror / 到 4 秒还没首帧）就照实空着：卡片退回底色那块，不影响播放。 */
      vv = document.createElement('video');
      vv.muted = true; vv.playsInline = true; vv.preload = 'auto';
      if (!/^(data:|blob:)/i.test(String(addr || ''))) vv.crossOrigin = 'anonymous';
      vv.addEventListener('loadeddata', function () { grab(vv); });
      vv.addEventListener('error', function () { thumbNo[src] = 1; fin(); });
      vv.src = addr;
      setTimeout(function () {
        if (grabbed) return;
        grabbed = true;                 // 到点收场：这个活不能永远挂着（队列数在制品）
        if (AC.mediaReady) AC.mediaReady();
        fin();
      }, 4000);
    }
    function makeIt() {
    AC.Media.ensure(src).then(function (addr) {
      if (!addr) { thumbNo[src] = 1; return fin(); }
      if (looksVideo(addr) || looksVideo(src)) { videoThumb(addr); return; }
      var im = new Image();
      if (!/^(data:|blob:)/i.test(addr)) im.crossOrigin = 'anonymous';
      im.onload = function () {
        var w = im.naturalWidth || im.width, h = im.naturalHeight || im.height;
        if (!w || !h) { thumbNo[src] = 1; fin(); return; }
        var s = Math.min(1, THUMB_MAX / Math.max(w, h));
        var cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(w * s));
        cv.height = Math.max(1, Math.round(h * s));
        cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
        var url = '';
        try {
          /* PNG 素材多半带透明，压成 JPEG 会糊上一块黑 —— 原图是 PNG 就继续存 PNG */
          url = /\.png$/i.test(String(src)) || /^data:image\/png/i.test(String(addr))
            ? cv.toDataURL('image/png') : cv.toDataURL('image/jpeg', 0.72);
        } catch (err) {
          /* 远端图不给 CORS 时画布会被判污染，toDataURL 直接抛 —— 那就只能用原图档 */
          thumbNo[src] = 1;
          fin();
          return;
        }
        im.src = '';
        rememberThumb(src, url);
        /* 小图档落进媒体库：下次打开这个工程，画布直接读这条二十来 KB 的小图，
           一千张也就不用各解一次 2K 原图（那正是"开档十几秒、越开越卡"的来源） */
        if (AC.Media.isRef(src)) AC.Media.putThumb(src, url);
        /* 小图做出来了就把原图字符串从内存里放掉：一千张 2K 各留一份 base64 是几百兆，
           留小图只要几十兆。但**必须先确认后端真的写成了** —— 桌面版是 file:// 打开的，
           Chromium 在那个来源下禁 IndexedDB，写库静默失败，这时候放掉就是"图当场消失"
           （2026-10-13 真机：自动保存报「这张图的内容没找到」）。没落成就一直留着内存这份。 */
        if (AC.Media.isRef(src) && AC.Media.settled) {
          Promise.resolve(AC.Media.settled(src)).then(function () {
            if (AC.Media.durable(src)) AC.Media.dropOriginal(src);
            if (AC.mediaReady) AC.mediaReady();
          });
        }
        if (AC.mediaReady) AC.mediaReady();
        fin();
      };
      im.onerror = function () { thumbNo[src] = 1; im.src = ''; fin(); };
      im.src = addr;
    }, function () { fin(); });
    }   /* makeIt 到此结束 */

    /* 先问后端一句：这张的小图档是不是早就在库里了。
       在就直接拿来用 —— 不问这一句，每开一次工程就把几百张 2K 原图全解一遍码"重做"小图档，
       开档那一阵主线程全烧在解码上，用户看到的就是"打开软件要等好一阵"（2026-10-20 实测 300 张图：
       页面 472 毫秒就画出了项目主页，之后却被这件事堵了几十秒）。 */
    if (AC.Media.isRef(src)) {
      AC.Media.thumbOf(src).then(function (stored) {
        if (stored) { rememberThumb(src, stored); fin(); return; }
        makeIt();
      }, function () { makeIt(); });
    } else makeIt();
  }

  /* ---------------- 后台小图档队列 ----------------
     分档之后"看得见"不再等于"要解码"（远景只画色块），于是新开一个千张图的工程时
     没人去请求小图档 —— 等你放大回来才现场解一千张原图，正好卡在你最想要跟手的那一下。
     所以开档后在后台慢慢把每张图的小图档做出来并落盘：每批只占几毫秒主线程、
     同时最多解几张，画布该多快还多快。 */
  var tq = [], tSeen = Object.create(null), tRun = 0, tTimer = null, tWaiting = false;
  var T_CONC = 3;             // 同时最多解几张原图
  var T_SLICE_MS = 5;         // 一趟最多占这么多主线程时间

  AC.thumbPrefetch = function (list) {
    var added = 0;
    for (var i = 0; i < (list || []).length; i++) {
      var s = list[i];
      if (!s || tSeen[s] || thumbs.has(s) || thumbNo[s]) continue;
      tSeen[s] = 1;
      tq.push(s); added++;
    }
    if (added) tWaiting = true;
    pumpTQ();
  };

  function pumpTQ() {
    if (tTimer || !tq.length) return;
    tTimer = setTimeout(stepTQ, 80);
  }

  function stepTQ() {
    tTimer = null;
    var until = AC.now() + T_SLICE_MS;
    while (tq.length && tRun < T_CONC) {
      var src = tq.shift();
      delete tSeen[src];
      if (thumbs.has(src) || thumbBusy[src] || thumbNo[src]) continue;
      tRun++;
      makeThumb(src, function () { tRun--; pumpTQ(); });
      if (AC.now() >= until) break;      // 发起本身（读库、建元素）也占时间，到点就下一轮
    }
    /* 这一批全就位了才打卡：从"首页画出来"到这一刻之间，就是用户说的"等它显示完"那一段 */
    if (tWaiting && !tq.length && !tRun && AC.bt) { tWaiting = false; AC.bt('小图档全部就位'); }
    pumpTQ();
  }

  /** 整份文档里还没小图档的图片引用交给队列（开工程、撤销、粘贴之后走这里）。
      分档之后远景不请求图，没有这一句的话"补档"只会发生在你放大看的那一刻 ——
      正好是你最不想卡的时候 */
  AC.thumbPrefetchDoc = function (doc) {
    if (!doc || !doc.nodes) return;
    var out = [];
    for (var i = 0; i < doc.nodes.length; i++) {
      var n = doc.nodes[i];
      if (n.type !== 'image' || !n.src || thumbs.has(n.src) || thumbNo[n.src] || tSeen[n.src]) continue;
      out.push(n.src);
    }
    if (out.length) AC.thumbPrefetch(out);
  };

  /** 队列还有多少活没干完（自测和体检用） */
  AC.thumbQueueSize = function () { return tq.length + tRun; };

  /** 主循环每帧催一趟：交互时本来就在出帧，顺手补几张比定时器等 80ms 更跟手；
      画布闲下来（不再重绘）时由那个 setTimeout 接着管 */
  AC.thumbStep = function () {
    if (!tq.length) return false;
    if (tTimer) { clearTimeout(tTimer); tTimer = null; }
    stepTQ();
    return tq.length > 0 || tRun > 0;
  };

  /** 已解码的小图元素也要封顶（按位图字节，不按条数）：Map 是"最近用过的在队尾"，
      所以从队头开始把元素退掉，地址留着，下次要用再解一次码（解一张 512 的小图很快）。
      skip 是"这一帧正要用那一张"：500 张图的工程里预算一超，回收正好会把刚建好、马上就要画的那张
      置成 null（新元素排在队头 = 最老的），读它就整帧抛错、画布从此不再重绘。
      ⚠ 只在真超预算时才扫这一趟（thumbBytes 增量记着）：500 张小图 × 每建一张都重扫一遍 = 一帧几万次。 */
  function capThumbEls(skip) {
    var live = [], total = 0;
    thumbs.forEach(function (rec, k) { if (rec.el) { live.push(k); total += bytesOf(rec.el); } });
    for (var i = 0; i < live.length && total > THUMB_BYTES; i++) {
      var key = live[i];
      if (key === skip) continue;
      var r = thumbs.get(key);
      if (!r || !r.el) continue;
      total -= bytesOf(r.el);
      thumbBytes -= (r.el.__tbytes || bytesOf(r.el));
      try { r.el.src = ''; } catch (e) { void e; }
      r.el.__tbytes = 0;
      r.el = null;
    }
    if (thumbBytes < 0) thumbBytes = 0;
  }

  function thumbRec(src) {
    if (!src) return null;
    var rec = thumbs.get(src);
    /* 后端已经存着小图档 → 这条最可信，先拿它，别让 thumbNo / thumbBusy 这些运行时状态挡住：
       挡住的后果是"图一直空白"，而字节其实就在库里（重开工程时实测踩过） */
    if (!rec) {
      var stored = AC.Media.isRef(src) ? AC.Media.storedThumb(src) : null;
      if (stored) { rememberThumb(src, stored); rec = thumbs.get(src); }
    }
    if (!rec) {
      if (thumbNo[src]) return null;
      if (thumbBusy[src]) {
        if (AC.now() - thumbBusy[src] > 8000) delete thumbBusy[src];   // 上一次生成卡死了，重来
        else return null;                                             // 还在生成：这一帧先空着
      } else if (!AC.Media.isRef(src) || AC.Media.thumbMissing(src)) {
        makeThumb(src);               // 确认库里没小图档，才自己去解原图做一张
      }
      return null;
    }
    if (!rec.el) {
      var el = new Image();
      el.src = rec.url;
      rec.el = el;
      el.__tbytes = bytesOf(el);
      thumbBytes += el.__tbytes;
      /* 没解码完只能按地址长度估字节，估出来小二十倍 —— 补正一次，否则那 160MB 预算根本拦不住，
         看着像"没超"其实已经吃了几百兆 */
      el.onload = function () {
        el.__bytes = 0;
        thumbBytes -= (el.__tbytes || 0);
        el.__tbytes = bytesOf(el);
        thumbBytes += el.__tbytes;
      };
      if (thumbBytes > THUMB_BYTES) capThumbEls(src);
    }
    thumbs.delete(src); thumbs.set(src, rec);   // 刚用过的挪到队尾
    return rec.el && (rec.el.complete || rec.el.naturalWidth) ? rec.el : null;
  }

  /** 这张图的引用作废了（节点删了、素材库 drop）：小图档跟着清掉 */
  AC.thumbForget = function (src) {
    var rec = thumbs.get(src);
    if (rec && rec.el) {
      thumbBytes -= (rec.el.__tbytes || 0);
      if (thumbBytes < 0) thumbBytes = 0;
      rec.el.src = '';
    }
    thumbs.delete(src);
    delete thumbBusy[src];
    delete thumbNo[src];
  };

  /** 要一个能直接 drawImage 的小图元素：没有就发起生成并返回 null */
  AC.thumb = function (src) { return thumbRec(src); };
  /* 三本账的署名核对（2026-11-12 他三份现场：图片606 的文件里 步点 / 每版下载 / 水印体检 写的全是「图片605」）：
     这几本记在链路的**全局一份**上，编组里几张卡同时在飞，谁后收工盖谁 —— 落现场前不比对卡名，
     就把兄弟卡的账印成这一单的，你我读文件时跟着错账走（上一轮"参考图账串卡"同一族，那次随回退撤了，这次补回来）。
     判据单独放这一份（渲染层第一份装载），自测直接喂假数据钉它。署名缺失（老账没这格）时照旧收下 —— 宁缺勿误伤。 */
  AC.账署名 = function (这份账, 那份署名, 这张卡名) {
    if (这份账 == null) return null;
    const 签 = String(那份署名 == null ? '' : 那份署名);
    if (!签 || !这张卡名 || 签 === String(这张卡名)) return 这份账;
    return '这是「' + 签 + '」的账，不是「' + 这张卡名 + '」的（那一张后收的工，全局那一份被它盖过去了）';
  };
  /* 「这张图是不是刚粘出去的参考图的回显」——一份判据，链路上（交卷前剔候选）和面板（落卡前拒收）共用。
     为什么不能只比像素：比例选「自动」时**新图跟参考图同尺寸是常态**（11-12 图片616 那张 5.5 MB 真产物
     被旧的"同尺寸即拒"当回显误杀，卡空着）。所以同尺寸必须**还同字节**才算回显；
     任何一边字节拿不到（老候选 size=0 / 没量到）才退回只比像素（保住 00:26 那份 585 真回显的形状）。
     gen = 地址落在豆包生成产物命名空间（rc_gen_image…）：那是豆包自己盖章的新产物，绝不拒。 */
  AC.回显判据 = function (one, 尺寸, 字节) {
    if (!one) return '';
    var w = +one.w, h = +one.h;
    var 尺 = 尺寸 || [], 节 = 字节 || [];
    if (one.gen || one.video) return '';              // 产物命名空间 / 视频：这道不判（视频另有封面闸）
    if (!(w > 0 && h > 0 && 尺.indexOf(w + 'x' + h) >= 0)) return '';   // 尺寸没撞上、或没量到尺寸
    var 同节 = !one.size || !节.length || 节.indexOf(one.size) >= 0;    // 两边字节都拿得准时必须同字节
    if (!同节) return '';
    return '跟参考图同尺寸 ' + w + 'x' + h + (one.size && 节.length ? ' 且同字节 ' + one.size : '');
  };

  /** 最后一道画面保险：项目主页那一屏要是没搭起来（清单坏了、样式没落地、开档抛了），
      也不能让窗口黑着一片什么也没有 —— 用户那条硬要求是"启动可以慢，但那一屏必须显示出来"。
      写一句人话进窗口，并把细节留给 %TEMP%\ac-boot.log（AC.bt 已经记下了）。 */
  AC.bootFallback = function (msg) {
    var old = document.getElementById('boot-fallback');
    if (old) old.parentNode.removeChild(old);
    if (!msg) return true;                       // 传空 = 撤掉这句话（自测收尾用）
    var d = document.createElement('div');
    d.id = 'boot-fallback';
    d.setAttribute('style', 'position:fixed;inset:0;display:flex;align-items:center;' +
      'justify-content:center;color:#e8e8ea;font:15px/1.8 system-ui,sans-serif;' +
      'text-align:center;padding:32px;background:#0b0b0d');
    d.textContent = '项目主页没能显示出来：' + msg + '　｜　详情在 %TEMP%\\ac-boot.log';
    document.body.appendChild(d);
    return true;
  };

  /** 要小图的地址（面板里 <img src> 用）：没有就发起生成并返回 null */
  AC.thumbUrl = function (src) { var r = thumbRec(src); return r ? r.src : (thumbs.get(src) || {}).url || null; };

  /** 这张图的小档做不出来（远端污染 / 字节丢了）—— 画的时候该退回原图档。
      ⚠ 但手里已经有小图档了就不算"失败"：曾经失败过一次（远端还没 CORS 通过、后端还没读到）
      之后小图档照样补出来了，还按失败处理的话，这张卡永远去解 2K 原图档，
      一屏几十张就是几十次解码（压测里 120 张全被判成"做不出小图"，整个工程都在解原图）。 */
  AC.thumbFailed = function (src) { return !!thumbNo[src] && !thumbs.has(src); };

  /**
   * 视频元素缓存。返回已就绪的元素，未就绪时返回 null 并在就绪后回调。
   * 默认停在首帧当封面；playing 标记决定要不要继续播。
   */
  AC.getVideo = (src, onReady, key) => {
    if (!src) return null;
    const k = key || src;
    const hit = AC.VIDEO_CACHE.get(k);
    if (hit) {
      /* 用过的挪到队尾（跟 getImage 同一套）：以前命中不动顺序，淘汰按"最早插进来的"错杀 ——
         300 段视频的工程里平移一趟，视野里每段每帧都算未命中，建元素 + 拆元素轮着来，
         每帧多几百次 DOM 操作，卡片还一直黑着 */
      AC.VIDEO_CACHE.delete(k); AC.VIDEO_CACHE.set(k, hit);
      if (hit._ready) return hit;
      if (onReady) hit.addEventListener('loadeddata', () => onReady(hit), { once: true });
      return null;
    }
    const v = document.createElement('video');
    /* 音量默认开着、停在 80% 这一档（用户 2026-10-14）：元素只在建好的这一刻设一次，
       之后 muted 就是"用户自己按过喇叭"的结果，缓存复用不该把它悄悄改回去。
       万一这个浏览器不肯让带声自动播，play() 会自己抛回来，commands.togglePlay 接住再退成静音 */
    v.muted = false;
    v.volume = AC.VBAR.defVol;
    v.loop = true;
    v.playsInline = true;
    /* metadata 而不是 auto：500 个视频要是全都预下载整段，网络和内存都撑不住。
       首帧当封面照样能拿到（本地/acmedia 文件几乎立刻 loadeddata） */
    v.preload = 'metadata';
    /* 远程地址（豆包给的 mp4）不带这个标记的话，画到画布上会被判跨域污染而抛错 */
    if (/^https?:/i.test(src)) v.crossOrigin = 'anonymous';
    v.src = src;
    v._ready = false;
    v.addEventListener('loadeddata', () => {
      v._ready = true;
      if (onReady) onReady(v);
      /* 图片/视频是异步解码的：就绪时必须让画布重画一次，否则节点会一直空着 */
      if (AC.mediaReady) AC.mediaReady();
    });
    AC.VIDEO_CACHE.set(k, v);
    /* 正在播的那个不踢（踢了画面会突然黑掉），其余按最早进来的释放解码器 */
    evictOldest(AC.VIDEO_CACHE, VID_MAX,
      (old) => old === v || !old.paused,
      (old) => { try { old.pause(); old.removeAttribute('src'); old.load(); } catch (e) { void e; } });
    return null;
  };

  /** 按 key 把池子里那个元素**停下来并交还解码器**。
      池子是按 `node.src` 存元素的，所以两张卡共用不到一起、但一换素材/一删卡，旧 key 名下那份就没人管了 ——
      它 `loop = true`、`muted = false`，于是画面早换了、声音还在放（用户 2026-11-06 报的那条）。
      淘汰那一条（evictOldest）故意不踢"正在播的"，所以这一声 pause 只能由换素材/删卡这两处主动喊。 */
  AC.stopVideo = (key) => {
    if (!key) return false;
    const v = AC.VIDEO_CACHE.get(key);
    if (!v) return false;
    try { v.pause(); } catch (e) { void e; }
    AC.VIDEO_CACHE.delete(key);
    try { v.removeAttribute('src'); v.load(); } catch (e) { void e; }
    return true;
  };

  /** 页上此刻**还在播**的每一枚 `<video>`（池子里的、全屏临时那份、看原图浮层那份都算）。
      暂停之后这里必须空 —— 不空就是"画面停了声音还在"，而这一句在界面上永远看不出来，只能这样点名。 */
  AC.在播的视频 = () => {
    const 池 = new Set();
    AC.VIDEO_CACHE.forEach((v) => 池.add(v));
    return [].slice.call(document.querySelectorAll('video'))
      .filter((v) => !v.paused)
      .map((v) => ({
        哪一份: String(v.className || (池.has(v) ? '池子里' : '临时')), 出声: !v.muted && (v.volume || 0) > 0,
        音量: Math.round((v.volume || 0) * 100) / 100, 在池里: 池.has(v)
      }));
  };

  /** 媒体节点空状态里各元素的位置（世界坐标）：左右那两颗 + 和中间那套（图标 / 灰字 / 胶囊）
      全都跟着卡片大小走（mediaLayout 那个 k），画布缩放只是把这整个世界一起放大缩小。 */
  AC.mediaRects = (n) => {
    const L = AC.mediaLayout(n);
    const blockH = L.icon + L.gapIconHint + L.hintFont + L.gapHintPill + L.pillH;
    const top = n.y + (n.h - blockH) / 2;
    const pillY = top + L.icon + L.gapIconHint + L.hintFont + L.gapHintPill;
    const dotY = n.y + (n.h - L.dot) / 2;
    return {
      L,
      icon: { x: n.x + (n.w - L.icon) / 2, y: top, w: L.icon, h: L.icon },
      hint: { x: n.x, y: top + L.icon + L.gapIconHint, w: n.w, h: L.hintFont },
      pill: { x: n.x + (n.w - L.pillW) / 2, y: pillY, w: L.pillW, h: L.pillH },
      dotL: { x: n.x - L.dotGap - L.dot, y: dotY, w: L.dot, h: L.dot },
      dotR: { x: n.x + n.w + L.dotGap, y: dotY, w: L.dot, h: L.dot }
    };
  };

  /** 抓回来、却没地方放的素材（2026-11-11 方案 B 的第二档，他点名要留退路）：
      卡片被删 / 中途换工程时，图**已经到手了** —— 静默丢掉等于白烧一次额度。
      所以字节照样进媒体库（公共的，切工程也不用搬），这里再挂一份清单，
      资产管理那一栏把它列成「没落到卡片上」，他能下载、也能自己拖回画布。
      清单落 localStorage：重开软件还在。只留最近 40 条。 */
  AC.未落卡 = (() => {
    const 键 = 'ac.orphan-assets';
    let 表 = (() => {
      try { const v = JSON.parse(localStorage.getItem(键) || '[]'); return Array.isArray(v) ? v : []; }
      catch (e) { return []; }
    })();
    const 存 = () => { try { localStorage.setItem(键, JSON.stringify(表.slice(-40))); } catch (e) { void e; } };
    return {
      清单: () => 表.slice(),
      条数: () => 表.length,
      /** 同一个 ref 再来一次 = 覆盖并挪到最新（同一张卡反复删/换工程不该堆出一排重复行） */
      加(条) {
        if (!条 || !条.ref) return 表.length;
        const i = 表.findIndex((x) => x && x.ref === 条.ref);
        if (i >= 0) 表.splice(i, 1);
        表.push(Object.assign({ at: Date.now() }, 条));
        while (表.length > 40) 表.shift();
        存();
        return 表.length;
      },
      /** 这份引用后来又被某张卡用上了 → 它已经回到正常那一行，从清单里摘掉 */
      撤(在用) {
        let n = 0;
        表 = 表.filter((x) => { const 走 = !!(x && x.ref && 在用 && 在用[x.ref]); if (走) n++; return !走; });
        if (n) 存();
        return n;
      },
      清() { 表 = []; 存(); }
    };
  })();

  /** 读剪贴板里的第一张图，返回 dataURL；没有图片返回 null */
  AC.readClipboardImage = async () => {
    /* Electron 里走主进程，不受网页剪贴板权限限制（自测时强制走网页路径） */
    if (!AC.forceWeb && window.desktop?.readClipboardImage) {
      return (await window.desktop.readClipboardImage()) || null;
    }
    if (!navigator.clipboard?.read) throw new Error('这个浏览器不支持直接读剪贴板，请按 Ctrl+V');
    for (const it of await navigator.clipboard.read()) {
      const type = it.types.find((t) => /^image\//.test(t));
      if (type) return AC.readFileAsDataURL(await it.getType(type));
    }
    return null;
  };

  AC.sizeOfImage = (src, cb) => {
    const probe = new Image();
    probe.onload = () => cb(probe.naturalWidth, probe.naturalHeight);
    probe.onerror = () => cb(0, 0);
    probe.src = src;
  };

  AC.sizeOfVideo = (src, cb) => {
    const probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.onloadedmetadata = () => cb(probe.videoWidth || 0, probe.videoHeight || 0);
    probe.onerror = () => cb(0, 0);
    probe.src = src;
  };

  AC.now = () => Date.now();

  /* 必须绑着 window 调，裸引用 rAF 在 Chromium 里会 Illegal invocation */
  const rafImpl = window.requestAnimationFrame || window.webkitRequestAnimationFrame
    || ((f) => setTimeout(f, 16));
  AC.raf = (f) => rafImpl.call(window, f);

})(window.AC = window.AC || {});

/* MG-WM:MG-MPSK-KMKY-TDQC-QW3L:微信-叁天 */
