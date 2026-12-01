(function (AC) {
  'use strict';

  /* ---------------- 会被注入的小工具 ---------------- */

  /* 资源身份只看路径：同一份图会从 p3 / p6 / p11 / p26 多个镜像域名下发，
     查询串里是各自的签名，都不算身份；~tplv- 后面才是真正会变的模板 */
  function assetKey(u) {
    var s = String(u || '');
    var i = s.indexOf('~tplv-');
    if (i > 0) s = s.slice(0, i);
    var q = s.indexOf('?');
    if (q > 0) s = s.slice(0, q);
    var m = /^(?:https?:)?\/\/[^/]+/i.exec(s);
    return m ? s.slice(m[0].length) : s;
  }

  /* 字节 ImageX 的模板名决定这是哪一版：thumb/crop/preview 是加工过的预览，
     没模板或带 image/origin 的最接近原图 */
  function rankTpl(u) {
    var m = /~tplv-[^/?]*/.exec(String(u));
    var t = m ? m[0] : '';
    if (/heic/i.test(t)) return -1;                 /* 画布渲染不了的格式，永远排最后 */
    var s = 0, d, re = /(\d+)x(\d+)|:(\d+):(\d+)/g;
    while ((d = re.exec(t))) s = Math.max(s, (+d[1] || +d[3]) * (+d[2] || +d[4]));
    if (!t || /-image(\b|[^a-z])|origin/i.test(t)) s = Math.max(s, 4194304);
    /* 2026-10-13 实测：聊天里一张结果图挂在两层上 —— 384 的 `-cthumb_lwm3` 和 2048 的 `-cgen_wm0_hflow`。
       这俩在原打分表里都是 0 分，等于闭眼挑，可能把缩略图当原图拿回去。
       `-cgen` 是渲染档（跟 `-cthumb` 相对），给它一档高分，但低于 qvalue/raw（那两档更干净）。 */
    if (/-cgen/i.test(t)) s = Math.max(s, 4000000);
    if (/raw|origin/i.test(t)) s = Math.max(s, 8388608);
    if (/watermark|crop|thumb|mini|preview|cover|avatar/i.test(t)) s = Math.round(s * 0.3);
    /* ⚠ 这里**不加**「凡是 rc_gen_image 命名空间就压过一切」那一档：试过，错。
       左边「最近对话」里那条对话的封面走的也是同一个 `rc_gen_image` 命名空间（只是套了 `image-qvalue` 模板），
       压过去就等于把 #215 那套"同一资源里挑不带标那版"的区分度抹平了。
       封面/头像跟聊天里那张的**真正差别是像素**（封面 320 方、聊天那张 2048 起），
       所以这道闸写在两处看得到真像素的地方：pollFn 里按 naturalWidth 拦、grab 里按下载回来的真宽高拦（#227）。 */
    return s;
  }

  function altsOf(i) {
    var out = [];
    function add(u) {
      u = String(u || '');
      if (!u || u.indexOf('data:') === 0) return;
      if (u.indexOf('http') !== 0) { try { u = new URL(u, document.baseURI).href; } catch (e) { return; } }
      if (out.indexOf(u) < 0) out.push(u);
    }
    add(i.currentSrc); add(i.src);
    String(i.getAttribute('srcset') || '').split(',').forEach(function (part) {
      add(part.trim().split(/\s+/)[0]);
    });
    var pic = i.parentElement && i.parentElement.closest && i.parentElement.closest('picture');
    if (pic) [].slice.call(pic.querySelectorAll('source')).forEach(function (s) {
      add(String(s.srcset || '').split(',')[0].trim().split(/\s+/)[0]);
    });
    var a = i.closest && i.closest('a');
    if (a && a.href) add(a.href);
    return out;
  }

  /* 同一资源的多份挂载里挑哪一版：**同一个分辨率档级内先挑不带 AI 标识的那版**，其次才比分辨率。
     ⚠ 只是**在豆包自己已经给的几版里挑**，一个参数都不改、不动 lr=/logo_type= 那串签名。
     为什么要挑：用户 2026-10-21 报「豆包网页里水印开关明明关了，回传还是有水印」—— 同一张结果图页面上
     挂着好几版（带标的、不带标的），带标那版分辨率常常反而更高，只按分辨率挑就挑到带标的。
     为什么不能"只要不带标就不要命地挑"：384 的缩略预览也不带标，拿它当原图回传，卡片上就是一张糊图。
     所以这加分只作用在"本来就是原图/渲染档"那一层，缩略预览层不参加。
     ⚠ 这两个数**写在函数体里**：这个函数会连 body 一起被注入到豆包页面（PARTS 里那份 pickOf 调它），
       引用模块级的变量名过去就是 undefined → 在轮询的 setInterval 里抛错 → done() 永不执行，
       那一片注入永远不回话，整套自测会停在某一条后面不动（2026-10-21 又踩过一次，就是踩在这行）。 */
  function wmRank(u) {
    var CLEAN_MIN = 1000000, CLEAN_BONUS = 2000000;
    var s = rankTpl(u);
    return wmInfo(u).clean && s >= CLEAN_MIN ? s + CLEAN_BONUS : s;
  }
  function pickOf(list) {
    if (!list || !list.length) return '';
    var best = list[0], bs = wmRank(best);
    list.forEach(function (u) {
      var s = wmRank(u);
      if (s > bs) { bs = s; best = u; }
    });
    return best;
  }

  /** 同一个资源的多份挂载合并成一条，取分辨率最高的那份的地址，alts 全部保留做回退 */
  function groupImgs(list) {
    var map = {}, order = [];
    list.forEach(function (one) {
      var k = assetKey(one.url);
      var g = map[k];
      if (!g) {
        map[k] = { url: one.url, shown: one.shown, alts: one.alts.slice(), w: one.w, h: one.h,
          media: one.media || 'image', blob: !!one.blob, ready: !!one.ready,
          gen: !!one.gen, why: one.why || '' };
        order.push(k);
        return;
      }
      /* 同一张资源有几处挂载：只要有一处像素解码完了，就算这张出好了（OR，不是 AND） */
      if (one.ready) g.ready = true;
      if (one.gen) g.gen = true;
      if (one.why && !g.why) g.why = one.why;
      if (one.w * one.h > g.w * g.h) {
        g.url = one.url; g.shown = one.shown; g.w = one.w; g.h = one.h;
        if (one.media === 'video') g.media = 'video';
        g.blob = !!one.blob;
      }
      one.alts.forEach(function (u) { if (g.alts.indexOf(u) < 0) g.alts.push(u); });
      /* 以分辨率最高那份挂载自己的地址为基准，只有模板里写明更大的版本才替换 */
      g.url = pickOf([g.url].concat(g.media === 'video' ? [] : g.alts));
    });
    return order.map(function (k) { return map[k]; });
  }

  /* ---------------- 注入豆包页面的三步 ---------------- */

  /** 对话地址上的"门牌"：`/chat/xxxx` 那一截。豆包会自己在后面加 query（`?enter_from=…`），
      `#` 那段也不算，所以**整串地址一比就错** —— 按对话认事就比这一个片段（#197 换对话、
      #199 分时收图按对话存底片，两处都用它）。 */
  function cidOf(u) { var m = /\/chat\/([^/?#]+)/.exec(String(u || '')); return m ? m[1] : ''; }

  /** ⚠ **#481：豆包新建那条对话，地址上先挂的号有两种，都必须当"临时号"。**
      以前只有 `local_xxx`；他 11-12 那两份编组现场（图片668/669）里挂的是**日期形草稿号**
      `20261112201325`（= 年 月 日 时 分 秒，14 位，侧栏那一栏写着「草稿 · 新对话」）。
      发出去以后豆包**另开一条真号对话**（`38453483533115906` 那种 17 位），地址再也不会回到那枚草稿号上。
      把日期形草稿号当成真号的后果，三份账各说一段：① 捞号那一路一次都不扫（现场
      `抓包这一路.号从哪:"手里已经是真号"`）→ 永远升级不上；② 门牌硬闸把**自己那条**也判成
      "被切走"（`轮跳.交卷前被切走:2/4`）→ 图早就出好了、卡片一直转圈到 240 秒；③ 按它跳页 =
      每一片把用户那一页顶成**空白新对话**（他那句"我切到有图的页面，它自己又跳回白地"）。
      判据只在这里写一份；注入进页面的那几段（可能被裸调、引不到外面的名字）按同一式子各写一遍，改时两处一起改。 */
  /** PARTS 里也带一份（注入进豆包页的那几段够不着外面的名字，但 PARTS 之间互相看得见）。
      ⚠ 式子**写在函数体里**：这段会被 `toString()` 注进页面，引用外面的 `草稿号式` 就是 ReferenceError。 */
  function isTempId(id) {
    id = String(id || '');
    return !id || /^local_/i.test(id) || /^20\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])[0-2]\d[0-5]\d[0-5]\d$/.test(id);
  }
  function 是临时号(id) { return isTempId(id); }
  function 是真号(id) { return !isTempId(id); }


  /** 拿一句提示词在页面上认"这是不是这条对话"：先按豆包渲染后的样子摊平（`@[名字]` 会被
      ProseMirror 换成提及胶囊，页面上只剩名字、没有 @ 和方括号），再压掉空白。
      取几个字由调用方给：**认正文要长（24 字）**，因为侧栏每条对话的标题就是这句的开头，
      词太短会连标题一起算进去 = 站在别的对话上也算"看见了"，认错对话会把别人那条的图写进这张卡；
      **认侧栏标题要短（12 字）**，因为标题是被豆包截断的。 */
  function tipOf(prompt, n) {
    return String(prompt == null ? '' : prompt)
      .replace(/@\[([^\]]*)\]/g, '$1').replace(/@/g, '').replace(/\s+/g, '')
      .slice(0, n || 12);
  }

  /** ProseMirror 会归一化空白、把 @[名字] 变成提及胶囊，所以不能要求原文一字不差，
      只看"去掉空白后装进去多少"——否则长提示词会被误判成写入失败。
      ⚠ #502：这一把尺**也要摊平 `@[名字]`**。原来它只压空白，于是带 @ 引用的提示词里
        `want` 比页面上实际能数到的多出一截（`@[` 和 `]` 各两个字符一枚），枚数一多比例就掉到 0.8 以下 →
        明明写进去了却报「豆包输入框没接受这段文字（写进去 X/Y 字）」= 换一种假失败。
        这一份与 insertFn 里那句内联的 `装进去了()` **必须同一口径**（那份是注入进豆包页的，
        引不到这里，只能照抄；改这里就同步改那里，两边都由 #502 那两条判据钉着）。 */
  function verdict(prompt, text) {
    function flat(s) { return String(s).replace(/@\[([^\]]*)\]/g, '$1').replace(/@/g, '').replace(/\s+/g, ''); }
    var want = flat(prompt), got = flat(text);
    var ratio = want.length ? got.length / want.length : 0;
    return { ok: got.indexOf(want) >= 0 || ratio >= 0.8, want: want.length, got: got.length, ratio: Math.round(ratio * 100) / 100 };
  }

  /** 写词这一步（注入豆包页面里跑，所以必须自包含：外部只带 PARTS 里那些助手）。
      写之前先等输入框挂回来（最多 6 秒）：点完「图像生成」、点完「新对话」，豆包（React）都会把
      整个输入区卸掉重装 —— 那一拍框是空的，老写法当场就报「没找到输入框」，整单作废
      （2026-10-15 真机那份 stage=write 就是这个）。sendFn 早就有这条等待，这边漏了。 */
  function insertFn(prompt, 选框, waitMs) {
    /* 输入框的选择器来自配方（T5-B）：服务器改一行、下次启动就换，不用重发包；
       没给/给空就用这里的内置顺序（豆包 2026-10-10 标定：div.tiptap.ProseMirror 最靠前） */
    var 候选 = (选框 && 选框.length) ? 选框 : ['div.tiptap.ProseMirror', '.ProseMirror', '[contenteditable="true"]'];
    function findBox() {
      for (var i = 0; i < 候选.length; i++) {
        var el = null;
        try { el = document.querySelector(候选[i]); } catch (e) { el = null; }
        if (el) return el;
      }
      return null;
    }
    function write(box) {
      box.scrollIntoView({ block: 'center' });
      try { box.focus(); } catch (e) { void e; }
      var sel = window.getSelection(), range = document.createRange();
      range.selectNodeContents(box);
      sel.removeAllRanges();
      sel.addRange(range);
      var cmd = false;
      /* 「这一段字到底是怎么进框的」必须记下来（2026-10-22 那份现场就看这一条分得清）：
         execCommand 在**没有窗口焦点**的那一扇里会静默失败 → 走到最后那句 textContent 硬塞 =
         页面上看得见字、豆包自己的编辑器里其实空的 → 回车自然什么都不发。 */
      var how = 'execCommand';
      try { cmd = document.execCommand('insertText', false, prompt); } catch (e) { how = 'execCommand抛错'; }
      if (!cmd) how = 'execCommand没返回';
      if (!cmd) {
        box.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: prompt, bubbles: true, cancelable: true }));
        how += '→beforeinput';
      }
      function now() { return (box.innerText || box.textContent || '').trim(); }
      /* ③（#502）：这一道**必须用与下面 verdict 同一把尺**。原来这里写的是
         `now().indexOf(prompt) < 0` —— 严格原文比对，而 `@[名字]` 会被 ProseMirror 换成提及胶囊、
         换行会被折成段落，所以凡是带 @ 引用或多行正文的提示词**必然**被判成"没写进去"，
         于是走下面那句 `box.textContent = prompt` 硬塞：DOM 上有字、编辑器模型里空的，
         回车自然什么都不发（10-29 两份 535 字 + 11-16 这份 2225 字，现场全是
         `写=execCommand→假写入(textContent)` + `里剩0字`）。
         摊平那三步照 tipOf(:240-249) 的口径；同样必须内联（insertFn 也暴露给自测直接调）。
         ⚠ 真·静默失败（2026-10-22 那种没焦点、一个字都没进去）照旧抓得到：got=0 → 比例 0 → 仍走假写入。 */
      function 摊平(s) {
        return String(s == null ? '' : s).replace(/@\[([^\]]*)\]/g, '$1').replace(/@/g, '').replace(/\s+/g, '');
      }
      function 装进去了() {
        var want = 摊平(prompt), got = 摊平(now());
        return !!want && (got.indexOf(want) >= 0 || got.length / want.length >= 0.8);
      }
      if (!装进去了()) {
        how += '→假写入(textContent)';
        box.textContent = prompt;
        box.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: prompt, bubbles: true }));
      }
      /* ProseMirror 会归一化空白、把 @[名字] 变成提及胶囊，所以不能要求原文一字不差，
         只看"去空白后装进去多少"——否则长提示词会被误判成写入失败 */
      window.__acBase = [].slice.call(document.querySelectorAll('img,video'))
        .map(function (i) { return i.currentSrc || i.src; }).filter(Boolean);
      return new Promise(function (done) {
        setTimeout(function () {
          var v = verdict(prompt, now());
          var br = box.getBoundingClientRect();
          var btns = [].slice.call(document.querySelectorAll('button,[role="button"]')).map(function (b) {
            var r = b.getBoundingClientRect();
            if (!r.width || !r.height) return null;
            return { t: (b.textContent || '').trim().slice(0, 12), a: b.getAttribute('aria-label') || b.getAttribute('title') || '',
              x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), svg: !!b.querySelector('svg'), off: !!b.disabled };
          }).filter(Boolean);
          /* 输入框附近那圈按钮才是有用的（发送键、模式选择）；只按 y 筛会把整条侧栏捞进来 */
          var near = btns.filter(function (o) { return o.y > br.top - 260 && o.x > br.left - 40; });
          done({
            ok: v.ok, text: now().slice(0, 50), want: v.want, got: v.got,
            ratio: v.ratio, base: window.__acBase.length,
            写: how,
            焦点: 'doc有焦点=' + (document.hasFocus() === true) + ' 活动元素=' +
              String((document.activeElement && document.activeElement.tagName) || '无') +
              ' 页面=' + String(document.visibilityState || ''),
            btns: (near.length ? near : btns).slice(0, 40)
          });
        }, 200);
      });
    }
    var limit = waitMs == null ? 6000 : waitMs, t0 = Date.now();
    return new Promise(function (d) {
      (function tick() {
        if (findBox() || Date.now() - t0 >= limit) return d();
        setTimeout(tick, 150);
      })();
    }).then(function () {
      var box = findBox();
      /* 这一句是"不进生成模式"之后唯一的早停口（原先由核对设置那一段报），所以必须把
         「一个字都没发出去」说明白 —— 只说"没找到输入框"，用户分不清是没发还是发了没回。 */
      if (!box) return Promise.resolve({ error: '豆包这一页没找到输入框，这一单一个字都没发出去（页面结构可能变了，当前地址 ' + location.href + '）' });
      return write(box);
    });
  }

  /** 把输入框里**本单自己刚写、又没发出去**的那段字清掉（2026-11-12 副本-副本连坐）：
      参考闸拦下这一单时字还躺在框里 —— 下一张卡点「新对话」撞上 `因:有字` 拒绝提交，
      一单失败拖全组。#358 的"有字绝不替你清"是为**他打的字**写的；我们自己写的、一个字没送出去的，
      自己扫干净。认框口径同 insertFn；execCommand 清不干净兜一层 textContent（顺手 fire input）。
      window.__acClearBox 是给自测假桥认这一枪的标记，不参与判据。 */
  function 清框Fn(选框) {
    var 候选 = (选框 && 选框.length) ? 选框 : ['div.tiptap.ProseMirror', '.ProseMirror', '[contenteditable="true"]'];
    var box = null;
    for (var i = 0; i < 候选.length; i++) {
      try { box = document.querySelector(候选[i]); } catch (e) { box = null; }
      if (box) break;
    }
    if (!box) return { ok: false, 为什么: '没找到输入框' };
    try { window.__acClearBox = 1; } catch (e) { void e; }
    try { box.focus(); } catch (e) { void e; }
    try {
      var sel = window.getSelection(), range = document.createRange();
      range.selectNodeContents(box);
      sel.removeAllRanges();
      sel.addRange(range);
      document.execCommand('delete', false, null);
    } catch (e) { void e; }
    var 剩 = (box.innerText || box.textContent || '').trim();
    if (剩.length) {
      box.textContent = '';
      try { box.dispatchEvent(new InputEvent('input', { inputType: 'deleteContentBackward', bubbles: true })); } catch (e) { void e; }
      剩 = (box.innerText || box.textContent || '').trim();
    }
    return { ok: 剩.length === 0, 剩: 剩.length };
  }

  /** 页内合成粘贴（11-12 #473 那颗"补交"）：把参考图的字节在**页里**拼成真 File，塞进真 DataTransfer，
      朝输入框派发一个 paste 事件。为什么还要这一条：主进程那一条是 `clipboard.writeImage + wc.paste()`，
      前者在 Windows 上被别的进程占着剪贴板时会静默什么都不写（现在写完会回读，见 main.cjs），
      后者只打给"当前活动元素"—— 两道都在页外，页里到底收没收到我们看不见。
      这一条不碰系统剪贴板、也不要窗口焦点：编辑器（ProseMirror）读的就是 `event.clipboardData.files`，
      合成事件它照收（收不收由调用点在页面上数出来，这里绝不宣布成功）。
      ⚠ 只对"粘完那一眼两档都数不到"的**那一张**补一次，不许循环补（同一张挂两个 = 他 11-11 定过的那条规矩）。
      `tag:'acSynPaste'` 是给自测假桥认这一枪用的，不参与判据。 */
  function 合成粘Fn(带, 选框) {
    var 址 = (带 && 带.址) || '', 名 = (带 && 带.名) || 'image.png';
    var 候选 = (选框 && 选框.length) ? 选框 : ['div.tiptap.ProseMirror', '.ProseMirror', '[contenteditable="true"]'];
    var box = null;
    for (var i = 0; i < 候选.length; i++) {
      try { box = document.querySelector(候选[i]); } catch (e) { box = null; }
      if (box) break;
    }
    if (!box) return { tag: 'acSynPaste', ok: false, 为什么: '没找到输入框' };
    var m = /^data:([^;,][^,]*)?;base64,([\s\S]+)$/.exec(String(址));
    if (!m) return { tag: 'acSynPaste', ok: false, 为什么: '交进来的字节不是 data: 地址' };
    var u8 = null;
    try {
      var bin = atob(m[2]); u8 = new Uint8Array(bin.length);
      for (var j = 0; j < bin.length; j++) u8[j] = bin.charCodeAt(j);
    } catch (e0) {
      return { tag: 'acSynPaste', ok: false, 为什么: 'base64 解不开：' + String((e0 && e0.message) || e0).slice(0, 40) };
    }
    var 类 = (m[1] && /image|video|pdf/.test(m[1]) ? m[1] : 'image/png');
    var 件;
    try { 件 = new File([u8], 名, { type: 类 }); } catch (e1) {
      try { 件 = new Blob([u8], { type: 类 }); } catch (e2) { return { tag: 'acSynPaste', ok: false, 为什么: '页里建不出文件' }; }
    }
    var 交 = { tag: 'acSynPaste', ok: false, 字节: u8.length, 类: 类, 名: 名 };
    try {
      try { box.focus(); } catch (e3) { void e3; }
      var sel = window.getSelection(), rg = document.createRange();
      rg.selectNodeContents(box); rg.collapse(false);
      sel.removeAllRanges(); sel.addRange(rg);
      var dt = new DataTransfer(); dt.items.add(件);
      交.有文件 = dt.files.length;
      var ev = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
      交.未被拦 = box.dispatchEvent(ev);
      交.ok = true;
    } catch (e4) { 交.为什么 = String((e4 && e4.message) || e4).slice(0, 60); }
    return 交;
  }

  /** 把"第几枚 `input[type=file]`"标上 `data-ac-n="1"`，主进程那条 CDP 通道（fileToAccountPage）
      就只会往这一枚交 —— 它认这个标记（认不到才退回"页上第一枚"）。
      11-12 他那份现场把两枚框的 accept 全文带回来了：两枚都写着 `.png,.jpeg,.jpg,.webp`，
      所以参考图**根本不必再走剪贴板**；但哪一枚是"图片"那条路我们不知道，只能一枚一枚试、
      按页面上真挂出几张来判 —— 所以这里要能把"第几枚"选出来，并把每一枚的样子报回去。
      ⚠ 只打标、只读属性：不点它、不读文件、不弹系统文件框。摘标由 摘框标Fn 收尾。 */
  function 图标框Fn(带) {
    var 第几 = (带 && 带.第几) || 0;
    var 全 = [].slice.call(document.querySelectorAll('input[type=file]'));
    var 报 = 全.map(function (x, i) {
      try { x.removeAttribute('data-ac-n'); } catch (e0) { void e0; }
      var 接 = String(x.accept || '');
      var rr = null; try { rr = x.getBoundingClientRect ? x.getBoundingClientRect() : null; } catch (e1) { rr = null; }
      return { 第: i, accept: 接.slice(0, 200), 收不收图: /image|\*\/\*|\.(png|jpe?g|webp|gif|bmp)/i.test(接),
        多张: !!x.multiple, 有尺寸: !!(rr && rr.width) };
    });
    var 挑 = 全[第几] || null, 挑了 = -1;
    if (挑) { try { 挑.setAttribute('data-ac-n', '1'); 挑了 = 第几; } catch (e2) { 挑 = null; } }
    return { tag: 'acPickBox', 有几枚: 全.length, 挑了第几枚: 挑了, 框: 报 };
  }
  /** 交完（或半途失败）把标记摘掉：标记留在别人那一页上，下一单就会往上一单的框里交。 */
  function 摘框标Fn() {
    var 全 = [].slice.call(document.querySelectorAll('input[type=file][data-ac-n]'));
    全.forEach(function (x) { try { x.removeAttribute('data-ac-n'); } catch (e) { void e; } });
    return { tag: 'acUnpickBox', 摘了几枚: 全.length };
  }

  /** 在我们自己这一页量一张图的像素（不注进第三方那一页）：`pasted.尺寸` 那本账要给落卡那一道
      "回来的图就是参考图"的闸用（585 那份），页内交件这条路以前只有字节、没有像素，所以在这里补一次。
      量不出来给 0×0 —— 调用方按"不知道"处理，绝不拿 0 当"很小"。 */
  function 量字节(址) {
    return new Promise(function (d) {
      var im = new Image();
      im.onload = function () { d({ w: im.naturalWidth || 0, h: im.naturalHeight || 0 }); };
      im.onerror = function () { d({ w: 0, h: 0 }); };
      im.src = String(址 || '');
    });
  }

  /** #502 ①：这一单到底送出去了没（**权威判据**，自测直接喂四个数验）。
      字离开输入框（gone）是必要条件 —— 框里还原文装着那 24 字 = 这一发肯定没出去。
      在此之上两条凭据认到**任意一条**就算送出去了：
        · `onPage`：那段词的头 24 字（按豆包渲染后摊平）出现在页面上；
        · 号跃迁：这条对话的地址从"没号 / 临时号"变成服务器真号。豆包只有在**真的收下这一单**
          之后才把 `/chat/`（或 `local_xxx`）换成数字真号，所以它跟"页面上认得出那段词"是两把独立的尺。
      ⚠ 号跃迁要求"提交前手里没有真号"：本来就停在某条对话上时，地址里的号说明不了任何新事。
      ⚠ 页里那份内联写法（sendFn 的 settled）只用来决定"还要不要再点那颗钮"，**成不成由这一句定** ——
        内联那份不许引用模块级 helper（sendFn 也暴露给自测直接调，不经 code() 时 PARTS 不在作用域里），
        所以它是照这一份抄的；抄歪了由下面这条当场拦下，不许悄悄把"没送出去"报成成功。 */
  function 送出去了(gone, onPage, 提交前址, 提交后址) {
    if (!gone) return false;
    if (onPage) return true;
    var 前 = cidOf(提交前址), 后 = cidOf(提交后址);
    if (!后 || isTempId(后)) return false;
    if (前 && !isTempId(前)) return false;      /* 提交前就握着真号 = 这枚号不是这一单新拿到的凭据 */
    return 后 !== 前;
  }

  /** 发送这一步。以前是"找输入框 → 找不到就报错"，可刚点完「新对话」那阵豆包会把输入区重挂一次：
      写词那一刻框还在，紧接着发送这一刻它正好被换掉 → 内容留在页面上、单没送出去
      （2026-10-14 真机：豆包出图失败现场.json stage=send「没找到输入框」）。
      现在：等框等回来（最多 6 秒）→ 回车 → 回看框是不是空了；没空就改点发送钮再试一次；
      框空了说明词没写进去（被重挂抹掉了），如实报出来让调用方重写一遍再发。 */
  function sendFn(opt) {
    var mode = (opt && typeof opt === 'object') ? (opt.mode || 'key') : (opt || 'key');
    /* 只看"框空了"会被新对话的重挂骗过去（框被换成一个全新的空框），
       所以带上提示词的头 24 字：既要从框里消失，也要在对话里出现，才算真送出去了。
       ⚠ #502：这 24 字必须**按豆包渲染后的样子摊平**再比 —— `@[名字]` 会被 ProseMirror 换成提及胶囊，
         框里和页面上都只剩名字、没有 @ 和方括号。老写法只压空白，于是那种提示词
         **一写进框就已经"离开框"了**（gone 当场 true）、页面上又永远认不出（onPage false），
         两条凭据同时失灵：10-29 那两份（535 字）和 11-16 这份（2225 字）就是这个形状，
         而三份的 `seen.url` 全都已经拿到服务器真号 = 单子其实送出去了。
         摊平那三步跟 tipOf 同一份口径（`@[x]`→x、去掉裸 @、压掉空白），同样必须内联。 */
    function 摊平(s) {
      return String(s == null ? '' : s).replace(/@\[([^\]]*)\]/g, '$1').replace(/@/g, '').replace(/\s+/g, '');
    }
    var probe = 摊平((opt && typeof opt === 'object' && opt.want) || '').slice(0, 24);

    /* 配方（T5-B）：输入框与发送钮都由外部带进来（页面里拿不到 AC.Recipe）；
       没带/带空就走下面那套内置认法，行为与今天完全一致 */
    var 框选 = (opt && typeof opt === 'object' && opt.输入框 && opt.输入框.length) ? opt.输入框 : [];
    var 钮选 = (opt && typeof opt === 'object' && opt.发送钮 && opt.发送钮.length) ? opt.发送钮 : [];
    var LIMIT = 6000, t0 = Date.now();
    function box() {
      if (框选.length) {
        for (var i = 0; i < 框选.length; i++) {
          var el = null;
          try { el = document.querySelector(框选[i]); } catch (e) { el = null; }
          if (el) return el;
        }
      }
      return document.querySelector('div.tiptap.ProseMirror')
        || document.querySelector('.ProseMirror')
        || document.querySelector('[contenteditable="true"]');
    }
    function text(el) { return el ? String(el.innerText || el.textContent || '').trim() : ''; }
    function tap(el) {
      var r = el.getBoundingClientRect();
      ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(function (t) {
        el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
      });
    }
    function pressEnter(b) {      try { b.focus(); } catch (e) { void e; }
      ['keydown', 'keypress', 'keyup'].forEach(function (t) {
        b.dispatchEvent(new KeyboardEvent(t, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
      });
    }
    /* 回车送不出去时的那条老退路：在输入框右下方找带 svg 的按钮，按文字打分挑发送钮。
       口径放宽过（2026-10-21 23:20 他那份现场：回车没送走，这条退路也一颗按钮都没找到，只能如实报"没送出去"）：
       老写法只认"输入框正下方 120 像素以内"，豆包把发送钮做进输入框那一行（跟框上下重叠）就全落空。
       现在同一横带里、或者框底下 200 像素内都算，只要求它在框的右半边附近（左半边是加号/模型那些）。
       ⚑ 2026-10-22 15:27 那份现场改了两条：带字又不像发送的钮（「模型 Seedream 5.0」「归档对话」那种）**一分都不给** ——
       原先只"有 svg 就给 1 分"，同分按 DOM 顺序排，结果退路点了模型那颗 = 不但没送出去，还把模型菜单翻开了；
       现在只认两种：字里带 发送/submit/send/生成/创建，或者**整颗没字、只有一枚图标**，
       同分再按"更靠右"排（豆包发送钮就在输入行最右那一头）。 */
    function sendButton(b) {
      var br = b.getBoundingClientRect();
      /* 配方直选优先：服务器钉死了发送钮就先用它（只认看得见、没禁用、不是模式页签的那一颗）。
         一颗都不中才走下面那套打分 —— 配方永远只是"更直的一条路"，不是唯一的路。 */
      if (钮选.length) {
        for (var qi = 0; qi < 钮选.length; qi++) {
          var q = null;
          try { q = document.querySelector(钮选[qi]); } catch (e) { q = null; }
          if (!q) continue;
          var qr = q.getBoundingClientRect();
          if (!qr.width || !qr.height || q.disabled) continue;
          var qs = ((q.getAttribute('aria-label') || '') + (q.getAttribute('title') || '') + (q.textContent || '')).trim().toLowerCase();
          if (/^(对话|图像生成|视频生成|图片生成|ppt生成|更多|模型|豆包|深度思考|快速)/.test(qs)) continue;
          return q;
        }
      }
      var list = [].slice.call(document.querySelectorAll('button,[role="button"]')).filter(function (x) {
        var r = x.getBoundingClientRect();
        if (!r.width || !r.height || x.disabled) return false;
        var inRow = r.bottom > br.top + 8 && r.top < br.bottom;
        var below = r.top >= br.bottom - 8 && (r.top - br.bottom) < 200;
        if (!inRow && !below) return false;
        return r.left + r.width > br.left + br.width * 0.3;
      });
      function label(x) {
        return ((x.getAttribute('aria-label') || '') + (x.getAttribute('title') || '') + (x.textContent || '')).trim().toLowerCase();
      }
      /* 豆包输入行那一排（他 16:0x 那张截图，框里没字时那一头是麦克风、**根本没有发送钮**）：
         ＋｜对话▾｜图像生成｜视频生成｜PPT生成｜更多｜豆包 快速｜🎤
         所以"带生成两个字"绝不能当发送钮 —— 点下去是**切模式**，不是提交这一单。
         只认两种：① 字里带 发送/submit/send；② 整颗没字、只有一枚图标（豆包那个 ↑ 就是这种），
         同分再取更靠右的那颗。 */
      var MODE_TAB = /^(对话|图像生成|视频生成|图片生成|ppt生成|更多|模型|豆包|深度思考|快速)/;
      function score(x) {
        var s = label(x);
        if (s && MODE_TAB.test(s)) return 0;           /* 模式那一排：碰都不许碰 */
        if (/发送|submit|send/.test(s)) return 5;
        if (/^生成$|^创建$|\bsubmit\b/.test(s)) return 4;
        if (s) return 0;                              /* 有别字的一律不当发送钮（模型那颗就长这样） */
        return x.querySelector('svg') ? 1 : 0;        /* 只剩"无字 + 有图标"这一种可能 */
      }
      function right(x) { var r = x.getBoundingClientRect(); return r.left + r.width; }
      list.sort(function (p, q) { return score(q) - score(p) || right(q) - right(p); });
      return list.length && score(list[0]) ? list[0] : null;
    }
    /* 送出没送出的两条凭据：我们那段字**从框里没了** + **出现在页面上**（对话里那条消息）。
       只满足"框空了"不算 —— 新对话重挂也会给一个空框，那正是这次真机踩的坑。
       原来固定睡 500 毫秒再看一眼，那半秒全算进"点了发送到页面动起来"那段（用户 2026-10-21 嫌慢）：
       改成 120 毫秒探一轮、探到就走，最多 2.4 秒（到点照实回报没送走，判据一条没改）。 */
    /* 现场要能看出"这一页上到底有哪些钮、框里到底剩什么"：23:20 那份只写了"输入框没清空"，
       我分不清是豆包换了发送钮的位置、还是我们写进去的字根本没进它的编辑器。这两样跟着失败一起回报。 */
    function nearBtns() {
      var b0 = box(); if (!b0) return [];
      var br = b0.getBoundingClientRect();
      /* 按"离框右端多远"排：发送钮就在输入行那一头，原先照 DOM 顺序砍前 14 颗，
         侧栏那排「归档对话」把名额全占了（2026-10-22 那份现场里看不见发送钮就是这个原因）。 */
      return [].slice.call(document.querySelectorAll('button,[role="button"]')).filter(function (x) {
        var r = x.getBoundingClientRect();
        return r.width && r.height && r.top < br.bottom + 200 && r.bottom > br.top - 20;
      }).sort(function (p, q) {
        var dp = Math.abs(p.getBoundingClientRect().left + p.getBoundingClientRect().width - (br.left + br.width));
        var dq = Math.abs(q.getBoundingClientRect().left + q.getBoundingClientRect().width - (br.left + br.width));
        return dp - dq;
      }).slice(0, 20).map(function (x) {
        var r = x.getBoundingClientRect();
        var t = (x.getAttribute('aria-label') || x.title || (x.innerText || '')).trim().slice(0, 10) || '（无字）';
        return t + (x.querySelector('svg') ? '·图' : '') + (x.disabled ? '·禁用' : '') +
          '@' + Math.round(r.x) + ',' + Math.round(r.y) + ' ' + Math.round(r.width) + '×' + Math.round(r.height);
      });
    }
    function boxInfo() {
      var b0 = box(); if (!b0) return '没有输入框';
      var r = b0.getBoundingClientRect();
      return String(b0.className).slice(0, 28) + ' ' + Math.round(r.width) + '×' + Math.round(r.height) +
        '@' + Math.round(r.x) + ',' + Math.round(r.y) + ' 里剩' + text(b0).length + '字 可编辑=' + b0.isContentEditable;
    }
    /* 焦点证据（2026-10-22 那份现场要的就是这一行）：寄养 / 收起的那一扇常常 document 没有窗口焦点，
       而页面里自己 dispatch 出来的键是**不受信任**的 —— 豆包那位子不认，于是"字明明在框里、回车什么也没发生"。
       参考图那条链为什么一直成：那是主进程 clipboard + wc.paste()，受信任。 */
    function focusInfo() {
      var ae = document.activeElement;
      return 'doc有焦点=' + (document.hasFocus() === true) + ' 活动元素=' +
        String((ae && ae.tagName) || '无') + ' 页面=' + String(document.visibilityState || '');
    }
    function settled(had, how, 前址) {
      return new Promise(function (done) {
        function cid(u) { var m = /\/chat\/([^/?#]+)/.exec(String(u || '')); return m ? m[1] : ''; }
        /* ⚠ 这两式子**自己写一遍**，不用 PARTS 里的 acCid / isTempId：sendFn 也暴露给自测直接调
           （不经 code()，PARTS 那批变量不在作用域里），引用它会在 setTimeout 里抛 ReferenceError ——
           done() 永远不执行，那一个 await 挂死，整套自测停在「点不出新对话」那条后面（2026-10-21 踩过）。
           改的时候两处一起改：模块级那一份在 cidOf(:130) 和 isTempId(:143)。 */
        function 真号(u) {
          var s = cid(u);
          return (!s || /^local_/i.test(s) ||
            /^20\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])[0-2]\d[0-5]\d[0-5]\d$/.test(s)) ? '' : s;
        }
        var 前 = 真号(前址 || '');
        var s0 = Date.now();
        (function tick() {
          var inBox = 摊平(text(box()));
          var page = 摊平((document.body && (document.body.innerText || document.body.textContent)) || '');
          var gone = probe ? inBox.indexOf(probe) < 0 : (inBox.length === 0 || inBox.length < had);
          var onPage = probe ? page.indexOf(probe) >= 0 : true;
          /* 顺手把地址带回去：发送之后豆包才把这条对话的 id 写进地址栏，
             调用方拿它记"这一单落在哪条对话"（开头点新对话拿到的地址还没带 id，见 chain 里 noteChat） */
          var href = String(location.href || '');
          /* ①（#502）第二条**独立**凭据：提交前手里没有真号、这一刻有了 = 豆包收下了这一单。
             ⚠ 页里这一份只决定"还要不要再点那颗发送钮"；成不成由调用方拿模块级 `送出去了` 再定一次
               （两份不一样时当场拦下并写进现场，不许悄悄把"没送出去"报成成功）。 */
          var 后 = 真号(href);
          var 号跃迁 = !!gone && !!后 && 后 !== 前 && !前;
          var 成 = gone && (onPage || 号跃迁);
          /* 发送这一刻 = 这条对话的地址刚写定，也正是"这条对话里本来有哪些图"的最后一张底片。
             按**对话门牌**（/chat/xxxx 那一截）存一份，不是全页共用 window.__acBase —— #199 分时收图
             几单同时在生成，谁那一条的底片必须是谁自己的，共用那份会被最后交单的那单改掉。
             ⚠ 豆包新建那条先挂 local_xxx、服务器真号后来才换上去，所以两边（存和取）都只认这一截。
             ⚠ #502：这道门跟着新判据走（原来只认 `gone && onPage`）—— 那样"靠真号认到的那一单"**存不下底片**，
               下一片收图时那几张参考图会被当成"新出来的结果"（#199/#312 那一族，改一半必炸）。 */
          if (成 && !done.stored && cid(href)) {
            done.stored = true;
            try {
              window.__acBaseOf = window.__acBaseOf || {};
              window.__acBaseOf[cid(href)] = (window.__acBase || []).slice();
            } catch (e) { void e; }
          }
          if (成 || Date.now() - s0 > 2400) {
            return done({ ok: 成, gone: gone, onPage: onPage, 号跃迁: 号跃迁, how: how,
              typed: had, left: inBox.length, url: href, 提交前: 前址 || '', 提交后号: 后,
              词头: probe, settledMs: Date.now() - s0,
              钮: nearBtns(), 框: boxInfo(), 焦点: focusInfo() });
          }
          setTimeout(tick, 120);
        })();
      });
    }
    function attempt(useKey) {
      var b = box();
      if (!b) {
        if (Date.now() - t0 > LIMIT) {
          return Promise.resolve({ error: '等豆包的输入框等了 6 秒没等到（点了「新对话」之后页面还在换）' });
        }
        return new Promise(function (d) { setTimeout(d, 200); }).then(function () { return attempt(useKey); });
      }
      var had = text(b).length;
      if (!had) return Promise.resolve({ error: '输入框是空的：那段提示词没留在框里（页面刚被换掉）', wiped: true });
      /* 按下去**之前**先把这一页的地址抄一份：①那条凭据（提交前没真号、提交后有）要拿它比。
         抄在按键之后就来不及了 —— 豆包常在几百毫秒里就把号换上，比不出"跃迁"。 */
      var 前址 = String(location.href || '');
      if (!useKey) {
        var btn = sendButton(b);
        if (!btn) return Promise.resolve({ error: '找不到发送按钮，也没能回车送出' });
        tap(btn);
        return settled(had, '按钮「' + ((btn.getAttribute('aria-label') || '') + (btn.textContent || '')).trim().slice(0, 8) + '」', 前址);
      }
      pressEnter(b);
      return settled(had, '回车', 前址).then(function (r) {
        if (r.ok || mode !== 'key') return r;
        var btn2 = sendButton(box() || b);
        if (!btn2) return r;
        tap(btn2);
        return settled(had, '回车没送走，改点按钮「' + ((btn2.getAttribute('aria-label') || '') + (btn2.textContent || '')).trim().slice(0, 8) + '」', 前址);
      });
    }
    /* mode='check'：一颗钮都不按、一个键都不发，只拿**同一份凭据**回看"这一段字离开框了吗、
       出现在对话里了吗"。给"主进程代打代按"那一回用 —— 打和按都是主进程干的（受信事件），
       这里只判，所以那一回也绝不会把"没送出去"报成成功。 */
    if (mode === 'check') {
      var b1 = box();
      if (!b1) return Promise.resolve({ error: '回看时没找到输入框（页面又被换了）' });
      /* ⚠ 回看这一趟**不许**用"号跃迁"那条凭据：字是主进程代打代按送出去的，回看开始时这一页
         早就停在那条对话上了（地址里已经有号），拿它当"这一单新拿到的真号"等于凭空多一条绿灯。
         所以把**当前**地址当提交前地址交下去 —— 前后同一枚号 ⇒ 号跃迁必为 false，
         这一趟仍然只认"那段词在页面上出现了没有"。 */
      return settled(text(b1).length, '回看', String(location.href || ''));
    }
    return attempt(mode !== 'button');
  }

  /** 主进程代打代按之前：把光标放进豆包的输入框、并**选中框里已有的全部内容**。
      选中是必须的 —— `wc.paste()` 是"替换选区"，不先选中会把提示词接成两份，
      那一单就变成"同一句发了两遍"（豆包那边两次计费）。 */
  function selectBoxFn() {
    var b = document.querySelector('div.tiptap.ProseMirror')
      || document.querySelector('.ProseMirror')
      || document.querySelector('[contenteditable="true"]');
    if (!b) return { ok: false, error: '没找到输入框' };
    try { b.scrollIntoView({ block: 'center' }); b.focus(); } catch (e) { void e; }
    var had = String(b.innerText || b.textContent || '').length;
    try {
      var sel = window.getSelection(), rg = document.createRange();
      rg.selectNodeContents(b);
      sel.removeAllRanges();
      sel.addRange(rg);
    } catch (e) { return { ok: false, error: '选中框里那一段失败：' + String((e && e.message) || e), had: had }; }
    var ae = document.activeElement;
    return { ok: true, tag: 'acSelBox', had: had, 焦点: 'doc有焦点=' + (document.hasFocus() === true) +
      ' 活动元素=' + String((ae && ae.className || ae && ae.tagName) || '无') };
  }

  /** 粘贴要有焦点：先把光标落进豆包的输入框（顺手点一下，contenteditable 有时得点了才认焦点），
      主进程那边 clipboard + webContents.paste() 才会进到框里而不是别处。 */
  function focusFn() {
    var box = document.querySelector('div.tiptap.ProseMirror')
      || document.querySelector('.ProseMirror')
      || document.querySelector('[contenteditable="true"]');
    if (!box) return { ok: false, why: 'acFocus：没找到输入框' };
    try { box.focus(); } catch (e) { void e; }
    var r = box.getBoundingClientRect();
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(function (t) {
      box.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, clientX: r.left + 10, clientY: r.top + r.height / 2 }));
    });
    try { box.focus(); } catch (e2) { void e2; }
    /* 豆包那一页的输入区是**两叠**（一枚 textarea 和这个 contenteditable 叠在同一个方块里）。
       `wc.paste()` 打的是"当前活动元素"：活动元素要是那枚 textarea，图片粘进去就没了（textarea 装不了图）
       —— 参考图传不上去最像就是断在这里。所以粘图之前把光标真放进框内文字的**末尾**，
       并顺手把那枚 textarea 的焦点退掉。 */
    var 抢回 = '没抢';
    try {
      var ae = document.activeElement;
      if (ae && ae !== box && /TEXTAREA|INPUT/i.test(String(ae.tagName || ''))) { ae.blur(); 抢回 = '退了' + ae.tagName; }
      box.focus();
      var sel2 = window.getSelection(), rg2 = document.createRange();
      rg2.selectNodeContents(box); rg2.collapse(false);
      sel2.removeAllRanges(); sel2.addRange(rg2);
      抢回 += '→光标在框内末尾';
    } catch (e3) { 抢回 += '抛错'; }
    var ae2 = document.activeElement;
    return { ok: true, acFocus: 1, 抢回: 抢回,
      活动: ae2 ? (String(ae2.tagName || '') + '.' + String(ae2.className || '').split(/\s+/)[0]).slice(0, 34) : '无' };
  }

  /** 粘完参考图「框里到底有几张」：数输入框那一片里**新出现的**图片节点 —— 写提示词那一步
      （insertFn）留过一份全页 img/video 的底账 `window.__acBase`，刚粘进来的附件地址不在那份底账里。
      豆包把附件画在框内还是框上方那一排，在这台机器上说不准，所以两处都数一份带回去。
      ⚠ 这一份**只作诊断**（跟着现场一起导出），不参与"这一单发得出去吗"的判断 —— 数不到不等于没粘上，
      拿它当闸会把好端端的单拦死。 */
  function attachFn() {
    var base = window.__acBase || [];
    var box = document.querySelector('div.tiptap.ProseMirror')
      || document.querySelector('.ProseMirror')
      || document.querySelector('[contenteditable="true"]');
    function news(el) {
      if (!el) return [];
      return [].slice.call(el.querySelectorAll('img,video'))
        .map(function (x) { return x.currentSrc || x.src || ''; })
        .filter(function (s) { return s && base.indexOf(s) < 0; });
    }
    var inner = news(box), wide = inner, scope = box;
    for (var i = 0; i < 4 && scope; i++) {
      scope = scope.parentElement;
      var n = news(scope);
      if (n.length > wide.length) wide = n;
    }
    /* 附件不一定是 <img>：豆包也可能画成一张带背景图的卡片、或一个 class 里带 upload/attach/preview
       的小卡。数不到不等于没粘上，所以这两样一起数一份，免得拿一个错口径当"没粘上"。 */
    var chips = 0;
    if (scope) {
      chips = [].slice.call(scope.querySelectorAll('[class*="upload"],[class*="attach"],[class*="preview"],[class*="image"],[class*="file"]'))
        .filter(function (x) {
          var s = x.getAttribute && (x.getAttribute('style') || '');
          return /url\(/.test(s) || (x.querySelector && x.querySelector('img,svg,video'));
        }).length;
    }
    /* 粘贴落点：`wc.paste()` 打的是那一页**当前活动元素**上。豆包那一页的输入区是两叠
       （textarea 和 contenteditable 同一个方块），活动元素要是 textarea，图片粘进去就等于丢了
       —— 这一格就是拿来判这个的（他 20:03 那份 `选中.焦点` 里活动元素正是 textarea）。 */
    var ae = document.activeElement, r = box && box.getBoundingClientRect ? box.getBoundingClientRect() : null;
    var on = r && document.elementFromPoint ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
    function who(x) { return x ? (String(x.tagName || '') + '.' + String(x.className || '').split(/\s+/)[0]).slice(0, 34) : '无'; }
    /* 那一页到底有没有一枚 `input[type=file]`：有的话，参考图就不必再赌"粘贴它收不收"，
       可以让主进程用调试协议直接把文件塞进那枚框里（DOM.setFileInputFiles）。
       ⚠ accept 这一格以前截在 40 字 —— 正好把"到底收不收图片"截掉了（现场只看到 `.pdf,.txt,…,.pp`），
          所以我们一直不知道有没有这条落点。现在给到 140 字并顺手算一格 `收不收图`。 */
    var fi = [].slice.call(document.querySelectorAll('input[type=file]')).map(function (x) {
      var rr = x.getBoundingClientRect ? x.getBoundingClientRect() : {};
      var 接 = String(x.accept || '');
      return { accept: 接.slice(0, 140), 收不收图: /image|\*\/\*|\.(png|jpe?g|webp|gif|bmp)/i.test(接),
        看得见: !!(rr.width && rr.height), 多张: !!x.multiple };
    });
    /* 第四档：豆包现在的附件是**一张小卡**（`div.card-…` + `aria-label`=文件名，图是背景图、里面没有 img）。
       前三档全是 img 口径，一张都数不到 —— 2026-11-11 两份现场里「主进程粘上 1 张、页上认下 0」就是它。
       真机量过：54×54、挂在输入框上方约 112px。所以只在框上方那一条带里认（竖直 −140~+8），
       横向落在框那一格左右各放宽 48；排掉侧栏会话封面（祖先有 /chat/ 链接或 conversation 容器），
       只数最外层；同名两张按「名字+取整坐标」分开算（两张参考图都叫 image.png）。
       ⚠ 同一个带里还有一态：**卡已经挂出来、文件名还没写上**（豆包正在传那一张）。旧写法 `if (!名) continue`
       把它整个跳过 → 从第一眼到最后一眼恒 0 → 参考闸把"其实在传"当"没粘上"拦下（11-12 616/副本 的两种病之一）。
       所以无名那一部分单独数一档 `无名卡`：**只用来定因和继续等，绝不用来放行**（放不放行只认有名那档，
       拿它放行就又回到 585 那份"图没传完就按回车"）。 */
    var 卡读 = { n: 0, 样例: [] }, 无名读 = { n: 0, 样例: [] };
    try {
      var rb = box && box.getBoundingClientRect ? box.getBoundingClientRect() : null;
      if (rb && rb.width && rb.height) {
        var 左 = rb.left - 48, 右 = rb.right + 48, 上边 = rb.top - 140, 下边 = rb.top + 8;
        var 候选 = [].slice.call(document.querySelectorAll('[class*="card-"],[class*="card_"]'));
        var 命中 = [], 无名 = [];
        for (var ci = 0; ci < 候选.length; ci++) {
          var el = 候选[ci], 名 = '';
          try { 名 = String(el.getAttribute('aria-label') || ''); } catch (e1) { 名 = ''; }
          if (!名 && el.querySelector) {
            var 内名 = el.querySelector('[aria-label]');
            try { 名 = 内名 ? String(内名.getAttribute('aria-label') || '') : ''; } catch (e2) { 名 = ''; }
          }
          var rr2; try { rr2 = el.getBoundingClientRect(); } catch (e3) { continue; }
          if (!rr2 || rr2.width < 40 || rr2.height < 40 || rr2.width > 200 || rr2.height > 200) continue;
          var ccx = rr2.left + rr2.width / 2, ccy = rr2.top + rr2.height / 2;
          if (ccx < 左 || ccx > 右 || ccy < 上边 || ccy > 下边) continue;
          var 走 = el, 侧栏 = false;
          for (var up = 0; up < 6 && 走 && 走 !== document.body; up++) {
            var cls = String(走.className || '');
            if (/conversation|sidebar|chat-item|session/i.test(cls)) { 侧栏 = true; break; }
            if (String(走.tagName || '').toUpperCase() === 'A' &&
                /\/chat\//.test(String((走.getAttribute && 走.getAttribute('href')) || ''))) { 侧栏 = true; break; }
            走 = 走.parentElement;
          }
          if (侧栏) continue;
          if (名) 命中.push({ el: el, r: rr2, 名: 名 });
          else {
            /* 没名字得有个"这确实是一张附件卡"的正凭据才算，不然页面上一堆 card-… 会把这一档撑虚：
               背景图 / 里面有 img·svg·video / class 写着上传那一类，三选一。 */
            var st = (el.getAttribute && el.getAttribute('style')) || '';
            var 有料 = /url\(/.test(st) || (el.querySelector && el.querySelector('img,svg,video')) ||
              /upload|attach|preview|progress|loading/i.test(String(el.className || ''));
            if (有料) 无名.push({ el: el, r: rr2 });
          }
        }
        var 外 = 命中.filter(function (x) {
          return !命中.some(function (y) { return y !== x && y.el.contains && y.el.contains(x.el); });
        });
        var 见 = {}, 单 = [];
        for (var wi = 0; wi < 外.length; wi++) {
          var x = 外[wi];
          var kk = x.名 + '@' + Math.round(x.r.left) + ',' + Math.round(x.r.top);
          if (见[kk]) continue;
          见[kk] = 1; 单.push(x);
        }
        var 外无 = 无名.filter(function (x) {
          return !无名.some(function (y) { return y !== x && y.el.contains && y.el.contains(x.el); }) &&
            !单.some(function (n) { return n.el.contains && n.el.contains(x.el); });
        });
        var 见无 = {}, 单无 = [];
        for (var vi = 0; vi < 外无.length; vi++) {
          var xv = 外无[vi];
          var kv = Math.round(xv.r.left) + ',' + Math.round(xv.r.top);
          if (见无[kv]) continue;
          见无[kv] = 1; 单无.push(xv);
        }
        卡读 = { n: 单.length, 样例: 单.slice(0, 3).map(function (x) {
          return { 名: x.名.slice(0, 30), x: Math.round(x.r.left), y: Math.round(x.r.top), w: Math.round(x.r.width) };
        }) };
        无名读 = { n: 单无.length, 样例: 单无.slice(0, 3).map(function (x) {
          return { x: Math.round(x.r.left), y: Math.round(x.r.top), w: Math.round(x.r.width) };
        }) };
      }
    } catch (e4) { 卡读 = { n: 0, 样例: [], 抛错: String((e4 && e4.message) || e4).slice(0, 60) }; }
    return { acAttach: 1, 框里: inner.length, 那一排: wide.length, 卡片: chips,
      小卡: 卡读.n, 小卡样例: 卡读.样例, 无名卡: 无名读.n, 无名样例: 无名读.样例,
      活动: who(ae), 点心: who(on), 框字: box ? String(box.innerText || '').replace(/\s+/g, '').length : -1,
      文件框: fi.length ? fi.slice(0, 3) : '没有',
      样例: (wide.length ? wide : inner).slice(0, 2).map(function (s) { return String(s).slice(0, 30); }) };
  }

  /** 那几档怎么取数：**小卡是结构化那一档，>0 就只信它**（别跟 img 三档取 max —— 虚高比读不到更坏）。
      三档 img 口径全 0 时才退回它们（豆包哪天又把附件画回 img，这一档照样接得住）。 */
  function 数页上(读) {
    if (!读) return -1;
    var 卡 = +读.小卡;
    if (卡 === 卡 && 卡 > 0) return 卡;
    var n = -1;
    [读.框里, 读.那一排, 读.卡片].forEach(function (v) { v = +v; if (v === v && v > n) n = v; });
    return n;
  }

  /** 把参考图交给豆包那一页之后"等它真挂出来"的时间（2026-11-12 真机 585：2.5 秒到点就按了回车，
      两张图还没传完 —— 发出去的消息里就没有参考图）。小卡口径准了之后，这段等待才有意义：
      每张最多 `每张` 毫秒、最后再等 `最后` 毫秒，整段硬上限 16 秒（g.贴图等Ms 可覆盖；
      11-12 副本那单两张 5MB 图 8 秒没挂出来 —— 这只放宽"卡住那一路"，健康那一路数够当场就走）。
      到点仍没挂出来：读数照实记，发不发由 `参考闸` 判（不重复交 —— 重复交会挂两张一样的）。
      自测把这个调小（`AC.webGen.贴图等.每张 = 200`），跑得快。
      ⚠ 11-12 #478 起参考图走**页面自己的文件框**（一整批一次交、主进程 CDP 一手），
         以前那个"两张之间至少隔 900 毫秒"（剪贴板一条会粘两下、第二下被吃掉）跟着删了。 */
  var 贴图等 = { 每张: 3000, 最后: 5000 };

  /* ---------------- 整段参考视频交给豆包那一页（用户 2026-11-05 点名：文本卡引用视频，
       Muse 那条早就送整段了（#338），豆包这一条还在只送首帧 —— 同一张卡换个渠道就得换个结果，说不通）。
       ⚠ 页里这几段是"探针 + 交件"那一套，跟 douProbe.cjs 量过的同一形状：
       ① 装探头 = 把 HTMLInputElement.prototype 的 click / showPicker 换成"记下这枚框、**不开系统文件框**"的替身
          （原生文件框注入脚本根本碰不到，这是唯一能拿到"它自己要用的那一枚框"的正规路子）；
       ② 按内容认那颗「上传」：认不出就**绝不去点**（把候选清单带回去，不许一条条翻他的页）；
       ③ 弹出来那条菜单里**只有一条**写着「视频」才点它（两条以上说不清是哪一条 = 不点）；
       ④ 探头把那一枚框打上 data-ac-p 标记 → 主进程用 CDP 的 DOM.setFileInputFiles 把**盘上那段真文件**交给它，
          页面自己的上传流程原样跑起来（不冒充用户、不绕它的限制）；
       ⑤ 摘探头（无论成没成都要摘，桩留在页上等于给别人的页挖坑）。
       ⚠ 全程不打字、不按回车、不点发送。 */
  var 视框标 = 'data-ac-p';
  function 视探头Fn() {
    var P = HTMLInputElement.prototype;
    window.__acV = window.__acV || { 抓: [], 原点: null, 原选: null };
    if (!window.__acV.原点) { window.__acV.原点 = P.click; }
    function 记(el) {
      var r = el.getBoundingClientRect();
      el.setAttribute('data-ac-p', '1');
      window.__acV.抓.push({
        t: Date.now(), accept: String(el.accept || '').slice(0, 120), 多张: !!el.multiple,
        看得见: !!(r.width && r.height), 类: String(el.className || '').slice(0, 40)
      });
    }
    P.click = function () { if (this.type === 'file') { 记(this); return; } return window.__acV.原点.apply(this, arguments); };
    var 有选 = typeof P.showPicker === 'function';
    if (有选) {
      if (!window.__acV.原选) { window.__acV.原选 = P.showPicker; }
      P.showPicker = function () { if (this.type === 'file') { 记(this); return; } return window.__acV.原选.apply(this, arguments); };
    }
    return { 装了: true, 有showPicker: 有选 };
  }
  function 视读数Fn() { return { 抓: (window.__acV && window.__acV.抓) || [], 有几枚框: document.querySelectorAll('input[type=file]').length }; }
  function 视摘探头Fn() {
    var P = HTMLInputElement.prototype, s = window.__acV || {}, 恢 = 0;
    if (s.原点) { P.click = s.原点; 恢++; }
    if (s.原选) { P.showPicker = s.原选; 恢++; }
    [].slice.call(document.querySelectorAll('input[type=file][' + 'data-ac-p' + ']')).forEach(function (x) { x.removeAttribute('data-ac-p'); });
    try { delete window.__acV; } catch (e) { window.__acV = null; }
    return { 恢复几样: 恢, 还标着几枚: document.querySelectorAll('input[type=file][data-ac-p]').length };
  }
  /** 认那颗「上传」并点它。⚠ 范围按**同一排**扫（竖直 ±140 像素 **且** 横向落在输入框那一格、左右各放宽 48），
      不是"往上数四格"：11-05 16:50 探针在豆包页上量到 `框在:true 框宽:328 四格内可见控件:0` —— 四格那套是
      Muse 页的形状，照搬到豆包就是空扫、永远"认不出"。
      ⚠ 横向那一条也是 11-05 16:50 那趟量出来的：只卡竖直带会把侧栏最下面那行扫进来（头像 x:17、齿轮 x:184），
        而那颗「+」在 x:253、输入框 x:263 —— 上一版"最靠左的小图标钮"因此点到了头像（`rounded-full object-cover`）。
      认法两档都写进现场：
      ① 按内容（文字 / aria / title / class 里写着「上传、附件」这类话）；
      ② 内容一条都对不上时，才退到"那一排最靠左、落在输入框左半区、身上带图标的那颗小钮"
        （实拍里「+」就在最左 @253，对话 / 项目 / ··· / 麦克风都在它右边）。
      ⚠ 点下去由**探头验**（那一枚框到底有没有被页面自己点开过）：没抓到就等于点错了，照实说并退回首帧。
      语音 / 发送 / 模式那颗点错就是开录音或真发东西，所以 不 那一档先拦。 */
  function 视点上传Fn(opt) {
    var box = document.querySelector('div.tiptap.ProseMirror') || document.querySelector('.ProseMirror') ||
      document.querySelector('[contenteditable="true"]');
    if (!box) return { 点了: false, 因: '没有输入框', 候选: [] };
    var r = box.getBoundingClientRect();
    var 中y = r.y + r.height / 2, 左 = r.x - 48, 右 = r.x + r.width + 48;
    function 在这一排(rr) {
      if (!rr.width || !rr.height) return false;
      if (Math.abs(rr.y + rr.height / 2 - 中y) > 140) return false;
      if (rr.width > 400 || rr.height > 120) return false;
      return (rr.x + rr.width) > 左 && rr.x < 右;
    }
    var 候选 = [], 见 = [], 挑着 = null, 认法 = '', 最左 = null;
    /* 配方（T5-B）优先：服务器钉死了上传钮就先用它。仍然只认看得见、不是语音/发送/模式那一类；
       点下去到底对不对，由上面那枚探头验（没抓拿到文件框就照旧退回首帧）—— 配方不跳过验。 */
    var 钮选 = (opt && opt.选 && opt.选.length) ? opt.选 : [];
    for (var qi = 0; qi < 钮选.length && !挑着; qi++) {
      var q = null;
      try { q = document.querySelector(钮选[qi]); } catch (e) { q = null; }
      if (!q) continue;
      var 归q = (q.closest && q.closest('button,[role="button"]')) || q;
      var rrq = 归q.getBoundingClientRect();
      if (!rrq.width || !rrq.height) continue;
      var 文q = String(归q.innerText || 归q.textContent || '').replace(/\s+/g, '').slice(0, 20);
      var 气q = String(归q.getAttribute('aria-label') || '').slice(0, 30);
      var 题q = String(归q.getAttribute('title') || '').slice(0, 30);
      var 类q = String(归q.className && 归q.className.baseVal !== undefined ? 归q.className.baseVal : (归q.className || '')).slice(0, 60);
      if (/语音|麦克风|发送|模式|生成|设置|历史|删除|关闭|表情|microphone|send/i.test(文q + 气q + 题q + 类q)) continue;
      挑着 = 归q; 认法 = '按配方认的';
    }
    [].slice.call(document.querySelectorAll('button,[role="button"],[class*="upload"],[class*="add"],[class*="plus"],svg,img')).forEach(function (el) {
      /* ⚠ 认的是**它归属的那一颗按钮**：豆包那颗「+」身上一句话都没有，只装着一枚 18×18 的 svg。
         拿那枚 svg 当按钮认，就会在"外面那颗其实写着语音"时点到 svg —— 事件照冒泡把录音开起来
         （这一条是摆进自测 fixture 才露出来的：那一臂断言"一个都不点"，svg 一被点就破功）。 */
      var 归 = (el.closest && el.closest('button,[role="button"]')) || el;
      if (见.indexOf(归) >= 0) return;
      var rr = 归.getBoundingClientRect();
      if (!在这一排(rr)) return;
      见.push(归);
      var 文 = String(归.innerText || 归.textContent || '').replace(/\s+/g, '').slice(0, 20);
      var 气 = String(归.getAttribute('aria-label') || '').slice(0, 30);
      var 题 = String(归.getAttribute('title') || '').slice(0, 30);
      var 类 = String(归.className && 归.className.baseVal !== undefined ? 归.className.baseVal : (归.className || '')).slice(0, 60);
      if (候选.length < 20) { 候选.push({ 文: 文, 气: 气, 题: 题, 类: 类, x: Math.round(rr.x), y: Math.round(rr.y), w: Math.round(rr.width), h: Math.round(rr.height) }); }
      var 是 = /上传|附件|添加图片|上传图片|添加素材/.test(文 + 气 + 题) || /(upload|attach|add-?file|plus|addimg)/i.test(类);
      var 不 = /语音|麦克风|发送|模式|生成|设置|历史|删除|关闭|表情|microphone|send/i.test(文 + 气 + 题 + 类);
      if (是 && !不 && !挑着) { 挑着 = 归; 认法 = '按内容认的'; }
      var 带图标 = (归.tagName === 'svg' || 归.tagName === 'IMG' || 归.tagName === 'I') ||
        !!(归.querySelector && 归.querySelector('svg,img,i'));
      if (!挑着 && 带图标 && !文 && !气 && !题 && rr.width <= 44 && rr.height <= 44 &&
        (rr.x + rr.width / 2) < (r.x + r.width / 2) && (!最左 || rr.x < 最左.x)) 最左 = { el: 归, x: rr.x };
    });
    if (!挑着 && 最左) { 挑着 = 最左.el; 认法 = '按位置认的：那一排（横向也卡了）最靠左的那颗带图标的小钮'; }
    if (!挑着) return { 点了: false, 候选: 候选, 框: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width) } };
    var 记 = { 文: 挑着.innerText ? String(挑着.innerText).slice(0, 10) : '', 气: String(挑着.getAttribute('aria-label') || '').slice(0, 20) };
    挑着.click();
    return { 点了: true, 那颗: 记, 认法: 认法, 候选: 候选 };
  }
  /** 那条上传菜单里数「视频」那一条：正好一条才点（两条以上说不清是哪一条），图片那一条的颗数顺手带回去。 */
  function 视点视频项Fn() {
    var 项 = [].slice.call(document.querySelectorAll(
      '[role="menuitem"],[role="option"],[class*="menu"] li,[class*="Menu"] li,[class*="dropdown"] [class*="item"],[class*="popup"] li,[class*="Popover"] li,[class*="panel"] li'));
    function 那类(正, 反) {
      return 项.filter(function (el) {
        var r = el.getBoundingClientRect();
        var 文 = String(el.innerText || el.textContent || '').replace(/\s+/g, '');
        return r.width && r.height && 文.length <= 12 && 正.test(文) && !(反 && 反.test(文));
      });
    }
    var 视 = 那类(/视频/, /生成|模板|做视频|视频号/), 图 = 那类(/图片|照片/), 单 = [];
    项.forEach(function (el) {
      var r = el.getBoundingClientRect();
      var 文 = String(el.innerText || el.textContent || '').replace(/\s+/g, '');
      if (r.width && r.height && 文 && 文.length <= 12 && 单.length < 24) 单.push(文);
    });
    if (视.length !== 1) return { 点了: false, 视频项几条: 视.length, 图片项几条: 图.length, 菜单: 单 };
    var 文 = String(视[0].innerText || '').replace(/\s+/g, '').slice(0, 12);
    视[0].click();
    return { 点了: true, 文案: 文, 图片项几条: 图.length, 菜单: 单 };
  }
  /** 那一排此刻挂着几件（交视频前后各数一眼，只比差值 —— 绝对数永远分不清是这一单挂的还是上一单留的）。
      ⚠ 顶栏那枚头像 <video> 混在页上（#326 栽过），所以只在**输入框那一片**里数。
      ⚠ 那一片按**同一排**算（竖直 ±140、横向落在输入框那一格左右各放宽 48），跟 视点上传Fn 同一档：
        两处范围不一致就会出现"点的是那一排、数的是整页"这种对不上的账。 */
  function 视件数Fn() {
    var box = document.querySelector('div.tiptap.ProseMirror') || document.querySelector('.ProseMirror') ||
      document.querySelector('[contenteditable="true"]');
    if (!box) return { 框在: false, 框里图: -1, 那一排卡: 0, 那一排视频: 0 };
    var r = box.getBoundingClientRect();
    var 中y = r.y + r.height / 2, 左 = r.x - 48, 右 = r.x + r.width + 48;
    function 在这一排(el) {
      var rr = el.getBoundingClientRect();
      if (!rr.width || !rr.height) return false;
      if (Math.abs(rr.y + rr.height / 2 - 中y) > 140) return false;
      return (rr.x + rr.width) > 左 && rr.x < 右;
    }
    var 卡 = 0, 影 = 0;
    [].slice.call(document.querySelectorAll(
      '[class*="upload"],[class*="attach"],[class*="preview"],[class*="file"],[class*="attachment"],video')).forEach(function (el) {
        if (!在这一排(el)) return;
        if (String(el.tagName || '').toUpperCase() === 'VIDEO') 影++; else 卡++;
      });
    return { 框在: true, 框里图: box.querySelectorAll('img').length, 那一排卡: 卡, 那一排视频: 影 };
  }
  /* 参考视频交出去之后要**等它传**（Muse 那一趟 11-01 23:32 的现场：交完 178 毫秒就按回车，
     12.6MB 那段还在路上，人家回了一句"没收到任何视频" —— 同一道坎豆包也一样）。
     三样都满足才交回车：挂上的件数够、至少等过这一档地板、数字连着几眼不再变；封顶超了照实说、退回首帧。
     比 Muse 那一档收一点（豆包那一趟还排在"写词之后、回车之前"，焦点占着整扇窗）：地板 4 秒、封顶 20 秒。 */
  var DOU_VIDEO_FLOOR_MS = 4000;
  var DOU_VIDEO_QUIET = 3;
  var DOU_VIDEO_SETTLE_MS = 20000;
  /* 11-05 17:10 探针在他真那一页量到的事实（--douprobe，详情 %TEMP%\ac-douprobe.json）：
     页上两枚上传框的 accept 分别只写 文档+图片+音频 / 文档+图片+代码，**没有一档带 video**；
     拿 CDP 硬把一段真 mp4 交给第一枚，它自己的 change 处理当场回一句「不支持 "….mp4" 的文件类型」，
     那一排一件也没多。所以豆包这一条**送不进整段视频**，不是我们没送 —— 这一行照抄进现场，
     让他一眼看出该找谁（哪天它开始收了，把这一行删掉就是）。 */
  var DOU_实测 = '11-05 实测：豆包那一页的上传框不收视频（它自己回过「不支持 xxx.mp4 的文件类型」），所以这一单只交得了首帧那张图';
  function dou传完了(已等ms, 连停, 多, 该) {
    return 多 >= 该 && 已等ms >= DOU_VIDEO_FLOOR_MS && 连停 >= DOU_VIDEO_QUIET;
  }
  /* 视频那一笔并进「参考图」那本账的算法：**退回首帧的那几件不再算进 want** ——
     那几张已经顺着 refs 当普通参考图交出去了、也在上面那笔账里数过一遍，再算就是凭空多一道缺口
     （面板那句「要传 4 张，只粘上 3 张」他照着这行字来问过）。 */
  function dou记账(视况) {
    return { want: Math.max(0, (视况 && 视况.want || 0) - ((视况 && 视况.退帧) || []).length),
      ok: (视况 && 视况.ok) || 0 };
  }

  /** 每次发送前先在豆包页面点「新对话」：一个节点一条对话
      （2026-10-14 用户要求："每新建节点，点击发送，都是在豆包页面，先点击新对话，再提交内容"）。
      只认**整段文字正好是**「新对话」那几个字的可见控件 —— 侧栏历史对话的标题里也含"对话"，
      按"包含"去点就会把窗口跳到别的会话里（这条链路为这个栽过一次）。
      外层容器和里面的钮文字一样，所以取最深的那个（点外层等于没点）。
      点完要等页面真换过来：输入框重新出现、而且是空的才算好；找不到就如实回报，不拦生成。 */
  function newChatFn(opt) {
    var settle = (opt && opt.settleMs) || 700;
    var limit = (opt && opt.ms) || 5000;
    var 空页等 = (opt && opt.layoutMs) || 8000;
    var 半页等 = (opt && opt.foundMs) || 2500;
    var words = ['新对话', '新建对话', '新会话', '开新对话', '开启新对话'];
    function norm(s) { return String(s == null ? '' : s).replace(/\s+/g, '').toLowerCase(); }
    var ws = words.map(norm);
    function textOf(el) { return norm(el.textContent || ''); }
    function labelOf(el) {
      return norm((el.getAttribute && el.getAttribute('aria-label')) || '') ||
        norm((el.getAttribute && el.getAttribute('title')) || '');
    }
    function shown(el) {
      var r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.top < window.innerHeight && r.bottom > 0;
    }
    function composer() {
      return document.querySelector('div.tiptap.ProseMirror')
        || document.querySelector('.ProseMirror')
        || document.querySelector('[contenteditable="true"]');
    }
    function 挑那颗() {
      var hits = [].slice.call(document.querySelectorAll('button,[role="button"],a,div,span,li')).filter(function (el) {
        if (!shown(el)) return false;
        var t = textOf(el), l = labelOf(el);
        return ws.some(function (w) { return t === w || (l && l === w); });
      });
      var deep = hits.filter(function (el) {
        return !hits.some(function (o) { return o !== el && el.contains(o); });
      });
      return deep[0] || null;
    }
    function 钮清单() {
      return [].slice.call(document.querySelectorAll('button,[role="button"],a')).filter(shown)
        .map(function (b) { return (textOf(b) || labelOf(b)).slice(0, 12); })
        .filter(Boolean).slice(0, 24);
    }
    /** 点下去，再等页面真换过来（输入框重新出现、而且是空的才算好）。
        `排了` = 点之前为它等了多久排版（现场里要看得见这一眼是"页面还没加载"还是"豆包改版"）。
        ⚠ 旧写法把两种完全不同的病合成一句「输入框一直不空 / 一直在换」（他 2026-11-04 01:47 那份就是），
        我看不出该再点一次还是该照实说，所以现在分成 `因`：
          · `在换` = 框是空的，但豆包一遍遍把输入区重挂，同一块攒不够 settle 毫秒 → 那一页还没定，值得再点一次；
          · `有字` = 框里真躺着一段字（多半是上一张卡没送出去的那段词）→ **绝不替他清**，把那截字印进现场；
          · `没框` = 点完输入区压根没回来。 */
    function 等空档(el, word, 排了, 限, 第几回) {
      var r0 = el.getBoundingClientRect();
      ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(function (t) {
        el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, clientX: r0.left + r0.width / 2, clientY: r0.top + r0.height / 2 }));
      });
      var url0 = location.href, t0 = Date.now(), last = null, since = Date.now();
      var 上一块 = null, 换了几次 = 0, 框里的字 = '';
      return new Promise(function (done) {
        (function check() {
          var box = composer();
          var empty = !!box && !(box.innerText || box.textContent || '').trim();
          if (box && box !== 上一块) { 上一块 = box; 换了几次++; }
          if (box && !empty) {
            var 字 = String(box.innerText || box.textContent || '').replace(/\s+/g, '');
            if (字.length) 框里的字 = 字.slice(0, 80);
          }
          /* 要的是"**同一个**输入框连续 settle 毫秒都在、而且一直是空的"：
             点完新对话豆包会把输入区重挂一遍，挂之前那个框是旧页面的，写进它的字会被抹掉 */
          if (!empty || box !== last) { last = empty ? box : null; since = Date.now(); }
          var waited = Date.now() - t0;
          if (last && Date.now() - since >= settle) {
            done({ tag: 'acNewChat', ok: true, word: word, waited: waited, 排版等了: 排了,
              点了几回: 第几回, 框换了几次: 换了几次, url: location.href,
              how: location.href !== url0 ? '点了「' + word + '」，地址换成了新对话' : '点了「' + word + '」，输入框是空的（可能本来就在新对话）' });
            return;
          }
          if (waited > 限) {
            var 因 = !box ? '没框' : (框里的字 ? '有字' : (换了几次 > 1 ? '在换' : '没定'));
            done({ tag: 'acNewChat', ok: false, word: word, waited: waited, 排版等了: 排了,
              点了几回: 第几回, 因: 因, 框换了几次: 换了几次, 框里的字: 框里的字, url: location.href,
              how: 因 === '没框' ? '点了「' + word + '」之后没等到输入框'
                : 因 === '有字' ? '点了「' + word + '」但输入框里一直有字（我没替你清：「' + 框里的字.slice(0, 40) + '」）'
                : 因 === '在换' ? '点了「' + word + '」但输入框一直在重挂（' + 换了几次 + ' 次，同一块攒不够 ' + settle + ' 毫秒）'
                : '点了「' + word + '」后输入框一直是空的却没定下来（这一页在换东西）' });
            return;
          }
          setTimeout(check, 100);
        })();
      });
    }
    /* 找不到那颗**不许当场判死**：抽屉刚把这一扇挂出来的那一瞬间，豆包那份 SPA 还没排版，
       `getBoundingClientRect()` 全是 0，一颗控件都"看不见"（他 2026-11-03 01:00 那份现场：注入
       35 毫秒就回"页面上没有写着「新对话」的按钮"、`钮 = []`，而同一份现场里「挂上了 = 是（号 19）」、
       地址也已经在 doubao.com/chat/ 上了）。一颗控件都没有 = 那一页还在加载，再等它排一会儿；
       已经有控件却没这一颗 = 那一页长得不一样，短等一下就照实说（不许拿 8 秒盖住真改版）。 */
    var 起点 = Date.now();
    return new Promise(function (done) {
      (function 找() {
        var el = 挑那颗();
        if (el) {
          var word = words[ws.indexOf(textOf(el) || labelOf(el))] || '新对话';
          /* **只有"框是空的、但豆包一直在重挂"这一种病才值得再点一次**（那一页还在换东西，再点一下就定住了：
             他 2026-11-04 01:47 那份 `排版等了 6` 毫秒、等满 5021 毫秒就是这种）。
             框里有字绝不重按、更绝不替他清（那是别的卡没送出去的词，清掉就丢了东西）；没框也没什么可点的。 */
          /* **只有两种病值得再点一次**：
             · `在换` = 框是空的、但豆包一遍遍把输入区重挂（那一页还在换东西，再点一下就定住）；
             · `没框`（#367 新加）= 点完输入区压根没回来 —— 03:46 那份 `waited:5731 / 框换了几次:1` 就判死了，
               而同一份现场 `apiHints` 里豆包在 10 秒内自己拉了 8 次输入条的配置，差的就是几秒；
               再点一次并**多等到 10 秒**（`g.框回Ms` 自测钉船用），最坏是这张卡多花几秒，换来不用他手动补发。
             `有字` 绝不重按、更绝不替他清（那是别的卡没送出去的词，清掉就丢了东西）。 */
          done(等空档(el, word, Date.now() - 起点, limit, 1).then(function (r) {
            if (r.ok || (r.因 !== '在换' && r.因 !== '没框')) return r;
            var el2 = 挑那颗();
            if (!el2) return r;
            var 二回限 = r.因 === '没框' ? (opt && opt.框回Ms > 0 ? opt.框回Ms : 10000) : 3000;
            return 等空档(el2, word, 0, 二回限, 2).then(function (r2) {
              if (r2.ok) {
                r2.how = r2.how + (r.因 === '没框'
                  ? '（第二回才点出来：第一回点了输入区没回来，多等了 ' + r.waited + ' 毫秒）'
                  : '（第二回才点出来：第一回那一页还在重挂 ' + r.框换了几次 + ' 次）');
                return r2;
              }
              r2.第一回 = { waited: r.waited, 因: r.因, 框换了几次: r.框换了几次, 框里的字: r.框里的字 };
              return r2;
            });
          }));
          return;
        }
        var 钮 = 钮清单();
        var 等了 = Date.now() - 起点;
        if (等了 < (钮.length ? 半页等 : 空页等)) { setTimeout(找, 150); return; }
        done({ tag: 'acNewChat', ok: false, waited: 等了, url: location.href, 钮: 钮,
          空页: !钮.length, 视口: [window.innerWidth || 0, window.innerHeight || 0],
          how: 钮.length ? '页面上没有写着「新对话」的按钮'
            : '那一页到现在一颗控件都没排版出来（刚挂出来的那一页还在加载）：等它把页面显示出来，再点一次发送' });
      })();
    });
  }

  /** 页内跳到指定那条对话 —— #197（选中卡片跟过去）和 #199（分时收图每一片回自己那条对话）共用这一段，
      它当 PARTS（`acGotoChat`）注进别的段里，所以两边比的、认的是同一套东西。
      三段路，一段不通接着一段：
        1. 按**对话 id** 比（`/chat/xxxx` 那截；地址后面自己冒出来的 query、# 那段不算）；
        2. 页内换：pushState 改地址 + 补发一次 popstate，跟人手点侧栏是同两件事；
        3. 还不行就**真的去点侧栏那一条**：在左边那一列里找标题和这句提示词公共前缀最长的条目点下去。
      第 3 段是 2026-10-20 那次"三条对话只回传一张"补的：刚建那条对话的地址上写的是 `local_xxx`
      （豆包自己给新对话挂的临时号），服务器发的真号是**后来才换上去的** —— 拿发送那一刻的地址去猜，
      地址换了、内容换不过去，两条对话就这么在"换不回那条对话"上死掉。点侧栏是跟着人走的那条路：
      豆包自己知道该载哪条、也会顺手把地址换成真号。
      换成没换成都不许只看地址：拿这句提示词的开头（去掉 @ 和空白，前 12 字）在页面上回验 ——
      认错对话比找不到更糟（会把别人那条的图写进这张卡）。 */
  function gotoChatFn(opt) {
    var want = String((opt && opt.url) || '');
    function norm(s) { return String(s == null ? '' : s).replace(/\s+/g, ''); }
    /* ⚠ 这两式子在**这里自己写一遍**（跟 pollFn / confirmFn 同一个规矩）：`acCid` / `acTip` 是
       code() 注入时才有的 PARTS 名字，直接调这一层（自测走 `AC.webGen.parts.acGotoChat`）就是
       ReferenceError，整条 await 挂死。写一遍 = 注入版和裸调版比的是同一套东西。 */
    function acCid(u) { var m = /\/chat\/([^/?#]+)/.exec(String(u || '')); return m ? m[1] : ''; }
    function acTip(s, n) {
      return String(s == null ? '' : s).replace(/@\[([^\]]*)\]/g, '$1').replace(/@/g, '')
        .replace(/\s+/g, '').slice(0, n || 12);
    }
    /* 认侧栏标题用短的（标题被豆包截断过），认正文用长的（短的连侧栏标题都算进去，会认错对话） */
    var tip = String((opt && opt.tip) || '') || acTip((opt && opt.probe) || '', 12);
    /* 除提示词开头之外，还允许拿**这张卡的名字**去认侧栏标题（`opt.names`，按 W 那一路会带）：
       豆包的对话标题常常就是卡名 + 一句「生图」，认名字一条就中，不用一条条点开翻。 */
    var names = (opt && opt.names) || [];
    /* `fast` = 他自己按 W 那一下：只许"一下子跳到"，认不出就照实说，**不许把侧栏一条条翻个遍** */
    var fast = !!(opt && opt.fast);
    /* `noSweep` = 这一趟**只许认、不许翻**（右键「回传图片」那一趟，用户 2026-10-29 12:56 点名的就是它：
       不要每个对话页面都往下滚）：认标题、照链接换都不点不滚，全走空就照实说 ——
       他自己点一下左边那条对话，下一片正文就认上了（比翻 40 秒侧管用了）。 */
    var 不翻 = fast || !!(opt && opt.noSweep);
    /* **按 W 那一趟：他眼前那一页一个字都不许动**（他 2026-11-04 13:38~13:39 三份「玉佩」现场，
       `手里那条` 写着 `local_8090213111318971`）：旧写法明知道是临时号（`blocked` 那句就写着
       "不 jump 地址：会被顶成空对话"）却还是 `pushState(want)` 改了一次地址，认标题又对不上
       （`侧栏对上的:""`、`点开试过:[]`）就接着 `tryHrefs()` 把这一屏 12 个号一个个改过去、
       每个等 420 毫秒 —— 现场里 `顶回原处: true`、`等了ms 6267 / 6463`。
       他看到的"一直滚动"就是这个：那一页在 13 个地址之间来回跳了 6 秒，最后还退回原处。
       而 2026-11-03 已经量过**改地址 + 补发 popstate 豆包不再重画**（`跳过去没换成 5/5`），
       所以这一趟轮它 12 次一次都不会中。现在只剩"跟人手一样的那一下"：认得出就点那一条，
       认不出就照实说，那一页不动。 */
    var 不乱动 = fast;
    var word = String((opt && opt.word) || '') || acTip((opt && opt.probe) || '', 24);
    var LIMIT = (opt && opt.ms) || 1600;
    var rawId = acCid(String((opt && opt.url) || ''));
    var wasLocal = isTempId(rawId);
    /* 这一批里**已经回传完**的那些对话（名单由桌面侧随 opt 送进来：页面里拿不到我们的账本）。
       那几手"去找那条对话"的路一律跳过它们 —— 他 2026-11-04 第二遍点名：『已经成功回传的，
       不用再次滚动到对话页面进行识别回传』。00:51 那份现场里侧栏挂出的 8 条**全是已经回完的别家对话**，
       老写法一条条点开重看，`跳过去没换成 7/8`、240 秒烧光。 */
    var 有跳过 = !!(opt && opt.跳过号 && opt.跳过号.length);
    var 跳过 = {};
    if (有跳过) (opt.跳过号 || []).forEach(function (x) {
      var m = /\/chat\/([^/?#]+)/.exec(String(x || ''));
      跳过[m ? m[1] : String(x || '')] = 1;
    });
    var 挡开 = 0, 放开过滤 = 0;
    function 挑没回过的(list) {
      if (!有跳过 || !list.length) return list;
      var 留 = [], 挡 = 0;
      list.forEach(function (o) {
        var m = /\/chat\/([^/?#]+)/.exec((o && o.href) || '');
        var id = m ? m[1] : '';
        /* 护栏①：**这一单自己手里那个号永远不许挡** —— 名单是"别跳过已经回完的"，
           不是"把我要的那条也挡掉"。串了号就会出现"它明明挂在侧栏里，我们再也不点它"。 */
        if (!id || 跳过[id] !== 1 || (wantId && id === wantId)) { 留.push(o); return; }
        挡++;
      });
      /* 护栏②：过滤到**一条都不剩** = 这一屏全被当成"已经回完"了。这时候宁可回到旧行为
         （会把已回完的再看一眼 = 慢），也绝不就此空手（= 丢图）。放开时记一笔，现场里看得见。 */
      if (!留.length) { 放开过滤++; return list; }
      挡开 += 挡;
      return 留;
    }
    /* 认出过一次的那条对话，把**真号**记在这一页上（按那段词存）。豆包新建那条的地址先写
       local_xxx，我们手里那个号就一直是临时号：拿它 jump 地址会把用户那一页顶成空对话（那条已经禁了），
       拿它比地址又永远"不是这一条"。逐条点开验正文认中一次，往后每一片就直接照真号跳。 */
    var idCache = window.__acChatIdOf || (window.__acChatIdOf = {});
    if (word && wasLocal && idCache[word]) want = want.replace(/\/chat\/[^/?#]*/, '/chat/' + idCache[word]);
    /* 这一页此刻的地址。`opt.now` 只给自测用（可以是串、也可以是函数）：真机走 location.href。
       自测要钉的是"点开侧栏某一条之后，这一页换成的是另一条对话"—— 在我们自己的文档里
       没法把 location.href 变成豆包，不开这个口子就只能靠猜。 */
    function hrefNow() {
      var n = opt && opt.now;
      if (typeof n === 'function') return String(n() || '');
      if (n) return String(n);
      return String(location.href || '');
    }
    /* 给了 `now` 就是**模拟**（自测）：这一层的 pushState 改的是我们自己的文档，
       真机上那一段改的是豆包那一页。模拟时一律不动文档地址，否则后面所有用例都在
       一个被改过地址的文档里跑（量的就不是它要量的东西了）。 */
    var simulated = !!(opt && opt.now);
    var wantId = acCid(want), startId = acCid(hrefNow()), startHref = String(hrefNow() || '');
    function bodyTxt() {
      try { return norm((document.body && (document.body.innerText || document.body.textContent)) || ''); }
      catch (e) { return ''; }
    }
    /* 认正文的那段词：先按 24 字，页面上找不到再一级级退到 16 / 12（再短就不许了）。
       豆包会把长消息折起来（他 14:45 那三份的页尾都写着「展开全部」），折起来那一截里开头那 24 字
       根本不在页面上 —— 只按 24 字验就永远"认不出自己那条"（那两份 词在第几字 全是 -1）。
       退到 12 个字还分得清是哪一张（他这套卡开头是 012-15秒[出镜角色…，第 4 个字就不一样）。 */
    var CAND = word.length <= 16 ? [word] : [word, word.slice(0, 16), word.slice(0, 12)];
    function hitLen(p) {
      if (!word) return 12;
      for (var i = 0; i < CAND.length; i++) if (p.indexOf(CAND[i]) >= 0) return CAND[i].length;
      return 0;
    }
    function has() { return hitLen(bodyTxt()) > 0; }
    function same() { return acCid(hrefNow()) === wantId; }
    /** 换成的那一条**此刻页上的号**就是真号 —— 不管走的是哪一段路都补上这一格：
        按 W 那一头靠它把卡上那个 `local_` 临时号换掉（不换 = 这张卡每回都得重翻一遍侧栏）。 */
    function 带号(r) {
      if (r && r.ok && !r.换成真号) r.换成真号 = acCid(hrefNow());
      /* 顺手记进这一页的缓存（跟"逐条点开认中"同一份账）：往后每一片/每一次按 W 直接照真号 jump，
         不必再认一遍标题 —— 这张卡从此就是"一下子跳到"。 */
      if (r && r.ok && word && r.换成真号 && !isTempId(r.换成真号)) idCache[word] = r.换成真号;
      return r;
    }
    /* 换成没换成：地址对上就算；地址换成了**另一个**号也算（点侧栏那条时豆包会把
       local_xxx 换成服务器真号 —— 这时正文里这句提示词在，就是同一条对话） */
    function landed() { return has() && (same() || acCid(hrefNow()) !== startId); }
    function tap(el) {
      var r = el.getBoundingClientRect();
      ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(function (t) {
        el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true,
          clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
      });
    }
    /* 左边那一列「最近对话」里像标题的可见元素：短（4~48 字）、纯文字（不带图标的多半是容器或工具钮）、
       纵向在窗口内。同名只留一个，免得回报里全是重复。
       ⚠ 必须排掉**左上方那一排导航**（「新对话 Ctrl+K」「新工作任务 Ctrl+J」「定时任务」「云盘」「API服务」…）：
       它们也是纯文字、也在左 340 里，2026-10-21 他那份现场的「侧栏」清单里 14 条**全是导航、一条对话都没有** ——
       照着这份清单去找那条对话，永远"没有对得上的标题"，于是整单只会干等（回传慢、手动回传也慢）。
       豆包把这些快捷键提示拼在同一行的 textContent 里（"新工作任务CtrlJ"），所以认「Ctrl」字样最省事，
       再加一层按开头字的兜底。 */
    var NAV = /^(新对话|新工作任务|定时任务|插件.技能.伙伴|云盘|api服务|最近对话|搜索|下载中心|回到首页|反馈|开通|登录)/i;
    function listItems() {
      var out2 = [], seen = {};
      [].slice.call(document.querySelectorAll('a,[role="button"],div,span,li')).forEach(function (el) {
        var r = el.getBoundingClientRect();
        if (r.width < 24 || r.height < 12 || r.height > 80) return;
        if (r.left > 340 || r.top < 40 || r.bottom > window.innerHeight) return;
        var t = norm(el.textContent || '');
        if (t.length < 4 || t.length > 48) return;
        if (/ctrl/i.test(t) || NAV.test(t) || /^(主对话|创建新项目)/.test(t)) return;
        if (el.querySelector('img,svg,video,button')) return;
        /* 这一条**带不带真号**：豆包侧栏那些条目本来就是链到 /chat/xxx 的链接（外层可能是个 div，
           里面或它自己才是 a）。读一眼 href 不要点、不要滚 —— 拿得到就等于"一下子跳过去"有得走。 */
        var a = null;
        try { a = (el.closest && el.closest('a[href]')) || el.querySelector('a[href]'); } catch (e) { a = null; }
        var href = a ? String(a.href || '') : '';
        /* ⚠ 一条对话在 DOM 里往往挂着**三个**"像标题"的元素（那一行、里面的 div、再里面的 span），
           只按标题字面去重就会把同一条当三条翻 —— 他 11:11 那份就是：`点开试过` 6 条，其实只翻了
           2 条对话（「书生角色设定图生成」三份、「沈砚喜服生图提示词」三份）。带链接的按链接去重。 */
        var key = href || t;
        if (seen[key]) return;
        seen[key] = 1; out2.push({ el: el, t: t, href: href });
      });
      return out2;
    }
    function common(a, b) {
      var n = Math.min(a.length, b.length), i = 0;
      while (i < n && a.charAt(i) === b.charAt(i)) i++;
      return i;
    }
    /** 侧栏里跟这一单**对得上**的那条：拿几个候选（提示词开头 + 这张卡的名字）逐条比。
        公共前缀要长到能分清是哪一条：4 个字太短 —— 他那几张卡叫「许曼-精致常服…」「许曼-居家服…」，
        公共的正好是「许曼-」，点下去就是别人那条对话。并列最高分也一律不点。
        卡名这一路为什么要有：豆包给对话起的名字常常就是**提示词开头那截**（他现场里的
        「明代堂屋生图提示词生成」「罪证玉佩罪证玉佩」），而他打进去的第一句就是 `@[卡名]：…` ——
        认卡名比认提示词那 12 个字准得多，一条就中，不用一条条点开试。 */
    function pickList(items, cands) {
      for (var ci = 0; ci < cands.length; ci++) {
        var cand = String(cands[ci] || '').replace(/\s+/g, '');
        if (cand.length < 4) continue;
        var need = Math.min(8, cand.length), best = null, tie = false;
        items.forEach(function (o) {
          var c = common(o.t, cand);
          if (c < need && o.t.indexOf(cand) < 0) return;      /* 前缀对不上，但整名藏在标题里也算 */
          if (!best || c > best.c) { best = { el: o.el, t: o.t, c: c, href: o.href }; tie = false; }
          else if (c === best.c) tie = true;
        });
        if (best && !tie) return { el: best.el, 标题: best.t, c: best.c, href: best.href, 靠哪认: cand.slice(0, 12) };
      }
      return null;
    }
    function clickList() {
      var items = 挑没回过的(listItems()), best = pickList(items, [tip].concat(names));
      if (!best) return Promise.resolve({ hit: false, items: items, 并列: false });
      tap(best.el);
      return wait(best.c >= 8 ? 2200 : LIMIT).then(function (r) { return { hit: r.ok, 标题: best.t, 认法: best.靠哪认, items: r.items || items }; });
    }
    /** 手里是**服务器真号**、这一屏侧栏里刚好挂着「链到这个号」的那一条 → 点它一下（跟人手点一样，
        豆包自己把这一页换成那条对话）。2026-11-03 他那份 14 张编组现场把这一步定死了：
        `手里要的号 …4733186`、`侧栏里有` 头一条就写着 `铜镜生图提示词… →…4733186`，可整单
        `跳过去没换成 5/5`、`点开试过 []`、干等到 240 秒超时 —— 因为下面那几手走的都是
        **改地址 + 补发 popstate**（jump 那一段、"照链接换"那一段都是它），而豆包如今不再因为
        popstate 重画那条对话：地址换了、正文还是原来那条，于是没有一段能到"这条真在页上"。
        ⚠ 这不是"把侧栏一条条点开往下滚"（他退过的那个）：只点**链接里写着我们要的那个号**的那一条，
        一次，不滚，点不到就照实往下走。 */
    function clickById() {
      var hit = null;
      if (wantId && !isTempId(wantId)) listItems().forEach(function (o) {
        if (hit) return;
        var m = /\/chat\/([^/?#]+)/.exec(o.href || '');
        if (m && m[1] === wantId) hit = o;
      });
      if (!hit) return Promise.resolve({ ok: false, 侧栏没挂出那条: !!wantId });
      tap(hit.el);
      return wait(2400).then(function (r) {
        if (r.ok) return { ok: true, 标题: hit.t, 正文认上: true };
        /* 地址换成了我们要的那个号 = 这一跳是**豆包自己**做的（这一段我们一次都没改过地址）——
           哪怕那句词被它折起来了也算到了：归属由 pollFn 那道门牌闸把关（按号比，不按词比）。 */
        if (same()) return { ok: true, 标题: hit.t, 正文认上: false };
        return { ok: false, 点了没换成: hit.t };
      });
    }
    /** 手里是**服务器真号**、这一屏却没挂出链到那个号的那一条 → **只往下滚、只读链接，一条都不点开**：
        豆包左栏是虚拟列表（只把眼前七八条挂进 DOM），编组一次发 14 张时我们那条常常还没渲染出来。
        他 2026-11-04 把这一趟的口径说死了：『已经回传了的对话，不用滚动到、再次识别；只要把**没有回传的**
        对话滚动、识别，生成好了就回传到节点卡片上』—— 所以这一手**绝不去点开别人的对话**（那是拿这一扇
        唯一窗口去一条条重看已经回完的那几张），只把链接里写着我们要那个号的行找出来、点它一下。
        滚不动了（到底）就照实说，并把这一列**滚回他原来看的那一屏**（我们不替他改视野）。 */
    function huntById() {
      if (!wantId || isTempId(wantId))
        return Promise.resolve({ ok: false, how: '手里不是服务器真号，光滚链接也认不出哪一条是这一单' });
      if (!/doubao\.com/i.test(hrefNow())) return Promise.resolve({ ok: false, how: '这一页不是豆包，不去滚它的侧栏' });
      var 每屏 = 360, 最多屏 = 6;
      return new Promise(function (交回) {
        var 容器 = null, 起滚 = 0, 屏 = 0;
        function 收(o) {
          if (容器 && 起滚 !== 容器.scrollTop) { try { 容器.scrollTop = 起滚; } catch (e) { void e; } }
          交回(o);
        }
        (function step() {
          var 撞见 = null, 首 = null;
          listItems().forEach(function (o) {
            if (!首) 首 = o;
            if (撞见) return;
            var m = /\/chat\/([^/?#]+)/.exec(o.href || '');
            if (m && m[1] === wantId) 撞见 = o;
          });
          if (撞见) {
            tap(撞见.el);
            return void wait(2400).then(function (r) {
              if (r.ok || same()) return 收(带号({ ok: true, 靠: '照号滚出来点进去', 换成真号: wantId,
                how: '往下滚了 ' + 屏 + ' 屏，撞见链接里写着 ' + wantId + ' 的那一条「' +
                  String(撞见.t || '').slice(0, 16) + '」，点它一下就换过来了（整趟只读链接，一条都没点开别的对话）' }));
              收({ ok: false, 点了没换成: 撞见.t, 滚了屏: 屏 });
            });
          }
          if (!容器 && 首) { 容器 = sideScroller(首.el); if (容器) 起滚 = 容器.scrollTop; }
          if (!容器) return 收({ ok: false, 没这一列: true,
            how: '这一屏连侧栏的条目都没挂出来，也没找到能滚的那一列' });
          if (屏 >= 最多屏) return 收({ ok: false, 滚了屏: 屏,
            how: '往下滚了 ' + 屏 + ' 屏，链接里都没有写着 ' + wantId + ' 的那一条' });
          var 旧 = 容器.scrollTop;
          容器.scrollTop = 旧 + Math.max(120, 容器.clientHeight - 40);
          if (容器.scrollTop <= 旧) return 收({ ok: false, 到底: true, 滚了屏: 屏,
            how: '整条侧栏从上滚到底了，没有一条链接写着 ' + wantId + '（这一趟一条都没点开别的对话）' });
          屏++;
          setTimeout(step, 每屏);
        })();
      });
    }
    /* 标题那条路走不通时最后一手：**照人手把侧栏顶上那几条一条条点开、用正文验**。
       为什么非得这样：豆包给对话起的名字是 AI 摘要（他 14:45 那三份的现场里，侧栏八条是
       「主对话」「家庭冲突短剧」「家庭抉择」这种），跟提示词开头一个字都不沾 ——
       `clickList` 那条"公共前缀要满 8 字"的规矩永远认不出来，12 那份 跳过去没换成=15/15、
       13 那份=11/11，整单从头到尾没回过自己那条对话。
       认中就把这一页地址上的**真号**按那段词记下来，往后每一片直接照真号 jump（一辈子只翻这一回，
       翻完还在原地 = 用户眼前那一页由 restore() 退回去）。 */
    /** 侧栏那一列的滚动容器：从某一条往上找第一个"能滚"的祖先（虚拟列表只挂眼前七八条，
        不滚它就不把下面的挂进 DOM —— 20 张一起发时我们那条常常压根不在 DOM 里）。 */
    function sideScroller(el) {
      while (el) {
        try {
          if (el.scrollHeight > el.clientHeight + 8 &&
              /auto|scroll/.test(getComputedStyle(el).overflowY || '')) return el;   /* 最里面那一层就够：再往外找到整页滚动条就翻错地方了 */
        } catch (e) { void e; }
        el = el.parentElement;
      }
      return null;
    }
    /** 最后一手，只给**编组轮跳**那一趟用（十几张卡轮着看这一页，可以慢慢翻）：照人手把侧栏
        顶上那几条一条条点开、用正文验。按 W 那一趟**不走这里** —— 他要的是"一下子跳到"，
        认不出就照实说，不许把侧栏一条条点开、一屏一屏往下滚（他 10:50 退过的那个东西）。
        为什么还得留着：豆包给对话起的名字是 AI 摘要（「主对话」「家庭冲突短剧」这种），
        标题、链接两手都可能认不出来，那一趟就只能一条条点开验正文。 */
    function sweep() {
      if (!word) return Promise.resolve({ ok: false, how: '没有那段词，一条条点开也没法验' });
      /* ⚠ 只在**豆包那一页**翻侧栏：这段代码也可能被自测直接放在本应用的文档里跑（pollFn 带 jump 那几条），
         那时候左 340 里全是软件自己的账号池 —— 照着"一条条点开"就是在我们自己的界面上乱点。 */
      if (!/doubao\.com/i.test(hrefNow())) return Promise.resolve({ ok: false, how: '这一页不是豆包，不翻侧栏' });
      var swept = window.__acSweptOf || (window.__acSweptOf = {});
      /* 不是"一辈子只翻一回"：头一回翻的时候豆包可能还没把这条新对话挂上侧栏（他 16:07 那三份里
         画面13 就是 `要求跳 20 / 跳过去没换成 20 / 点开试过 []` —— 第一回翻空之后再也不肯翻，
         剩下几十次跳转全白费）。隔 12 秒允许再翻一回。
         2026-10-28 那 11 份又加了一样：光翻顶上 6 条不够（一次发 20 张，侧栏是虚拟列表，
         我们那条常常没渲染出来），所以每一趟**往下滚一屏接着翻**，并且记住"哪些验过了"
         （记在词上，下一趟接着往下走，不重复点）。一趟最多点 8 条 = 3 秒多，别把你眼前那一页占死。 */
      var st = swept[word];
      if (!st) st = swept[word] = { t: 0, 试过: {}, 滚: 0, 轮: 0 };
      var 闸 = 12000, 每趟 = 8;
      if (st.轮 >= 2)
        return Promise.resolve({ ok: false, 没翻完: false,
          how: '整条侧栏从头翻完两遍了，正文里都没有我们那段词（这一单不在这一页的对话列表里）' });
      if (st.t && Date.now() - st.t < 闸)
        return Promise.resolve({ ok: false, 没翻完: true,
          how: '这一单已经一条条点开验过一回了（12 秒内不重翻）' });
      st.t = Date.now();
      var tried = [], 容器 = null, 滚过 = 0;
      return new Promise(function (d) {
        function done(o) { o.试过 = tried; o.翻到 = st.滚; o.第几轮 = st.轮; d(o); }
        (function next() {
          if (tried.length >= 每趟)
            return done({ ok: false, 没翻完: true,
              how: '这一趟点开验了 ' + 每趟 + ' 条没有（下一趟接着往下翻）' });
          var items = 挑没回过的(listItems()).filter(function (o) {
            return !st.试过[o.t] && !/^(主对话|创建新项目|最近对话|新对话)/.test(o.t);
          });
          if (items.length) {
            var o = items[0];
            st.试过[o.t] = 1; tried.push(o.t.slice(0, 20));
            if (!容器) 容器 = sideScroller(o.el);
            tap(o.el);
            return void setTimeout(function () {
              var n = hitLen(bodyTxt());
              if (!n) return next();
              var real = acCid(hrefNow());
              if (real) idCache[word] = real;
              done({ ok: true, how: '一条条点开侧栏第 ' + tried.length + ' 条「' + o.t.slice(0, 16) + '」，正文按第 ' + n + ' 长的词认上了',
                靠: '逐条点开', 换成真号: real || '', 认词长: n });
            }, 420);
          }
          /* 这一屏没验过的翻完了 → 往下滚一屏，等虚拟列表把下面那几条挂进来再挑 */
          if (容器 && 滚过 < 2) {
            滚过++;
            var 前 = 容器.scrollTop;
            容器.scrollTop = 前 + Math.max(120, 容器.clientHeight - 40);
            if (容器.scrollTop <= 前) {           /* 到底了：下一趟从头再来（新对话会顶到最上面，值得再翻） */
              容器.scrollTop = 0; st.试过 = {}; st.滚 = 0; st.轮++;
              return void setTimeout(next, 320);
            }
            st.滚 += 容器.scrollTop - 前;
            return void setTimeout(next, 320);
          }
          done({ ok: false, 没翻完: !!容器,
            how: '一条条点开验了 ' + tried.length + ' 条，正文里都没有我们那段词' +
              (容器 ? '（这一屏翻完，下一趟往下滚）' : '（侧栏里没找到可滚的那一列，翻不下去了）') });
        })();
      });
    }
    /* 换完一直等到"这条对话的内容真在页上了"才收（这句提示词出现在页面上，且地址对上或已经换过号） */
    function wait(budget, every) {
      var t0 = Date.now(), items = listItems();
      return new Promise(function (d) {
        (function tick() {
          if (landed()) return d({ ok: true, waited: Date.now() - t0, items: items });
          if (Date.now() - t0 > budget) return d({ ok: false, waited: Date.now() - t0, items: items });
          setTimeout(tick, every || 110);
        })();
      });
    }
    /** **不点、不滚**的那一手：侧栏那些条目的链接里就写着服务器真号（他 11:11 那份现场 12 条 = 4 条对话，
        每条都带着 `→384500…`）。把这一屏里挂出来的号一个个改地址换过去（pushState + 补发 popstate，
        跟人手点那条是同两件事），每换一个立刻用正文验"是不是我们这条" —— 四个号轮一遍不到两秒，
        而且一条都不必点、那一列也不用滚（他要的就是"一下子跳到"）。 */
    function tryHrefs() {
      var ids = [], seenId = {};
      挑没回过的(listItems()).forEach(function (o) {
        var m = /\/chat\/([^/?#]+)/.exec(o.href || '');
        var id = m ? m[1] : '';
        if (isTempId(id) || seenId[id]) return;
        seenId[id] = 1; ids.push(id);
      });
      if (ids.length > 12) ids.length = 12;        /* 只轮这一屏挂出来的那些，不去翻整条列表 */
      var i = 0, 试过 = [];
      return new Promise(function (d) {
        (function step() {
          if (i >= ids.length) return d({ ok: false, 试过: 试过, 一个都没换成: !ids.length });
          var id = ids[i++]; 试过.push(id);
          if (simulated) {
            /* 自测：改地址改的是我们自己的文档（#290 那条），交给用例自己把"这一页换成哪条"演出来 */
            if (opt && typeof opt.simGo === 'function') opt.simGo(id);
          } else {
            var 根 = /^(?:https?:)?\/\/[^/]+/i.exec(String(hrefNow() || ''));
            try {
              history.pushState(null, '', (根 ? 根[0] : 'https://www.doubao.com') + '/chat/' + id);
            } catch (e) { return d({ ok: false, 试过: 试过, 换不动: (e && e.message) || String(e) }); }
            try { window.dispatchEvent(new PopStateEvent('popstate', { state: null })); } catch (e) { void e; }
          }
          wait(420, 60).then(function (r) {
            if (r.ok) d({ ok: true, 换成真号: id, 第几个: i, 试过: 试过 });
            else step();
          });
        })();
      });
    }
    function evidence(extra) {
      var o = { id: acCid(hrefNow()), 想去的: wantId, 现在: hrefNow(),
        有词: has(), 词: word.slice(0, 24), 标题词: tip,
        侧栏: listItems().slice(0, 14).map(function (x) {
          var m = /\/chat\/([^/?#]+)/.exec(x.href || '');
          return x.t.slice(0, 24) + (m ? ' →' + m[1] : '');
        }) };
      for (var k in (extra || {})) o[k] = extra[k];
      return o;
    }
    /* 没有门牌时：**正常那一趟**照旧"就在当前这一页看"（这一单刚发出去，正文里有我们那句话，认得出）；
       手工回传那一趟（strict）必须认死门牌 —— 没有门牌就没法证明这一页是这一单的，
       拿它去捞产物地址，捞到的就是当前碰巧开着的那条对话里的图（他报的「手动回传抓到错误的图片」）。 */
    if (!wantId) {
      /* 没有门牌 = 这一单手里从来没记到过自己那条对话的号（发送那一刻页面上地址还没写上号）。
         编组几张一起发时这就是常态 —— 他 15:36 那三份里 画面13/14 两本账都是
         `要求跳的片数 0`、`手里要的号` 空白：没有号就不许跳，于是那两张从头到尾没回过自己那条。
         卡片还写着「等待确认」那一档（调用方给 sweepNoId）改成**按正文把那条对话从侧栏里找出来**，
         认中就把这一页的真号记下，往后每一片照真号跳。其余那一趟（收图、点卡片跟对话）照旧"就在当前这一页看"。 */
      if (opt && opt.sweepNoId) {
        /* 同一道闸：这一趟不许翻（单个节点 / 手工回传一张卡）就别去一条条点侧栏 —— 没有门牌又不去找，
           照实说，让他自己点一下那条对话（下一趟正文就认上了）。 */
        if (不翻) return Promise.resolve({ ok: false,
          how: '这条地址没记下门牌，而这一趟不许翻侧栏（单个节点不该一张张去点别人的对话）' });
        return sweep().then(function (s) {
        if (s.ok) return s;
        var bounced2 = !simulated && String(hrefNow() || '') !== startHref;
        if (bounced2) {
          try { history.pushState(null, '', startHref); } catch (e) { void e; }
          try { window.dispatchEvent(new PopStateEvent('popstate', { state: null })); } catch (e) { void e; }
        }
        return { ok: false, how: '没有门牌，按正文一条条点开也没找到那条对话（' + s.how + '）',
          靠: '都没有', 顶回原处: bounced2, 点开试过: s.试过 || [], 没翻完: !!s.没翻完, 证据: evidence({}) };
        });
      }
      return Promise.resolve((opt && opt.strict)
        ? { ok: false, how: '这条地址没记下对话门牌：回传那一趟不跳、也不在碰巧开着的对话里捞图' }
        : { ok: true, how: '这条没记下对话门牌（在当前这一页看）' });
    }
    if (same() && has()) return Promise.resolve(带号({ ok: true, how: '本来就在这条对话里' }));
    /* **在哪个页面提交内容，就停在那个页面上**（用户 2026-10-29 12:3x 点名：单个节点不要跳每个对话上）。
       正文里就写着我们那段词 = 这一页本来就是这条对话，一个字都不许动。
       旧写法只认"地址对上"，可单个节点发出去之后豆包一定会把地址栏上的 `local_xxx` 换成服务器真号 ——
       手里那个临时号永远比不上，于是"明明就在这条"被判成"不在自己这条"，接下来就是点侧栏那一条、
       再把这一屏挂出的真号一个个 pushState 轮一遍（= 他眼前那个"每张卡的对话跳来跳去"）。
       #289 早给 confirmFn 定过同一条口径（手里是临时号别拿地址比死，按正文判），收图这一路当时没跟上。
       ⚠ 要 `word` 在才算：`word` 空时 `has()` 恒真（hitLen 兜底给 12），那样就变成"什么验都没验就不动"。 */
    if (word && wasLocal && has()) return Promise.resolve(带号({ ok: true, 没动页面: true,
      how: '正文里就写着我们那段词 —— 这一页就是这条对话，一个字都不动（手里那个是临时号，地址比不上不算离开）' }));
    var blocked = '';
    /* 手里是**临时号**（local_xxx）就别 pushState：豆包会把那种地址路由成一条全新的空对话，
       用户眼前那一页当场没了（navSafe 那条说的就是它）。编组几张一起发时手里常常正是这种号，
       所以直接走第三条路 —— 照标题点侧栏那一条，跟人手点一样，豆包自己会把地址换成服务器真号。 */
    if (isTempId(wantId)) blocked = '临时号（local_ 或日期形草稿号）不 jump 地址：会被顶成空对话，改成点侧栏那条';
    /* 下面这一整段是**旧的那三手**：改地址 → 认标题点那条 → 照侧栏链接一个个改地址再拿正文验。
       后两手全押在"改了地址、补发一个 popstate，豆包就会自己重画那条对话"上，而 2026-11-03 他那份
       14 张编组现场量出来的正好是它不成立（`跳过去没换成 5/5`、`点开试过 []`、干等 240 秒判超时，
       而我们那条明明就挂在侧栏第一条、链接里写着那个号）。所以手里是**服务器真号**时先走
       `clickById`（点侧栏里链到那个号的那一条，跟人手一样），走空了才退回这里。 */
    function 走地址() {
      /* 按 W 那一趟连这一次地址都不改（见上面 `不乱动` 那一段：改了也不会重画，只是把他那一页顶走） */
      if (!simulated && !不乱动) {
        try { history.pushState(null, '', want); } catch (e) { blocked = ((e && e.message) || e); }
        try { window.dispatchEvent(new PopStateEvent('popstate', { state: null })); } catch (e) { void e; }
      }
      /* 改地址被挡（跨源、页面不让）也别就此放弃：第三条路（点侧栏那条）跟地址没关 */
      return ((blocked || 不乱动) ? Promise.resolve({ ok: false, waited: 0 }) : wait(LIMIT)).then(function (r) {
        if (r.ok) return 带号({ ok: true, how: '页内换到这条对话（没重载整页）', waited: r.waited });
        /* 地址这条不通 → 去点侧栏那条（临时号 local_xxx 换不上真号时，只有这条路和人手一样走得通） */
        return clickList().then(function (c) {
          if (c.hit) return 带号({ ok: true, how: '点了侧栏那条「' + String(c.标题 || '').slice(0, 16) +
            '」（认的是「' + String(c.认法 || '') + '」）', 靠: '侧栏' });
          /* **按 W 到这就收**：不轮这一屏那 12 个号（那全是别张卡的对话，而且豆包不再因 popstate 重画），
             也不改地址。认不出就一个字不动地照实说 —— 他自己点一下那条，认中一次真号就记在这张卡上，
             以后按 W 是"照那个号点进去"的一下。 */
          if (不乱动) return { ok: false, 一页没动: true, 侧栏对上的: c.标题 || '',
            url: hrefNow(), 证据: evidence({}),
            how: (wasLocal ? '这条对话的号还是豆包的临时号，左边这一屏又没有标题对得上这张卡的那一条'
              : '左边这一屏没有链到 ' + wantId + ' 的那一条（虚拟列表只挂眼前那几条）') +
              '（这一页一个字都没动）' };
          /* 标题对不上（豆包给对话起的是 AI 摘要名）→ 照侧栏链接一个个改地址、拿正文验。
             ⚠ 手里已经握着**服务器真号**时不再轮这一遍：要的那一条上面已经照它的链接点过了，
             轮剩下的全是别人那些对话（编组里已经回传完的那几张）—— 12 个号 × 每验一眼 420 毫秒
             = 白占那扇唯一窗口 5 秒，每一片都占一次。这正是他点名的两句：
             "不要把已经回传了还在他们里面找" + "回传太慢、后面几张提交排不上"。 */
          var 轮链接 = (wantId && !wasLocal)
            ? Promise.resolve({ ok: false, 试过: [], 不轮别条: true })
            : tryHrefs();
          return 轮链接.then(function (h) {
            if (h.ok) return 带号({ ok: true, 靠: '照链接换', 换成真号: h.换成真号,
              how: '一条都没点：照侧栏链接换到第 ' + h.第几个 + ' 个号，正文认上了', 点开试过: h.试过 });
            /* 最后一手分两种走法（他 2026-11-04 把口径说死了：『已经回传了的对话不用滚动到、再次识别；
               只要把**没有回传的**对话滚动、识别，生成好了就回传到卡片上』）：
               · 手里是**服务器真号** → `huntById()`：**只往下滚、只读那些链接**，撞见写着这个号的行才点它一下，
                 整趟一条别人的对话都不点开（点开别人的 = 拿这扇唯一窗口去重看已经回完的那几张，又慢又占位）。
               · 手里是**临时号**（压根没号可找）→ 才退回 `sweep()` 那一趟：一条条点开、用正文验。
               按 W 那一趟（fast）和手工回传那一趟（noSweep）到这就收：他要的是一下子跳到 / 别滚侧栏。 */
            var 最后一手 = 不翻
              ? Promise.resolve({ ok: false,
                  how: (h.不轮别条 ? '侧栏里这一屏没有链到 ' + wantId + ' 的那一条（这一趟不轮别人那些对话）'
                    : '照链接换过 ' + (h.试过 || []).length + ' 个号，正文里都没有我们那段词') +
                    '（这一趟不点不翻，请把左边那条对话自己点一下再来）' })
              : (wantId && !wasLocal ? huntById() : sweep());
            return 最后一手.then(function (s) {
                if (s.ok) return s;
                /* 几条路都没换成 = 这一页被我们推到了一个它认不得的地址上（豆包把临时号那条顶回**空对话**，
                   用户眼前那一页就这么没了）。原样退回去了再报失败 —— 收图改成看抓包，不必动这一页。 */
                var bounced = !simulated && String(hrefNow() || '') !== startHref;
                if (bounced) {
                  try { history.pushState(null, '', startHref); } catch (e) { void e; }
                  try { window.dispatchEvent(new PopStateEvent('popstate', { state: null })); } catch (e) { void e; }
                }
                return { ok: false, how: (blocked || '地址换了、这一页没换出那条内容（侧栏也没找到对得上的标题）') +
                  (bounced ? '；已把那一页退回原处' : '') + '｜' + s.how +
                  (挡开 ? '（这一趟跳开了 ' + 挡开 + ' 条已经回传完的对话）' : '') +
                  (放开过滤 ? '（名单把这一屏全挡住了 = 一定有误，这一趟**不跳过任何一条**重看一遍）' : ''),
                  靠: '都没有', 顶回原处: bounced, 侧栏对上的: c.标题 || '', 挡开的已回: 挡开, 过滤放开过: 放开过滤,
                  /* `没翻完` 只给**编组轮跳**那一趟（它可以慢慢翻）；按 W 和手工回传那一律 false ——
                     面板见到 true 会再打一枪，那就又变成"一直往下滚"（他 10:50 退过的东西） */
                  没翻完: !不翻 && !!s.没翻完, 点开试过: s.试过 || [], 证据: evidence({}) };
              });
          });
        });
      });
    }
    if (wantId && !wasLocal) {
      return clickById().then(function (b) {
        if (b.ok) return 带号({ ok: true, 靠: '照那条链接点进去', 侧栏对上的: b.标题 || '',
          how: '点了侧栏那条链到 ' + wantId + ' 的对话（跟人手点一样，没改地址）' +
            (b.正文认上 ? '，正文里那句词也认上了' : '，地址已经是这一单的号（那句词被豆包折起来了，归属按门牌认）') });
        return 走地址();
      });
    }
    return 走地址();
  }

  /** 只读一眼这一页此刻的地址（`acChatId`）。为什么单开一手：刚发出去那一两秒里，豆包会把地址栏上的
      临时号 `local_xxx` 换成服务器真号 —— 而**发送完这一刻，页面本来就停在它自己那条对话上**，
      读一次就拿到了。卡上记了真号，往后每一片"回自己那条对话"就是改个地址（200 毫秒的事），
      不必点侧栏、不必照链接一个个试、更不必往下滚（他 11:5x 说的"回传要反应很久"就差这一步）。 */
  function chatIdFn() {
    var h = String(location.href || '');
    var m = /\/chat\/([^/?#]+)/.exec(h);
    return { tag: 'acChatId', href: h, id: m ? m[1] : '' };
  }

  /** #197 那一条：展开着的豆包页跟着选中的卡片换对话。走的就是上面那三段（这里只是包一层）。
      换成真号也在这里补齐：上面那三段里只有「逐条点开」那一段自己会写这一格，
      但**换成功的那一刻页面上的地址就是真号** —— 按 W 那一路要靠这一格把卡上的临时号换掉
      （不换的话这张卡一辈子捏着 `local_xxx`，每回按 W 都得重翻一遍侧栏，回传也照样找不到）。 */
  function chatJumpFn(opt) {
    /* 走 `fast` 那一档 + 带上**这张卡的名字** —— 走到这一层的只有"他自己按 W"（选中卡片自动跟页
       2026-10-21 就取消了）。他要的是**一下子跳到**：认侧栏标题（含这张卡的名字）→ 认不出就照那些
       链接里挂着的真号一个个改地址、拿正文验（**一条都不点、那一列也不滚**）→ 还不成就照实说。 */
    return acGotoChat({ url: String((opt && opt.url) || ''), probe: String((opt && opt.probe) || ''),
      names: (opt && opt.names) || [], ms: (opt && opt.ms) || 1500, fast: true });
  }

  /** 面板的四项下拉 → 要在豆包页面上核对的清单（模型 / 比例 / 张数 / 时长）。
      「自适应」不是一种比例，豆包那个钮上写的是「自动」（用户截图里就是这两个字），所以整组叫法都算对上。
      owners 是钮上可能写的词；look 是"这一类的值长什么样"的正则 —— 豆包的比例钮往往只写
      「9:16」不带「比例」两个字，只能靠"这是另一个比例"认出它就是那个归属钮。 */
  function planOf(g) {
    var out = [];
    var name = String((g && g.model) || '').trim();
    if (name) {
      out.push({ key: 'model', label: '模型', owners: ['模型'], look: 'seedream|seedance|seed\\s*\\d',
        want: [name, name.replace(/^(Seedream|Seedance)\s*/i, '')] });
    }
    var k = String((g && g.ratio) || '').split('/')[0].trim();
    out.push(/^\d+:\d+$/.test(k)
      ? { key: 'ratio', label: '图片比例', owners: ['比例', '尺寸'], look: '\\d{1,2}\\s*[:：]\\s*\\d{1,2}', want: [k, k.replace(':', '：')] }
      /* 「自适应」在豆包那个钮上写的是「自动」（用户截图里就是这么写的），两个叫法都算对上 */
      : { key: 'ratio', label: '图片比例(自适应)', owners: ['比例', '尺寸'], look: '\\d{1,2}\\s*[:：]\\s*\\d{1,2}', want: ['自适应', '自动', '智能', '原始', '默认'] });
    if (g && g.kind === 'video') {
      var d = g.duration || 15;
      out.push({ key: 'duration', label: '视频时长', owners: ['时长'], look: '\\d+\\s*(秒|s)', want: [d + '秒', d + 's', d + 'S'] });
    } else {
      /* 张数在豆包那排里是个「1张 ▾」的下拉（用户截图 2 里能看到），所以也算一项 */
      var c = Math.max(1, Math.min(4, (g && g.count) || 1));
      out.push({ key: 'count', label: '张数', owners: ['张'], look: '\\d+\\s*张', want: [c + '张'] });
    }
    return out;
  }

  /** 在豆包页面里跑这一段：把面板选的模型 / 比例 / 时长落到豆包自己的控件上。
      ⚠ 用户 2026-10-20（#195）之后**发送链路不再调它** —— 图片和视频都不进生成模式，
      那三项改由提示词那句话带过去（见 genPanel.syncTail）。这一段留着是因为它是目前唯一
      一份"豆包输入条上那些钮怎么认"的代码，自测还直接喂假 DOM 跑它；他确认新链路好用之后可以整块删掉。
      口径只有一条 —— **认文字，不认类名**：
      ① 输入条上的钮里已经有文字对得上的 → 说明本来就是这个档，不点；
      ② 对不上才找它的归属钮（写着「模型」「比例」「时长」那种）点开，在弹层里挑文字对得上的那一项；
      ③ 点完回读一遍，读不到就算没对上，如实回报。

      2026-10-13 出过一次事，规矩就是这么来的（豆包设置核对.json 里 saw 写着一条对话标题）：
      输入框没找到的时候，"输入条附近"这个圈会大到把**左栏的历史对话**整排圈进来，那条标题里刚好有
      「模型」两个字，一点就把窗口跳到那个对话去了，接着写提示词就找不到输入框 —— 整单没发出去。
      所以：找不到输入框就直接收工，一个东西都不点；可点的范围锁在输入框自己那个容器里，
      而且必须横向落在输入框那一条的宽度内；链接（会跳页的）一律不碰；点完还回查地址有没有变。
      spec = { items: 核对清单, mode: '图像生成' | '视频生成' | '' } —— 先进模式再谈设置，
      因为比例/时长/图片模型这几个钮只在对应生成模式里才存在。 */
  function settingsFn(spec) {
    var plan = (spec && spec.items) || [];
    var modeWord = String((spec && spec.mode) || '');
    var quick = (spec && spec.ms) || 0;      /* 自测传的短等待，正常跑用页面上真实的渲染时间 */
    function wait(ms) { return new Promise(function (d) { setTimeout(d, ms); }); }
    function norm(s) { return String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ''); }
    function txt(el) {
      return norm((el.textContent || '') + '|' + (el.getAttribute && (el.getAttribute('aria-label') || '') || '') +
        '|' + (el.getAttribute && (el.getAttribute('title') || '') || ''));
    }
    function shown(el) {
      var r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.top < window.innerHeight && r.bottom > 0 && r.left < window.innerWidth && r.right > 0;
    }
    function raw(el) { return String(el.textContent || '').replace(/\s+/g, ' ').trim(); }
    function click(el) {
      var r = el.getBoundingClientRect();
      ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(function (t) {
        el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
      });
    }
    function composer() {
      return document.querySelector('div.tiptap.ProseMirror')
        || document.querySelector('.ProseMirror')
        || document.querySelector('[contenteditable="true"]');
    }
    /* 点完模式钮豆包（React）会把整个输入区卸掉再重装 —— 中间那一拍 `composer()` 是空的。
       老写法只看一眼就判成"这一页跳走了"，紧接着写词必然「没找到输入框」，整单作废
       （2026-10-15 真机：新对话点好了、模式钮点了、一个字都没发出去）。给它一段时间挂回来。 */
    var remountMs = quick ? quick * 60 : 6000;   /* 和写词那一步同一道闸，别这边先判死、那边又等到 */
    function composerBack(limit) {
      var t0 = Date.now();
      return new Promise(function (d) {
        (function tick() {
          if (composer()) return d(true);
          if (Date.now() - t0 >= (limit || remountMs)) return d(false);
          setTimeout(tick, quick ? 5 : 120);
        })();
      });
    }
    var ed = composer();
    var href0 = String(location.href || '');
    if (!ed) {
      return Promise.resolve({ ok: false, skipped: true, how: '没找到豆包输入框（窗口还在加载，或不在对话页）', mode: null, items: [], bar: [], href: href0 });
    }
    /* 输入条 = 输入框那一横条 + 它旁边那排模式/设置钮（用户 2026-10-13 两张截图对得很清楚：
       没进模式时那排是「对话 / 图像生成 / PPT 生成 / 帮我写作 / 更多 / 豆包 快速」，
       进了模式变成「+ / 图像生成 × / 模型 Seedream 5.0 Flash / 比例 自动 / ···」）。
       先按"输入框往上找装着好几个钮的祖先"，找不到就用整页按几何筛 —— 豆包把输入框套得很深，
       6 层里凑不满 3 个钮，那一层根本没有输入条（真机那份 bar:[] 就是这么来的：
       模式钮、模型、比例一个都没点到，请求正文里模型还是「豆包 快速」）。 */
    var host = findHost(ed);
    function findHost(e2) {
      var h = e2;
      for (var up = 0; up < 6; up++) {
        if (!h.parentElement) break;
        h = h.parentElement;
        if (h.querySelectorAll('button,[role="button"]').length >= 3) break;
      }
      return h;
    }
    function inBand(b, er) {
      if (!shown(b) || b.disabled) return false;
      if (b.tagName === 'A' || b.querySelector('a')) return false;    /* 会跳页的一律不点 */
      if (raw(b).length > 28) return false;      /* 一大段文字 = 那是容器/气泡，不是设置钮 */
      var r = b.getBoundingClientRect();
      /* 横向必须落在输入框那一列（左右各 24px），纵向从输入框往上 340、往下 240：
         侧栏那条历史对话在左边 24px 之外、上一条消息的操作图标在上方 340px 之外，都进不来 */
      return r.left >= er.left - 24 && r.right <= er.right + 24 &&
        r.top > er.top - 340 && r.top < er.bottom + 240;
    }
    function poolIn(root, er) {
      return [].slice.call(root.querySelectorAll('button,[role="button"],[role="combobox"],[role="tab"]'))
        .filter(function (b) { return inBand(b, er); });
    }
    /* 输入框这个节点在豆包上会被换掉：点完「图像生成」进模式，React 把原来那个 ProseMirror
       整个卸了重装 —— 再拿旧引用量矩形就是一串 0，于是"输入条"筛出来啥也没有
       （真机 2026-10-13 那份：模式点成功了、提示词都换词了，可模型/比例还是"没这个钮"）。 */
    function edRect() {
      var e2 = (ed && document.contains(ed)) ? ed : composer();
      if (!e2) return ed.getBoundingClientRect();
      ed = e2;
      /* 输入框被重挂时它那一圈祖先也换了一套：容器同样要重新认，不然筛出来的全是脱离文档的旧钮 */
      if (!document.contains(host)) host = findHost(e2);
      return e2.getBoundingClientRect();
    }
    function bar() {
      var er = edRect();
      var list = poolIn(host, er);
      return list.length ? list : poolIn(document, er);
    }
    function hitW(want) {
      return function (el) {
        var t = txt(el);
        for (var i = 0; i < want.length; i++) if (t.indexOf(norm(want[i])) >= 0) return true;
        return false;
      };
    }
    function pick(list, want) {
      var f = hitW(want);
      for (var i = 0; i < list.length; i++) if (f(list[i])) return list[i];
      return null;
    }
    /* 弹层里的候选：带 role 的优先，其余只收"文字很短"的叶子（一长段话里也含 "16:9"，不能当选项）。
       一层套一层的好几个都含这个值时，只留最里面那个 —— 点外层容器等于什么都没点。 */
    function options(want) {
      var nodes = [].slice.call(document.querySelectorAll(
        '[role="menuitem"],[role="option"],[role="radio"],[role="checkbox"],li,button,[role="button"],span,div'));
      var f = hitW(want);
      var hit = nodes.filter(function (n) {
        return shown(n) && raw(n).length <= 24 && !(n.tagName === 'A' || n.querySelector('a')) && f(n);
      });
      return hit.filter(function (n) {
        for (var i = 0; i < hit.length; i++) if (hit[i] !== n && n.contains(hit[i])) return false;
        return true;
      });
    }
    function labels() {
      /* 光看文字会把"只有图标的钮"整个漏掉（豆包那个 ··· 就是），所以给它们留个位置标记 */
      return bar().map(function (b) {
        var t = raw(b);
        if (t) return t.slice(0, 20);
        var r = b.getBoundingClientRect();
        return '（图标钮 ' + (b.getAttribute('aria-label') || b.getAttribute('title') || '') +
          ' @' + Math.round(r.left) + ',' + Math.round(r.top) + '）';
      }).slice(0, 40);
    }
    /* 弹层里到底列了哪些档：不看"对不对得上"，全带回去。
       对不上时这份清单就是证据 —— 豆包给的叫法跟我猜的不一样，看一眼就知道该改哪。 */
    function listOptions() {
      var nodes = [].slice.call(document.querySelectorAll(
        '[role="menuitem"],[role="option"],[role="radio"],[role="checkbox"],li'));
      var hit = nodes.filter(function (n) { return shown(n) && raw(n).length <= 24; });
      return hit.filter(function (n) {
        for (var i = 0; i < hit.length; i++) if (hit[i] !== n && n.contains(hit[i])) return false;
        return true;
      }).map(function (n) { return raw(n).slice(0, 18); }).slice(0, 12);
    }
    function rx(src) {
      var s = String(src || '');
      if (!s) return null;                 /* 空的 look 会匹配到一切，绝不能当"归属钮" */
      try { return new RegExp(s, 'i'); } catch (e) { return null; }
    }
    /* 归属钮的第二套认法：文字里没写「比例」但明摆着是另一个比例（"9:16"）→ 那就是它 */
    function pickLook(list, re, want) {
      if (!re) return null;
      var f = hitW(want);
      for (var i = 0; i < list.length; i++) {
        if (re.test(txt(list[i])) && !f(list[i])) return list[i];
      }
      return null;
    }
    /* 先进豆包的生成模式，再谈设置：比例 / 时长 / 图片模型 这些钮只有进了模式才存在。
       但设置钮本来就在的话绝不点模式钮 —— 那两个钮是开关式的，再点一下可能反而退出模式。 */
    function anyOwner() {
      var list = bar();
      for (var q = 0; q < plan.length; q++) {
        var it2 = plan[q];
        if (pick(list, it2.owners) || pickLook(list, rx(it2.look), it2.want)) return true;
      }
      return false;
    }
    function phText() {
      var e2 = composer();
      /* 没有输入框要如实报 null：原来退成空串，结果"点完模式钮输入框没了"被 `rep` 读成
         「提示变成『』」= 当成换词成功（真机那份就是这么谎报进模式的） */
      if (!e2) return null;
      var t = e2.getAttribute('data-placeholder') || e2.getAttribute('placeholder') || '';
      if (!t && e2.querySelector) {
        var w = e2.querySelector('[data-placeholder]');
        t = w ? (w.getAttribute('data-placeholder') || '') : '';
      }
      return String(t);
    }
    function tryMode() {
      if (!modeWord) return Promise.resolve(null);
      /* 点完模式钮要回读，两种证据都算:
         ① 输入条上冒出了我要的设置钮（进了「图像生成」才有「模型 …」「比例 …」）；
         ② 输入框的空态提示换了词（截图实测：「发消息或按住空格说话…」→「描述你想要的图片」）。
         两条都没有才说"可能没进模式"；页面根本没有占位提示机制时不拿②说事，免得误报。 */
      function rep(ok, how) {
        if (anyOwner()) return { word: modeWord, ok: ok, how: how + '（设置钮已出现）' };
        var ph1 = phText();
        /* 输入框整个不在了：这不是"换词进模式"，如实说不 ok（后面那一步会等它挂回来再核对） */
        if (ph1 === null) return { word: modeWord, ok: false, how: how + '，但点完输入框就不见了' };
        if (ph0 && ph1 !== ph0) return { word: modeWord, ok: ok, how: how + '（输入框提示变成「' + ph1.slice(0, 16) + '」）' };
        if (ph0) return { word: modeWord, ok: false, how: how + '，但输入条和输入框提示都没变化（可能没进模式）', bar: labels() };
        return { word: modeWord, ok: ok, how: how };
      }
      if (anyOwner()) return Promise.resolve({ word: modeWord, ok: true, how: '本来就在，没点模式钮' });
      var ph0 = phText();
      var b = pick(bar(), [modeWord]);
      if (b) {
        click(b);
        return wait(quick || 900).then(function () { return rep(true, '点了「' + modeWord + '」'); });
      }
      var more = pick(bar(), ['更多']);
      if (!more) return Promise.resolve({ word: modeWord, ok: false, how: '输入条上没有「' + modeWord + '」这个钮', bar: labels() });
      click(more);
      return wait(quick || 600).then(function () {
        var h = pick(bar(), [modeWord]);
        if (!h) return { word: modeWord, ok: false, how: '展开「更多」里也没有「' + modeWord + '」', bar: labels() };
        click(h);
        return wait(quick || 900).then(function () { return rep(true, '从「更多」里点了「' + modeWord + '」'); });
      });
    }
    function esc() {
      [document, document.body, document.documentElement].forEach(function (n) {
        if (!n) return;
        try { n.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); } catch (e) { void e; }
      });
    }
    /* 豆包把一部分设置（实测就是「张数」）收在最右边那颗"只有图标、连 aria 都没有"的钮（···）后面。
       只能按位置认：必须在"最后一个已经认出来的设置钮"的右边（左边那颗是「+」上传，绝不能点）。
       点完必须真的看到我要的那一项才算数；没看到就 Esc 收掉，而且全程只试这一次。 */
    var triedMore = false;
    function moreBtn() {
      var list = bar(), x = -1;
      plan.forEach(function (it) {
        var o = pick(list, it.owners) || pickLook(list, rx(it.look), it.want);
        if (o) x = Math.max(x, o.getBoundingClientRect().right);
      });
      if (x < 0) return null;                       /* 一个设置钮都没认出来 → 没法定位"右边" */
      var c = null;
      list.forEach(function (b) {
        if (raw(b)) return;
        var r = b.getBoundingClientRect();
        if (r.left < x - 8) return;
        if (!c || r.left > c.getBoundingClientRect().left) c = b;
      });
      return c;
    }
    function settle(it) {
      var open = it.ms || 700, back = it.ms || 500;
      var list = bar();
      var on = pick(list, it.want);
      if (on) return Promise.resolve({ key: it.key, label: it.label, want: it.want[0], ok: true, how: '本来就是', saw: raw(on).slice(0, 24) });
      var owner = pick(list, it.owners) || pickLook(list, rx(it.look), it.want);
      var saw = owner ? raw(owner).slice(0, 24) : '';
      if (!owner) {
        var mb = triedMore ? null : moreBtn();
        if (!mb) {
          return Promise.resolve({ key: it.key, label: it.label, want: it.want[0], ok: false, how: '输入条上没这个钮',
            saw: '', opts: listOptions() });
        }
        triedMore = true;
        click(mb);
        return wait(open).then(function () {
          if (gone()) return { key: it.key, label: it.label, want: it.want[0], ok: false, how: '点完页面跳走了（剩下的我不再点）', saw: '', aborted: true };
          var all = options(it.want), seen = listOptions();
          if (!all.length) {                        /* 点开一看不是我要的那个弹层（比如是麦克风）：收掉，别再点 */
            esc();
            return { key: it.key, label: it.label, want: it.want[0], ok: false, how: '展开了最右边的图标钮，里面没有这项', saw: '', opts: seen };
          }
          click(all[0]);
          return wait(back).then(function () {
            var after = pick(bar(), it.want);
            return { key: it.key, label: it.label, want: it.want[0], ok: !!after,
              how: after ? '从最右边的「···」里点上了' : '点了但没读回确认',
              saw: raw(after || mb).slice(0, 24), opts: seen };
          });
        });
      }
      click(owner);
      return wait(open).then(function () {
        if (gone()) return { key: it.key, label: it.label, want: it.want[0], ok: false, how: '点完页面跳走了（剩下的我不再点）', saw: saw, aborted: true };
        var all = options(it.want);
        var seen = listOptions();
        if (!all.length) return { key: it.key, label: it.label, want: it.want[0], ok: false, how: '展开了但列表里没有这项', saw: saw, opts: seen };
        click(all[0]);
        return wait(back).then(function () {
          if (gone()) return { key: it.key, label: it.label, want: it.want[0], ok: false, how: '点完页面跳走了（剩下的我不再点）', saw: saw, aborted: true };
          var after = pick(bar(), it.want);
          return { key: it.key, label: it.label, want: it.want[0], ok: !!after,
            how: after ? '点上了' : '点了但没读回确认',
            saw: raw(after || owner).slice(0, 24), opts: seen };
        });
      });
    }
    function gone() { return String(location.href || '') !== href0 || !composer(); }
    var out = [], i = 0, stopFor = '';
    function next() {
      if (i >= plan.length) return Promise.resolve(null);
      if (stopFor) {                        /* 已经跳走过一次就别再点了，剩下的项如实记"没核对" */
        var left = plan[i++];
        out.push({ key: left.key, label: left.label, want: left.want[0], ok: false, how: '没核对（' + stopFor + '）' });
        return Promise.resolve(null).then(next);
      }
      var it = plan[i++];
      return settle(it).then(function (r) {
        out.push(r);
        if (r.aborted) stopFor = '页面已经跳走了';
        return wait(it.ms || 250);
      }).then(next, function (e) {
        out.push({ key: it.key, label: it.label, want: it.want[0], ok: false, how: '出错：' + String((e && e.message) || e) });
        return wait(it.ms || 250).then(next);
      });
    }
    var modeRep = null, lostComposer = false;
    function bail(extra) {
      /* 决定放弃这一单的时候，把页面上看得见的钮一起带回去：下一次真机翻车一眼看得出当时停在哪一页 ——
         是输入框换了没挂回来，还是这一页压根没有输入条（那份核对文件是唯一能告诉我这些的东西） */
      var seen = [].slice.call(document.querySelectorAll('button,[role="button"],a'))
        .filter(shown).map(function (b) { return raw(b).slice(0, 12); })
        .filter(Boolean).slice(0, 24);
      var o = { ok: false, how: stopFor, mode: modeRep, items: out, bar: labels(),
        钮: seen, 有可写的框: !!composer(), 地址没换: String(location.href || '') === href0,
        href: String(location.href || ''), at: new Date().toISOString() };
      if (extra) for (var k in extra) o[k] = extra[k];
      return o;
    }
    function sweep() {
      return next().then(function () {
        /* 可能还开着弹层：按一次 Esc 收掉，别挡住后面写提示词 */
        esc();
        return { ok: !stopFor, how: stopFor, mode: modeRep, items: out, bar: labels(),
          href: String(location.href || ''), at: new Date().toISOString() };
      });
    }
    /* 点完模式钮这一页有两种"看着不对"，得分开对待：
       ① 地址真的换了 → 那是跳到别处了，剩下的项不再点（老行为）；
       ② 地址没换、只是输入框暂时没了 → 豆包在重挂输入区，等它挂回来再继续核对。
         老写法把②当成①，当场停下后又照样去写词，于是整单报「没找到输入框」
         （2026-10-15 真机就是这么一个字都没发出去）。 */
    return Promise.resolve(tryMode()).then(function (m) {
      modeRep = m;
      if (String(location.href || '') !== href0) { stopFor = '点完模式钮这一页跳到了别处'; return null; }
      if (composer()) return null;
      return composerBack().then(function (back) {
        /* 框刚挂出来那一瞬，它旁边那排钮还在渲染：稍等一拍再核对，别急着判成"没这个钮" */
        if (back) return wait(quick ? 20 : 350);
        stopFor = '点完「' + modeWord + '」之后，豆包这一页的输入框一直没有再出现';
        lostComposer = true;
        return null;
      });
    }).then(function () { return stopFor ? bail({ lost: lostComposer }) : sweep(); });
  }

  function pollFn(opts) {
    var limitMs = opts.ms, wantVideo = !!opts.video;
    /* 配方（T5-B）：哪些地址算"豆包生成产物"。页面里拿不到 AC.Recipe，所以由外部带进来；
       没带/带空就用内置那三个词，行为与今天一致。 */
    var 命名 = (opts.命名 && opts.命名.length) ? opts.命名.map(function (s) { return String(s).toLowerCase(); })
      : ['rc_gen_image', 'gen_image', 'generated'];
    /* ---------------- 分时收图要先"回到自己那条对话"（用户 2026-10-20 实测：A/B/C 三条对话
       在豆包那边是同时生成的，切走再切回来图还在）----------------
       一扇窗口同时有几单在等，轮到谁就把页面切到谁那条 —— 走 #197 那三段路（比对话门牌 →
       pushState+popstate → 还不行就点侧栏那条），拿这句提示词的开头验"这页真换成那条了"。
       底片（发这条对话时页上本来有哪些图）按对话门牌各存一份，见 sendFn 里写的 window.__acBaseOf。 */
    var chat = String(opts.chat || '');
    var store = window.__acBaseOf || (window.__acBaseOf = {});
    /* 键：/chat/xxxx 那一截。豆包新建那条的地址先写 local_xxx、真号后来才换上去，
       整串地址会带 query —— 比整串就存一份取不到一份（今天那两份现场都是这个） */
    /* ⚠ 门牌那式子在**这里自己写一遍**，不用 PARTS 的 acCid：pollFn 跟 sendFn / confirmFn 一样
       随时可能被自测直接调（不经 code()，那时 PARTS 那批名字不在作用域里）—— 同步引用一个不存在的
       名字就是 ReferenceError，整条 await 挂死（这套自测停在某一条后面 8 分钟就是这么来的）。 */
    function cid(u) { var m = /\/chat\/([^/?#]+)/.exec(String(u || '')); return m ? m[1] : ''; }
    /* 这一页此刻的地址。自测里可以把 `window.__acPageHref` 设成豆包那条对话的地址，用来演
       「页面就停在这一条上」（那一台里 location.href 是我们自己的 file:// 页，跟任何门牌都比不出）；
       正常跑时这个全局没人写。 */
    function pageHref() { try { return String(window.__acPageHref || location.href || ''); } catch (e) { return ''; } }
    var wantId = cid(chat);
    /* 卡片手里这一串号是不是**服务器真号**。⚠ 临时号有**两种**（#481）：`local_xxx`，以及豆包新建那条
       地址上先挂的**日期形草稿号**（`20261112201325` = 年月日时分秒）—— 发出去以后豆包另开一条真号对话，
       那种草稿号地址再也不会是我们的那条。式子在这里自己写一遍（这段常被自测裸调，引不到 PARTS）。 */
    function acTempId(x) {
      x = String(x || '');
      return !x || /^local_/i.test(x) || /^20\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])[0-2]\d[0-5]\d[0-5]\d$/.test(x);
    }
    var wantReal = !acTempId(wantId);
    var ckey = wantId || chat.split('#')[0];
    /* ⚠ 门牌这条判据**只管手工回传**：正常那一趟有底片差集 + 这句提示词 + 抓包时刻三道凭据，
       拿严格的门牌去卡它，豆包一把早先的消息虚拟滚动卸载掉就会连门都进不来 —— 变成"图不回传"（#213 他的第 2 条）。
       回传那一趟不一样：它不比底片，唯一的分辨就是"这是不是这一单那条对话"，
       门牌空着绝不能当"那就是这一页"，否则随便一条正开着的对话都能通过，把别人那条的产物写进这张卡。 */
    function hereIsMine() {
      /* 就这一单在用这扇窗口（调度那一层算出来的 `holdPage`）→ **当前这一页就是提交那一页**：
         我们从没跳过页，豆包只是把地址栏上的临时号换成了服务器真号。这时候拿门牌比死一定比不出，
         于是一片一片被判成"不在这条对话上"→ 一片一片去跳转 → 他眼前就是"生成时一直在切换对话条"，
         而图早就在页上了没人扫（用户 2026-10-29 13:19 那份）。手工回传那一趟不走这里（它不比底片，
         必须认死门牌，见上面那段）。
         ⚠ 这一条**只在该单手里还没有真门牌时**才作数（用户 2026-10-30 那份"回传的不是这条对话的图"）：
         「页面没被人跳过」推不出「这一页就是这一单的」—— 卡片已经把真号握在手里了，那就比得出，
         比不出一律不算在这一条上。手里只有临时号（或压根没号）时才退回"这一页就是我们提交那一页"。 */
      if (opts.holdPage && !opts.recover && !wantReal) return true;
      return opts.recover ? (!!wantId && cid(pageHref()) === wantId)
        : (!wantId || cid(pageHref()) === wantId);
    }
    /* 手里有**真门牌**时这一页必须对得上号 —— 这一句是硬闸，谁（包括下面 shownHere 认到的正文）
       都不能绕过它放行。手里是临时号/没号时才让正文来补（豆包会把 local_xxx 换成真号，硬比永远比不出）。 */
    function 门牌对得上() { return !wantReal || cid(pageHref()) === wantId; }
    /* 跳不跳这一页由**调度那一层**决定（每一单最多跳一次）：
       opts.jump = 跳过去；不跳又不在这一条对话上 → 直接 skipped 交回去，别在这一页上乱扫。
       为什么不再每一片都跳：豆包把临时号那条顶回空对话，跳一次就把用户眼前那一页弄没了。 */
    function goThere() {
      /* acGotoChat 是 PARTS 里那份（只有经 code() 注入时才有）。万一这段被谁直接调、名字不在作用域，
         引用它会抛 ReferenceError 并把整条 await 挂死 —— 这里先探一下，宁可报"跳不了"也不挂。 */
      if (typeof acGotoChat !== 'function') {
        return Promise.resolve({ ok: false, how: '这段是裸调的（没带 PARTS 那批助手），不跳' });
      }
      return acGotoChat({ url: chat, probe: opts.probe || '', tip: opts.tip, ms: opts.jumpMs,
        strict: !!opts.recover, sweepNoId: !!opts.ask,
        /* 「把侧栏一条条点开 + 往下滚」这一手**只留给编组里几张卡轮这一页**那一趟。
           调度那一层给的 `maySweep` 说 false 就不许翻（单个节点 / 手工回传一张卡）：
           认标题、照链接换都不点不滚，全走空就照实说 —— 他 2026-10-29 12:56 那份现场
           「每个对话页面都往下滚」就是这一手在手工回传那一趟里跑。
           ⚠ 只在**明说 false** 时才收（`undefined` 是那些自己直接喂 pollFn 的用例，口径不许变）。 */
        noSweep: opts.maySweep === false,
        /* 这一批里**已经回传完**的那些对话（桌面侧的账本，页面里拿不到，只能随 opt 送进来）：
           照标题点 / 照链接换 / 一条条点开那几手一律跳过它们（他 2026-11-04：已经回传的不用再滚动到、再识别） */
        跳过号: opts.跳过号 || [],
        /* 把**这张卡的名字**也当候选去认侧栏标题（他 2026-11-04 02:29 那份：提示词开头是
           「少女：与柳如烟相似的红衣」，豆包给那条对话起的却是「红衣执伞人设定图」= **卡名**，
           公共前缀 0 → 认标题那手永远空，手里又是临时号不能比地址 → 240 秒一次都没跳到自己那条 */
        names: opts.names || [] })
        .then(function (r) { return r || { ok: false, how: '跳那条对话那段没回话' }; });
    }
    /* 认内容不认地址：这一页上正看着我们那句提示词 = 本来就停在这一单那条对话上。
       ⚠ 那就一次都别跳 —— 豆包新建那条的地址是临时号（local_xxx），拿它跳会被顶回一条空对话，
       等于把用户眼前那一页弄没了（用户 2026-10-21 第二条报的就是「点发送后页面没在提交生图那条对话上」）。
       这句 flattening 在函数里**自己写一遍**：pollFn 也给自测直接调（不经 code()，PARTS 不在作用域里）。 */
    function shownHere() {
      var w = String(opts.probe || '').replace(/@\[([^\]]*)\]/g, '$1').replace(/@/g, '').replace(/\s+/g, '').slice(0, 24);
      if (!w) return hereIsMine();
      /* 跟 confirmFn / gotoChat 同一套容错：豆包把长消息折起来时开头 24 字不在页面上，
         一级一级退到 16、12 字（再短就不许，短了分不清是哪一张卡）。 */
      var CAND = w.length <= 16 ? [w] : [w, w.slice(0, 16), w.slice(0, 12)];
      var p = '';
      try { p = String((document.body && (document.body.innerText || document.body.textContent)) || '').replace(/\s+/g, ''); }
      catch (e) { return hereIsMine(); }
      for (var wi = 0; wi < CAND.length; wi++) if (p.indexOf(CAND[wi]) >= 0) return true;
      return false;
    }
    var onIt = shownHere();
    var 串页 = !门牌对得上();
    /* 手里没门牌时（`chat` 空）"这一页是不是我们那条"根本没法判 —— shownHere 只能"没人可比就算数"，
       所以这一趟要按**正文**去找：opts.jump（等确认那一档每片都会要求）就照样去 goThere，
       由 acGotoChat 里的 sweepNoId 那一路把侧栏一条条点开、用正文认出我们那条。
       ⚠ 但**手里握的是服务器真号时**（`串页`），正文对上也不许放行：两张卡提示词开头 24 字一样
       （编组里改一个字很常见）、或侧栏那条标题里就带着这句话，都会让"看着像我们的"落在**别人那条对话**上，
       于是把别人那条的图写进这张卡（用户 2026-10-30 报的正是这个形状，他是先手动回传才发现的）。 */
    var first = (opts.jump && (!onIt || !chat || 串页)) ? goThere()
      : Promise.resolve((onIt || hereIsMine()) && !串页
          ? { ok: true, how: '页面本来就停在这一条对话上（没动它）' }
          : { ok: false, skipped: true,
              how: 串页 ? ('这一页的号是 ' + (cid(pageHref()) || '（没有号）') +
                '，这一单要的是 ' + wantId + ' —— 不在这条对话上，不取东西')
                : '这一页不在这条对话上（没动它）' });
    return first.then(function (g) {
      if (!g.ok) {
        return g.skipped ? { skipped: true, stage: 'here', url: String(pageHref() || ''),
            门牌对不上: 串页 ? { 手里要的: wantId, 页上是: cid(pageHref()) } : null }
          : { error: '换不回这一单那条对话（' + g.how + '）', stage: 'jump', jumped: false,
              url: String(pageHref() || ''), 证据: g.证据 || null, 靠: g.靠 || null,
              /* 那两条线索只有 acGotoChat 那一层看得见，这里不接住就一直丢：
                 「有没有把用户那一页顶回原处」决定我敢不敢再跳，「侧栏对上的是哪条标题」
                 告诉我豆包那条对话到底还在不在列表里。 */
              顶回原处: g.顶回原处 == null ? null : !!g.顶回原处,
              侧栏对上的: g.侧栏对上的 || '', 点开试过: g.点开试过 || [] };
      }
      /* 点侧栏那条时豆包会把地址换成服务器真号（local_xxx → 真号）= 还是这一条对话：
         底片跟着搬过去。不搬的话按新号在这份表里查不到，会退回全页共用那份 ——
         那份是**最后交单那一单**的底片，拿它看这条对话就会把刚发出去的参考图当成"本来就有"、
         或者把别人的图当结果，两种都长成"图没回传到卡片上"。 */
      var nowKey = cid(pageHref()) || ckey;
      if (nowKey !== ckey && store[ckey] && !store[nowKey]) { try { store[nowKey] = store[ckey]; } catch (e) { void e; } }
      ckey = nowKey;
    var base = (ckey && store[ckey] ? store[ckey] : (window.__acBase || [])).slice();
    /* 右键「回传图片/回传视频」那一趟（opts.recover）：成果**早就挂在这条对话里了**，
       底片差集反而把它当成"本来就有"筛掉 —— 所以这一档不比底片，改认地址：
       豆包生成产物的命名空间（rc_gen_image）才是结果，他自己粘进去的参考图不是。 */
    var recover = !!opts.recover;
    if (recover) base = [];
    /* 面板要几张就等到几张；图片 150ms 一轮（视频保持 1s 稳定判据） */
    var want = Math.max(1, opts.want || 1);
    var every = opts.every || (wantVideo ? 1000 : 150);
    var graceMs = opts.graceMs == null ? (wantVideo ? 0 : 400) : opts.graceMs;
    /* 交出去之前扫一眼页面文字（豆包写「生成中/请稍后」时别抢跑）；自测可以关掉单看节奏 */
    var gateBusy = opts.checkBusy !== false;
    /* 发送之后先"重新打底"一次：刚粘进去的参考图也会作为消息里的图片渲染出来，
       它同样是"新出现的、已解码的 img"，不认出来就会把用户自己那张图当结果捞回去。
       ⚠ 手工回传那一趟绝不能重新打底：它唯一的凭据就是"这条对话里那些产物地址"，
       一打底就把要取的东西全归成"本来就有"，等于永远回传不到。 */
    /* 面板要几张就等到几张；图片 150ms 一轮（视频保持 1s 稳定判据）
       ⚠ 打底那 1.2 秒**只在还没有这条对话底片时才需要**：发送那一刻 sendFn 已经把
       "这条对话本来有哪些图"按门牌存进 __acBaseOf 了，再睡 1.2 秒重新打底，等于每张图白等 1.2 秒
       （用户 2026-10-21 报的"豆包早就出图了、回传很慢"里就有这一段），而且打底还会把慢半拍挂出来的真结果吸收掉。 */
    var haveBase = !!(ckey && store[ckey]);
    var settleMs = (recover || haveBase) ? 0
      : (opts.settleMs == null ? (wantVideo ? 0 : 1200) : opts.settleMs);
    /* 像素判据失灵（豆包改用 background 挂图、naturalWidth 一直是 0）时的兜底：
       挂出来这么久就按老规矩"挂着就算好了"交，绝不能让出好的图卡在页面上回不来 */
    var slowMs = opts.slowMs == null ? (wantVideo ? 0 : 2500) : opts.slowMs;
    /* 「豆包说自己还在生成中」这类文字最多按住这么久 —— 按住不放等于没回传 */
    var busyMaxMs = opts.busyMaxMs == null ? 2500 : opts.busyMaxMs;
    var BAD = /avatar|icon|logo|intro|sprite|static\/image|data:image\/svg/i;
    /* 同一个资源在页面上可能有好几处挂载：聊天里是 cgen_lwm3 / cthumb_lwm3，
       侧栏「最近」列表用的是另一个模板（image-qvalue，名字里没有 lwm）。
       先按资源 id 把全页地址归堆，每条结果都从自己那堆里挑最像原图的那版。 */
    /* 豆包有一部分界面在自定义元素的 shadow root 里，只查 document 会什么都看不见 */
    function media(sel) {
      var out = [];
      function walk(root) {
        [].slice.call(root.querySelectorAll(sel)).forEach(function (n) { out.push(n); });
        [].slice.call(root.querySelectorAll('*')).forEach(function (n) { if (n.shadowRoot) walk(n.shadowRoot); });
      }
      walk(document);
      return out;
    }
    /* 地址落在豆包自己的生成产物命名空间里（标定文件实测 rc_gen_image；这一串可由配方更新）。
       用户粘进输入框的参考图传上去是另一条路径，靠这个把"结果"和"附件"分开。 */
    function genLook(s) {
      var t = String(s || '').toLowerCase();
      for (var gi = 0; gi < 命名.length; gi++) if (命名[gi] && t.indexOf(命名[gi]) >= 0) return true;
      return false;
    }
    /* 手工回传那一趟（recover）不比底片，唯一的分辨办法是**人手怎么看的**：先在这页上找到我们那句话
       那条消息，只认它**下面**挂出来的产物。同一条对话里之前几轮出的图都在上面，不是这一单的。
       （他 2026-10-21 报的「手动回传抓到错误的图片」「编组一键生成全回传错」就是拿整条对话里的产物当结果）
       找不到这句话（虚拟滚动把它卸载了）就返回 -1：那时候只认最新那几张，见下面 keep 那一段。 */
    var word = (function () {
      try {
        return String(opts.probe || '').replace(/@\[([^\]]*)\]/g, '$1').replace(/@/g, '').replace(/\s+/g, '').slice(0, 24);
      } catch (e) { return ''; }
    })();
    /* ---------------- 豆包说"这次不给你出了"（用户 2026-10-23 #293 点名那一副：「今日视频生成免费次数用完了」）
       这种回话之后**不会有成果**，可老规矩是一片一片轮到预算用完（视频 5 分钟）—— 卡片就一直加载，
       还没人告诉他为什么。所以每一片扫一眼这几句，认到就把**那句原话**交回去（见 waitRot 里 c.refuse）。
       ⚠ 摊平那句跟 confirmFn / 报警器**同一套口径**（都走这一个 flat）：提示词里那些 @[名字]【参考图1】
         在页面上显示成正文，抹平口径不一样就会一会儿认得上一会儿认不上（#285 那条坑）。
       ⚠ 命中位置落在**我们自己那段提示词里/前面**的一律不算 —— 那条报警器早就吃过"只看第一处"的亏，
         我们自己写的字不该把他的单子判死。 */
    function flat(s) {
      return String(s == null ? '' : s).replace(/@\[([^\]]*)\]/g, '$1').replace(/@/g, '').replace(/\s+/g, '');
    }
    /* 认的是"这一句在说额度没了"，认文字不认类名。整条要求都落在**同一句里**（不跨标点），
       所以匹配串自己就带着主语（今日/免费/次数/额度）—— 往外报的时候只从匹配点**往后**掐到句号。
       ⚠ 绝不往回找句子开头：豆包把消息时间、上一条回答、这一条回话之间**不留标点**地拼在一起，
         往回扫就把"今天22:30确认生成视频今天22:30"这种垃圾一起截进来了（22:30 那两份现场第一版栽的）。
       ⚠ 这个正则必须带 g：下面那圈是"第一处不算就往第二处走"，不带 g 时 exec 每次还回同一处，
         continue 之后就是**同步死循环**，整页 JS 停在那儿（2026-10-24 自测跑到这一段就没了日志，
         查了三趟才定位 —— 页面卡在次数用完那句的提示词上时也会中，不只自测）。 */
    var REFUSE = /(今日|今天)[^。！？；，,]{0,10}(次数|额度|机会)[^。！？；，,]{0,6}(用完|用光|用尽|耗尽|不足|超限|达上限)|(免费|额度|次数)[^。！？；，,]{0,6}(次数|额度)?[^。！？；，,]{0,4}(用完|用光|用尽|耗尽|不足|超限|达上限)|(次数|额度)[^。！？；，,]{0,4}(用完|用光|用尽|耗尽|不足|超限|达上限)|明天(再|来)|没有[^。！？；，,]{0,6}(次数|额度)/g;
    var STOP = '。！？；，,';
    function refuseIn(s) {
      if (!s || !/次数|额度|机会|明天/.test(s)) return '';    /* 便宜的前置闸：整页连这几个字都没有就别扫正则 */
      var ours = flat(opts.probe || ''), oAt = ours ? s.indexOf(ours) : -1;
      var wAt = word ? s.indexOf(word) : -1;
      REFUSE.lastIndex = 0;
      for (var m; (m = REFUSE.exec(s));) {
        /* 两处都查：整段提示词（长页面上认得到就认）+ 它那 24 字的头（被折起来时只剩头） */
        if (oAt >= 0 && m.index < oAt + ours.length) continue;
        if (wAt >= 0 && m.index < wAt + word.length) continue;
        var b = m.index + m[0].length;
        while (b < s.length && STOP.indexOf(s.charAt(b)) < 0 && b - m.index < 40) b++;
        return s.slice(m.index, b);
      }
      return '';
    }
    function refuseNow() {
      var s = '';
      try { s = flat(String((document.body && (document.body.innerText || document.body.textContent)) || '')); }
      catch (e) { return ''; }
      return refuseIn(s);
    }
    /* C（#504）：豆包自己宣布这一单没做出来 —— 真机原话是「视频生成失败，生成额度未扣除。」
       （他 11-16 画面5 那张截图：那一句挂出来得很早，可我们认不出它，于是白等满 900 秒，
       最后只拿到一句「等这条对话出视频等了 900 秒还没出结果」。）
       ⚠ 词表必须**窄**：要求同一句里既有「(视频|图片|图像)生成失败」、又有「(生成)?额度 + 未/没有 + 扣除」，
         两头都不跨句号/问号/分号。这样豆包写**说明句**「如果视频生成失败，额度不会扣除」不匹配
         （"不会"不在词里）—— 那种一认就会把还在正常生成的单子当场掐掉，比现在更坏。
       ⚠ 认到**也不当场判死**：由调用方在下一片复核（同一句还在 + 抓包那边一条成果地址都没认到）才停。 */
    var FAILED = /(视频|图片|图像)生成失败[^。！？；]{0,16}?(生成)?额度[^。！？；]{0,4}?(未|没有)扣除/g;
    function failedNow() {
      var s = '';
      try { s = flat(String((document.body && (document.body.innerText || document.body.textContent)) || '')); }
      catch (e) { return ''; }
      if (!s || s.indexOf('生成失败') < 0) return '';      /* 便宜的前置闸，跟 refuseIn 同一个套路 */
      /* ⚠ 跟 refuseIn 同一道 guard：落在**我们自己那句提示词里**的不算（他自己会写"视频生成失败，额度未扣除"
         这种话进脚本，22:30 那两份现场就是栽在只盯第一处上）。两处都查：整段 + 它那 24 字的头。 */
      var ours = flat(opts.probe || ''), oAt = ours ? s.indexOf(ours) : -1;
      var wAt = word ? s.indexOf(word) : -1;
      FAILED.lastIndex = 0;
      for (var m; (m = FAILED.exec(s));) {
        if (oAt >= 0 && m.index < oAt + ours.length) continue;
        if (wAt >= 0 && m.index < wAt + word.length) continue;
        return m[0];
      }
      return '';
    }
    var VSTART = /视频生成好后[^。！？；]{0,12}主动发送|预计等待\d+分钟|本次使用[^。！？；]{0,40}生成[^。！？；]{0,20}预计/g;
    var VDONE = /你的视频生成好了|视频已生成|视频生成完成/g;
    function matchAfterPrompt(re) {
      var s = '';
      try { s = flat(String((document.body && (document.body.innerText || document.body.textContent)) || '')); }
      catch (e) { return false; }
      if (!s) return false;
      var ours = flat(opts.probe || ''), oAt = ours ? s.indexOf(ours) : -1;
      var wAt = word ? s.indexOf(word) : -1;
      re.lastIndex = 0;
      for (var m; (m = re.exec(s));) {
        if (oAt >= 0 && m.index < oAt + ours.length) continue;
        if (wAt >= 0 && m.index < wAt + word.length) continue;
        return true;
      }
      return false;
    }
    function videoStartedNow() { return matchAfterPrompt(VSTART); }
    function videoDoneNow() { return matchAfterPrompt(VDONE); }
    function anchorTop() {
      if (!word) return -1;
      var best = -1;
      try {
        [].slice.call(document.querySelectorAll('div,p,span,li')).forEach(function (el) {
          var t = String(el.textContent || '').replace(/\s+/g, '');
          if (!t || t.indexOf(word) < 0) return;
          if (t.length > word.length + 600) return;      /* 整页容器不算，只要那一行消息 */
          var r = el.getBoundingClientRect();
          if (!r.height || r.width < 60) return;
          if (r.top > best) best = r.top;                 /* 同一句词出现多处：取最靠下的那一轮 */
        });
      } catch (e) { return -1; }
      return best;
    }
    /* 归堆用的地址表直接用已经抓到的那批 img 节点，别再为一件事把整页重扫一遍 */
    function keyIndex(imgs) {
      var idx = {};
      (imgs || media('img')).forEach(function (n) {
        altsOf(n).forEach(function (u) {
          var k = assetKey(u);
          if (!idx[k]) idx[k] = [];
          if (idx[k].indexOf(u) < 0) idx[k].push(u);
        });
      });
      return idx;
    }
    function scan() {
      var imgs = media('img'), vids = media('video'), idx = keyIndex(imgs), out = [], blobN = 0;
      /* 手工回传：这一片先定位那句提示词在哪一行，它上面的产物一律不算这一单的 */
      var aTop = recover ? anchorTop() : -1;
      imgs.forEach(function (i) {
        var s = i.currentSrc || i.src;
        if (!s || base.indexOf(s) >= 0 || BAD.test(s)) return;
        if (s.indexOf('data:') === 0) return;
        /* ⚠ `blob:` 也**绝不当产物**（用户 2026-10-22 20:59 那份：节点上被写进了刚发出去的那张**参考图**）。
           页内地址认不出是谁 —— 刚粘的参考图、豆包的占位图、消息里的缩略图全是 `blob:`，
           而真产物的地址一定带 `rc_gen_image` 那一套 http 直链（视频不一样：它本来就只挂 blob，
           真地址从同时抓到的接口返回里取，见下面 vids 那一段）。
           所以这里只数一笔当诊断（stats.页内地址），绝不进候选：宁可等到超时照实说，也不能把别人的图写进这张卡。 */
        if (s.indexOf('blob:') === 0) { blobN++; return; }
        /* 圆角裁满的是头像和会话缩略图，只当地址来源，不当结果 */
        if (/rounded-full/.test(typeof i.className === 'string' ? i.className : '')) return;
        var r = i.getBoundingClientRect();
        if (r.width < 120 || r.height < 120) return;
        /* 我们那句提示词**上面**的图不是这一单的（回传那一趟不比底片，靠位置分轮次） */
        if (aTop > 0 && r.bottom < aTop + 8) return;
        var mine = altsOf(i);
        if (!mine.length) return;
        /* 懒加载时 naturalWidth 还是 0，用布局尺寸兜底，否则"取分辨率最高那份"会失效 */
        var nw = i.naturalWidth || Math.round(r.width), nh = i.naturalHeight || Math.round(r.height);
        var alts = idx[assetKey(mine[0])] || mine;
        /* 手工回传那一趟不认底片，就得认地址（见上面 recover 那段）：不像豆包生成产物的一律不当结果 */
        if (recover && !genLook(alts.join(' ') + ' ' + s)) return;
        var isRdy = !!(i.complete && i.naturalWidth > 0);
        out.push({ url: pickOf(alts), shown: s, alts: alts, w: nw, h: nh, media: 'image',
          /* 像素真的到位了才算"出好了"：complete 且 naturalWidth>0 = 浏览器已经解码完这张图，
             这时候回传只要把地址交给节点，不用再等它慢慢解 */
          ready: isRdy,
          /* 地址像豆包的生成产物（见 genLook）——刚粘进去的参考图不是这种 */
          gen: genLook(alts.join(' ')),
          /* 没解码完时把原因留下，回不来就靠这几个字段判断是我判据失灵还是真没出图 */
          why: isRdy ? '' : 'complete=' + !!i.complete + ' naturalWidth=' + i.naturalWidth +
            ' loading=' + (i.loading || '') + ' srcset=' + (i.getAttribute('srcset') ? 'y' : 'n') });
      });
      /* 生成的是视频：挂在 <video> 上，不是 <img> */
      vids.forEach(function (v) {
        var all = [v.currentSrc, v.src];
        [].slice.call(v.querySelectorAll('source')).forEach(function (so) { all.push(so.src); });
        all = all.filter(Boolean);
        if (!all.length) return;
        var r = v.getBoundingClientRect();
        /* 抽屉较窄时 9:16 竖屏视频卡片宽度约 90~115px，按长短边阈值放行（仍挡小图标） */
        if (Math.max(r.width, r.height) < 100 || Math.min(r.width, r.height) < 48) return;
        if (aTop > 0 && r.bottom < aTop + 8) return;   /* 同图片那一条：那句话上面的不算 */
        /* 豆包播放器常用 blob: 源，那种地址出了页面就不能用，只当"有视频了"的信号，
           真正的播放地址靠同时抓到的接口返回 */
        var real = all.filter(function (u) { return u.indexOf('blob:') !== 0 && u.indexOf('data:') !== 0; });
        var s = all[0];
        if (base.indexOf(s) >= 0) return;
        out.push({ url: real[0] || s, shown: s, alts: real, w: v.videoWidth || Math.round(r.width),
          h: v.videoHeight || Math.round(r.height), media: 'video', blob: !real.length });
      });
      scan.stats = { img: imgs.length, video: vids.length, base: base.length, iframe: document.querySelectorAll('iframe').length,
        /* 页面上新挂出来但**只有页内地址**的图有几张（= 刚发出去的参考图那种）：不进候选，只留这一笔 */
        页内地址: blobN,
        /* 回传那一趟靠这句话定位轮次：-1 = 这句提示词在这页上没找到（虚拟滚动卸载了），
           这时候只看位置分不出新旧，就退回"认最新挂出来的那几张" */
        锚顶: aTop };
      return groupImgs(out);
    }
    /* 视频是异步长任务（豆包自己的重试预算到 6 小时），页面底部才是最新状态 */
    function busyNow() {
      if (wantVideo && videoDoneNow()) return false;
      var t = '';
      try { t = document.body.innerText || ''; } catch (e) { return false; }
      return /生成中|创作中|排队|正在生成|正在创作|渲染中|预计|努力|稍后|Generating|generating/.test(t.slice(-20000));
    }
    /* 视频只要"挂出来了"就算到位（哪怕是 blob: 源），真正的地址紧接着从接口返回里取，
       没必要为了等一个非 blob 的 src 白等十几分钟 */
    function ready(list) {
      return wantVideo ? list.filter(function (o) { return o.media === 'video'; })
        : list.filter(function (o) { return o.media !== 'video'; });
    }
    return new Promise(function (done) {
      var t0 = Date.now(), out = [], readyN = -1, still = 0, stats = { img: 0, video: 0, base: 0, iframe: 0 };
      var askIv = null;         /* 「确认后…开始…生成」那一颗报警器（见下面 opts.ask 那段） */
      var firstAt = 0, holdAt = 0, holdN = 0, same = 0, tryAt = 0, lastBusy = false, rebased = !settleMs;
      var didClickCard = false;
      function closePosterDialog() {
        if (!didClickCard) return;
        try {
          if (document.querySelector('[role="dialog"],[class*="modal"],[class*="lightbox"],[class*="preview"]')) {
            ['keydown', 'keyup'].forEach(function (k) {
              document.dispatchEvent(new KeyboardEvent(k, { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true }));
            });
          }
        } catch (e) { void e; }
      }
      function tryClickVideoCard() {
        try {
          var now = Date.now();
          var k = ckey || 'cur';
          var rec = (window.__acDoubaoVidClickAt = window.__acDoubaoVidClickAt || {});
          if (rec[k] && now - rec[k] < 10000) return false;
          var aTop = anchorTop();
          var target = null;
          var vList = media('video');
          for (var vi = vList.length - 1; vi >= 0; vi--) {
            var vr = vList[vi].getBoundingClientRect();
            if (Math.max(vr.width, vr.height) < 80 || Math.min(vr.width, vr.height) < 48) continue;
            if (aTop > 0 && vr.bottom < aTop + 8) continue;
            target = vList[vi]; break;
          }
          if (!target) {
            var iList = media('img');
            for (var ii = iList.length - 1; ii >= 0; ii--) {
              var im = iList[ii];
              var cls = typeof im.className === 'string' ? im.className : '';
              if (/rounded-full/.test(cls)) continue;
              var s0 = im.currentSrc || im.src || '';
              if (BAD.test(s0)) continue;
              var ir = im.getBoundingClientRect();
              if (Math.max(ir.width, ir.height) < 80 || Math.min(ir.width, ir.height) < 48) continue;
              if (aTop > 0 && ir.bottom < aTop + 8) continue;
              target = (im.closest && im.closest('button,[role="button"],a,[class*="video"],[class*="card"],[class*="media"],div')) || im;
              break;
            }
          }
          if (!target) return false;
          rec[k] = now;
          didClickCard = true;
          target.click();
          return true;
        } catch (e) { return false; }
      }
      function fin(rdy, busy, why) {
        clearInterval(iv);
        if (askIv) clearInterval(askIv);
        /* 这一条对话的底片留着：下一片时间再来看这条对话时，这些已经见过面的图不该算"新出来的结果" */
        if (ckey) { try { store[ckey] = base; } catch (e) { void e; } }
        /* ⚠ #479（2026-11-12 19:00 图片665）**交卷那一刻再核一次门牌**。
           以前门牌只在每一片**开头**核一次，而一片最长 1.6 秒（单发）—— 他就是在这 1.6 秒里把那一页
           点去别的对话的：片头对得上（所以现场里 `在自己这条上扫过:2`）、片尾扫到的却是**别条对话
           早就出好的那张**（`每版下载` 那张 2048×1152、4,673,990 字节，`页上现在的号` 已是另一条），
           于是"成功"地把别人的图写进了这张卡。
           现在：手上有东西要交、而这一页已经不是我们那条 → **一张都不交**，照"页面不在自己这条"
           那一种形状交回去（下面 `等结果` 那一层的夺回/抓包规矩接着办），并把这一眼带进现场。
           手里是 `local_` 临时号或压根没号时不比（豆包会把临时号换成真号，硬比就把好单全判成"被切走"，
           #289/#227 那两条老形状会复活）—— 这条口径就是 `门牌对得上` 本身，不另起一判据。 */
        if (rdy && rdy.length && !门牌对得上()) {
          if (didClickCard) closePosterDialog();
          done({ skipped: true, stage: 'here', url: String(pageHref() || ''),
            门牌对不上: { 手里要的: wantId, 页上是: cid(pageHref()) || '（没有号）' },
            交卷前被切走: { 凭据: why, 本该交几张: rdy.length, 第一张: String((rdy[0] && rdy[0].url) || '').slice(0, 120) },
            srcs: [], imgs: [], waited: Date.now() - t0, firstMs: firstAt ? firstAt - t0 : 0,
            hit: 'moved', readyN: 0, busy: false, stats: stats });
          return;
        }
        var vStartedNow = wantVideo ? videoStartedNow() : false;
        var vDoneNow = wantVideo ? videoDoneNow() : false;
        if (didClickCard && rdy && rdy.length) closePosterDialog();
        done({ srcs: out.map(function (o) { return o.url; }), imgs: out,
          waited: Date.now() - t0, firstMs: firstAt ? firstAt - t0 : 0, hit: why,
          readyN: rdy.length, busy: busy, stats: stats,
          videoStarted: vStartedNow, videoDone: vDoneNow,
          url: String(pageHref() || '') });
      }
      /* 这一片**还没东西可交**时顺手问一句：豆包是不是把"这次不给你出了"写在对话里了（次数用完那一类，#293）。
         整页文字一轮读一次太贵（图片 150 毫秒一轮），800 毫秒问一次足够 —— 那一类回话不会一闪就没。
         ⚠ 只在"这一片手上没有成果"时问：页面上已经挂着成果就别抢，宁可下一片再说 ——
           抢了会把真出好的片判成"次数用完"（那种字会一直留在对话里，右键「回传」那一趟尤其不能吃这一口，
           所以手工回传（recover）整条路干脆不扫）。 */
      var refAt = 0;
      function chkRefuse() {
        if (recover || Date.now() - refAt <= 800) return false;
        refAt = Date.now();
        var rf = refuseNow();
        if (rf) {
          clearInterval(iv);
          if (askIv) clearInterval(askIv);
          done({ refuse: rf, srcs: [], imgs: [], waited: Date.now() - t0, firstMs: 0, hit: 'refuse',
            readyN: 0, busy: false, stats: stats, url: String(pageHref() || '') });
          return true;
        }
        /* C（#504）：额度那一档没认到，再认"它自己说这一单失败了"那一档。
           报的是**另一格字段**（`failed`），两条病在卡片上、在现场里都不许混成一句。 */
        var ff = failedNow();
        if (ff) {
          clearInterval(iv);
          if (askIv) clearInterval(askIv);
          done({ failed: ff, srcs: [], imgs: [], waited: Date.now() - t0, firstMs: 0, hit: 'failed',
            readyN: 0, busy: false, stats: stats, url: String(pageHref() || '') });
          return true;
        }
        return false;
      }
      var iv = setInterval(function () {
        var cur = scan();
        stats = scan.stats || stats;
        out = cur;
        /* 一片最长 4.5 秒（视频 9 秒）那段已经改短了（见 sliceFor）：交单排里有人等着发下一张时，
           等的就是这一片的尾巴，尾巴越长"点了发送半天没反应"越明显。 */
        if (wantVideo) {
          var rdyV = ready(cur);
          var vDone = videoDoneNow();
          if (!rdyV.length && chkRefuse()) return;
          if (!rdyV.length && vDone) tryClickVideoCard();
          if (rdyV.length === readyN) still += 1; else { still = 0; readyN = rdyV.length; }
          var bv = busyNow();
          /* 视频是后台长任务，1 秒一轮 + 连续 3 轮不变才交（若页面已出现“你的视频生成好了”则稳 1 轮即交） */
          if (readyN && ((vDone && still >= 1) || (still >= 3 && !bv))) { fin(rdyV, bv, vDone ? 'done' : 'stable'); return; }
          if (Date.now() - t0 > limitMs) { fin(rdyV, bv, 'limit'); return; }
          return;
        }
        var now = Date.now();
        if (!rebased) {
          if (now - t0 < settleMs) return;
          /* 打底结束：把这一刻页面上"不像生成产物"的图片地址都当成"发之前就在了"，之后新增的才是结果。
             只吸收不像产物的那些 —— 万一豆包出图比打底还快，把真结果吸收掉就永远等不到它了。 */
          rebased = true;
          media('img').forEach(function (i) {
            var mine = altsOf(i);
            if (genLook(mine.join(' '))) return;
            mine.forEach(function (u) { if (base.indexOf(u) < 0) base.push(u); });
          });
          return;
        }
        if (now - t0 > limitMs) { fin(ready(cur), gateBusy ? busyNow() : false, 'limit'); return; }
        /* 图片走毫秒级：像素解码完（complete && naturalWidth>0）就是豆包出好了，
           不再像老代码那样非等"1 秒一轮 × 连续 3 轮不变"（那是 3~4 秒起跳）。 */
        var cand = ready(cur);
        if (!cand.length) { if (chkRefuse()) return; return; }
        if (!firstAt) firstAt = now;
        var slow = now - firstAt >= slowMs;
        var decoded = cand.filter(function (o) { return o.ready; });
        var eff = slow ? cand : decoded;
        /* 一张都还没到位就绝不空手交：以前这里会当场回报"没有结果"，可图其实正在解码，
           用户看到的就是"豆包出好图了但没回传到节点上" */
        if (!eff.length) return;
        /* 连数两轮数目一样才算数：第一轮可能正好撞见豆包的占位图 */
        if (eff.length === holdN) same += 1; else { same = 0; holdN = eff.length; holdAt = now; }
        var enough = eff.length >= want;
        /* 张数还没凑齐：从"上一张新图出现"起再宽限 graceMs，收齐同一批的其余几张 */
        if (same < 1 || (!enough && now - holdAt < graceMs)) return;
        /* 不像生成产物（地址里没有 rc_gen_image 那套）而豆包又说还在生成 —— 大概率是占位图，先按住；
           地址像产物的别按（按住不放就等于"没回传"）。再怎么按也只按 busyMaxMs，按完就交。 */
        var soft = !decoded.length || !eff.some(function (o) { return o.gen; });
        if (gateBusy && soft && now - tryAt >= 600) {
          tryAt = now;
          lastBusy = busyNow();
        }
        if (gateBusy && soft && lastBusy && now - firstAt < busyMaxMs) return;
        fin(eff, false, enough ? (decoded.length >= want ? 'ready' : 'slow') : 'grace');
      }, every);
      /* #286（用户 2026-10-23 点名）：这一单还在等那句确认时，**就这一片里**顺手盯着
         「确认后…开始…生成」，一挂出来当场交回 {ask:true}，不等这一片扫满。
         为什么盯在这儿而不是在外面多问几眼：这一片本来就把窗口攥着 limitMs 毫秒，外面那一层每片才问一次 ——
         他那句挂出来到我们把字打上，中间差的就是"这一片的尾巴 + 下一片还没轮到"
         （上一版"要等很久"就久在这儿：视频一片 1.5~3 秒，里面又是一秒一轮）。
         ⚠ 只当**报警器**：认到也只是照实说"这页上有这句"，要不要替他打字、这是不是这一单那条对话，
           仍旧由 confirmFn 那一套判据说了算（一份口径，别在这儿再判一次 —— 误报的成本是多问一眼，
           所以"找不到我们那段词"这种没把握的情形照样报，让它去把关）。
         ⚠ 摊平那句在函数里**自己写一遍**：pollFn 跟 confirmFn 一样常被自测直接调，PARTS 不在作用域里。 */
      if (opts.ask) {
        var aw = String(opts.ask.probe || '').replace(/@\[([^\]]*)\]/g, '$1').replace(/@/g, '').replace(/\s+/g, '').slice(0, 24);
        var AR = new RegExp('确认后[^。！？；]{0,12}?(?:再|才)?开始[^。！？；]{0,8}?生成', 'g');
        askIv = setInterval(function () {
          if (wantVideo && (videoStartedNow() || videoDoneNow())) return;
          var s = '';
          try { s = String((document.body && (document.body.innerText || document.body.textContent)) || '').replace(/\s+/g, ''); }
          catch (e) { return; }
          if (s.indexOf('确认后') < 0) return;      /* 便宜的前置闸：整页连「确认后」都没有就别扫正则 */
          /* ⚠ 一处一处试，不只看第一处：左边对话列表里别人那一单的标题也可能挂着同一句，
             只看第一处就等于把真挂在我们这条里的那句一起判死（confirmFn 里同一条坑，#285） */
          AR.lastIndex = 0;
          for (var m; (m = AR.exec(s));) {
            var at = aw ? s.indexOf(aw) : -1;
            /* 我们那段词找得到、而这句还在它里面或它前面 → 那是词里自己写的字，不算它问的 */
            if (aw && at >= 0 && m.index < at + aw.length) continue;
            clearInterval(iv); clearInterval(askIv); askIv = null;
            done({ ask: true, askedMs: Date.now() - t0, waited: Date.now() - t0, firstMs: 0,
              srcs: out.map(function (o) { return o.url; }), imgs: out, hit: 'ask', readyN: 0,
              busy: false, stats: stats, url: String(pageHref() || '') });
            return;
          }
        }, opts.ask.every || 300);
      }
      });
    });
  }

  /* ---------------- #295 用法二走豆包那条：把豆包**回答的那段文字**读回来 ----------------
     形状（用户 2026-10-24 那两张截图）：图片卡 / 视频卡连进文本卡 → 面板里写"反推要求" →
     开一条新对话、把参考图和这句话发给豆包 → 豆包回一段结构化提示词 → 这段字自动写回那张文本卡。
     所以这一片要办三件事：① 在页面上认出**我们那句话**在哪一条消息里；② 拿它**下面**那一整块的字当回答；
     ③ 判它写完没有 —— 豆包是一个字一个字往外吐的，字数连续 `settleMs` 毫秒不再变长才算写完（早交只拿回半段）。
     ⚠ 认文字不认类名（豆包一改 class 这一套就全废，跟全篇同一条口径）。
     ⚠ 跟 pollFn 一样：自测会**裸调**这个函数（不经 code()，PARTS 那批助手不在作用域里），
       所以摊平 / 门牌 / 跳转那几手都在函数里自己写一遍；够不着 acGotoChat 就照实说"跳不了"，绝不挂死。
     ⚠ 这里所有正则都是"一次 exec / test"，没有一处 `while (re.exec())` 的圈 ——
       REFUSE 那条就是少了个 g 配上 continue，把整页 JS 占死了（见 refuseIn 上面那段）。 */
  function answerFn(opts) {
    var acAnswer = 1; void acAnswer;      /* 给假桥 / 自测认这段注入用的特征码（同 confirmFn 的 acConfirm） */
    var limitMs = opts.ms || 4000;
    var every = opts.every || 300;
    var settleMs = opts.settleMs == null ? 1200 : opts.settleMs;
    function flat(s) {
      return String(s == null ? '' : s).replace(/@\[([^\]]*)\]/g, '$1').replace(/@/g, '').replace(/\s+/g, '');
    }
    function cid(u) { var m = /\/chat\/([^/?#]+)/.exec(String(u || '')); return m ? m[1] : ''; }
    var chat = String(opts.chat || '');
    var wantId = cid(chat);
    /* 认我们那句话的开头 24 字（跟 pollFn / confirmFn 同一档）：太长页面上会被折起来，太短分不清是哪张卡 */
    var word = flat(opts.probe).slice(0, 24);
    function hasEl(root, el) { try { return root === el || root.contains(el); } catch (e) { return false; } }
    /* ---- 先回到这一单那条对话（几张文本卡一起发时一扇页只装着一条）---- */
    function goThere() {
      if (typeof acGotoChat !== 'function') {
        return Promise.resolve({ ok: false, how: '这段是裸调的（没带 PARTS 那批助手），不跳' });
      }
      return acGotoChat({ url: chat, probe: opts.probe || '', ms: opts.jumpMs,
        noSweep: opts.maySweep === false,
        /* 这一批里**已经回传完**的那些对话（桌面侧的账本，页面里拿不到，只能随 opt 送进来）：
           照标题点 / 照链接换 / 一条条点开那几手一律跳过它们（他 2026-11-04：已经回传的不用再滚动到、再识别） */
        跳过号: opts.跳过号 || [],
        /* 同 pollFn 那一手：认侧栏标题时把**这张卡的名字**也算上（02:29 那份卡在"提示词开头 ≠ 豆包起的摘要名"） */
        names: opts.names || [] }).then(
        function (r) { return r || { ok: false, how: '跳那条对话那段没回话' }; });
    }
    function shownHere() {
      var p = '';
      try { p = String((document.body && (document.body.innerText || document.body.textContent)) || '').replace(/\s+/g, ''); }
      catch (e) { return true; }
      if (!word) return !wantId || cid(location.href) === wantId;
      var CAND = word.length <= 16 ? [word] : [word, word.slice(0, 16), word.slice(0, 12)];
      for (var wi = 0; wi < CAND.length; wi++) if (p.indexOf(CAND[wi]) >= 0) return true;
      return false;
    }
    var onIt = shownHere();
    /* ⚠ 页面上挂着的是**别人那条**对话时绝不读：几张文本卡发的是同一句反推要求时，
       `shownHere()` 那一句会同时成立（词一样），只有对话门牌分得开谁的回答。
       两边都是真号（不是 local_ 临时号）才比死 —— 临时号那一段豆包自己会换掉，比了就是永远跳过。 */
    var pageId = cid(location.href);
    /* ⚠ #481：临时号有两种 —— `local_xxx` 和豆包新建那条的**日期形草稿号**（`20261112201325`）。
       把草稿号当真号去比死 = 这一段回答永远判"不是我们那条"。式子在这里自己写一遍（这段也常被裸调）。 */
    var 是草稿号 = function (x) {
      x = String(x || '');
      return /^local_/i.test(x) || /^20\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])[0-2]\d[0-5]\d[0-5]\d$/.test(x);
    };
    if (wantId && pageId && !是草稿号(wantId) && !是草稿号(pageId) && wantId !== pageId) onIt = false;
    var first = (opts.jump && (!onIt || !chat)) ? goThere()
      : Promise.resolve(onIt ? { ok: true, how: '页面本来就停在这一条对话上（没动它）' }
        : { ok: false, skipped: true, how: '这一页不在这条对话上（没动它）' });
    /* ---- 我们那句话在哪一条消息里：取**含这句、字最少**的那一块（= 那一行消息本身）。
       不取"第一处"也不取最大那块：豆包的回答里常常把我们这句原样复述一遍，
       整页容器同样含这句，拿它就等于把整页（含左边侧栏那些别的对话标题）当回答读回去。
       ⚠ 连 shadow root 一起走（pollFn 里同一条：豆包有一部分界面在自定义元素的 shadow root 里，
         只查 document 会什么都看不见 —— 那一档的症状就是"页面上没找到我们那句话"）。 */
    function mineEl() {
      var best = null, bestLen = 0;
      if (!word) return null;
      function visit(root) {
        var list;
        try { list = root.querySelectorAll('div,p,span,li,pre'); } catch (e) { return; }
        [].slice.call(list).forEach(function (el) {
          var t = flat(el.textContent);
          if (t.indexOf(word) < 0 || t.length > word.length + 600) return;
          var r = el.getBoundingClientRect();
          if (!r.height || r.width < 60) return;
          /* 字数一样多时要取**更深**的那一块（父与子常常一模一样长，谁先遍历到谁就赢是错的：
             挑中外面那层，它的下边沿会盖到回答那一段上面去，"回答在我们那条之下"这一关就永远过不了
             —— 2026-10-24 那两份 noanswer 现场里有这一半原因） */
          if (!best || t.length < bestLen || (t.length === bestLen && best.contains(el))) {
            best = el; bestLen = t.length;
          }
        });
        try {
          [].slice.call(root.querySelectorAll('*')).forEach(function (n) { if (n.shadowRoot) visit(n.shadowRoot); });
        } catch (e) { void e; }
      }
      try { visit(document); } catch (e) { return null; }
      return best;
    }
    /* ⚠ **输入框那一排绝不能当回答**：豆包底下那一条（「对话 / PPT 生成 / 图像生成 / 视频生成 / 更多 / 快速」
       + 那个可编辑输入区）就挂在消息下面、字数够、而且**永远不变** —— 回答还没挂出来的那一秒多，
       它是"我们那条下面唯一有字的一块"，于是 1.3 秒就被判成"写完了"、19 个字抄进卡片
       （2026-10-24 11:02 他截图那次就是这个）。认法两条：这一块里有可编辑输入区，或它的顶边不在输入区之上。 */
    var EDIT_SEL = '[contenteditable]:not([contenteditable="false"]),textarea,input';
    var compBlock = null;
    function hasEdit(el) {
      try { return !!el.querySelector(EDIT_SEL); } catch (e) { return false; }
    }
    /* 输入框那一"坨"= 从最靠下的可编辑区往上并，并到"再往上就要把我们的消息一起装进来"为止。
       候选块只要跟这一坨有包含关系（在里面、或把它整个包住）就不是消息。 */
    function composerOf(mine) {
      var f = null, ft = -1, list = null;
      try { list = document.querySelectorAll(EDIT_SEL); } catch (e) { return null; }
      [].slice.call(list).forEach(function (el) {
        var r = el.getBoundingClientRect();
        if (r.width > 40 && r.height > 4 && r.top > ft) { ft = r.top; f = el; }
      });
      if (!f) return null;
      var el = f;
      while (el.parentElement && el.parentElement !== document.body && !hasEl(el.parentElement, mine)) el = el.parentElement;
      return el;
    }
    function isComposer(el) {
      return !!compBlock && (hasEl(compBlock, el) || hasEl(el, compBlock) || hasEdit(el));
    }
    function blockBelow(el, mr, mine) {
      if (hasEl(el, mine)) return false;                 /* 装着我们那条消息的不算 */
      if (isComposer(el)) return false;                   /* 输入框那一排 */
      var r = el.getBoundingClientRect();
      if (r.top < mr.bottom - 8 || r.height <= 8) return false;   /* 必须整块在我们那条之下 */
      /* ⚠ 量的是**看得见的字**（innerText），不是 textContent：侧栏那些折起来的项 textContent 一大串、
         innerText 只有 3 个字，拿 textContent 过闸就会把「主对话」当成回答抄进卡片（2026-10-24 10:21）。
         下限 12 字：消息底下那一排操作钮（复制/编辑/重试…）常常只有几个字，别把它当回答。 */
      return flat(visText(el)).length >= 12;
    }
    function visText(el) {
      var t = '';
      try { t = String(el.innerText == null ? el.textContent : el.innerText); } catch (e) { t = String(el.textContent || ''); }
      return t;
    }
    /* 往上并：父块也整块在我们那条之下、且没把输入框一起装进来，才换父块 ——
       豆包把回答套好几层，只取最里层会读回半截 */
    function widen(el, mr, mine) {
      var p = el.parentElement;
      while (p && blockBelow(p, mr, mine) && !hasEdit(p)) { el = p; p = p.parentElement; }
      return el;
    }
    /* 回答 = **我们这一条消息那一块**的下一个兄弟（不是"页面上面下面随便哪一块"）。
       ⚠ 按**视觉位置**挑，不按 `nextElementSibling`：聊天列表十有八九是 `flex-direction: column-reverse`
         （最新一条钉在底下），那种 DOM 里"下一个兄弟"恰恰是**上面**那条旧消息 —— 2026-10-24 他真机
         那份现场 33 片全空手就是这么来的。所以把同一层所有兄弟都看一遍，取"在我们那条之下、
         最靠上的"那一块。
       ⚠ "我们这一条消息那一块"是**按字数并出来的**（父块的字还就是我们那条 + 一点边角就继续并），
         不是按层数：豆包每条消息套十几层单孩子的壳，按层数走 8 层会放弃（#300 那份 noanswer 现场），
         走到 30 层又会把侧栏、浮层菜单当成"下面的兄弟"抄进卡片（#301 那份 19 个字的菜单）。 */
    function answerEl(mine) {
      var mr = mine.getBoundingClientRect();
      /* 先认"我们这一条消息"是**哪一块**：从我们那句话往上并，只要这一块还"就是我们那条 + 一点边角的字"
         就继续并；并到再往上就要把别的消息一起装进来了，就停 —— 回答 = **这一块**的下一个兄弟。
         ⚠ 不能只按层数往上傻找兄弟（旧写法 8 层、上一版改 30 层都不对）：走到页面那一层，
         侧栏和浮层菜单都成了"下面的兄弟"，就把 19 个字的菜单当回答抄进卡片（2026-10-24 10:41 那份）。 */
      var item = mine, cur = mine, up = 0, box = listBox(mine);
      /* 往上走出"只包着我们这一条"的那些壳（豆包一条消息套十几层），走到**旁边有一个有字的兄弟**
         那一层就停 —— 那一层就是消息列表，那个兄弟就是回答；再往上就走出去了（外面住着侧栏和浮层菜单）。 */
      function hasTextSibling(p) {
        var hit = false;
        [].slice.call(p.children).forEach(function (k) {
          if (k === cur || hit) return;
          if (flat(visText(k)).length >= 12) hit = true;
        });
        return hit;
      }
      while (cur.parentElement && up++ < 30) {
        var p = cur.parentElement;
        if (hasTextSibling(p)) break;               // 走到这一层，旁边那个有字的兄弟就是回答
        if (p === box) break;                       // 到聊天这一列的顶了，绝不并出去（外面是侧栏/菜单）
        cur = p;
      }
      item = cur;
      var par = item.parentElement;
      if (!par) return null;
      var pick = null, pickTop = Infinity;
      [].slice.call(par.children).forEach(function (nx) {
        if (nx === item || !blockBelow(nx, mr, mine)) return;
        var t = nx.getBoundingClientRect().top;
        if (t < pickTop) { pickTop = t; pick = nx; }
      });
      return pick ? widen(pick, mr, mine) : null;
    }
    /* 我们那条消息所在的**聊天滚动区**：回答只可能在这一块里面。
       不拿它当范围就会抄到左边那条侧栏 —— 2026-10-24 10:21 那份现场 `答案块.头="主对话"`（侧栏那三项），
       1.7 秒就判成"写完了"、把 3 个字当反推结果写进卡片，害他以为加载提示也丢了。 */
    function listBox(mine) {
      var el = mine, up = 0;
      while (el && el.parentElement && up++ < 25) {
        var p = el.parentElement, r = p.getBoundingClientRect();
        if (r.width >= 200 && r.height >= 120) {
          var oy = '';
          try { oy = getComputedStyle(p).overflowY; } catch (e) { oy = ''; }
          if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight + 8) return p;
        }
        el = p;
      }
      return null;
    }
    /* 兄弟那一趟找不到时的兜底：在**聊天那一列**里按页面位置挑 ——
       取"顶边在我们那条之下、最靠上"的那一块；同一起点的几块里先挑**更深**的那块，
       再交给 widen 往上并回整块。判据是位置，不是嵌套深度（豆包每条消息套十几层单孩子的壳）。
       ⚠ 两道闸都要过，否则就会犯上面那个"抄侧栏"的错：
         ① 只在这条滚动区里找（找不到滚动区才退回全页）；
         ② 必须和我们那条**横向重叠一半以上**（同一列），侧栏/输入框外面那些一排全排除。 */
    function answerByPos(mine) {
      var mr = mine.getBoundingClientRect(), near = [], pick = null, pickTop = Infinity;
      var box = listBox(mine);
      /* ⚠ **找不到这一列就直接认"没找到"，绝不退回整页**：上一版拿整页兜底，1.4 秒就把一个浮层菜单
         （`对话/PPT 生成/图像生成/视频生成/更多/快速`，19 字）当回答写进了卡片 —— 页面上"在我们那条下面、
         又和它横向重叠"的东西太多，越出这一列就没有任何凭据（2026-10-24 10:41 他截图那次）。 */
      if (!box) return { 范围: '没找到聊天那一列（不越出去猜）', el: null, 下面: [] };
      var colW = Math.min(mr.width, 400);
      function visit(root) {
        var list;
        try { list = root.querySelectorAll('div,p,pre,li,span'); } catch (e) { return; }
        [].slice.call(list).forEach(function (el) {
          if (hasEl(el, mine)) return;                       // 装着我们那条的容器不算
          if (isComposer(el)) return;                        // 输入框那一排
          var r = el.getBoundingClientRect();
          if (r.height <= 8 || r.top < mr.bottom - 8) return;      // 必须整块在我们那条之下
          if (r.top > mr.bottom + 1500) return;               // 回答就紧接在我们那条下面，隔半屏的不是
          if (Math.min(r.right, mr.right) - Math.max(r.left, mr.left) < colW * 0.5) return;  // ② 同一列
          var n = flat(visText(el)).length;
          if (n <= 8) return;
          if (near.length < 8) {
            near.push({ 标签: tagOf(el), 上: Math.round(r.top), 左: Math.round(r.left),
              高: Math.round(r.height), 字数: n });
          }
          if (!pick || r.top < pickTop - 4) { pick = el; pickTop = r.top; return; }
          if (Math.abs(r.top - pickTop) <= 4 && pick !== el && pick.contains(el)) pick = el;
        });
        try {
          [].slice.call(root.querySelectorAll('*')).forEach(function (nn) { if (nn.shadowRoot) visit(nn.shadowRoot); });
        } catch (e) { void e; }
      }
      try { visit(box || document); } catch (e) { return null; }
      near.sort(function (a, b) { return a.上 - b.上; });
      return { 范围: box ? '聊天那一列' : '整页', el: pick ? widen(pick, mr, mine) : null,
        下面: near.slice(0, 6) };
    }
    /* 认不到时把"它到底看见了什么"写全：往上十层、每层几个兄弟、兄弟各自的位置和字数，
       再加上"全页位置挑"看见的那几块。没有这一份，下一次还是隔着一台机器猜几何。 */
    function tagOf(el) {
      return String(el.tagName || '?').toLowerCase() + '.' +
        String(el.className || '').replace(/\s+/g, ' ').trim().slice(0, 28);
    }
    function diag(mine, pos) {
      var d = { 我方: mine ? '找到了' : '页面上没找到我们那句话' };
      try {
        var body = document.body || {};
        d.整页字数 = flat(body.innerText || body.textContent || '').length;
      } catch (e) { void e; }
      if (pos && pos.下面) { d.下面几块 = pos.下面; d.找的范围 = pos.范围; }   // 全页位置那一趟看见的（在哪个范围里找）
      if (!mine) return d;
      var mr = mine.getBoundingClientRect();
      d.我们那块 = { 标签: tagOf(mine), 上: Math.round(mr.top), 下: Math.round(mr.bottom),
        字数: flat(mine.textContent).length };
      var chain = [], cur = mine, up = 0;
      while (cur && up++ < 10) {
        var p = cur.parentElement;
        if (!p) break;
        var kids = [].slice.call(p.children);
        chain.push({ 第几层: up, 父: tagOf(p), 兄弟数: kids.length,
          兄弟: kids.slice(0, 8).map(function (k) {
            var r = k.getBoundingClientRect();
            return tagOf(k) + ' 上' + Math.round(r.top) + ' 高' + Math.round(r.height) +
              ' ' + flat(k.textContent).length + '字';
          }) });
        cur = p;
      }
      d.往上 = chain;
      return d;
    }
    /* ---- 分界线：只回**页面上第一条横线以上**那一段（用户 2026-10-24 圈的红框就是这个）----
       豆包回答里那条线在页面上有四副样子，都认（认的是**那条线在哪个 y**，不是哪个元素）：
         A `<hr>`；
         B 一块横跨版心、高 1~6 像素、自己没字的空 div（靠 border-top / background 画出那条线）；
         C 线挂在下一节自己身上（回答块的直接子节点带 1 像素 border-top，比如「精简版…」那一节）；
         D 线挂在上一节下面（直接子节点带 border-bottom）。
       拿到线的 y 之后，留**底边还在线之上**的那些节 —— C/D 两种因此天然都对。
       认不到线、或一切下去什么都不剩，就整块交回去：宁可多给几行，也不许把他要的那段切没。 */
    function lineYOf(n, er, direct) {
      var r = n.getBoundingClientRect();
      if (!r.width || r.height <= 0 || !er.width) return -1;
      if (r.width < er.width * 0.4) return -1;           // 太窄的不是那条通栏的线
      var cs = null;
      try { cs = getComputedStyle(n); } catch (e) { return -1; }
      if (!cs) return -1;
      function edge(w, top) {
        var key = top ? 'Top' : 'Bottom';
        var col = cs['border' + key + 'Color'];
        /* ⚠ 只许判 `w > 0`：他那台机器是 150% 缩放，页面上写 1px 的边，getComputedStyle 量出来是
           0.666667px（浏览器把细边吸附到整设备像素）—— 判 >= 1 就等于把这一副样子整个漏掉（2026-10-24 实测）。 */
        return w > 0 && cs['border' + key + 'Style'] === 'solid' &&
          !/transparent|rgba\(0, 0, 0, 0\)/i.test(String(col || ''));
      }
      if (n.tagName === 'HR') return (r.top + r.bottom) / 2;
      var bt = parseFloat(cs.borderTopWidth) || 0, bb = parseFloat(cs.borderBottomWidth) || 0;
      if (direct) return edge(bt, true) ? r.top : (edge(bb, false) ? r.bottom : -1);   // C / D
      if (r.height > 6 || flat(n.textContent).length) return -1;
      var bg = String(cs.backgroundColor || '');
      var painted = edge(bt, true) || edge(bb, false) ||
        (!!cs.backgroundImage && cs.backgroundImage !== 'none') ||
        (!!bg && !/transparent|rgba\(0, 0, 0, 0\)/i.test(bg));
      return painted ? (r.top + r.bottom) / 2 : -1;                                     // A / B
    }
    function dividerOf(el) {
      var er = el.getBoundingClientRect(), y = Infinity;
      function take(t) { if (t > 0 && t > er.top + 24 && t < y) y = t; }   // 贴着块开头的那道边不算分界
      [].slice.call(el.children).forEach(function (k) { take(lineYOf(k, er, true)); });
      [].slice.call(el.querySelectorAll('*')).forEach(function (n) {
        if (n !== el && hasEl(el, n)) take(lineYOf(n, er, false));
      });
      return y === Infinity ? null : y;
    }
    /* 线以上那些字：按回答块的**直接子节点**一节一节累加（innerText 保住换行，
       拿 textContent 拼会把「主体描述」和正文粘成一行） */
    function textAbove(el) {
      var full = '';
      try { full = String(el.innerText || el.textContent || ''); } catch (e) { full = ''; }
      full = full.replace(/^\s+|\s+$/g, '');
      var y = dividerOf(el);
      if (y == null) return { txt: full, 分界: null };
      var keep = [];
      [].slice.call(el.children).forEach(function (k) {
        if (k.getBoundingClientRect().bottom > y + 2) return;
        var t = '';
        try { t = String(k.innerText || k.textContent || '').replace(/^\s+|\s+$/g, ''); } catch (e) { t = ''; }
        if (t) keep.push(t);
      });
      var cut = keep.join('\n').replace(/^\s+|\s+$/g, '');
      var info = { 线: '块内第 ' + Math.round(y - el.getBoundingClientRect().top) + ' 像素处',
        留了: flat(cut).length, 丢了: Math.max(0, flat(full).length - flat(cut).length) };
      if (flat(cut).length < 8) { info.为什么 = '切完不剩下几个字，整块交回'; return { txt: full, 分界: info }; }
      info.认到 = true;
      return { txt: cut, 分界: info };
    }
    function look() {
      var mine = mineEl();
      /* 每一眼重新认一次输入框那一坨（页面会滚、会换对话，认死一次就会把底下那排当消息） */
      compBlock = mine ? composerOf(mine) : null;
      if (!mine) return { txt: '', 我方: '页面上没找到我们那句话', 块: null, 诊断: diag(null, null) };
      var el = answerEl(mine), pos = null;
      if (!el) { pos = answerByPos(mine); el = pos.el; }   /* 兄弟找不到 → 按页面位置在全页找 */
      if (!el) return { txt: '', 我方: '找到了', 块: null, 诊断: diag(mine, pos) };
      var r0 = textAbove(el), raw = r0.txt, 整块 = '';
      try { 整块 = String(el.innerText || el.textContent || ''); } catch (e) { 整块 = ''; }
      return { txt: raw, 分界: r0.分界, 我方: '找到了',
        块: { 标签: String(el.tagName || '').toLowerCase(), 字数: flat(raw).length,
          头: raw.slice(0, 40), 尾: raw.slice(-24), 整块字数: flat(整块).length } };
    }
    /* 豆包对文字这一条也可能回"今天次数用完了"：认的是**回答这一块**（不是整页），
       所以不会把我们自己那段反推要求里写的字误判成额度用完。 */
    function refuseOf(s) {
      var f = flat(s);
      if (!/次数|额度|机会|明天/.test(f)) return '';
      var m = /(今日|今天)[^。！？；，,]{0,10}(次数|额度|机会)[^。！？；，,]{0,10}(用完|用光|用尽|耗尽|不足|超限|达上限)|(次数|额度)[^。！？；，,]{0,6}(用完|用光|用尽|耗尽|不足|超限|达上限)|明天(再|来)/.exec(f);
      if (!m) return '';
      var STOP = '。！？；，,', b = m.index + m[0].length;
      while (b < f.length && STOP.indexOf(f.charAt(b)) < 0 && b - m.index < 40) b++;
      return f.slice(m.index, b);
    }
    return first.then(function (g) {
      if (!g.ok) {
        return g.skipped ? { skipped: true, stage: 'here', url: String(location.href || '') }
          : { error: '换不回这一单那条对话（' + g.how + '）', stage: 'jump', url: String(location.href || '') };
      }
      return new Promise(function (resolve) {
        var t0 = Date.now(), over = false, iv = null;
        /* 「字数不再长」这一段计时要**跨片接着算**（opts.prevTxt / prevAt 是上一片量到的）：
           窗口分时下每片只有 700~1600 毫秒（排着等结果的单子越多越短，见 sliceFor），
           比 settleMs 还短的话，片内永远观察不到"停满 1.2 秒"—— 四张文本卡一起发就一路 pending
           到预算用完，而那段字早就写在页上了（2026-10-24 复查这条时量出来的）。
           上一片第一眼就与这一片同一个数，就把"停"的起点接回上一片那一刻。 */
        var last = typeof opts.prevTxt === 'string' ? opts.prevTxt : '';
        var lastAt = opts.prevAt || 0;
        /* 手里还是豆包的临时门牌（local_xxx）而这一页地址上已经是真号、而我们那句话就在这页上
           → 把真号交回去让上面换掉（`noteChat`）。不换的话这张卡记的对话地址永远是临时号：
           按 W 跳不过去、右键回传也够不着（#289 那条同一回事）。 */
        var pageId = cid(location.href);
        var canAdopt = !!pageId && !/^local_/i.test(pageId) && (!wantId || /^local_/i.test(wantId));
        function fin(L, hit) {
          if (over) return;
          over = true;
          if (iv) clearInterval(iv);
          var out = { hit: hit, waited: Date.now() - t0, url: String(location.href || ''),
            我方: L.我方, 答案块: L.块, 字数: flat(L.txt).length,
            /* 下一片接着掐"停满 settleMs"要这两样：这一片最后一次量到的整段字 + 它最后一次变化的时刻 */
            文: L.txt, 变于: lastAt };
          if (L.诊断) out.诊断 = L.诊断;
          if (L.分界) out.分界 = L.分界;    // 那条横线认到没认到、切掉了多少字（他要的就是线以上那一段）
          if (canAdopt && L.我方 === '找到了') out.adopt = 'https://www.doubao.com/chat/' + pageId;
          if (hit === 'settled') {
            var rf = refuseOf(L.txt);
            if (rf) out.refuse = rf; else out.text = L.txt;
          }
          resolve(out);
        }
        function tick() {
          var now = Date.now(), L = look();
          if (L.txt !== last) { last = L.txt; lastAt = now; }
          /* 一个字都不再长满 settleMs → 豆包写完了。这一段没字可长（回答还没挂出来）就一路等到这一片用完。
             ⚠ 再加一道**字数下限**（额度那句除外）：认到三五个字就"写完"必然是挑错了块
             （那次就是把侧栏的「主对话」当回答写进了卡片），宁可继续等到照实报错。 */
          if (L.txt && now - lastAt >= settleMs && (flat(L.txt).length >= 12 || refuseOf(L.txt))) {
            fin(L, 'settled'); return;
          }
          if (now - t0 >= limitMs) fin(L, L.txt ? 'pending' : 'noanswer');
        }
        tick();
        if (!over) iv = setInterval(tick, every);
      });
    });
  }
  /* 豆包回一句「确认后我再开始生成视频」时，替他回的那一句（用户 2026-10-21 原话）。
     设置 · 默认设置里那颗「确认生成视频」开关决定这句话谁打。 */
  var CONFIRM_WORD = '确认生成视频';

  /* 豆包新建那条对话，地址栏先挂的是**临时号** `local_<数字>`，服务器发的真号后来才换上去。
     所以那种地址过一会儿就不是这条对话的身份证了：拿它跳过去（尤其 `webview.src=` 直接加载）
     会被豆包路由**顶成一条全新的空对话** —— 用户 2026-10-21 报的「点卡片别在豆包创建新对话」就是这条。
     能安全加载的只有：带真号门牌的那条对话。临时号 / 光秃秃的 /chat 只许"页内换、换不动就不动"。 */
  function navSafe(u) {
    var m = /\/chat\/([^/?#]+)/.exec(String(u || ''));
    return !!(m && 是真号(m[1]));
  }

  /** 地址里那一截对话门牌（没有就空串）。和 navSafe 同一式子，别在这儿加第三种判断。 */
  function chatCid(u) {
    var m = /\/chat\/([^/?#]+)/.exec(String(u || ''));
    return m ? m[1] : '';
  }

  /* 豆包生成视频要"确认"这一下，页面上有过两副样子，两种都认（设置·默认设置里那颗开关决定谁来做）：
     ① 一句"本次将消耗 N 额度" + 一颗「确认生成」钮 —— 自动档就点它。
     ② 那条对话回一句「确认后我再开始生成视频」，要你**回一句话**它才出片（用户 2026-10-21 点名的
        就是这一种）—— 自动档就在这条对话的输入框里打「确认生成视频」并发送（见 chain 里 typeConfirm，
        走的是跟发提示词同一套 insertFn + sendFn，不点「新对话」，就在当前这条里回）。
     还是老口径：**认文字不认类名**；两样都没找着也照实说（多半是它这次直接就开始出了），
     并把页面上那些短钮的文字导一份出来 —— 豆包一改界面，我靠这份真实清单补词表。 */
  function confirmFn(opt) {
    /* ⚠ 这一段是序列化后注入豆包页面跑的，外面那些变量它一个都够不着（够不着就是 ReferenceError），
       所以词表必须在函数里面自己写一份。`acConfirm` 这个串是给假桥/自测认这段注入用的特征码。 */
    /* ⚠ 词表里**不许有「确认」这种两字泛词**（#489，他 11-13 那两份现场钉的）：发送后 2.6 秒豆包那句
       回话还没挂出来，旧写法拿「确认」在整页 div/span 里捞"最后一条含这两个字的东西"，捞到侧栏那一格
       就点了，卡片还当场写成「正在生成中」= 没打字、没提交、状态还是假的。
       只认这种**本身就是一句动作**的整词（后面允许挂个尾巴，如「确认生成视频」）。 */
    var acConfirm = 1, WORDS = ['确认生成', '立即生成', '开始生成', '生成视频'];
    /* 句子那一副：把整页空白抹掉再比，所以"确认后 我再开始 生成视频"这种断行也认得。
       「开始」和「生成」中间也放行几个字（它真机上会写"开始**为你**生成视频"这一类），
       但两头都不许跨过句号问号 —— 跨过去等于整页聊下来什么话都算它在要确认。
       ⚠ 带 g：那一页上这句可能出现好几处（左边对话列表里别人那一单的标题也带着它），
         所以要**一处一处**试，找到一处是"我们那段词之后"的就算数（见 asks）。 */
    var ASK = new RegExp('确认后[^。！？；]{0,12}?(?:再|才)?开始[^。！？；]{0,8}?生成', 'g');
    void acConfirm;
    var auto = !!(opt && opt.auto);
    var giveUpMs = opt && opt.ms != null ? opt.ms : 2600;
    /* 分时收图那几片里，这一页可能正停在**别人**那条对话上 —— 那时页面上那句"确认后我再开始生成"
       是别人那一单的，照着它打字就把"确认生成视频"送进了别人的对话（还等于自己这一单永远没人确认）。
       所以调用方可以传 chat（这一单落在哪条对话）+ probe（这句提示词）：不在这一条上就一个字都不办。
       ⚠ 门牌那式子在这里**自己写一遍**，不用 PARTS 的 acCid —— confirmFn 也给自测直接调（见 sendFn 那段同样口径）。 */
    var wantCid = '', wantWord = '', wordAt = -1, wordLen = 0;
    function cidOf(u) { var m = /\/chat\/([^/?#]+)/.exec(String(u || '')); return m ? m[1] : ''; }
    /* ⚠ #481 临时号判据在这里也自己写一份（这段注进豆包页跑、也常被自测裸调）：`local_xxx` 和
       豆包新建那条地址上的**日期形草稿号**（`20261112201325` = 年月日时分秒）都算临时号。
       拿草稿号比地址 = 发出去以后永远判"这一页不是我们那条"。改判据时跟模块级 `isTempId` 一起改。 */
    function isTempId(x) {
      x = String(x || '');
      return !x || /^local_/i.test(x) || /^20\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])[0-2]\d[0-5]\d[0-5]\d$/.test(x);
    }
    function flat(s) { return String(s == null ? '' : s).replace(/@\[([^\]]*)\]/g, '$1').replace(/@/g, '').replace(/\s+/g, ''); }
    wantCid = cidOf(opt && opt.chat);
    wantWord = flat((opt && opt.probe) || '').slice(0, 24);
    /* ②（#503 乙）证据用的那一份：**我们那段词的尾巴 24 字**。
       为什么这一格值钱：①里那三档（24/16/12）取的都是**开头**，而豆包折叠一条长消息时显示的是**尾部**
       （11-14 那份成功现场的页尾就是「…生成视频使用 Seedance 2.0 Fast 模型，视频比例9:16，视频时长15秒 展开全部」）。
       所以"开头找不到 + 尾巴塞得上"= 折叠只渲染尾部；"两头都塞不上"= 整条消息不在 DOM 里（虚拟列表回收）。
       这两件事的修法不一样，以前现场里分不出来 —— 这一格就是用来分它的。 */
    var wantTail = flat((opt && opt.probe) || '').slice(-24);
    /* 认"这一条是不是我们这一单"用的那段词：先按 24 字，页面上找不到再一级级退到 16 / 12。
       豆包会把长的消息折起来（他 14:45 那三份的页尾都写着「展开全部」），折起来那一截里
       开头那 24 字压根不在页面上 —— 只按 24 字验就永远判"这一页不是我们那条"（那两份 词在第几字 全是 -1）。
       12 个字还分得清是哪一张：他这套卡开头是 012-15秒[出镜角色…，第 4 个字就不一样。 */
    var CANDS = wantWord.length <= 16 ? [wantWord] : [wantWord, wantWord.slice(0, 16), wantWord.slice(0, 12)];
    function wordHit(p) {
      if (!wantWord) return wantWord.length || 12;
      for (var i = 0; i < CANDS.length; i++) if (p.indexOf(CANDS[i]) >= 0) return CANDS[i].length;
      return 0;
    }
    /* 那句问确认要**排在这段词写完之后**才算它回的：同样一级一级退，返回认上的那一级长度（0 = 没认上） */
    function wordBefore(p, idx) {
      for (var i = 0; i < CANDS.length; i++) {
        var w = CANDS[i], at = p.lastIndexOf(w, idx - 1);
        if (at >= 0 && at + w.length <= idx) return w.length;
      }
      return 0;
    }
    function pageText() {
      var b = document.body;
      /* ⚠ 整页文字要跟 probe **同一套抹平口径**（都用 flat）：提示词里那些 @[名字]【参考图1】，
         页面上就是我们打进去的那个样子，只抹空白的话"我们那段词"在页面上永远找不到 ——
         门牌还没写上号那一段就全靠这句认"是不是自己这一条"，对不上就一直判成在别人那条对话上，
         那句「确认后我再开始生成」明明挂出来了也一个字不办（用户 2026-10-23 报的没有自动打字）。 */
      return flat(String((b && (b.innerText || b.textContent)) || ''));
    }
    /* 导出现场用的那一副：留标点、空白收成一个个空格，人才读得懂 */
    function rawTail(n) {
      var b = document.body;
      return String((b && (b.innerText || b.textContent)) || '').replace(/\s+/g, ' ').slice(-(n || 160));
    }
    /* ②（#503 乙）同一副的**头部**那一份：整页文本从头读起。
       以前只导页尾 220 字 —— 于是"我们那条消息到底在不在页面上"这件事只能靠猜（11-16 那五趟就卡在这）。 */
    function rawHead(n) {
      var b = document.body;
      return String((b && (b.innerText || b.textContent)) || '').replace(/\s+/g, ' ').slice(0, n || 200);
    }
    /* 这一页是不是这一单那条对话：门牌对上算；地址还没写上号（刚发出去那一下）就正文里有这句提示词算
       ⚠ p 由 scan 那一趟**读一次**给过来（整页 innerText 摊平一次几十毫秒，一眼里读两遍纯浪费）
       ⚠ `opt.now` 只给自测用（真机上就是 location.href）：那条"手里是临时号、页上已是真号"的形状
         在本文件自己的文档里造不出来，不开个口子就只能靠猜。 */
    function pageUrl() { return String((opt && opt.now) || location.href || ''); }
    function hereIsMine(p) {
      var mine = cidOf(pageUrl());
      /* 手里那个号是豆包的**临时号**（local_xxx，服务器真号还没写进我们手里这份地址）时绝不拿它比地址：
         页面上地址早就被豆包换成真号了，一比永远"不是这一条"，正文里明明写着我们那段词也不认。
         （他 10:18 那三份里 画面14 就是这么丢的：门牌还是 `local_1711055677231212`、页面正停在它自己
          那条真号对话上，43.5 秒那一眼判成"不在这一条"，字到 52 秒才打上。）临时号一律改按正文那句词判。 */
      /* ⚠ 这一式子跟模块级 `是临时号` 同一套（`local_` 临时号 + 豆包新建那条的**日期形草稿号**都算临时号）：
         这段是注进豆包页里跑的，引不到外面的名字，改判据时两处一起改。 */
      if (wantCid && mine && !isTempId(wantCid)) return mine === wantCid;
      if (!wantWord) return true;
      return wordHit(p) > 0;
    }
    function txt(el) { return String(el.textContent || '').replace(/\s+/g, ' ').trim(); }
    function shown(el) { var r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1; }
    function click(el) {
      var r = el.getBoundingClientRect();
      ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(function (t) {
        el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window,
          clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
      });
    }
    /* 聊天那一栏的基准 = 这一页**自己的输入框**那一格：那颗钮只许在它之上、不许在它左边那一整块。
       认输入框用跟发提示词那一条**同一套三级定位**（豆包的写词框是 `div.tiptap.ProseMirror` 那种
       富文本，不是 textarea —— 只找 textarea 会在真机上永远"认不到输入框"，那颗钮就一颗都认不出了）。
       ⚠ 认不到输入框就返回 null，那时一颗钮都不认（宁可退回"打字回那句"，也不要猜一颗点下去）。 */
    function chatCol() {
      /* 同一个选择器命中好几个时取**最后一个**：真机上豆包就这一根写词框（取谁都一样），
         自测台上 fixture 是后挂到 body 末尾的 —— 取第一个会抓到软件自己那扇面板的输入框，
         那道位置闸就成了拿错的尺子（上一版就是这么差点把"正例"判红）。 */
      function 末(sel) { var l = document.querySelectorAll(sel); return l.length ? l[l.length - 1] : null; }
      var i = 末('div.tiptap.ProseMirror') || 末('.ProseMirror') || 末('[contenteditable="true"]') || 末('textarea');
      if (!i) return null;
      var r = i.getBoundingClientRect();
      return r.width > 40 ? r : null;
    }
    /* 抹掉空白和标点，只留字和数字：那颗钮真机上常写成「确认生成 」「确认生成 →」这种带尾巴的样式 */
    function 干字(s) {
      return String(s || '').replace(/[\s　]/g, '')
        .replace(/[（）()【】\[\]「」『』《》：:，,。.、!！?？·…~\-—_➜➤→>/\\|]+/g, '');
    }
    /** 这一眼里点掉/要点的到底是哪一个元素（#489：上一版现场只写"替你点了「确认」"，
        到底点了谁谁也说不清 —— 现在文字、标签、位置、父级那一格全留下） */
    function 那颗(el) {
      if (!el) return null;
      var r = el.getBoundingClientRect(), p = el.parentElement;
      return { 文字: String(txt(el) || '').slice(0, 30), 标签: String(el.tagName || '').toLowerCase(),
        位置: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
        里面是: (function () { var o = []; for (var i = 0; i < el.children.length && o.length < 3; i++) {
          var tn = String(el.children[i].tagName || '').toLowerCase();
          if (tn !== 'svg' && tn !== 'path') o.push(tn);
        } return o.join('/') || '纯文字'; })(),
        父级: p ? (String(p.tagName || '').toLowerCase() + '.' + String(p.className || '').slice(0, 40)) : '' };
    }
    /* ⚠ 三道闸（#489 那条红就是从这三道上一起漏下去的）：
       ① 只认**真按钮** —— `button` / `a` / `[role=button]`，div、span 一律不许冒领（点它们等于点空气）；
       ② 文字得**基本就是那几个字**（抹掉空白标点后等于这个词，或就是它再加个尾巴），
          不再允许"整段里含这两个字"就算命中；
       ③ 位置必须在**聊天那一栏**（见 chatCol）：侧栏、顶栏、底下那排工具条一律不认。
       同一个词多条命中还是取最后一条（豆包那颗确认钮挂在消息流末尾，文档序靠后）。 */
    function buttonFor(word) {
      var box = chatCol();
      if (!box) return null;
      var all = document.querySelectorAll('button, [role="button"], a'), hit = null;
      for (var i = 0; i < all.length; i++) {
        var el = all[i], t = txt(el), n = 干字(t), r;
        if (!n || n.length > 12 || n.length < word.length) continue;
        if (n !== word && !(n.indexOf(word) === 0 && n.length <= word.length + 4)) continue;
        if (!shown(el)) continue;
        r = el.getBoundingClientRect();
        /* 位置闸：不许落在输入框**左边**那一整块（左边那排对话列表、侧栏就在那儿 —— #489 点掉的就是
           那一类），也不许低到输入框下面去（底下那排是页脚/工具条）。聊天那一栏本来就包着输入框那一格，
           所以这里只挡"在它左边/下面"，不卡右边界（那一栏随窗口宽度变，卡死了会连真那颗一起挡掉）。 */
        if (r.right <= box.left - 8) continue;
        if (r.top >= box.bottom + 8) continue;
        hit = el;
      }
      return hit;
    }
    /* 那句"确认后我再开始生成视频"必须是**它回的**，不能是我们自己写的：我们那段提示词也在这一页上
       （他自己写分镜脚本真写过"确认后…"这种话），所以要求这句话出现在我们那段词的**后面**。
       ⚠ 一处一处试、不只看第一处：左边那排对话列表里也可能有这一句（别人那一单留下的），
         只盯着第一处的话，真挂在我们这条对话里的那句会被"这是我们自己写的"一起判死 ——
         盯满预算、一个字都没打（用户 2026-10-23 报的就是这个形状）。
       这一趟量到的都记在 askN / askFirst / askWhy / wordAt 里：没找着时跟着现场一起导出去。 */
    var askN = 0, askFirst = -1, askWhy = '', ask凭据 = '';
    /* ②（#503 甲）第二条归属凭据：**门牌硬对上** + **那句就在这一页的最末尾一小截里**。
       为什么这两条合起来够用：豆包的回话永远挂在聊天流**最末尾**；而"那句是上一单留下的"那种形状里，
       我们这一单刚发出去的那条消息（提示词 + 参考图）必然排在它**后面**，那句就不在末尾了 → 这一档不放。
       这一档专门治 11-16 那五趟（画面3/4/5/6）：页面确实是我们那条对话（`这一页不在自己这条=0`、
       门牌 == 页上号），那句也真在页面上（第 2338~3275 字），可整页文本里找不到我们那段词的开头
       （24 / 16 / 12 三档全 -1）—— 豆包那条回话太长，上面我们那条消息压根不在整页文本里
       （被虚拟列表回收、或折叠只渲染尾部，两种都算这一类）。
       ⚠ 只在①（那句排在我们那段词之后）**真的失败之后**才走这一档，不抢①的活。
       ⚠ 第二条那句要单独一枚**不带 g** 的正则：`ASK` 带着 g，在循环里再拿它 test 会把 lastIndex 打乱，
         等于把外层那圈匹配毁掉（同 durDef/durDefault 那一坑：语法没错、跑起来才错）。 */
    var ASK尾 = /确认后[^。！？；]{0,12}?(?:再|才)?开始[^。！？；]{0,8}?生成/;
    function 门牌硬对上() {
      return !!(wantCid && !isTempId(wantCid) && cidOf(pageUrl()) === wantCid);
    }
    function 末尾那一处(p, idx, len) {
      var 尾 = p.slice(idx + len);
      if (尾.length > 160) return false;        /* 那句后面还跟着一大段 = 这不是最末尾那条回话 */
      return !ASK尾.test(尾);                    /* 后面还有第二句「确认后…生成」= 拿到的不是刚回的这句 */
    }
    function asks(p) {
      var m;
      askN = 0; askFirst = -1; askWhy = ''; ask凭据 = '';
      wordAt = p.indexOf(wantWord); wordLen = wordHit(p);
      var 处 = [];
      ASK.lastIndex = 0;
      while ((m = ASK.exec(p))) 处.push({ i: m.index, s: m[0] });
      askN = 处.length; if (askN) askFirst = 处[0].i;
      if (!wantWord) return askN > 0;           /* 没给提示词这一档不比词（跟老写法同一个出口） */
      for (var q = 0; q < 处.length; q++) {
        if (wordBefore(p, 处[q].i)) {
          ask凭据 = '①词在前·那句在后（第 ' + 处[q].i + ' 字）';
          return true;
        }
      }
      askWhy = '第 ' + 处[0].i + ' 字有一句，可它前面找不到我们那段词（24 / 16 / 12 字都在这句之前试过）';
      if (门牌硬对上()) {
        for (var k = 处.length - 1; k >= 0; k--) {
          if (末尾那一处(p, 处[k].i, 处[k].s.length)) {
            ask凭据 = '②门牌硬对上 + 那句在末尾（第 ' + 处[k].i + ' 字，那句之后只剩 ' +
              (p.length - 处[k].i - 处[k].s.length) + ' 字）';
            return true;
          }
        }
      }
      return false;
    }
    /* 一句照实话：这一眼到底为什么没算数（导出时看得懂，不用猜） */
    function whyNot() {
      if (askN) return '页面上有 ' + askN + ' 处「确认后…开始…生成」，都不算：' + askWhy;
      return '页面上没有那句「确认后…开始…生成」，也没有那颗确认钮';
    }
    /* 先找那句问确认的话，再找钮（顺序反了会误点，见 scan 上面那段）；不在这一单那条对话上 = 一律不认。
       整页文字这一趟**只读一次**，两处判据共用（原来 hereIsMine 和 asks 各读各的，一眼里摊平两遍） */
    function scan() {
      var p = pageText();
      if (!hereIsMine(p)) return { off: true };
      if (asks(p)) return { kind: '句' };
      for (var i = 0; i < WORDS.length; i++) {
        var b = buttonFor(WORDS[i]);
        if (b) return { kind: '钮', word: WORDS[i], el: b };
      }
      return null;
    }
    function sample() {
      var out = [], all = document.querySelectorAll('button, [role="button"]');
      for (var i = 0; i < all.length && out.length < 14; i++) {
        var t = txt(all[i]);
        if (t && t.length <= 12 && shown(all[i])) out.push(t);
      }
      return out;
    }
    /* 没办成时那一坨现场（用户 2026-10-23 报"没自动打字"，靠这份才说得出是哪一道闸拦的）：
       真机上那句到底怎么写的、我们那段词在页上第几字、门牌对不对得上、页面上有哪些短钮。
       ⚠ skipped 那一支以前什么都不带 —— 而"判成在别人那条对话上"恰恰是最该看得见页面内容的。
       ⚠ 那一支里 asks() 的**返回值**要说出来：它返回真 = "正文里我们那段词 + 那句都对得上"，
         只是被门牌判死了 —— 上一版只抄 askN/askWhy，这种情况印出来是
         `有 1 处，第一处在第 1765 字 —— 不算的原因：`（原因空白，他 10:18 那份就这样，谁也看不懂）。 */
    function evidence(off) {
      var p = pageText();
      var counted = off ? asks(p) : false;
      return {
        现在: pageUrl(), 门牌: wantCid || '(这一单还没写上号)',
        词: wantWord, 词在第几字: wordAt, 认词长: wordLen,
        那句: counted ? '正文里我们那段词、那句问确认都对得上' +
            (off ? '（可地址上的号跟手里那个门牌不一样，所以这一眼没办 —— 两张卡用同一句话时才需要这么判）' : '')
          : (askN ? '有 ' + askN + ' 处，第一处在第 ' + askFirst + ' 字 —— 不算的原因：' +
              (askWhy || '一处一句试下来都没对上') : '一句都没有'),
        钮: sample(), 页尾: rawTail(220),
        /* ②（#503 乙）这四格是把"①为什么失败"分开的：
           · 凭据 = 这一眼到底是靠①过的闸还是靠②过的闸（没过的就是空）
           · 词尾在页上 = 我们那段词的**尾巴**能不能塞进整页文本（true = 折叠只渲染尾部；false = 整条不在 DOM 里）
           · 整页字数 + 页头 = 那句前面到底还有多长一截、开头那一段是什么
           · 折叠了几条 = 页面上「展开全部」出现几次（豆包折叠消息的直接痕迹）
           ⚠ 只加证据、不改判据：这四格一条都不参与放行。 */
        归属凭据: ask凭据 || null,
        词尾: wantTail, 词尾在页上: wantTail ? (p.indexOf(wantTail) >= 0) : null,
        整页字数: p.length, 页头: rawHead(200),
        折叠了几条: (p.match(/展开全部/g) || []).length
      };
    }
    var t0 = Date.now(), jumped = false;      /* opt.jump：一单最多把页面跳回自己那条一次 */
    return new Promise(function (d) {
      (function tick() {
        var f = scan();
        if (f && f.off) {
          /* 分时收图那几片里，这一页常停在**别人**那条对话上。调用方说了要"跳回来再看一眼"（opt.jump，
             一单最多一次，跟收图那一条同样的规矩）就先按门牌跳回自己这条 —— 不然自动档每片都在别人的
             页面上扫，那句「确认后我再开始生成视频」明明在自己这条里挂出来了，却一个字都没人打
             （用户 2026-10-21 重述的第①条：页面要停在这单提交内容的那条对话上，在那里面打字）。 */
          if (opt && opt.jump && !jumped && typeof acGotoChat === 'function') {
            jumped = true;
            return acGotoChat({ url: String(opt.chat || ''), probe: String(opt.probe || ''),
              ms: (opt.jumpMs || 1500), sweepNoId: true, 跳过号: (opt && opt.跳过号) || [],
              names: (opt && opt.names) || [] }).then(function () { setTimeout(tick, 60); },
              function () { setTimeout(tick, 60); });
          }
          var e = evidence(true);
          e.found = false; e.skipped = true; e.clicked = false; e.kind = null;
          e.waited = Date.now() - t0;
          e.how = '这一页不在这单那条对话上（没动它）';
          return d(e);
        }
        if (f) {
          if (f.kind === '句') {
            /* A（#504）：这一格叫 **`归属凭据`**，不叫 `凭据` —— 成功那一趟后面 `成了()` 会往同一份记录上写
               `凭据`（那句"按回车前读回框里是那句、按完框空了"是**发送**的凭据），同名就被顶掉了：
               11-16 画面4/5 那两份现场里 `确认这一步.凭据` 只剩发送那一句，**看不出这一趟是靠①还是靠②放行的**。
               ②是今天新开的口子，它最坏的形状是"把别人那一单的那句当成我们的、多回一句确认（可能多扣一次额度）"，
               所以这条必须留得住。 */
            return d({ found: true, clicked: false, kind: '句', waited: Date.now() - t0,
              认词长: wordLen, 门牌: wantCid || '', 现在: pageUrl(), 归属凭据: ask凭据 || '①',
              词: wantWord, 词在第几字: wordAt,
              how: '豆包在等一句确认（页面上有「确认后我再开始生成视频」）' });
          }
          if (!auto) {
            return d({ found: true, clicked: false, kind: '钮', word: f.word, waited: Date.now() - t0,
              how: '设置里是「手动发送」：这颗钮留给你自己在豆包页面上点' });
          }
          var 点的 = 那颗(f.el);          // 点之前先抄下来（点完那一格可能就没了）
          click(f.el);
          return d({ found: true, clicked: true, kind: '钮', word: f.word, waited: Date.now() - t0,
            how: '替你点了「' + f.word + '」（点的是哪一格看「点的是」这一格）',
            点的是: 点的, 钮: sample() });
        }
        if (Date.now() - t0 > giveUpMs) {
          /* 页尾那 220 字是给"下次他再报没自动确认"留的证据：真机上那句话到底怎么写的，
             只有这份能说明白（词表是我照他原话抄的，他一改口径我就得看得见） */
          var g2 = evidence(false);
          g2.found = false; g2.clicked = false; g2.waited = Date.now() - t0; g2.kind = null;
          g2.how = '页面上既没有「确认生成」那颗钮，也没有那句「确认后我再开始生成视频」（多半是豆包这次直接就开始出了）：' + whyNot();
          return d(g2);
        }
        setTimeout(tick, 120);
      })();
    });
  }

  /* 豆包自己提供的合规开关：设置 → AI 生成水印管理 → 「生成的图片、视频」→ 有水印 / 无水印。
     这是账号持有人在平台给的入口里管理自己内容的标识，不是绕过：我们只点它自己的按钮，
     并且以"回读到的档位文字"为准，不猜结果。找不到就报清停在哪一步，把现场导出来。 */
  function wmFn(opt) {
    var want = (opt && opt.want) || '无水印';
    var ROW = '生成的图片、视频';
    function txt(el) { return String(el.textContent || '').replace(/\s+/g, ' ').trim(); }
    function shown(el) { var r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1; }
    function click(el) {
      var r = el.getBoundingClientRect();
      ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(function (t) {
        el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window,
          clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
      });
    }
    function wait(ms) { return new Promise(function (d) { setTimeout(d, ms); }); }
    function findText(word, exact) {
      var all = document.querySelectorAll('body *'), hits = [];
      for (var i = 0; i < all.length; i++) {
        var el = all[i], t = txt(el);
        if (!t || t.length > 80 || !shown(el)) continue;
        if (exact ? t === word : t.indexOf(word) >= 0) hits.push(el);
      }
      return hits;
    }
    function clickable(el) {
      var re = /item|row|cell|menu|tab|option|card|li/i;
      for (var n = el; n && n !== document.body; n = n.parentElement) {
        if (n.tagName === 'BUTTON' || n.tagName === 'LI' || n.getAttribute('role') === 'button') return n;
        if (re.test(String(n.className || ''))) return n;
      }
      return el;
    }
    function row() { var h = findText(ROW, false); return h.length ? h[h.length - 1] : null; }
    function rowValue() {
      var r = row();
      if (!r) return '';
      var box = clickable(r).parentElement || clickable(r);
      var m = /(有水印|无水印)/.exec(txt(box));
      return m ? m[1] : '';
    }
    function sample() { return findText('水印', false).map(function (e) { return txt(e).slice(0, 36); }).slice(0, 10); }
    function clickRow(label) {
      var h = findText(label, false);
      if (!h.length) return false;
      click(clickable(h[h.length - 1]));
      return true;
    }
    /* 01 的入口是左下角头像旁那个齿轮，没有文字。但页面里还有别的"设置"图标 ——
       会话列表右上角那个点开会弹出「分组 / 对话筛选」，上一版就是误点了它。
       所以候选按位置排（越靠下越像），并且点完必须验证设置弹窗真的出现，没出现就 Esc 换下一个。 */
    function gearCandidates() {
      var out = [], all = document.querySelectorAll('button,[role="button"],a,div,span,i,svg'), i, e, r, pos = [];
      function junk(el) {
        var t = txt(el) + ' ' + (el.getAttribute && (el.getAttribute('title') || el.getAttribute('aria-label')) || '');
        var link = el.closest ? el.closest('a') : null;
        return junkHit(t, link ? link.getAttribute('href') : '') || junkHit(t, el.getAttribute && el.getAttribute('href'));
      }
      for (i = 0; i < all.length; i++) {
        e = all[i]; r = e.getBoundingClientRect();
        if (!r.width || r.width > 72 || r.height > 72) continue;
        if (r.top < window.innerHeight * 0.75 || r.left > window.innerWidth * 0.5) continue;
        if (e.tagName !== 'svg' && !e.querySelector('svg') && !e.querySelector('i')) continue;
        if (junk(e)) continue;
        pos.push(e);
      }
      pos.sort(function (a, b) { return b.getBoundingClientRect().top - a.getBoundingClientRect().top; });
      /* 只取最靠下的 4 个：上一版一口气点完 22 个候选，其中就有豆包的推广入口 */
      for (i = 0; i < pos.length && i < 4; i++) out.push(pos[i]);
      var sel = ['[aria-label*="设置"]', '[title*="设置"]', '[class*="setting"]', '[class*="Setting"]'];
      for (i = 0; i < sel.length; i++) {
        var list = document.querySelectorAll(sel[i]);
        for (var k = 0; k < list.length && out.length < 6; k++) {
          if (!shown(list[k]) || out.indexOf(list[k]) >= 0 || junk(list[k])) continue;
          out.push(list[k]);
        }
      }
      return out;
    }
    /* 未登录时登录表单在第三方 iframe 里，我们读不到里面的文字，只能从外面认 */
    function guestPage() {
      var f = document.querySelector('iframe[src*="passport"], iframe[src*="login"], iframe[src*="sso"], iframe[id*="login"]');
      if (f) return true;
      return findText('手机号登录', false).length > 0 || findText('扫码登录', false).length > 0;
    }
    function settingsOpen() { return findText('内容生成与产物设置', false).length > 0; }
    function openSettings(list, i) {
      if (settingsOpen()) return Promise.resolve(true);
      if (i >= list.length) return Promise.resolve(false);
      click(clickable(list[i]));
      return wait(1000).then(function () {
        if (settingsOpen()) return true;
        esc();                                  // 点错了（弹出的是会话列表菜单之类），关掉再试下一个
        return wait(400).then(function () { return openSettings(list, i + 1); });
      });
    }
    /* 05 弹出的是「确认去除 AI 生成明水印」+ 一个开关，不是选项列表 */
    function switchBox() {
      var tip = findText('确认去除', false)[0] || findText('明水印', false)[0];
      if (!tip) return null;
      var scope = clickable(tip).parentElement || tip;
      var cand = scope.querySelectorAll('[role="switch"],[class*="switch"],[class*="Switch"],[class*="checkbox"],button');
      for (var i = 0; i < cand.length; i++) if (shown(cand[i])) return cand[i];
      return clickable(tip);
    }
    function esc() {
      var t = document.activeElement || document.body;
      ['keydown', 'keyup'].forEach(function (k) {
        t.dispatchEvent(new KeyboardEvent(k, { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true }));
      });
    }
    /* 设完把浮层和设置弹窗关掉，不然聊天页被挡住，后面没法生成 */
    function closeAll() { esc(); esc(); esc(); return true; }

    function finish() {
      var b = rowValue();
      if (b === want) return { ok: true, stage: 'already', before: b, after: b, closed: closeAll() };
      click(clickable(row()));
      return wait(800).then(function () {
        var sw = switchBox();
        if (!sw) return { ok: false, stage: 'switch', before: b, texts: sample() };
        click(clickable(sw));
        return wait(1100).then(function () {
          var a = rowValue();
          closeAll();
          return { ok: a === want, stage: a === want ? 'done' : 'readback', before: b, after: a, texts: sample() };
        });
      });
    }
    /* 没登录就别乱点：登录表单是第三方 iframe，读不到里面，只能从外面认 */
    function loggedOut() { return guestPage(); }

    /* 一层层往下走：档位行已出现就直接收尾；设置弹窗开着就点「内容生成与产物设置」；
       否则先找一个真的能把设置弹窗点开的入口（点错会自动 Esc 换下一个） */
    function go(n) {
      if (row()) return finish();
      if (loggedOut()) return Promise.resolve({ ok: false, stage: 'loggedout', texts: sample() });
      if (clickRow('AI 生成水印管理')) return wait(900).then(function () { return go(n - 1); });
      if (settingsOpen()) {
        clickRow('内容生成与产物设置');
        return wait(900).then(function () { return go(n - 1); });
      }
      if (n <= 0) return Promise.resolve({ ok: false, stage: 'gear', cands: 0, texts: sample() });
      return openSettings(gearCandidates(), 0).then(function (ok) {
        if (ok) return go(n - 1);
        return { ok: false, stage: 'gear', cands: gearCandidates().length, texts: sample() };
      });
    }

    var before = rowValue();
    return wait(0).then(function () { return go(6); }).then(function (r) {
      r.closed = r.closed || false;
      return r;
    }, function (e) { return { ok: false, stage: 'throw', before: before, why: String((e && e.message) || e) }; });
  }

  /** 豆包播放器用的是 blob: 地址，出了那个页面就无效 —— 但在页面内部可以读回来。
      这是唯一不依赖"豆包肯给 mp4 直链"就能把视频带回来的办法。 */
  function pullFn(u) {
    var MAX = 45 * 1024 * 1024;
    return fetch(u).then(function (r) { return r.blob(); }).then(function (b) {
      if (!b || !b.size) return { error: '视频读回来是空的' };
      if (b.size > MAX) return { error: '视频 ' + Math.round(b.size / 1048576) + 'MB 太大，存不进本地工程，请用方舟 Key' };
      return new Promise(function (done) {
        var fr = new FileReader();
        fr.onload = function () { done({ ok: true, src: String(fr.result), size: b.size }); };
        fr.onerror = function () { done({ error: '读取视频数据失败' }); };
        fr.readAsDataURL(b);
      });
    }, function (e) { return { error: '取不到视频数据：' + ((e && e.message) || e) }; });
  }

  /* ---------------- 拼注入脚本 ---------------- */

  /** 这条地址是不是被服务端标了 AI 显式标识。只读参数，绝不改参数：
      豆包网页账号能拿到哪一档是服务端定的，我只在它已经给我的多档里挑。
      注意 `unwatermarked` 里就含 "watermark"，必须按否定前缀判，否则干净档会被误判成带标。 */
  function wmInfo(u) {
    var s = String(u || '');
    var m = /(?:^|[?&])(?:lr|logo_type)=([^&]*)/.exec(s);
    var tag = m ? m[1] : '';
    var v = '';
    try { v = decodeURIComponent(tag).toLowerCase(); } catch (e) { v = tag.toLowerCase(); }
    var has = v.indexOf('watermark') >= 0;
    var neg = /(un[-_]?watermark|no[-_]?watermark)/.test(v);
    var marked = has && !neg;
    return { lr: tag, marked: marked, clean: !marked };
  }

  /** 在一组"服务端本来就给了"的视频地址里优先挑不带标的那条；一条都不带干净就原样返回 */
  function pickVideoUrl(list) {
    var seen = [], urls = [];
    (list || []).forEach(function (u) {
      if (!u || typeof u !== 'string' || /^blob:/i.test(u)) return;
      if (seen.indexOf(u) >= 0) return;
      seen.push(u); urls.push(u);
    });
    var clean = urls.filter(function (u) { return wmInfo(u).clean; });
    return { urls: urls, clean: clean, url: (clean[0] || urls[0]) || '', hasClean: clean.length > 0 };
  }

  /** 纯字符串判据：这个入口像不像"下载客户端 / 推广 / 订阅"之类绝不该点的东西。
      实测踩过：候选图标里有豆包右上角的「下载电脑版」，点下去就是 Windows 保存对话框，
      还藏在我们的窗口后面关不掉。 */
  function junkHit(text, href) {
    var t = String(text || '').replace(/\s+/g, '');
    var u = String(href || '');
    if (/下载|订阅|安装|客户端|领取|升级|购买|活动|广告|推广|签到|福利/.test(t)) return '文字「' + t.slice(0, 12) + '」';
    if (/installer|\.exe|\.apk|ugapk|apk\.cn|download|subscribe|promot|banner|vip|member|purchase/i.test(u)) return '链接';
    return '';
  }

  /** 抓包正文是 JSON：里面的 `&` 被写成 `\u0026`、`/` 写成 `\/`，还会套好几层反斜杠。
      老写法直接删反斜杠（`\\+`），于是 `\u0026` 成了字面量 `u0026` —— 查询串分隔符没了、
      `x-signature` 自然对不上（403 抓不回图），更糟的是 `lr=` 也认不出来，会把带 AI 标识的
      那版当成"干净档"。所以先把 \uXXXX 老老实实解回字符。 */
  function unesc(s) {
    var t = String(s || '').replace(/\\{2,}/g, '\\');
    t = t.replace(/\\u([0-9a-fA-F]{4})/g, function (m, h) { return String.fromCharCode(parseInt(h, 16)); });
    return t.replace(/\\(["'\/])/g, '$1');
  }

  function urlsIn(text) {
    return unesc(text).match(/https?:\/\/[^\s"'\\,)\]}]*/g) || [];
  }

  /** 返回里像视频地址的：带视频后缀的、查询串标了 mime_type=video 的（豆包的点播地址没后缀）、
      主机名是点播域名的（v11-vdl.doubao.com 这种），或字段名带 video/play/download 的 */
  function videoUrlsIn(text) {
    var out = [];
    /* 封面/海报/缩略图是**图片**，不是视频成果：豆包消息列表里参考首帧的回显常挂在
       video_cover / play_poster 这类键下，旧写法见键带 video/play 就认 → 把参考图当视频写回卡。 */
    function 是图(u) {
      /* 视频后缀 / mime_type=video 是硬证据，先认它：豆包的点播也挂在 tos-cn-i 下（clip.mp4），
         不能拿图片域名那档启发式把它误判成图（自测里水印统计/诊断两条就是这么红的） */
      if (/\.(mp4|mov|webm|m3u8)(\?|$)/i.test(u) || /mime_type=video/i.test(u)) return false;
      return /\.(jpe?g|png|webp|gif|bmp)(\?|$)/i.test(u) ||
        /imagex-sign\.byteimg\.com|labis\/image|tos-cn-i/i.test(u);
    }
    function add(u) {
      u = String(u || '').replace(/\\+$/, '');
      if (/^https?:/.test(u) && !是图(u) && out.indexOf(u) < 0) out.push(u);
    }
    var clean = unesc(text);
    urlsIn(clean).forEach(function (u) {
      var host = u.replace(/^https?:\/\//, '').split('/')[0];
      if (/\.(mp4|mov|webm|m3u8)(\?|$)/i.test(u)) add(u);
      else if (/mime_type=video/i.test(u)) add(u);
      else if (/(vod|vdl|video|play|media)[._-]|^(v|s)[0-9]+[.-]|bytevod|bytevcloud|volcvod|doubaocdn/i.test(host)) add(u);
    });
    var re = /"([a-z_]*(?:video|play|download)[a-z_]*)"\s*:\s*"(https?:[^"]{12,})"/gi, m;
    while ((m = re.exec(clean))) {
      if (/cover|poster|thumb|snapshot|image|pic|frame/i.test(m[1])) continue;
      add(m[2]);
    }
    return out;
  }

  var PARTS = { assetKey: assetKey, rankTpl: rankTpl, wmRank: wmRank, altsOf: altsOf, pickOf: pickOf, groupImgs: groupImgs,
    verdict: verdict, unesc: unesc, urlsIn: urlsIn, videoUrls: videoUrlsIn, wmInfo: wmInfo,
    unesc: unesc,
    urlsIn: urlsIn,
    videoUrlsIn: videoUrlsIn,
    pickVideoUrl: pickVideoUrl, junkHit: junkHit,
    /* 认对话用的三个：门牌 id、页面上回验用的词、以及"换到那条对话"那三段路（换对话和分时收图共用） */
    /* 认对话用的三个 + 一枚号是不是"还不能拿去比死"的临时号（#481：`local_` 和日期形草稿号都算） */
    acCid: cidOf, acTip: tipOf, acGotoChat: gotoChatFn, isTempId: isTempId };

  /** 输入框的选择器（T5-B 配方）：拿不到配方就给空数组，调用方那边有内置顺序兜底 */
  function 输入框配方() {
    try { return (AC.Recipe && AC.Recipe.选) ? AC.Recipe.选('doubao.输入框') : []; } catch (e) { return []; }
  }
  /** 发送钮 / 上传钮 / 成果命名 / 成果最小边（T5-B 第二段）：都遵守"拿不到就用内置兜底" */
  function 发送钮配方() {
    try { return (AC.Recipe && AC.Recipe.选) ? AC.Recipe.选('doubao.发送钮') : []; } catch (e) { return []; }
  }
  function 上传钮配方() {
    try { return (AC.Recipe && AC.Recipe.选) ? AC.Recipe.选('doubao.上传钮') : []; } catch (e) { return []; }
  }
  function 成果命名配方() {
    try { return (AC.Recipe && AC.Recipe.选) ? AC.Recipe.选('doubao.成果命名') : []; } catch (e) { return []; }
  }
  function 成果最小边(兜底) {
    try { return (AC.Recipe && AC.Recipe.数) ? AC.Recipe.数('doubao.成果最小边', 兜底 || 480) : (兜底 || 480); } catch (e) { return 兜底 || 480; }
  }

  AC.Inject = AC.Inject || {};
  AC.Inject.doubao = {
    assetKey: assetKey,
    rankTpl: rankTpl,
    pickOf: pickOf,
    cidOf: cidOf,
    isTempId: isTempId,
    是临时号: 是临时号,
    是真号: 是真号,
    tipOf: tipOf,
    insertFn: insertFn,
    清框Fn: 清框Fn,
    合成粘Fn: 合成粘Fn,
    图标框Fn: 图标框Fn,
    摘框标Fn: 摘框标Fn,
    量字节: 量字节,
    送出去了: 送出去了,
    sendFn: sendFn,
    selectBoxFn: selectBoxFn,
    focusFn: focusFn,
    attachFn: attachFn,
    数页上: 数页上,
    贴图等: 贴图等,
    视探头Fn: 视探头Fn,
    视读数Fn: 视读数Fn,
    视摘探头Fn: 视摘探头Fn,
    视点上传Fn: 视点上传Fn,
    视点视频项Fn: 视点视频项Fn,
    视件数Fn: 视件数Fn,
    DOU_VIDEO_FLOOR_MS: DOU_VIDEO_FLOOR_MS,
    DOU_VIDEO_QUIET: DOU_VIDEO_QUIET,
    DOU_VIDEO_SETTLE_MS: DOU_VIDEO_SETTLE_MS,
    DOU_实测: DOU_实测,
    dou传完了: dou传完了,
    dou记账: dou记账,
    newChatFn: newChatFn,
    chatIdFn: chatIdFn,
    chatJumpFn: chatJumpFn,
    planOf: planOf,
    settingsFn: settingsFn,
    pollFn: pollFn,
    answerFn: answerFn,
    CONFIRM_WORD: CONFIRM_WORD,
    navSafe: navSafe,
    chatCid: chatCid,
    confirmFn: confirmFn,
    wmFn: wmFn,
    pullFn: pullFn,
    wmInfo: wmInfo,
    pickVideoUrl: pickVideoUrl,
    unesc: unesc,
    urlsIn: urlsIn,
    videoUrlsIn: videoUrlsIn,
    PARTS: PARTS,
    输入框配方: 输入框配方,
    发送钮配方: 发送钮配方,
    上传钮配方: 上传钮配方,
    成果命名配方: 成果命名配方,
    成果最小边: 成果最小边
  };
})(window.AC = window.AC || {});
