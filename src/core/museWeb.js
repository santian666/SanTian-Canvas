(function (AC) {
  'use strict';

  /* Muse 网页出图（用户 2026-10-31 22:33 那份「Muse页面结构12.json」标定出来的，一条都不猜）：
       ① 新对话那一页就是 https://muse.ai/（标题「Chat — Muse」，写词的框在那一页）；
          打开着某条旧对话时地址是 https://muse.ai/thread/<uuid>（标题「Muse」）。
          → 所以"开一条新对话"= 加载 https://muse.ai/，不用去侧栏找那颗钮 —— 那份 60 颗钮的清单里
            根本没有写着「新对话」的一颗（我上一轮就是卡在这一条上）。
       ② 写词那块是一枚**原生 textarea**，placeholder「消息」，class `textarea.text-text-primary.block`，
          在输入框那一排里，rect [141,1189,389,24]；不是豆包那种 ProseMirror 富文本，
          所以写字走 textarea 原生 setter + input 事件，不碰 execCommand。
       ③ 那一排**没有发送按钮**（60 颗里一颗像发送的都没有）→ 提交只有回车。
          留一手：有的界面是"框里一空就把发送钮藏起来"，所以写完字再当场找一遍新长出来的那颗（见 submitFn）。
       ④ 成果在页面上**只有 blob: 地址**：那 5 张成图 src 全是 blob:https://muse.ai/<uuid>，
          1920×1280 / 1600×1600，class `img.outline-media-protection-border.absolute`；
          `performance` 那份资源清单里一条图片地址都没有 → 「开始抓取」抓不到东西不是挂错了页，
          是这条路本来就拿不到真地址。只能在页面里把 blob 的字节读回来（豆包读 blob 视频用的同一招）。
     ⚠ 这一条**不走** evalInDoubao：那条挑页只认 WEB_GUEST_HOSTS 里的域名，故意不收 muse.ai
        —— 收了以后豆包那一单会被"随便挑一扇像的"挑到 Muse 那一页上（#322 那份现场就是这么来的）。
        这里走 evalInAccountPage：按**账号分区**找页，既不猜域名、也挑不错人。
     ⚠ 下面 PARTS 里那几个 helper 和三个步骤函数会被拼进注入脚本，在 Muse 那一页里跑，
        所以只能互相引用、只依赖浏览器全局，引用到本文件外层名字就是当场 ReferenceError。 */

  var MUSE_HOME = 'https://muse.ai/';
  /* ⚠ 页面里那几段（waitFn / submitFn / probeFn 和 PARTS）用到的数**全写成字面量**，不许引用下面这两个常量：
     注入脚本只带 PARTS 那批名字，引用到模块级变量在本进程里跑得好、一到 Muse 页面就 ReferenceError，
     而它抛在轮询里就是"那一枪永远不回话"（豆包那条踩过两次，自测 evalPart 那一行就是盯着这个的）。
     成图那一类：`outline-media-protection-border`；字节上限 45MB 同豆包读 blob 视频那一档。 */

  /* 配方（T5-B 第三段）：Muse 那一页的"知识"从服务器下发的那份里取；拿不到就用下面这套内置值。
     ⚠ 内置值必须与改造前的硬编码一字不差（写词框那一格就是原来认 class 那一条）。
     注入进 Muse 页里的函数读不到 AC.Recipe，所以由 code() 把这一份当参数带进去；本文件里那些
     宿主的函数（不开新页面的那些）直接走这里。 */
  function 配方() {
    function 组(k, 兜底) {
      try {
        var v = (AC.Recipe && AC.Recipe.选) ? AC.Recipe.选('muse.' + k) : null;
        return (v && v.length) ? v.slice() : 兜底.slice();
      } catch (e) { return 兜底.slice(); }
    }
    function 数(k, 兜底) {
      try { return (AC.Recipe && AC.Recipe.数) ? AC.Recipe.数('muse.' + k, 兜底) : 兜底; } catch (e) { return 兜底; }
    }
    return {
      写词框: 组('写词框', ['textarea.text-text-primary']),
      发送名: 组('发送名', ['发送', '提交', 'Send', 'Submit']),
      文件框: 组('文件框', ['input[type=file]']),
      成图类名: 组('成图类名', ['outline-media-protection-border']),
      成果最小边: 数('成果最小边', 300),
      消息行: 组('消息行', ['[class*="group/msg"]']),
      回复中: 组('回复中', ['正在回复']),
      我方标签: 组('我方标签', ['用户消息', '你']),
      助手标签: 组('助手标签', ['助手消息']),
      门牌路径: 组('门牌路径', ['/thread/']),
      聊天钮名: 组('聊天钮名', ['打开聊天', '聊天']),
      新对话钮名: 组('新对话钮名', ['新旁聊', '新建对话']),
      旁聊行名: 组('旁聊行名', ['旁聊']),
      文件框: 组('文件框', ['input[type=file]'])
    };
  }

  /* 这一页此刻的地址。单开一手是为了能在自测里冒充（跟豆包那条 pageHref 同理由）：
     本页跑注入脚本时 location.href 是我们画布的 file://，冒充一下才验得了"换没换成那条对话" */
  function href() {
    try { return String(window.__acMuseHref != null ? window.__acMuseHref : location.href || ''); }
    catch (e) { return ''; }
  }

  /* 那一枚写词的框：先认标定出来的那一条 class，认不出再退回"页面上任何一枚看得见的 textarea"。
     退回那一手是必须的 —— Muse 改版或者他那一页的 class 前缀跟他导出来那份不一样时，
     只认死 selector 就变成"点了发送什么也没发生"，而他看不见是为什么。 */
  function findBox(配) {
    /* 配方给的候选选择器先试（服务器改版时只换这一组就够）；组里没有一条命中再走下面那三条老路。
       只收"真能写字"的元素（textarea / input / contenteditable）—— 配方写歪了不许把一整页的壳当成输入框。 */
    var 选 = (配 && 配.写词框) || [];
    var i;
    for (i = 0; i < 选.length; i++) {
      var 中 = null;
      try { 中 = document.querySelector(String(选[i])); } catch (e) { 中 = null; }
      if (!中) continue;
      var 签 = String(中.tagName || '').toLowerCase();
      if (签 === 'textarea' || 签 === 'input' || 中.isContentEditable) return 中;
    }
    var all = [].slice.call(document.querySelectorAll('textarea'));
    for (i = 0; i < all.length; i++) {
      if (/text-text-primary/.test(String(all[i].className || ''))) return all[i];
    }
    for (i = 0; i < all.length; i++) {
      if (all[i].offsetParent != null && String(all[i].placeholder || '') === '消息') return all[i];
    }
    for (i = 0; i < all.length; i++) {
      if (all[i].offsetParent != null && !all[i].disabled && !all[i].readOnly) return all[i];
    }
    return null;
  }

  /* 地址里那一截门牌（/thread/<uuid>）；停在新对话那一页 / 上是空串 */
  function tid(u, 路径) {
    /* 配方（T5-B）：门牌路径由服务器下发；注入脚本里拿不到 AC，所以第二个参数由调用方带进来。
       宿主这边（typeof AC 有值）不传也对 —— 直接读配方。 */
    var p = String(路径 || '');
    if (!p) {
      try {
        if (typeof AC !== 'undefined' && AC && AC.Recipe && AC.Recipe.选) {
          var g = AC.Recipe.选('muse.门牌路径');
          p = (g && g[0]) || '';
        }
      } catch (e) { p = ''; }
    }
    p = p || '/thread/';
    var 转 = String(p).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    var m = new RegExp(转 + '([^/?#]+)').exec(String(u == null ? href() : u));
    return m ? m[1] : '';
  }
  /* 宿主这一侧用：门牌路径 / 「这条地址是不是 /thread/new 那条空对话」 */
  function 门牌路() {
    try { var g = 配方().门牌路径; return (g && g[0]) || '/thread/'; } catch (e) { return '/thread/'; }
  }
  function 是空对话(址) {
    var r = String(门牌路()).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + 'new';
    return new RegExp(r + '([/?#]|$)', 'i').test(String(址 || ''));
  }

  /* 这一页此刻挂着的所有 blob: 媒体地址（图 + 视频，含 <video> 里那些 <source>）。
     提交之前先抄一份当"底子"，等成果那一段只认**这份里没有的**那些 —— 右栏那些历史缩略图
     也是页面上的图，拿底子一减就分掉了（#301/#312 那一类"把侧栏当成果"的病）。 */
  function blobsNow() {
    var out = {};
    [].slice.call(document.querySelectorAll('img')).forEach(function (e) {
      var s = String(e.currentSrc || e.src || '');
      if (s.indexOf('blob:') === 0 && (e.naturalWidth || 0) >= 64) out[s] = 1;
    });
    [].slice.call(document.querySelectorAll('video')).forEach(function (v) {
      var ss = [v.currentSrc, v.src];
      [].slice.call(v.querySelectorAll('source')).forEach(function (x) { ss.push(x.src); });
      ss.forEach(function (s) { if (s && s.indexOf('blob:') === 0) out[s] = 1; });
    });
    return Object.keys(out);
  }

  /* 页面上看得见的那一排框和钮（只在办不成时带回去）：他报"点了没反应"，
     只有这一份分得清是没登录、停在介绍页、还是 Muse 换了那一排的长相 */
  function 看一圈() {
    var f = [].slice.call(document.querySelectorAll('textarea,input[type=text],[contenteditable=true]'))
      .filter(function (e) { return e.offsetParent != null; })
      .map(function (e) { return String(e.tagName + '.' + (e.className || '')).slice(0, 90); });
    var b = [].slice.call(document.querySelectorAll('button,[role=button]'))
      .filter(function (e) { return e.offsetParent != null; }).slice(0, 30)
      .map(function (e) {
        return (String(e.textContent || '').replace(/\s+/g, ' ').trim() ||
          String(e.getAttribute('aria-label') || '') || '（无字）').slice(0, 24);
      });
    var 字 = String((document.body && document.body.innerText) || '').replace(/\s+/g, ' ').slice(0, 300);
    return { 地址: String(href()).slice(0, 160), 标题: String(document.title || ''), 框: f, 钮: b,
      那页写着: 字, 像没登录: /登录|Log in|Sign in|Get started/i.test(字) };
  }

  /* 一张图的"内容指纹"：画到 16×16 的小画布上，每格取 R/G/B 均值、各压成 16 档（一档 = 16 级），
     拼成 768 个十六进制字符。为什么只能比内容（他 11-01 12:34 那份现场）：Muse 把参考图**也画成带
     `outline-media-protection-border` 的 2848×1600 大图**，提交那一刻还换一个 blob 地址重挂一遍 ——
     class 闸和"底子里没有"这条闸同时被它穿过去，于是第二张参考图当成成果回了卡片。
     为什么比"像不像"而不是比哈希：同一张图换个容器（PNG→WebP）再缩到 16×16，大多数格子还在原来那一档，
     少数会跳一档；拿哈希比的话一跳就整个对不上，这道闸等于没装。算不出来（取不到字节 / 解不开 / 视频）
     回空串，空串不参与比对 —— 宁可放过，也不误杀真成果。 */
  function 指纹URL(u) {
    return fetch(u).then(function (r) { return r.blob(); }).then(function (b) {
      return new Promise(function (done) {
        var url = '';
        try { url = URL.createObjectURL(b); } catch (e) { done(''); return; }
        var im = new Image();
        var 收 = function (v) { try { URL.revokeObjectURL(url); } catch (e) { void e; } done(v); };
        im.onload = function () {
          try {
            var cv = document.createElement('canvas'); cv.width = 16; cv.height = 16;
            var cx = cv.getContext('2d'); cx.drawImage(im, 0, 0, 16, 16);
            var d = cx.getImageData(0, 0, 16, 16).data, s = '';
            for (var i = 0; i < d.length; i += 4) {
              s += (d[i] >> 4).toString(16) + (d[i + 1] >> 4).toString(16) + (d[i + 2] >> 4).toString(16);
            }
            收(s);
          } catch (e) { 收(''); }
        };
        im.onerror = function () { 收(''); };
        im.src = url;
      });
    }, function () { return ''; });
  }

  /* 两条指纹像不像（0~1）：一个一个数比，跳一档以内（±16 级）算一样。
     比对门槛定在 0.96 是照着"改一小块的生成单"给的：那种单子会差掉大片格子，撞不进这一档。 */
  function 像不像(a, b) {
    var s = String(a || ''), t = String(b || '');
    if (!s.length || s.length !== t.length) return 0;
    var 同 = 0;
    for (var i = 0; i < s.length; i++) {
      if (Math.abs(s.charCodeAt(i) - t.charCodeAt(i)) <= 1) 同++;
    }
    return 同 / s.length;
  }

  /* 输入框那一排挂着几个附件（图 / 视频）—— 三个条件一起：字节是本页现造的（blob:/data:）、
     就贴在框上或框下那一小排（上下不超过 280 像素、水平跟框有重叠）、而且**不在聊天流里**。
     ⚠ "不在聊天流里"是那份导出量出来的硬凭据（消息行走 `div.group/msg` → `hatch-chat-groupable-bubble`，
        容器 `div.@container/chat-feed`）：根路径那一页**上一单那条对话还在渲染**，成果图就摆在框上方，
        光按位置数会把它们数进来（多 = 白重载一次，更糟的是气泡会乱点名）。
     ⚠ 为什么要有这一手（11-01 16:03 那份现场）：Muse 回的那段字第一句是「这张是单帧截图
        （512×288，正好 16:9），纯风景、无人」—— 那是**上一单**退路送进去的那张帧的尺寸，
        这一单交的是真视频（`挂上=1 / 退回首帧几件=0`）。那一页停在根路径时我们不做任何清理，
        上一单框里剩下的附件就跟着这一单一起发了出去。数这一眼，才看得见"框是不是干净的"。
     ⚠ 数少了 = 照旧发但现场看得见（框的 rect 和 图/影 两个数都记着），数多了 = 白重载一次。 */
  function 框内料(配) {
    var ed = findBox(配);
    if (!ed) return { 图: 0, 影: 0, 框: null };
    var r = ed.getBoundingClientRect();
    var 行 = (配 && 配.消息行 && 配.消息行[0]) || '[class*="group/msg"]';
    function 在流里(e) {
      try { if (e.closest('[class*="chat-feed"], ' + 行 + ', [class*="hatch-chat"]')) return true; } catch (e2) { void e2; }
      try { return !!e.closest('[class*="chat-feed"], [class*="group/msg"], [class*="hatch-chat"]'); } catch (e3) { return false; }
    }
    function 在框上(e) {
      var q = e.getBoundingClientRect();
      if (q.width < 8 || q.height < 8) return false;
      if (在流里(e)) return false;
      var 竖距 = q.bottom < r.top ? (r.top - q.bottom) : (q.top > r.bottom ? (q.top - r.bottom) : 0);
      if (竖距 > 280) return false;
      return q.right > r.left && q.left < r.right;
    }
    function 本地(s) { return s.indexOf('blob:') === 0 || s.indexOf('data:') === 0; }
    var 图 = 0, 影 = 0;
    [].slice.call(document.querySelectorAll('img')).forEach(function (e) {
      if (本地(String(e.currentSrc || e.src || '')) && 在框上(e)) 图++;
    });
    [].slice.call(document.querySelectorAll('video')).forEach(function (e) {
      var s = String(e.currentSrc || e.src || '');
      if ((!s || 本地(s)) && 在框上(e)) 影++;
    });
    return { 图: 图, 影: 影,
      框: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] };
  }

  var PARTS = { href: href, findBox: findBox, tid: tid, blobsNow: blobsNow, 看一圈: 看一圈,
    指纹URL: 指纹URL, 像不像: 像不像, 框内料: 框内料 };

  /* ---------------- ① 看一眼这一页好了没（等新对话页能用就靠它掐点） ---------------- */
  function probeFn(opt) {
    var 配 = (opt && opt.配方) || {};
    var ed = findBox(配);
    /* 条数 = 那一页此刻挂着几条消息（他那份导出里每条消息都是 `div.group/msg`）。
       这一格是拿来判"到底有没有真开成一条新对话"的：停在根路径 ≠ 新对话 ——
       11-02 11:44 那份现场进门就挂着 19 段，Muse 的上下文里还装着昨天那条视频，于是它答的是昨天那条。 */
    var 条 = 0;
    var 行 = (配.消息行 && 配.消息行[0]) || '[class*="group/msg"]';
    try { 条 = document.querySelectorAll(行).length; } catch (e) { 条 = -1; }
    var 回中 = (配.回复中 && 配.回复中[0]) || '正在回复';
    var 门路 = (配.门牌路径 && 配.门牌路径[0]) || '/thread/';
    return { url: String(href() || ''), 门牌: tid(null, 门路), 有框: !!ed,
      框里几个字: ed ? String(ed.value != null ? ed.value : '').replace(/\s+/g, '').length : -1,
      框内: 框内料(配), 条数: 条, 底子: blobsNow(), 焦点: document.hasFocus() === true,
      /* B 批量补回车前要看这一格：页上已经写着「正在回复」就说明那一下其实送出去了，绝不能再补一次 */
      正在回复: (document.body && String(document.body.innerText || '').indexOf(回中) >= 0) };
  }

  /* ---------------- ② 写词 + 提交（回车；框里一空才露面的那种发送钮也找一遍） ---------------- */
  function submitFn(opt) {
    var 配 = (opt && opt.配方) || {};
    var prompt = String((opt && opt.prompt) || '');
    var base = {};
    ((opt && opt.baseline) || []).forEach(function (s) { base[s] = 1; });
    var ms = (opt && opt.ms) || 12000;
    var t0 = Date.now();
    var 回中 = (配.回复中 && 配.回复中[0]) || '正在回复';
    var 门路 = (配.门牌路径 && 配.门牌路径[0]) || '/thread/';
    var 发名 = (配.发送名 && 配.发送名.length) ? 配.发送名 : ['发送', '提交', 'Send', 'Submit'];
    var 发牌 = new RegExp(发名.map(function (s) {
      return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }).join('|'), 'i');

    function 等框() {
      return new Promise(function (done) {
        var 眼 = 0;
        (function tick() {
          if (findBox(配)) { done({ ok: true, 眼: 眼 }); return; }
          if (Date.now() - t0 > ms) { done({ ok: false, 眼: 眼 }); return; }
          setTimeout(tick, 150);
        })();
      });
    }
    /* 原生 textarea 的赋值要走它自己原型上那个 setter：直接改 .value React 收不到变化，
       它那一份受控值会把我们写的字再抹回空的（豆包那条踩过同一个坑） */
    function 写字(ed) {
      var proto = ed.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      var d = Object.getOwnPropertyDescriptor(proto, 'value');
      try { d.set.call(ed, prompt); } catch (e) { ed.value = prompt; }
      ed.dispatchEvent(new Event('input', { bubbles: true }));
      ed.dispatchEvent(new Event('change', { bubbles: true }));
      return String(ed.value || '').length;
    }
    function 回车(ed) {
      /* 先把光标放进去：那一页在抽屉里、刚加载时活动元素常常还是 BODY，
         焦点不在框上，Muse 那份 onKeyDown 收不到（豆包那条同一条坑，见它 focusFn） */
      try { ed.focus(); } catch (e) { void e; }
      ['keydown', 'keypress', 'keyup'].forEach(function (k) {
        ed.dispatchEvent(new KeyboardEvent(k, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13,
          bubbles: true, cancelable: true }));
      });
    }
    /* 框里一空就冒出来的那颗发送钮：按字面认（发送 / Send），认不出就认"输入框那一排里、
       写词这一下之后**新长出来**的钮"（底子那份是提交前抄的钮清单）。
       绝不乱点页面上别的钮 —— 那一排里有"共享页面 / 更多选项 / 留下心情"这些（那份导出的原话）。 */
    function 找发送钮(前) {
      var now = [].slice.call(document.querySelectorAll('button,[role=button]')).filter(function (e) {
        return e.offsetParent != null;
      });
      var byText = null, fresh = null;
      now.forEach(function (e) {
        var t = String(e.textContent || '').replace(/\s+/g, ' ').trim() + '|' +
          String(e.getAttribute('aria-label') || '') + '|' + String(e.getAttribute('title') || '');
        if (发牌.test(t)) byText = byText || e;
        var k = String(e.textContent || '').trim() + '#' + String(e.className || '');
        if (!前[k]) fresh = fresh || e;
      });
      var pick = byText || null;
      return { 点: pick, 靠: pick ? (byText ? '写着发送那一颗' : '') : (fresh ? '这一排里新长出来的那一颗' : '没找到'),
        fresh: fresh };
    }

    return 等框().then(function (w) {
      if (!w.ok) return Promise.resolve({ ok: false, 断在: '没有输入框', 眼: w.眼, 现场: 看一圈() });
      var ed = findBox(配);
      var 钮底 = {};
      [].slice.call(document.querySelectorAll('button,[role=button]')).forEach(function (e) {
        钮底[String(e.textContent || '').trim() + '#' + String(e.className || '')] = 1;
      });
      var 写了 = 写字(ed);
      回车(ed);
      return new Promise(function (done) {
        var 眼 = 0, 点过钮 = false, 重打 = 0;
        (function tick() {
          var cur = findBox(配);
          var 框里 = cur ? String(cur.value || '').replace(/\s+/g, '').length : 0;
          var 空了 = !cur || 框里 === 0;
          /* ⚠ `/thread/new` 是"还没提交的那条空对话"，**不算换到了对话**：
             旧写法 `!!tid() || href().indexOf('muse.ai/thread') >= 0` 在它上面两样都命中 ——
             回车 12 毫秒后就报"提交成功"，其实框里还留着 1413 个字、一个字都没送出去
             （2026-11-08 01:55 现场 `画面8`：清空:false、门牌:new、眼:0，然后 50 秒拿不到号）。 */
          var 门 = tid(null, 门路);
          var 换了页 = !!门 && 门 !== 'new';
          /* 页上已经写着「正在回复」= 这一下其实送出去了（Muse 保留框里那段字）：再补回车就是重复发一条 */
          var 在回 = !!(document.body && String(document.body.innerText || '').indexOf(回中) >= 0);
          /* ⚠ "送出去了"只认这三样：框空了、地址换成了**真**对话、或者页上已经在回复。
             **页面上长了新 blob 不算** —— 他 11-01 11:36 那份现场就是这一条害的：那一单是视频单，
             页面刚加载完（底子还是空的），框里留着 22 个字没送出去，可老代码看见"新长出 2 个 blob"
             就报了提交成功，下面等结果那一段于是把页面自己挂出来的东西当成果回了卡片。 */
          if (空了 || 换了页 || 在回) {
            done({ ok: true, 清空: 空了, 换了页: 换了页, 正在回复: 在回, 门牌: 门, url: String(href() || ''),
              眼: 眼, 等了ms: Date.now() - t0, 写了几个字: 写了, 回车按了几次: 1 + 重打,
              怎么送的: 点过钮 ? '回车没成，点了' + (找发送钮(钮底).靠 || '那颗') : '回车', 钮点过了: 点过钮 });
            return;
          }
          /* 每 1.2 秒重打一次（最多 3 次）：刚进新对话那一页还在挂、React 那一份 onKeyDown 有可能
             还没装上，头一次回车常落在空处（豆包那条 #82 同一个形状）。重打前把字重新写一遍 ——
             它可能被受控值抹回了空，那样连"字在框里"都不成立。 */
          if (眼 % 8 === 7 && 重打 < 3) { 重打++; if (cur) { 写了 = 写字(cur); 回车(cur); } }
          /* 回车两秒还纹丝不动 → 当场再找一遍那颗发送钮（只找一次，别在页面上翻个没完） */
          if (眼 === 12 && !点过钮) {
            点过钮 = true;
            var f = 找发送钮(钮底);
            if (f.靠 !== '没找到' && f.fresh) { try { f.fresh.click(); } catch (e) { void e; } }
          }
          if (眼 * 150 > ms) {
            done({ ok: false, 断在: '这句没送出去：框里还留着 ' + 框里 + ' 个字' +
              '（回车按了 ' + (1 + 重打) + ' 次' + (点过钮 ? '、发送钮也点过' : '') + '，那一页没反应）',
              写了几个字: 写了, 框里几个字: 框里, 回车按了几次: 1 + 重打, 眼: 眼, 等了ms: Date.now() - t0,
              找过发送钮: 点过钮 ? (找发送钮(钮底).靠 || '没找到') : '还没到找钮那一步', 现场: 看一圈() });
            return;
          }
          眼++;
          setTimeout(tick, 150);
        })();
      });
    });
  }

  /* ---------------- ③ 等成果：只认底子里没有的那几个 blob，并把字节在页内读回来 ----------------
     带 `opt.捞` 时走的是另一档 —— **手工回传**（右键那颗）：这一页不提交、不重开、不清框，
     去的正是这一单当初那条对话，成果早就挂在页上了，"进门那份底子"这一判据在这里会把每张都滤掉。
     这一档改成按**位置**认：只取排在"我们那句词那一条消息"**之后**、而且不在那一条里面的媒体。 */
  function waitFn(opt) {
    var base = {};
    ((opt && opt.baseline) || []).forEach(function (s) { base[s] = 1; });
    var ms = (opt && opt.ms) || 180000;
    var wantVideo = !!(opt && opt.video);
    var t0 = Date.now();
    var 是捞 = !!(opt && opt.捞);
    var 配 = (opt && opt.配方) || {};
    var 门路 = (配.门牌路径 && 配.门牌路径[0]) || '/thread/';
    var 我方 = String((opt && opt.我方) || '').replace(/\s+/g, ' ').trim();
    /* 我们那一条消息那一行开头写的标签：主聊天是「用户消息：」，旁聊那一页是「你：」（#345 那一课）
       配方（T5-B 第三段）：这一组标签改由服务器下发（默认值与原来一字不差）。 */
    var 我标 = (配.我方标签 && 配.我方标签.length) ? 配.我方标签 : ['用户消息', '你'];
    var 我前 = new RegExp('^(?:' + 我标.map(function (s) {
      return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }).join('|') + ')\\s*[：:]');
    var 成类 = (配.成图类名 && 配.成图类名.length) ? 配.成图类名 : ['outline-media-protection-border'];
    var 边 = (+配.成果最小边 > 0) ? +配.成果最小边 : 300;
    /* 图片单也要认"这一条回的是文字"（2026-11-10 他真机报的：发一句词进去，Muse 回了**一段提示词文字**、
       一张图都没长 → 旧写法只等图，空转到 210 秒到点，卡片上一直挂着"正在生成中"，谁也不知道为什么）。
       这两样跟文本档同一份配方：每条消息自己带一枚标签（`助手消息：` / 旁聊那页是别的），
       「正在回复」= 它还在写。 */
    var 助标 = (配.助手标签 && 配.助手标签.length) ? 配.助手标签 : ['助手消息'];
    var 助前 = new RegExp('^(?:' + 助标.map(function (s) {
      return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }).join('|') + ')\\s*[：:]');
    var 回中 = (配.回复中 && 配.回复中[0]) || '正在回复';
    /* "这一条回的是文字"那一手要过多久才许下结论（默认 45 秒：真出图很少超过它，而文本回答早写完了。
       自测把它压到几百毫秒才跑得完，所以留这一个口子，不是界面上的开关） */
    var 回字地板 = (opt && +opt.回字早停ms > 0) ? +opt.回字早停ms : 45000;
    /* **每一眼重认**（Muse 那一页是虚拟滚动，我们那条会被滚出去再重挂成新元素 —— #343 那一课）：
       认不出这句词就回 null，那一眼**一张都不取** —— 认不出还取 = 把碰巧开着那条对话的图写进这张卡（#255）。 */
    function 认锚() {
      if (!我方) return null;
      var 头 = 我方.slice(0, 40), 收 = [];
      [].slice.call(document.querySelectorAll('div,section,article,p,li')).forEach(function (e) {
        var t = String(e.textContent || '').replace(/\s+/g, ' ').trim();
        if (!我前.test(t)) return;
        if (头 && t.replace(我前, '').replace(/^\s+/, '').indexOf(头) < 0) return;
        var r = e.getBoundingClientRect();
        if (r.width < 60 || r.height < 8) return;
        收.push(e);
      });
      /* 只留最里层那一条（外层壳的 textContent 也以同一个前缀开头，两层都算会取到外面那层，
         于是"在我们那条之后"就变成了"在整页之后"）：谁包着别人就把谁剔掉，不看字数。 */
      var 找 = null;
      收.filter(function (e) {
        return !收.some(function (o) { return o !== e && e.contains(o); });
      }).forEach(function (e) {
        /* 文档顺序取**最靠下**那一条：同一句话页上可能有好几条（他连发过三次那一课，#343） */
        if (!找 || (找.compareDocumentPosition(e) & 4)) 找 = e;
      });
      return 找;
    }
    var 锚见过 = 0;
    /* ⚠ 进门先**把这一页此刻挂着的所有 blob 认成"提交前就有的"**（传进来的底子只是下限，不是全部）：
       Muse 那一页自己加载完还会陆续挂出东西（顶栏头像动画、右栏那些预览），上一版 11:36 那份现场里
       "底子"抄到的是空数组（那一页才开 2.9 秒），那些迟到的页面家具就全成了"新长出来的成果"。
       真成果不可能在我们开始看这一页之前就摆在那儿 —— Muse 出图出片都要十几秒，这一手不会误杀。
       ⚠ 手工回传那一档**不能**抄这一份：成果就是"进门那一眼已经挂在页上的"那一张（抄了就一张不剩）。 */
    if (!是捞) blobsNow().forEach(function (s) { base[s] = 1; });

    /* 页面上像成果的媒体元素：图认那一条 class（导出里 5 张全是它），视频认 <video> 的 blob 源。
       ⚠ 两类**分开记，绝不互相当替补**：他 23:18 那一单就是这条栽的 —— 图片单在提交后 1.2 秒
       捞回一条 480×480 的 mp4（顶栏那枚会动的头像），因为老代码有一句"这一类没有就挑别的类"。
       卡片上因此挂进去一个视频（节点 src 变成 med://….mp4，渲染器两条路都打不开）。 */
    /* 被闸挡下来的那些长什么样，一份份记着（挡住的）：真机要是"等满也没认到成果"，
       这一格直接说清页上那些图为什么不算 —— 不用再来回猜一轮（他给过的那 7 份抓包文件就是这么耗掉的）。 */
    var 挡住的 = [];
    /* 只认"排在我们那一条消息**之后**、而且不在那一条里面"的那些媒体（手工回传那一档）。
       参考图是贴在我们那一条里面的（Muse 把参考图画成跟成果同一种大图、还换个 blob 地址重挂 ——
       #331 那一课），所以光按文档顺序比还不够，必须把"被我们那条包着"的剔掉；
       顶栏那枚会动的头像、右栏那些预览都在聊天流外面，靠下面那三道尺寸/class 闸挡。 */
    function 在锚后(锚, e) {
      if (!锚) return false;
      var p = 锚.compareDocumentPosition(e);
      return !!(p & 4) && !(p & 16);
    }
    /* 2026-11-08 22:03 那份现场：结果气泡已经在页上（钮的 aria 写着「打开生成的图片…」、22:24 的结构里
       那张图是 1920×1080 的 blob <img>），可等结果那 213 秒里 `页上blob` 只剩顶栏头像那一条 ——
       虚拟滚动/懒加载没把最后那条真正挂出来。收结果这一段补两手：
       ① 每一眼先把聊天流滚到底，让虚拟列表把最后一条挂出来；
       ② 锚之后已经有「打开生成的图片…」气泡、却还没有可读的 <img> 时，点开它读预览大图。 */
    function 滚到最新(锚) {
      var 行 = (配.消息行 && 配.消息行[0]) || '[class*="group/msg"]';
      var 底 = 锚 || null;
      if (!底) {
        var 行们 = [];
        try { 行们 = [].slice.call(document.querySelectorAll(行)); } catch (e) { 行们 = []; }
        if (行们.length) 底 = 行们[行们.length - 1];
      }
      if (!底) return null;
      function 能滚(e) {
        try {
          if (!e || e === document.body || e === document.documentElement) return false;
          if ((e.clientHeight || 0) < 160) return false;
          if ((e.scrollHeight || 0) <= (e.clientHeight || 0) + 24) return false;
          return /(auto|scroll|overlay)/.test(String(getComputedStyle(e).overflowY || ''));
        } catch (err) { return false; }
      }
      var n = 底.parentElement, 盒 = null;
      while (n && n !== document.body && n !== document.documentElement) {
        if (能滚(n)) { 盒 = n; break; }
        n = n.parentElement;
      }
      if (!盒) {
        try {
          var 流 = 底.closest('[class*="chat-feed"]');
          if (流 && 能滚(流)) 盒 = 流;
        } catch (e2) { void e2; }
      }
      if (!盒) return null;
      var 前 = 盒.scrollTop || 0;
      var 底位 = Math.max(0, (盒.scrollHeight || 0) - (盒.clientHeight || 0));
      if (底位 - 前 > 4) {
        try { 盒.scrollTop = 底位; } catch (e3) { void e3; }
        try { 盒.dispatchEvent(new Event('scroll', { bubbles: true })); } catch (e4) { void e4; }
      }
      return { 容器: String(盒.className || 盒.tagName || '').slice(0, 60),
        前: Math.round(前), 底: Math.round(底位), 滚了: 底位 - 前 > 4 };
    }
    /* 锚之后那颗「打开生成的图片…」气泡（22:24 那份结构里导出来的 aria 就是这一句）。
       只在收结果这一段用：只点这一种钮，别的一概不碰。 */
    function 找图片气泡(锚) {
      if (!锚) return null;
      var 钮 = [].slice.call(document.querySelectorAll('button,[role="button"]'));
      for (var i = 0; i < 钮.length; i++) {
        var e = 钮[i];
        if (!在锚后(锚, e)) continue;
        var 字 = String(e.getAttribute('aria-label') || '') + ' ' +
          String(e.getAttribute('title') || '') + ' ' +
          String(e.textContent || '').replace(/\s+/g, ' ').trim();
        if (!/打开生成的图片|查看生成的图片|查看图片|打开图片/.test(字)) continue;
        var r = e.getBoundingClientRect ? e.getBoundingClientRect() : { width: 0, height: 0 };
        if ((r.width || 0) < 80 || (r.height || 0) < 60) continue;
        return { e: e, 字: 字.slice(0, 80) };
      }
      return null;
    }
    /* 点开气泡之后页上出现的大图：真像素够大 + 屏上也够大（输入框那一排的参考图缩略图只有几十像素）。
       不要求成图那个 class —— 预览大图未必带它，这正是要兜的那一档。 */
    function 预览候选(锚) {
      var out = [];
      [].slice.call(document.querySelectorAll('img')).forEach(function (e) {
        var s = String(e.currentSrc || e.src || '');
        /* 不再只认 blob：Muse 新版成果可能是 https / data 地址（2026-11-09 17:59 现场）。 */
        if (!/^(blob:|https?:|data:image\/)/i.test(s)) return;
        /* 只认锚之后的（预览大图挂在 body 末尾，也在锚之后）—— 上面那些旧消息里的图不算 */
        if (锚 && !在锚后(锚, e)) return;
        if (!是捞 && base[s]) return;
        var w = e.naturalWidth || 0, h = e.naturalHeight || 0;
        if (w < 边 || h < 边) return;
        var r = e.getBoundingClientRect ? e.getBoundingClientRect() : { width: 0, height: 0, top: 0, left: 0 };
        if ((r.width || 0) < 200 || (r.height || 0) < 120) return;
        out.push({ url: s, kind: 'image', w: w, h: h, cls: String(e.className || ''),
          屏宽: Math.round(r.width || 0), 屏高: Math.round(r.height || 0),
          顶: Math.round(r.top || 0), 左: Math.round(r.left || 0),
          像成图: 成类.some(function (k) { return String(e.className || '').indexOf(k) >= 0; }) ? 1 : 0 });
      });
      /* 有些版本把图放在气泡的 CSS 背景上（没有 <img>）：只扫气泡/弹层这几个容器，别把整页扫一遍。 */
      [].slice.call(document.querySelectorAll('[class*="bubble"],[role="dialog"],[class*="lightbox"],[class*="modal"]')).forEach(function (e) {
        var bg = '';
        try { bg = String(getComputedStyle(e).backgroundImage || ''); } catch (err) { bg = ''; }
        var m = /url\(['"]?([^'")]+)['"]?\)/.exec(bg);
        if (!m || !m[1] || m[1] === 'none') return;
        var u = m[1];
        if (锚 && !在锚后(锚, e)) return;
        if (!是捞 && base[u]) return;
        var r = e.getBoundingClientRect ? e.getBoundingClientRect() : { width: 0, height: 0, top: 0, left: 0 };
        if ((r.width || 0) < 200 || (r.height || 0) < 120) return;
        out.push({ url: u, kind: 'image', w: Math.round(r.width || 0), h: Math.round(r.height || 0),
          cls: '背景图', 屏宽: Math.round(r.width || 0), 屏高: Math.round(r.height || 0),
          顶: Math.round(r.top || 0), 左: Math.round(r.left || 0), 像成图: 1 });
      });
      out.sort(function (a, b) { return (b.w * b.h) - (a.w * a.h); });
      return out;
    }
    function 关预览() {
      var 法 = 'Esc';
      try {
        ['keydown', 'keyup'].forEach(function (t) {
          document.dispatchEvent(new KeyboardEvent(t,
            { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true }));
        });
      } catch (e) { void e; }
      try {
        var 钮 = [].slice.call(document.querySelectorAll('button,[role="button"]'));
        for (var i = 钮.length - 1; i >= 0; i--) {
          var e = 钮[i];
          var 字 = String(e.getAttribute('aria-label') || '') + ' ' +
            String(e.getAttribute('title') || '') + ' ' +
            String(e.textContent || '').replace(/\s+/g, ' ').trim();
          if (!/关闭|Close|收起/.test(字)) continue;
          var r = e.getBoundingClientRect ? e.getBoundingClientRect() : { width: 0, height: 0 };
          if ((r.width || 0) < 8 || (r.height || 0) < 8) continue;
          var 框 = e.closest('[role="dialog"],[class*="modal"],[class*="dialog"],[class*="overlay"],[class*="lightbox"]');
          if (!框) continue;
          e.click(); 法 = '关钮';
          break;
        }
      } catch (e2) { void e2; }
      return 法;
    }
    function 候选(锚0) {
      var 锚 = 锚0 !== undefined ? 锚0 : (是捞 ? 认锚() : null);
      if (锚) 锚见过++;
      var 全 = [];
      [].slice.call(document.querySelectorAll('img')).forEach(function (e) {
        var s = String(e.currentSrc || e.src || '');
        if (s.indexOf('blob:') !== 0) return;
        if (!是捞 && base[s]) return;
        if (是捞 && !在锚后(锚, e)) return;
        var w = e.naturalWidth || 0, h = e.naturalHeight || 0;
        if (!w || !h) return;
        /* 屏上那一圈也量下来（顶/左/宽/高）：下一份现场要拿它分"消息那一列"和"输入框那一排" ——
           13:01 那份就是缺这一格，只能靠内容指纹反推，反推不出来的是"它在页上摆着的位置"。 */
        var ir = e.getBoundingClientRect ? e.getBoundingClientRect() : { width: 0, height: 0, top: 0, left: 0 };
        全.push({ url: s, kind: 'image', w: w, h: h, cls: String(e.className || ''),
          屏宽: Math.round(ir.width || 0), 屏高: Math.round(ir.height || 0),
          顶: Math.round(ir.top || 0), 左: Math.round(ir.left || 0),
          像成图: 成类.some(function (k) { return String(e.className || '').indexOf(k) >= 0; }) ? 1 : 0 });
      });
      [].slice.call(document.querySelectorAll('video')).forEach(function (v) {
        var ss = [v.currentSrc, v.src];
        [].slice.call(v.querySelectorAll('source')).forEach(function (x) { ss.push(x.src); });
        var u = '';
        ss.forEach(function (s) { if (!u && s && s.indexOf('blob:') === 0 && (是捞 || !base[s])) u = s; });
        if (!u) return;
        if (是捞 && !在锚后(锚, v)) return;
        var r = v.getBoundingClientRect ? v.getBoundingClientRect() : { width: 0, height: 0 };
        全.push({ url: u, kind: 'video', w: v.videoWidth || 0, h: v.videoHeight || 0,
          cls: String(v.className || ''), 像成图: 1, dur: v.duration || 0,
          屏宽: Math.round(r.width || 0), 屏高: Math.round(r.height || 0) });
      });
      /* 三道闸，一道都不许省：
         ① 真像素 ≥ 成果最小边（配方，默认 300）：右栏历史缩略图那种小图先挡掉；
         ② 视频还要**屏幕上看得见的那一圈也 ≥200**：顶栏那枚会动的头像是 480×480 的真视频、
            屏上只画 128×128（他 22:33 那份导出里两条 <video> 的 rect 就是 [754,70,128,128] 和
            [327,12,56,56]）—— 只看真像素挡不住它，23:18 那一单就是这么错的；
         ③ 图片必须带成图那一类（见上面那段：00:25 那一单回传的是参考图）。 */
      挡住的 = [];
      var out = 全.filter(function (o) {
        var 挡 = (o.w < 边 || o.h < 边) ? '真像素只有 ' + o.w + '×' + o.h
          : (o.kind === 'image' && !o.像成图) ? '没带成图那一类（class=' + (o.cls ? o.cls.slice(0, 46) : '空') + '）'
            : (o.kind === 'video' && (o.屏宽 < 200 || o.屏高 < 200)) ? '屏上只画 ' + o.屏宽 + '×' + o.屏高
              : '';
        if (挡) 挡住的.push(o.kind + ' ' + o.w + '×' + o.h + '：' + 挡);
        return !挡;
      });
      out.sort(function (a, b) { return (b.像成图 - a.像成图) || (b.w * b.h - a.w * a.h); });
      return out;
    }
    function 读一份(b) {
      return new Promise(function (done) {
        var fr = new FileReader();
        fr.onload = function () { done({ src: String(fr.result), size: b.size }); };
        fr.onerror = function () { done({ error: '读字节失败' }); };
        fr.readAsDataURL(b);
      });
    }
    /* 换一份 PNG 容器：像素一个不少（画到画布再吐 PNG），只是文件从 .webp 变 .png ——
       他要的就是这个：卡片、右键导出、媒体库里那份都落成 PNG。
       太大（>12MB 字符串）退一档 JPEG 质量 0.92，那种尺寸没人看得出差别，但工程文件会小一半。 */
    function 换PNG(b) {
      return new Promise(function (done) {
        var url = '';
        try { url = URL.createObjectURL(b); } catch (e) { done({ 没换: '造不出临时地址' }); return; }
        var im = new Image();
        var 完 = function (r) { try { URL.revokeObjectURL(url); } catch (e) { void e; } done(r); };
        im.onload = function () {
          try {
            var cv = document.createElement('canvas');
            cv.width = im.naturalWidth || 1; cv.height = im.naturalHeight || 1;
            cv.getContext('2d').drawImage(im, 0, 0);
            var 出 = cv.toDataURL('image/png');
            var 换 = 出, 型 = 'image/png';
            if (出.length > 12 * 1024 * 1024) { 换 = cv.toDataURL('image/jpeg', 0.92); 型 = 'image/jpeg'; }
            var 基 = 换.indexOf(',');
            完({ src: 换, size: Math.round((换.length - 基 - 1) * 0.75), 型: 型,
              像素: cv.width + '×' + cv.height });
          } catch (e) { 完({ 没换: '画到画布失败：' + ((e && e.message) || e) }); }
        };
        im.onerror = function () { 完({ 没换: '这一张在本机也解不开（' + (b.type || '没写类型') + '）' }); };
        im.src = url;
      });
    }
    /* 页内把图片字节取回来：blob 直接 fetch；https/data 先试页内 fetch（同源），
       被 CORS 挡住再走主进程那条 fetchAsDataUrl（和豆包/参考图同一条通道）。
       Muse 这一版把成果从 blob <img> 换成了普通地址（现场 2026-11-09 17:59：
       页上写着“做好了”，气泡也在，但 页上blob 只剩头像那一条），只收 blob 就会一张都认不到。 */
    function 取字节(u) {
      var s = String(u || '');
      var 直 = function () {
        return fetch(s).then(function (r) {
          if (!r || (r.ok === false)) throw new Error('HTTP ' + ((r && r.status) || '?'));
          return r.blob();
        });
      };
      if (s.indexOf('blob:') === 0 || s.indexOf('data:') === 0) return 直();
      return 直().then(null, function (e1) {
        var api = AC.desktopApi && AC.desktopApi();
        if (!api || !api.fetchAsDataUrl) throw e1;
        return Promise.resolve(api.fetchAsDataUrl(s)).then(function (durl) {
          var t = String(durl || '');
          if (t.indexOf('data:') !== 0) throw new Error('取回来不是图片');
          var comma = t.indexOf(',');
          var head = t.slice(0, comma), b64 = t.slice(comma + 1);
          var mime = (/data:([^;]+)/.exec(head) || [])[1] || 'image/png';
          var bin = atob(b64), arr = new Uint8Array(bin.length);
          for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
          return new Blob([arr], { type: mime });
        });
      });
    }
    /* 页内把 blob 的字节读成 dataURL：blob: 地址出了这一页就是废的，
       而这一页内部 fetch 自己的 blob 不需要任何跨域许可（豆包那条读视频实测过）。
       ⚠ 图片一律先换一份 PNG 再交出去（用户 11-01 点名：Muse 出的图是 WebP，要回传成 PNG）；
       视频没法这么转，那一档原样交。换不动也**不丢这一单** —— 退回原字节，把原因写在 没换 里。 */
    function 读回来(u) {
      return 取字节(u).then(function (b) {
        if (!b || !b.size) return { error: '读回来是空的' };
        if (b.size > 45 * 1024 * 1024) return { error: Math.round(b.size / 1048576) + 'MB 太大，存不进工程' };
        var 是图 = String(b.type || '').indexOf('image/') === 0;
        if (!是图) return 读一份(b);
        return 换PNG(b).then(function (改) {
          if (改 && 改.src) return { src: 改.src, size: 改.size, 换成: 改.型, 原类型: b.type, 像素: 改.像素 };
          return 读一份(b).then(function (原) {
            return { src: 原.src, size: 原.size, 原类型: b.type, 没换: 改.没换 || '换 PNG 没成' };
          });
        });
      }, function (e) { return { error: '取不到字节：' + ((e && e.message) || e) }; });
    }

    return new Promise(function (done) {
      var 眼 = 0, 连上几眼 = 0, 上次 = -1;
      /* 图片单那条"回的是文字"的判据要**连着几眼**都数出同一段字才算（它一边写一边长，一眼就数是抢答） */
      var 字稳 = 0, 上次字 = -1, 最近字 = 0, 最近头 = '';
      /* 2026-11-08 22:03 那份现场的账：滚到最新 / 点开图片气泡 / 预览读没读到。 */
      var 滚了几眼 = 0, 滚账 = null;
      var 气泡 = null, 气泡点过 = 0, 气泡罢了 = false, 预览在读 = false;
      var 点气泡最早 = (+(opt && opt.点气泡最早ms) > 0) ? +(opt.点气泡最早ms) : 3000;
      var 要的那类 = wantVideo ? 'video' : 'image';
      var 别的 = {};      /* 页上确实长了新东西、但不是这一单要的那一类：记下来，最后照实说 */
      function 别的名(o) {
        return o.kind + ' ' + o.w + '×' + o.h + (o.屏宽 ? '（屏上 ' + o.屏宽 + '×' + o.屏高 + '）' : '');
      }
      var 参考指纹 = ((opt && opt.参考指纹) || []).filter(function (x) { return !!x; });
      var 挡掉的参考图 = 0, 最像 = 0;   /* 最像：交进卡片那一张跟参考图最像到几成（门槛要是定得太松/太紧，这一格先露馅） */
      var 挡掉名单 = [];   /* 被内容闸挡下来的那些（挡住的 每一眼会被 候选() 清一次，这一份留着给现场） */
      var 二次做过 = false, 二次几条 = 0;   /* 到点重抄底子那一眼：页上当时挂着几张（见下面那段注释） */
      /* 除了面板交过来的那几张，**进门那一刻页上挂着的图也一并认成参考图**：
         等结果这一段是提交认下来之后才开始的，那时候页上的图只有两种 —— 我们自己粘进去的参考图，
         和页面家具（顶栏头像、右栏预览）。真成果不可能已经摆在那儿（Muse 出图要十几秒起）。
         这一手专门兜"参考图迟到了、面板那一份算指纹时它还没进去"那种情况。
         ⚠ 手工回传那一档**不许**这么干：那一页上挂着的正是要取回的成果（认成参考图就等于一张都不交）。 */
      if (!是捞) blobsNow().slice(0, 16).forEach(function (u) {
        指纹URL(u).then(function (f) { if (f) 参考指纹.push(f); });
      });
      /* 先按**内容**把"我们自己送进去的参考图"挑掉（见 指纹URL 那段：Muse 把参考图也画成带成图 class
         的 2848×1600 大图、上传完还换一个 blob 地址重挂 —— class 闸和底子闸都拦不住它，
         12:34 那份现场回卡片的就是第二张参考图）。全被挑光 = 这一眼还没等到真成果，继续下一眼。 */
      function 挑成果(list) {
        if (!参考指纹.length) return Promise.resolve({ 留: list, 挡: 0 });
        return Promise.all(list.map(function (o) {
          return 指纹URL(o.url).then(function (f) { return { o: o, f: f }; });
        })).then(function (r) {
          var 留 = [], 挡 = 0;
          r.forEach(function (x) {
            var 最好 = 0;
            for (var i = 0; i < 参考指纹.length; i++) {
              var 像 = 像不像(x.f, 参考指纹[i]);
              if (像 > 最好) 最好 = 像;
            }
            if (最好 >= 0.96) {
              挡++;
              var 名 = x.o.kind + ' ' + x.o.w + '×' + x.o.h + ' @' + x.o.url.slice(-8) +
                (x.o.屏宽 ? '（屏上 ' + x.o.顶 + ',' + x.o.左 + ' 画 ' + x.o.屏宽 + '×' + x.o.屏高 + '）' : '') +
                '：是我们自己送进去的参考图（内容 ' + Math.round(最好 * 100) + '% 一样）';
              挡住的.push(名); 挡掉名单.push(名);
              return;
            }
            if (最好 > 最像) 最像 = 最好;
            留.push(x.o);
          });
          return { 留: 留, 挡: 挡 };
        });
      }
      /* 读到一张大图就交卷。两条入口共用：① 页上/气泡里直接挂着的大图（新版可能是 https/data），
         ② 点开「打开生成的图片」后在弹层里读到的大图。读不到必须把弹层关掉，绝不能让下一轮注入
         卡在一个还开着的预览上（2026-11-09 17:59 现场：气泡点了、没读到图、关是空的，下一轮 21 秒没回话）。 */
      function 交预(预, 判据) {
        return 挑成果(预.slice(0, 3)).then(function (挑) {
          挡掉的参考图 = 挑.挡;
          if (!挑.留.length) return null;
          var 大头 = 挑.留[0];
          return 读回来(大头.url).then(function (r) {
            return r && r.src ? { src: r.src, url: 大头.url, kind: 'image', w: 大头.w, h: 大头.h, size: r.size,
                屏上: 大头.顶 + ',' + 大头.左 + ' ' + 大头.屏宽 + '×' + 大头.屏高,
                类型: r.换成 || (r.没换 ? r.原类型 : ''), 换成PNG: r.换成 || '', 没换: r.没换 || '' }
              : null;
          });
        }).then(function (一件) {
          if (一件 && 一件.src) {
            if (气泡) {
              气泡.见大图 = true;
              气泡.预览 = 一件.w + '×' + 一件.h;
              气泡.关 = 气泡.点了 ? 关预览() : '没点（页上直接有图）';
            }
            done({ ok: true, items: [一件], errs: [], 页上看到: 预.length, 这一类几条: 1,
              换成PNG: 一件.换成PNG ? 1 : 0, 没换成: 一件.没换 ? [一件.没换] : [],
              挡掉的参考图: 挡掉的参考图, 参考指纹几条: 参考指纹.length,
              被内容挡住的: 挡掉名单.slice(0, 8), 最像参考图: Math.round(最像 * 100) + '%',
              二次底子几条: 二次几条,
              门牌: tid(null, 门路), url: String(href() || ''), 眼: 眼, 等了ms: Date.now() - t0,
              捞: !!是捞, 锚见过: 锚见过,
              判据: 判据 || '点开图片气泡读到的大图',
              底子几条: Object.keys(base).length,
              滚了几眼: 滚了几眼, 滚: 滚账, 气泡: 气泡 });
            return;
          }
          if (气泡) {
            气泡.没读成 = true;
            if (气泡.点了) 气泡.关 = 关预览();
            气泡罢了 = true;
          }
          预览在读 = false;
          眼++; setTimeout(tick, 600);
        }, function (e6) {
          预览在读 = false;
          if (气泡) 气泡.读错 = String((e6 && e6.message) || e6);
          眼++; setTimeout(tick, 600);
        });
      }
      /* 我们那句词**之后**挂着的那段助手文字（取最长的一条）。
         只认之后的：之前那些是别的对话/上一单，数进来就成了"看见旧文字就说这一单回了字"。
         认不出锚就回 0 —— 跟候选(锚) 同一道闸：认不出这一单是哪条，就不该替它下结论。 */
      function 文字回答(锚) {
        if (!锚) return { 字数: 0, 头: '' };
        var 最长 = 0, 头 = '';
        [].slice.call(document.querySelectorAll('div,section,article,p,li')).forEach(function (e) {
          var 位 = 0;
          try { 位 = 锚.compareDocumentPosition(e); } catch (e8) { 位 = 0; }
          if (!(位 & 4)) return;
          var t = String(e.textContent || '').replace(/\s+/g, ' ').trim();
          if (!助前.test(t)) return;
          var 正文 = t.replace(助前, '').trim();
          if (正文.length > 最长) { 最长 = 正文.length; 头 = 正文.slice(0, 46); }
        });
        return { 字数: 最长, 头: 头 };
      }
      (function tick() {
        /* 认锚每一眼重认（虚拟滚动会把我们那条滚出去再重挂成新元素）：这一眼先拿它滚到最新，
           再拿同一份锚去扫候选。认不出时 候选(锚) 在 `捞` 那一档一张都不取（见上面那段）。 */
        var 锚 = (是捞 || 我方) ? 认锚() : null;
        var 滚这眼 = 滚到最新(锚);
        if (滚这眼) {
          if (滚这眼.滚了) { 滚了几眼++; 滚账 = 滚这眼; }
          else if (!滚账) 滚账 = 滚这眼;
        }
        var c = 候选(锚);
        /* 只认这一单要的那一类（图片单只认图、视频单只认视频）—— 一类都没有就不交，等下一眼 */
        var picks = c.filter(function (o) { return o.kind === 要的那类; });
        c.forEach(function (o) { if (o.kind !== 要的那类) 别的[别的名(o)] = 1; });
        var 别的类 = Object.keys(别的);
        /* 成图是一张一张冒出来的（选几张就长几张）：张数两眼没再变，就认为这一单齐了。
           不这么判的话要么死等一张永远不来的第 N 张，要么只捞到刚长出来的头一张。 */
        if (picks.length === 上次) 连上几眼++; else { 连上几眼 = 0; 上次 = picks.length; }
        /* ⚠ 最早一手（floorMs）：Muse 出图要十几秒到几十秒，提交后一两秒就"看见成果"必定是别的东西
           （23:18 那一单 1.2 秒就交回一条顶栏头像动画）。这一手不推迟真成果 —— 真成果本来就比它晚，
           它只是让我们别在"它不可能已经出好"的时间里抢答。 */
        var 到点 = 是捞 || Date.now() - t0 >= ((opt && opt.floorMs) || 0);
        /* ⚠ 到点那一刻**再抄一份底子**（地址和内容一起抄），这一眼不交：
           13:01 那份现场回卡片的那张（2373×1333 的男装四视图）既不是我们送进去的参考图 —— 拿它跟
           媒体库里每一张比过，最像只有 49%；也不是这一单的成果 —— 提交后 6 秒就摆在那儿了，
           Muse 出图要十几秒起。它是 **Muse 把上一条对话里的图换了个新 blob 地址重挂**出来的：
           新地址不在进门那份底子里，内容也不是我们的参考图，那两道闸都拦不住它。
           这一手的道理跟进门那一份一样：真成果只会比"到点"这一眼更晚长出来，早于它的全算家具。
           ⚠ 手工回传那一档整个跳过：那一页上挂着的正是这一单的成果，抄成家具就一张都不交了。 */
        if (!是捞 && 到点 && !二次做过) {
          二次做过 = true;
          var 全在 = blobsNow();
          二次几条 = 全在.length;
          全在.forEach(function (s) { base[s] = 1; });
          Promise.all(全在.slice(0, 20).map(function (u) { return 指纹URL(u); })).then(function (指) {
            指.forEach(function (f) { if (f) 参考指纹.push(f); });
            眼++; setTimeout(tick, 600);
          });
          return;
        }
        if (到点 && picks.length && (picks.length >= (opt && opt.count ? opt.count : 1) || 连上几眼 >= 4)) {
          挑成果(picks).then(function (挑) {
            挡掉的参考图 = 挑.挡;
            if (!挑.留.length) { 眼++; setTimeout(tick, 600); return; }   /* 一眼看去全是我们自己送进去的 */
            Promise.all(挑.留.slice(0, (opt && opt.count) || 8).map(function (o) {
              return 读回来(o.url).then(function (r) {
                return r && r.src ? { src: r.src, url: o.url, kind: o.kind, w: o.w, h: o.h, size: r.size,
                    屏上: o.顶 + ',' + o.左 + ' ' + o.屏宽 + '×' + o.屏高,
                    类型: r.换成 || (r.没换 ? r.原类型 : ''), 换成PNG: r.换成 || '', 没换: r.没换 || '' }
                  : { error: r && r.error, url: o.url, kind: o.kind, w: o.w, h: o.h };
              });
            })).then(function (items) {
              var 好 = items.filter(function (o) { return o && o.src; });
              var 坏 = items.filter(function (o) { return !o || !o.src; });
              done({ ok: !!好.length, items: 好, errs: 坏, 页上看到: c.length, 这一类几条: picks.length,
                /* 换没换成 PNG 要看得见（他要的就是这一档）：几条换成了、几条没换成以及为什么 */
                换成PNG: 好.filter(function (o) { return o.换成PNG; }).length,
                没换成: 好.filter(function (o) { return o.没换; }).map(function (o) { return o.没换; }),
                挡掉的参考图: 挡掉的参考图, 参考指纹几条: 参考指纹.length,
                被内容挡住的: 挡掉名单.slice(0, 8), 最像参考图: Math.round(最像 * 100) + '%',
                二次底子几条: 二次几条,
                门牌: tid(null, 门路), url: String(href() || ''), 眼: 眼, 等了ms: Date.now() - t0,
                /* 这一眼是凭什么交的（现场里看得见"手工回传那一趟是靠锚认的"） */
                捞: !!是捞, 锚见过: 锚见过,
                判据: 是捞 ? '手工回传：我们那句词之后挂着的'
                  : (连上几眼 >= 4 ? '张数两眼没再变' : '够面板要的张数'),
                底子几条: Object.keys(base).length,
                滚了几眼: 滚了几眼, 滚: 滚账, 气泡: 气泡 });
            });
          });
          return;
        }
        /* 结果气泡已经挂出来、可结果 <img> 还没挂成可读地址：
           先看页上/气泡里有没有直接挂着的大图（Muse 新版可能是 https/data，不再只认 blob）；
           没有再点开「打开生成的图片…」读预览大图。只试一次；读不到就关掉，继续按原路扫。
           ⚠ 只给图片单：视频单的成果不是这种气泡。 */
        if (!wantVideo && 到点 && !picks.length && 锚 && !气泡罢了) {
          if (!预览在读) {
            var 预直 = 预览候选(锚);
            if (预直.length) {
              if (!气泡) 气泡 = { 找到: false, 点了: false, 见大图: false, 钮字: '', 预览: '', 关: '' };
              预览在读 = true;
              交预(预直, (气泡 && 气泡.点了) ? '点开图片气泡读到的大图' : '气泡/页面上直接挂着的大图（没点开）');
              return;
            }
          }
          if (!气泡点过 && Date.now() - t0 >= 点气泡最早) {
            var 泡 = 找图片气泡(锚);
            if (泡) {
              气泡 = { 找到: true, 点了: false, 见大图: false, 钮字: 泡.字, 预览: '', 关: '' };
              try { 泡.e.click(); 气泡.点了 = true; 气泡点过 = Date.now() || 1; }
              catch (e5) { 气泡.点错 = String((e5 && e5.message) || e5); }
              if (气泡.点了) { 眼++; setTimeout(tick, 600); return; }
            }
          } else if (气泡点过 && !预览在读) {
            var 预 = 预览候选(锚);
            if (预.length) {
              预览在读 = true;
              交预(预, '点开图片气泡读到的大图');
              return;
            }
            if (Date.now() - 气泡点过 > 6000) {
              气泡.没见到大图 = true;
              气泡.关 = 关预览();
              气泡罢了 = true;
            }
          }
        }
        /* ⚠ 图片单回了**文字**就早停（2026-11-10 他真机报的：一句词发进 Muse，它回了一段提示词文字、
           一张图都没长 → 旧写法一路空等到 210 秒到点，卡片上只写着"正在生成中"，谁也看不出为什么）。
           四样都齐才敢下这个结论，少一样都可能是"图还在出"：
           ① 页上一张候选媒体都没有（连被闸挡着的都没）；② 我们那条之后已经挂出一段 ≥40 字的助手文字；
           ③ 那段字连着 3 眼（1.8 秒）没再变长 = 它写完了；④ 页上没写着「正在回复」，而且已经过了 45 秒
           （真出图很少超过 45 秒，文本回答早写完了 —— 这个地板是给"先回一句再出图"那种节奏留的）。 */
        if (到点 && !是捞 && !picks.length && !c.length && 锚 && Date.now() - t0 >= 回字地板) {
          var 字 = 文字回答(锚);
          var 还在写 = !!(document.body && String(document.body.innerText || '').indexOf(回中) >= 0);
          if (字.字数 === 上次字) 字稳++; else 字稳 = 0;
          上次字 = 字.字数; 最近字 = 字.字数; 最近头 = 字.头;
          if (字.字数 >= 40 && 字稳 >= 3 && !还在写) {
            done({ ok: false, 断在: 'Muse 这一条回的是**文字**，不是图（' + 字.字数 + ' 字：「' + 字.头 +
                (字.字数 > 字.头.length ? '…' : '') + '」，连着 3 眼没再变、页上一张图都没有）。' +
                '多半这一页停在文字/对话那一档、没在图片生成那一档：在 Muse 那一页把模型切到出图那一档再点一次，' +
                '或者这张卡改用豆包生成。要我们先替你点那一档，把这一份发我 —— 那颗钮在页上叫什么我还不知道。',
              回答是文字: true, 回答字数: 字.字数, 回答头: 字.头, 安静了几眼: 字稳,
              判据: Math.round(回字地板 / 1000) + ' 秒后页上一张候选都没有 + 我们那条之后有一段 ' + 字.字数 + ' 字的助手文字、连 3 眼没再变',
              眼: 眼, 等了ms: Date.now() - t0, 页上blob: blobsNow().length, 现场: 看一圈(), 气泡: 气泡, 滚: 滚账 });
            return;
          }
        } else { 上次字 = -1; 字稳 = 0; }
        if (眼 * 600 > ms) {
          /* 这一轮要收工了：气泡点开过就一定把预览关掉，否则下一轮注入会卡在一个还开着的弹层上
             （2026-11-09 17:59 现场：气泡.关 是空的，下一轮 21 秒没回话）。 */
          if (气泡 && 气泡.点了 && !气泡罢了) {
            气泡.没见到大图 = true;
            气泡.关 = 关预览();
            气泡罢了 = true;
          }
          done({ ok: false, 断在: (是捞
              /* 手工回传那一档的说法不能沿用"没长出新图"：这一趟去的是**已经出好成果那条对话**，
                 两种空手得分开讲 —— ① 连我们那句词那一条都没找到（多半地址跳错了/那条被 Muse 改了样子），
                 ② 找到了、但它下面确实没挂出这一类东西（它还在出、或者那张根本没出成）。 */
              ? (锚见过 ? '回到这一单那条对话了，可我们那句词之后 ' + Math.round(ms / 1000) + ' 秒里没有'
                : '这一页上没找到写着这句词的那一条消息（「' + 我方.slice(0, 24) + (我方.length > 24 ? '…' : '') +
                  '」，这一趟看了 ' + 眼 + ' 眼）—— 认不出这一单是哪条，就没敢从别条对话上取图')
              : '等了 ' + Math.round(ms / 1000) + ' 秒，那一页上没有长出') +
            (wantVideo ? '新的视频' : '新的成图') +
            (别的类.length ? '（倒是看见过别的东西：' + 别的类.join('、') + '，不是这一单要的那一类，没往卡片上写）' : '') +
            (挡住的.length ? '（页上还有这些图被闸挡着：' + 挡住的.slice(0, 4).join('；') + ' —— 要是这些里面其实有你要的那一张，就是 Muse 换了成图那一类的名字，发我这一份）' : '') +
            (挡掉的参考图 ? '（另有 ' + 挡掉的参考图 + ' 张跟我们送进去的参考图内容一样（那一张是什么，被闸挡住那一条里写着），那种不是成果，没往卡片上写）' : '') +
            (二次几条 ? '（到点重抄底子那一眼，页上已经挂着 ' + 二次几条 + ' 张 —— 那些是这一单之前就在的，也不算成果；' +
              '要是你要的那一张其实比它们更早长出来，就是 Muse 这次出图比平常快，发我这一份我把那一手放宽）' : '') +
            (最近字 >= 40 ? '（倒是看见我们那条之后挂着一段 ' + 最近字 + ' 字的助手文字：「' + 最近头 +
              '…」—— 那是字，不是图；早停那一手没走成是因为 ' + (字稳 < 3 ? '它字数还在变' : '页上还有别的东西在动') + '）' : ''),
            眼: 眼, 等了ms: Date.now() - t0, 页上blob: blobsNow().length,
            挡掉的参考图: 挡掉的参考图, 参考指纹几条: 参考指纹.length, 最像参考图: Math.round(最像 * 100) + '%',
            二次底子几条: 二次几条,
            底子几条: Object.keys(base).length,
            比底子多: c.length, 这一类几条: picks.length, 看见过别的类: 别的类,
            /* 失败这一眼也要带上门牌：这一单没回成卡片时，他下一步就是选中卡按 W 去看那条对话，
               而地址往往到这一刻才换成 `/thread/<uuid>`（不带回来就等于这张卡永远定位不了） */
            门牌: tid(null, 门路), url: String(href() || ''),
            捞: !!是捞, 锚见过: 锚见过,
            被闸挡住的: 挡住的.slice(0, 8), 被内容挡住的: 挡掉名单.slice(0, 8), 现场: 看一圈(),
            滚了几眼: 滚了几眼, 滚: 滚账, 气泡: 气泡 });
          return;
        }
        眼++;
        setTimeout(tick, 600);
      })();
    });
  }

  /* ---------------- ③' 等"回答那一段字"（文本卡 / 反推） ----------------
     这一档的形状是他 11-01 21:3x 点「导出页面结构」导出来的「文本块」给我的（Muse页面结构123.json）：
     聊天流里**每一条消息自己带一枚标签**，整条的 textContent 以 `助手消息：` 或 `用户消息：` 开头
     （那份里 19 条全是这个前缀，最长一条 974 字），回答正文就接在前缀后面。
     有了这个前缀我不用猜 class：只认"以 助手消息： 开头、且进门那份快照里没有的那一条"。
     右边那一栏的会话标题不带这个前缀（那份里侧栏一条都没进 文本块），所以这条也不会把侧栏当回答
     —— 豆包那边 #301/#302/#303 三连跪的就是这一类。
     ⚠ 但**一条新段不等于这一单打完了**（他 22:26 那份现场：提交后 4.2 秒长出一段 10 个字的新段
        `助手消息：乡村六段 10秒短片`，老判据"那一眼字数不再变、连着三眼"就在那句**标题**上收了工 ——
        卡片只拿到标题，真正反推出来的那段是 Muse 后面才写的第二条消息）。
        所以这一版按**整单**看：这一单长出来的所有段一起算（段数 + 总字数都不再动，连着 TEXT_SETTLE 眼
        = 7.2 秒）才算打完，交出去的是这一单**最长那一段**（那句标题是另一条短消息，不是答案本体；
        他那份页面结构里每条消息都是一整段，没观察到拆成两条写的形状）。
        每段的字数、第几眼出现、行里那排小钮的颗数一起回进现场 —— 要是还有别的节奏（比如它中间停超过
        7.2 秒再写第二段），那份时间线直接说出隔了多久，不用再来回猜一轮。 */
  var TEXT_SETTLE = 12;             // 整单安静多少眼才算打完（一眼 600 毫秒 → 7.2 秒）
  /* 参考视频交出去之后要**等它传**（11-01 23:32 那份现场：`参考视频@1056ms → 提交@1234ms` ——
     交完 178 毫秒就按了回车，12.6MB 那段还在往它服务器上走，于是 Muse 回了一句
     「我又检查了一遍，还是没有收到任何视频」，我们当成答案写进了卡片）。
     ⚠ 预览挂出来 ≠ 传完了：页上图片 3→4 只说明它看见了我们塞的文件。所以三样都要满足才交回车：
        挂上的件数够、至少等过这一档地板、数字连着几眼不再变；最多等这一档封顶。 */
  var VIDEO_FLOOR_MS = 6000;        // 至少等这么久才认"挂上了"（一秒就挂出来的那种是本地预览）
  var VIDEO_QUIET = 3;              // 连着三眼（1.8 秒）数字不再变
  var VIDEO_SETTLE_MS = 25000;      // 这一趟最多等这么久（封顶，超了照实说、退回首帧）
  function 传完了(已等ms, 连停, 多, 该) {
    return 多 >= 该 && 已等ms >= VIDEO_FLOOR_MS && 连停 >= VIDEO_QUIET;
  }
  function waitTextFn(opt) {
    var t0 = Date.now();
    var ms = (opt && opt.ms) || 300000;
    /* ⚠ 这一段是拼进 Muse 页面跑的，读不到本文件外层变量（引用到就抛 ReferenceError、那一枪永远不回话，
       踩过两次）：安静档由调用点把 TEXT_SETTLE 当数字送进来（run 和 waitTextSrc 都送），
       这里写的 12 只是没人送时的兜底，改上面那一档时这里跟着改。 */
    var 静眼 = (opt && opt.静眼) || 12;
    var 配 = (opt && opt.配方) || {};
    var 转 = function (s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); };
    /* 配方（T5-B 第三段）：助手/用户两条消息的标签前缀由服务器下发（默认值与原来一字不差） */
    var 助标 = (配.助手标签 && 配.助手标签.length) ? 配.助手标签 : ['助手消息'];
    var 前缀 = new RegExp('^(?:' + 助标.map(转).join('|') + ')[：:]');
    /* ⚠ 我们那一条在**旁聊**那一页里开头的标签是「你：」，不是「用户消息：」（他 15:54 那份：
       `几条助手段 0 / 底子几条 0 / 没锚上`，可 `页上写着` 里明明挂着「你： 根据图片，反推提示词」+ 整段答案）。
       两种都要认，否则每一单（现在都开在旁聊上）永远锚不上。 */
    var 我标 = (配.我方标签 && 配.我方标签.length) ? 配.我方标签 : ['用户消息', '你'];
    var 我前 = new RegExp('^(?:' + 我标.map(转).join('|') + ')\\s*[：:]');
    var 消息行 = (配.消息行 && 配.消息行[0]) || '[class*="group/msg"]';
    var 门路 = (配.门牌路径 && 配.门牌路径[0]) || '/thread/';
    /* ⚠ **只认"排到我们刚发出去那句词下面"的助手段**（他 11-02 00:5x 报的形：卡片落的字是**前面几单**的提示词）。
       光靠"进门快照里没有"这一道拦不住：那一页的聊天流是**虚拟滚动**的，提交后它把更早那几条重新挂出来 ——
       元素是新的、字数键也不在快照里，于是被当成"这一单长出来的"，而下面交的是**最长那一段**（#337 为治"只拿到标题"
       定的），前面那几单的反推词动辄八九百字，正好每次都赢。锚按**文档顺序取最靠下**的那一条用户消息
       （同一句话在更早的对话里也出现过时，我们这条是最新那一条）。
       没给我这句词（老调用、自测里那些裸用例）= 不锚，照旧。 */
    var 我方 = String((opt && opt.我方) || '').replace(/\s+/g, ' ').trim();
    function 扫行() {
      var 收 = [];
      [].slice.call(document.querySelectorAll('div,section,article,p,li')).forEach(function (e) {
        var 原 = String(e.textContent || '').replace(/^\s+/, '').replace(/\s+$/, '');
        var t = 原.replace(/\s+/g, ' ').trim();
        var 是助 = 前缀.test(t), 是我 = !是助 && 我前.test(t);
        if (!是助 && !是我) return;
        var r = e.getBoundingClientRect();
        if (r.width < 60 || r.height < 8) return;
        /* 全文 = 抹平换行那一份，只用来认"是不是同一段"（字数键、前缀判据都靠它，稳定）；
           原文 = **留着换行**那一份，交回卡片的是它 —— 提示词就是要一行一行的，抹平了等于给他一坨。 */
        收.push({ 元: e, 全文: t, 原文: 原, 是助: 是助 });
      });
      /* 只留最里层那一条：外层壳的 textContent 也以同一个前缀开头，按字数升序留短的。
         ⚠ 壳里只装这一段字时**两层一样长**（Muse 那种 row > bubble 就是），光比长度会两层都留下 ——
            所以收进来时顺手把"已经收了它的祖先"这一层剔掉，谁包含谁以 DOM 关系为准，不看长度。 */
      收.sort(function (a, b) { return a.全文.length - b.全文.length; });
      var 留 = [];
      收.forEach(function (x) {
        留 = 留.filter(function (y) { return !(y.元.compareDocumentPosition(x.元) & 16); });
        var 短的下家 = 留.some(function (y) { return (x.元.compareDocumentPosition(y.元) & 16); });
        if (!短的下家) 留.push(x);
      });
      return 留;
    }
    function 助手段(全) { return 全.filter(function (x) { return x.是助; }); }
    /** 我们刚发出去那一条（文档顺序最靠下的那一条写着这句词的）；没词 / 找不到 → null */
    function 找锚(全) {
      if (!我方) return null;
      var 头 = 我方.slice(0, 40), 找 = null;
      全.forEach(function (x) {
        if (x.是助) return;
        var t = x.全文.replace(我前, '').replace(/^\s+/, '');
        if (头 && t.indexOf(头) < 0) return;
        if (!找 || (找.元.compareDocumentPosition(x.元) & 4)) 找 = x;
      });
      return 找;
    }
    /* ---------------- 退一档：旁聊那一页（每一单现在都开在这里）没有「助手消息：」这个开头 ----------------
       他 15:54 那份现场：`几条助手段 0 / 底子几条 0 / 没锚上`，可 `页上写着` 里明明白白是
       「你： 根据图片，反推提示词 🐑 原图实测：1920×1280，3:2 …」—— Muse 答完了，我们认不到。
       所以这一档**不靠 class、也不靠前缀**：认出"我们那一条"之后，沿 DOM 往上找到"它后面还排着兄弟块"
       的那个列表，取排在它**后面**的那些块当这一单长出来的段（后面那些判据、安静、取最长那段全都照旧走）。 */
    function 列表里(锚元) {
      var 我 = 锚元;
      for (var 上 = 0; 上 < 12 && 我 && 我.parentElement; 上++) {
        var p = 我.parentElement, 后 = [], 有货 = 0;
        [].slice.call(p.children).forEach(function (c) {
          if (c === 我 || !(我.compareDocumentPosition(c) & 4)) return;
          后.push(c);
          if (String(c.textContent || '').replace(/\s+/g, ' ').trim().length >= 40) 有货++;
        });
        /* ⚠ 要停在"后面那些块里**真有一段正文**"的那一层，不是"后面挂着东西"的那一层：
           16:09 那份 `行候选` 量出来，我们那条自己就套在一个右对齐外壳里
           （`div.relative.flex.w-full.flex-col.items-end`，两块：`你：…` + 一枚**0 个字**的悬浮条），
           回答挂在这个外壳的**上一层**、跟它并列。停在第一层就永远捞不到答案。 */
        if (后.length && 有货) return { 列: p, 我: 我 };
        我 = p;
      }
      return null;
    }
    function 块像(x) {
      var r = x.getBoundingClientRect();
      if (r.width < 60 || r.height < 8) return false;
      try { if (x.querySelector('textarea,input[type=text],[contenteditable=true]')) return false; } catch (e) { void e; }
      return true;
    }
    function 旁聊行(锚元) {
      var 到 = 列表里(锚元);
      if (!到) return [];
      var 出 = [], 头 = 我方 ? 我方.slice(0, 40) : '';
      [].slice.call(到.列.children).forEach(function (c) {
        if (c === 到.我 || !(到.我.compareDocumentPosition(c) & 4)) return;
        var 原 = String(c.textContent || '').replace(/^\s+/, '').replace(/\s+$/, '');
        var t = 原.replace(/\s+/g, ' ').trim();
        if (t.length < 40 || !块像(c)) return;
        /* 别把我们自己那条（它就在同一个列表里、后面还会再挂出来）当答案 */
        if (头 && 我前.test(t) && t.replace(我前, '').replace(/^\s+/, '').indexOf(头) >= 0) return;
        出.push({ 元: c, 全文: t, 原文: 原, 是助: true });
      });
      return 出;
    }
    /** 认不到答案时把那一列里每块长什么样照实写出来（标签 + class 头一截 + 前 22 字）：
        下一份现场就能看出旁聊那些行到底是什么容器，不用他再导一次页面结构 */
    function 行候选(锚元) {
      var 到 = 列表里(锚元), 出 = [];
      var 源 = 到 ? [].slice.call(到.列.children) : [].slice.call(document.body ? document.body.children : []);
      源.slice(0, 20).forEach(function (c) {
        var t = String(c.textContent || '').replace(/\s+/g, ' ').trim();
        出.push(c.tagName.toLowerCase() + '.' + String(c.className || '').replace(/\s+/g, '.').slice(0, 40) +
          '｜' + (到 && c === 到.我 ? '【我们那条】' : '') + t.slice(0, 22));
      });
      return { 列是: 到 ? (到.列.tagName.toLowerCase() + '.' + String(到.列.className || '').replace(/\s+/g, '.').slice(0, 46)) : '没找到列表',
        几块: 源.length, 每块: 出 };
    }
    /* 那条消息里"最大的一块"—— Muse 把真正要交付的那段（分镜提示词）装在一个带边框、右上角有
       下载/复制两颗钮的块里，前后是它自己的话（「还是同一条渡轮视频…直接给你最终版提示词：」
       「原片参数：…」「这条你已经连发三次了…」）。他 11-02 01:47 那张截图圈的就是这一块。
       认法不靠 class：取这一条里字数占最多、又**明显小于整条**（不是同一段字的纯壳）的那一块；
       一样长的嵌套链取文档顺序里最后那个（= 最深那一层）。占不到整条一半就不叫交付块，整条交回。 */
    function 挑块(元, 整条) {
      var 最 = null;
      try {
        [].slice.call(元.querySelectorAll('div,section,pre,code,blockquote,ul,ol')).forEach(function (e) {
          var t = String(e.textContent || '').replace(/^\s+/, '').replace(/\s+$/, '');
          if (t.length < 60 || t.length >= 整条.length - 8) return;
          if (!最 || t.length >= 最.t.length) 最 = { 元: e, t: t };
        });
      } catch (e) { 最 = null; }
      if (!最) return null;
      return 最.t.length >= 整条.length * 0.5 ? 最 : null;
    }
    /* ⚠ 但**同一份交付物有两种长法**（11-02 02:48 那份现场）：那次 Muse 没挂带边框那块，而是把整段
       提示词写成一段带 ``` 围栏的**纯文本**（`取的是: 整条消息（没认出单独那一块）`、672 字里那段围栏 430 字）
       —— DOM 里没有"单独一块"可认，只能按文字里的围栏取。两条都走：先认 DOM 那块，认不到再认围栏。
       围栏里那行语言名（```python 之类）去掉；好几段围栏就并起来（他要的就是"能直接复制的那部分"）；
       围栏加起来占不到整条一半，说明正文是它说的那些话，整条交回。 */
    function 挑围栏(整条) {
      var 段 = [], m, re = /```[\s\S]*?```/g;
      try {
        while ((m = re.exec(整条))) {
          var t = String(m[0] || '').slice(3, -3);                 /* 去掉两头那三枚 ` */
          t = t.replace(/^[ \t]*[^\r\n]{0,16}[\r\n]/, '');         /* 围栏后第一行是语言名（```python）就去掉那行 */
          t = t.replace(/^\s+/, '').replace(/\s+$/, '');
          if (t.length >= 60) 段.push(t);
        }
      } catch (e) { 段 = []; }
      if (!段.length) return null;
      /* ⚠ 门槛只看"这段像不像一份交付物"（≥120 字），**不比占整条几成**
         （他 11-02 11:44 那份：整条 1050 字、围栏里那段 502 字 = 48%，被"过半"这条挡掉，
           结果整条交回，卡片里混进了它自己那两句开场白和结尾的「两个使用提示」）。 */
      var 总 = 0;
      段.forEach(function (x) { 总 += x.length; });
      if (总 < 120) return null;
      return { t: 段.join('\n\n'), n: 段.length };
    }
    /* 那一行旁边的小钮有几颗（<=44 像素那种方块钮）：他那份导出里每条**打完了的**消息都带三颗。 */
    function 小钮数(元) {
      var 起 = 元;
      try { 起 = (元.closest && 元.closest(消息行)) || 元; } catch (e) { 起 = 元; }
      var n = 0;
      try {
        [].slice.call(起.querySelectorAll('button')).forEach(function (b) {
          var r = b.getBoundingClientRect();
          if (r.width > 2 && r.width <= 44 && r.height <= 44) n++;
        });
      } catch (e) { void e; }
      return n;
    }
    /* 页面自己给的"写完了"标记：Muse 那条回答一打完，下面就会挂出**一排小钮**。
       2026-11-10 10:56 那份 `豆包回传链路`：`每段 小钮: 3`、`第几眼: 1` —— 答案第 1 眼就写完了、
       钮也已经挂上，可判据还在等"安静 12 眼"（`等了ms: 7893`），他量到的 7~8 秒就是这个。
       ⚠ 那一排钮在他这页上是**纯图标**：同那份的 `清点` 写的是 `留下心情｜｜[686,-1111,27,27]`，
       名字那一栏是空的 —— 上一版按「复制回复」这个名字认，永远认不到。
       所以现在认的是**形状**：贴着答案下沿（上 40 / 下 140 像素里）、边长 ≤44 的小钮，
       并且**同一横排（top 相差 ≤8 像素算一排）有 ≥3 颗**；名字只当加分项。
       认到后再稳 1 眼（0.6 秒）就交；认不到退到"够长 + 停在句末 + 3 眼"（1.8 秒），
       再退到原来的 12 眼（7.2 秒）—— 宁可慢也不半截交卷。 */
    function 写完钮(元) {
      /* ⚠ 那排钮不一定长在答案块**里面**：Muse 的旁聊行是 `div.flex.flex-col.gap-2`
         （00:12 那份的 `行候选`），正文一块、操作钮是它的兄弟。旧写法只查 `closest(消息行)`
         （认不到就只查正文自己），兄弟那排全漏。现在从正文往上找两级一起数，
         但只算**挨着这段答案**的那些 —— 别条消息（尤其虚拟列表里上下那些行）的钮不算。 */
      var 框 = null;
      try { 框 = 元.getBoundingClientRect(); } catch (e) { 框 = null; }
      var 层 = [元], 上 = 元;
      for (var i = 0; i < 2 && 上 && 上.parentElement; i++) { 上 = 上.parentElement; 层.push(上); }
      var 见 = [], 有复制 = false, 排 = {}, 排数 = 0;
      层.forEach(function (起) {
        var 钮 = [];
        try { 钮 = [].slice.call(起.querySelectorAll('button')); } catch (e) { 钮 = []; }
        钮.forEach(function (b) {
          if (见.indexOf(b) >= 0) return;
          见.push(b);
          var r = b.getBoundingClientRect();
          if (r.width <= 2 || r.height <= 2) return;
          var 挨着 = !框 || (r.top >= 框.top - 40 && r.top <= 框.bottom + 140);
          if (!挨着) return;
          var 名 = String((b.getAttribute && (b.getAttribute('aria-label') || b.getAttribute('title'))) ||
            b.textContent || '').replace(/\s+/g, '');
          if (/复制回复|copy\s*reply/i.test(名)) 有复制 = true;
          if (r.width <= 44 && r.height <= 44) {
            var 键 = Math.round(r.top / 8);
            排[键] = (排[键] || 0) + 1;
          }
        });
      });
      for (var k in 排) if (排[k] > 排数) 排数 = 排[k];
      return { 有复制: 有复制, 一排: 排数, 见过: 见.length };
    }
    function 关键字(t) { return String(t).slice(0, 60) + '|' + String(t).length; }
    var 基 = 助手段(扫行()), 基条数 = 基.length, 基字 = {}, 基元 = [];
    基.forEach(function (x) { 基字[关键字(x.全文)] = 1; 基元.push(x.元); });
    /* "进门就认识"两样都认：**元素是进门那批里的**（React 换渲染但不重建时字数会变，
       只按字数认会把"老段刚补完字"当成新段），**字数键也在进门那份里**（同一条被重建出来） */
    function 认识(元, t) {
      if (基字[关键字(t)]) return true;
      for (var i = 0; i < 基元.length; i++) { if (基元[i] === 元) return true; }
      return false;
    }
    return new Promise(function (done) {
      var 眼 = 0, 上次 = '', 连停 = 0, 本单 = [];   // 本单长出来的段：{元, 全文, 第几眼}
      var 锚住 = null, 锚在第几眼 = -1, 锚换过几次 = 0, 剔掉几条 = 0, 剔过元 = [];
      /* 同一排旧段每一眼都会再撞上一次 —— 按**元素**记，别把它数成几十条 */
      function 剔一元(元) { if (剔过元.indexOf(元) < 0) { 剔过元.push(元); 剔掉几条++; } }
      function 锚话() {
        if (锚住) return '锚在我那句词那一条（第 ' + 锚在第几眼 + ' 眼认到的' +
          (锚换过几次 > 1 ? '，往下换过 ' + (锚换过几次 - 1) + ' 次：同一句话页上有好几条' : '') + '）';
        return 我方 ? '没锚上（页上找不到写着这句词前 40 个字的「用户消息：」或「你：」那一条）' : '没锚上（这一趟没把这句词送进来）';
      }
      (function tick() {
        var 所有 = 扫行();
        var 全 = 助手段(所有);
        var 现锚 = 找锚(所有);
        /* ⚠ **每一眼都重认锚，不是一次锚死**（11-02 01:47 那份现场就是这么露出来的）：他那句
           「根据视频，反推视频提示词」在同一页上已经发过三次（Muse 自己都回「这条你已经连发三次了」），
           而我们提交后那一瞬间页面上挂出来的还是**上一次**那一条一模一样的 —— 第 0 眼锚死在它上面，
           它下面那几单的回答全成了"这一单的"，捞回卡片的就是前面几单的提示词。
           新那一条只要挂出来（晚一眼都行），锚就往下挪，并把已经收进来、如今排在它上面的段撤掉。 */
        if (现锚 && (!锚住 || 现锚.元 !== 锚住.元)) {
          锚在第几眼 = 眼; 锚换过几次++;
          var 留2 = [];
          本单.forEach(function (x) {
            if (现锚.元.compareDocumentPosition(x.元) & 4) 留2.push(x); else 剔一元(x.元);
          });
          本单 = 留2;
        }
        if (现锚) 锚住 = 现锚;
        var 锚 = 锚住;
        /* 「助手消息：」那一档一眼都认不到 → 退一档：认旁聊那一页（我们那条之后的兄弟块） */
        var 档 = '前缀';
        if (!全.length && 锚) {
          var 旁 = 旁聊行(锚.元);
          if (旁.length) { 全 = 旁; 档 = '旁聊：我们那条之后的块'; }
        }
        全.forEach(function (x) {
          /* 排在我们那条**上面**的段 = 更早那一单留下的（哪怕这一眼才第一次看见它）。
             ⚠ 位别看反：`锚.compareDocumentPosition(x) & 2` 才是"x 在锚之前"（2=PRECEDING、4=FOLLOWING，
             说的都是**参数相对调用者**的位置）—— 上一版写成 `x.compareDocumentPosition(锚) & 2`，
             语义整个反过来，把该留的那一段剔掉、把前面几单那段留了下来（自测两条新用例当场红给他看）。
             ⚠ **锚下面的段哪怕进门时已经在页上，也算这一单的答案**：批量轮着收，切回这条对话时
             答案往往早就渲染好了；旧写法再用"进门底子"把它当老段剔掉，于是一轮轮数 0 段、
             永远回传不了（00:5x 那份"8 秒"之外更隐蔽的一条，贴着"守着"改会更明显）。
             没锚（老调用 / 自测裸用例）才继续用"进门底子"那道闸。 */
          if (锚 && (锚.元.compareDocumentPosition(x.元) & 2)) { 剔一元(x.元); return; }
          if (!锚 && 认识(x.元, x.全文)) return;
          var 收过 = false;
          for (var i = 0; i < 本单.length; i++) {
            if (本单[i].元 === x.元) { 本单[i].全文 = x.全文; 本单[i].原文 = x.原文; 收过 = true; break; }
          }
          if (!收过) 本单.push({ 元: x.元, 全文: x.全文, 原文: x.原文, 第几眼: 眼 });
        });
        /* 老段整条被改写过（元素认识、字数键也不在底子里）：页上段数比进门多，就把**这一单那一条**算作本单的
           —— 有锚时只能取锚下面的那条，页尾要是还是上一单的段，取它就是回错字 */
        if (!本单.length && 全.length > 基条数) {
          var 候选 = 锚 ? 全.filter(function (x) { return !!(锚.元.compareDocumentPosition(x.元) & 4); }) : 全;
          var 尾 = 候选[候选.length - 1];
          if (尾) 本单.push({ 元: 尾.元, 全文: 尾.全文, 原文: 尾.原文, 第几眼: 眼 });
        }
        var 总 = 0;
        本单.forEach(function (x) { 总 += x.全文.length; });
        var 签名 = 本单.length + '/' + 总;
        if (签名 !== 上次) { 连停 = 0; 上次 = 签名; }
        else if (本单.length) 连停++;
        var 每段 = 本单.map(function (x) {
          return { 几个字: x.全文.length, 第几眼: x.第几眼, 小钮: 小钮数(x.元) };
        });
        /* 这一单最长那一段有没有挂出"写完钮"：挂出来了就不用再等满 12 眼，见 写完钮 那段。 */
        var 快 = { 有复制: false, 小钮: 0 };
        if (本单.length) {
          var 快块 = 本单[0];
          本单.forEach(function (x) { if (x.全文.length >= 快块.全文.length) 快块 = x; });
          快 = 写完钮(快块.元);
        }
        var 快静眼 = (opt && opt.快静眼) || 1;
        /* 认的是"贴着答案下面那一排 ≥3 颗小钮"这个形状（他那页上这些钮没有名字，只有图标），
           名字「复制回复」只当加分项。再稳 1 眼（0.6 秒）就交 —— 那一排是回答打完了才挂出来的。 */
        var 快够 = (快.一排 >= 3 || 快.有复制) && 连停 >= 快静眼;
        /* 认不到那一排钮时的兜底快档（只给批量文本）：答案**够长**（≥150 字，挡掉"先甩一句标题"那种）
           且最后停在一个句末标点上、再稳 3 眼（1.8 秒）就交。12 眼（7.2 秒）是给"标题先出、正文晚几秒"
           留的余量；正文已经写到一百多字时，这个余量就是在让他干等（他 11-10 两份现场都是 7~8 秒）。
           ⚠ 单张文本不走这一档（他还是觉得单张够快），另见调用点的 松口。 */
        var 松 = !!(opt && opt.松口);
        var 长段 = 0, 末字 = '';
        if (本单.length) {
          var 松块 = 本单[0];
          本单.forEach(function (x) { if (x.全文.length >= 松块.全文.length) 松块 = x; });
          长段 = 松块.全文.length;
          末字 = String(松块.全文 || '').replace(/\s+$/, '').slice(-1);
        }
        var 像完 = 长段 >= 150 && /[。！？.!?…」』”"'）】]/.test(末字);
        var 快落 = 松 && 像完 && 连停 >= 3;
        /* B 批量：这一眼一段回答都还没长出来 → 早点让位（默认 3 秒），别占满整轮 9 秒。
           旧写法不管有没有答案都占满一轮，几条编组时"已经写好的那条"要等前面每条各占满一轮，
           他 11-10 00:5x 说的「页面要反推完了你还切页面 / 回传太慢」就是这一半。 */
        var 早退ms = (opt && opt.早退ms) || 0;
        if (早退ms && !本单.length && Date.now() - t0 >= 早退ms) {
          done({ ok: false, 早退: true, 断在: '这一眼还没长出回答（先让给下一条对话，回头再来）',
            眼: 眼, 等了ms: Date.now() - t0, 每段: 每段, 写完钮: 快,
            几条助手段: 全.length, 底子几条: 基条数, 锚: 锚话(), 剔掉在上面的: 剔掉几条, 取的是档: 档,
            门牌: tid(null, 门路), url: String(href() || '') });
          return;
        }
        var 到点 = Date.now() - t0 >= ((opt && opt.floorMs) || 0);
        if (到点 && 本单.length && (连停 >= 静眼 || 快够 || 快落)) {
          var 挑 = 本单[0];
          本单.forEach(function (x) { if (x.全文.length >= 挑.全文.length) 挑 = x; });   /* 一样长取后面那条 */
          /* 交回的是**留着换行**那一份（提示词一行一段，抹平了给他就是一坨），去掉开头那枚「助手消息：」标签 */
          var 整条 = String(挑.原文 || 挑.全文 || '').replace(前缀, '').replace(/^\s+/, '').replace(/\s+$/, '');
          /* 先认 DOM 里那块带边框的（01:47 那种），认不到再认文字里的 ``` 围栏（02:48 那种）——
             ⚠ 这两样现在**只当证据写进现场**（`块几个字 / 围栏几条`），不再拿它们裁字：
             他 11-02 16:0x 那张截图把红框整块圈出来，说的是「把红色框内的文字**全**回传回来」——
             它自己那句开头、「画面拆解」那串、中文/英文/负面三段提示词，一条都不许丢。
             （旧写法在这里只交回"最大那一块"，正好把红框里的另外两段裁掉了。） */
          var 块 = 挑块(挑.元, 整条);
          if (!块) 块 = 挑围栏(整条);
          var 正文 = 整条;
          done({ ok: !!正文, text: 正文, 字数: 正文.length, 整条几个字: 整条.length,
            块几个字: 块 ? 块.t.length : 0, 围栏几条: (块 && 块.n) || 0,
            取的是: '整条消息（红框那种全要：它自己的话 + 拆解 + 几段提示词都留着；块/围栏只当证据）',
            判据: 快够 ? ('答案下面那一排钮（' + 快.一排 + ' 颗' + (快.有复制 ? '，含复制回复' : '') +
                '）+ ' + 快静眼 + ' 眼没再动（打完了）')
              : 快落 ? ('答案够长（' + 长段 + ' 字）且停在句末 + 3 眼没再动（没认到那一排钮时的快档）')
              : ('这一单 ' + 本单.length + ' 段连着 ' + 静眼 + ' 眼没再动（打完了）'),
            写完钮: 快,
            眼: 眼, 等了ms: Date.now() - t0, 每段: 每段,
            几条助手段: 全.length, 底子几条: 基条数, 门牌: tid(null, 门路), url: String(href() || ''),
            锚: 锚话(), 剔掉在上面的: 剔掉几条, 取的是档: 档 });
          return;
        }
        if (眼 * 600 > ms) {
          done({ ok: false, 断在: '等了 ' + Math.round(ms / 1000) + ' 秒，那一页上' +
            (本单.length ? ('这一单长出了 ' + 本单.length + ' 段、一直没安静到 ' + 静眼 +
              ' 眼（各段 ' + 每段.map(function (x) { return x.几个字; }).join('/') + ' 字；' +
              '答案下面那一排钮 ' + 快.一排 + ' 颗' + (快.有复制 ? '、含复制回复' : '') +
              '）—— 多半是它还在写，或者中间停得比这一档还久')
              : ('没有长出新的那一段回答（页上现在 ' + 全.length + ' 条、进门时 ' + 基条数 + ' 条' +
                (剔掉几条 ? '，其中 ' + 剔掉几条 + ' 段排在我们那句词上面、按更早那一单留下的剔掉了' : '，一条新的都没有') +
                '；' + 锚话() + '；这一趟走的是「' + 档 + '」那一档)')),
            眼: 眼, 等了ms: Date.now() - t0, 每段: 每段, 写完钮: 快,
            几条助手段: 全.length, 底子几条: 基条数, 锚: 锚话(), 剔掉在上面的: 剔掉几条, 取的是档: 档,
            行候选: 锚 ? 行候选(锚.元) : null,
            页上写着: String((document.body && document.body.innerText) || '')
              .replace(/\s+/g, ' ').slice(0, 220), 现场: 看一圈() });
          return;
        }
        眼++;
        setTimeout(tick, 600);
      })();
    });
  }

  /* ---------------- ②' 参考图：先把光标放进那一枚框，再把图当"粘贴"送进去 ----------------
     页内这一段只负责"数"和"落点"，真把图送进去的是主进程那一条 clipboard + webContents.paste()：
     豆包那条链实测过 —— dispatch 出来的 paste 事件是"不受信任"的，第三方编辑器多半不认；
     只有主进程代打的粘贴会进到框里（见 main.cjs 的 pasteImageToAccount）。 */
  function focusBoxFn(opt) {
    var ed = findBox(opt && opt.配方);
    if (!ed) return { ok: false, 活动: String((document.activeElement && document.activeElement.tagName) || '无'), 现场: 看一圈() };
    try { ed.click(); } catch (e) { void e; }
    try { ed.focus(); } catch (e) { void e; }
    return { ok: true, 活动: String((document.activeElement && document.activeElement.tagName) || '无'),
      焦点: document.hasFocus() === true };
  }
  /* 框里/那一排上有几张图（blob: 或 data: 都算）、这一页有没有 input[type=file]。
     ⚠ 这一手**只看地址不看能不能画**（不用 offsetParent、也不等 naturalWidth）：
     ① `position:fixed` 那种元素 offsetParent 直接是 null，拿它当"看得见"会把真挂着的图算成零
        （自测第一遍就是这么 进去=0 的）；② 刚粘上去那张还在解码，naturalWidth 此刻是 0，
        等它等于"永远没等到"。这一手只用来对差（粘前几张 vs 粘后几张），按地址数就够。
     文件框这一格是留给下一步的：真机要是报"粘了但页面上没多出一张"，有没有那颗文件框就决定了
     该改用"塞文件"还是"点它自己的添加钮"—— 不用再来回猜一轮。 */
  function refsFn(opt) {
    var 址 = [];
    [].slice.call(document.querySelectorAll('img')).forEach(function (e) {
      var s = String(e.currentSrc || e.src || '');
      if (s.indexOf('blob:') === 0 || s.indexOf('data:') === 0) 址.push(s);
    });
    /* 页上挂着的 <video>（blob: / data: 那种本地地址才算）：参考视频塞进去之后它就是这一形，
       ⚠ 顶栏那枚会动的头像也是 <video>（#326 就栽过一次）→ 只用来**对差**（塞之前几段 vs 塞之后几段） */
    var 影 = [];
    [].slice.call(document.querySelectorAll('video')).forEach(function (v) {
      var s = String(v.currentSrc || v.src || '');
      if (s.indexOf('blob:') === 0 || s.indexOf('data:') === 0) 影.push(s);
    });
    var 选框 = (opt && opt.配方 && opt.配方.文件框 && opt.配方.文件框.length) ? opt.配方.文件框 : ['input[type=file]'];
    var 件枚 = [];
    选框.forEach(function (sel) {
      try {
        [].slice.call(document.querySelectorAll(String(sel))).forEach(function (f) {
          if (件枚.indexOf(f) < 0) 件枚.push(f);
        });
      } catch (e) { void e; }
    });
    if (!件枚.length) { try { 件枚 = [].slice.call(document.querySelectorAll('input[type=file]')); } catch (e2) { 件枚 = []; } }
    var 件 = 件枚.map(function (f) {
      return { accept: String(f.accept || ''), 多选: !!f.multiple, 看得见: f.offsetParent != null,
        几件: f.files ? f.files.length : 0 };
    });
    var ed = findBox(opt && opt.配方);
    return { 图: 址.length, 址: 址, 影: 影.length, 影址: 影, 文件框: 件,
      活动: String((document.activeElement && document.activeElement.tagName) || '无'),
      焦点: document.hasFocus() === true, 框在: !!ed,
      框里几个字: ed ? String(ed.value || '').replace(/\s+/g, '').length : -1 };
  }

  /* 把一段视频交给那一页自己的文件框（#338，他 22:48 那份现场里 Muse 明说：视频要发给它，它才按抽帧那套流程看；
     粘图那一条只吃得下图片）。路：页内 fetch 地址 → new File → DataTransfer → 挂到 input.files →
     派发 change/input（React 在它自己的 onChange 里读 target.files）。
     ⚠ 这一条**只走 data: 那种地址**（视频还在内存里、没落盘那一阵）：盘上那条 acmedia:// 在这里取不到字节 ——
        那道地址的回包按审计 E 只给自己那一开读（localOnlyCors：第三方页猜中文件名就能把你的素材整段读走），
        11-01 23:15 那份现场里 `Failed to fetch (media)` 就是这道闸把自己人拦下了。所以盘上那一档改走
        主进程 CDP 的 DOM.setFileInputFiles（见下面 交一件 和 main.cjs 那一条）—— **这道闸不松**。
     ⚠ 派发出来的事件是**不受信任**的（豆包那条 paste 同款）：所以这里只报"挂上去几件"，
        它到底收没收下由调用点按页面上的变化说话，这一段不宣布成功。 */
  function 塞文件Fn(opt) {
    var 件 = (opt && opt.件) || [];
    /* 配方（T5-B）：文件框选择器由服务器下发；按顺序把命中的收齐、去重，再优先挑看得见的那一枚 */
    function 挑框() {
      var 选 = (opt && opt.配方 && opt.配方.文件框 && opt.配方.文件框.length) ? opt.配方.文件框 : ['input[type=file]'];
      var all = [];
      选.forEach(function (sel) {
        try {
          [].slice.call(document.querySelectorAll(String(sel))).forEach(function (f) {
            if (all.indexOf(f) < 0) all.push(f);
          });
        } catch (e) { void e; }
      });
      if (!all.length) { try { all = [].slice.call(document.querySelectorAll('input[type=file]')); } catch (e2) { all = []; } }
      var 可见 = all.filter(function (f) { return f.offsetParent != null; });
      return 可见[0] || all[0] || null;
    }
    var 框 = 挑框();
    if (!框) return Promise.resolve({ ok: false, 挂上: 0,
      断在: '这一页上没有能塞的文件框（input[type=file] 一枚都没找到）' });
    var 底 = 框.files ? 框.files.length : 0;
    var 取 = 件.map(function (x) {
      return fetch(String(x && x.址 || '')).then(function (r) {
        if (!r.ok) throw new Error('取字节回了 ' + r.status);
        return r.blob();
      }).then(function (b) {
        if (!b || !b.size) throw new Error('取回来的字节是空的');
        return new File([b], String((x && x.名) || '参考视频.mp4'), { type: b.type || 'video/mp4' });
      });
    });
    return Promise.all(取).then(function (批) {
      var dt = new DataTransfer();
      for (var i = 0; i < 批.length; i++) dt.items.add(批[i]);
      框.files = dt.files;
      框.dispatchEvent(new Event('change', { bubbles: true }));
      框.dispatchEvent(new Event('input', { bubbles: true }));
      return { ok: (框.files ? 框.files.length : 0) > 底, 挂上: 框.files ? 框.files.length : 0,
        原来几件: 底,
        /* 每一件交出去的是多大的什么东西 —— 类型不是 video/ 一眼就在这格里看得见（页面上收没收下一格说） */
        每件: 批.map(function (f) { return Math.round(f.size / 1024) + 'KB/' + f.type; }),
        名字: 批.map(function (f) { return f.name; }),
        装得下几件: 框.multiple ? 件.length : 1 };
    }, function (e) {
      return { ok: false, 挂上: 0, 断在: '把视频交给那一页时没成：' + String((e && e.message) || e) };
    });
  }

  /* ---------------- 拼注入脚本（同豆包那条：PARTS 那一批 helper 原样带进页面） ----------------
     ⚠ helper 里引用了本文件外层变量，编译不报错、在本进程里也能跑，一到 Muse 页面就 ReferenceError ——
     而且它要是抛在轮询的 setTimeout 里，那一枪永远不回话（豆包那条踩过两次，见它 evalPart 那段注释）。
     自测拿 evalPart 在干净作用域里跑一遍，就是当场复现那一刻的连线方式。 */
  function code(fn, arg) {
    /* 配方（T5-B 第三段）：页面里拿不到 AC.Recipe，只能把这一份当参数带进去。
       调用方传对象就补一格「配方」；没传就现造一份。函数自己不看它也无害（多一格而已）。 */
    var 参 = arg;
    if (参 === undefined) 参 = {};
    if (参 && typeof 参 === 'object' && !Array.isArray(参) && !参.配方) {
      var 带 = {};
      for (var k2 in 参) if (Object.prototype.hasOwnProperty.call(参, k2)) 带[k2] = 参[k2];
      带.配方 = 配方();
      参 = 带;
    }
    var pre = '';
    for (var k in PARTS) pre += 'var ' + k + '=' + PARTS[k].toString() + ';';
    return '(function(){' + pre + 'return (' + fn.toString() + ')(' +
      JSON.stringify(参) + ');})()';
  }

  /* ---------------- 这一条链路的杂项 ---------------- */

  /* 一次只动 Muse 那一页：同一时刻只有一单在"打字提交"，前一人不松手，后一人就排队（面板的看门狗按 ahead 往后推）。
     ⚠ #497（2026-11-14 他点名）：**单张点发送也走方案 B** —— 提交完就把这一页让给下一单，
     结果由 `active` 那一排轮着收，谁先生成好谁先回卡片。以前只有编组「一键生成」这样，
     单张仍是"提交→守在这一页等完整轮预算"，所以连续单发时第二张要等第一张生成完才轮得到提交。
     现在这一条里**不再有 `g.batch` 的分叉**：单张、编组、批量走的是同一套 submit/collect。
     `q` = 还等着提交（要占那一页打字）的；`active` = 已提交、等轮着收结果的。 */
  var q = [], active = [], running = false;
  var 每眼收多久ms = 6000;      /* B 批量收结果时，每跳回一条对话最多停这么久；没出就换下一条 */
  var 守着收多久ms = 12000;     /* 已经看到这一单的图（还差读字节/换 PNG）时，守在这一页多给这么久 */
  /* ⚠ 文本单在批量收结果里的一轮必须**长过"安静 12 眼"**（TEXT_SETTLE × 600 = 7200 毫秒）：
     2026-11-09 00:12 那份（文本169，编组文本卡）—— 1383 字从第 1 眼起就在页上、一直没再动，
     可每轮只停 6000 毫秒、最多数到 11 眼，永远够不着 12 眼；于是它一轮轮重来，
     直到 150 秒总预算到点才判死（`轮着收结果：等了 151 秒…一直没安静到 12 眼`）。
     单张文本卡走的是"提交后一直守着等"那一趟（ms = 整个预算），所以它回得快 —— 不是认不到。
     留 9000 = 7.2 秒安静 + 1.8 秒余量（轮询按 600 毫秒一眼，最后一拍还要时间对上）。 */
  var 文收一眼ms = TEXT_SETTLE * 600 + 1800;
  function 收一眼多久(job) {
    var 一眼 = job.守 ? 守着收多久ms : 每眼收多久ms;
    if (job.kind === 'text') 一眼 = Math.max(一眼, 文收一眼ms);
    return 一眼;
  }
  /** #497：后面还有没有 Muse 单**等着往那一页打字**。
      右键「回传」那一趟不写字，所以不算 —— 面板交完一单要不要把那扇页收回，问的就是这一句。 */
  function 还要交字() {
    return q.some(function (j) { return !j.__recover; });
  }
  function pump() {
    if (running || probing) return;
    var job = null, mode = '';
    if (q.length) {
      job = q.shift();
      /* #497：只有右键「回传」那一趟还是整单跑（它不提交、只去那条对话捞，没有"让页"可言）；
         单张和编组一样，交完就放手，收结果交给 active 那一排。`__solo` 已经没有地方会设了。 */
      mode = job.__recover ? 'run' : 'submit';
    } else if (active.length) {
      job = active.shift(); mode = 'collect';
      /* 这一单已经过了总预算：不再跳过去，照实判"没认到"（别把后面还活着的单也一起拖死） */
      if (Date.now() >= job.deadline) {
        job.done({ ok: false, stage: 'wait', error: '轮着收结果：这一单等太久了，还没认出成果',
          门牌: job.门牌, url: job.url, 现场: { 最后一眼: job.last || null } });
        setTimeout(pump, 0);
        return;
      }
    }
    if (!job) return;
    running = true;
    var p;
    try {
      if (mode === 'run') p = job.run();
      else if (mode === 'submit') p = job.submit();
      else {
        /* 已经看到这一单的图 → 守着这一页多给一点（等它读字节/换 PNG），抓到了再走；
           还没看到图 → 每眼只停一小段，换下一条。到点就收最后一眼。
           文本单的一轮要盖过"安静 12 眼"，见 文收一眼ms 那段（00:12 那份卡死的根）。 */
        var 一眼 = 收一眼多久(job);
        job.守 = false;
        var 剩 = 收眼ms(job.deadline - Date.now(), 一眼);
        p = job.collect(剩);
      }
    } catch (e) {
      p = Promise.reject(e);
    }
    Promise.resolve(p).then(function (r) {
      running = false;
      if (mode === 'run') {
        job.done(r || { ok: false, stage: 'exception', error: 'Muse 这一条没回结果' });
      } else if (mode === 'submit') {
        if (r && r.__activated) {
          job.sub = r.sub; job.base = r.base; job.参 = r.参; job.参指纹 = r.参指纹;
          job.url = r.url; job.门牌 = r.门牌;
          job.deadline = Date.now() + waitBudget(job.kind);
          active.push(job);
          /* 交上去了 = 不再是"排队中"；看门狗只会往后推，不会因为这声 0 缩短 */
          if (job.g && typeof job.g.onQueue === 'function') {
            try { job.g.onQueue(0); } catch (e) { void e; }
          }
        } else {
          job.done(r || { ok: false, stage: 'exception', error: 'Muse 提交没回结果' });
        }
      } else if (r && r.__retry) {
        job.last = r.last || job.last;
        job.守 = !!r.守着;
        /* 一条**文本**对话最多连守两轮（一轮 12 秒、约 24 秒）：还没打完再让给别人一轮，
           免得一条慢回答把整组都堵住；让完回头再来，它还在前头。
           ⚠ 只管文本：图片那一档的「守」是"已经看到图、抓到再走"（不丢图硬要求 #366），
           绝不能被这个上限赶走。 */
        if (job.守) {
          if (job.kind === 'text') {
            job.连守 = (job.连守 || 0) + 1;
            if (job.连守 > 2) { job.守 = false; job.连守 = 0; }
          }
        } else job.连守 = 0;
        if (Date.now() < job.deadline) {
          /* 一看到这一单的图就**下一眼还看这一页**（插到队头），抓到了再切；
             已经回传过的单从 active 里拿掉，绝不会再跳回去。
             B：这一眼读到了其它对话的完成标记 → 把标了的单插到前面，不用等它们排一整轮。 */
          if (job.守) active.unshift(job);
          else {
            var 标 = r.标记 || null;
            if (标 && Object.keys(标).length) {
              var 先 = [], 后 = [];
              active.forEach(function (j) {
                if (j.守 || 标[j.门牌]) 先.push(j); else 后.push(j);
              });
              active.length = 0;
              先.concat(后).forEach(function (j) { active.push(j); });
            }
            active.push(job);
          }
        } else job.done({ ok: false, stage: 'wait', error: '轮着收结果：等了 ' +
          Math.round((Date.now() - (job.deadline - waitBudget(job.kind))) / 1000) + ' 秒还没认出成果' +
          ((job.last && job.last.断在) ? '（最后一眼：' + job.last.断在 + '）' : ''),
          门牌: job.门牌, url: job.url, 现场: { 最后一眼: job.last || null } });
      } else {
        job.done(r || { ok: false, stage: 'exception', error: 'Muse 收结果没回结果' });
      }
      setTimeout(pump, 0);
    }, function (e) {
      running = false;
      job.done({ ok: false, stage: 'exception', error: String((e && e.message) || e) });
      setTimeout(pump, 0);
    });
  }
  /* 面板要的"这一单前面还排着几单"：刚交进来那一发自己排在 q 的**最后一格**，
     而 `pump` 是先把正在跑那一单 shift 出去再跑 —— 所以它不在 q 里。
     审计⑦（G4 之一）：旧写法直接报 `q.length - 1`，等于每回都漏算"此刻正在跑那一单"，
     面板的看门狗 `until = now + 预算 ×(ahead+1)` 就少推一格 —— 排在第 2 位的卡按 1 格的预算等，
     豆包/Muse 还没轮到它就先被放开，回来的成果按"晚到"丢掉（2026-10-20 那一轮同一个病）。 */
  function 前面几单() { return Math.max(0, q.length - 1 + (running ? 1 : 0)); }
  function 排队(job, tell) {
    return new Promise(function (res) {
      job.done = function (r) { res(r); };
      q.push(job);
      if (tell) { try { tell(前面几单()); } catch (e) { void e; } }
      pump();
    });
  }

  function withTimeout(p, ms, what) {
    return new Promise(function (res, rej) {
      var t = setTimeout(function () { rej(new Error(what + '：超过 ' + Math.round(ms / 1000) + ' 秒没回话')); }, ms);
      p.then(function (v) { clearTimeout(t); res(v); }, function (e) { clearTimeout(t); rej(e); });
    });
  }

  /* 往这一张 Muse 卡那一页打一枪，**把信封拆掉再交出去**：主进程那边回的是
     {ok, result, 停在} / {error: '这一张卡的页面还没挂出来…'}，页面里那段函数的返回值在 result 里。
     拆在这一层，上面几步就都只写页面那一份形状，不用每一处各拆一次（拆漏一处就是"永远等不到框"）。
     __桥 = 这条只能在桌面版里跑；__错 = 那一页没挂着、或者那一枪回话太慢。 */
  function inject(id, fn, arg, ms) {
    var d = AC.desktopApi();
    if (!d || !d.evalInAccountPage) {
      return Promise.resolve({ __桥: '这一条只能在桌面版里跑：浏览器读不到 Muse 登录窗口' });
    }
    /* 每一枪之前把**这一账号那一扇**重新钉一次（跟 doubaoWeb 的 call() 同一句话）。
       主进程那枚钉号是全局一份，混合渠道并发时会被另一家 / 另一张卡换走；而 webview guest 的
       session 分区读不出来（主进程自测实测：六扇活页全写着「默认分区」），按分区兜底也找不到 ——
       于是页明明活着，这边一句「活页 5 扇里没有它」，空等 25 秒（2026-11-09 图片400 那份）。
       pin 只报号、不搬页，很便宜；它和下面那次 eval 是同一条渲染任务里连着发的，主进程按顺序收。 */
    if (AC.Pool && AC.Pool.pin) { try { AC.Pool.pin(id); } catch (e) { void e; } }
    return withTimeout(d.evalInAccountPage(id, code(fn, arg)), ms || 30000, 'Muse 那一页回话')
      .then(function (r) {
        if (!r) return { __错: '注入没有返回' };
        if (r.error) return { __错: String(r.error) };
        return r.result === undefined ? { __错: '那一页回了个空' } : r.result;
      }, function (e) { return { __错: String((e && e.message) || e) }; });
  }

  /* 点那一页自己的「新建对话」：他 11-02 12:4x 指着两张截图给的路径 ——
     **左上角那颗「聊天」（rect 大约 [84,12,86,36]，写着「聊天 / 打开聊天和旁聊」）→ 面板里「旁聊」那一行右边那颗 `+`**。
     页面上没有一颗写着「新对话」的钮（那份 60 颗的导出里我逐颗看过 aria/text），所以只能按他给的这一条走。
     ⚠ 两段分开点（面板打开是异步的，一次注入里点两下第二下点不到），点完用 条数 说话：
        段数掉到 0 才算开成了；没掉到 0 就照实点名（不拦单，这一单照发）。 */
  function 开新对话Fn(opt) {
    var 做 = String((opt && opt.做) || '聊天');
    var 消息行 = (opt && opt.配方 && opt.配方.消息行 && opt.配方.消息行[0]) || '[class*="group/msg"]';
    var 门路 = (opt && opt.配方 && opt.配方.门牌路径 && opt.配方.门牌路径[0]) || '/thread/';
    function 清(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
    function 文(e) { return 清(e.textContent); }
    function 可见(e) { var r = e.getBoundingClientRect(); return r.width > 4 && r.height > 4; }
    var 钮 = [].slice.call(document.querySelectorAll('button,[role=button],a')).filter(可见);
    function 挑(判) { var f = null; 钮.forEach(function (e) { if (!f && 判(e)) f = e; }); return f; }
    /* 把这一排全数出来（名字 / href / 在哪一块）+ 侧栏那几条对话的号：
       他 11-02 15:24 那份证明 `新旁聊` 开的是**旁聊分支**（挂在同一条主聊天底下，Muse 的上下文还是那条），
       真正"新开一条对话"的是哪一颗还不知道 —— 下一份现场自己就会把它指出来，不用他再去手动导页面结构。 */
    function 清点() {
      var 出 = [];
      钮.forEach(function (e) {
        if (出.length >= 40) return;
        var r = e.getBoundingClientRect();
        var t = 文(e) || 清(e.getAttribute('aria-label') || e.getAttribute('title')) || '（没名）';
        出.push(t.slice(0, 18) + '｜' + String(e.getAttribute('href') || '').slice(-16) +
          '｜[' + Math.round(r.left) + ',' + Math.round(r.top) + ',' + Math.round(r.width) + ',' + Math.round(r.height) + ']');
      });
      return 出;
    }
    function 侧栏() {
      var 出 = [];
      [].slice.call(document.querySelectorAll('a[href*="' + 门路 + '"]')).forEach(function (e) {
        if (出.length >= 12) return;
        var h = String(e.getAttribute('href') || '');
        var 位 = h.indexOf(门路);
        出.push(文(e).slice(0, 14) + ' ' + h.slice(位 + 门路.length, 位 + 门路.length + 39) +
          (e.getAttribute('aria-current') ? '（当前）' : ''));
      });
      return 出;
    }
    function 报(e, 靠) {
      if (!e) return { ok: false, 靠: 靠 + '（没找到）', 现场: 看一圈(), 清点: 清点(), 侧栏: 侧栏() };
      var r = e.getBoundingClientRect();
      try { e.click(); } catch (err) { return { ok: false, 靠: 靠 + '（点不动：' + String((err && err.message) || err) + '）' }; }
      return { ok: true, 靠: 靠, 字: 文(e).slice(0, 24), aria: 清(e.getAttribute('aria-label') || e.getAttribute('title')).slice(0, 24),
        rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
        清点: 清点(), 侧栏: 侧栏() };
    }
    if (做 === '数一遍') {
      /* 只数不点：地址走到哪了、门牌是什么、页上还挂着几段、那一排都有什么 */
      var 条 = 0;
      try { 条 = document.querySelectorAll(消息行).length; } catch (e0) { 条 = -1; }
      return { ok: true, 靠: '只数不点', 址: String(href() || '').slice(0, 90), 门牌: tid(null, 门路), 条数: 条,
        清点: 清点(), 侧栏: 侧栏() };
    }
    if (做 === '聊天') {
      /* 他那颗的提示语写着「打开聊天和旁聊」，先认这句整的（页面上别的钮也可能只带"聊天"两个字，
         只认「聊天」会把别人的钮点掉）；认不到再退到带「聊天」的、且**不是左边导航那一条**的钮。
         ⚠ 左边导航那条也是 aria=聊天、href="/"：点它只是回到主聊天，**不会打开旁聊面板**，
           接着找 + 当然找不到 —— 2026-11-08 11:02 现场（页面刚由预热挂出来、顶栏那颗还没渲染）
           就是退了这一步，白点两下、整单按"没开出新对话"收场。导航链接一律不点。 */
      function 导航(e) {
        if (e.tagName !== 'A') return false;
        var h = 清(e.getAttribute('href'));
        return h === '' || h === '/' || h === '#' || h === '/#';
      }
      function 聊天名(e) { return 文(e) + '|' + 清(e.getAttribute('aria-label') || e.getAttribute('title')); }
      /* 配方（T5-B）：顶栏那颗的名字按顺序试（先整句「打开聊天…」再退「聊天」） */
      var 聊天钮 = (opt && opt.配方 && opt.配方.聊天钮名 && opt.配方.聊天钮名.length)
        ? opt.配方.聊天钮名 : ['打开聊天', '聊天'];
      var 顶 = null;
      for (var ci = 0; ci < 聊天钮.length && !顶; ci++) {
        var 要 = String(聊天钮[ci]);
        顶 = 挑(function (e) { return !导航(e) && 聊天名(e).indexOf(要) >= 0; });
      }
      return 报(顶, '写着「' + 聊天钮[0] + '」的顶栏那颗（左边导航那条不算）');
    }
    /* 「旁聊」那行右边那颗 + —— 11-02 14:51 那份现场把它自己的名字印出来了：那一排钮里挨着写着
       「旁聊」「旁聊选项」「新旁聊」，**那颗 + 的 aria/title 就叫「新旁聊」**（身上没有字）。
       所以先按名字认（不靠几何，面板换位置也认得），认不到才退回"旁聊那一行里没字的那颗图标钮"。 */
    function 名(e) { return 文(e) || 清(e.getAttribute('aria-label') || e.getAttribute('title')); }
    var 新名 = (opt && opt.配方 && opt.配方.新对话钮名 && opt.配方.新对话钮名.length)
      ? opt.配方.新对话钮名 : ['新旁聊', '新建对话'];
    var 旁名 = (opt && opt.配方 && opt.配方.旁聊行名 && opt.配方.旁聊行名[0]) || '旁聊';
    var 直 = null;
    for (var ni = 0; ni < 新名.length && !直; ni++) {
      var 要新 = String(新名[ni]);
      直 = 挑(function (e) { return 名(e).indexOf(要新) >= 0; });
    }
    if (直) return 报(直, '写着「' + 新名[0] + '」那颗（你说的那枚 +）');
    var 排 = [].slice.call(document.querySelectorAll('div,span,p,button,h2,h3')).filter(function (e) {
      return 可见(e) && 文(e) === 旁名;
    });
    /* ⚠ 取**面积最小**的那一枚：整行那个容器 textContent 也只有「旁聊」两个字（右边的 + 没字），
       上一版按文档顺序拿到的是那种宽容器，再要求"钮的左边要在容器右沿之外"，那颗 + 正好落在右沿**以内**
       → 被这条几何闸排掉，14:51 那份就写成 `靠=写着 + 的钮（没找到）`。 */
    var 旁 = null, 小 = 1e12;
    排.forEach(function (e) {
      var b = e.getBoundingClientRect(); var m = b.width * b.height;
      if (m > 0 && m < 小) { 小 = m; 旁 = e; }
    });
    if (旁) {
      var pr = 旁.getBoundingClientRect();
      var 加 = 挑(function (e) {
        var r = e.getBoundingClientRect();
        if (r.top > pr.bottom + 18 || r.bottom < pr.top - 18) return false;   /* 同一横排 */
        if (r.right < pr.left + 6 || r.left > pr.right + 260) return false;   /* 在那一行里、或紧贴它右边 */
        return !文(e) && 名(e).indexOf(旁名 + '选项') < 0;                     /* 没字 = 图标钮；「旁聊选项」那颗不是它 */
      });
      if (加) return 报(加, '「' + 旁名 + '」那一行里没字的图标钮');
    }
    return 报(挑(function (e) { var t = 文(e); return t === '+' || t === '＋'; }), '写着 + 的钮');
  }

  /** **每一单都要走到 `https://muse.ai/thread/new` 那条新对话上再提交。**
      他 11-02 15:3x 那份「Muse页面结构-3」是地面真相：点完「新旁聊」地址就是 `/thread/new`、`文本块 0 条` ——
      那才是新对话。停在根路径（`https://muse.ai/`）**不算**，页上没挂旧消息也**不算**
      （15:24 那份 `条数 7→0` 我当成功了报给他，其实地址还停在根路径那条主聊天上）。
      凭据三样都要过：那颗 + 点着了 + 地址变成 `/thread/new`（或一个跟进门时**不一样**的线程号）+ 页上条数掉到 0。 */
  function 开一条(id, 进门) {
    var t0 = Date.now();
    var 进门址 = String((进门 && 进门.url) || '');
    var 条前 = (进门 && typeof 进门.条数 === 'number') ? 进门.条数 : -1;
    var 门前 = tid(进门址);
    function 数一眼() { return inject(id, 开新对话Fn, { 做: '数一遍' }, 8000); }
    function 等新线程(n) {
      return 数一眼().then(function (c) {
        var 址 = String((c && c.址) || '');
        var 条 = (c && typeof c.条数 === 'number') ? c.条数 : -1;
        if ((!!tid(址) && 条 === 0) || n > 6) return c || { 址: '', 门牌: '', 条数: -1 };
        /* 地址那一截是路由随后才推上去的（15:24 那份就是点了 + 、页上也空了、地址还写着根路径那一眼） */
        return new Promise(function (r) { setTimeout(function () { r(等新线程(n + 1)); }, 600); });
      });
    }
    function 算新(址, 门牌) {
      return 是空对话(址) || (!!门牌 && 门牌 !== 'new' && 门牌 !== 门前);
    }
    function 交(a, b, c) {
      var 址 = String((c && c.址) || '');
      var 门牌 = String((c && c.门牌) || '');
      var 后 = (c && typeof c.条数 === 'number') ? c.条数 : -1;
      var 靠 = (b && b.靠) || '没点着那颗 +';
      if (a && a.ok === false) 靠 = (a.靠 || '没点到「聊天」') + '，接着 ' + 靠;
      if (b && b.ok && !算新(址, 门牌)) {
        靠 = '那颗 + 点着了、页上也空了，但地址还停在「' + (址 || '那一页没回话') + '」——没走到 /thread/new，这条还是原来那条对话';
      } else if (b && b.ok && 算新(址, 门牌) && 后 !== 0) 靠 = 靠 + '，但新那条上还挂着 ' + 后 + ' 段消息';
      return { ok: !!(b && b.ok) && 算新(址, 门牌) && 后 === 0, 靠: 靠,
        聊天钮: a || null, 加号钮: b || null, 条数前: 条前, 条数后: 后,
        址前: 进门址.slice(0, 90), 址后: 址, 门牌后: 门牌, 开完后: c || null, 等了ms: Date.now() - t0 };
    }
    return 数一眼().then(function (进) {
      var 进址 = String((进 && 进.址) || '');
      if (是空对话(进址) && (进.条数 || 0) === 0) {
        /* 这一页本来就停在新对话那条空页上（上一单还没提交过）：不用再点，省它两秒 */
        return { ok: true, 靠: '本来就停在 /thread/new 那条新对话上（没点）', 条数前: 进.条数, 条数后: 进.条数,
          址前: 进门址.slice(0, 90), 址后: 进址, 门牌后: String(进.门牌 || ''), 开完后: 进, 等了ms: 0 };
      }
      /* 先试「+」：面板可能本来就是开着的。上一版一上来就点「聊天」，
         面板开着时那一下反而是**把它关掉** → 接着找 + 当然找不到（2026-11-08 01:08 现场：
         `开新对话.ok:false / 靠=写着 + 的钮（没找到）`，根路径还挂着 6 段旧消息）。
         ⚠ 2026-11-08 11:02 现场：这一页是刚由预热挂出来的，顶栏那颗「聊天 打开聊天和旁聊」
           还没渲染出来 —— 旧写法只认两下就放弃，整单按"没开出新对话"收场（守卫生效、没提交）。
           现在「聊天」等它出现（最多 3 眼、每眼隔 0.7 秒）；面板开出来以后 + 那一排也是异步长出来的，
           再隔 0.9 秒多认几眼。 */
      function 歇(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
      function 点加号(几眼) {
        var 眼数 = 几眼 || 2;
        function 试(n) {
          return inject(id, 开新对话Fn, { 做: '加号' }, 8000).then(function (b) {
            if (b && b.ok) return b;
            if (n + 1 >= 眼数) return b;
            return 歇(900).then(function () { return 试(n + 1); });
          });
        }
        return 试(0);
      }
      function 点聊天(几眼) {
        var 眼数 = 几眼 || 3;
        function 试(n) {
          return inject(id, 开新对话Fn, { 做: '聊天' }, 8000).then(function (a) {
            if (a && a.ok) return a;
            if (n + 1 >= 眼数) return a;
            return 歇(700).then(function () { return 试(n + 1); });
          });
        }
        return 试(0);
      }
      return 点加号(2).then(function (先) {
        if (先 && 先.ok) return { a: null, b: 先 };
        /* 面板没开（或 + 不在）：点一下顶栏那颗「聊天 / 打开聊天和旁聊」把它打开，再找 + */
        return 点聊天(3).then(function (a) {
          return 歇(800).then(function () { return a; });
        }).then(function (a) {
          return 点加号(3).then(function (b) {
            if (b && b.ok) return { a: a, b: b };
            /* 还是不在：再点一下顶栏（把上一次可能误关的面板重新打开），最后再找一次 + */
            return 点聊天(2).then(function (a2) {
              return 歇(800).then(function () { return a2; });
            }).then(function (a2) {
              return 点加号(3).then(function (b2) { return { a: a2 || a, b: b2 || b }; });
            });
          });
        });
      }).then(function (r0) {
        var a = r0.a, b = r0.b;
        /* 两颗压根没点着就别等地址变（等也等不出什么，白搭 4 秒）：数一眼把当下的地址和条数带回去就够了 */
        if (!(b && b.ok)) return 数一眼().then(function (c) { return 交(a, b, c); });
        return 等新线程(0).then(function (c) { return 交(a, b, c); });
      });
    });
  }

  /* 把这一页带回新对话那一页（https://muse.ai/）并等到那枚写词的框能用。
     加载会让脚本上下文被拆掉 —— 那一枪的"报错"当成功处理（导航本来就把它拆了），
     真正的凭据是后面那一眼一眼的 probe：地址在 muse.ai/ 上、框在、才算这一页能用。
     ⚠ __错（那一页还没挂着 / 那一枪没回）不立刻判死：他刚点「展开」时那扇页正在加载，
        这一头要一眼一眼等到 25 秒再说，最后那一眼看见什么全带进现场。 */
  function 到新对话(id) {
    var t0 = Date.now();
    var 导过 = false, 见过框 = false, 重载过 = false, 重载 = '没走过（框那一排是干净的，不用冲）';
    var 条前 = -1, 框前 = -1, 开过 = false, 开况 = null;
    /* 框那一排还挂着上一单的附件 → 主进程重载那一页一次把它冲掉。
       ⚠ 走主进程那条通道（跟交文件、贴图同一个路子），**不往页里注一段 location.reload()**：
          那段注进页面的代码在自测里会在**自己这一页**真刷新，整条自测当场没了。
       ⚠ 旧对话不靠这条路（重载冲不掉服务端那条会话），走上面 开一条 点它自己那两颗钮。 */
    function 清框(几个附件) {
      重载过 = true;
      var api = AC.desktopApi();
      if (!api || !api.reloadAccountPage) { 重载 = '这个桌面版没有重载那一页的通道（没清附件，照旧发）'; return; }
      重载 = '发了（冲那 ' + 几个附件 + ' 个附件）';
      try { api.reloadAccountPage(id); } catch (e) { 重载 = '没发出去：' + String((e && e.message) || e); }
      见过框 = false;   /* 重载之后那一页要重新连两眼才算能用（见下面那条 11:36 的规矩） */
    }
    function 一眼() {
      return inject(id, probeFn, undefined, 8000).then(function (p) {
        if (p && p.__桥) return { 桥断: true, p: p };
        var u = String((p && p.url) || '');
        var 在家 = /^https:\/\/muse\.ai\/(index\.html)?(\?|#|$)/i.test(u);
        /* `/thread/new` 就是那条新对话那一页（他 15:3x 导的「Muse页面结构-3」：地址 /thread/new、文本块 0 条、
           写词的框还在）—— 它跟根路径一样"能用"，但**不能**被下面那条"回根路径"的退路顶掉，
           否则我们刚开出来的新对话会被导航回那条主聊天。 */
        var 在新页 = 是空对话(u);
        var 能用 = 在家 || 在新页;
        var 框里 = (p && p.框内) ? ((p.框内.图 || 0) + (p.框内.影 || 0)) : 0;
        var 条数 = (p && typeof p.条数 === 'number') ? p.条数 : -1;
        /* 框那一排挂着上一单的附件 → 主进程重载那一页一次把它冲掉（这一条跟"开没开新对话"无关）。
           ⚠ 走主进程那条通道（跟交文件、贴图同一个路子），**不往页里注一段 location.reload()**：
              那段注进页面的代码在自测里会在**自己这一页**真刷新，整条自测当场没了。 */
        if (能用 && p && p.有框 && 框里 > 0 && !重载过) {
          条前 = 条数; 框前 = 框里;
          清框(框里);
          return { ok: false, p: p, 清框: true };
        }
        /* ⚠ 停在根路径**不等于**开了一条新对话（11-02 11:44 那份：进门挂着 19 段旧消息；
           15:24 那份更准：条数 7→0 我当成功报了，其实地址还停在根路径那条主聊天上）。
           所以**只要不在 /thread/new 上就点那两颗**（左上角「聊天」→「旁聊」右边那颗「新旁聊」），
           点完等地址走到 /thread/new、条数掉到 0 —— 每一单都开一条新的，不拿"页上正好空着"糊过去。 */
        if (能用 && p && p.有框 && 见过框 && !在新页 && !开过) {
          开过 = true; 条前 = 条数;
          return 开一条(id, p).then(function (r) { 开况 = r; return { ok: false, p: p, 开了: r }; });
        }
        if (能用 && p && p.有框 && 见过框) {
          /* ⚠ 要连着两眼都说"框在"才算这一页能用：他 11-01 11:36 那一单就是栽在头一眼看见框就动手 ——
             那一页才开 2.9 秒，框挂出来了但 Muse 自己那份回车处理还没装上，字写进去了、回车按了，
             什么都没发生（`清空:false`），老代码却把"页面随后长出的家具"当成提交成功。 */
          return { ok: true, p: p, 等了ms: Date.now() - t0, 眼: 2, 重载: 重载,
            进门条数: 条前, 进门框内: 框前, 重载后条数: 条数, 开新对话: 开况 };
        }
        if (能用 && p && p.有框) {
          见过框 = true;
          return { ok: false, p: p, 等第二眼: true };
        }
        if (!导过 && p && !p.__错) {
          导过 = true;
          inject(id, function (h) { try { window.location.href = h; } catch (e) { void e; } return 1; }, MUSE_HOME, 6000);
        }
        return { ok: false, p: p };
      });
    }
    function 轮(n) {
      return 一眼().then(function (r) {
        if (r.桥断) return r;
        if (r.ok) return r;
        /* 封顶 25 秒；**已经点过那两颗开新对话的那一眼再多给 15 秒**：
           开一条自己最长按 15 秒算（等面板 0.8 + 等条数掉到 0 封顶 7 + 三往返），它是嵌在一眼里面跑的，
           这一眼回来时可能已经压过 25 秒 —— 刚把旧对话清干净却被判"没回到新对话那一页"，整单白丢。
           （chainMs 里那一项就是 25000 + 15000，跟这里同一份账。） */
        var 封顶 = 开过 ? 40000 : 25000;
        if (Date.now() - t0 > 封顶) {
          return { ok: false, 断在: '那一页 ' + Math.round(封顶 / 1000) + ' 秒里没回到新对话那一页',
            等了ms: Date.now() - t0,
            最后看见: r.p || null, 导过一次: 导过 };
        }
        return new Promise(function (res) { setTimeout(function () { res(轮(n + 1)); }, n < 4 ? 400 : 900); });
      });
    }
    /* 排队期间别的组可能把这一账号的页换走（2026-11-09 图片400：轮到时 4 扇活页里没有它，空等 40 秒）。
       轮到自己、真正要开新对话之前再确认一次页；不在就当场重开并等，还开不出来就点名。 */
    function 确认页() {
      var P = AC.Pool;
      if (!P || !P.pageReady) return Promise.resolve(null);
      var r = null;
      try { r = P.pageReady(id); } catch (e) { r = null; }
      if (r && r.ok) return Promise.resolve(null);
      var 等 = P.waitReady ? P.waitReady(id, 25000) : Promise.resolve({ ok: false, 断因: '没有可用的挂页通道' });
      return Promise.resolve(等).then(function (w) {
        if (w && w.ok) {
          try { if (P.ensurePage) P.ensurePage(id); } catch (e) { void e; }
          return null;
        }
        return { 断因: (w && w.断因) ||
          (w && w.有页 ? '那一扇停在 ' + (w.url || '（还没地址）') : '连一扇页都没挂上'),
          页: w || null };
      }, function () { return null; });
    }
    return 确认页().then(function (页坏) {
      if (页坏) return { ok: false, 页坏: true,
        断在: '这一单排到时它自己账号的页不在了（' + 页坏.断因 + '）',
        最后看见: 页坏.页 || null };
      t0 = Date.now();
      return 轮(0);
    });
  }

  /* 等结果的预算：图片比豆包那一档（240 秒）短一点，因为整单还要先花掉"到新对话 + 提交"那两截
     （面板的看门狗是 300 秒，这一条不能比它长 —— 图正好在看门狗之后回来只算"晚到"被丢掉，
     2026-10-20 他那几份现场全是这一条）。
     视频 **2026-11-12 从 600 秒提到 1200 秒（他点的）**：面板时长那一档现在给到 60 秒（#485），
     60 秒的片子出片时间不是 15 秒那一档的量级，10 分钟这一档太容易"等满没结果"而片子随后才到
     （那种只能算晚到被丢掉，是他最不能接受的一种）。⚠ 这是**按上限推的，不是实测**：他跑一单 60 秒的
     把实际耗时发我，再回来钉一个有依据的数。
     ⚠ 文本（反推那一段字）2026-11-09 23:44 现场从 150 秒提到 300 秒：那张 1823 字的回答在页面上
     已经长出来了，可它一直写到约 147 秒才停，12 眼安静（7.2 秒）差最后几秒没跑完，150 秒的预算先到点
     → 卡片一直卡在「回传」、对话里却明明有答案。文本不再按"比出图快"估，按长回答的实测留足。
     面板看门狗按 chainMs 自动跟着这一档走（见 AC.ai.watchMsFor），不会比这一单短。 */
  function waitBudget(kind) { return kind === 'video' ? 1200000 : kind === 'text' ? 300000 : 210000; }

  /* 收结果这一轮在页面上等多久：**最后一整眼也给满**。
     2026-11-08 22:03 那份现场：pump 按 `deadline - now` 只给了最后一眼 1222 毫秒，
     可结果气泡那一刻才挂出来（`页上blob` 只剩顶栏头像那一条）—— 那一眼等于没看。
     距截止不足一眼时也照一眼给；pump 门口已经挡掉"到点还开新一眼"的那种。 */
  function 收眼ms(距截止, 一眼) {
    var 剩 = 距截止 < 一眼 ? 一眼 : 距截止;
    return Math.max(1000, Math.min(一眼, 剩));
  }

  /* 最早一手（floorMs）：这一秒之前看见的东西一律不算成果。Muse 出图要十几秒、出片更久，
     而他这几份现场里"提交后一两秒就长出图"回回都不是成果（23:18 是顶栏头像动画、13:01 是
     Muse 换了地址重挂的旧对话图）—— 所以这一档宁可晚一手，也不要抢答。
     单独露出来是给自测用的：那两条 e2e 要按**同一档**把成果安排在这一手之后，不能自己猜一个数。 */
  function floorFor(kind) { return kind === 'video' ? 15000 : 10000; }

  /* 参考图先在本机重编码成 PNG 再交给主进程 —— 不这么做就传不上去：
     他 11-01 00:25 那份现场里两张参考图只进去一张，另一张报「这张图解不开（1196138 字节）」，
     那是主进程 nativeImage 的解码范围（PNG / JPEG）碰不到那张的格式（媒体库里存的是 WebP 那一类，
     方舟出的图就是 .webp）。渲染进程这边是 Chromium，什么格式都解得开，所以先在页面里画到 canvas
     再吐一份 PNG 出去，主进程拿到的就一定是它认得的字节。
     ⚠ 传进来的多半**不是** dataURL：面板那边给的是媒体库地址（`acmedia://…` 那一套，12:34 那份现场
     两张参考图各报一次「没重编码：不是 dataURL」就是这么露的）。所以先 fetch 取字节、再解码、再编码，
     dataURL 只是省掉 fetch 那一步。取不到字节 / 解不开才原样交出去，并在 没改 里说实话。
     PNG 太大（>12MB 字符串）就退一档 JPEG 质量 0.92 —— 剪贴板那份是位图，这一档看不出来差别。 */
  function 转PNG(src) {
    return new Promise(function (res) {
      var 临时址 = '';
      var 收 = function (r) {
        if (临时址) { try { URL.revokeObjectURL(临时址); } catch (e) { void e; } }
        res(r);
      };
      var 画出来 = function (im) {
        try {
          var cv = document.createElement('canvas');
          cv.width = im.naturalWidth || 1; cv.height = im.naturalHeight || 1;
          cv.getContext('2d').drawImage(im, 0, 0);
          var 出 = cv.toDataURL('image/png');
          var 型 = 'image/png';
          if (出.length > 12 * 1024 * 1024) { 出 = cv.toDataURL('image/jpeg', 0.92); 型 = 'image/jpeg'; }
          收({ src: 出, 型: 型, w: cv.width, h: cv.height });
        } catch (e) { 收({ src: src, 没改: '重编码失败：' + ((e && e.message) || e) }); }
      };
      var 拿图 = function (址) {
        var im = new Image();
        im.onload = function () { 画出来(im); };
        im.onerror = function () { 收({ src: src, 没改: '这一张在本机也解不开' }); };
        im.src = 址;
      };
      if (/^data:image\//i.test(String(src || ''))) { 拿图(src); return; }
      fetch(String(src || '')).then(function (r) { return r.blob(); }).then(function (b) {
        if (!b || !b.size) { 收({ src: src, 没改: '取回来的字节是空的' }); return; }
        try { 临时址 = URL.createObjectURL(b); } catch (e) { 拿图(src); return; }
        拿图(临时址);
      }, function (e) { 收({ src: src, 没改: '取不到字节：' + ((e && e.message) || e) }); });
    });
  }

  /* 参考图这一趟：点进那一枚框 → 交给这一页自己的文件框 → 再数一遍页上多出来几张。
     计数只用来**说实话**：主进程报成功而页上一张没多，就是它没收（跟豆包那条同一个口径）。
     ⚠ 2026-11-08 起自己这一条**不再写系统剪贴板**：以前是 clipboard + wc.paste()，那条会把图
        粘到"有焦点的那个窗口"上 —— 真机上参考图没进 Muse，画布上倒多出一个/被换掉一个图片节点
        （一张一张粘、节点就一张一张换，最后停在最后那张）。现在走主进程 CDP 的
        DOM.setFileInputFiles（跟参考视频同一条已经在用的路）：真文件、受信任、不要焦点、不碰剪贴板。
     计数到"页面上比交之前多出该出的那几张"为止，最多 10 秒；中途连着两秒不再涨才算它到这儿了。 */
  function 贴参考图(id, refs) {
    var api = AC.desktopApi();
    if (!api || (!api.fileToAccountPage && !api.pasteImageToAccount)) {
      return Promise.resolve({ want: refs.length, ok: 0,
        errs: ['这个桌面版还没有"把图交给那一页"的通道：把窗口整个关掉重开一次就有了'] });
    }
    return inject(id, focusBoxFn, undefined, 8000).then(function (f) {
      return inject(id, refsFn, undefined, 8000).then(function (before) {
        var ok = 0, errs = [];
        /* 一手交齐（那一枚文件框是多选的，Muse 自己会一张一张传）；老桌面版没有 fileToAccountPage
           才退回"一张一张写剪贴板 + 代打粘贴"那条老路 */
        var 交图;
        /* 交文件之前先把本单账号钉回去：主进程那枚钉号可能正指着豆包那一页，否则按分区找不到这一页 */
        if (AC.Pool && AC.Pool.pin) { try { AC.Pool.pin(id); } catch (e) { void e; } }
        if (api.fileToAccountPage) {
          交图 = Promise.resolve(api.fileToAccountPage(id, refs.slice(), 配方().文件框)).then(function (r) {
            if (r && r.ok) ok = (r.几件 || refs.length);
            else errs.push(String((r && r.error) || '没返回'));
          }, function (e) { errs.push(String((e && e.message) || e)); });
        } else {
          交图 = (function next(i) {
            if (i >= refs.length) return Promise.resolve(null);
            return 转PNG(refs[i]).then(function (改) {
              if (改 && 改.没改) errs.push('第 ' + (i + 1) + ' 张没重编码：' + 改.没改);
              return Promise.resolve(api.pasteImageToAccount(id, (改 && 改.src) || refs[i]));
            }).then(function (r) {
              if (r && r.ok) ok++; else errs.push(String((r && r.error) || '没返回'));
            }, function (e) { errs.push(String((e && e.message) || e)); }).then(function () {
              return refs.length - i > 1 ? new Promise(function (d) { setTimeout(d, 1200); }) : null;
            }).then(function () { return next(i + 1); });
          })(0);
        }
        return 交图.then(function () {
          /* 交完不算一眼就完事：Muse 要把图传完才认这些参考图（豆包那条同一坑），
             所以一眼一眼数到"页面上比交之前多出该出的那几张"为止，最多 10 秒；
             等满也没多出 = 它没收这些图，照实报（这一单还是照发，缺的点名给他看）。 */
          var 底 = (before && before.图) || 0, 该出 = refs.length, t1 = Date.now();
          var 上一数 = -1, 连停 = 0;
          function 数一眼() {
            return inject(id, refsFn, undefined, 8000).then(function (got) {
              var 多 = got && got.图 != null ? got.图 - 底 : 0;
              连停 = 多 === 上一数 ? 连停 + 1 : 0;
              上一数 = 多;
              if (多 >= 该出 || (连停 >= 4 && Date.now() - t1 > 2000) || Date.now() - t1 > 10000) return got;
              return new Promise(function (d) { setTimeout(function () { d(数一眼()); }, 500); });
            });
          }
          return 数一眼().then(function (got) {
            var 多 = got && got.图 != null ? got.图 - 底 : null;
            /* `ok` 这一格面板拿去拼那句「要传 N 张、只粘上 M 张」，所以它必须是**页面上真认了几张**，
               不是主进程报了几次成功 —— 主进程那份单独记在 主进程报成功 里（Muse 那一页要是没有
               图片粘贴这一手，clipboard 一样"成功"，卡片上却什么参考图都没有，那种不能算传上去了）。 */
            return { want: refs.length, ok: 多 == null ? ok : Math.min(ok, Math.max(0, 多)),
              主进程报成功: ok,
              errs: errs.slice(0, 3).concat(多 != null && 多 < ok
                ? ['主进程交了 ' + ok + ' 张，那一页只收下 ' + 多 + ' 张（那一页不吃粘贴 / 它的文件框没收这类图）'] : []),
              进去: 多,
              页上几张: got ? got.图 : null, 粘之前几张: 底, 等了ms: Date.now() - t1,
              /* 粘完之后这一页上已有的全部图地址：run 那一步把它并进"底子"，
                 等成果那一段才不会再把这些参考图当成果捞回卡片上 */
              址: (got && got.址) || [], 文件框: (got && got.文件框) || null,
              落点: got ? '活动=' + got.活动 + ' 焦点=' + got.焦点 + ' 框在=' + got.框在 + ' 框里几个字=' + got.框里几个字 : null,
              先点了框: !!(f && f.ok) };
          });
        });
      });
    });
  }

  /* 参考视频这一趟（#338，他 22:48 那份现场里 Muse 自己说的：「视频本身不能直接当参考喂给生成工具…
     你发一段过来，我就按这个流程跑给你看」—— 我们以前只送首帧那一张静止图，它连画面之外的一切都看不到）。
     一件一件交给那一页自己的文件框（见上面 交一件：在盘上走主进程 CDP，只在内存里走页内 fetch），
     然后**一眼一眼数页上多出来几段**：图缩略也好、<video> 也好，它收下总要在框那一排挂点东西出来，
     所以两边都数、取大的那一个当"它认了几件"（顶栏那枚头像 <video> 混在页上，#326 栽过，所以只比差值不比绝对数）。
     ⚠ 这一段**不宣布成功**：`ok` 是页上真认下的件数；交失败或页上没多的那几件把各自的首帧放进 `退帧`，
        由 run 那一步当普通参考图补送（退路），缺几张照旧在气泡里点名（want/ok 那一合约不变）。
     ⚠ 交出去 ≠ 它传完了：11-01 23:32 那份现场就是**交完 178 毫秒按回车**，12.6MB 还在路上，
        Muse 回了一句「我又检查了一遍，还是没有收到任何视频」。所以这一趟要等（见上面 VIDEO_* 那三档）：
        页上挂出来的数够 + 过了 6 秒地板 + 连着三眼不再变才交回车，最多等 25 秒；等不到 = 它没收下 →
        照实点名并退回首帧。这一趟的封顶记在 chainMs 里，看门狗跟着它走。 */
  /* 一件参考视频交给那一页：
     · 在盘上（acmedia://…）→ 主进程走 CDP 的 DOM.setFileInputFiles（真文件、真事件，见 main.cjs 那条）
     · 只在内存（data:…）  → 页内那条 fetch 能用（data: 不受我们那道 acmedia CORS 闸管）
     ⚠ 两条都只报"交出去没有"，**收没收由页面上的变化说话**（下面 数一眼）。 */
  function 交一件(id, 件) {
    var api = AC.desktopApi();
    var 址 = String((件 && 件.址) || '');
    if (/^data:/i.test(址)) {
      return inject(id, 塞文件Fn, { 件: [{ 址: 址, 名: 件.名 }] }, 12000).then(function (r) {
        /* 那一页没回话 / 桥不在：把那句话原样带回去，别让"没交出去"看起来像"交了但页上没多" */
        if (r && (r.__桥 || r.__错)) return { ok: false, 挂上: 0, 每件: [], 名字: [件.名],
          断在: String(r.__桥 || r.__错) };
        return r;
      });
    }
    if (!api || !api.fileToAccountPage) {
      return Promise.resolve({ ok: false, 挂上: 0, 每件: [], 名字: [件.名],
        断在: '这个桌面版还没有"把文件交给那一页"那条通道：把窗口整个关掉重开一次就有了' });
    }
    /* 交文件之前先把本单账号钉回去：主进程那枚钉号可能正指着豆包那一页（混合渠道并发），
       否则 fileToAccountPage 按分区找不到这一页（跟 inject 每一枪重钉是同一句话）。 */
    if (AC.Pool && AC.Pool.pin) { try { AC.Pool.pin(id); } catch (e) { void e; } }
    return Promise.resolve(api.fileToAccountPage(id, 址, 配方().文件框)).then(function (r) {
      return { ok: !!(r && r.ok), 挂上: (r && r.ok) ? 1 : 0, 原来几件: 0, 几枚: (r && r.几枚) || 0,
        每件: (r && r.ok) ? [Math.round((r.bytes || 0) / 1024) + 'KB/盘上的文件'] : [],
        名字: [件.名], 断在: (r && r.ok) ? null : String((r && r.error) || '主进程没回话') };
    }, function (e) {
      return { ok: false, 挂上: 0, 每件: [], 名字: [件.名], 断在: String((e && e.message) || e) };
    });
  }

  function 贴参考视频(id, 件) {
    var t1 = Date.now();
    function 没成(e) {
      /* 视频节点的首帧是并行准备的（面板那份 帧等），整段一交就失败时等它一下再退，别退个空帧 */
      return Promise.all((件 || []).map(function (x) { return x.帧 || (x.帧等 ? x.帧等 : ''); })).then(function (帧们) {
        return { want: 件.length, ok: 0, 挂上: 0, 退帧: 帧们.filter(Boolean),
          errs: ['把视频交给那一页这一趟没走通：' + String((e && e.message) || e) +
            '（已退回去送它的首帧那张图）'], 址: [], 页上几段: null, 等了ms: Date.now() - t1 };
      });
    }
    return inject(id, refsFn, undefined, 8000).then(function (底) {
      var 底段 = (底 && 底.影) || 0, 底图 = (底 && 底.图) || 0;
      var 旧 = {};
      ((底 && 底.址) || []).concat((底 && 底.影址) || []).forEach(function (u) { 旧[u] = 1; });
      /* 这一趟封顶 = 一件交文件 12 秒 + 等它传完 VIDEO_SETTLE_MS：这一单后面还有写词、等回话两档，
         面板那句「正在生成中」放手的看门狗必须盖得住整条链（见下面 chainMs），不能在这一趟上无限等 */
      var 交的 = [], 每件 = [], 名字 = [], 挂上 = 0, 交失败 = [];
      function 一件一件交(i) {
        if (i >= 件.length) return Promise.resolve(null);
        return 交一件(id, 件[i]).then(function (r) {
          交的.push(r);
          if (r && r.ok) 挂上++; else 交失败.push((件[i].名 || '视频') + '：' + ((r && r.断在) || '没回话'));
          每件 = 每件.concat((r && r.每件) || []); 名字 = 名字.concat((r && r.名字) || []);
        }).then(function () { return 一件一件交(i + 1); });
      }
      var 上一多 = -1, 连停 = 0, 眼 = 0, 变到第几眼 = 0;
      function 数一眼() {
        return inject(id, refsFn, undefined, 8000).then(function (got) {
          var 多 = got ? Math.max((got.影 || 0) - 底段, (got.图 || 0) - 底图) : 0;
          眼++;
          连停 = 多 === 上一多 ? 连停 + 1 : 0;
          if (多 !== 上一多) 变到第几眼 = 眼;
          上一多 = 多;
          var 已等 = Date.now() - t1, 好 = 传完了(已等, 连停, 多, 挂上);
          /* 一件都没交成功就别再等了（没有东西要传，白等 6 秒） */
          if (好 || 已等 > VIDEO_SETTLE_MS || 挂上 === 0) return { got: got, 多: 多, 好: 好 };
          return new Promise(function (d) { setTimeout(function () { d(数一眼()); }, 600); });
        });
      }
      return 一件一件交(0).then(数一眼).then(function (r) {
        var got = r.got;
        var 多段 = got ? (got.影 || 0) - 底段 : 0;
        var 多图 = got ? (got.图 || 0) - 底图 : 0;
        var 认了 = r.好 ? Math.min(件.length, Math.max(0, 多段, 多图)) : 0;
        var 退帧 = [], 退帧等 = [], errs = 交失败.slice(0, 3);
        for (var i = 0; i < 件.length; i++) {
          /* 交失败的那几件（页里没这一通道 / 盘上没这段视频）+ 页上一段都没多的那几件 → 退回首帧。
             视频节点那份首帧是并行准备的（面板的 帧等），等到它再退，别退个空帧。 */
          var 交了 = 交的[i] && 交的[i].ok;
          if (!交了 || i >= 认了) {
            if (件[i].帧) 退帧.push(件[i].帧);
            else if (件[i].帧等) 退帧等.push(件[i].帧等.then(function (tf) { if (tf) 退帧.push(tf); }));
          }
        }
        if (挂上 > 0 && 认了 === 0) {
          errs.push('那一页没把视频收下：交出去 ' + 挂上 + ' 件、等满 ' + Math.round(VIDEO_SETTLE_MS / 1000) +
            ' 秒页上只多到 ' + Math.max(0, 多段, 多图) + ' 个（已退回去送它的首帧那张图。' +
            '那种 12MB 上下的文件它有可能传到一半就断，换小一点的一段再试）');
        } else if (认了 < 挂上) {
          errs.push('视频只认下 ' + 认了 + ' 段，交出去的 ' + 挂上 + ' 件里另外 ' +
            (挂上 - 认了) + ' 段退回去送了首帧那张图');
        }
        return Promise.all(退帧等).then(function () {
          return { want: 件.length, ok: 认了, 挂上: 挂上, 每件: 每件, 名字: 名字, 退帧: 退帧, errs: errs,
            页上几段: got ? got.影 : null, 塞之前几段: 底段, 页上几张: got ? got.图 : null, 塞之前几张: 底图,
            安静档: { 地板ms: VIDEO_FLOOR_MS, 连停眼: VIDEO_QUIET, 封顶ms: VIDEO_SETTLE_MS },
            数了几眼: 眼, 变到第几眼: 变到第几眼,
            址: (got ? ((got.影址 || []).concat(got.址 || [])).filter(function (u) { return !旧[u]; }) : []),
            等了ms: Date.now() - t1 };
        });
      });
    }, 没成).then(function (r) { return r; }, 没成);
  }

  /** 面板那颗「生成」走 Muse 这一条。返回值照豆包那一条的合约给（面板同一套代码收尾）：
      成功 {ok:true, srcs:[{src}], kind, 渠道名, countWant, waited, hit, 门牌}；
      失败 {ok:false, error, stage, 现场}。 */
  function run(prompt, g) {
    g = g || {};
    if (probing) {
      return Promise.resolve({ ok: false, stage: 'probe',
        error: 'Muse 并行探针正在跑（约 3~5 分钟，页面会自己切对话）：等它跑完再发这一单，别抢那一页' });
    }
    if (!prompt) return Promise.resolve({ ok: false, error: '提示词是空的', stage: 'prompt' });
    var kind = g.kind === 'video' ? 'video' : g.kind === 'text' ? 'text' : 'image';
    var id = g.acc;
    if (!id) return Promise.resolve({ ok: false, error: 'Muse 这一条没拿到是哪一张卡（账号 id 空的）', stage: 'account' });
    /* 文本单（反推那一段字）11-01 21:3x 起接上了：靠的是页面自己给的消息标签 —— 聊天流里每一条的
       textContent 以「助手消息：」/「用户消息：」开头（他那份「文本块」导出里 19 条全是这个前缀），
       所以不用猜 class、也不会把右边会话栏的标题当回答（豆包那条 #301/#302/#303 三连跪就是这条路）。
       认哪一条是这一单的新回答 + 什么时候算打完，见 waitTextFn。 */
    /* 右键「回传图片/回传视频」那一趟（g.recover）接在**下面**（要用到 steps / 记 / tell 这几样，
       它们还没搭好）：合约是"不重写、不重发、不重开对话 —— 就去这一单记下的那条 Muse 对话，
       把已经挂在上面的成果读回卡片"。 */
    var steps = [];
    function 记(name, info) { steps.push({ 步: name, 多久ms: info && info.等了ms == null ? null : (info.等了ms),
      从点开卡ms: Date.now() - t0, 细: info || null }); }
    var t0 = Date.now();
    var tell = typeof g.onQueue === 'function' ? function (n) { try { g.onQueue(n); } catch (e) { void e; } } : function () { };
    /* B 批量：提交这一半把"这一次交到哪条对话、进门底子、参考图账"存在这儿，收结果那一半要按它切回去。 */
    var 交 = { sub: null, base: [], 参: null, 参指纹: [], url: '', 门牌: '' };

    /* **门牌补记**：Muse 提交那一刻地址常常还没换成 `/thread/<uuid>`（11-01 那份现场：提交成功、框也空了，
       url 仍写着 `https://muse.ai/`），而"回传失败了、选中卡片按 W 定位到那条对话"要的正是这一截号 ——
       所以**往后再每一页认出号都补记一次**，等结果失败那一路也算（那种单子最要按 W）。
       `/thread/new` 是"还没提交的空对话"，不当门牌交出去。 */
    var 门牌交过 = false;
    function 交门牌(r) {
      if (门牌交过 || !r || !r.门牌 || r.门牌 === 'new' || typeof g.onChat !== 'function') return;
      if (!tid(String(r.url || ''))) return;
      门牌交过 = true;
      try { g.onChat(r.url); } catch (e) { void e; }
    }

    /* ---------------- 右键「回传图片 / 回传视频」：**不重写、不重发、不重开对话** ----------------
       他 2026-11-03 要的就是这一档 —— 自动回传没成的时候，选中卡片按 W 能跳到那条对话，
       也得能就地把它捞回来，不然他看着 Muse 那边明明出好了、卡片却空着。两条腿：
       ① 先去卡上记的那条对话（`jumpToChat`；门牌是 提交 / 等回话 / 等结果 三眼里补记下来的那个）；
       ② 在那一页上**只取排到我们那句词之后**的那些媒体（waitFn 的 `捞` 那一档），把字节读回来交卡片。
       ⚠ 绝不发第二句提示词 —— 那不算回传，是再占一次他的额度；
       ⚠ 卡上没门牌（这版之前发出去的旧卡）就一枪都不发、照实说，宁可不办也不拿"重新生成"冒充。 */
    if (g.recover) {
      var 门牌R = tid(g.chat);
      if (!门牌R || 门牌R === 'new') {
        return Promise.resolve({ ok: false, stage: 'museRecover',
          error: '这一张卡上没记下它当初落在 Muse 哪条对话（这一版才开始记门牌，那张卡多半是更早发出去的）—— ' +
            '我不知道去哪一条取，所以这一枪没发；要重新拿一张就在面板上点「生成」（那会新开一条对话、再占一次它的额度）' });
      }
      var 预算 = g.waitMs || 40000;
      return 排队({ __recover: true, run: function () {
        return jumpToChat(id, g.chat).then(function (跳) {
          记('跳到那条对话', { 等了ms: 跳 && 跳.等了ms, 停在: 跳 && 跳.停在, 靠: 跳 && 跳.靠 });
          if (跳 && 跳.桥断) return { ok: false, stage: 'window', error: String(跳.how || '读不到那一页'), 步点: steps };
          if (!跳 || !跳.ok) return { ok: false, stage: 'window',
            error: '跳不到这一单当初那条 Muse 对话：' + ((跳 && 跳.how) || '那一页没回话'),
            现场: { 跳转: 跳 }, 步点: steps };
          return inject(id, waitFn, { baseline: [], video: kind === 'video', count: 1,
            ms: 预算, floorMs: 0, 捞: true, 我方: prompt, 参考指纹: [] }, 预算 + 15000).then(function (w) {
            var c = w;
            if (c.__桥 || c.__错) {
              return { ok: false, stage: 'inject', error: 'Muse 那一页这一眼没回话：' + (c.__错 || c.__桥), 步点: steps };
            }
            记('捞成果', c);
            if (!c.ok || !(c.items || []).length) {
              return { ok: false, stage: 'wait', error: c.断在 || '那条对话上没有这一单的成果',
                等了ms: c.等了ms, 门牌: c.门牌 || '', url: c.url || '',
                现场: { 捞: c }, 步点: steps, 渠道名: 'Muse' };
            }
            var srcs = c.items.map(function (o) {
              return { src: o.src, video: o.kind === 'video' || undefined, temp: false,
                原始blob: o.url, w: o.w, h: o.h, 字节: o.size, 类型: o.类型 || '' };
            });
            AC.museWeb.last = { at: new Date().toISOString(), 门牌: c.门牌, url: c.url, 几条: srcs.length,
              判据: c.判据, 捞: true, 锚见过: c.锚见过, 页上看到: c.页上看到 };
            AC.museWeb.lastSteps = steps;
            return { ok: true, kind: kind, srcs: srcs, imgs: srcs.length, waited: c.等了ms,
              hit: '手工回传（去那条对话取的）', 门牌: c.门牌, url: c.url, 渠道名: 'Muse', countWant: 1,
              页上看到: c.页上看到, 读字节失败: c.errs || null, 步点: steps };
          });
        });
      }}, tell);
    }

    function 提交一单() {
      /* 审计⑦（G4 之二）：轮到这一单了，先看面板还认不认它。
         `g.alive` 是面板那张票据闸（他点了「取消等待」、看门狗超时放开、或又按了一次发送把票换掉，
         它就成了 false）。旧写法全文不看它 —— 于是这一单照样提交、照样占一次 Muse 的额度，
         回来的成果又被面板那道闸当"晚到"丢掉：两头空，额度白花。
         ⚠ 这一道必须排在**轮到自己**这一刻，不能排在交单时：排队期间才被放开的那几单才是大头。 */
      if (g.alive && g.alive() === false) {
        记('这一单面板已经不等了（没提交，不占额度）', { 从点开卡ms: Date.now() - t0 });
        return Promise.resolve({ ok: false, stage: 'abandoned', 步点: steps,
          error: '这一单在 Muse 队列里排到自己时，面板已经不等它了（你取消过、或者超时放开过、或者又按了一次发送）：' +
            '所以这一发**没有提交**，不占它的额度 —— 要出图就再按一次发送' });
      }
      return 到新对话(id).then(function (home) {
        if (home.桥断) {
          return { ok: false, stage: 'window', error: (home.p && home.p.__桥) || '读不到 Muse 登录窗口',
            步点: steps };
        }
        if (!home.ok) {
          return { ok: false, stage: 'window', error: 'Muse 那一页没能开到新对话那一页（' + (home.断在 || '不知道哪一步') +
            '）：软件发单前已经自己把这张卡的页面挂出来试过了，还是没开成 —— 你在左边「Muse」那一页再点一下这张卡' +
            '（那颗写着「收纳」就是还没挂）、等它把页面加载出来，再按一次发送',
            现场: { 到新对话: home }, 步点: steps };
        }
        /* ⚠ **没开出一条新对话就绝不提交**（#497 起单张也一样，不再只给批量用）。
           2026-11-08 01:08 现场：`开新对话.ok:false`（+ 没找到）、地址还是 `https://muse.ai/`、页上还挂着 6 段旧消息；
           旧写法只看"根路径也能写词"就往下提交，提示词进了那条主聊天，永远没有 `/thread/<号>`，收结果时判"提交后
           没拿到对话号"——他看到的是一张卡凭空失败，其实根本没开新对话。宁可这一单不提交、照实点名，也不混进旧对话。
           单张以前不拦（守在这一页还能就地看一眼），现在单张也交完就走、要靠门牌切回来，所以这一道必须一起生效。 */
        var 开 = home.开新对话;
        var 新址 = String(home.址后 || '');
        var 真空 = 是空对话(新址) && home.条数后 === 0;
        if (开 && 开.ok === false && !真空) {
          return { ok: false, stage: 'newChat', 步点: steps,
            error: 'Muse 没开出一条新对话（' + (开.靠 || '不知道哪一步') + '；页面停在 ' +
              (新址 || '没回话') + '、还挂着 ' + (home.条数后 == null ? '?' : home.条数后) +
              ' 段旧消息）：这一单**没有提交**，免得把提示词混进旧对话；先点开一次 Muse 页、确认「聊天 → 旁聊 +」能点开，再重试',
            现场: { 到新对话: home } };
        }
        记('到新对话', home);
        /* 重载之后输入框那一排还挂着东西 = 这一单会跟它们一起发出去（Muse 回的就是那些东西的分析）。
           不拦单（他要的是点了就出结果），但要点名、要在现场留数（见 框内料 那段）。 */
        var 残留 = (home.p && home.p.框内) ? ((home.p.框内.图 || 0) + (home.p.框内.影 || 0)) : 0;
        var base = home.p.底子 || [];
        var 参 = null;
        /* 参考图（用户 2026-10-31 23:5x 点名：连了参考图，Muse 那一条却没把它们传上去）。
           顺序照豆包那条的规矩：**先送图、再写词、再回车** —— 写词那一步是整段换框里那段字，
           图挂在框外那一排，反过来排有抹图的风险（豆包 2026-10-22 18:2x 那份现场就是那个形状）。
           不拦单：传没传进去由页面上"多出来几张"说话，缺几张在气泡里点名。 */
        var 那几张 = (g.refs && g.refs.length) ? g.refs : [];
        /* 参考视频（#338，他点的第 2 种）：文本卡 / Muse 视频单连进来的视频**整段交给那一页的文件框**，
           不再只送首帧 —— 面板把 参考视频 单独交过来（每项 {址, 名, 帧}），首帧留作退路。
           ⚠ 视频单这一档 2026-11-09 才接上：以前 genPanel 的参考过滤会把视频节点的视频卡整条丢掉。
           豆包那一条仍只给文本卡带整段（豆包上传框不收 mp4，见 #377）。 */
        var 视件 = ((kind === 'text' || kind === 'video') && g.参考视频 && g.参考视频.length) ? g.参考视频 : [];
        var 视况 = null;
        var 参指纹 = [];
        /* ⚠ 「这一页进门挂着什么」这一本账**跟参考图无关**，所以在这里就先落一次：
           没有参考图的一单（图片单直接发、文本单只交整段视频）旧写法根本不会构造 参，
           那两句最该点名的话就永远没机会说出口（11-02 自测那条红就是这么抓出来的）。 */
        var 单料 = { 框内残留: 残留, 清框: (home.重载 || ''),
          进门条数: home.进门条数 == null ? -1 : home.进门条数,
          重载后条数: home.重载后条数 == null ? -1 : home.重载后条数,
          重载: home.重载 || '', 开新对话: home.开新对话 || null };
        var 单提醒 = [];
        if (残留 > 0) {
          单提醒.push('那一页的输入框里还挂着上一单留下的 ' + 残留 + ' 个附件（冲那一下的结果：' +
            (home.重载 || '没走过') + '）：这一单是跟它们一起发出去的，Muse 回的可能不是这次交的东西');
        }
        /* 开新对话那一趟的账（他 11-02 12:4x 指的路径：左上角「聊天」→「旁聊」右边那颗「新旁聊」）：
           没走到 /thread/new = 这一单还是交在原来那条对话里 —— 点名，但不拦单 */
        var 开 = home.开新对话;
        if (开 && 开.ok === false) {
          单提醒.push('那一页没开出一条新对话（' + (开.靠 || '不知道哪一步') +
            ((开.条数后 || 0) > 0 ? '，页上还挂着 ' + 开.条数后 + ' 段旧消息' : '') + '）：它答的可能还是上一条会话里的东西');
        }
        /* 进门挂着几条旧消息 / 重载之后还剩几条（11-02 11:44 那份：进门 19 段、重载没清掉 →
           Muse 的上下文里还是昨天那条视频，回的内容跟这次交的文件无关） */
        if (单料.进门条数 > 0 && 单料.重载后条数 > 0) {
          单提醒.push('那一页重载完还挂着 ' + 单料.重载后条数 +
            ' 段旧对话（上一单的内容还在它的上下文里）：这一单答的可能还是旧那条，不是这次交的文件');
        }
        if (单提醒.length) 参 = { want: 0, ok: 0, errs: 单提醒.slice(), 址: [] };
        function 送完图报(p) {
          参 = p || 参 || { want: 0, ok: 0, errs: [], 址: [] };
          /* 进门那一本账排在前面：它说的是"这一单发出去时那一页本来就有东西"，比参考图没粘上更要命 */
          参.errs = 单提醒.concat((参.errs || []).filter(function (x) { return 单提醒.indexOf(x) < 0; }));
          if (视况) {
            /* 合进同一份 want/ok：面板那句「参考图（要传 N 张，只粘上 M 张）」不用分叉就盖得住视频 */
            参.want += 视况.want; 参.ok += 视况.ok;
            参.errs = (参.errs || []).concat(视况.errs || []);
            参.视频 = { want: 视况.want, ok: 视况.ok, 挂上: 视况.挂上, 每件: 视况.每件, 名字: 视况.名字,
              退回首帧几件: (视况.退帧 || []).length, 页上几段: 视况.页上几段, 塞之前几段: 视况.塞之前几段,
              页上几张: 视况.页上几张, 塞之前几张: 视况.塞之前几张,
              数了几眼: 视况.数了几眼, 变到第几眼: 视况.变到第几眼, 安静档: 视况.安静档,
              等了ms: 视况.等了ms, errs: 视况.errs };
          }
          参.框内残留 = 单料.框内残留; 参.清框 = 单料.清框;
          参.进门条数 = 单料.进门条数; 参.重载后条数 = 单料.重载后条数; 参.重载 = 单料.重载;
          参.开新对话 = 单料.开新对话;
          记('参考图', 参);
          /* ⚠ 底子要**并上刚粘的那几张**：从现在起它们也算"提交前这一页就有的东西"。
             不并的话等结果那一段会把参考图当成果捞回卡片上 —— 豆包那条 #272 报的就是这一类病
             （参考图缩略图的真像素跟成果一样大，只有"提交前抄的底子"分得开它俩）。 */
          if (参 && 参.址 && 参.址.length) base = base.concat(参.址);
          /* 再算一份**内容指纹**交下去（见 指纹URL 那段）：光靠地址那一条闸护不住这一单 ——
             Muse 提交完会把参考图换一个新的 blob 地址重挂一遍，新地址当然不在底子里，
             12:34 那份现场回卡片的就是第二张参考图。这一份是本机算的（拿我们送出去的那几张字节），
             等结果那一段还会拿"进门那一刻页上挂着的图"补一份，两份一起当"这不是成果"的凭据。 */
          return Promise.all(那几张.map(function (s) { return 指纹URL(s); })).then(function (指) {
            参指纹 = 指.filter(Boolean);
            if (参) 参.指纹几条 = 参指纹.length;   /* 现场里要看得见：这几张的指纹到底算出来没有 */
          }, function () { 参指纹 = []; });
        }
        var 先送图 = (视件.length
          ? 贴参考视频(id, 视件).then(function (v) {
              视况 = v; 记('参考视频', v);
              /* 那一页没认下的那几件 → 各自的首帧当普通参考图补送（退路） */
              那几张 = 那几张.concat((v && v.退帧) || []);
              if (v && v.址 && v.址.length) base = base.concat(v.址);
            })
          : Promise.resolve(null))
          .then(function () {
            if (那几张.length) return 贴参考图(id, 那几张).then(送完图报);
            /* 这一单只交了整段视频：那一趟的账也要记（want/ok 合进 参，面板那句点名盖得住）；
               两样都没有就一步都不记 —— 别给"没参考图的一单"凭空多一条 参考图=0 的步点 */
            if (视况) return 送完图报(null);
            return null;
          });
        return 先送图.then(function () {
          return inject(id, submitFn, { prompt: prompt, baseline: base, ms: 12000 }, 20000);
        }).then(function (s) {
          var sub = s;   /* inject 已经把信封拆过了（见上面 inject 那段） */
          if (sub.__桥 || sub.__错) {
            return { ok: false, stage: 'inject', error: 'Muse 那一页没回话：' + (sub.__错 || sub.__桥),
              步点: steps };
          }
          if (!sub.ok) {
            return { ok: false, stage: 'send', error: (sub.断在 || '没提交上去') +
              '（这一条不改 Muse 页面上的任何东西，也不替它绕限制：那一页长成什么样我们就怎么按）',
              现场: { 提交: sub }, 步点: steps, pasted: 参 };
          }
          记('提交', sub);
          AC.museWeb.lastChat = { ok: true, how: sub.怎么送的, url: sub.url, 门牌: sub.门牌, 写了几个字: sub.写了几个字 };
          交门牌(sub);
          /* 字已经在那一页里交出去了：**不管单张还是批量**都回一声 —— 面板拿它放「打字位」
             （混编组时豆包那一单要等这一页打完才搬页，见 genPanel 的拿打字位；不放的话，
             后挂的页会把这一页挤出屏幕外，正在打的那张就把字丢在框里）。
             "收不收回那一扇"由面板决定：后面还有 Muse 单排队要打字就不收（收了下一单打不进字），
             队列空了才收 —— #497 起单张也走这一条，判据从 `asGroup` 换成 `AC.museWeb.还要交字()`。 */
          if (typeof g.onSubmitted === 'function') { try { g.onSubmitted(); } catch (e) { void e; } }
          /* 提交成功：先拿到这条对话的门牌（交完就要把这一页让给下一单，之后靠它切回来收）。
             ⚠ 门牌是**后一步才问到的**（提交那一刻地址常常还是根路径）；激活必须把问到的那一份写进去，
                不能再拿 `sub.url` 盖回来 —— 2026-11-07 真机 15:39 那份就是这里被盖回 `https://muse.ai/`，
                轮着收的时候 `jumpToChat` 说“没记下对话号”，整组回传失败（现场 51）。 */
          function 激活(址, 号) {
            var u = 址 || sub.url, m = 号 == null ? sub.门牌 : 号;
            交.sub = sub; 交.base = base; 交.参 = 参; 交.参指纹 = 参指纹;
            交.url = u; 交.门牌 = m;
            return { __activated: true, sub: sub, base: base, 参: 参, 参指纹: 参指纹,
              url: u, 门牌: m };
          }
          /** 等门牌那几眼拿到真号就激活；拿不到返回 null，交给下面决定“多等”还是“补一次回车”。 */
          function 收门牌(th, 哪一眼) {
            if (th && th.桥断) {
              return { ok: false, stage: 'thread', error: 'Muse 提交后读不到那一页：' + (th.桥 || ''), 步点: steps };
            }
            if (th && th.门牌 && th.门牌 !== 'new' && !!tid(th.url)) {
              记('拿到门牌' + (哪一眼 || ''), th);
              return 激活(th.url, th.门牌);
            }
            return null;
          }
          return 等门牌(id, 30000).then(function (th) {
            var 一 = 收门牌(th, '');
            if (一) return 一;
            /* 30 秒还没号：看页面是不是还停在「新对话 / 根路径」且字还在框里 ——
               那种形状多半是回车那一下没被 Muse 的 React 收下（提交函数自己只重打了 3 次）。
               补一次回车再等；如果框已经空了（其实送出去了，只是号还没换），就纯多等，绝不补发。 */
            return inject(id, probeFn, undefined, 8000).then(function (p) {
              if (p && p.__桥) {
                return { ok: false, stage: 'thread', error: 'Muse 提交后读不到那一页：' + p.__桥, 步点: steps };
              }
              var 字 = (p && p.框里几个字) || 0, 址 = String((p && p.url) || '');
              /* ⚠ `/thread/new` 依旧是"新对话空页"，**不是**真门牌：旧判据 `!/\/thread\/[^/?#]+/`
                 在它上面命中 → 明明字还在框里、页面根本没提交，也永远不会补那一次回车，
                 白白等满 30+20 秒才判死（2026-11-08 01:55 现场 `画面8` 就是这个形状）。 */
              var 现门 = tid(址);
              var 真号 = !!现门 && 现门 !== 'new';
              var 补 = 字 > 0 && !真号 && !(p && p.正在回复);
              if (!补) {
                return 等门牌(id, 20000).then(function (th2) {
                  var 二 = 收门牌(th2, '（多等）');
                  return 二 || { ok: false, stage: 'thread', 步点: steps,
                    error: 'Muse 提交后 30+20 秒都没拿到 /thread/<号>（还停在 ' + (址 || '没回话') +
                      '）：这条对话记不下来，后面切不回去收结果' };
                });
              }
              return inject(id, submitFn, { prompt: prompt, baseline: base, ms: 12000 }, 20000).then(function (s2) {
                if (!s2 || s2.__桥 || s2.__错 || !s2.ok) {
                  return { ok: false, stage: 'send', 步点: steps,
                    error: '门牌没出来、补一次回车也没成：' +
                      ((s2 && (s2.断在 || s2.__错 || s2.__桥)) || '那一页没回话') };
                }
                记('补一次回车', s2);
                return 等门牌(id, 20000).then(function (th3) {
                  var 三 = 收门牌(th3, '（补发后）');
                  return 三 || { ok: false, stage: 'thread', 步点: steps,
                    error: '补了一次回车，Muse 还是没出 /thread/<号>（还停在 ' + ((s2 && s2.url) || '没回话') + '）' };
                });
              });
            });
          });
        });
      });
    }

    /** 收结果。`ms` = 这一次愿意在页面上等多久；`捞` = true 是 B 批量轮着收（切回这条对话，
        只认我们那句词后面挂出来的东西）；false 是单张的老路（就守在这一页等）。
        返回 `{__retry:true,last:c}` = 这一眼还没有，批量调度器会换下一条、回头再来看。 */
    function 收一单(ms, 捞) {
      var 等预算 = ms;
      /** B：在当前页读其它已提交对话的完成标记（只读、不点）。读不到就返回 null，调度维持原来的轮询。 */
      function 读其它标记() {
        if (!捞 || active.length < 2) return Promise.resolve(null);
        var ids = active.map(function (j) { return j.门牌; }).filter(Boolean);
        if (!ids.length) return Promise.resolve(null);
        return inject(id, 标记Fn, { ids: ids }, 8000).then(function (m) {
          if (m && !m.__桥 && !m.__错 && m.标 && Object.keys(m.标).length) return m.标;
          return null;
        }, function () { return null; });
      }
      function 整页跳() {
        return jumpToChat(id, 交.url).then(function (j) {
          if (!j || !j.ok) {
            return { ok: false, stage: 'jumpBack',
              error: '切不回「' + (g.nodeName || '这一单') + '」那条对话：' + ((j && j.how) || '那一页没回话'),
              门牌: 交.门牌, url: 交.url };
          }
          return null;
        });
      }
      var 开收 = 捞
        ? inject(id, probeFn, undefined, 8000).then(function (p) {
            /* 这一页已经停在要收的那条对话上（上一眼刚看过、或者这就是唯一一单）→ 不用切 */
            if (p && !p.__桥 && !p.__错 && String(p.门牌 || '') === 交.门牌) return null;
            /* A：先试着在当前页点侧栏那条**精确带 /thread/号**的链接（页内路由，比整页重载快）；
               找不到 / 点了没换过去 → 回落整页跳，行为跟原来一样。 */
            var tA = Date.now();
            return inject(id, 切对话Fn, { 号: 交.门牌 }, 8000).then(function (c) {
              if (!c || !c.ok) {
                记('页内切对话没成，回落整页跳', { 靠: (c && c.靠) || '', 号: 交.门牌 });
                return 整页跳();
              }
              return 等这个门牌(id, 交.门牌, 4000).then(function (q) {
                if (q && q.ok) {
                  记('页内切对话', { 靠: c.靠, 等了ms: Date.now() - tA, 址: q.url });
                  return null;
                }
                记('页内切对话没换过去，回落整页跳', { 靠: '点了但地址没变', 址: (q && q.url) || '' });
                return 整页跳();
              });
            });
          })
        : Promise.resolve(null);
      return 开收.then(function (bad) {
        if (bad) return bad;
        /* 文本单：等的是"那一段字"，不是页面上长出来的 blob。
           交回来的是**这一单那一条回答里最大那一块**（Muse 先甩一句标题、正文随后；真正要用的那段
           装在带边框、右上角有下载/复制那颗的块里，前后是它自己的话 —— 他 11-02 01:47 圈的就是那块）。
           "哪一条算这一单"按**我们刚发出去那句词**当边界，锚每一眼重认（同一句话页上可能有好几条）。
           每段的字数/第几眼/小钮颗数一律写进现场。 */
        if (kind === 'text') {
          return inject(id, waitTextFn, { ms: 等预算, floorMs: 捞 ? 0 : 3000, 静眼: TEXT_SETTLE, 我方: prompt,
            早退ms: 捞 ? 3000 : 0, 松口: 捞 ? 1 : 0 }, 等预算 + 15000).then(function (t) {
            if (t.__桥 || t.__错) {
              return { ok: false, stage: 'inject', error: 'Muse 那一页等回话时没回话：' + (t.__错 || t.__桥),
                步点: steps };
            }
            记(捞 ? '轮着收：回到页面看回话' : '等回话', t);
            交门牌(t);   /* 提交那一刻地址常常还没换成 /thread/<uuid>：这一眼补上（按 W 就靠它） */
            if (!t.ok || !t.text) {
              /* 已经长出答案（哪怕还没安静满）→ 下一眼守在这条对话上（插回队头、一轮 12 秒），
                 不切走再回来重数 —— 他 11-10 00:5x 说的「页面要反推完了你还切页面」就是这一刀；
                 一段都没有 → 让给别的对话（页内已经 3 秒早退了）。 */
              if (捞) return { __retry: true, last: t, 守着: !!((t.每段 || []).length) };
              return { ok: false, stage: 'wait', error: t.断在 || 'Muse 没回出那段字',
                等了ms: t.等了ms, 现场: { 等回话: t }, 步点: steps, pasted: 交.参, 渠道名: 'Muse',
                读回答: { 几条助手段: t.几条助手段, 底子几条: t.底子几条, 每段: t.每段 || [],
                  锚: t.锚 || null, 剔掉在上面的: t.剔掉在上面的 || 0,
                  页上写着: t.页上写着 || null } };
            }
            AC.museWeb.last = { at: new Date().toISOString(), 门牌: t.门牌, url: t.url, 几条: 1,
              字数: t.字数, 判据: t.判据, 几条助手段: t.几条助手段, 底子几条: t.底子几条,
              锚: t.锚 || null, 剔掉在上面的: t.剔掉在上面的 || 0,
              取的是: t.取的是 || null, 整条几个字: t.整条几个字 || 0, 块几个字: t.块几个字 || 0,
              每段: t.每段 || [], 提交: 交.sub };
            AC.museWeb.lastSteps = steps;
            return { ok: true, kind: 'text', text: t.text, 字数: t.字数, waited: t.等了ms, hit: t.判据,
              门牌: t.门牌, url: t.url, 渠道名: 'Muse', countWant: 1, pasted: 交.参, 步点: steps,
              读回答: { 几条助手段: t.几条助手段, 底子几条: t.底子几条, 本单几段: (t.每段 || []).length,
                锚: t.锚 || null, 剔掉在上面的: t.剔掉在上面的 || 0,
                取的是: t.取的是 || null, 整条几个字: t.整条几个字 || 0, 块几个字: t.块几个字 || 0,
                判据: t.判据 || null, 写完钮: t.写完钮 || null, 眼: t.眼 == null ? null : t.眼,
                等了ms: t.等了ms == null ? null : t.等了ms,
                每段: t.每段 || [] } };
          });
        }
        /* 最早一手（见 floorFor 那段）+ 到点重抄底子（见 waitFn 里那段注释）；
           批量轮着收时用"捞"那一档：只认我们那句词后面挂出来的，且每眼看一小段就换下一条。 */
        var 收参 = 捞
          ? { baseline: [], video: kind === 'video', count: g.count || 1, ms: 等预算, floorMs: 0,
              捞: true, 我方: prompt, 参考指纹: 交.参指纹 }
          : { baseline: 交.base, video: kind === 'video', count: g.count || 1, ms: 等预算,
              floorMs: floorFor(kind), 参考指纹: 交.参指纹 };
        return inject(id, waitFn, 收参, 等预算 + 15000).then(function (c) {
          if (c.__桥 || c.__错) {
            return { ok: false, stage: 'inject', error: 'Muse 那一页等结果时没回话：' + (c.__错 || c.__桥),
              步点: steps };
          }
          记(捞 ? '轮着收：回到页面看成果' : '等结果', c);
          /* ⚠ 这一眼**尤其要补门牌**：他问的正是"回传失败了能不能按 W 定位到那条对话" ——
             提交那一刻地址常常还是根路径，等结果这一眼才是第一条报回 `/thread/<uuid>` 的，
             失败那一路（c.ok=false）也一样要补，那种单子最需要按 W 去看。 */
          交门牌(c);
          if (!c.ok) {
            if (捞) {
              /* `这一类几条` 是"我们那句词之后挂出来的、长得像成果的那几张"。
                 它 >0 就说明图已经出来了、只是还没读成/还没换好 PNG：这一眼别走，下一眼守着这页把它拿到。 */
              if ((c.这一类几条 || 0) > 0) return { __retry: true, last: c, 守着: true };
              /* 还没出图：顺手读一眼其它对话的完成标记，让已经好的那单下一眼插到前面
                 （读不到/没链接就返回 null，调度维持原来的 FIFO）。 */
              return 读其它标记().then(function (标) {
                return { __retry: true, last: c, 标记: 标 };
              });
            }
            return { ok: false, stage: 'wait', error: c.断在 || 'Muse 没出新图',
              等了ms: c.等了ms, 现场: { 等结果: c }, 步点: steps, pasted: 交.参,
              门牌: c.门牌 || '', url: c.url || '',
              hit: c.判据 || null, 轮跳: null };
          }
          var srcs = c.items.map(function (o) {
            return { src: o.src, video: o.kind === 'video' || undefined, temp: false,
              原始blob: o.url, w: o.w, h: o.h, 字节: o.size, 类型: o.类型 || '' };
          });
          AC.museWeb.last = { at: new Date().toISOString(), 门牌: c.门牌, url: c.url,
            几条: srcs.length, 页上看到: c.页上看到, 底子: 交.base.length, 判据: c.判据,
            换成PNG: c.换成PNG || 0, 没换成: c.没换成 || null,
            /* 参考图那一道内容闸的账（现场里看得见"挡了几张、最像到几成"，门槛定错就靠这两格） */
            挡掉的参考图: c.挡掉的参考图 || 0, 被内容挡住的: c.被内容挡住的 || null,
            本机算了几条参考指纹: 交.参指纹.length,
            errs: c.errs || null, 提交: 交.sub };
          AC.museWeb.lastSteps = steps;
          return { ok: true, kind: kind, srcs: srcs, imgs: srcs.length, waited: c.等了ms,
            hit: c.判据, 门牌: c.门牌, url: c.url, 渠道名: 'Muse', countWant: g.count || 1,
            换成PNG: c.换成PNG || 0, 没换成: c.没换成 || null,
            pasted: 交.参, 步点: steps, 页上看到: c.页上看到, 读字节失败: c.errs || null };
        });
      });
    }

    /* #497（2026-11-14 他点名）：**单张点发送也走 B** —— 交完就把这一页让给下一单，结果由 `active`
       那一排轮着收，谁先生成好谁先回卡片。以前这里按 `g.batch` 分两支，单张是 `__solo`
       （提交完守在这一页等完整轮预算），所以连续单发时第二张要等第一张生成完才轮到它提交。
       ⚠ 只剩右键「回传」那一趟还是整单跑（`__recover`：它不提交、只去那条对话捞，没有"让页"可言）。
       ⚠ 不用额外加"只有自己一单时别切页"那道闸：`收一单(ms, true)` 第一件事实测就是 probeFn 问一句
          "这一页是不是已经停在我要的那条对话"，是就不跳（刚交完字那一单必然还在自己那条上）。 */
    return 排队({ __batch: true, kind: kind, g: g, id: id,
      submit: 提交一单,
      collect: function (ms) { return 收一单(ms, true); } }, tell);
  }

  /** 按 W 用：把这一张 Muse 卡那一页开到这一单当初那条对话上（他 2026-11-03 点的这条：
      选一张 Muse 生成的卡按 W 跳不过去 —— 那条路的门牌只有豆包那种 `/chat/<号>` 被记下来了）。
      Muse 的门牌就写在地址里（`/thread/<uuid>`，见 到新对话 那一段的凭据），所以这一趟只做两件事：
      ① 让那一页去这个地址；② 回头问页自己"你停在哪个号"，号对上才算办成。
      ⚠ **不去点右边会话栏里那一条**：那些标题是 Muse 自己起的摘要名（豆包那边 #313 第四轮已经量过，
      照摘要标题认在他这批卡上永远走空），认不出就不该瞎点人家的页面。
      ⚠ 这是一次**整页导航**：那一账号此刻还有单子在等结果的话，那一单靠的就是这一页此刻挂着的 DOM，
      会被这一跳刷掉。要不要跳由调用方（genPanel.jumpToChat）先问 `AC.Pool.pageBusy` 决定并当场点明。 */
  function jumpToChat(id, url, ms) {
    var 号 = tid(url);
    if (!id) return Promise.resolve({ ok: false, how: '没拿到是哪一张 Muse 卡（账号 id 是空的）' });
    if (!号 || 号 === 'new') {
      return Promise.resolve({ ok: false, 没门牌: true,
        how: '这一单当初没记下 Muse 那条对话的号（这版才开始记；那张卡多半是老版本发出去的）' });
    }
    var 限 = ms || 12000, t0 = Date.now();
    function 数() { return inject(id, 开新对话Fn, { 做: '数一遍' }, 8000); }
    /* 还没跳之前先问一眼：本来就停在这条对话上就别刷页（刷一次 = 那一页的对话重新加载） */
    return 数().then(function (进) {
      if (进 && (进.__桥 || 进.__错)) return { ok: false, how: String(进.__桥 || 进.__错) };
      if (String((进 && 进.门牌) || '') === 号) {
        return { ok: true, 靠: '那一页本来就停在这条对话上（一个字没动）',
          停在: (进 && 进.址) || '', 条数: 进 && 进.条数, 等了ms: Date.now() - t0 };
      }
      /* ⚠ 导航那一枪**不等它回话**：`location.href` 一改，页里那个执行上下文就没了，那一枪多半永远
         不 resolve（等它就是白挨一次超时，还会被当成"那一页没接这一枪"）。发出去就转去盯地址。 */
      inject(id, function (o) { try { window.location.href = String((o && o.址) || ''); } catch (e) { return 0; } return 1; },
        { 址: url }, 6000);
      return 问().then(function (v) {
        var c = (v && v.r) || {};
        if (v && v.成) {
          return { ok: true, 靠: '页自己报回这条对话（门牌对上了）', 停在: c.址 || '', 条数: c.条数,
            等了ms: Date.now() - t0 };
        }
        return { ok: false, 停在: c.__错 ? '' : (c.址 || ''), 条数: c.条数, 侧栏: c.侧栏 || [],
          桥断: !!c.__桥, 等了ms: Date.now() - t0,
          how: c.__桥 ? String(c.__桥)
            : '导航发出去了，可那一页 ' + Math.round(限 / 1000) + ' 秒里' +
              (c.__错 ? '一直没回话（多半还在加载，等它出来再按一次 W）'
                : '停在「' + (c.址 || '没回话') + '」，没走到这条对话') };
      });
    });
    /* 一路问到门牌对上 / 问到封顶。换页那几眼回不来（__错）不算答案，接着问 ——
       只有"这个桌面版没这条通道"（__桥）那种才当场收尾。 */
    function 问() {
      return 数().then(function (c) {
        if (c && c.__桥) return { 停: true, r: c };
        if (c && String(c.门牌 || '') === 号) return { 成: true, r: c };
        if (Date.now() - t0 > 限) return { 停: true, r: c };
        return null;
      }).then(function (v) {
        return v || new Promise(function (r) { setTimeout(function () { r(问()); }, 500); });
      });
    }
  }

  /** B（2026-11-08）：只看侧栏里**带 `/thread/号` 那一行的完成标记**（Muse 现场里出现过「未读更新」）。
      纯读、不点；返回 `{有, 标: {号: {标记,字}}}`。没有带号的链接就返回 有:false，调用方维持原来的轮询。 */
  function 标记Fn(opt) {
    var ids = (opt && opt.ids) || [], out = {};
    var 门路 = (opt && opt.配方 && opt.配方.门牌路径 && opt.配方.门牌路径[0]) || '/thread/';
    function 号(s) { return tid(String(s || ''), 门路); }
    var 元素 = [].slice.call(document.querySelectorAll(
      'a[href],[role="link"],[data-href],[data-thread-id],[data-url]'));
    if (!元素.length) return { 有: false, 标: out };
    ids.forEach(function (id) {
      for (var i = 0; i < 元素.length; i++) {
        var e = 元素[i];
        var 对 = [e.getAttribute('href'), e.getAttribute('data-href'),
          e.getAttribute('data-thread-id'), e.getAttribute('data-url')].some(function (a) { return 号(a) === id; });
        if (!对) continue;
        var 排 = e.closest('li,[role="listitem"],[role="row"]') || e.parentElement || e;
        var 文 = String(排.textContent || '').replace(/\s+/g, ' ').trim() + ' ' +
          String(排.getAttribute('aria-label') || '') + ' ' + String(排.getAttribute('title') || '');
        var m = /未读更新|未读|新消息|已完成/.exec(文);
        if (m) out[id] = { 标记: m[0], 字: 文.slice(0, 100), 排: 排.tagName || '' };
        break;
      }
    });
    return { 有: true, 标: out };
  }

  /** A（2026-11-08）：页内切到某条对话 —— 只在当前页找**精确带这条 `/thread/号` 的链接**点，
      不整页重载。找不到 / 点了没换过去都由调用方回落 `jumpToChat` 整页跳，绝不乱点别的钮。 */
  function 切对话Fn(opt) {
    var 号 = String((opt && opt.号) || ''), 前 = String(href() || '');
    var 门路 = (opt && opt.配方 && opt.配方.门牌路径 && opt.配方.门牌路径[0]) || '/thread/';
    if (!号) return { ok: false, 靠: '没给对话号', 址: 前 };
    function 有(s) { return String(s || '').indexOf(门路 + 号) >= 0; }
    var 候选 = [].slice.call(document.querySelectorAll(
      'a[href],[role="link"],[data-href],[data-thread-id],[data-url]'))
      .filter(function (e) {
        if (String(e.target || '') === '_blank') return false;
        return 有(e.getAttribute('href')) || 有(e.getAttribute('data-href')) ||
          有(e.getAttribute('data-thread-id')) || 有(e.getAttribute('data-url'));
      });
    var 节点 = 候选[0];
    if (!节点) return { ok: false, 靠: '侧栏没找到带这条对话号的链接', 址: 前 };
    try { 节点.scrollIntoView({ block: 'nearest' }); } catch (e) { void e; }
    try { 节点.click(); } catch (e) {
      return { ok: false, 靠: '那条链接点了抛错：' + String((e && e.message) || e), 址: 前 };
    }
    return { ok: true, 靠: '点了带 ' + 门路 + '号 的那条', 前: 前, 址: String(href() || ''), 门牌: tid(null, 门路) };
  }

  /* 按 W 的退路用：这一页此刻停在哪条对话上、那条对话里有没有写着我们这句词的那一条消息。
     （老版本发出去的那些卡没记下门牌，可那一页常常**还停在同一条对话上** —— 认出来就把门牌补上。） */
  function 在不在Fn(opt) {
    var 头 = String((opt && opt.词) || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    var 门路 = (opt && opt.配方 && opt.配方.门牌路径 && opt.配方.门牌路径[0]) || '/thread/';
    var 我标 = (opt && opt.配方 && opt.配方.我方标签 && opt.配方.我方标签.length) ? opt.配方.我方标签 : ['用户消息', '你'];
    var 我前 = new RegExp('^(?:' + 我标.map(function (s) {
      return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }).join('|') + ')\\s*[：:]');
    var 在 = false;
    if (头) {
      [].slice.call(document.querySelectorAll('div,section,article,p,li')).forEach(function (e) {
        if (在) return;
        var t = String(e.textContent || '').replace(/\s+/g, ' ').trim();
        if (!我前.test(t)) return;   /* 主聊天那页写「用户消息：」，旁聊那页写「你：」 */
        if (t.indexOf(头) >= 0) 在 = true;
      });
    }
    return { 在: 在, 址: String(location.href || '').slice(0, 90), 门牌: tid(null, 门路) };
  }

  /* ---------------- Muse 并行探针（2026-11-07，方案 B 的前置） ----------------
     他只有 1 个 Muse 账号，要先验：页面切走以后生成还会不会继续、切回来能不能认出成果、
     两条各自生成时提交能不能接着做。这一趟会**真的提交两句测试提示词**（可能占两次额度），
     并留下两条测试对话；跑的时候页面会自己在几条对话之间切，别关抽屉、别动那一页。
     结果写进下载文件夹的 `Muse并行探针.json`：`结论` 给人看，A/B 两格是数字。 */
  var probing = false;
  function 等门牌(id, ms) {
    var t0 = Date.now();
    function 一眼() {
      return inject(id, probeFn, undefined, 8000).then(function (p) {
        if (p && p.__桥) return { 桥断: true, 桥: String(p.__桥) };
        var 号 = String((p && p.门牌) || ''), 址 = String((p && p.url) || '');
        if (号 && 号 !== 'new' && !!tid(址)) {
          return { ok: true, 门牌: 号, url: 址, 等了ms: Date.now() - t0 };
        }
        if (Date.now() - t0 > ms) return { ok: false, 门牌: 号, url: 址, 等了ms: Date.now() - t0 };
        return null;
      });
    }
    function 问() {
      return 一眼().then(function (v) {
        return v || new Promise(function (r) { setTimeout(function () { r(问()); }, 500); });
      });
    }
    return 问();
  }
  /** 等这一页真的换到**指定**那条对话上（A 页内点完后用它确认；没换过去就回落整页跳）。 */
  function 等这个门牌(id, 号, ms) {
    var t0 = Date.now();
    function 一眼() {
      return inject(id, probeFn, undefined, 8000).then(function (p) {
        if (p && p.__桥) return { ok: false, 桥断: true, 桥: String(p.__桥) };
        var 现号 = String((p && p.门牌) || ''), 址 = String((p && p.url) || '');
        if (现号 === 号 && !!tid(址)) return { ok: true, 门牌: 现号, url: 址 };
        if (Date.now() - t0 > ms) return { ok: false, 门牌: 现号, url: 址 };
        return null;
      });
    }
    function 问() {
      return 一眼().then(function (v) {
        return v || new Promise(function (r) { setTimeout(function () { r(问()); }, 250); });
      });
    }
    return 问();
  }
  function 探针一单(id, tag, prompt, steps, t0) {
    return 到新对话(id).then(function (home) {
      steps.push({ 步: tag + '：到新对话', 从开始ms: Date.now() - t0, 细: home || null });
      if (home && home.桥断) return { ok: false, stage: 'window', error: '读不到 Muse 登录窗口' };
      if (!home || !home.ok) {
        return { ok: false, stage: 'newChat',
          error: tag + ' 没能开到新对话那一页：' + ((home && home.断在) || '不知道哪一步') };
      }
      return inject(id, submitFn, { prompt: prompt, baseline: [], ms: 12000 }, 20000);
    }).then(function (sub) {
      if (sub && sub.stage) return sub;      /* 上一步自己判死的（到新对话没成）：原样带出去，别改写成"没提交" */
      if (!sub || sub.__桥 || sub.__错) {
        return { ok: false, stage: 'inject',
          error: tag + ' 提交时那一页没回话：' + ((sub && (sub.__错 || sub.__桥)) || '空回话') };
      }
      if (!sub.ok) return { ok: false, stage: 'submit', error: tag + ' 这一句没提交上去：' + (sub.断在 || '不知道哪一步') };
      steps.push({ 步: tag + '：提交', 从开始ms: Date.now() - t0,
        细: { 怎么送的: sub.怎么送的, 写了几个字: sub.写了几个字, 门牌: sub.门牌, url: sub.url } });
      return 等门牌(id, 15000).then(function (th) {
        if (th && th.桥断) return { ok: false, stage: 'thread', error: tag + ' 提交后读不到那一页' };
        if (!th || !th.ok) {
          return { ok: false, stage: 'thread',
            error: tag + ' 提交后没拿到 /thread/<号>（还停在 ' + ((th && th.url) || '没回话') + '），切回来没法验证' };
        }
        steps.push({ 步: tag + '：拿到门牌', 从开始ms: Date.now() - t0, 细: th });
        return { ok: true, tag: tag, prompt: prompt, 门牌: th.门牌, url: th.url, 提交ms: Date.now() - t0 };
      });
    });
  }
  function 探针读一单(id, 单, steps, t0, 读ms) {
    var t1 = Date.now();
    return jumpToChat(id, 单.url).then(function (j) {
      if (!j || !j.ok) {
        return { ok: false, tag: 单.tag, 门牌: 单.门牌, url: 单.url,
          error: '切不回 ' + 单.tag + ' 那条对话：' + ((j && j.how) || '那一页没回话') };
      }
      var 切回ms = Date.now() - t1;
      return inject(id, waitFn, { baseline: [], video: false, count: 1, ms: 读ms, floorMs: 0,
        捞: true, 我方: 单.prompt, 参考指纹: [] }, 读ms + 15000).then(function (c) {
        if (c && (c.__桥 || c.__错)) {
          return { ok: false, tag: 单.tag, 门牌: 单.门牌, url: 单.url,
            error: 单.tag + ' 回到页面后没回话：' + (c.__错 || c.__桥) };
        }
        var items = (c && c.items) || [];
        var 页内等 = c && c.等了ms != null ? c.等了ms : null;
        steps.push({ 步: 单.tag + '：回到页面读成果', 从开始ms: Date.now() - t0, 细: c });
        return {
          ok: items.length > 0, tag: 单.tag, 门牌: 单.门牌, url: 单.url,
          切回ms: 切回ms, 页内等ms: 页内等,
          离开期间就做好了: items.length > 0 && 页内等 != null && 页内等 < 3000,
          几张: items.length,
          图: items.slice(0, 4).map(function (o) {
            return { w: o.w, h: o.h, 字节: o.size, 类型: o.类型 || '', 地址: String(o.url || '').slice(0, 60) };
          }),
          断在: items.length ? '' : ((c && c.断在) || '回到页面后没认出成果')
        };
      });
    });
  }
  function probeParallel(id, opt) {
    opt = opt || {};
    if (!id) return Promise.resolve({ ok: false, error: '没拿到是哪一张 Muse 卡（账号 id 是空的）' });
    if (probing) return Promise.resolve({ ok: false, error: '探针已经在跑了：等它把这一次跑完' });
    if (running || q.length || active.length) {
      return Promise.resolve({ ok: false,
        error: '这个账号现在有 Muse 单在跑、排队或在等结果：等它跑完再点探针（探针要独占那一页）' });
    }
    probing = true;
    var t0 = Date.now(), steps = [];
    var 离开ms = Math.max(20000, Math.min(180000, opt.离开ms == null ? 60000 : opt.离开ms));
    var 读ms = Math.max(5000, Math.min(60000, opt.读ms == null ? 30000 : opt.读ms));
    var promptA = String(opt.promptA || '极简测试图：纯红色圆形，白色背景');
    var promptB = String(opt.promptB || '极简测试图：纯蓝色圆形，白色背景');
    function 收(r) {
      probing = false;
      r.步点 = steps; r.一共ms = Date.now() - t0; r.离开多久ms = 离开ms; r.at = new Date().toISOString();
      try { AC.dumpDiag('Muse并行探针.json', r); } catch (e) { void e; }
      try { AC.museWeb.lastProbe = r; } catch (e) { void e; }
      return r;
    }
    function 停(r) { return { __end: true, r: 收(r) }; }
    var A = null, B = null, 离开 = null;
    return 探针一单(id, 'A', promptA, steps, t0).then(function (a) {
      A = a;
      if (!a || !a.ok) return 停({ ok: false, stage: (a && a.stage) || 'A', error: (a && a.error) || 'A 单没跑成', A: a });
      return 探针一单(id, 'B', promptB, steps, t0);
    }).then(function (b) {
      if (b && b.__end) return b;
      B = b;
      if (!b || !b.ok) {
        return 停({ ok: false, stage: (b && b.stage) || 'B', error: (b && b.error) || 'B 单没跑成', A: A });
      }
      /* 切去第三条空对话 = 真正离开 A/B 两条；停在那儿等，先不看它们 */
      return 到新对话(id).then(function (away) {
        离开 = away;
        return inject(id, probeFn, undefined, 8000).then(function (p) {
          var 号 = String((p && p.门牌) || '');
          if (号 && (号 === A.门牌 || 号 === B.门牌)) {
            return 停({ ok: false, stage: 'away',
              error: '没能离开 A/B 两条对话（还停在 ' + 号 + '），这一次不算', A: A, B: B, 离开: away });
          }
          steps.push({ 步: '切到第三条空对话等 ' + Math.round(离开ms / 1000) + ' 秒',
            从开始ms: Date.now() - t0, 细: away || null });
          return new Promise(function (r) { setTimeout(r, 离开ms); });
        });
      });
    }).then(function (v) {
      if (v && v.__end) return v;
      return 探针读一单(id, A, steps, t0, 读ms).then(function (a2) {
        return 探针读一单(id, B, steps, t0, 读ms).then(function (b2) {
          var 都认到 = !!(a2.ok && b2.ok);
          var 都离开期间 = !!(a2.离开期间就做好了 && b2.离开期间就做好了);
          var 有离开期间 = !!(a2.离开期间就做好了 || b2.离开期间就做好了);
          var 结论 = 都认到
            ? (都离开期间
              ? '能：A/B 在切走这 ' + Math.round(离开ms / 1000) + ' 秒里都做好了，切回来一眼就认到（后台继续生成成立）'
              : (有离开期间
                ? '部分成立：至少一单在切走期间做好了；另一单切回来又等了一会儿（后台继续生成成立，但有延迟）'
                : '两单都是切回来以后才等到成果：后台有没有继续做分不清，但页面能稳定认到成果'))
            : ((a2.ok || b2.ok)
              ? '只认到一单的成果，另一单没认到：先按 B 做之前得看另一单的现场'
              : '两单都没认到成果：B 不成立（切走/切回后认不出，或它切走就停了）');
          return 停({ ok: true, stage: '完成', 都认到: 都认到, 结论: 结论, A: a2, B: b2,
            离开期间都做好: 都离开期间, 提交间隔ms: Math.max(0, B.提交ms - A.提交ms),
            A提交ms: A.提交ms, B提交ms: B.提交ms, 第三条空对话: 离开 });
        });
      });
    }).then(function (x) {
      if (x && x.__end) return x.r;
      if (x) return x;
      return 收({ ok: false, stage: 'empty', error: '探针没跑到结论（内部链条提前断了）' });
    }, function (e) {
      return 收({ ok: false, stage: 'exception', error: String((e && e.message) || e) });
    });
  }

  AC.museWeb = {
    /** 这一条能不能跑：只有桌面版（要读那一扇 Muse 登录页） */
    available: function () { var d = AC.desktopApi(); return !!(d && d.evalInAccountPage); },
    parts: PARTS,
    /** 审计⑦（G4 之一）：排队这一格报给面板的数（`前面几单`）单拎出来问一遍 ——
        这条队列在自测里没法真跑（要碰 Muse 那一页、要他的登录态），所以摆一份假状态（队列里含自己共 N 单、
        有没有正在跑那一单）、读回那个数、再把状态原样放回。只给自测用，线上没人叫它。 */
    排队自测: function (队列里含自己共几单, 有单在跑) {
      var 旧q = q.slice(), 旧跑 = running;
      q.length = 0;
      for (var i = 0; i < (队列里含自己共几单 || 0); i++) q.push({ 假: true });
      running = !!有单在跑;
      var n = 前面几单();
      q.length = 0; 旧q.forEach(function (x) { q.push(x); }); running = 旧跑;
      return n;
    },
    /** 自测专用：用假单验 B 的调度顺序（先全交、再轮着收、谁先好谁先完）。
        不碰页面、不联网；跑完把真队列原样放回。 */
    队列自测: function (几单, 首单守着) {
      var 旧q = q.slice(), 旧a = active.slice(), 旧跑 = running;
      q.length = 0; active.length = 0; running = false;
      var 事件 = [], 完成 = [], left = 几单 || 0;
      return new Promise(function (res) {
        for (var i = 0; i < 几单; i++) {
          (function (i) {
            var 看 = {
              0: 2, 1: 1, 2: 3
            }[i] || 1, 眼 = 0;
            q.push({
              __batch: true, kind: 'image', g: {},
              submit: function () {
                事件.push('交' + i);
                return Promise.resolve({ __activated: true, sub: {}, base: [], 参: null, 参指纹: [],
                  url: 'u' + i, 门牌: 't' + i });
              },
              collect: function () {
                眼++;
                if (眼 < 看) {
                  事件.push('看' + i + '-没');
                  return Promise.resolve({ __retry: true, last: { 断在: '没出' },
                    守着: !!(首单守着 && i === 0) });
                }
                事件.push('收' + i);
                return Promise.resolve({ ok: true, kind: 'image', srcs: [], 渠道名: 'Muse' });
              },
              done: function () {
                完成.push(i); 事件.push('完' + i);
                if (--left === 0) {
                  q.length = 0; active.length = 0; running = false;
                  旧q.forEach(function (x) { q.push(x); }); 旧a.forEach(function (x) { active.push(x); });
                  running = 旧跑;
                  res({ 事件: 事件, 完成: 完成 });
                }
              },
              deadline: Date.now() + 600000
            });
          })(i);
        }
        pump();
      });
    },
    probeFn: probeFn, submitFn: submitFn, waitFn: waitFn, waitTextFn: waitTextFn,
    /* A：页内切对话那一段也给自测直接跑（假 DOM 里摆一条真链接，验只认精确 /thread/号） */
    切对话Fn: 切对话Fn,
    /* B：完成标记那一段也给自测直接跑（假 DOM 里摆「未读更新」与没标记两条） */
    标记Fn: 标记Fn,
    /** 文本单那一段拼好的页面代码也给自测跑（假 DOM 里演一条流式打字的助手段） */
    waitTextSrc: function (o) {
      var a = o || { ms: 2000, floorMs: 0 };
      /* 自测叫这一个入口，拿的就是真那一条的安静档（别在测试里另猜秒数 —— 那一档一改就飘） */
      if (!a.静眼) a.静眼 = TEXT_SETTLE;
      return code(waitTextFn, a);
    },
    /** 注入脚本成品给自测直接喂假 DOM 跑（同豆包那条 pollSrc 的路子） */
    probeSrc: function () { return code(probeFn); },
    /** 开新对话那一段的注入脚本（自测验配方里的钮名有没有真的带进去） */
    开新对话Src: function (o) { return code(开新对话Fn, o || { 做: '数一遍' }); },
    /** 参考视频那一步的注入脚本（#338）：自测在本页摆一枚真 input[type=file] 跑它 ——
        挂上去几件、change 有没有派发到、件的名字/字节/类型对不对，全在这份里说话 */
    塞文件Src: function (o) { return code(塞文件Fn, o || { 件: [] }); },
    /** 数页上"参考料"那一眼（图几张 / 视频几段 / 文件框里几件）：跟真那一条用同一份量法 */
    refsSrc: function () { return code(refsFn); },
    /** 交一件参考视频那一步（#338）：自测喂假桥跑 —— 盘上的走主进程那条通道、只在内存的走页内 fetch、
        老版本没这条通道时照实说没通道，三种都不许把"没交出去"报成成功 */
    交一件视频: 交一件,
    /** 参考图这一步也给自测直接跑：新路径只许调 fileToAccountPage（页面自己的文件框），
        绝不许再碰 system clipboard / pasteImageToAccount（那条会把图粘回画布） */
    贴参考图: 贴参考图,
    submitSrc: function (o) { return code(submitFn, o || { prompt: 'x', baseline: [] }); },
    waitSrc: function (o) { return code(waitFn, o || { baseline: [], ms: 1000, count: 1 }); },
    /** 拼好并在**本页**跑一段页面代码：自测拿假 DOM 验那三步真的按得下去 */
    runInThisPage: function (fn, arg) {
      /* eslint-disable no-new-func */
      return new Function('return (' + code(fn, arg) + ')')();
    },
    /** ⚠ 自测保险：在一个干净作用域里跑 PARTS 里的某个 helper，跟注入那一刻完全一样
        （同样只带 PARTS 那批名字，别的一个都没有）—— helper 里多引用一个外层名字，这一条就当场红。 */
    evalPart: function (name, args) {
      var pre = '';
      for (var k in PARTS) pre += 'var ' + k + '=' + PARTS[k].toString() + ';';
      /* eslint-disable no-new-func */
      return new Function(pre + 'return (' + name + ').apply(null, arguments);').apply(null, args || []);
    },
    /** 等结果那一枪的预算从哪儿来（面板看门狗要压过它，见 waitBudget 那段注释） */
    waitBudget: waitBudget,
    /** ② 运行层热更：这一条链路此刻有没有单子（提交排 / 在收 / 正在跑 / 探针在跑）。
        页面靠它决定"能不能重载" —— 重载一次 = 那一单连同它正盯着的那一扇页一起没了。 */
    队列实况: function () {
      return { 提交排: q.length, 收结果排: active.length, 在跑: !!running, 在探针: !!probing };
    },
    /** 收结果这一轮在页面上等多久（最后一整眼也给满，见 收眼ms 那段注释） */
    收眼ms: 收眼ms,
    /** 批量收结果时这一单这一轮给多久：文本单必须盖过"安静 12 眼"，见 文收一眼ms 那段 */
    收一眼多久: 收一眼多久,
    /** 最早一手那一档（自测按同一档安排成果什么时候长出来，见 floorFor 那段注释） */
    floorFor: floorFor,
    /** 文本单"这一单打完了"那一档要等多久（自测按这一档安排答案什么时候写完、预算给多少，
        别在测试里自己猜秒数 —— 见 waitTextFn 那段） */
    textSettleMs: function () { return TEXT_SETTLE * 600; },
    /** 一整单最长要跑多久（面板那句「正在生成中」放手的看门狗必须压过它）：
        到新对话 25（里面可能夹一趟 开一条：等面板出来 0.8 + 等条数掉到 0 封顶 7 + 三往返 ≈ 15）
        + 交整段视频（12 秒交 + 最多再等 25 秒它传完）+ 参考图 25 + 提交 15 + 等结果的预算 + 那一枪多给的 15。
        ⚠ 这里加的每一项都是链路上自己写的封顶，不是猜的数 —— 加一步就得同步这里（#338 加了交文件那一趟、
           #339 把"等它传完"的封顶也算进来：交完 178 毫秒就按回车，Muse 收到的消息里根本没有视频；
           #344 把"点那两颗开新对话"那一趟算进来）。 */
    chainMs: function (kind) { return 25000 + 15000 + 12000 + VIDEO_SETTLE_MS + 25000 + 15000 + waitBudget(kind) + 15000; },
    /** 交完视频到"认它传完了"那一档（那一趟用的就是这三档，自测按同一档量，别在测试里自己猜秒数） */
    videoSettle: function () { return { 地板ms: VIDEO_FLOOR_MS, 连停眼: VIDEO_QUIET, 封顶ms: VIDEO_SETTLE_MS }; },
    /** "它传完了"这一判据本身（纯函数）：预览挂出来 ≠ 传完了，三样都要满足 */
    传完了: 传完了,
    /** 参考图交给主进程之前先在本机重编码成 PNG（WebP 那一类 nativeImage 解不开，见 转PNG 那段）：
        单独露出来是给自测直接喂一张真 WebP 量的 */
    reencodeRef: 转PNG,
    run: run,
    /** 方案 B 的前置探针：真提交 A/B 两单、切走一分钟再切回来，验证后台继续生成与回来后的识别。 */
    probeParallel: probeParallel,
    /** 按 W：把这一张卡那一页开到它当初那条 Muse 对话上（见那边那段注释） */
    jumpToChat: jumpToChat,
    /** 卡上没记门牌时的退路：问那一页**此刻**停在哪个号、那条对话上有没有写着我们这句词。
        两条都对上才算认出来（`ok`）—— 调用方拿它把门牌补记到卡上，认不出就照实说，绝不瞎跳。 */
    pageChat: function (id, 词) {
      return inject(id, 在不在Fn, { 词: 词 }, 8000).then(function (r) {
        if (r && (r.__桥 || r.__错)) return { ok: false, how: String(r.__桥 || r.__错) };
        var 号 = String((r && r.门牌) || '');
        return { ok: !!(r && r.在 && 号 && 号 !== 'new'), 在: !!(r && r.在), 门牌: 号,
          url: (r && r.址) || '',
          how: (r && r.在) ? '' : '那一页此刻停在「' + ((r && r.址) || '没回话') + '」，上面没有写着这句词的那一条对话' };
      });
    },
    last: null, lastSteps: null, lastChat: null,
    /** 排队实况（体检用）：这一条一次只跑一单 */
    queueInfo: function () { return { 在跑: running, 在排: q.length, 在收: active.length }; },
    /** #497：面板交完一单要不要把那扇页收回 —— 只看**还有没有 Muse 单排着等打字**（见上面 `还要交字`）。
        编组「一键生成」以前靠 `asGroup` 判断，现在单张也交完就走，同一扇页可能被"连着点的几张单发"共用：
        后面还有人等着往那一页打字，收回就把下一单的字丢在屏幕外（11-07 那个焦点坑）。 */
    还要交字: 还要交字,
    /** 自测专用（#497）：摆一份假队列验上面那一句 —— 排着等打字算、右键回传那种不打字**不**算。
        不碰页面、不联网，跑完把真队列原样放回。 */
    交字自测: function () {
      var 旧q = q.slice();
      q.length = 0;
      var 空 = 还要交字();
      q.push({ __recover: true });
      var 只回传 = 还要交字();
      q.push({ __batch: true });
      var 有提交 = 还要交字();
      q.length = 0;
      旧q.forEach(function (x) { q.push(x); });
      return { 空: 空, 只回传: 只回传, 有提交: 有提交, 放回后: q.length === 旧q.length };
    },
    /** 这一张卡的页面此刻在不在（点名用：发不出去时先说清是没页还是页不对） */
    pageReady: function (id) { return inject(id, probeFn, undefined, 8000); }
  };
})(window.AC = window.AC || {});
