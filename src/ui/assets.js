(function (AC) {
  'use strict';

  /* 资产管理：右边那一栏（参考截图的 sidebar 位置）。
     列的是这个工程里的图片 / 视频素材 —— 同一份字节只算一条，被几张卡用就写"用在 N 张卡"。
     顶上五颗筛选钮分「全部 / 导入图片 / 生成图片 / 导入视频 / 生成视频」，搜索框单独一行，
     「全选这一栏 + 下载」再一行；每条角标上写着导入 / 生成，可以打勾，勾完一颗「下载」批量存盘。
     缩略图**双击**才定位到画布（单击那下空出来，免得跟打勾打架）。
     三个动作：插入画布 / 导出文件 / 删除引用。删除只撤掉卡片，媒体库里的字节留着，
     所以撤销能完整回来（不清字节 = 不会把别处的同一张图也弄丢）。 */

  var OPEN_KEY = 'ac.ui.assetsOpen';
  /* 首屏只画 60 条，**滚到接近底部再追加 60 条**（#500，他 11-15 报的"滚几下就到底"）。
     原来这里是一条**硬上限**：他实际有 1013 图片 + 174 视频 = 1187 条，却只能看到前 60 条，
     剩下 1127 条根本没被画出来（页脚那句"下面只列前 60 条"就是它自己的招供）。
     分批而不是一次画完，为的是首屏仍然快；
     ⚠ 而"画得多"并不等于"解得多"——缩略图走的是**内存里已有的小图档**（AC.thumbUrl 纯读，
     不解原图），缺的那批交给后台队列慢慢补（见 喂小图队列），所以这一栏不会再拖媒体库。 */
  var MAX_ROWS = 60;          // 一批画多少条（首屏也是这个数）
  var 已画 = MAX_ROWS;        // 这一栏这次开到第几条（切筛选 / 改搜索 / 重新打开都归回一批）
  /* 顶部那五颗筛选钮（用户 2026-10-17 按他屏幕上的位置圈的）：全部 / 导入图片 / 生成图片 / 导入视频 / 生成视频。
     值 = "类型|来源"，passFilter 拿它去比。列表里不再放分组标题行 —— 那条位置让给「全选这一栏」了，
     而每条本来角标上就写着导入 / 生成，不用再说一遍。 */
  var FILTERS = [
    { v: 'all', label: '全部' },
    { v: 'image|file', label: '导入图片' },
    { v: 'image|gen', label: '生成图片' },
    { v: 'video|file', label: '导入视频' },
    { v: 'video|gen', label: '生成视频' }
  ];
  var app = null, side = null, listBox = null, footBox = null, segBox = null, searchEl = null, dlBtn = null, selBox = null;
  var filter = 'all', query = '', lastSig = '', items = [], shown = [], timer = 0;
  var picked = {}, busy = false;

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function root() { return document.getElementById('app'); }
  function isOpen() { return !root().classList.contains('asset-closed'); }

  /** 按 src 归组；**排 newest-first**（用户 2026-10-21 #232：最早来的排最下面、最后来的排最上面）。
      时间认的是节点上的 `at`（素材进画布那一刻；生成的以图落回卡片那一刻为准）。
      同一份素材被几张卡用着，取它们里最晚那个时间 —— 他刚拿它出了一张新图，这条就该浮上去。 */
  function collect() {
    var byRef = {}, out = [];
    app.doc.nodes.forEach(function (n) {
      if (!n || (n.type !== 'image' && n.type !== 'video') || !n.src) return;
      var it = byRef[n.src];
      if (!it) {
        it = byRef[n.src] = {
          ref: n.src, kind: n.type, ids: [], made: n.made === 'gen' || n.made === 'file' ? n.made : '',
          name: n.name || (n.type === 'video' ? '视频' : '图片'), nw: n.nw || 0, nh: n.nh || 0,
          at: n.at || 0
        };
        out.push(it);
      }
      if (!it.made && (n.made === 'gen' || n.made === 'file')) it.made = n.made;
      it.ids.push(n.id);
      if (!it.nw && n.nw) { it.nw = n.nw; it.nh = n.nh; }
      if ((n.at || 0) > it.at) it.at = n.at || 0;
    });
    /* 老工程里没有这个标记（字段是后加的）：导入时名字就是文件名，生成的还是默认的「图片N / 视频N」，
       就按这个认一遍。看着像自动编号的归「生成的」，其余归「导入的」。 */
    out.forEach(function (it) {
      if (!it.made) it.made = /^(图片|视频)\d*$/.test(String(it.name || '').trim()) ? 'gen' : 'file';
    });
    /* 抓回来却没落到卡片上的素材（卡片被删 / 中途换工程那两种，见 genPanel 的方案 B）：
       字节已经在公共媒体库里（切工程也不用搬），这里把它列出来 —— 他能下载，也能自己拖回画布。
       反过来：这份引用要是已经有卡在用了（比如他把那张卡撤销回来了），就从那份清单里摘掉，
       免得同一份素材在列表里出现两遍。 */
    var 在用 = {};
    out.forEach(function (it) { 在用[it.ref] = 1; });
    if (AC.未落卡) {
      try { AC.未落卡.撤(在用); } catch (e) { void e; }
      AC.未落卡.清单().forEach(function (o) {
        if (!o || !o.ref || 在用[o.ref]) return;
        out.push({ ref: o.ref, kind: o.kind || 'image', ids: [], made: 'gen',
          name: o.name || '没落到卡片上的图', nw: 0, nh: 0, at: o.at || 0, 未落卡: true });
      });
    }
    out.sort(function (a, b) { return b.at - a.at; });
    return out;
  }

  function passFilter(it) {
    if (filter !== 'all') {
      var p = String(filter).split('|');
      if (p[0] && it.kind !== p[0]) return false;
      if (p[1] && it.made !== p[1]) return false;
    }
    var q = query.trim().toLowerCase();
    return !q || String(it.name).toLowerCase().indexOf(q) >= 0;
  }

  /* 卡片照用户 2026-10-17 那两张参考图排：勾在左边居中 → 缩略图（底下居中那颗 = 参考图里写「图片」
     的位置和大小，用户说改成写来源，并且**不加粗**）→ 名字 / 尺寸一行 / 用在几张卡一行 / 一颗「下载」靠右。
     类型（图片 / 视频）不再单独标：看缩略图本身、看上面那颗筛选钮就知道；
     原来名字下面那颗「文件导入 / AI 生成」胶囊按用户要求去掉了。
     「插入画布」「删除引用」也删了（2026-10-17）：素材本来就是画布上的卡片 —— 要撤掉就选中那张按 Del，
     要再来一张就 Ctrl+D 复制，这一栏只管"看"和"下载"。 */
  function rowHtml(it, i) {
    var thumb = AC.thumbUrl(it.ref);
    var on = it.ids.some(function (id) { return app.selection.has(id); });
    var gen = it.made === 'gen';
    return '<div class="as-row' + (on ? ' on' : '') + '" data-i="' + i + '">' +
      '<label class="as-pick" title="勾上可以跟别的素材一起下载"><input type="checkbox" data-p="pick"' +
      (picked[it.ref] ? ' checked' : '') + '></label>' +
      '<button class="as-thumb" data-p="focus" title="' + (it.未落卡
        ? '这张没落到任何卡片上 · 右键看原图，要用的话点右边「下载」'
        : '双击定位到画布上用它的那张卡 · 右键看原图') + '">' +
      (thumb ? '<img src="' + esc(thumb) + '" alt="">' : '<span class="ph">缩略图<br>还没好</span>') +
      '<span class="tag ' + (gen ? 'gen' : 'file') + '">' + (gen ? '生成' : '导入') + '</span></button>' +
      '<div class="as-mid">' +
      '<div class="as-nm" title="' + esc(it.name) + '">' + esc(it.name) + '</div>' +
      '<div class="as-meta">' + (it.nw ? it.nw + '×' + it.nh + ' 原图' : '尺寸未知') + '</div>' +
      '<div class="as-meta">' + (it.未落卡
        ? '没落到卡片上（那张卡被删了或你换过工程）· 点「下载」拿走'
        : '用在 ' + it.ids.length + ' 张卡') + '</div>' +
      '<div class="as-acts">' +
      '<button class="as-lnk" data-p="export" title="把这份素材存成图片 / 视频文件">下载</button>' +
      '</div></div></div>';
  }

  function pickCount() {
    var n = 0;
    items.forEach(function (it) { if (picked[it.ref]) n++; });
    return n;
  }

  function paintBar(n) {
    if (selBox) selBox.textContent = n ? '已选 ' + n + ' 条' : '勾上可以一起下载';
    if (dlBtn) dlBtn.disabled = !n || busy;
  }

  /** #500：再画一批（滚到底、自测、以后要"一键展开全部"都走这一个口子）。
      已经画到最后一批时返回 false —— 不许把 已画 涨过总条数（那样页脚会说"还剩 -40 条"）。 */
  function 续一批() {
    var list = items.filter(passFilter);
    if (已画 >= list.length) return false;
    已画 = Math.min(list.length, 已画 + MAX_ROWS);
    render(true);
    return true;
  }

  /** #500：只把"这一批里还没有小图档的"交给队列。队列自己也会去重（tSeen），
      但这里先滤一遍，省得每次重画都往队列里塞上千条。 */
  function 喂小图队列(list) {
    if (!AC.thumbPrefetch) return;
    var q = [];
    (list || []).forEach(function (it) {
      if (!it || !it.ref || AC.thumbUrl(it.ref)) return;
      q.push(it.ref);
    });
    if (q.length) AC.thumbPrefetch(q);
  }

  function footText(all, list, cut) {
    var st = (AC.Media && AC.Media.stats) ? AC.Media.stats() : {};
    var ni = 0, nv = 0;
    list.forEach(function (it) { if (it.kind === 'video') nv++; else ni++; });
    var head = '素材 ' + list.length + ' 条（图片 ' + ni + ' ｜ 视频 ' + nv + '）';
    if (list.length !== all.length) head += '，已筛掉 ' + (all.length - list.length) + ' 条';
    /* #500：原来这句是"下面只列前 60 条（用筛选/搜索缩小范围）"—— 那是把上限推给他绕。
       现在滚到底会自己续下一批，所以话说成进度，而不是限制。 */
    if (cut < list.length) head += '，下面已画 ' + cut + ' 条（往下滚接着出，还剩 ' + (list.length - cut) + ' 条）';
    else if (list.length > MAX_ROWS) head += '，已全部画出 ' + list.length + ' 条';
    /* 这一栏自己的补做进度：他问的是"这里怎么是灰块"，媒体库总共有多少小图档回答不了这个 */
    var 缺 = 0;
    shown.forEach(function (it) { if (it && it.ref && !AC.thumbUrl(it.ref)) 缺++; });
    var 画 = ' ｜ 画面已出 ' + (shown.length - 缺) + '/' + shown.length +
      (缺 ? '，后台补做中（还剩 ' + 缺 + '）' : '');
    var bytes = st.bytes ? ' ｜ 内存里 ' + Math.round(st.bytes / 1024) + ' KB' : '';
    return '<div>' + head + '</div><div>字节都在媒体库（后端：' + (st.后端 || '未知') + '），工程文件只存引用' +
      bytes + 画 + '</div>';
  }

  function render(force) {
    if (!side) return;
    /* 收着的时候一条都不画：拿缩略图会去问媒体库、没有小图档还会解原图做一张，
       白白跟画布抢那条队列（桌面版自测就被这么拖慢过） */
    if (!isOpen()) { lastSig = ''; return; }
    /* 收起来再打开：回到一批重新开始画（关掉再开，本来就该从顶上往下看） */
    if (!lastSig) 已画 = MAX_ROWS;
    items = collect();
    var live = {};
    items.forEach(function (it) { live[it.ref] = 1; });
    /* 素材被删掉了，它那条勾也跟着没（不然"已选 3 条"里数着看不见的东西） */
    Object.keys(picked).forEach(function (ref) { if (!live[ref]) delete picked[ref]; });
    var list = items.filter(passFilter);
    var cut = Math.min(list.length, 已画);
    shown = list.slice(0, cut);
    /* #500：把这一批里还缺小图档的交给**现成的**后台队列（`AC.thumbPrefetch`：80 毫秒一档、
       已有档的跳过、判过"做不出"的跳过）。图片走"解码缩到 512"，视频走"抽第一帧压 JPEG"
       （util.js:462 那条 videoThumb 早就写好了）—— 这一栏以前**从来没喂过它**，
       所以视频那 320 条整排是「缩略图还没好」。 */
    喂小图队列(shown);
    /* 签名一样就别重画（列表里全是 <img>，重建会让缩略图闪一下）；
       缩略图到位不靠签名，靠 mediaReady 那次带 force 的重画 */
    var sig = shown.map(function (it) {
      return it.ref + '|' + it.name + '|' + it.kind + '|' + it.made + '|' + it.ids.length +
        '|' + (picked[it.ref] ? 1 : 0) +
        '|' + it.ids.map(function (id) { return app.selection.has(id) ? 1 : 0; }).join('');
    }).join(';') + '#' + filter + '#' + query + '#' + list.length;
    if (!force && sig === lastSig) return;
    lastSig = sig;
    listBox.innerHTML = shown.length ? shown.map(rowHtml).join('')
      : '<div class="as-empty">' + (items.length
        ? '这一栏被筛选条件挡空了：换个类型或清掉搜索词。'
        : '还没有素材。生成或把图片 / 视频拖上画布之后，这里会按素材列出每一条，同一份字节只算一条。') + '</div>';
    footBox.innerHTML = footText(items, list, cut);
    paintBar(pickCount());
    if (segBox) {
      Array.prototype.forEach.call(segBox.children, function (b) {
        b.classList.toggle('on', b.getAttribute('data-f') === filter);
      });
    }
  }

  /* ---------------- 动作 ---------------- */

  function focusItem(it) {
    var n = app.doc.byId(it.ids[0]);
    if (!n) {
      /* 没落到卡片上的那份：画布上确实没有它，双击定位不了 —— 得说一句，不然就是"点了没反应" */
      if (it.未落卡) app.ui.toast('这张没落到任何卡片上，画布上没有它：点右边「下载」就能拿走', 1);
      return;
    }
    app.selection.set(it.ids.slice());
    if (app.genPanel) app.genPanel.update();
    app.camera.x = n.x + n.w / 2 - app.camera.vw / 2 / app.camera.scale;
    app.camera.y = n.y + n.h / 2 - app.camera.vh / 2 / app.camera.scale;
    app.renderer.invalidate();
    app.ui.refresh();
  }

  /** 勾了的那些一起存：先弹一次系统对话框让他**选一个文件夹**（跟单条「下载」一样由他指定地方），
      选完把勾中的都写进去（同名自动加 (2)）—— 只弹这一个框，不是一条一个。
      取消就是什么都没做。网页版选不了文件夹，只能一个文件一次浏览器下载。 */
  function downloadPicked() {
    var list = items.filter(function (it) { return picked[it.ref]; });
    if (!list.length || busy) return;
    busy = true;
    paintBar(list.length);
    Promise.resolve(app.storage.exportAssets(list.map(function (it) {
      return { name: it.name, src: it.ref, type: it.kind };
    }))).then(function (r) {
      busy = false;
      if (r.canceled) { render(true); return; }        /* 他没选文件夹 = 什么都没发生，别报"失败" */
      var tail = r.errs && r.errs.length ? '；没存好 ' + r.errs.length + ' 个（' + r.errs[0] + '）' : '';
      if (r.ok && !r.errs.length) picked = {};
      render(true);
      app.ui.toast(r.ok ? '已存 ' + r.ok + ' 个文件到「' + (r.dir || '下载') + '」' + tail
        : '一个都没存成' + (r.errs && r.errs.length ? '（' + r.errs[0] + '）' : ''), 1);
    }, function (e) {
      busy = false;
      render(true);
      app.ui.toast('下载失败：' + ((e && e.message) || e), 1);
    });
  }

  function itemOf(el) {
    var row = el && el.closest('.as-row');
    return row ? shown[Number(row.getAttribute('data-i'))] : null;
  }

  /* 双击缩略图 = 定位到画布（以前挂在单击上，用户 2026-10-17 要求挪到双击 —— 单击留给打勾这类轻操作） */
  function onDbl(e) {
    var it = itemOf(e.target.closest('[data-p="focus"]'));
    if (it) focusItem(it);
  }

  /* 右键缩略图 = 直接进看原图那一层（用户 2026-10-18：跟提示词下面那排引用卡同一个手势）。
     借 genPanel 那层 #gp-view：一处浮层、一套 Esc / 点背景关，字节没回来它自己点名 */
  function onCtx(e) {
    var b = e.target.closest('[data-p="focus"]');
    if (!b) return;
    var it = itemOf(b);
    var n = it && app.doc.byId(it.ids[0]);
    if (!n) {
      /* 没落到卡片上的那份：画布上没有卡，看原图那一套是照卡片开的 —— 说一句，别默默什么都不做 */
      if (it && it.未落卡) app.ui.toast('这张没落到任何卡片上，看原图那一套要照卡片开：点右边「下载」先把这份拿走', 1);
      return;
    }
    if (!app.genPanel) return;
    e.preventDefault();
    e.stopPropagation();
    app.genPanel.viewOriginal(n);
  }

  function onClick(e) {
    var b = e.target.closest('[data-p]');
    if (!b) return;
    var p = b.getAttribute('data-p');
    if (p === 'hide') { setOpen(false); return; }
    if (p === 'focus') return;
    if (p === 'dl') { downloadPicked(); return; }
    if (p === 'all') {
      var allOn = shown.length > 0 && shown.every(function (it) { return picked[it.ref]; });
      shown.forEach(function (it) { if (allOn) delete picked[it.ref]; else picked[it.ref] = 1; });
      return render(true);
    }
    var it = itemOf(b);
    if (!it) return;
    if (p === 'pick') {
      /* 勾一下不整栏重画（列表里全是 <img>，重建会闪），只刷那颗「下载」和计数 */
      if (b.checked) picked[it.ref] = 1; else delete picked[it.ref];
      paintBar(pickCount());
      return;
    }
    /* 卡片上只剩这一颗「下载」（「插入画布」「删除引用」按用户 2026-10-17 的要求删了）。
       ⚠ 没落到卡片上的那份没有节点可传 —— 给它拼一个**只读用的替身**（src/名字/类型三个字段就够
       exportNodeMedia 用的），不然这一点就是死按钮，(b) 那档"别丢字节"等于没做。 */
    if (p === 'export') app.storage.exportNodeMedia(
      app.doc.byId(it.ids[0]) || (it.未落卡 ? { src: it.ref, name: it.name, type: it.kind, made: 'gen' } : null));
  }

  /* ---------------- 收纳 ---------------- */

  function setOpen(open) {
    root().classList.toggle('asset-closed', !open);
    try { localStorage.setItem(OPEN_KEY, open ? '1' : '0'); } catch (e) { void e; }
    /* 画布宽度变了：让画布重新量一遍，不然右侧那条是空的黑边 */
    app.renderer.resize();
    app.renderer.invalidate();
    app.ui.refresh();
    if (open) render(true);
  }

  function toggle() { setOpen(!isOpen()); }

  /* 缩略图是异步做的：媒体库一有结论就顺带刷一次这栏（原来只补画布那一帧）。
     带 force —— 缩略图到位不改签名，不强制就永远不重画。 */
  function schedule() {
    if (timer || !isOpen()) return;
    timer = setTimeout(function () { timer = 0; render(true); }, 140);
  }

  function init(a) {
    app = a;
    var host = root();
    side = document.createElement('aside');
    side.id = 'assets';
    side.innerHTML =
      '<div class="as-head"><h3>资产管理</h3><button class="as-collapse" data-p="hide" title="收起这一栏">»</button></div>' +
      '<div class="as-tools"><div class="as-seg">' + FILTERS.map(function (f) {
        return '<button data-f="' + f.v + '">' + f.label + '</button>';
      }).join('') + '</div></div>' +
      '<div class="as-srow"><input class="as-search" placeholder="按名字搜索素材"></div>' +
      '<div class="as-bar"><button class="as-mini" data-p="all" title="把这一栏列出来的都勾上（再点一下取消）">全选这一栏</button>' +
      '<span class="as-sel"></span><button class="as-mini dl" data-p="dl" disabled title="勾几条就存几个文件：桌面版静默存进系统「下载」夹，不弹保存框">下载</button></div>' +
      '<div class="as-list"></div>' +
      '<div class="as-foot"></div>';
    /* 收起后不再有栏外那颗「资产」页签（用户 2026-10-17 要求删）：展开靠画布右下角那条「资产管理」 */
    host.appendChild(side);

    listBox = side.querySelector('.as-list');
    footBox = side.querySelector('.as-foot');
    segBox = side.querySelector('.as-seg');
    searchEl = side.querySelector('.as-search');
    dlBtn = side.querySelector('[data-p="dl"]');
    selBox = side.querySelector('.as-sel');
    /* #500：滚到接近底部就再追加一批（不重画已有的行 —— 重画会让缩略图闪一下，
       而且上千条每次全重建会把主线程占死）。离底部还剩约 3 行就提前续，他滚起来是连续的。 */
    listBox.addEventListener('scroll', function () {
      if (已画 >= items.filter(passFilter).length) return;             // 已经全画出了
      /* 离底部还剩约 3 行就提前续，他滚起来是连续的，不会"到底停一下再冒一批" */
      if (listBox.scrollTop + listBox.clientHeight < listBox.scrollHeight - 240) return;
      续一批();
    });
    segBox.addEventListener('click', function (e) {
      var b = e.target.closest('[data-f]');
      if (!b) return;
      filter = b.getAttribute('data-f');
      已画 = MAX_ROWS;          /* 换一栏：从一批重新开始画（不然带着上一栏滚出来的几千条） */
      render(true);
    });
    searchEl.addEventListener('input', function () {
      query = searchEl.value; 已画 = MAX_ROWS; render(true);
    });
    side.addEventListener('click', onClick);
    side.addEventListener('dblclick', onDbl);
    side.addEventListener('contextmenu', onCtx);
    side.addEventListener('pointerdown', function (e) { e.stopPropagation(); });

    /* 默认收着（用户 2026-10-17）：只有他自己点开展开过（存了 '1'）才记着是开的 */
    var open = false;
    try { open = localStorage.getItem(OPEN_KEY) === '1'; } catch (e) { void e; }
    root().classList.toggle('asset-closed', !open);

    var mr = AC.mediaReady;
    AC.mediaReady = function () { if (mr) mr(); schedule(); };
    render(true);
  }

  AC.Assets = {
    init: init,
    toggle: toggle,
    refresh: function (force) { if (app) render(force); },
    /** #500：滚到底那一下走的就是这一个口子，自测也问它（同一把尺，不另开一条测试专用路） */
    续一批: function () { return app ? 续一批() : false; },
    /** 自测用：当前列出来的条目（含被筛掉的）、勾了几条、这一栏分了几组 */
    debug: function () {
      var all = collect(), list = all.filter(passFilter), secs = {};
      list.forEach(function (it) { secs[it.kind + '|' + it.made] = (secs[it.kind + '|' + it.made] || 0) + 1; });
      /* #500：分批画到哪、DOM 里实际几行、这一批还缺几张画面 —— 判据要能问出这三样，
         不然"滚到底自动续"这种改动只能靠人肉滚（他 11-15 报的就是人肉滚出来的） */
      var 缺 = 0;
      shown.forEach(function (it) { if (it && it.ref && !AC.thumbUrl(it.ref)) 缺++; });
      return { all: all, shown: list, open: isOpen(), picked: Object.keys(picked).length, sections: secs,
        已画: 已画, 一批: MAX_ROWS,
        画出行数: listBox ? listBox.querySelectorAll('.as-row').length : 0, 缺画面: 缺 };
    }
  };
})(window.AC = window.AC || {});
