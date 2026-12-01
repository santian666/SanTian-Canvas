(function (AC) {
  'use strict';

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
      旁聊行名: 组('旁聊行名', ['旁聊'])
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
      ss.forEach(function (s) { if (s && (s.indexOf('blob:') === 0 || /^https?:\/\//i.test(s))) out[s] = 1; });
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
        if (Math.max(r.width || 0, r.height || 0) < 180 || Math.min(r.width || 0, r.height || 0) < 90) return;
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
        if (Math.max(r.width || 0, r.height || 0) < 180 || Math.min(r.width || 0, r.height || 0) < 90) return;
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
        var isImgClass = 成类.some(function (k) { return String(e.className || '').indexOf(k) >= 0; }) ? 1 : 0;
        if (!(s.indexOf('blob:') === 0 || (isImgClass && /^https?:\/\//i.test(s)))) return;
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
          像成图: isImgClass });
      });
      [].slice.call(document.querySelectorAll('video')).forEach(function (v) {
        var ss = [v.currentSrc, v.src];
        [].slice.call(v.querySelectorAll('source')).forEach(function (x) { ss.push(x.src); });
        var u = '';
        ss.forEach(function (s) {
          if (!u && s && (s.indexOf('blob:') === 0 || /^https?:\/\//i.test(s)) && (是捞 || !base[s])) u = s;
        });
        if (!u) return;
        if (是捞 && !在锚后(锚, v)) return;
        var r = v.getBoundingClientRect ? v.getBoundingClientRect() : { width: 0, height: 0 };
        全.push({ url: u, kind: 'video', w: v.videoWidth || 0, h: v.videoHeight || 0,
          cls: String(v.className || ''), 像成图: 1, dur: v.duration || 0,
          屏宽: Math.round(r.width || 0), 屏高: Math.round(r.height || 0) });
      });
      /* 三道闸，一道都不许省：
         ① 真像素 ≥ 成果最小边（配方，默认 300）：右栏历史缩略图那种小图先挡掉；
         ② 视频还要**屏幕上看得见的那一圈够大**：顶栏那枚会动的头像是 480×480 的真视频、
            屏上只画 128×128 / 56×56 —— 按长短边放行 9:16 竖屏/16:9 横屏视频，同时继续挡掉 128×128 头像；
         ③ 图片必须带成图那一类（见上面那段：00:25 那一单回传的是参考图）。 */
      挡住的 = [];
      var out = 全.filter(function (o) {
        var 挡 = (o.w < 边 || o.h < 边) ? '真像素只有 ' + o.w + '×' + o.h
          : (o.kind === 'image' && !o.像成图) ? '没带成图那一类（class=' + (o.cls ? o.cls.slice(0, 46) : '空') + '）'
            : (o.kind === 'video' && (Math.max(o.屏宽, o.屏高) < 180 || Math.min(o.屏宽, o.屏高) < 90 || (o.屏宽 <= 140 && o.屏高 <= 140))) ? '屏上只画 ' + o.屏宽 + '×' + o.屏高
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
        var api = (typeof AC !== 'undefined' && AC && AC.desktopApi) ? AC.desktopApi() : null;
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
      }, function (e) {
        if (/^https?:\/\//i.test(String(u || ''))) {
          return { needHostFetch: true, remoteUrl: String(u), error: '页内跨域：' + ((e && e.message) || e) };
        }
        return { error: '取不到字节：' + ((e && e.message) || e) };
      });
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
            return r && (r.src || r.needHostFetch) ? { src: r.src || '', url: 大头.url,
                remoteUrl: r.remoteUrl || '', needHostFetch: !!r.needHostFetch,
                kind: 'image', w: 大头.w, h: 大头.h, size: r.size || 0,
                屏上: 大头.顶 + ',' + 大头.左 + ' ' + 大头.屏宽 + '×' + 大头.屏高,
                类型: r.换成 || (r.没换 ? r.原类型 : ''), 换成PNG: r.换成 || '', 没换: r.没换 || '' }
              : null;
          });
        }).then(function (一件) {
          if (一件 && (一件.src || 一件.needHostFetch)) {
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
                return r && (r.src || r.needHostFetch) ? { src: r.src || '', url: o.url,
                    remoteUrl: r.remoteUrl || '', needHostFetch: !!r.needHostFetch,
                    kind: o.kind, w: o.w, h: o.h, size: r.size || 0,
                    屏上: o.顶 + ',' + o.左 + ' ' + o.屏宽 + '×' + o.屏高,
                    类型: r.换成 || (r.没换 ? r.原类型 : ''), 换成PNG: r.换成 || '', 没换: r.没换 || '' }
                  : { error: r && r.error, url: o.url, kind: o.kind, w: o.w, h: o.h };
              });
            })).then(function (items) {
              var 好 = items.filter(function (o) { return o && (o.src || o.needHostFetch); });
              var 坏 = items.filter(function (o) { return !o || (!o.src && !o.needHostFetch); });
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

  AC.Inject = AC.Inject || {};
  AC.Inject.muse = {
    MUSE_HOME: MUSE_HOME,
    配方: 配方,
    href: href,
    tid: tid,
    是空对话: 是空对话,
    看一圈: 看一圈,
    指纹URL: 指纹URL,
    框内料: 框内料,
    PARTS: PARTS,
    probeFn: probeFn,
    submitFn: submitFn,
    waitFn: waitFn,
    TEXT_SETTLE: TEXT_SETTLE,
    VIDEO_FLOOR_MS: VIDEO_FLOOR_MS,
    VIDEO_QUIET: VIDEO_QUIET,
    VIDEO_SETTLE_MS: VIDEO_SETTLE_MS,
    传完了: 传完了,
    waitTextFn: waitTextFn,
    focusBoxFn: focusBoxFn,
    refsFn: refsFn,
    塞文件Fn: 塞文件Fn
  };
})(window.AC = window.AC || {});
