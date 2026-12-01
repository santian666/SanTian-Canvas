(function (AC) {
  'use strict';

  /* 账号池：常驻画布左侧的侧栏。按平台分页签（豆包 / DOLA / GPT / Muse），只管网页账号。
     接口账号（填地址 + 密钥那几家）不在这里列 —— 全在「设置 · 模型API」那一屏看和改。
     点网页账号会在侧栏右边滑出「登录窗口」抽屉，桌面版用独立 partition 保存各自登录态。 */

  var app, side, drawer, tabBtn;
  var editing = null;
  var renaming = null;          // 正在重命名的那张卡（一次只一张）
  var menu = null;              // 右键点开了「重命名 / 删除」的那张卡（用户 2026-10-19：这两颗右键才露出来）
  var mountedFor = null;        // 抽屉里此刻挂着哪个账号的页面（同一个就别重挂，重挂 = 网页重新加载）
  var tab = 'doubao';
  var selected = null;
  var drawerOpen = false;
  var capturing = false;
  var captureStartInfo = null;   /* 开始那一刻挂上了哪一扇（停止那份文件里对照用，见 toggleCapture） */
  var captureAccountId = null;   /* 这一趟抓取记在哪一格（停止要报回同一个 id：抓包按账号一格） */
  var museProbing = false;       /* Muse 并行探针在跑（那一趟要独占 Muse 页，按钮先按住不许再点） */

  /* 分类照参考图：豆包 / DOLA / GPT / Muse。原来还有第五颗「API」放接口账号，用户 2026-10-16 圈掉了 */
  var TABS = [
    { id: 'doubao', label: '豆包', providers: ['doubao'] },
    { id: 'dola', label: 'DOLA', providers: ['dola'] },
    { id: 'gpt', label: 'GPT', providers: ['gpt'] },
    { id: 'muse', label: 'Muse', providers: ['muse'] }
  ];

  function tabOf(id) {
    for (var i = 0; i < TABS.length; i++) if (TABS[i].id === id) return TABS[i];
    return TABS[0];
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function blank(provider) {
    var p = AC.ai.PROVIDERS[provider || 'doubao'];
    return {
      /* 网页账号一进来就带好名字（豆包-01、Muse-01…，用户 2026-10-31 点名：在哪个页签加就叫哪个平台名）；
         接口账号的名字在「设置 · 模型API」那张卡上改。
         接口账号不预设任何一家的地址 —— 地址是用户自己填的那一个。 */
      name: p.web ? AC.Accounts.nextName(provider) : '',
      provider: provider || 'doubao', base: '', apiKey: '', model: '', videoModel: '',
      bases: [], enabled: true, autoNoWm: true, status: '未测试', note: '',
      loginUrl: p.login || 'https://www.doubao.com/', cookie: ''
    };
  }

  /** 接口账号（方舟 / OpenAI 兼容）不住在这份抽屉里：它们的密钥 / 地址 / 模型全在「设置 · 模型API」那张卡上改 */
  function isApi(a) {
    return !!(a && !(AC.ai.PROVIDERS[a.provider] || {}).web);
  }

  function openApiCard(id) {
    closeDrawer();
    AC.Settings.show('api', id);
  }

  /** 从外面（顶栏 / 生成面板那颗账号钮）进抽屉：接口账号没有抽屉可开，把它带到设置那张卡上 */
  function openFor(a) {
    if (!a) { selected = null; editing = blank('doubao'); return openDrawer(); }
    if (isApi(a)) return void openApiCard(a.id);
    /* 页签跟着这张卡走（用户 2026-11-03 点名：按 W 跳到了 Muse 那条对话，可上面那颗页签还亮在「豆包」）：
       这一账号属于哪家，列表就翻到哪家那一页 —— 不然挂着的是别人的页，卡却在另一排里，看不也看不见。
       点页签那颗本来就会 `killFrame()`，这一手走的是同一句（那一扇页在自己那一格里，不搬、不重载）。 */
    if (!inTab(a)) 亮那一家(a);
    selected = a.id; editing = null; killFrame(); openDrawer();
  }

  function inTab(a) {
    return tabOf(tab).providers.indexOf(a.provider) >= 0;
  }
  /** 把这一账号那一家翻成当前页签：不这么办的话，挂着的是 Muse 那一页、上面还亮着「豆包」，
      而他选中那张卡干脆不在列表里（列表按页签筛）—— 按 W / 发单挂页都该跟着走（用户 2026-11-03 点名）。 */
  function 亮那一家(a) {
    if (!a) return;
    for (var i = 0; i < TABS.length; i++) {
      if (TABS[i].providers.indexOf(a.provider) >= 0) { tab = TABS[i].id; return; }
    }
  }
  function inPlatform(a, id) { return tabOf(id).providers.indexOf(a.provider) >= 0; }

  /* ---------------- 构建 ---------------- */

  function build() {
    app = window.app;
    var root = document.getElementById('app');

    side = document.createElement('aside');
    side.id = 'accpool';
    /* 「＋ 添加」挪到标题旁边（用户 2026-10-19 点名）；导入 / 导出 CK 仍在最底下那排 */
    side.innerHTML =
      '<div class="pp-head"><h3>账号管理器</h3><button class="pp-add" data-p="add" title="新建一个账号，建好直接把登录页面挂出来">＋ 添加</button>' +
      '<button class="pp-collapse" data-p="hide" title="收起侧栏">«</button></div>' +
      '<div class="pp-tabs"></div>' +
      '<div class="pp-list"></div>' +
      '<div class="pp-foot"><div class="pp-count"></div>' +
      '<div class="pp-acts">' +
      '<button class="iconbtn" data-p="import">导入CK</button>' +
      '<button class="iconbtn" data-p="export">导出CK</button>' +
      '</div></div>';

    drawer = document.createElement('div');
    drawer.id = 'accdrawer';

    tabBtn = document.createElement('button');
    tabBtn.id = 'poolTab';
    tabBtn.setAttribute('data-p', 'show');
    tabBtn.textContent = '账号管理器';
    tabBtn.title = '展开账号管理器';

    root.appendChild(side);
    root.appendChild(drawer);
    root.appendChild(tabBtn);

    [side, drawer, tabBtn].forEach(function (n) {
      n.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
      n.addEventListener('click', onClick);
      n.addEventListener('input', onField);
      n.addEventListener('change', onField);
    });
    /* 重命名那一格：Enter 交、Esc 撤；移开焦点（点了别处）当成交给 */
    side.addEventListener('keydown', onRenameKey);
    side.addEventListener('focusout', function (e) {
      if (renaming && e.target && e.target.dataset && e.target.dataset.p === 'rename-in') commitRename(true);
    });
    /* 右键一张卡 = 把「重命名 / 删除」那两颗露出来（左键点卡片是开合豆包页面，两件事不抢） */
    side.addEventListener('contextmenu', function (e) {
      var card = e.target.closest('.pp-card');
      e.preventDefault();
      e.stopPropagation();
      if (!card) return;
      menu = card.getAttribute('data-id');
      render();
    });
    /* 鼠标移到哪张账号卡上，就提前把那一扇豆包页在屏幕外挂起来：他移过去到点下去通常隔着一两秒，
       够冷加载跑完一大半；已经挂着的自会短路（guests 里有就不重建）。 */
    side.addEventListener('mouseover', function (e) {
      var card = e.target.closest && e.target.closest('.pp-card[data-id]');
      if (!card) return;
      prewarmOne(AC.Accounts.byId(card.getAttribute('data-id')));
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && menu) { menu = null; render(); }
    });
    drawer.addEventListener('wheel', function (e) { e.stopPropagation(); }, { passive: true });
  }

  function onField(e) {
    var t = e.target;
    if (!t.dataset || !t.dataset.f) return;
    if (t.dataset.f === 'provider') {
      var p = AC.ai.PROVIDERS[t.value];
      var login = drawer.querySelector('[data-f="loginUrl"]');
      if (login) login.value = p.login || '';
      render();
    }
  }

  function onClick(e) {
    var t = e.target.closest('[data-p]');
    /* 点到没有动作的地方（栏子空白、标题、页签缝里）：把右键露出来的那两颗收回去 */
    if (!t) { if (menu) { menu = null; render(); } return; }
    var a = t.getAttribute('data-p'), id = t.getAttribute('data-id');
    switch (a) {
      case 'hide': return collapse(true);
      case 'show': return collapse(false);
      case 'tab': tab = t.getAttribute('data-v'); killFrame(); return render();
      /* 切表单前必须先卸掉登录窗口：Electron 的 webview 从 DOM 摘掉后，
         残留的 guest 偶尔还会盖在表单上吃掉点击（就是"名称点不动"那个现象） */
      case 'add': {
        killFrame();
        var prov = tabOf(tab).providers[0];
        /* 不弹表单：按序号直接建好 + 挂出登录页。这一排页签里只有网页账号了
           （接口账号那颗「API」分类按用户 2026-10-16 去掉了，要加服务商去「设置 · 模型API」） */
        selected = AC.Accounts.add(blank(prov)).id;
        AC.Accounts.setActive(selected);
        editing = null;
        return openDrawer();
      }
      case 'edit': {
        var acc0 = AC.Accounts.byId(id);
        if (isApi(acc0)) return openApiCard(id);
        killFrame(); editing = JSON.parse(JSON.stringify(acc0)); return openDrawer();
      }
      /* 左键点卡片里任何地方：选它 + 用它生成 + 开 / 合它那一页（再点一下就收起来） */
      case 'pick': {
        var acc1 = AC.Accounts.byId(id);
        if (!acc1) return;
        var wasOpen = drawerOpen && selected === id && !editing;
        menu = null;
        selected = id; editing = null; renaming = null;
        AC.Accounts.setActive(id);
        if (isApi(acc1)) { closeDrawer(); render(); return void openApiCard(id); }
        if (wasOpen) closeDrawer(); else { killFrame(); openDrawer(); }
        return render();
      }
      case 'rename': return startRename(id);
      case 'toggle': {
        var acc = AC.Accounts.byId(id);
        AC.Accounts.update(id, { enabled: acc.enabled === false });
        return render();
      }
      case 'del':
        if (!confirm('删除这个账号？')) return;
        dropGuest(id);
        delete pageOut[id]; delete pageRaw[id]; delete wmLast[id];
        if (window.desktop && window.desktop.clearAccountCookies) {
          Promise.resolve(window.desktop.clearAccountCookies(id)).catch(function () { void 0; });
        }
        AC.Accounts.remove(id);
        if (selected === id) { selected = null; mountedFor = null; }
        if (renaming === id) renaming = null;
        if (editing && editing.id === id) editing = null;
        if (!selected && !editing) closeDrawer();
        return render();
      case 'save': return saveForm();
      case 'cancel': editing = null; return closeDrawer();
      case 'closeDrawer': return closeDrawer();
      case 'reload': return reloadFrame();
      case 'clearauth': return clearAuthAndReload();
      case 'popup': {
        var v = AC.Accounts.byId(selected);
        window.open((v && v.loginUrl) || 'https://www.doubao.com/', '_blank');
        return;
      }
      case 'export': return doExport();
      case 'import': return doImport();
      case 'dump': return exportStructure();
      case 'museProbe': return runMuseProbe();
      case 'imgurls': return exportImgUrls();
      case 'capture': return toggleCapture();
      case 'nowm': return setNoWm();
    }
  }

  /** 操作豆包自己的「AI 生成水印管理」开关；失败就把现场导出来，别让用户替我描述页面。
      auto = 登录状态翻转时自动核对的那一路（用户正在登录，别拿系统保存框去挡他）：
      那种场合现场只留在内存里（AC.webGen.lastNoWmScene），要文件请到抽屉里手动点一次。 */
  function setNoWm(a, auto) {
    var acc = a || AC.Accounts.byId(selected);
    if (!acc) return Promise.resolve({ ok: false, stage: 'window' });
    if (!auto) app.ui.toast('在豆包页面里找「AI 生成水印管理」…');
    return AC.webGen.setNoWatermark(acc).then(function (r) {
      if (r && r.ok) {
        AC.Accounts.update(acc.id, { wmOff: true, wmAt: new Date().toISOString() });
        app.ui.toast(r.stage === 'already' ? '这个账号本来就是「无水印」档' : '已在后台把豆包的明水印开关关掉（没动你眼前的页面）');
        return r;
      }
      AC.Accounts.update(acc.id, { wmOff: false });
      var why = !r ? '没返回' : ({
        loggedout: '这个账号还没登录，先在那个窗口里登录一次',
        gear: '没找到左下角的设置入口（把豆包窗口停在对话页再试）',
        gen: '进了设置但没看到「内容生成与产物设置」',
        wm: '没看到「AI 生成水印管理」这一项',
        row: '进了水印管理但没看到「生成的图片、视频」这一行',
        switch: '看到这一行，但没找到「确认去除明水印」的开关',
        readback: '点了开关，但档位文字没变成「无水印」',
        stuck: '点了几步没走到目标面板',
        window: '登录窗口没开着', inject: '注入失败', throw: '脚本异常'
      }[r.stage] || r.stage);
      if (r && r.stage === 'gear' && r.cands != null) why += '（试了 ' + r.cands + ' 个候选图标，设置弹窗都没出现）';
      AC.webGen.lastNoWmScene = { at: new Date().toISOString(), account: acc.name, result: r, why: why };
      /* 还没登录 = 本来就该这样，自动那一路连气泡都不弹 */
      if (auto && r && r.stage === 'loggedout') return r;
      if (auto) {
        /* 客户包（#397）里没有那颗按钮，就别指一条他走不通的路 */
        app.ui.toast('顺手核对水印开关没走通：' + why + (AC.calibUi()
          ? '（不打扰你登录；要给我现场就在左边这个账号的抽屉里点一次「设为无水印」）'
          : '（不打扰你登录，下一次发单前会自己再核对一次）'));
        return r;
      }
      app.ui.toast('设不了：' + why + '（现场已放进你的「下载」文件夹：豆包水印开关现场.json，发我）', 1);
      AC.dumpDiag('豆包水印开关现场.json', {
        at: new Date().toISOString(), account: acc.name, result: r
      });
      return r || { ok: false };
    });
  }

  /* ---------------- 展开 / 收起 ---------------- */

  function layout() {
    app.renderer.resize();
    app.ui.updateGrid();
    app.renderer.invalidate();
  }

  function collapse(yes) {
    document.getElementById('app').classList.toggle('pool-closed', yes);
    if (yes) closeDrawer();
    layout();
  }

  function openDrawer() {
    drawerOpen = true;
    drawer.classList.add('on');
    render();
  }

  function closeDrawer() {
    drawerOpen = false;
    editing = null;
    parkFrame();                 // 收起 ≠ 销毁：那一页挪到屏幕外继续活着，生图不能停
    drawer.classList.remove('on');
    paintExp();                  // 页收起来了，卡片那颗得跟着回到「收纳」（不然写着「已展开」页却没了）
  }

  /* ---------------- 增删改 ---------------- */

  function formValues() {
    var out = {};
    Array.prototype.forEach.call(drawer.querySelectorAll('[data-f]'), function (i) {
      out[i.dataset.f] = i.type === 'checkbox' ? i.checked : i.value;
    });
    return out;
  }

  function saveForm() {
    var v = formValues();
    if (!v.name) { app.ui.toast('名称必填', 1); return; }
    var acc = Object.assign({}, editing || blank(v.provider), {
      name: String(v.name).trim(),
      provider: v.provider,
      loginUrl: String(v.loginUrl || '').trim() || 'https://www.doubao.com/',
      cookie: String(v.cookie || '').trim(),
      autoNoWm: v.autoNoWm !== false,
      status: '未测试', note: ''
    });
    var isNew = !(acc.id && AC.Accounts.byId(acc.id));
    if (!isNew) AC.Accounts.update(acc.id, acc);
    else { selected = AC.Accounts.add(acc).id; AC.Accounts.setActive(selected); }
    editing = null;
    var ckStr = String(v.cookie || '').trim();
    var d = AC.desktopApi();
    var applyCk = (ckStr && d && d.setAccountCookies && (AC.ai.PROVIDERS[acc.provider] || {}).web)
      ? Promise.resolve(d.setAccountCookies(acc.id, ckStr, acc.loginUrl, acc.provider)).catch(function () { return null; })
      : Promise.resolve(null);
    applyCk.then(function (ckRes) {
      if (ckRes && ckRes.applied > 0) {
        delete pageOut[acc.id]; delete pageRaw[acc.id]; delete wmLast[acc.id];
        dropGuest(acc.id); mountedFor = null;
        app.ui.toast('账号已保存，并写入 ' + ckRes.applied + ' 条 Cookie');
      } else {
        app.ui.toast('账号已保存');
      }
      if (drawerOpen && selected === acc.id) render(true);
    });
    /* 新建的网页账号直接把登录窗挂出来：省掉"保存 → 再点一次名字"这一步 */
    if (isNew && (AC.ai.PROVIDERS[acc.provider] || {}).web) { render(); return; }
    closeDrawer();
    render();
  }

  function doExport() {
    if (!confirm('导出的文件里包含 API Key 和 Cookie，别发给别人。确定导出？')) return;
    Promise.resolve(AC.Accounts.exportFile()).then(function (r) {
      var n = (r && r.withCookies) || 0;
      app.ui.toast(n ? '已导出账号文件（含 ' + n + ' 个网页账号完整 CK）' : '已导出账号文件');
    });
  }

  function doImport() {
    var input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = function () {
      if (!input.files[0]) return;
      AC.Accounts.importFile(input.files[0]).then(function (r) {
        if (r.error) { app.ui.toast('导入失败：' + r.error, 1); return; }
        var msg = '导入了 ' + r.added + ' 个账号' + (r.cookiesRestored ? '（已还原 ' + r.cookiesRestored + ' 个账号登录 CK）' : '');
        app.ui.toast(msg);
        render();
      });
    };
    input.click();
  }

  /* ---------------- 渲染 ---------------- */

  /* ---------------- 账号卡片（布局照资产管理那一栏：一颗颗卡片、选中描蓝边） ----------------
     一张卡上有的：账号编号 · 名字 · 登录状态：登录/未登录 · 指示灯（点一下切绿灯/暗灯）·
     展开/收纳豆包页面。选中这张卡才浮出两个操作：重命名、删除。
     「设为当前」那颗钮没了 —— 点卡片就是选它 + 用它的账号生成（不然那个能力没地方放）。 */

  /** 编号按平台各数各的：豆包 01、02…，DOLA 自己从 01 数。跟"低风险"勾选、搜索无关，
      所以筛完列表编号不会跳来跳去 */
  function numOf(a) {
    var all = AC.Accounts.list(), n = 0;
    for (var i = 0; i < all.length; i++) {
      if (all[i].provider !== a.provider) continue;
      n++;
      if (all[i].id === a.id) break;
    }
    return (n < 10 ? '0' : '') + n;
  }

  /* 那颗灯只有两个样子，**跟登录状态无关**（用户 2026-10-22 17:1x 明确：绿灯是他自己单独切换的，
     不要跟登录态联动）：绿 = 在用，暗 = 停用（生成时不派它）。登录状态只写在左边那一格字上。 */
  function lampCls(a) {
    return 'pp-lamp' + (a.enabled === false ? ' off' : '');
  }
  function lampTitle(a) {
    return '账号指示灯：绿灯 = 这个账号在用，暗灯 = 停用（生成时不派它）。点一下切换：现在' +
      (a.enabled === false ? '是暗灯' : '是绿灯');
  }

  /** 登录那一档：桌面版问主进程要（每个账号一个独立分区，读它的 cookie 就知道）；
      浏览器里读不到第三方站点的登录态，照实写"未确认"，不猜 */
  function loginText(a) {
    if (a.logged === true) return '登录';
    if (a.logged === false) return '未登录';
    return AC.desktopApi() ? '问一问' : '未确认';
  }

  /* 「这一页到底登录没登录」的**地面真相**在页上：右上角挂着那颗「登录」只有没登录时才有。
     cookie 那套会看走眼 —— 在豆包里退出登录不一定把那几个 cookie 清干净（用户 2026-10-22 01:40：
     卡片写着「登录」、抽屉里那一页却明晃晃一颗「登录」钮）。 */
  /* 一眼扫过去数三样（2026-10-22 他两张截图钉的：03 那一页右上角明晃晃一颗「登录」，卡片却写「登录」）：
     btn=挂着要你去登录的字样（负面凭据）、in=只有登录着才会有的那一排（正面凭据）、box=有没有输入框。
     ⚠ 那一页要是**收着没排版**（抽屉里没展开 / 寄养那一扇量得出零宽），原先"小于 2 像素就跳过"会把整页
     所有钮都跳干净 → 三条凭据全 0 → 退回 cookie → 旧 cookie 说登录就写登录（他撞的就是这一条：
     在豆包里退出登录不一定把那几个 cookie 清干净）。所以没排版时照字面数，并把 laid 带回去。
     ⚠ 「新对话 / 新工作任务」不算正面凭据 —— 没登录那一页也挂着它们（他截图 1 就是那副样子）。 */
  var LOGIN_PROBE = '(function(){function flat(el){var s=String(el.textContent||"").replace(/\\s+/g,"");' +
    'if(!s){s=String(el.getAttribute("aria-label")||el.getAttribute("title")||el.getAttribute("alt")||"").replace(/\\s+/g,"");}' +
    'return s;}' +
    'var NEG=/^(登录|立即登录|手机号登录|扫码登录|验证码登录|注册|免费注册|登录\\/注册|注册\\/登录|登录或注册|登录抖音|登录后查看|请先登录|Login|Signin|Signup)$/i;' +
    'var POS=/^(归档对话|新建对话|我的空间|用量|算力|会员|历史对话|Newchat)$/i;' +
    'var bd=document.body||document.documentElement;' +
    'var laid=!!(bd&&bd.getBoundingClientRect&&bd.getBoundingClientRect().width>2);' +
    'var all=document.querySelectorAll("button,[role=button],a,div,span"),out=0,inn=0,box=0,lab=[];' +
    'for(var i=0;i<all.length;i++){var el=all[i],r=el.getBoundingClientRect();' +
    'if(laid&&(r.width<2||r.height<2))continue;' +
    'var s=flat(el);if(!s||s.length>20)continue;' +
    'if(NEG.test(s)){out++;if(lab.indexOf(s)<0)lab.push(s);}' +
    'else if(POS.test(s))inn++;}' +
    'if(document.querySelector("div.tiptap.ProseMirror,.ProseMirror,[contenteditable=true],textarea"))box++;' +
    /* Muse 那一面登录着才长得出这一枚写词的框（他导的结构里量到的是 `textarea.text-text-primary`，
       占位句「消息」；没登录那一面只有登录表单，没有它）。数看得见的那几枚。 */
    'var muse=0,ms=document.querySelectorAll("textarea.text-text-primary,textarea[placeholder=\\"消息\\"]");' +
    'for(var k=0;k<ms.length;k++){var kr=ms[k].getBoundingClientRect();if(kr.width>2&&kr.height>2)muse++;}' +
    'return {btn:out,in:inn,box:box,muse:muse,laid:laid,字:lab.slice(0,6),url:String(location.href||"")};})()';
  var pageOut = {};        /* 账号 id → { v: 页上有没有那颗「登录」, t: 什么时候量的 } */
  var pageRaw = {};        /* 账号 id → 那一页最近一眼整份回报（{btn,in,box,laid,字,url}），给现场和悬停用 */

  /** 合并判据 —— **页是地面真相**（他 10-22 16:4x 两张截图定的）：
      ① 页上挂着「登录」那颗 → 一律没登录（哪怕那一排正面凭据也在）；
      ② 页上有登录着才会有的那一排 → 登录（cookie 说没登录也不改它，那几个 cookie 名豆包随时可能换）；
      ③ 页问到了、两条凭据都没有（收着没排版那一类）→ 退回 cookie 那一份；
      ④ 压根没问到页（那一扇还没挂起来）→ 也退回 cookie —— 这一格会在他把那页展开后 3 秒内被页改对。
      ⑤ Muse 那一面的正面凭据是它自己那一枚写词框（豆包那两条口径在 muse.ai 上一条都数不到，见下面）。
      ①② 是"看得见的那一页说了算"，③ 只在看不见时才拿 cookie 兜底（以前是 cookie 一家之言，
      他 03 那一格就是这么错的：寄养那一扇没排版 → 数到 0 → 退回旧 cookie → 写着「登录」）。 */
  function loginVerdict(cookieLogged, pageSaysOut, raw) {
    if (pageSaysOut === true) return false;
    if (raw && raw.in > 0) return true;
    /* ⑤ Muse 那一面没有豆包那一排字（它顶栏是「聊天」「邀请」，右栏是会话标题），cookie 那一条又只认
       豆包那几个名（sessionid / sid_tt / n_mvt …，全在 DOUBAO_HOST 下）→ 两边都数不到，那一格就一直
       灰着「未登录」，而他 11-01 13:0x 的截图里那一页明明在对话（他 12:34 那份现场也写着
       「登录」字样 0 处／登录着那一排 0 处／输入框 1 —— 三条一条都没落到豆包的口径上）。
       Muse 登录着才长得出那枚写词的框，所以拿它当正面凭据，但**只认 muse.ai 那一面**（别的页面上
       就算有同名 textarea 也不算，免得把豆包那一页判成 Muse）。 */
    if (raw && raw.muse > 0 && /muse\.ai/i.test(String(raw.url || ''))) return true;
    /* ⑥ 谁都没说话 → **不知道**，回 null，调用那一方就不许动这一格。旧写法在这一句上是
       `return !!cookieLogged`，把"没有数据"当成"没登录"：重开软件后抽屉停在别家那一页、
       这一账号既没页可问也没量过 → 上一轮刚量到的「登录」被这份假兜底改写回「未登录」
       （他 11-01 17:5x 点的第三次就是这个）。 */
    if (cookieLogged == null) return null;
    return !!cookieLogged;
  }

  var probeLog = {};       /* 账号 id → 最近一眼到底怎么回的（他报"状态不对"时不用猜，这份说得清） */
  function probeWhy(id) { return probeLog[id] || '没问过页'; }

  /** 问那一页一句"你那儿挂着什么字样"。返回 true=没登录 / false=登录着 / null=问不到。
      5 秒内不重复问（watchLogin 每 3 秒一轮，这一眼要扫整页 DOM）。
      ⚠ 同一个账号可能同时活着**两扇**页（抽屉里那一扇 + 屏幕外寄养那一扇），而 pageOf 先给的是寄养那扇 ——
      它要是没排版，量出来全是零，旧写法就什么都数不到（他 03 那一格错的正是这个）。
      所以这里两扇都问，**谁看得见用谁的**（laid 为真，或数到了凭据）。 */
  function pagesOf(id) {
    var el = guests[id];
    /* 一个账号只有一扇（那一扇待在自己那一格里，抽屉/寄养只是位置），按分区再验一遍：
       账本错位时不能把别人那一扇当成本账号的页 */
    return (el && isPageOf(el, id) ? [el] : []).filter(function (e) { return typeof e.executeJavaScript === 'function'; });
  }
  function askPage(el) {
    /* ⚠ executeJavaScript **会同步抛错**：那一扇还没附进 DOM / 还没 dom-ready 时 webview 直接 throw
       （自测里就是这么炸的）。没包起来 = 整次刷新连带抛错，那一格就永远停在旧答案上。 */
    var ask;
    try { ask = el.executeJavaScript(LOGIN_PROBE, true); } catch (e) {
      return Promise.resolve({ err: '那一页还没附好：' + String((e && e.message) || e).slice(0, 50) });
    }
    return Promise.resolve(ask).then(function (r) {
      return (r && typeof r.btn === 'number') ? r : { err: '页没照口径回' };
    }, function (e) { return { err: '问页抛错：' + String((e && e.message) || e).slice(0, 50) }; });
  }
  /* 一条凭据都没数到（负面 0／正面 0／输入框 0／Muse 写词框 0）= **这一页此刻根本没在给我们看东西**：
     收纳掉的空页、导航到一半的页、about:blank 都是这个形状。这种一眼不能当答案 ——
     旧写法照实缓存 5 秒，判据于是退回 cookie，而 cookie 那一条是豆包专用的（只查 DOUBAO_HOST 下
     豆包那几个名），对 Muse 永远 false → 他把抽屉从 Muse-01 切去 Muse-03，Muse-01 那一格就从
     「登录」翻回「未登录」（11-01 16:3x 点的就是这个）。数不到就当没问到，那一格留着上一眼量到的答案。 */
  function blankProbe(r) {
    if (!r || typeof r.btn !== 'number') return true;
    return !(r.btn || r.in || r.box || r.muse);
  }
  function probePage(a) {
    var d = Date.now(), hit = pageOut[a.id];
    if (hit && d - hit.t < 5000) return Promise.resolve(hit.v);
    var els = pagesOf(a.id);
    if (!els.length) { probeLog[a.id] = '没现成的页可问'; return Promise.resolve(null); }
    return els.reduce(function (p, el) {
      return p.then(function (got) {
        if (got && !blankProbe(got)) return got;
        return askPage(el).then(function (r) { return r.err ? (got || null) : r; });
      });
    }, Promise.resolve(null)).then(function (r) {
      if (!r) { probeLog[a.id] = els.length + ' 扇页都没照口径回（都还没挂好）'; return null; }
      if (blankProbe(r)) {
        probeLog[a.id] = '那一页什么都没数到（空页 / 还没加载完），这一格留着上一眼量到的答案';
        return null;
      }
      var v = r.btn > 0;
      pageRaw[a.id] = r;
      probeLog[a.id] = (r.laid ? '' : '那一页收着没排版，按字面数 ｜') +
        '「登录」字样 ' + r.btn + ' 处' + (r.字 && r.字.length ? '（' + r.字.join('/') + '）' : '') +
        ' ／登录着那一排 ' + r.in + ' 处 ／输入框 ' + r.box +
        ' ／Muse 写词框 ' + (r.muse == null ? '没数' : r.muse);
      pageOut[a.id] = { v: v, t: d };
      return v;
    });
  }

  /** 只改那一格的「登录 / 未登录」，不重画整列 —— 抽屉开着时重画会把那一页刷掉，
      可登录状态恰恰是抽屉开着时最需要当场说对的（他这次就是看着那一页报的）。 */
  function paintLogin(a) {
    var card = side && side.querySelector('.pp-card[data-id="' + a.id + '"]');
    var b = card && card.querySelector('.pp-login b');
    if (!b) return;
    b.className = a.logged === true ? 'in' : a.logged === false ? 'out' : 'unk';
    b.textContent = loginText(a);
    b.title = '这一格是怎么判出来的：' + probeWhy(a.id);
  }

  /* 一张卡的手势（用户 2026-10-19 那张标注图）：
       左键点卡片里任何地方 = 开 / 合这个账号的豆包页面（顺带选上它、用它生成）；
       右键那张卡 = 把「重命名 / 删除」那两颗露出来（平时藏着）；
       展开 / 收纳和指示灯同一行（用户 2026-10-19 第二轮：这两颗要"保持一个水平"），都在「登录状态」那一行右边。 */
  /* 那颗写的是**当前状态**（用户 2026-11-02 点名：页明明开着，钮上却写着「收纳」）：
     抽屉开着、挂着的就是这一张 = 「已展开」，其余都写「收纳」。四个页签共用这一张卡，一处判全家一致。 */
  function expOn(id) { return drawerOpen && selected === id; }
  function expLabel(on) { return on ? '已展开' : '收纳'; }
  function paintExp() {
    if (!side) return;
    Array.prototype.forEach.call(side.querySelectorAll('.pp-card'), function (c) {
      var b = c.querySelector('.pp-exp');
      if (!b) return;
      var on = expOn(c.dataset.id);
      b.classList.toggle('on', on);
      b.textContent = expLabel(on);
    });
  }
  function cardFor(a) {
    var on = expOn(a.id);
    var cur = AC.Accounts.load().activeId === a.id;
    var nm = renaming === a.id
      ? '<input class="pp-inp" data-p="rename-in" value="' + esc(AC.Accounts.title(a)) + '" spellcheck="false">'
      : '<div class="pp-nmrow"><span class="pp-nm" title="' + esc(AC.Accounts.title(a)) + '">' +
        esc(AC.Accounts.title(a)) + '</span>' + (cur ? '<span class="pp-cur">当前使用</span>' : '') + '</div>';
    return '<div class="pp-card' + (selected === a.id ? ' sel' : '') + (menu === a.id ? ' menu' : '') +
      '" data-p="pick" data-id="' + a.id + '" title="点一下展开 / 收纳这个账号的' +
      ((AC.ai.PROVIDERS[a.provider] || {}).label || '豆包') + '页面 · 右键出「重命名 / 删除」">' +
      '<div class="pp-no">' + numOf(a) + '</div>' +
      '<div class="pp-body">' + nm +
      '<div class="pp-login">登录状态：<b class="' + (a.logged === true ? 'in' : a.logged === false ? 'out' : 'unk') +
      '" title="这一格是怎么判出来的：' + esc(probeWhy(a.id)) + '">' +
      loginText(a) + '</b>' +
      '<button class="pp-exp' + (on ? ' on' : '') + '">' + expLabel(on) + '</button>' +
      '<button class="' + lampCls(a) + '" data-p="toggle" data-id="' + a.id + '" title="' + esc(lampTitle(a)) + '"></button>' +
      '</div>' +
      '<div class="pp-ops">' +
      '<button class="pp-mini" data-p="rename" data-id="' + a.id + '">重命名</button>' +
      '<button class="pp-mini danger" data-p="del" data-id="' + a.id + '">删除</button>' +
      '</div></div></div>';
  }

  /* 重命名：点「重命名」把名字那一行换成输入框，Enter / 移开焦点交，Esc 撤。
     走 update 而不是整条覆盖 —— 只动 name 这一个字段。 */
  function startRename(id) {
    renaming = id;
    render();
    var el = side.querySelector('[data-p="rename-in"]');
    if (el) { el.focus(); el.select(); }
  }

  function commitRename(yes) {
    var id = renaming, el = side.querySelector('[data-p="rename-in"]');
    renaming = null;
    var a = AC.Accounts.byId(id);
    if (yes && el && a) {
      var v = String(el.value || '').trim();
      if (!v) app.ui.toast('名字不能空着，已经是原来那个', 1);
      else if (v !== AC.Accounts.title(a)) { AC.Accounts.update(id, { name: v }); app.ui.toast('名字改成「' + v + '」'); }
    }
    render();
  }

  function onRenameKey(e) {
    if (!renaming) return;
    var t = e.target;
    if (!t.dataset || t.dataset.p !== 'rename-in') return;
    if (e.key === 'Enter') { e.preventDefault(); commitRename(true); }
    else if (e.key === 'Escape') { e.preventDefault(); commitRename(false); }
  }

  /* 登录态是异步问主进程要的：一次渲染排一队，问完一条重画一次（不并发，免得六个账号
     同时去读各自的分区把界面卡住）。已经知道答案的不再问，除非点「展开」重新挂页面。 */
  var loginQueue = 0;
  function pollLogins() {
    var d = AC.desktopApi();
    if (!d || !d.accountLoggedIn || loginQueue) return;
    var wait = AC.Accounts.list().filter(function (a) {
      return !isApi(a) && a.logged === undefined && inTab(a);
    });
    if (!wait.length) return;
    loginQueue = 1;
    var step = function (i) {
      if (i >= wait.length) { loginQueue = 0; return; }
      var a = wait[i];
      /* 走 refreshLogin：它自己会"先问页、再问 cookie"，并把那一格改对（以前这里只问 cookie） */
      Promise.resolve(refreshLogin(a)).then(function () { /* 答案已落库 */ }, function () { /* 问不到就留着"问一问"，别把它写成未登录 */ }).then(function () {
        /* 他正在某一格里打字就别重画：那会把已经敲进去的字抹掉。这一格的答案已经落库，下次渲染自然显出来 */
        if (!renaming) render();
        step(i + 1);
      });
    };
    step(0);
  }

  /* 这份表单只管网页账号（豆包 / DOLA / GPT / Muse）：接口账号那一页表单按用户 2026-10-16 的要求删了，
     名字 / 密钥 / 地址 / 模型都在「设置 · 模型API」那张卡上改，一份数据只留一处能改。 */
  function formHtml() {
    var e = editing || blank('doubao');
    var opts = Object.keys(AC.ai.PROVIDERS).filter(function (k) {
      return AC.ai.PROVIDERS[k].web;
    }).map(function (k) {
      return '<option value="' + k + '"' + (k === e.provider ? ' selected' : '') + '>' + esc(AC.ai.PROVIDERS[k].label) + '</option>';
    }).join('');
    return '<div class="pp-form">' +
      '<div class="dw-head"><span>' + (e.id ? '编辑账号' : '新增账号') + '</span>' +
      '<span class="dw-acts"><button class="iconbtn" data-p="cancel">取消</button>' +
      '<button class="iconbtn primary" data-p="save">保存</button></span></div>' +
      '<div class="pp-formbody"><div class="pp-grid">' +
      '<label>名称<input data-f="name" value="' + esc(e.name) + '" placeholder="网页账号自动按序号排：01、02…"></label>' +
      '<label>类型<select data-f="provider">' + opts + '</select></label>' +
      '<label class="wide">登录地址<input data-f="loginUrl" value="' + esc(e.loginUrl) + '"></label>' +
      '<label class="wide">Cookie（可选，桌面版登录后会自动写入）<textarea data-f="cookie" rows="5" placeholder="也可以留空，登录后由我读取">' + esc(e.cookie) + '</textarea></label>' +
      '<p class="pp-dim wide">出图 / 出视频按节点面板上的下拉走。<b>每一单开头先点豆包的「新对话」</b>（一个节点一条对话）。<b>图片、视频都不切豆包的模式</b>，就在刚建好的那条对话里写词、粘参考图、发送；面板上选的模型、比例、几张 / 几秒由提示词末尾自动补的那一句话告诉它（换成 API生成 就不补，这些值随请求体下单）。<b>视频</b>要它确认时：设置 · 默认设置里那颗「确认生成视频」决定是你自己在豆包里回一句，还是我们替你回「确认生成视频」并发送。</p>' +
      '<label class="chk"><input data-f="autoNoWm" type="checkbox"' + (e.autoNoWm === false ? '' : ' checked') +
      '> 生成前自动把豆包的「AI 生成水印管理」设为无水印（豆包自己给的开关；关掉后出图和出视频回传的都是不带标识的那版）</label>' +
      '</div>' +
      '<p class="pp-tip">网页账号：点一下卡片就挂出它的登录窗口（右边那颗写着「收纳」= 这一页还没挂出来，写着「已展开」= 正挂着），登录态按账号独立保存（仅桌面版）。<b>豆包已接通自动出图</b>——选中图片节点写描述点发送就会用它；<b>Muse 也接通了图片和视频</b>——把面板那颗渠道切成「Muse生成」点发送（图片 / 视频 / 文本三种卡都算，卡片写着「收纳」也照样发：交单那一下软件自己把那一页挂出来，字送过去之后收回去）。DOLA / GPT 还没标定。</p>' +
      '</div></div>';
  }

  function viewHtml() {
    var a = AC.Accounts.byId(selected);
    if (!a) return '';
    var p = AC.ai.PROVIDERS[a.provider];
    /* 客户包（#397）：头部那一排标定入口和下面那句标定说明整块不给，只留 刷新 / 关闭；
       测试包（这台机器上有 tests/）照旧一个不少。 */
    var cal = AC.calibUi();
    return '<div class="dw-head"><span>' + esc(p.label) + ' - ' + esc(a.name) + '</span>' +
      '<span class="dw-acts">' +
      (cal ?
      '<button class="iconbtn" data-p="nowm" title="点豆包自己的「AI 生成水印管理」开关，把生成的图片/视频设为不带标识' +
      (a.wmOff ? '（上次已确认：无水印）' : '') + '">' + (a.wmOff ? '水印：无' : '设为无水印') + '</button>' +
      '<button class="iconbtn" data-p="edit" data-id="' + a.id + '" title="改名 / 改登录地址">编辑</button>' +
      '<button class="iconbtn" data-p="dump" title="导出页面的输入框/按钮/图片结构，给我写选择器用">导出页面结构</button>' +
      (a.provider === 'muse'
        ? '<button class="iconbtn" data-p="museProbe" title="验 Muse 切走以后还会不会继续生成、切回来能不能认出成果；会真的提交 2 句测试提示词（可能占 2 次额度），约 3~5 分钟">并行探针</button>'
        : '') +
      '<button class="iconbtn" data-p="imgurls" title="导出最近一次生成的图片地址版本 + 抓到的豆包服务端返回，用来挑没水印的那版">结果图地址</button>' +
      '<button class="iconbtn' + (capturing ? ' rec' : '') + '" data-p="capture" title="录下这个窗口发的请求，用于找出图接口">' +
      (capturing ? '停止并导出' : '开始抓取') + '</button>'
      : '') +
      '<button class="iconbtn" data-p="clearauth" title="清除该账号网页 Cookie 与缓存并重新打开登录页">重置登录</button>' +
      '<button class="iconbtn" data-p="reload">刷新</button>' +
      '<button class="iconbtn" data-p="closeDrawer">关闭</button></span></div>' +
      (cal ? '<div class="dw-note">' + (window.desktop
        ? '<b>先在这个窗口登录一次</b>（每个账号独立分区）。标定：导出页面结构 → 开始抓取 → 生成一张图 → 停止并导出。'
        : '浏览器里这块只能显示网页，读不到它的登录状态；要真正用它出图得用桌面版。') + '</div>' : '') +
      '<div class="dw-frame" id="ppframe"></div>';
  }

  function killFrame() {
    stopWmWatch();
    /* 换账号不再销毁上一扇：挪去寄养（parkFrame 自己按 mountedFor 记账，最多留三扇）。
       以前这里 `if (parkedFor !== selected) dropParked()` 就是"每次切账号都要重新加载豆包"的根子 ——
       敢留是因为主进程现在按渲染进程报上来的号认页面（reportMounted → desktop:reportGuest），
       不会把别人那扇当成当前账号。 */
    parkFrame();
    var box = drawer && drawer.querySelector('#ppframe');
    if (box) box.innerHTML = '';
    if (sizeWatcher) { sizeWatcher.disconnect(); sizeWatcher = null; }
  }

  /* ---------------- 收起时把那一页"寄养"到屏幕外，别销毁 ----------------
     用户 2026-10-20 要的是：登录着、选中着，收起豆包页面也能继续生图。
     以前收起 = `killFrame()` 把 webview 从 DOM 摘掉 = 页面销毁，所以 genPanel 只能
     "要生图就顺手把抽屉展开"（src/ui/genPanel.js:1346、1505）。
     ⚠ 光挪到屏幕外不够 —— 实测那样 Chromium 把这个 guest 当后台页钳到 1 秒一档
     （它自己的 setInterval 两秒只跳 2 次，看得见时跳 101 次），豆包页面根本不动、图永远回不来。
     建 webview 时带上 `webpreferences="backgroundThrottling=false"` 才顶得住（同一量法实测 100 次）。
     搬回来用的是**同一个元素**，所以页面不重新加载、对话还在原地。 */
  var PARK_ID = 'pp-park', PARK_W = 1280, PARK_H = 900, PARK_MAX = 3;
  /* 留最近用过的三扇：切账号 = 把原来那扇搬回来，不重新加载（用户 2026-10-21 要的"立马出画面"）。
     ⚠ 多扇同时活着，主进程必须按渲染进程报上来的窗口号认页面（reportMounted → desktop:reportGuest），
     否则"第一个是豆包域名的算"会把**寄养那扇**当成当前账号用（上一轮就是这条测出 1280×900 假尺寸）。
     寄养时不再把尺寸改成 1280×900：那会让寄养页和挂载页尺寸不一致，认错了也看不出来 ——
     现在两扇尺寸一样，页面搬回来也不重新排版（豆包那套选择器在开/合两种状态下看到的是同一个视口）。 */
  /* 寄养表：账号 id → 那一扇还活着的页面。以前只留一份，换账号就必须把别人那扇真销毁、
     再从零加载一遍豆包（他 2026-10-21 报的"每次切账号都要等几秒"）。现在留最近用过的三扇：
     图片卡用账号 A、视频卡用账号 B 这种来回切，第二次起就是**把原来那扇搬回来**，不重新加载。
     ⚠ 多扇同时活着，注入/抓包就不能再"第一个是豆包域名的算" —— 每扇挂上时把它的
     webContentsId 报给主进程（reportMounted → desktop:reportGuest），主进程按那个号找。 */
  var guests = {}, guestOrder = [];
  var parkedFor = null;              /* 最近一次寄养的是谁的页（mountedAccount 兜底用） */
  var lastJump = null;               /* 上一次"跟着卡片换对话"的结果（AC.Pool.chatJumpInfo 读它） */

  /** 每一扇页**自己那一格**：建一次、挂在 body 上、永远不搬。
      为什么不能再搬：`appendChild` 到别的父节点 = 从 DOM 里摘下来再挂上去，Electron 会把那一扇的
      网页进程**换掉**、页面**重新加载**（2026-11-03 12:03 自测实测：guest 号 62 → 64、页里写的变量没了）。
      重新加载 = 正在等图那一单下一枪就「没找到网页窗口」，卡片上看着像"生成被取消了"
      （他 11-03 11:58 那份现场：新对话点成了（等了 1458 毫秒），他切到账号 B，紧接着 stage=window）。
      所以"显示 / 寄养"改成只改这一格的 CSS 位置：贴到抽屉那块 = 看得见、拿得到焦点；
      挪回屏幕外 = 寄养，元素一直在，页里的单子和抓包也一直在。 */
  var hosts = {};
  function placePark(h) {
    if (!h) return;
    h.classList.remove('pp-show');
    h.style.left = '-24000px'; h.style.top = '0px';
    h.style.width = PARK_W + 'px'; h.style.height = PARK_H + 'px';
  }
  function pageHost(id) {
    var h = hosts[id];
    if (h && h.parentNode) return h;
    h = document.createElement('div');
    h.className = 'pp-page';
    h.setAttribute('data-page', String(id));
    /* ⚠ 必须挂在 `#app` 里面，不能挂 `document.body`：`#app` 是 `position: fixed`，
       自己就是一层独立的堆叠上下文，挂在 body 上的这一格（z-index 65）会盖住**整个 #app**，
       包括里面那颗 z-index 140 的气泡、设置页、右键菜单、面板弹层（他 2026-11-03 那份截图就是
       气泡被 Muse 那一页吃掉半句）。挂进 #app 里，这一格跟抽屉/气泡同一层比大小：65 压过抽屉(64)、
       被气泡(140)压过 —— 跟改之前"页在 #ppframe 里"的相对次序一模一样。
       这一格是 `position: fixed` + 自己量盒子坐标定位，#app 没有 transform，所以贴的位置不受父节点影响。 */
    (document.getElementById('app') || document.body).appendChild(h);
    hosts[id] = h;
    placePark(h);
    return h;
  }
  /** 把这一格贴到抽屉那个盒子的位置和尺寸上。盒子还没排版（量出零宽零高）就回 false， caller 下一拍再贴。 */
  function placeShow(h, box) {
    if (!h || !box) return false;
    var r = box.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    h.classList.add('pp-show');
    h.style.left = Math.round(r.left) + 'px'; h.style.top = Math.round(r.top) + 'px';
    h.style.width = Math.round(r.width) + 'px'; h.style.height = Math.round(r.height) + 'px';
    return true;
  }
  function showing(id) { var h = hosts[id]; return !!(h && h.classList.contains('pp-show')); }

  function dropGuest(id) {
    var h = hosts[id];
    if (h && h.parentNode) h.parentNode.removeChild(h);
    delete hosts[id];
    var el = guests[id];
    if (el && el.parentNode) el.parentNode.removeChild(el);
    delete guests[id];
    var i = guestOrder.indexOf(id);
    if (i >= 0) guestOrder.splice(i, 1);
  }
  /** 不传 id = 全清（账号被删了 / 抽屉整个不要了）；传 id 只清那一扇 */
  function dropParked(id) {
    if (id != null) { dropGuest(id); return; }
    Object.keys(guests).forEach(dropGuest);
    parkedFor = null;
  }
  function keepGuest(id) {
    var i = guestOrder.indexOf(id);
    if (i >= 0) guestOrder.splice(i, 1);
    guestOrder.unshift(id);
    /* 上限只挤"此刻没单子在飞"的那几扇。宁可这一刻多留一扇页，也不能把正在等豆包回图的那一扇拆掉 ——
       拆掉的代价不是"慢一点"，是那一单直接死在「没找到网页窗口」上（用户 2026-11-02 20:40 那份现场）。 */
    while (guestOrder.length > PARK_MAX) {
      var 尾 = guestOrder[guestOrder.length - 1];
      if (pageBusy(尾)) break;
      dropGuest(尾);
    }
  }
  /** 把这一扇的号报给主进程：注入、抓包、跳对话都只认这一扇（多扇同时活着时必须认死号）。
      一起报的还有它的 partition（`persist:doubao-<账号 id>`）—— 这一扇还没加载出豆包域名时，
      主进程拿它兜底：宁可回"没找到网页窗口"，也绝不能退成"随便一扇豆包页"（那等于把这一单发到别人账号上）。 */
  function reportMounted(el) {
    var d = window.desktop;
    if (!el || !d || !d.reportGuest) return 0;
    var 号 = guestIdOf(el);
    /* 号读不出来（这一扇元素里根本没跑着网页）也要报一句，但**号给 0、分区照报**：
       主进程于是只认同一个分区的那一扇，认不到就回"没找到网页窗口" —— 绝不会退成"随便一扇豆包页"
       （那等于把这一单发到别人账号上，#322）。不报这一句的话，上一单留下的钉号会继续被误当成这一单的页。 */
    try { d.reportGuest(号 || 0, el.getAttribute('partition') || ''); } catch (e) { void e; }
    return 号;
  }

  /** 收起抽屉 / 换账号：那一页**不搬**，只把它那一格挪回屏幕外（搬一次 = 换网页进程 + 重新加载，
      见 pageHost 上面那段）。元素一直在 = 那一单还在等的那张图也一直在。 */
  function parkFrame() {
    stopWmWatch();
    if (sizeWatcher) { sizeWatcher.disconnect(); sizeWatcher = null; }
    var owner = mountedFor;
    mountedFor = null;
    var h = owner && hosts[owner];
    var w = owner && guests[owner];
    if (!h || !w) return;
    parkedFor = owner; keepGuest(owner);
    placePark(h);
  }

  var sizeWatcher = null;

  /** 冷加载时压在画面上的那一小块第一帧反馈（寄养搬回来那条路根本不出现 —— 那时页面早就好了）。
      只在"这一扇要从头加载它自己那一家的页面"时挂上，加载完就摘；12 秒是保险，别让假页面永远盖着它。
      ⚠ 那一行大字要跟着**这一张卡是哪一家**走：账号管理器现在有豆包 / DOLA / GPT / Muse 四个平台，
      写死「正在打开豆包页面」在 Muse 卡上就是假话（用户 2026-10-31 那张截图点名的就是这个）。 */
  function loadHintText(provider) {
    return '正在打开' + ((AC.ai.PROVIDERS[provider || 'doubao'] || {}).label || '豆包') + '页面…';
  }
  function loadHint(box, name, provider) {
    var old = box.querySelector('.dw-loading');
    if (old) old.remove();
    /* 水牌要绝对定位铺满，所以那格必须是定位上下文：抽屉里的盒子是 relative，
       账号那一格（.pp-page）本来就是 fixed —— **不能改成 relative**，否则那一格会从
       "贴在抽屉位置上"变成"跟着文档流走"，页就飘了。 */
    if (getComputedStyle(box).position === 'static') box.style.position = 'relative';
    var sk = document.createElement('div');
    sk.className = 'dw-loading';
    var b = document.createElement('b');
    b.textContent = loadHintText(provider);
    var s = document.createElement('span');
    s.textContent = (name || '') + ' 这一页是这一阵子头一次加载，要几秒；这期间画布照常能用';
    sk.appendChild(b); sk.appendChild(s);
    box.appendChild(sk);
    var off = function () { if (sk.parentNode) sk.parentNode.removeChild(sk); };
    setTimeout(off, 12000);
    return off;
  }

  /** 抽屉里此刻挂着的那一扇（这一账号没挂在抽屉里 → null） */
  /** 这个账号那一扇页的分区名 —— 建窗那一刻写死在元素上，**骗不了人**。
      ⚠ 挑页这一步只认它，不认 `mountedFor` 那本账：账号管理器现在有四个平台（豆包 / DOLA / GPT / Muse），
      账本一错位，豆包那一单就会被注进别人那一页（2026-10-31 15:19 他那份现场：钉页写的是豆包 04，
      「新对话」量到的 url 却是 https://muse.ai/）。 */
  function partOfId(id) { return 'persist:doubao-' + String(id).replace(/[^a-z0-9_-]/gi, ''); }
  function isPageOf(el, id) { return !!el && el.getAttribute('partition') === partOfId(id); }

  function drawerPage(id) {
    if (!id || mountedFor !== id || !drawer || !drawerOpen || !showing(id)) return null;
    var h = hosts[id];
    var el = h ? (h.querySelector('webview') || h.querySelector('iframe')) : null;
    return isPageOf(el, id) ? el : null;
  }

  /** 这个账号此刻有没有一扇活着的页：寄养在屏幕外的，或抽屉里正挂着的。
      一个账号**只有一扇**（那一扇待在自己那一格里，"抽屉 / 寄养"只是它被摆在哪儿）。
      先给**看得见的那一扇**（抽屉位置上），再退回账本：万一有人（自测、或哪一步错位）把格子里
      的元素换过，DOM 才是真相 —— 账本记着谁不算数（#322 就是把 muse.ai 那一扇当成了豆包那一扇）。 */
  function pageOf(id) {
    var d = drawerPage(id), g = guests[id];
    var el = d || (g && isPageOf(g, id) ? g : null);
    return el || null;
  }

  /** 这个账号那一扇页**此刻还有单子指着它吗**（还在等豆包回图 / 还在等确认）。
      账不另开一本：面板那张 `busyIds` 就是唯一一本（卡片交回结果、看门狗放手、被新单顶替都会从里面清掉），
      而 `node.genAcc` 正是点发送那一刻记下的"这一单走的是哪个账号"（#221 按 W 也用它）。
      为什么必须有这一格：寄养那一页被拆掉 = 那一单当场「没找到网页窗口」，而豆包那边其实已经把图出好了 ——
      他 2026-11-02 20:40 那份现场就是这个形状（提示词已送进去、发送都过了，等结果那一片页没了）。 */
  function pageBusy(id) {
    if (!id || !app || !app.genPanel || !app.genPanel.busyIds) return false;
    var g = app.genPanel;
    return Object.keys(g.busyIds).some(function (nid) {
      var n = app.doc.byId(nid);
      return !!(n && n.genAcc === id);
    });
  }

  /** **只重新钉页**：把这一账号此刻那一扇的号报给主进程，不搬页、不拆重复的那一扇。
      每一片领窗口之前都要叫一次 —— 主进程那枚钉号是全局的一份，而这一单可能在排队的几分钟里
      被别的卡换走过（`ensurePage` 只在点发送那一刻做一次，见 genPanel.send）。
      这一账号此刻没有页就把号**清掉**：主进程宁可回"没找到网页窗口"，也绝不能退成"随便一扇豆包页"
      —— 那等于把这一单发到别人账号上（#322 的成因）。 */
  function pin(id) {
    var el = pageOf(id);
    var d = window.desktop;
    if (!el) {
      if (d && d.reportGuest) { try { d.reportGuest(0, ''); } catch (e) { void e; } }
      return { ok: false, 页: '没有' };
    }
    var 哪扇 = showing(id) ? '抽屉里那扇' : '寄养的那扇';
    var 号 = reportMounted(el);
    /* 元素在、guest 没挂着 → 这一扇对主进程来说根本不存在。`reportMounted` 已经把号报成 0 + 这个分区
       （所以主进程只会认这一账号的页，认不到就照实说"没找到网页窗口"），这里也照实回"没挂上"。 */
    if (!号) return { ok: false, 页: 哪扇 + '但没挂上网页', url: liveUrlOf(el) };
    return { ok: true, 页: 哪扇, url: pageUrlOf(el) };
  }

  /** 这一扇元素**真的挂着网页了吗**：`getWebContentsId()` 在没挂上 guest 的那一扇上是直接抛的。
      为什么必须有这一问：抽屉被 CSS 藏起来（或这一扇从头就没展开过）时，元素在、`src` 上也写着我们
      要它去的地址，可主进程一个都认不到 —— 他 2026-11-02 22:47 那份现场就是这个形状：
      渲染侧「有页，停在 https://www.doubao.com/chat/」，主进程一句「没找到网页窗口」，
      同一份文件里「登录判据」那一栏也写着「1 扇页都没照口径回（都还没挂好）」。0 = 没挂着。 */
  function guestIdOf(el) {
    if (!el || typeof el.getWebContentsId !== 'function') return 0;
    try { return el.getWebContentsId() || 0; } catch (e) { return 0; }
  }

  /** 这一扇页**此刻停在哪个地址**：读得到就用 `getURL()`，读不到（还没 dom-ready）退回我们让它加载的那个。
      ⚠ 这个回退值只能**给人看**（现场里要说清我们让这一扇去哪），不能拿来判"页好了没" —— 判用 `liveUrlOf`。 */
  function pageUrlOf(el) {
    if (!el || !el.getAttribute) return '';
    try { if (typeof el.getURL === 'function') { var u = String(el.getURL() || ''); if (u) return u.slice(0, 120); } } catch (e) { void e; }
    return String(el.getAttribute('src') || '').slice(0, 120);
  }

  /** 只认页自己报回来的地址（读不到就是空）—— 判"能不能动手"用这一句 */
  function liveUrlOf(el) {
    if (!el || typeof el.getURL !== 'function') return '';
    try { return String(el.getURL() || '').slice(0, 120); } catch (e) { return ''; }
  }

  /** 「这一扇够不够格当这一账号的页」的纯判断（自测拿假元素直接量这一格）。
      ⚠ 两道都要过：① 这一扇**真挂着 guest**（`guestIdOf` 非 0）；② 地址已经走到它那一家的域名
      （主进程挑页要的就是这个，见 main.cjs 的 `onWebHost`）。
      光"元素在"不够：后台刚挂上的那一扇元素立刻就在，地址还是空的；被 CSS 藏着的那一扇更干脆，
      连网页都没在里面跑。 */
  function pageReadyFor(el, provider) {
    if (!el) return { ok: false, 有页: false, url: '' };
    var 号 = guestIdOf(el);
    var url = liveUrlOf(el);
    if (!号) return { ok: false, 有页: false, url: url, 断因: '那一扇元素还在，可它没挂上网页（guest 没起来）' };
    var 家 = provider === 'muse' ? /muse\.ai/i : /doubao\./i;
    return { ok: 家.test(url), 有页: true, url: url };
  }

  /** 这个账号那一扇页**加载到能动了吗**（发一单之前问这一句，别问 `hasPage`） */
  function pageReady(id) {
    var el = pageOf(id);
    var r = pageReadyFor(el, (AC.Accounts.byId(id) || {}).provider);
    r.页 = !el ? '没有' : (showing(id) ? '抽屉里那扇' : '寄养的那扇');
    return r;
  }

  /** 等它加载好。**发单之前等，等的时候不占窗口**（还没进那条队列），所以几张卡各等各的、互不挡。
      没有页就当场后台开一扇（走 prewarmOne 那一条现成的路），下一眼再问。
      上限默认 25 秒：豆包 / Muse 那两套 SPA 冷加载实测几秒到十几秒；再久就是真出问题了
      （那一格没登录、网断了、或那一扇被寄养上限挤掉了）—— 这时候要的是点名，不是继续干等。 */
  function waitReady(id, ms, 开始等) {
    /* 自测 / 压测这一层不真开页（`prewarmOne` 头一句就退了，凭空多出一个 guest 会把别的行带歪），
       所以这里也不拦单 —— 不然每一条走网页链路的自测都要白等 25 秒，再收到一句"开不出来"。
       顺手也不叫 `开始等`：卡片上那句「正在打开那一页」是真等了才写，不是每次发单都闪一下。
       ⚠ 判的是"连一扇页都没有"，不是"页还没好"：自测里那条要量轮询本身的用例喂得进一个
       "有页、地址还空"的假页，这一句就不会把它一起放走。 */
    if (window.__acTest && !(AC.Pool.pageReady || pageReady)(id).有页) {
      return Promise.resolve({ ok: true, 放行: '自测里不真开页' });
    }
    var 起点 = Date.now(), 到 = 起点 + (ms || 25000), 说过了 = false;
    return new Promise(function (res) {
      (function 看() {
        /* 走 AC.Pool 上那一格，不走局部的：自测拿假页直接喂得进来看这一圈怎么转 */
        var r = (AC.Pool.pageReady || pageReady)(id);
        r.等了ms = Date.now() - 起点;
        if (r.ok || Date.now() >= 到) return res(r);
        if (!说过了) {
          说过了 = true;
          if (typeof 开始等 === 'function') { try { 开始等(); } catch (e) { void e; } }
        }
        if (!r.有页) {
          var a = AC.Accounts.byId(id);
          if (!a || isApi(a) || a.logged === false) {
            /* 开不出来就别等了，当场说清为什么：等 25 秒再报"没找到网页窗口"是最坏的一种答复 */
            r.断因 = !a ? '那张账号卡没了' : (a.logged === false ? '那一格标着没登录' : '那是接口账号，没有网页那一页');
            return res(r);
          }
          prewarmOne(a);
        }
        setTimeout(看, 250);
      })();
    });
  }

  /** 交单那一下把这一账号那一扇**显示到有焦点的那一格上**（把它那一格贴到抽屉），交完再照原样收回。
      为什么非搬不可：寄养在屏幕外那一扇点按钮、读页面都行，**打字不行** —— `execCommand`
      在没有焦点的页里静默失败，字只能硬塞进 DOM（假写入），豆包自己的编辑器里其实是空的，
      那颗发送钮一直标着「禁用」，回车什么也不发。他 2026-11-02 23:04 那份现场就是这一条：
      `焦点=doc有焦点=false`、`写=假写入(textContent)`、主进程代打代按（真粘贴 + 真回车）之后
      `gone=false`、框里还留着 499 字 —— 连"代打"也要求那一页真拿着焦点。
      等结果不需要焦点，所以交完就把抽屉/侧栏放回他原来那个样子（这一扇挪回屏幕外寄养，
      单子在飞不会被拆，见 pageBusy / keepGuest 那两处）。
      返回 Promise：`{ ok, 搬了, 收回 }` —— 调用方（genPanel）交完单必须调一次 `收回()`。 */
  function mountForSubmit(id) {
    var 不动 = function () { };
    var a = AC.Accounts.byId(id);
    if (!a || isApi(a)) return Promise.resolve({ ok: false, 搬了: false, 收回: 不动, 断在: '那不是网页账号' });
    var 页 = pageOf(id);
    if (!页 || !guestIdOf(页)) {
      return Promise.resolve({ ok: false, 搬了: false, 收回: 不动, 断在: '这一账号此刻没有活页（等它开出来那一步该先拦住）' });
    }
    var root = document.getElementById('app');
    var 原 = { 侧栏: !!(root && root.classList.contains('pool-closed')), 抽屉: drawerOpen, 挂: mountedFor, 选: selected };
    /* 侧栏没收着、抽屉里挂着的就是这一账号那一扇 → 那已经是"有焦点的一扇"，一个字都不动 */
    if (!原.侧栏 && 原.抽屉 && 原.挂 === id && drawerPage(id)) {
      reportMounted(页);
      return Promise.resolve({ ok: true, 搬了: false, 收回: 不动 });
    }
    if (原.侧栏) collapse(false);
    openFor(a);                       /* 选中 + 搬回抽屉：同一个元素，不重新加载，登录态和对话都还在原地 */
    try { if (typeof 页.focus === 'function') 页.focus(); } catch (e) { void e; }
    var 收过 = false;
    var 收回 = function () {
      if (收过) return;
      收过 = true;
      if (原.抽屉 && 原.挂 && 原.挂 !== id) {
        var b = AC.Accounts.byId(原.挂);
        if (b) openFor(b);            /* 他抽屉里原本挂着别的账号那一扇 → 换回去（这一扇跟着 parkFrame 挪去屏幕外） */
      } else if (!原.抽屉) {
        closeDrawer();                /* 收起 = 挪去寄养，不销毁（生图不能停） */
      }
      selected = 原.选;
      亮那一家(AC.Accounts.byId(原.选));   /* 发单那一下为了挂页翻过一家，收回时跟着原来那张卡翻回去 */
      if (原.侧栏) collapse(true);
      render();
    };
    /* 搬完给它一拍再交：webview 的视口按插入那一刻的大小初始化、尺寸是 ResizeObserver 后补的，
       焦点也要等这一页真挂上才拿得到 —— 抢在这一拍之前打字，就又是假写入。 */
    return new Promise(function (d) {
      setTimeout(function () {
        d({ ok: !!drawerPage(id), 搬了: true, 收回: 收回,
          断在: drawerPage(id) ? '' : '搬了，可抽屉里那一扇没认出来' });
      }, 260);
    });
  }

  /** 发一单之前，把"这一单用的是哪一扇页"**当场钉死**。
      多扇同时活着（抽屉里挂着的 + 屏幕外寄养的 + 今晚预热出来的）时，主进程只认渲染进程报上来的
      窗口号（reportMounted → desktop:reportGuest），而 webGuest() 没了钉号就退成"第一个像豆包的页面" ——
      那个"第一个"跟你要的账号没关系：提示词写进了 A 账号那一页、抓包也在 A 上盯，B 账号当然什么也没送出去
      （用户 2026-10-21 深夜那份「按了发送，输入框没清空」就是这个形状）。
      ⚠ **只钉"现成的、活着的那一扇"，没现成的就不钉**（把号清回去，主进程照老口径挑此刻活着的页）：
      冷页钉不得 —— 那一扇要么还在加载、要么那个分区没登录，写进去就是"豆包输入框没接受这段文字"
      （用户 2026-10-22 01:28 那份）。也**绝不拦单**（他要的是"点了就发"，不是"再点一次"）。 */
  var lastPage = null;   /* 最近一次钉页的结论（跟着现场一起导出去） */
  function ensurePage(id) {
    var a = AC.Accounts.byId(id);
    var el = pageOf(id);
    /* 一个账号此刻**只有一扇**：那一扇待在自己那一格里，"抽屉里 / 寄养"只是它被摆在哪儿。
       以前可能同时有抽屉一扇 + 寄养一扇，注入和抓包会在两扇之间跳，一单里两种现场。 */
    var 几扇 = el ? 1 : 0;
    var 页 = el ? (showing(id) ? '抽屉里那扇' : '寄养的那扇') : '没有';
    var 号 = 0;
    if (el) {
      号 = reportMounted(el);
      parkedFor = id;
      if (!号) {
        /* 元素在、网页没挂着：这一扇对主进程不存在。号按分区报成 0（认不到就照实说，绝不退成别人那一扇），
           同时后台补一扇真挂着的寄养页 —— 发单前那一步 `waitPage` 会等它开出来再交。 */
        页 += '但没挂上网页';
        if (a && !isApi(a) && (a.provider === 'doubao' || a.provider === 'muse')) prewarmOne(a);
      }
    } else {
      /* 没有现成的页就**不钉**：把号清回去，让主进程照老口径挑此刻活着的那一扇。
         冷页不能钉 —— 那一扇要么还在加载、要么那个分区没登录，写进去就是
         「豆包输入框没接受这段文字（写进去 0/47 字）」（用户 2026-10-22 01:28 那份）。
         同时后台给它开一扇，下一单就是"现成的"。 */
      var d = window.desktop;
      if (d && d.reportGuest) { try { d.reportGuest(0, ''); } catch (e) { void e; } }
      if (a && !isApi(a) && (a.provider === 'doubao' || a.provider === 'muse') && d && d.partitionFor && prewarmOne(a)) 页 = '冷页不钉（已后台开）';
    }
    lastPage = { 账号: a ? (a.name || a.id) : String(id), 页: 页,
      /* 钉页之前这一账号一共有几扇活页（>1 = 出现过"抽屉里看着一扇、注入打到另一扇"那个形状；
         现在多出来的那一扇当场拆掉，这一格留着是为了看出它还在不在长） */
      几扇: 几扇,
      /* ⚠ 这一扇**此刻停在哪个地址**（读不到就退回我们让它加载的那个）。没有这一格，
         「没找到网页窗口」那种报错分不出两种完全不同的病：那一页还在冷加载（地址是空的），
         还是抽屉里挂着的其实是别家平台的页（地址是 https://muse.ai/ —— 2026-11-01 00:25 那份
         现场就是这样：卡片渠道是「豆包生成」、抽屉里那一扇是 Muse 的页，于是豆包那条挑页挑不到，
         报出来只有一句"没找到网页窗口"，他看不出自己其实该切渠道）。 */
      停在: pageUrlOf(el),
      /* 这一扇元素里**到底跑着网页没有**（0 = 没挂着 guest）。没有这一格，"渲染侧说有页、主进程说没页"
         那种矛盾在现场里看不出来是谁在说谎（2026-11-02 22:47 那份就是）。 */
      挂上了: el ? (号 ? '是（号 ' + 号 + '）' : '否（元素在、guest 没起来）') : '没这一扇',
      分区: el && el.getAttribute ? (el.getAttribute('partition') || '') : '' };
    return { ok: true, 页: 页 };
  }

  /** 预热一扇：把某个豆包账号那一页先在屏幕外挂好（走现成的寄养那套）。
      他点那颗卡片时命中的是 `贴住` —— 那一扇本来就活在自己那一格里，只是把那一格贴到抽屉上，
      元素一个字都不动，所以不重新加载，毫秒级就有画面。
      为什么要抢这一步：他报的"展开豆包页面要等几秒 / 点账号开网页等很久"，那几秒全在豆包 SPA 冷加载上，
      抽屉本身是同步开的（量过：点下去同一帧就 add('on') 了）。冷加载躲不掉，但可以让它发生在**他点之前**。 */
  function prewarmOne(a) {
    if (window.__acTest) return false;   /* 自测/压测跑的时候不抢这一份真页面：那会凭空多出一个 guest */
    if (!(window.desktop && window.desktop.partitionFor)) return false;
    if (!a || isApi(a)) return false;
    /* 只替**会用来出图的两家**开页：豆包 / Muse。DOLA、GPT 还没标定，不替它们白占内存。
       ⚠ Muse 以前也在这句被挡掉 → 卡片写着「收纳」时等 25 秒也开不出页，卡片一直停在
       「正在打开Muse那一页…」（2026-11-08 真机）。Muse 的「收纳」就是那一页还没挂出来，
       发单前必须和豆包一样由这里替它挂一扇，`mountForSubmit` 才有页可搬。 */
    if (a.provider !== 'doubao' && a.provider !== 'muse') return false;
    /* 明确**没登录**的那一格不开：那一扇是"没登录的豆包"，白占内存不说，还可能被当成
       "此刻活着的那一扇"接走这一单 —— 写进去 0/47 字就是这么来的（用户 2026-10-22 01:28 那份现场）。
       `logged` 还没量出来（undefined）的照开：pollLogins 一会儿就把它填上。 */
    if (a.logged === false) return false;
    /* 寄养那一扇**真挂着网页**才算数；只剩个空壳（元素在、guest 没了）就拆掉重来 ——
       留着它，`pageOf` 会一直挑到这一扇死页，那一单就死在「没找到网页窗口」上。 */
    if (guests[a.id]) {
      if (guestIdOf(guests[a.id])) return false;
      dropGuest(a.id);
    }
    /* 抽屉里正挂着这一账号那一扇 → 别再另开一扇寄养的：两扇同时活着，
       注入打到哪一扇就成了运气（他 2026-10-22 20:03 那份现场：看着抽屉这一扇，字写进了没焦点那一扇）。
       抽屉那一扇没挂着网页时不在此列：那一扇本来就打不进东西，开一扇寄养的才是出路。 */
    if (drawerPage(a.id) && guestIdOf(drawerPage(a.id))) return false;
    var host = pageHost(a.id);
    var w = document.createElement('webview');
    w.setAttribute('partition', partOfId(a.id));
    w.setAttribute('allowpopups', '');
    w.setAttribute('webpreferences', 'backgroundThrottling=false');
    w.style.width = PARK_W + 'px';
    w.style.height = PARK_H + 'px';
    var targetUrl = a.loginUrl || ((AC.ai.PROVIDERS[a.provider] || {}).login) || 'https://www.doubao.com/';
    host.appendChild(w);
    guests[a.id] = w; parkedFor = a.id; keepGuest(a.id);
    var goPrewarm = function () { if (w.parentNode && !w.src) w.src = targetUrl; };
    if (window.desktop && window.desktop.restoreAccountCookies) {
      Promise.resolve(window.desktop.restoreAccountCookies(a.id, a.provider)).then(goPrewarm, goPrewarm);
    } else {
      goPrewarm();
    }
    if (AC.bt) AC.bt('账号页:预热挂上 ' + (a.name || a.id));
    return true;
  }

  /** 预热排队：先当前这个账号，其余会出图的网页账号（豆包 / Muse）每隔几秒挂一扇（寄养表只留最近三扇，
      超了自动丢最旧那扇）。抽屉开着的时候不抢（他正看着的那一扇优先），下一轮再试。 */
  function prewarmRest() {
    if (window.__acTest) return;
    if (drawerOpen) { setTimeout(prewarmRest, 4000); return; }
    var live = Object.keys(guests).length;
    if (live >= 3) return;                 /* 寄养上限：再多就是拿内存换他一次点击 */
    var rest = AC.Accounts.list().filter(function (x) {
      /* 没登录的那一格直接跳过：prewarmOne 会拒它，留在队里就等于每 4 秒撞一次同一堵墙、
         后面那些登录着的反而永远轮不到 */
      return x && (x.provider === 'doubao' || x.provider === 'muse') && !isApi(x) && !guests[x.id] && x.logged !== false;
    });
    if (!rest.length) return;
    if (prewarmOne(rest[0])) setTimeout(prewarmRest, 4000);
    else setTimeout(prewarmRest, 4000);
  }

  function prewarm() {
    if (drawerOpen) { setTimeout(prewarm, 1000); return; }
    var a = AC.Accounts.active();
    if (prewarmOne(a)) setTimeout(prewarmRest, 4000);
    else prewarmRest();
  }

  /** 要不要替这个账号盯水印档位。
      注意：不能拿本地的 wmOff 当"不用再看了"—— 那个开关是远端状态，用户自己手动改过、
      或者退出重登后被重置，本地标记就成了假的。每次登录都实测，脚本自己会在已经是无水印时短路。 */
  function shouldAutoWm(a) {
    return !!(a && a.provider === 'doubao' && a.autoNoWm !== false);
  }

  var wmWatch = null, wmWatchId = '', wmLast = {}, wmMomentAt = {};

  function stopWmWatch() {
    if (wmWatch) { clearInterval(wmWatch); wmWatch = null; }
    wmWatchId = '';
  }

  /** 刷一次「这一格的登录状态」，**跟"自动核对水印"开不开无关**。
      以前这两件事缠在 wmTick 里：账号一勾掉自动核对（或 shouldAutoWm 因为别的原因不成立），
      就再也没人刷新登录态 —— 他 2026-10-22 01:58 那份 03 就是这么一直挂着绿色「登录」的。
      判据：先问那一页（挂着「登录」那颗 = 一律算没登录），问不到页才退回 cookie 那一份 ——
      而 cookie 那一条只有豆包有话说（见下面），别家问不到就**保持原样**，不许写成未登录。 */
  var lastVaultSync = {};

  function refreshLogin(a) {
    var d = AC.desktopApi();
    var acc = AC.Accounts.byId(a.id) || a;
    if (!acc || !d || !d.accountLoggedIn) return Promise.resolve(null);
    return Promise.resolve(probePage(acc)).then(function (pg) {
      var isWeb = !!(AC.ai.PROVIDERS[acc.provider] || {}).web;
      var 问cookie = isWeb ? d.accountLoggedIn(acc.id, acc.provider) : Promise.resolve(null);
      return 问cookie.then(function (r) {
        var now = loginVerdict(r == null ? null : !!(r && r.logged), pg, pageRaw[acc.id]);
        if (now === true && d.flushAccountCookies) {
          var t = Date.now();
          if (t - (lastVaultSync[acc.id] || 0) > 30000) {
            lastVaultSync[acc.id] = t;
            Promise.resolve(d.flushAccountCookies(acc.id, acc.provider)).catch(function () { void 0; });
          }
        }
        if (now == null) return acc.logged == null ? null : acc.logged;   /* 谁都没说话：那一格不动 */
        if (acc.logged !== now) {
          AC.Accounts.update(acc.id, { logged: now });
          var cur = AC.Accounts.byId(acc.id) || acc;
          /* 抽屉开着时不重画整列（会刷掉那一页），但那一格的字要当场改对 */
          if (!drawerOpen && !renaming) render(); else paintLogin(cur);
        }
        return now;
      }, function () { return null; });
    });
  }

  /** 巡视一次登录态，**只在登录状态翻转的那一刻**动手：
      · 没登录 → 什么都不做（新建账号还没登录就是这种情况）
      · 从没登录变成已登录（含退出后重新登录）→ 去核对并设成无水印
      · 登录状态没变 → 一律不碰：用户在豆包里自己怎么摆弄设置都随他，我们不抢
      返回 { ran, edge } 给自测断言用。 */
  function wmTick(a) {
    var d = AC.desktopApi();
    var acc = AC.Accounts.byId(a.id) || a;
    if (!acc) return Promise.resolve({ ran: false, why: 'gone' });
    if (!d || !d.accountLoggedIn) return Promise.resolve({ ran: false, why: 'noapi' });
    return refreshLogin(acc).then(function (now) {
      var 页 = probeWhy(acc.id);
      if (!shouldAutoWm(acc)) return { ran: false, why: 'flag', logged: now, 页: 页 };
      var was = wmLast[acc.id];
      wmLast[acc.id] = now;
      if (!now) {
        if (was) AC.Accounts.update(acc.id, { wmOff: false });     // 退出了：等下次登录重新核对
        return { ran: false, edge: was ? 'logout' : 'out', logged: false, 页: 页 };
      }
      if (was === true) return { ran: false, edge: 'none', logged: true, 页: 页 };
      return Promise.resolve(setNoWm(acc, true)).then(function () { return { ran: true, edge: 'login', logged: true }; },
        function (e) { return { ran: true, edge: 'login', error: String((e && e.message) || e) }; });
    });
  }

  /** 把此刻当成一次"登录时刻"（1.5 秒内不重复）：窗口挂载、整页导航都算。
      没有这一步的话，退出再登录只要快过 3 秒轮询，我就只看到"前后都登录着"，
      会漏掉你要的那次重新核对。 */
  function wmMoment(a) {
    var now = Date.now();
    if (now - (wmMomentAt[a.id] || 0) < 1500) return Promise.resolve({ ran: false, why: 'throttle' });
    wmMomentAt[a.id] = now;
    delete wmLast[a.id];
    delete pageOut[a.id]; delete pageRaw[a.id];   // 挂载 / 整页导航那一刻起，旧的那一眼不算（他刚登录完不该还写着未登录）
    return wmTick(a);
  }

  function watchLogin(a) {
    var d = AC.desktopApi();
    if (!d || !d.accountLoggedIn) return;
    if (wmWatch && wmWatchId === a.id) return;                     // 已经在盯这个账号
    stopWmWatch();
    wmWatchId = a.id;
    wmMoment(a);                                                   // 窗口刚挂上：算一次登录时刻
    wmWatch = setInterval(function () {
      var acc = AC.Accounts.byId(a.id);
      /* 只因为"账号没了"才停：登录状态那一格必须一直盯（勾掉「自动核对水印」也照样刷 ——
         以前这里一并 stopWmWatch，那一格就永远停在旧答案上，他 01:58 那份 03 就是这么错的） */
      if (!acc) return stopWmWatch();
      wmTick(acc);
    }, 3000);
  }

  /** 把这一格贴到抽屉那块盒子上，并一直盯着盒子（抽屉宽度、侧栏收展都会变）。
      返回"再贴一次"的函数：webview 的视口按插入那一刻的尺寸初始化，导航/加载完都要再贴一遍才不挤成一条。 */
  function 贴住(host, box, el) {
    function apply() {
      if (!placeShow(host, box)) return;
      if (!el) return;
      var w = host.clientWidth, h = host.clientHeight;
      if (!w || !h) return;
      el.style.width = w + 'px';
      el.style.height = h + 'px';
    }
    apply();
    if (sizeWatcher) { sizeWatcher.disconnect(); sizeWatcher = null; }
    if (window.ResizeObserver) { sizeWatcher = new ResizeObserver(apply); sizeWatcher.observe(box); }
    return apply;
  }

  function mountFrame() {
    var box = drawer.querySelector('#ppframe');
    var a = AC.Accounts.byId(selected);
    if (!box || !a) return;
    /* 换账号只把上一账号那一格挪回屏幕外（元素一次都不摘，见 parkFrame / pageHost）：
       那一扇上可能还有单子正在等豆包回图，搬一次就是把它重新加载一遍、那一单当场死掉。 */
    if (mountedFor && mountedFor !== selected) parkFrame();
    mountedFor = selected;
    var url = a.loginUrl || 'https://www.doubao.com/';
    var 有 = guests[a.id];
    if (有 && !guestIdOf(有)) dropGuest(a.id);   /* 空壳（元素在、guest 没起来）→ 拆掉重来 */
    有 = guests[a.id];
    var host = pageHost(a.id);
    if (有) {
      /* 那一扇本来就活着（寄养在屏幕外）→ 只把它那一格贴到抽屉上：不重新加载，
         登录态和你正看着的那条对话都还在原地，毫秒级就有画面 */
      贴住(host, box, 有);
      reportMounted(有);
      watchLogin(a);
      return;
    }
    if (window.desktop && window.desktop.partitionFor) {
      /* 桌面版用 webview：每个账号一个独立 partition，登录态互不串 */
      var w = document.createElement('webview');
      w.setAttribute('partition', partOfId(a.id));
      w.setAttribute('allowpopups', '');
      /* 收起抽屉后这一页要在屏幕外继续跑生图（见 parkFrame）—— 不带这个开关，
         Chromium 会把它当后台页钳到 1 秒一档，豆包根本不动（2026-10-20 实测 2 秒只跳 2 次） */
      w.setAttribute('webpreferences', 'backgroundThrottling=false');
      var apply = 贴住(host, box, w);
      guests[a.id] = w; keepGuest(a.id);
      host.appendChild(w);
      var goMount = function () { if (w.parentNode && !w.src) w.src = url; };
      if (window.desktop && window.desktop.restoreAccountCookies) {
        Promise.resolve(window.desktop.restoreAccountCookies(a.id, a.provider)).then(goMount, goMount);
      } else {
        goMount();
      }
      /* 号一到手就报给主进程：从此注入/抓包/跳对话只认这一扇（几扇同时活着时必须认死号，见 reportMounted） */
      w.addEventListener('did-attach', function () { reportMounted(w); });
      /* 那块"正在打开"的水牌必须排在 webview **后面**：绝对定位 + 后插入 = 画在页面上面，第一帧一到就摘。 */
      var hintOff = loadHint(host, a.name, a.provider);
      w.addEventListener('dom-ready', function () { hintOff(); apply(); });
      w.addEventListener('did-stop-loading', function () {
        hintOff();
        scheduleMuseStuckCheck(w, a);
        try {
          var curUrl = (w.getURL && w.getURL()) || '';
          if (/region-restricted/i.test(curUrl) && !w.__regionWarned) {
            w.__regionWarned = true;
            app.ui.toast(a.name + ' 当前代理地区受限（region-restricted），请切换代理节点后点右上角「刷新」', 1);
          }
        } catch (e) { void e; }
      });
      w.addEventListener('did-start-loading', function () {
        w.__museStuckWarned = false;
        w.__regionWarned = false;
        if (w.__museStuckTimer) { clearTimeout(w.__museStuckTimer); w.__museStuckTimer = 0; }
      });
      w.addEventListener('did-fail-load', function (e) {
        if (e && (e.isMainFrame === false || e.errorCode === -3)) return;
        hintOff();
        var desc = (e && (e.errorDescription || e.errorCode)) || '网络异常';
        app.ui.toast(a.name + ' 页面加载失败（' + desc + '）：请检查网络或代理后点右上角「刷新」', 1);
      });
      ['page-title-updated', 'did-navigate-in-page'].forEach(function (ev) {
        w.addEventListener(ev, apply);
      });
      /* 只有整页导航才算"登录时刻"（登录/登出走的是这种跳转）；
         页内跳转、改标题都不算 —— 否则你手动把开关改回去，会被我们下一次导航又翻回来 */
      ['did-navigate', 'did-stop-loading'].forEach(function (ev) {
        w.addEventListener(ev, function () { apply(); wmMoment(a); });
      });
      watchLogin(a);
    } else {
      var f = document.createElement('iframe');
      /* 浏览器里分区是假的（ Cookie 根本分不开），但"这一扇是谁的"这个标记两边都得写上：
         挑页那一步只认它，不能分平台走两套判据。 */
      f.setAttribute('partition', partOfId(a.id));
      guests[a.id] = f; keepGuest(a.id);
      贴住(host, box, f);
      f.src = url;
      host.appendChild(f);
    }
  }

  function scheduleMuseStuckCheck(w, a) {
    if (!a || a.provider !== 'muse' || !w || w.__museStuckWarned) return;
    if (w.__museStuckTimer) { clearTimeout(w.__museStuckTimer); w.__museStuckTimer = 0; }
    w.__museStuckTimer = setTimeout(function () {
      w.__museStuckTimer = 0;
      if (w.__museStuckWarned || !drawerOpen || mountedFor !== a.id) return;
      if (typeof w.executeJavaScript !== 'function') return;
      var probe = '(function(){try{' +
        'if(!/muse\\.ai/i.test(location.hostname||""))return null;' +
        'var inp=document.querySelector(\'input[inputmode="email"],input[autocomplete*="username"]\');' +
        'var pwd=document.querySelector(\'input[type="password"],input[autocomplete="one-time-code"]\');' +
        'var sub=document.querySelector(\'button[type="submit"]\');' +
        'if(!inp||pwd||!sub)return null;' +
        'var ir=inp.getBoundingClientRect(),sr=sub.getBoundingClientRect();' +
        'if(ir.width<10||sr.width<10)return null;' +
        'return {disabled:!!sub.disabled};' +
      '}catch(e){return null;}})()';
      try {
        Promise.resolve(w.executeJavaScript(probe, true)).then(function (res) {
          if (res && res.disabled && !w.__museStuckWarned && drawerOpen && mountedFor === a.id) {
            w.__museStuckWarned = true;
            app.ui.toast('Muse 登录按钮仍为灰色禁用：页面未能完成 muse.ai 令牌初始化，请确认代理可访问 muse.ai 后点右上角「刷新」或「重置登录」', 1);
          }
        }, function () { void 0; });
      } catch (e) { void e; }
    }, 8000);
  }

  function reloadFrame() {
    var a = AC.Accounts.byId(selected);
    if (!a) return;
    var w = guests[a.id];
    if (!w) { mountFrame(); return; }
    var url = a.loginUrl || ((AC.ai.PROVIDERS[a.provider] || {}).login) || 'https://www.doubao.com/';
    delete pageOut[a.id];
    delete pageRaw[a.id];
    if (w.tagName === 'IFRAME') {
      w.src = url;
      return;
    }
    var hintOff = loadHint(pageHost(a.id), a.name, a.provider);
    var clearHint = function () {
      hintOff();
      w.removeEventListener('dom-ready', clearHint);
      w.removeEventListener('did-stop-loading', clearHint);
      w.removeEventListener('did-fail-load', clearHint);
    };
    w.addEventListener('dom-ready', clearHint);
    w.addEventListener('did-stop-loading', clearHint);
    w.addEventListener('did-fail-load', clearHint);
    var cur = '';
    try { cur = (w.getURL && w.getURL()) || ''; } catch (e) { cur = ''; }
    if (!cur || /^about:blank|^chrome-error:/i.test(cur)) {
      if (typeof w.loadURL === 'function') w.loadURL(url); else w.src = url;
    } else if (typeof w.reloadIgnoringCache === 'function') {
      w.reloadIgnoringCache();
    } else if (typeof w.reload === 'function') {
      w.reload();
    } else {
      w.src = url;
    }
    watchLogin(a);
  }

  function clearAuthAndReload() {
    var a = AC.Accounts.byId(selected);
    if (!a) return;
    var p = (window.desktop && window.desktop.clearAccountCookies)
      ? Promise.resolve(window.desktop.clearAccountCookies(a.id))
      : Promise.resolve(true);
    var finish = function () {
      stopWmWatch();
      delete pageOut[a.id];
      delete pageRaw[a.id];
      delete wmLast[a.id];
      dropGuest(a.id);
      mountedFor = null;
      AC.Accounts.update(a.id, { logged: undefined });
      paintLogin(AC.Accounts.byId(a.id) || a);
      if (drawerOpen && selected === a.id) mountFrame();
      app.ui.toast('已清除该账号登录缓存并重新加载页面');
    };
    p.then(finish, finish);
  }

  /* ---------------- 标定：把豆包页面的真实结构和请求交出来 ---------------- */

  /** 这个函数会被序列化后注入豆包页面执行，所以不能引用任何外部变量 */
  function pageDump() {
    function cls(e) {
      var raw = typeof e.className === 'string' ? e.className : '';
      var c = raw.trim().split(/\s+/).slice(0, 2).join('.');
      return e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (c ? '.' + c : '');
    }
    function box(e) {
      var r = e.getBoundingClientRect();
      return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)];
    }
    var inputs = [].slice.call(document.querySelectorAll('textarea,[contenteditable],input[type=text]'))
      .slice(0, 15).map(function (e) {
        return { sel: cls(e), ph: e.placeholder || e.getAttribute('aria-label') || '', tag: e.tagName, rect: box(e) };
      });
    /* 光认字面会瞎：豆包那枚 ↑ 发送钮**没有字**（只有一枚 svg，运气好带个 aria-label）——
       他 10-22 那份「豆包页面结构」里只有 4 颗带字的钮，发送钮根本不在名单上，
       所以"点错了模型那颗"这件事我从他给的证据里一点都看不出来。
       现在带字的照旧收，另外把**输入框那一横排里没字只带图标的**也收进来，并标上 aria / 有没有 svg / 禁用没有。 */
    var boxRects = [].slice.call(document.querySelectorAll('textarea,[contenteditable],input[type=text]'))
      .map(function (e) { return e.getBoundingClientRect(); });
    function inBoxRow(r) {
      for (var i = 0; i < boxRects.length; i++) {
        var b = boxRects[i];
        if (r.bottom > b.top - 90 && r.top < b.bottom + 90 && r.right > b.left && r.left < b.right + 120) return true;
      }
      return false;
    }
    /* ⚠ 这一颗是**给没见过的平台做标定**用的，判据不能按豆包那几家关键词筛：
       2026-10-31 第一份「Muse页面结构.json」里 `buttons` 是**空的** —— 旧写法只收"文字里有 生成/发送/图像…
       的"或"整排里没字只带 svg 的"，Muse 那些钮（聊天 / 邀请 / 消息…）两头都不沾，于是全被筛掉，
       我拿到的那份等于什么都没告诉我。现在**凡是看得见的一律收**（排在输入框那一横排里的先收），
       只留数量上限；关键词那条改成一个标记，不当门槛。 */
    var btnsAll = [].slice.call(document.querySelectorAll('button,[role=button],a[href]'))
      .filter(function (e) { var r = e.getBoundingClientRect(); return r.width >= 14 && r.height >= 14; })
      .map(function (e) {
        var r = e.getBoundingClientRect();
        var t = (e.innerText || '').trim();
        var aria = String(e.getAttribute('aria-label') || e.getAttribute('title') || '').trim();
        return { sel: cls(e), text: t.slice(0, 30) || '（无字）', aria: aria.slice(0, 24),
          svg: !!e.querySelector('svg'), dis: !!e.disabled, href: String(e.getAttribute('href') || '').slice(0, 60),
          在框那一排: inBoxRow(r), 像生成: /生成|发送|图像|图片|创建|视频|Send|generate/i.test(t + ' ' + aria) ? 1 : 0,
          rect: box(e) };
      });
    btnsAll.sort(function (a, b) {
      return (b.在框那一排 - a.在框那一排) || (b.像生成 - a.像生成) || (a.rect[1] - b.rect[1]);
    });
    var btns = btnsAll.slice(0, 60);
    /* 一个结果图往往有好几个地址：预览用的、srcset 里的高清版、下载链接指向的原图。
       哪个带水印只能靠比对，所以这里一个都不截断、全列出来 */
    function srcsOf(e) {
      var out = [];
      function add(p, u) { if (u && String(u).indexOf('data:') !== 0 && out.indexOf(p + u) < 0) out.push(p + u); }
      add('cur ', e.currentSrc); add('src ', e.src);
      String(e.getAttribute('srcset') || '').split(',').forEach(function (part) {
        var u = part.trim().split(/\s+/)[0]; add('set ', u);
      });
      var pic = e.parentElement && e.parentElement.closest && e.parentElement.closest('picture');
      if (pic) [].slice.call(pic.querySelectorAll('source')).forEach(function (s) {
        add('srcset-src ', s.srcset);
      });
      var a = e.closest && e.closest('a');
      if (a && a.href) add('link ', a.href);
      return out;
    }
    var imgs = [].slice.call(document.querySelectorAll('img'))
      .filter(function (e) { return e.naturalWidth > 200; })
      .slice(0, 20).map(function (e) {
        return { cls: cls(e), src: String(e.currentSrc || e.src), w: e.naturalWidth, h: e.naturalHeight, urls: srcsOf(e) };
      });
    var vids = [].slice.call(document.querySelectorAll('video')).slice(0, 10).map(function (v) {
      var srcs = [v.currentSrc, v.src];
      [].slice.call(v.querySelectorAll('source')).forEach(function (s) { srcs.push(s.src); });
      return { src: String(srcs.filter(Boolean).join(' | ')).slice(0, 400), poster: String(v.poster || '').slice(0, 200),
        w: v.videoWidth, h: v.videoHeight, dur: v.duration || 0, rect: box(v) };
    });
    /* 页面上没有 <img> 不等于没图：有一部分站把结果挂在 background-image 上（#294 那条踩过）。
       第一份 Muse 那份 `images` 是空数组，这一档就是用来分清"这一页真没图"和"图不在 img 上"。 */
    var bgimgs = [];
    [].slice.call(document.querySelectorAll('*')).slice(0, 4000).forEach(function (e) {
      if (bgimgs.length >= 14) return;
      var r = e.getBoundingClientRect();
      if (r.width < 120 || r.height < 120) return;
      var u = '';
      try { u = getComputedStyle(e).backgroundImage || ''; } catch (err) { return; }
      var m = /url\((['"]?)(.*?)\1\)/.exec(u);
      if (m && m[2] && m[2].indexOf('data:') !== 0) {
        bgimgs.push({ cls: cls(e), url: String(m[2]).slice(0, 220), rect: box(e) });
      }
    });
    /* 「文本卡」标定缺的就是这一档（11-01 21:1x：他连了视频点生成，Muse 那条当场拒发 —— 拒得对，
       这份导出以前只有钮/框/图三类，我到现在不知道它那句回答长在哪个块里）。
       现在把**页面上所有带一段字的块**连它往上五层祖先一起列出来，并标出它在输入框上方还是下方、
       离输入框多远、左边距多少（右边那一栏会话历史也在屏上，豆包那边 #301/#302/#303 三连跪
       就是把侧栏的字当回答写进了卡片 —— 光"有字"不够，得看得见它长在页面的哪一块）。
       ⚠ 只数 textContent（不碰 innerText：那一条每个元素都要重排一次，整页扫会卡好几秒），
          而且**只留最里层那一块**（父块的字一定包含子块的，全列出来等于把同一句话抄五遍）。 */
    var 框e = document.querySelector('textarea,[contenteditable=true],input[type=text]');
    var 框顶 = 框e ? Math.round(框e.getBoundingClientRect().top) : -1;
    var 候选字块 = [], 全 = [].slice.call(document.querySelectorAll('div,p,section,article,li,span'));
    for (var ti = 0; ti < 全.length && 候选字块.length < 60 && ti < 6000; ti++) {
      var e2 = 全[ti], r2 = e2.getBoundingClientRect();
      if (r2.width < 60 || r2.height < 18) continue;
      var t2 = String(e2.textContent || '').replace(/\s+/g, ' ').trim();
      if (t2.length < 40) continue;
      var 祖 = [], n2 = e2;
      while (n2 && n2 !== document.body && 祖.length < 5) {
        祖.push(cls(n2) + (/prose|markdown|message|answer|response|bubble|content|group/i
          .test(typeof n2.className === 'string' ? n2.className : '') ? ' ★' : ''));
        n2 = n2.parentElement;
      }
      候选字块.push({ 元: e2, sel: cls(e2), 几个字: t2.length,
        开头: t2.slice(0, 46), 末尾: t2.slice(-26), rect: box(e2), 孩子数: e2.children.length,
        在框上方: 框顶 >= 0 ? r2.top < 框顶 : null, 离框: 框顶 >= 0 ? 框顶 - Math.round(r2.bottom) : null,
        往上几层: 祖 });
    }
    var texts = 候选字块.filter(function (a) {
      return !候选字块.some(function (b) { return a !== b && (a.元.compareDocumentPosition(b.元) & 16); });
    }).slice(0, 30).map(function (a) {
      var o = { sel: a.sel, 几个字: a.几个字, 开头: a.开头, 末尾: a.末尾, rect: a.rect,
        孩子数: a.孩子数, 在框上方: a.在框上方, 离框: a.离框, 往上几层: a.往上几层 };
      return o;
    });
    /* 页面自己报它加载过哪些地址 —— 这一档**不依赖调试器**，所以不会被"那一扇被换掉/刷掉"搞没
       （2026-10-31 为了拿 Muse 的成图地址，抓包连着几份都是 0 条：调试器挂得好好的，页被我们自己刷掉了）。
       成图的**真地址**几乎一定在这份里（`blob:` 是页内临时地址，外面下载不到，所以两样都列出来）。 */
    var 资源 = [];
    try {
      资源 = [].slice.call(performance.getEntriesByType('resource') || []).slice(-90).map(function (e) {
        return { url: String(e.name || '').slice(0, 240), 类: String(e.initiatorType || ''),
          字节: e.transferSize || 0, 起于ms: Math.round(e.startTime || 0) };
      }).filter(function (x) {
        return /\.(png|jpe?g|webp|gif|avif|mp4|mov|webm)(\?|$)/i.test(x.url) ||
          /image|video|media|upload|download|file|asset|cdn|blob|falco|api\//i.test(x.url);
      }).slice(-40);
    } catch (e) { 资源 = [{ 报错: String(e) }]; }
    /* 送不出去时最先要看的两个数：那一页有没有窗口焦点（没焦点 → 页面里自己按的回车豆包不认），
       和框里到底有几个字（0 = 我们那句是"假写入"，豆包自己的编辑器里是空的） */
    var ed = document.querySelector('div.tiptap.ProseMirror,.ProseMirror,[contenteditable=true],textarea');
    return JSON.stringify({ url: location.href, title: document.title,
      焦点: { doc有焦点: document.hasFocus() === true,
        活动元素: String((document.activeElement && document.activeElement.tagName) || '无'),
        页面: String(document.visibilityState || ''),
        框里几个字: ed ? String(ed.value != null ? ed.value : (ed.innerText || ed.textContent || '')).replace(/\s+/g, '').length : -1 },
      videos: vids,
      文本块: texts, 视口: [window.innerWidth, window.innerHeight], 输入框顶: 框顶,
      iframes: [].slice.call(document.querySelectorAll('iframe')).map(function (f) { return String(f.src).slice(0, 160); }),
      inputs: inputs, buttons: btns, images: imgs, 背景图: bgimgs, 资源: 资源 }, null, 1);
  }

  /** 最近一次豆包出图的全部证据：页面上的图片地址版本 + 抓到的服务端请求返回 */
  function exportImgUrls() {
    var last = AC.webGen.last;
    if (!last) { app.ui.toast('先在画布里用豆包生成一次，再点这个', 1); return; }
    var api = (AC.webGen.lastApi || []).map(function (r) {
      return { url: r.url, method: r.method, status: r.status, type: r.type, mimeType: r.mimeType,
        postData: r.postData, body: r.body, bodyTruncated: r.bodyTruncated };
    });
    var body = JSON.stringify({
      at: last.at, prompt: last.typed, sentBy: last.how, got: last.got, dropped: last.dropped,
      wmCheck: AC.webGen.lastWm || null, noWmCheck: AC.webGen.lastNoWm || null,
      images: last.imgs, apiCount: api.length, api: api
    }, null, 1);
    AC.download('豆包图片地址.json', new Blob([body], { type: 'application/json' }));
    app.ui.toast('已导出：' + last.imgs.length + ' 张图的地址' + (api.length ? ' + ' + api.length + ' 条服务端返回' : '（没抓到接口返回）') + '，发我', 1);
  }

  function exportStructure() {
    if (!window.desktop || !window.desktop.evalInAccountPage) { app.ui.toast('这个功能需要桌面版', 1); return; }
    /* 读的是**抽屉里此刻挂着的那一扇页**（按账号分区找）。以前走的是 evalInDoubao ——
       那条路只认豆包那一份域名名单（#322 为了不把豆包那一单注进 Muse 那一页，把 muse.ai 摘掉了），
       结果他在 Muse 卡上点这颗得到一句"没找到网页窗口"：那颗钮本来就是给"还没接线的平台"用的，
       却只能读豆包。按分区找既准又不猜，四家都读得到。 */
    if (!mountedFor) { app.ui.toast('先点这张卡把它的页面挂出来（那颗写着「收纳」就是还没挂）、等页面出来再点这一颗', 1); return; }
    var a = AC.Accounts.byId(mountedFor);
    var 家 = ((AC.ai.PROVIDERS[(a || {}).provider] || {}).label || '网页');
    app.ui.toast('正在读' + 家 + '页面结构…');
    /* 先把"抽屉里这一扇是哪个号"重新报一次给主进程（同一条渲染进程的两发 invoke 按发送顺序到，
       所以下一发一定排在它后面）：主进程那边认页第一顺位就是这个号，报过之后再问不会扑空。 */
    reportMounted(drawerPage(mountedFor));
    window.desktop.evalInAccountPage(mountedFor, '(' + pageDump.toString() + ')()').then(function (r) {
      if (r.error) { app.ui.toast('读取失败：' + r.error, 1); return; }
      AC.download(家 + '页面结构.json', new Blob([r.result], { type: 'application/json' }));
      app.ui.toast('已导出「' + 家 + '页面结构.json」，把这个文件发我', 1);
    });
  }

  /** Muse 并行探针（2026-11-07，方案 B 的前置）：真的提交 A/B 两句、切走一分钟再切回来，
      验"切走后还会不会继续生成 / 切回来能不能认出成果 / 两条提交能不能接着做"。
      结果由 museWeb 写进下载文件夹的 `Muse并行探针.json`；这一趟要独占那一页，跑的时候别动它。 */
  function runMuseProbe() {
    var a = AC.Accounts.byId(selected);
    if (!a || a.provider !== 'muse' || museProbing) return;
    if (!window.desktop || !window.desktop.evalInAccountPage) { app.ui.toast('这个功能需要桌面版', 1); return; }
    if (!mountedFor) { app.ui.toast('先点这张卡把它的 Muse 页面挂出来、等页面加载出来再点探针', 1); return; }
    if (!confirm('Muse 并行探针会真的提交 2 句测试提示词（可能消耗 2 次生成额度），并留下两条测试对话。\n\n' +
      '跑的时候页面会自己在几条对话之间切，请别关账号抽屉、别动 Muse 页。约 3~5 分钟。\n\n继续？')) return;
    museProbing = true;
    var btn = drawer.querySelector('[data-p="museProbe"]');
    if (btn) { btn.disabled = true; btn.textContent = '探针跑着…'; }
    app.ui.toast('Muse 并行探针开始：先交 A、再交 B，然后切走一分钟再回来；别动 Muse 页');
    AC.museWeb.probeParallel(a.id, {}).then(function (r) {
      museProbing = false;
      if (btn) { btn.disabled = false; btn.textContent = '并行探针'; }
      if (r && r.ok) {
        app.ui.toast('Muse 探针完成：' + (r.结论 || '跑完了') + '（现场：下载文件夹的 Muse并行探针.json）', 1);
      } else {
        app.ui.toast('Muse 探针没跑成：' + ((r && r.error) || '原因没写回来') +
          '（现场：下载文件夹的 Muse并行探针.json）', 1);
      }
    }, function (e) {
      museProbing = false;
      if (btn) { btn.disabled = false; btn.textContent = '并行探针'; }
      app.ui.toast('Muse 探针自己炸了：' + String((e && e.message) || e) + '（现场：下载文件夹的 Muse并行探针.json）', 1);
    });
  }

  /* 只刷那一颗钮的字，**不要 render(true)**：render 走的是整块重画，底下那条换账号的路径
     会 `box.innerHTML = ''`（寄养搬不走的时候）—— 于是刚 attach 上的那一扇被我们自己摘掉，
     主进程收到 destroyed、抓取归零（2026-10-31 第 7 份：换扇次数 1、"这一家没有别的活页可换"）。 */
  function paintCaptureBtn() {
    var b = drawer && drawer.querySelector('[data-p="capture"]');
    if (!b) return;
    b.className = 'iconbtn' + (capturing ? ' rec' : '');
    b.textContent = capturing ? '停止并导出' : '开始抓取';
  }

  function toggleCapture() {
    if (!window.desktop || !window.desktop.captureStart) { app.ui.toast('这个功能需要桌面版', 1); return; }
    if (!capturing) {
      if (!mountedFor) { app.ui.toast('先点这张卡把它的页面挂出来（那颗写着「收纳」就是还没挂）、等页面出来再点这一颗', 1); return; }
      reportMounted(drawerPage(mountedFor));   /* 同「导出页面结构」：先把这一扇的号报回去 */
      captureAccountId = mountedFor;            /* 停止那一下要报回**同一格**（抓包按账号一格，见 main.cjs 的 caps） */
      window.desktop.captureStart(mountedFor, true).then(function (r) {
        if (r.error) { app.ui.toast(r.error, 1); return; }
        capturing = true; paintCaptureBtn();
        /* 记下开始这一刻挂上了哪一扇（停在哪个地址）：停止那份文件里两栏一比，
           就知道"0 条"是**压根没挂上**还是**中途掉了**（2026-10-31 那份就是停在空才看得出来） */
        captureStartInfo = { 有这一扇: !!(r && r.有扇), 停在: String((r && r.停在) || ''),
          换页: String((r && r.换页) || ''), 断因: String((r && r.断因) || ''),
          时刻: new Date().toISOString() };
        app.ui.toast('抓取中：请在**这个窗口里面**自己打字按回车生成一张（不是画布卡片上那颗「生成」—— 那一下走的是软件自动发单，Muse 这一条我还没接线，会原地停下），完成后点「停止并导出」', 1);
      });
      return;
    }
    window.desktop.captureStop(captureAccountId || mountedFor).then(function (r) {
      captureAccountId = null;
      capturing = false; paintCaptureBtn();
      var 全部 = (r && r.requests) || [];
      var list = 全部.filter(function (x) {
        return !/\.(png|jpe?g|webp|gif|svg|css|js|woff)(\?|$)/i.test(x.url);
      });
      /* ⚠ **一条没抓到也必须落一份文件**（2026-10-31 他这份「点击停止并导出，没有文件」）：
         只弹一句"没抓到请求"就什么都不留，我这边什么也看不出来 —— 是没 attach 上、attach 错了扇、
         还是它走的是 websocket（那种帧不进 Network.requestWillBeSent 这套记录）。
         这份文件里把"attach 到哪一扇、停在哪个地址、总共几条、被静态筛掉几条、前 20 条的域名"都印上。 */
      var 家 = ((AC.ai.PROVIDERS[((AC.Accounts.byId(mountedFor) || {}).provider)] || {}).label || '网页');
      var 现场 = {
        at: new Date().toISOString(), 平台: 家, 抓到几条: 全部.length, 留下几条: list.length,
        attach: { 停止时: { 有这一扇: !!(r && r.有扇), 停在: String((r && r.停在) || ''),
          断因: String((r && r.断因) || ''), 放掉处: String((r && r.中途放掉的调用处) || ''),
          换扇次数: (r && r.换扇次数) || 0 },
          开始是: captureStartInfo || '没记到（这一趟没走过开始，或开始就报错了）' },
        筛掉的例子: 全部.filter(function (x) { return list.indexOf(x) < 0; }).slice(0, 8).map(function (x) { return x.url; }),
        域名分布: (function () {
          var m = {};
          全部.forEach(function (x) {
            var h = String((/^https?:\/\/([^/]+)/i.exec(x.url || '') || [, '（别的）'])[1]);
            m[h] = (m[h] || 0) + 1;
          });
          return m;
        })(),
        方法分布: (function () {
          var m = {};
          全部.forEach(function (x) { m[String(x.method || '?')] = (m[String(x.method || '?')] || 0) + 1; });
          return m;
        })(),
        请求: list
      };
      AC.download(家 + '请求记录.json', new Blob([JSON.stringify(现场, null, 2)], { type: 'application/json' }));
      app.ui.toast('抓到 ' + 全部.length + ' 条（留下 ' + list.length + ' 条）：已导出「' + 家 + '请求记录.json」，把这个文件发我', 1);
    });
  }

  function render(force) {
    if (!side) return;
    var all = AC.Accounts.list();
    side.querySelector('.pp-tabs').innerHTML = TABS.map(function (t) {
      var n = all.filter(function (a) { return inPlatform(a, t.id); }).length;
      return '<button class="pp-tab' + (tab === t.id ? ' on' : '') + '" data-p="tab" data-v="' + t.id + '">' +
        t.label + '<i>' + n + '</i></button>';
    }).join('');
    var list = all.filter(inTab);
    side.querySelector('.pp-list').innerHTML = list.length ? list.map(cardFor).join('')
      : '<div class="pp-empty">「' + tabOf(tab).label + '」还没有账号。<br>点上面「＋ 添加」。</div>';
    side.querySelector('.pp-count').textContent = '共 ' + all.length + ' 个账号，' + AC.Accounts.openCount() + ' 个已开';
    if (drawerOpen) {
      /* 挂着的是同一个账号就别重画那一扇：webview 重新挂一次，他正看着的那一页就重新加载一遍
         （点卡片上那颗指示灯不该把豆包页面刷掉）。要重画的场合走 render(true) */
      if (editing || force || mountedFor !== selected) {
        /* 跟 mountFrame 里那一句同一个道理：这一行会把盒子里的 webview 连页一起摘掉，
           换账号时先搬去寄养（同一账号重画不动它 —— 那一扇本来就要留在盒子里接着用）。 */
        if (mountedFor && mountedFor !== selected) parkFrame();
        drawer.innerHTML = editing ? formHtml() : viewHtml();
        mountedFor = editing ? null : selected;
        if (!editing && selected) mountFrame();
      }
    }
    pollLogins();
  }

  /* ---------------- 对外 ---------------- */

  AC.Pool = {
    /* 起来后**主线程一空**就把当前那个豆包账号那一页预挂到屏幕外（见 prewarm / prewarmOne）：
       他点那颗卡片时命中的是 `贴住` —— 那一扇本来就活在自己那一格里，只是把那一格贴到抽屉上，
       元素一个字都不动，所以不重新加载，毫秒级就有画面。
       那几秒他等的一直是豆包 SPA 冷加载，躲不掉，但能让它发生在他点**之前**：idle 回调必然排在
       首屏画完之后（最多让到 2 秒），挂完当前这个，其余豆包账号再排队每隔几秒挂一扇（prewarmRest）。
       为什么不在第一时间做：软件起来必须先让「我的项目」画出来（那条是硬要求）。 */
    init: function () {
      if (AC.Prefs && typeof AC.Prefs.hasSavedChan === 'function' && !AC.Prefs.hasSavedChan()) {
        var act = AC.Accounts.activeAny ? AC.Accounts.activeAny() : AC.Accounts.active();
        if (act && typeof AC.Prefs.syncChanFromAccount === 'function') AC.Prefs.syncChanFromAccount(act);
      }
      build(); render();
      if (window.requestIdleCallback) window.requestIdleCallback(function () { prewarm(); }, { timeout: 2000 });
      else setTimeout(prewarm, 2000);
    },
    refresh: render,
    collapse: collapse,
    /** 生成前自动确保豆包的水印开关处于「无水印」（账号自己那份设置） */
    setNoWatermark: setNoWm,
    shouldAutoWm: shouldAutoWm,
    /** 巡视一次登录态：只有登录状态翻转才动手（自测用，运行期由 watchLogin 调） */
    wmTick: wmTick,
    /** 把此刻当"登录时刻"重新判定（窗口挂载 / 整页导航时调用） */
    wmMoment: wmMoment,
    /** 顶栏「账号」按钮：收起状态就展开，否则选中项直接开抽屉 */
    toggle: function () {
      var closed = document.getElementById('app').classList.contains('pool-closed');
      if (closed) { collapse(false); return render(); }
      if (drawerOpen) return closeDrawer();
      openFor(AC.Accounts.active() || AC.Accounts.list()[0]);
    },
    /** 生成面板里的账号按钮：直接开抽屉并选一个能出图的账号 */
    open: function () {
      var closed = document.getElementById('app').classList.contains('pool-closed');
      if (closed) collapse(false);
      var usable = AC.Accounts.list().filter(function (x) { return AC.canGenerate(x).ok; });
      openFor(AC.Accounts.active() || usable[0] || AC.Accounts.list()[0]);
    },
    close: function () { closeDrawer(); },
    /** 发一单之前钉死"用的是哪一扇页"（多扇同时活着时非钉不可，见 ensurePage） */
    ensurePage: ensurePage,
    /* 冷加载那一行大字（自测读它，量的是"这一张卡是哪一家"，不是写死豆包） */
    loadHintText: loadHintText,
    /** 最近一次钉页钉到了哪一扇（跟着「豆包回传链路」那份现场一起导出去） */
    pageInfo: function () { return lastPage; },
    /** 抽屉此刻开没开、挂着谁：豆包那条链在"页被别的单抢走"时，只有**没在他眼前**才敢把页夺回来
        （单发夺回，见 doubaoWeb waitRot 里 `单发跳`）。开着他正看着，就只点名、不动那一页。 */
    柜况: function () { return { 开着: !!drawerOpen, 挂着谁: mountedFor || '' }; },
    /** 这个账号此刻有没有一扇**活着**的页（屏幕外寄养的那一扇也算）。
        点发送要"把这一单的页翻给他看"之前先问这一句：没现成的页就别切 ——
        `openAccount` 会从头加载那一页，那几秒里写词那一步会报「没找到输入框」，整单白丢。 */
    hasPage: function (id) { return !!pageOf(id); },
    /** 这一账号那一扇页**加载到能动了吗**（页在 + 地址已经到了它那一家的域名）。
        发单要问的是这一句，不是 `hasPage` —— 后者只看元素在不在，冷加载中的那一扇也算"在"。 */
    pageReady: pageReady,
    /** 上面那个判断的纯函数部分（拿假元素自测直接量） */
    pageReadyFor: pageReadyFor,
    /** 等它加载好（发单之前等，等的时候不占那条窗口队列）。见 `pageReady` 那段注释。 */
    waitReady: waitReady,
    /** 交单那一下把这一账号那一扇显示到有焦点的抽屉上，交完调 `收回()` 放回原样。见 `mountForSubmit`。 */
    mountForSubmit: mountForSubmit,
    /** 每一片领窗口之前重新钉一次这一账号那一扇（只报号、不拆页）。见 `pin`。 */
    pin: pin,
    /** 这一账号此刻还有单子在飞吗（寄养上限、拆页那两处都问它） */
    pageBusy: pageBusy,
    /** 登录态两个判据怎么合（页是地面真相）：自测直接喂数验这条 */
    loginVerdict: loginVerdict,
    /** 页回的那一眼是不是"什么都没数到"（空页 / 还没加载完）—— 这种一眼不许当答案 */
    blankProbe: blankProbe,
    /** 那一页里跑的探针对象（字符串）：自测拿假 DOM 跑它，数到几颗「登录」当场见分晓 */
    loginProbeSrc: LOGIN_PROBE,
    /** 单独刷一次某一格的登录状态（跟"自动核对水印"开不开无关） */
    refreshLogin: refreshLogin,
    /** 最近一眼问页问出了什么（他报"状态不对"时这份直接说清是没页可问、还是页真没说） */
    loginProbe: probeWhy,
    /** 那一页最近一眼整份回报（{btn,in,box,字,url}）：现场里看得见"03 那页到底有什么" */
    loginRaw: function (id) { return pageRaw[id] || null; },
    /** 「导出页面结构」那颗跑的那一段（自测拿本页的假 DOM 跑一遍，验「文本块」那一档收得对不对） */
    pageDump: pageDump,
    isOpen: function () { return drawerOpen; },
    /** 按账号 id 展开它那页（W 快捷键：跳回这张卡当初提交时那个账号）。
        账号没了 / 是走接口 Key 那种没有网页的 → 返回 false，让调用方照实说。
        已经是这一页了就不重新挂（挂一次 = 页面重新加载，对话就没了）。 */
    openAccount: function (id) {
      var a = AC.Accounts.byId(id);
      if (!a || isApi(a)) return false;
      if (document.getElementById('app').classList.contains('pool-closed')) collapse(false);
      if (selected !== a.id) openFor(a);
      else if (!drawerOpen) openDrawer();
      /* 把焦点交给这一扇：guest 页里 `document.hasFocus()` 是 false 的时候，豆包的编辑器既不认我们
         dispatch 的键盘事件、`execCommand` 也静默失败（写词退成「假写入」），一单点下去就是
         "字在框里、回车没反应"（用户 2026-10-22 20:03 那份现场）。展开而不给焦点，等于只搬了个画面。 */
      var el = pageOf(a.id);
      if (el && typeof el.focus === 'function') { try { el.focus(); } catch (e) { void e; } }
      return true;
    },
    /** 此刻那一页是哪个账号的（主进程 webGuest() 就认"第一个匹配豆包域名的页面"，
        所以同一时刻只有一扇活着，这一条就是它归属） */
    mountedAccount: function () { return selected || parkedFor || null; },
    /** 把展开着的那一页跳到指定对话。⚠ **2026-10-21 起"选中卡片就自动跟页"这一条已经取消**
        （genPanel.show 不再叫它，见那边那段注释）—— 现在只有 AC.webGen.follow 这条helper路径会用到它，
        留着是给以后"手动跳到那条对话"一类的动作用的。
        用户 2026-10-20 定的口径没变：**不许重开一页** —— 先在那一页里换对话（跟人手点侧栏那条一样：
        改地址 + 补发一次 popstate 让豆包自己的路由重画，见 AC.webGen.chatJump），
        页内换不动才退回"加载那条地址"。probe = 这张卡的提示词，拿它验"这一页真换成那条对话了"。
        抽屉没开 / 正在填表单 / 那一页寄养在屏幕外 → 什么都不做：不硬把抽屉拉出来，
        也不许拿这个地址去顶掉别的账号那页。 */
    showChat: function (url, probe, name) {
      url = String(url || '');
      /* 每一笔都打上时刻：按 W 那一头靠它判"这一趟到底回过话没有"
         （以前 showChat 一注进脚本就回 true，换没换成没人回头看 —— 豆包页没动、气泡也不响，
           他只知道"按 W 没反应"，我也拿不到任何线索）。 */
      function 记(o) { o.at = Date.now(); lastJump = o; return o; }
      function 号(u) { var m = /\/chat\/([^/?#]+)/.exec(String(u || '')); return m ? m[1] : ''; }
      if (!/^https:\/\//i.test(url) || !drawerOpen || editing) return false;
      var w = drawerPage(mountedFor);
      if (!w) return false;
      /* 那一页正在加载：什么都别做。这时候再 `w.src=` 等于把它刷第二遍，
         而排在后面的注入（等结果 / 回传）只能一直等页面 load 完 —— 见过被这么卡满 60 秒的。 */
      try {
        if (typeof w.isLoading === 'function' && w.isLoading()) {
          记({ ok: false, 不动: true, how: '那一页正在加载，这次不跟（等它加载完再点一次就行）', url: url });
          return false;
        }
      } catch (e) { void e; }
      function reload(why, 细) {
        /* ⚠ 这一笔**不许把上一笔的账抹掉**：页内那三段路走空时产出的 靠 / 点开试过 / 侧栏里有 /
           没翻完 全在上一笔里，抹了就等于他 01:13 那四份现场一样 —— 气泡说"点开验了 8 条"，
           文件里那几格却是空的，我什么也定不了。 */
        function 带(o) {
          var p = 细 || {};
          for (var k in p) if (o[k] === undefined) o[k] = p[k];
          return 记(o);
        }
        /* ⚠ 那条地址是豆包的临时号（local_xxx）或光秃秃的 /chat：加载它 = **在豆包新开一条空对话**
           （用户 2026-10-21 点名的病）。这种就只能页内换，换不动了这一页一个字都不动。
           这一支写 `不许加载`，**绝不写 `不动`** —— `不动` 那一名是给"那一页还在加载"用的，
           按 W 那一头靠它决定"等一会儿再打一枪"还是"接着翻下一趟"。 */
        if (!(AC.webGen && AC.webGen.navSafe(url))) {
          /* 按 W 那一趟（`一页没动`）里层那句已经把"为什么跳不过去"和"这一页没动"说全了，
             外面别再复述一遍临时号（他 13:38 那句气泡就是同一件事说三遍）。 */
          带({ ok: false, 不许加载: true,
            how: (细 && 细.一页没动) ? (why || '没回话')
              : '页内换不了（' + (why || '没回话') + '）：这条地址是豆包的临时号，加载它等于新开一条对话 —— 这一页没动',
            url: url });
          return false;
        }
        try {
          w.src = url;
          /* 加载真的启动了就算办成（这一页正往那条对话去），别再报"页内换不了"那种半截话 */
          带({ ok: true, 靠: '整页加载', how: '页内换不了（' + (why || '没回话') + '）→ 改成加载那条地址',
            url: url, 换成真号: 号(url) });
          return true;
        } catch (e) {
          带({ ok: false, how: '页内换不了（' + (why || '没回话') + '）：加载那条地址也失败了 ' +
            String((e && e.message) || e), url: url });
          return false;
        }
      }
      try {
        if (typeof w.getURL === 'function' && w.getURL() === url) {
          记({ ok: true, how: '这一页本来就停在这条对话上（没动它）', url: url, 换成真号: 号(url) });
          return true;
        }
      } catch (e) { void e; }
      var src = AC.webGen && AC.webGen.chatJump ? AC.webGen.chatJump(url, probe, name) : '';
      if (src && typeof w.executeJavaScript === 'function') {
        try {
          Promise.resolve(w.executeJavaScript(src, true)).then(function (r) {
            /* 页内那三段的账要整个带回去：靠哪一段换成的、逐条点开时点过哪几条、认中的真号、
               有没有把这一页顶回原处、侧栏**还没翻完**（按 W 那一头靠这一格决定要不要接着翻） */
            var 细 = { ok: !!(r && r.ok), how: (r && r.how) || '那一页没回话', url: url,
              waited: (r && r.waited) || 0, 靠: (r && r.靠) || '', 换成真号: (r && r.换成真号) || '',
              认词长: (r && r.认词长) || 0, 点开试过: (r && r.点开试过) || [],
              没翻完: !!(r && r.没翻完), 顶回原处: r && r.顶回原处 == null ? null : !!r.顶回原处,
              一页没动: !!(r && r.一页没动), 侧栏对上的: (r && r.侧栏对上的) || '',
              停在: (r && (r.url || r.停在)) || '',
              证据: (r && r.证据) || null };
            /* ⚠ 页内没换成、但这条地址**允许整页加载**（手里是服务器真号）：那就先别记这一笔失败 ——
               按 W 那一头一看见回话就把"没跳到"那句说出去了，紧接着这一页又真的加载成那条对话，
               他眼前就是"气泡说没跳到、页面明明跳到了"（#368 之后这一支更常走到：页内那一段一字不改，
               真号只剩这一条路）。改成只记最终那一笔（reload 里 `带()` 会把上面这些字段整个带回去）。
               临时号那一支不一样：加载它等于新开一条空对话，根本不会加载，失败那一笔当场就得说。 */
            var 要加载 = !(r && r.ok) && !!(AC.webGen && AC.webGen.navSafe(url));
            if (!要加载) 记(细);
            if (!r || !r.ok) reload((r && r.how) || '那一页没回话', 细);
          }, function (e) {
            reload('注入失败：' + String((e && e.message) || e));
          });
          return true;
        } catch (e) { void e; }        /* 老版本 webview 没这个方法：下面走加载 */
      }
      return reload('这一页不能注入脚本');
    },
    /** 上一次"跟着卡片换对话"的结果（他报"没跟过去"时，这份能直接说清卡在哪一步） */
    chatJumpInfo: function () { return lastJump || null; },
    /** 自测用：收起抽屉之后那一页是不是还活着（寄养在屏幕外的那个 webview） */
    parkedInfo: function () {
      return { alive: !!guests[guestOrder[0]], forAccount: guestOrder[0] || null,
        寄养几扇: guestOrder.length,
        throttlingOff: !!(guests[guestOrder[0]] && /backgroundThrottling=false/.test(String(guests[guestOrder[0]].getAttribute('webpreferences') || ''))) };
    }
  };
})(window.AC = window.AC || {});
