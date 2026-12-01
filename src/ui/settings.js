(function (AC) {
  'use strict';

  /* ------------------------------------------------------------------
     设置：左边一页一钮 —— 模型API / 图片模型 / 视频模型 / 数据目录 / 关于。
     前三页是用户 2026-10-16 给的那张三栏参考图的形状：
       左 = 页签；中 = 可搜的列表（服务商 / 能出图的模型 / 能出视频的模型）；右 = 选中那一条的详情。
     模型API 的详情栏就是一张卡：「名字 + 保存 + 删除 / API 地址（一家就一个）/
     API 密钥（掩码 + 眼睛 + 换钥匙 + 检测）/ 模型（同步 + 手加 + 图片·视频两个开关）」。
     卡上打的字先进草稿，点「保存」才落库（见下面 draft 那一节）。
     接口账号（方舟 / OpenAI 兼容）只在这一屏改：账号池那份「新增账号」表单里属于接口账号的整页
     已按用户 2026-10-16 的要求删掉，「类型 / 模型对照 / 出图带水印」三样一并去掉，不再搬来搬去。
     左边「账号管理器」那份抽屉只剩网页账号（豆包 / DOLA / GPT / Muse）用：登录地址、Cookie、自动去水印
     （「低风险」那颗筛选框连这个标记一起按用户 2026-10-19 的要求删了 —— 它只有那一处用处）。
     桌面版的路径 / 版本由主进程报过来（渲染进程没有 nodeIntegration，自己看不到）。
     ------------------------------------------------------------------ */

  var app = null, el = null, navEl = null, listEl = null, bodyEl = null;
  var page = 'api', env = null, envTried = false;
  /* 这一屏的临时视图状态（不写进账号）：shown2 / shown3 = 哪条账号的密钥 / 地址正显示着原文，
     folded = 哪个分组收起来了，msg = 检测 / 同步的结果话，busy = 哪条正在跑，
     sel = 每一页中间那列选中了哪一条，lq = 中间那列的搜索框里的字 */
  var shown2 = {}, shown3 = {}, folded = {}, msg = {}, busy = {};
  var sel = { api: '', image: '', video: '' }, lq = { api: '', image: '', video: '' };
  /* ---------------- 草稿 ----------------
     用户 2026-10-16 要卡头那颗「保存」：在这张卡上打的字先进草稿，点了保存才写进账号库。
     draft[账号 id] 只存"跟库里不一样"的那几个字段，改回原样会自动撤下 —— 全一样就不算改过。
     走草稿的：名字 / 密钥 / API 地址 / 模型清单（含两颗胶囊、加行删行）。
     立即生效的：启用开关、检测、同步模型、设为这一家的默认、删除。
     关面板不清草稿：它挂在这个模块上，重开设置还在，只是标着「未保存」。 */
  var draft = {};
  var DRAFTED = ['name', 'apiKey', 'base', 'models'];

  function cloneModels(arr) {
    return (arr || []).map(function (m) { return Object.assign({}, m); });
  }

  /** 屏幕上该显的那一份：库里的值 + 没保存的草稿盖在上面 */
  function viewOf(acc) {
    var d = draft[acc.id];
    return d ? Object.assign({}, acc, d) : acc;
  }

  function isDirty(id) { return !!draft[id]; }

  /** 写一格草稿；和库里的一样了就把这一格从草稿里撤掉，草稿空了就不算改过 */
  function setDraft(id, k, v) {
    var acc = AC.Accounts.byId(id);
    if (!acc) return;
    var d = draft[id];
    if (!d) d = draft[id] = {};
    if (JSON.stringify(acc[k]) === JSON.stringify(v)) delete d[k];
    else d[k] = v;
    if (!Object.keys(d).length) delete draft[id];
  }

  /** 把草稿落进账号库；models 落地后跟着重认一次默认（见 syncDefaults） */
  function commit(id) {
    var d = draft[id], acc = AC.Accounts.byId(id);
    if (!d || !acc) return false;
    var patch = {};
    DRAFTED.forEach(function (k) { if (k in d) patch[k] = d[k]; });
    AC.Accounts.update(id, patch);
    delete draft[id];
    syncDefaults(AC.Accounts.byId(id));
    return true;
  }

  function dirtyCount() { return Object.keys(draft).length; }

  /* 「填了地址 + 密钥就自己去拉模型」：autoTried 记的是这一张卡试过的指纹（地址 + 密钥的样子），
     换了地址或换了密钥会再自动拉一次；autoTimer 是打字之后延迟一下再试，免得每敲一个字问一遍 */
  var autoTried = {}, autoTimer = null;
  /* 从账号池跳过来时要选中并聚焦的那张卡（画完就清，不是一条状态） */
  var focusCard = null;
  var orphanScan = null;
  var updInfo = null, updBusy = false, updChecking = false, updProg = null, updErr = '';

  var PAGES = [
    { id: 'api', label: '模型API' },
    { id: 'image', label: '图片模型' },
    { id: 'video', label: '视频模型' },
    { id: 'text', label: '文本模型' },
    { id: 'chan', label: '默认设置' },
    { id: 'dir', label: '数据目录' },
    { id: 'sound', label: '提示音' },      /* 用户 2026-10-21：提示音挪到数据目录下面 */
    { id: 'update', label: '软件更新' },
    { id: 'about', label: '关于' }
  ];

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function size(bytes) {
    var b = Number(bytes) || 0;
    if (b < 1024) return b + ' B';
    if (b < 1048576) return (b / 1024).toFixed(1) + ' KB';
    if (b < 1073741824) return (b / 1048576).toFixed(1) + ' MB';
    return (b / 1073741824).toFixed(2) + ' GB';
  }

  function kv(k, v) { return '<div class="st-kv"><span>' + esc(k) + '</span><tt>' + v + '</tt></div>'; }

  /* ---------------- 模型API：一行一行照用户给的参考图摆 ----------------
     ① 名字（不填就显示「服务商N」）……… 保存 / 删除
        —— 卡头不写服务商、不放说明段、也没有启用开关了（用户 2026-10-16 一圈一圈划出来的）
     ② 「API 地址」 ③ 地址框（右端里面一颗复制）—— 一家就一个地址，多端点那一套拆了
     ④ 「API 密钥」 ⑤ 密钥框（全程密文：平时 sk****YNf9 这种掩码、点进来换成打点、
     右端那颗眼睛才露原文）+ 框外「换一把」钥匙钮 + 「检测」
     ⑥ 「模型」+ 折叠 / 搜索 / 筛选三颗小图标 ……… 「同步模型」+ 单独的「+」
     ⑦ 分组条（▾ claude） ⑧ 模型行：圆头像 + 模型 ID ……… 图片胶囊 / 视频胶囊 / −
     配色跟着软件现在的深色（用户 2026-10-16 选的：布局照图，颜色不抄浅色）。 */

  var foldAll = false, findOpen = false, wantFilter = 'all', find = '';

  /* 三种能力一表话：「图片模型 / 视频模型 / 文本模型」那三页共用同一套列表和详情，
     差别只在这几个词和"这一家默认"存在哪个字段上（以前到处写 kind === 'video' ? … : …，
     加第三页就会漏一处，所以收成一张表）。 */
  var CAPS = {
    image: { word: '图片', verb: '出图', def: 'model' },
    video: { word: '视频', verb: '出视频', def: 'videoModel' },
    text: { word: '文本', verb: '写字', def: 'textModel' }
  };
  function capWord(kind) { return (CAPS[kind] || CAPS.image).word; }
  function capVerb(kind) { return (CAPS[kind] || CAPS.image).verb; }
  function capDef(kind) { return (CAPS[kind] || CAPS.image).def; }

  /** locked = 只当识别结果看（「图片模型 / 视频模型 / 文本模型」那三页），点不动 */
  function pill(m, k, label, title, locked) {
    return '<button class="st-pill ' + k + (m[k] ? ' on' : '') + '" data-a="cap" data-id="' + esc(m._acc) +
      '" data-i="' + m._i + '" data-k="' + k + '"' + (locked ? ' disabled' : '') + ' title="' + esc(title) + '">' +
      AC.iconSvg(k) + '<span>' + label + '</span></button>';
  }

  function modelRow(m) {
    var letter = String(m.id || '?').replace(/[^a-z0-9]/gi, '').slice(0, 1).toUpperCase() || '·';
    return '<div class="st-mrow">' +
      '<span class="st-av">' + esc(letter) + '</span>' +
      '<input class="st-mid" data-a="mid" data-id="' + esc(m._acc) + '" data-i="' + m._i + '" value="' + esc(m.id) +
        '" spellcheck="false" autocomplete="off">' +
      pill(m, 'image', '图片', '能出图：勾上它的第一个就是接口出图默认用的模型') +
      pill(m, 'video', '视频', '能出视频：勾上它的第一个就是视频默认模型') +
      pill(m, 'text', '文本', '能写字（对话）：勾上它的第一个就是这家默认用来生成文本的模型') +
      '<button class="st-ic2" data-a="delmodel" data-id="' + esc(m._acc) + '" data-i="' + m._i +
        '" title="从清单里去掉">' + AC.iconSvg('minus') + '</button>' +
      '</div>';
  }

  /* 一家就一个地址（用户 2026-10-16 把"添加端点"和每行那颗齿轮都圈掉了）：框里能改、右端一颗复制。
     2026-10-16 又加了两条：地址也跟密钥一样，平时遮着，点进来打点，右边那颗眼睛才露原文；
     眼睛平时就要在（空着的时候也在，跟密钥格同一副长相），复制那颗只在有地址时出现。 */
  function baseRow(acc) {
    var b = String(acc.base || ''), shown = !!shown3[acc.id];
    return '<div class="st-row st-baserow">' +
      '<div class="st-inp"><input data-a="base" data-id="' + esc(acc.id) + '" value="' +
      esc(shown || !b ? b : maskBase(b)) + '" placeholder="https://…/v1" title="平时遮着；点进来打点，右边眼睛才显示原文"' +
      ' autocomplete="off" spellcheck="false">' +
      (b ? '<button class="st-ic2 in" data-a="copybase" data-id="' + esc(acc.id) + '" data-b="' + esc(b) +
        '" title="复制这个地址">' + AC.iconSvg('copy') + '</button>' : '') +
      '<button class="st-ic2 in" data-a="eye2" data-id="' + esc(acc.id) + '" title="显示 / 隐藏地址">' +
      AC.iconSvg(shown ? 'eyeoff' : 'eye') + '</button>' +
      '</div></div>';
  }

  /** 把地址遮起来：留 https:// 头和末尾路径，主机名只留首尾各两个字符、中间打点（长度不变，
      好让人一眼看出"是同一串"）。例：https://jiulicm.cn/v1 → https://ji••••••cn/v1 */
  function maskBase(u) {
    var s = String(u || '');
    var m = s.match(/^(https?:\/\/)?([^/?#]+)(.*)$/i);
    if (!m) return s;
    var host = m[2];
    if (host.length <= 4) return s;
    return (m[1] || '') + host.slice(0, 2) + new Array(host.length - 3).join('•') + host.slice(-2) + m[3];
  }

  function apiCard(acc0) {
    var acc = viewOf(acc0);
    var dirty = isDirty(acc.id);
    var all = acc.models || [], shown = [];
    for (var mi = 0; mi < all.length; mi++) {
      var m = all[mi];
      m._acc = acc.id; m._i = mi;
      if (wantFilter === 'image' && !m.image) continue;
      if (wantFilter === 'video' && !m.video) continue;
      if (wantFilter === 'text' && !m.text) continue;
      if (find && String(m.id).toLowerCase().indexOf(find) < 0) continue;
      shown.push(m);
    }
    var groups = {}, order = [];
    shown.forEach(function (x) {
      var g = String(x.id).split(/[-\/:]/)[0].toLowerCase() || '其它';
      if (!groups[g]) { groups[g] = []; order.push(g); }
      groups[g].push(x);
    });

    var out = '<div class="st-card st-api' + (dirty ? ' dirty' : '') + '" data-id="' + esc(acc.id) + '">' +
      /* 卡头就三样：名字（不填就显示「服务商N」）、保存 / 删除、没了。
         启用开关按用户 2026-10-16 的要求从这里去掉 —— 要 temporarily 停用一家，左边「账号管理器」那张卡上的指示灯点一下就变暗（暗灯 = 停用）。 */
      '<div class="st-apih"><input class="st-name" data-a="rename" data-id="' + esc(acc.id) +
        '" value="' + esc(acc.name || '') + '" maxlength="30" placeholder="' +
        esc('不填就叫「' + AC.Accounts.title(acc) + '」') + '">' +
      '<span class="st-hacts">' +
      '<button class="st-btn save' + (dirty ? ' hot' : '') + '" data-a="save" data-id="' + esc(acc.id) + '"' +
        (dirty ? '' : ' disabled') + ' title="把这张卡上改的字存下来。不点它也不算丢：切到别家、关掉设置，草稿都还在，回来还标着未保存">保存</button>' +
      '<button class="st-btn del" data-a="del" data-id="' + esc(acc.id) +
        '" title="删掉这一条服务商（只删账号记录，画布和素材都不动）">删除</button>' +
      '</span></div>' +
      '<div class="st-lab">API 地址</div>' + baseRow(acc) +
      '<div class="st-lab">API 密钥</div><div class="st-row">' +
      /* 这一格永远能打字，但**平时是密文**：没聚焦写着 sk-p••••9999 这种掩码，点进去打点（看不见字），
         要照着核对就点右边那颗眼睛。以前是"一聚焦就换成原文"，粘一把密钥进去整串摊在屏幕上。 */
      '<div class="st-inp"><input data-a="key" data-id="' + esc(acc.id) + '" type="text" value="' +
        esc(shown2[acc.id] || !acc.apiKey ? (acc.apiKey || '') : AC.Accounts.mask(acc.apiKey)) +
        '" placeholder="sk-…" title="平时是密文：点进来打点，移开遮回 sk-x••••xxxx；要看清就点右边眼睛" autocomplete="off" spellcheck="false">' +
      '<button class="st-ic2 in" data-a="eye" data-id="' + esc(acc.id) + '" title="显示 / 隐藏密钥">' +
        AC.iconSvg(shown2[acc.id] ? 'eyeoff' : 'eye') + '</button></div>' +
      '<button class="st-ic2" data-a="newkey" data-id="' + esc(acc.id) + '" title="换一把新密钥（清空重填）">' +
        AC.iconSvg('key') + '</button>' +
      '<button class="st-btn" data-a="check" data-id="' + esc(acc.id) + '"' + (busy[acc.id] ? ' disabled' : '') + '>检测</button></div>';

    out += '<div class="st-row st-mtool"><span class="st-lab">模型</span>' +
      '<button class="st-ic2" data-a="foldall" data-id="' + esc(acc.id) + '" title="全部收起 / 全部展开">' +
        AC.iconSvg(foldAll ? 'expand' : 'shrink') + '</button>' +
      '<button class="st-ic2' + (find || findOpen ? ' act' : '') + '" data-a="find" data-id="' + esc(acc.id) + '" title="搜索模型">' +
        AC.iconSvg('search') + '</button>' +
      '<button class="st-ic2' + (wantFilter !== 'all' ? ' act' : '') + '" data-a="filter" data-id="' + esc(acc.id) +
        '" title="筛选：' + (wantFilter === 'all' ? '全部（点一下换）' : '只看能' + capVerb(wantFilter) + '的') + '">' +
        AC.iconSvg('funnel') + '</button>' +
      '<span class="st-grow"></span>' +
      '<span class="st-seg"><button class="st-btn" data-a="sync" data-id="' + esc(acc.id) + '"' + (busy[acc.id] ? ' disabled' : '') + '>' +
        AC.iconSvg('sync') + '<span>同步模型</span></button>' +
      '<button class="st-btn sq" data-a="addmodel" data-id="' + esc(acc.id) + '" title="手动加一个模型 ID">' +
        AC.iconSvg('plus') + '</button></span></div>';
    if (find || findOpen) out += '<div class="st-row"><div class="st-inp"><input data-a="findq" data-id="' + esc(acc.id) +
      '" type="text" value="' + esc(find) + '" placeholder="输入模型 ID 里的字，比如 seedream" autocomplete="off"></div></div>';
    if (!all.length) {
      out += (acc.base && acc.apiKey)
        ? '<p class="st-note">正在用 ' + esc(acc.base) + '/models 拉这个账号的模型清单…（没动静的话点「同步模型」再试一次，或者点「+」自己填模型 ID）</p>'
        : '<p class="st-note">把上面的 API 地址和密钥填上、点一下「保存」，这一栏就自己去 {地址}/models 把模型拉回来，不用先选哪一家。' +
          '拉不到（有的服务商不开这个口）就点「+」自己填模型 ID。' +
          '勾了「图片」的第一个就是面板没绑对照时接口出图用的那个，「视频」同理。</p>';
    } else if (!shown.length) {
      out += '<p class="st-note">按现在的筛选 / 搜索没找到模型。<button class="st-link" data-a="clearf" data-id="' +
        esc(acc.id) + '">清掉</button></p>';
    } else {
      out += order.map(function (g) {
        var closed = foldAll || folded[acc.id + '|' + g];
        return '<div class="st-grp"><button class="st-grph" data-a="fold" data-id="' + esc(acc.id) + '" data-g="' + esc(g) + '">' +
          '<span class="st-caret' + (closed ? '' : ' open') + '">' + AC.iconSvg('chevron') + '</span><b>' + esc(g) + '</b>' +
          '<span class="st-dim">' + groups[g].length + '</span></button>' +
          (closed ? '' : groups[g].map(modelRow).join('')) + '</div>';
      }).join('');
      if (shown.length < all.length) out += '<p class="st-note">清单里共 ' + all.length + ' 个，现在显示 ' + shown.length + ' 个。</p>';
    }
    if (msg[acc.id]) out += '<div class="st-msg' + (msg[acc.id].bad ? ' bad' : '') + '">' + esc(msg[acc.id].text) + '</div>';
    return out + '</div>';
  }

  /* ---------------- 三栏的中间那一列 + 右边详情（参考图：左导航 / 中列表 / 右详情） ---------------- */

  function apiAccounts() {
    return AC.Accounts.list().filter(function (a) { return !(AC.ai.PROVIDERS[a.provider] || {}).web; });
  }

  function letterOf(s) {
    var t = String(s || '').replace(/[^a-z0-9\u4e00-\u9fa5]/gi, '');
    return t.slice(0, 1).toUpperCase() || '·';
  }

  /** 中间列顶上那条搜索框（参考图的「搜索模型平台…」） */
  function listHead(ph, which) {
    return '<div class="st-lsrch">' + AC.iconSvg('search') +
      '<input data-a="lq" data-w="' + which + '" value="' + esc(lq[which] || '') +
      '" placeholder="' + ph + '" autocomplete="off" spellcheck="false"></div>';
  }

  /** 那颗亮点说的是"这家到底能不能出图"：地址 + 密钥真从 {地址}/models 拉到过模型才绿，
      拉不到就是灰的（用户 2026-10-16 定的）。看的是库里那份，手打的模型行不算"拉到"。 */
  function gotModels(a) { return !!(a.models && a.models.length); }

  function apiListHtml() {
    var list = apiAccounts(), q = (lq.api || '').toLowerCase();
    var out = list.length ? listHead('搜索服务商…', 'api') : '';
    var rows = list.filter(function (a) {
      if (!q) return true;
      return AC.Accounts.title(viewOf(a)).toLowerCase().indexOf(q) >= 0 ||
        String((AC.ai.PROVIDERS[a.provider] || {}).label || '').toLowerCase().indexOf(q) >= 0;
    });
    out += rows.map(function (a) {
      var v = viewOf(a), pend = isDirty(a.id), nm = AC.Accounts.title(v);
      return '<button class="st-li' + (sel.api === a.id ? ' on' : '') + '" data-a="selapi" data-id="' + esc(a.id) + '">' +
        '<span class="st-av">' + esc(letterOf(nm)) + '</span>' +
        '<span class="st-lt">' + esc(nm) + '</span>' +
        (pend ? '<span class="st-lpend">未保存</span>'
          : '<i class="st-ldot' + (gotModels(a) ? '' : ' off') + '" title="' +
            (gotModels(a) ? '已经拉到模型，能用' : '还没拉到模型：地址和密钥填好点「保存」，或点卡里的「同步模型」') + '"></i>') +
        '</button>';
    }).join('');
    if (list.length && !rows.length) out += '<p class="st-lip">没有对得上的服务商。</p>';
    if (!list.length) out += '<p class="st-lip">还没有服务商，先加一个。</p>';
    return out + '<button class="st-btn wide" data-a="addapi">' + AC.iconSvg('plus') +
      '<span>添加服务商</span></button>';
  }

  function apiDetailHtml() {
    var list = apiAccounts();
    if (!list.length) {
      return '<p class="st-empty">还没有接口账号。点左边「添加服务商」建一张卡，填上你的 API 地址和密钥' +
        '（方舟的 Key 在自己的火山方舟控制台建，别家中转站也一样），模型清单会自己拉回来；' +
        '之后就能在节点面板上选「API生成」出图。</p>';
    }
    var acc = AC.Accounts.byId(sel.api);
    if (!acc || list.indexOf(acc) < 0) { acc = list[0]; sel.api = acc.id; }
    return apiCard(acc);
  }

  /** 所有接口账号里勾了这一项的模型，摊平成「图片模型 / 视频模型」那一页的中间列。
      用 viewOf：卡上刚勾还没保存的那颗，这两页上也得立刻看得到。 */
  function modelRows(kind) {
    var out = [];
    apiAccounts().forEach(function (a) {
      var acc = viewOf(a);
      (acc.models || []).forEach(function (m, i) {
        if (m && m[kind]) out.push({ acc: acc, i: i, m: m, key: acc.id + '|' + i });
      });
    });
    return out;
  }

  /* 这一列那颗点说的是**这条模型用不用**（用户 2026-10-18 给的话：绿 = 被调用、下拉里显示；灰 = 不调用、下拉里不显示），
     跟右上角那颗开关是同一个值（`m.off_类`）。"这条是接口读回来的还是手填的"以前挂在这颗点上，
     现在让位给了用/不用 —— 那件事在「模型API」那张卡的模型行上还看得见。 */
  function isDefOf(kind, r) {
    var f = capDef(kind);
    return !!r.acc[f] && String(r.acc[f]) === r.m.id;
  }

  function modelListHtml(kind) {
    var rows = modelRows(kind), q = (lq[kind] || '').toLowerCase();
    var shown = rows.filter(function (r) {
      return !q || String(r.m.id).toLowerCase().indexOf(q) >= 0 ||
        AC.Accounts.title(r.acc).toLowerCase().indexOf(q) >= 0;
    });
    var out = rows.length ? listHead('搜索模型…', kind) : '';
    out += shown.map(function (r) {
      /* 停用那条照样列着、只是变暗 —— 从这一列里抹掉的话就再也点不回来了 */
      var off = !!r.m['off_' + kind];
      return '<button class="st-li' + (selOf(kind, rows) === r.key ? ' on' : '') + (off ? ' off' : '') +
        '" data-a="selmodel" data-k="' + kind + '" data-id="' + esc(r.acc.id) + '" data-i="' + r.i +
        '" title="' + esc(AC.Accounts.title(r.acc)) + (off ? esc(' · 这条已停用，不进节点面板的模型下拉') : '') + '">' +
        '<span class="st-av">' + esc(letterOf(r.m.id)) + '</span><span class="st-lt">' + esc(r.m.id) + '</span>' +
        /* 那颗点说的是"这条用不用"（用户 2026-10-18 定的话）：绿 = 被调用、下拉里能选到；灰 = 不调用、下拉里没有 */
        '<i class="st-ldot' + (off ? ' off' : '') + '" title="' +
        (off ? '不调用：节点面板的模型下拉里不显示它' : '被调用：节点面板的模型下拉里能选到它') + '"></i></button>';
    }).join('');
    if (!rows.length) {
      out += '<p class="st-lip">还没有能' + capVerb(kind) + '的模型。<br>到「模型API」同步模型，' +
        '再把能' + capVerb(kind) + '的那颗胶囊勾上。</p>' +
        '<button class="st-btn wide" data-a="goto" data-pg="api">' + AC.iconSvg('gear') + '<span>去模型API</span></button>';
    } else {
      if (!shown.length) out += '<p class="st-lip">没有对得上的模型。</p>';
      out += '<p class="st-lip"><i class="st-ldot inline"></i>绿点：模型被调用，下拉模型可显示；' +
        '灰点：模型不调用，下拉模型不显示。</p>';
    }
    return out;
  }

  /** 没手动选过就先落在"某家的默认"那条上，再不行第一条 */
  function selOf(kind, rows) {
    if (sel[kind] && rows.some(function (r) { return r.key === sel[kind]; })) return sel[kind];
    for (var i = 0; i < rows.length; i++) if (isDefOf(kind, rows[i])) return rows[i].key;
    return rows.length ? rows[0].key : '';
  }

  function modelDetailHtml(kind) {
    var word = capWord(kind), f = capDef(kind), verb = capVerb(kind);
    var rows = modelRows(kind);
    if (!rows.length) {
      return '<div class="st-card"><div class="st-h"><b>' + word + '模型</b>' +
        '<span class="st-sub">还没有可选项</span></div><p class="st-note">先在「模型API」里把模型同步进来，' +
        '并勾上「' + word + '」。</p></div>';
    }
    var want = selOf(kind, rows), pick = null;
    rows.forEach(function (r) { if (r.key === want) pick = r; });
    if (!pick) pick = rows[0];
    var acc = pick.acc, m = pick.m;
    m._acc = acc.id; m._i = pick.i;
    var act = AC.Accounts.active();
    var who = AC.Accounts.title(acc);
    var on = !m['off_' + kind];
    var out = '<div class="st-card st-api" data-id="' + esc(acc.id) + '">' +
      /* 头一排：标题（长名字省略号）+ 紧跟它的那张卡的名字（就照「模型API」卡上填的写，不再包一层「服务商」），
         最右边一颗开关 = 这条模型在这一类里用不用（开着亮绿灯、关掉灰灯，默认开着）。 */
      '<div class="st-apih"><b class="st-mtitle" title="' + esc(m.id) + '">' + esc(m.id) + '</b>' +
      '<span class="st-tagx" title="这条来自「模型API」里的：' + esc(who) + '">' + esc(who) + '</span>' +
      '<button class="st-tg' + (on ? ' on' : '') + '" data-a="mtoff" data-id="' + esc(acc.id) +
        '" data-k="' + kind + '" data-i="' + m._i + '" title="' +
        (on ? '开着 = 在用：节点面板「API生成」的模型下拉里有它。点一下停用这一类'
            : '灰着 = 已停用：不进节点面板的模型下拉，这一页还给你列着。点一下恢复在用') + '">' +
      '<i class="k"></i></button></div>' +
      kv('接口地址', '<tt class="st-path">' + esc(acc.base ? maskBase(acc.base) : '（没填）') + '</tt>') +
      kv('密钥', esc(AC.Accounts.mask(acc.apiKey))) +
      kv('这一家默认' + word, esc(String(acc[f] || '（没定）'))) +
      /* 这三颗胶囊在这一页只是"识别结果"，点不动（disabled 进不到 onClick）；要分配去「模型API」那张卡上点 */
      '<div class="st-row st-caprow">' + pill(m, 'image', '图片', '能不能出图 —— 这一页只能看，要点亮去「模型API」那张卡', 1) +
      pill(m, 'video', '视频', '能不能出视频 —— 这一页只能看，要点亮去「模型API」那张卡', 1) +
      pill(m, 'text', '文本', '能不能写字 —— 这一页只能看，要点亮去「模型API」那张卡', 1) + '</div>' +
      /* 备注：一条模型一句，写完移开鼠标就存（这一页没有「保存」那颗）。原来那段说明挪到它下面。 */
      '<div class="st-lab">备注</div><div class="st-row"><div class="st-inp"><input data-a="note" data-id="' +
      esc(acc.id) + '" data-i="' + m._i + '" value="' + esc(m.note || '') +
      '" maxlength="120" placeholder="给这条模型写两句（比如它擅长什么、别拿它出长图）" autocomplete="off" spellcheck="false">' +
      '</div></div>' +
      '<p class="st-note">要' + verb + '，就在节点面板上把账号选成这一家' + (act ? '（当前使用：「' + esc(AC.Accounts.title(act)) + '」）' : '') +
      '。一家里勾了好几条' + word + '模型时，用的是这家当前定下来的那条（上面「这一家默认' + word + '」写着是哪条）；' +
      '把它那颗勾去掉，就自动挪到还勾着的下一条 —— 这些都只能在「模型API」那张卡上调。</p>';
    return out + '</div>';
  }

  /* ---------------- 「默认设置」：新建的卡片默认走哪条路（这一页原来叫「切换渠道」） ----------------
     用户 2026-10-19 要的一颗星：默认豆包生成，切过去之后新建的节点卡片渠道都是 API生成。
     存本机（ac.gen.chan，见 core/prefs.js），不进工程文件 —— 换工程不该把别人的默认带来带去。 */

  function chanHtml() {
    var on = AC.Prefs.chan() === 'api';
    var imgN = AC.Accounts.capModels('image').length, vidN = AC.Accounts.capModels('video').length;
    var out = '<div class="st-card"><div class="st-h"><b>默认设置</b>' +
      '<span class="st-sub">只管新建的卡片，已经建好的不动</span></div>' +
      /* #495：这颗原来是卡片右上角的两态开关（豆包 ↔ API），表达不了第三种「Muse生成」，
         真选了 Muse 它还会显示成"豆包生成"骗人 —— 换成跟「提示音」那颗一样的下拉：
         钮上写**当前选的那一条**，点开三行、选中那行打勾（弹层样式复用 .gp-pop st-pop）。 */
      '<div class="st-selrow"><span>默认生成渠道</span>' +
      '<button class="st-sel st-selbtn" data-a="chan-pop" data-cur="' + esc(AC.Prefs.chan()) + '" ' +
      'title="新建的图片 / 视频 / 文本卡片，面板上那颗渠道下拉就落在这一条"><span class="sb-tx">' +
      esc(AC.Prefs.chanLabel()) + '</span><i class="sb-ar"></i></button></div>' +
      '<p class="st-note">「豆包生成」= 用你登录着的豆包网页账号，按节点面板上的模型 / 比例 / 张数去点它自己的控件；' +
      '「API生成」= 直接调接口（火山方舟 / OpenAI 兼容），要在「模型API」里填好地址、密钥并把模型勾上。</p>' +
      '<p class="st-note">切过去之后：<b>新建</b>的图片 / 视频 / 文本卡片，节点面板上那颗渠道下拉就落在「' +
      esc(AC.Prefs.chanLabel()) + '」；已经建好的卡片保持它自己选过的那一边。' +
      '文本卡片这一颗三种都算：走「豆包生成」= 把连进来的图和这句反推要求发进一条新对话，等豆包写完把那段字读回卡片上；' +
      '走「API生成」= 直接调接口。</p>';
    /* 切到 API生成 却一条模型都没有 = 面板上那颗模型下拉是空的、发送按下去只会有报错。
       先在这儿说清楚缺哪一类，别让画布去演一遍（清单跟面板读的是同一份 AC.Accounts.capModels） */
    if (on && !imgN && !vidN) {
      out += '<p class="st-note"><span class="st-warn">现在一条能用的接口模型都还没有</span>：' +
        '「API生成」发不出去。到「模型API」同步模型，再把图片 / 视频那颗胶囊勾上。</p>' +
        '<div class="st-act"><button class="st-btn" data-a="goto" data-pg="api">' +
        AC.iconSvg('gear') + '<span>去模型API</span></button></div>';
    } else if (on) {
      out += '<p class="st-note">现在接口这边能用的模型：图片 ' + imgN + ' 条 · 视频 ' + vidN + ' 条' +
        '（停用的那几条不算，面板下拉里也不显示它们）。</p>';
    }
    out += '</div>';
    /* 豆包生成视频那一步「确认」谁来做：默认手动，他自己拦一下这一下消耗（用户 2026-10-21 说清了
       页面上是回一句「确认后我再开始生成视频」，要在这条对话里回一句「确认生成视频」才出片） */
    var ac = AC.Prefs.autoConfirm();
    out += '<div class="st-card"><div class="st-h"><b>豆包生成视频 · 确认生成</b>' +
      '<span class="st-sub">只影响「豆包生成」那一条路</span>' +
      '<button class="st-tg' + (ac ? ' on' : '') + '" data-a="confirm" title="' +
      (ac ? '现在是「自动发送」：点一下改成「手动发送」' : '现在是「手动发送」：点一下改成「自动发送」') +
      '"><i class="k"></i></button></div>' +
      kv('确认生成视频', '<b>' + esc(AC.Prefs.confirmLabel()) + '</b>') +
      '<p class="st-note">豆包收到提示词后会先问一句确认（页面上回「确认后我再开始生成视频」，' +
      '或者是摆一颗「确认生成」的钮），你没确认之前它不出片。<br>' +
      '「手动发送」= 话我们替你在<b>同一条对话</b>的输入框里打好（页面给的是那颗钮就把页面停在那条对话上），' +
      '<b>提交那一下由你按</b>。<br>' +
      '「自动发送」= 我们替你在<b>同一条对话</b>的输入框里打「确认生成视频」并发送（页面上给的是那颗钮就直接点掉），一条都不用手点。</p>' +
      '<p class="st-note">这条只管视频。图片那一条豆包不问确认，用不着点。</p></div>';
    return out;
  }

  /* ---------------- 「提示音」：生成完成响哪一声（原来叫「生成完成提示音」） ----------------
     下拉几条现场合成的音效 + 「无音效」。选一条就当场响一声（那一下就是用户手势，浏览器不挡），
     所以不用另配一颗「试听」钮。存 ac.gen.sound。 */

  /* 那颗下拉照「模型下拉」那套弹窗来（.gp-pop + .mi + 选中打勾，朝下展开），不用浏览器原生 <select> ——
     原生那颗在 Windows 上是一坨浅色系统菜单，跟这一屏的深色完全对不上（用户 2026-10-21 指的正是这个）。 */
  var sndPop = null;

  function closeSndPop() { if (sndPop) { sndPop.remove(); sndPop = null; } }

  function openSndPop(btn) {
    var cur = AC.Prefs.sound();
    closeChanPop();          /* 同一屏只留一个弹层 */
    var pop = document.createElement('div');
    pop.className = 'gp-pop st-pop';
    AC.Prefs.SOUNDS.forEach(function (s) {
      var d = document.createElement('div');
      d.className = 'mi' + (s.id === cur ? ' on' : '');
      d.setAttribute('data-snd', s.id);
      var top = document.createElement('span');
      top.className = 'mc-top';
      var nm = document.createElement('span');
      nm.className = 'mc-name';
      nm.textContent = s.label;
      top.appendChild(nm);
      if (s.id === cur) {
        var ck = document.createElement('i');
        ck.className = 'mc-check';
        ck.textContent = '✓';
        top.appendChild(ck);
      }
      d.appendChild(top);
      pop.appendChild(d);
    });
    el.appendChild(pop);
    var br = btn.getBoundingClientRect();
    pop.style.left = Math.round(br.left) + 'px';
    pop.style.top = Math.round(br.bottom + 6) + 'px';
    pop.style.minWidth = Math.round(br.width) + 'px';
    sndPop = pop;
  }

  /* ---------------- #495「默认生成渠道」：三选一的下拉（豆包生成 / API生成 / Muse生成） ----------------
     弹层跟「提示音」那颗、面板上模型那颗是同一套（.gp-pop st-pop + .mi + 选中打勾），不另配样式。
     顺序照 AC.Prefs.CHAN_LABEL 的写法顺序 = 豆包 / API / Muse，跟面板那三行一致。 */
  var chanPop = null;

  function closeChanPop() { if (chanPop) { chanPop.remove(); chanPop = null; } }

  function openChanPop(btn) {
    closeSndPop();          /* 同一屏只留一个弹层，免得两颗下拉同时开着 */
    var cur = AC.Prefs.chan();
    var pop = document.createElement('div');
    pop.className = 'gp-pop st-pop';
    Object.keys(AC.Prefs.CHAN_LABEL).forEach(function (k) {
      var d = document.createElement('div');
      d.className = 'mi' + (k === cur ? ' on' : '');
      d.setAttribute('data-chan', k);
      var top = document.createElement('span');
      top.className = 'mc-top';
      var nm = document.createElement('span');
      nm.className = 'mc-name';
      nm.textContent = AC.Prefs.CHAN_LABEL[k];
      top.appendChild(nm);
      if (k === cur) {
        var ck = document.createElement('i');
        ck.className = 'mc-check';
        ck.textContent = '✓';
        top.appendChild(ck);
      }
      d.appendChild(top);
      pop.appendChild(d);
    });
    el.appendChild(pop);
    var br = btn.getBoundingClientRect();
    pop.style.left = Math.round(br.left) + 'px';
    pop.style.top = Math.round(br.bottom + 6) + 'px';
    pop.style.minWidth = Math.round(br.width) + 'px';
    chanPop = pop;
  }

  function soundHtml() {
    var cur = AC.Prefs.sound();
    var out = '<div class="st-card"><div class="st-h"><b>提示音</b>' +
      '<span class="st-sub">图 / 视频回到卡片上时响一声</span></div>' +
      '<div class="st-selrow"><span>提示音</span>' +
      '<button class="st-sel st-selbtn" data-a="sound-pop" data-cur="' + esc(cur) + '" ' +
      'title="换一条会立刻响一声给你试听"><span class="sb-tx">' + esc(AC.Prefs.soundLabel()) + '</span>' +
      '<i class="sb-ar"></i></button></div>' +
      (cur === 'none'
        ? '<p class="st-note">选了「无音效」：生成完成不出声，卡片该变的样子照常变。</p>'
        : '<p class="st-note">现在选的是「' + esc(AC.Prefs.soundLabel()) + '」：下拉里换一条会立刻响一声给你试听。' +
          '音效是软件现场合成的（WebAudio），软件里不带音频文件。</p>') +
      '<p class="st-note">只有真的成功才响：生成失败不响（失败本来就有红字那句话）。' +
      '选中编组框点「一键生成」时，组里每完成一张各响一声。</p>' +
      '</div>';
    return out;
  }

  /* ---------------- 数据目录 ---------------- */

  function dirHtml() {
    var s = (AC.Media.stats && AC.Media.stats()) || {};
    var secSt = (AC.Accounts.secretState && AC.Accounts.secretState()) || {};
    var projects = AC.Projects.list();
    var projN = projects.filter(function (x) { return x.kind === 'proj'; }).length;
    var dirN = projects.length - projN;
    var out = '';
    if (env) {
      /* 锚点坏掉 = 素材目录退回默认那一个，界面上看着是"换过路径"，其实一整批图都指不到（审计 B13）。
         坏到这一步必须当场说，并告诉他留底的原件在哪。 */
      if (env.mediaAnchor) {
        out += '<div class="st-card"><p class="st-note">⚠ 素材目录的"锚点文件"读不出来了：' + esc(env.mediaAnchor) +
          '<br>这一页显示的' + esc(env.media) + '是默认路径；原来那份原件留在 <tt>' + esc(env.mediaAnchorFile) + '.corrupt</tt>，' +
          '把它内容改对、放回原文件名就恢复。要是素材本来就在默认位置，忽略这条即可。' +
          '</p></div>';
      }
      out += '<div class="st-card"><div class="st-h"><b>工程素材存储路径</b><span class="st-sub">图片 / 视频的真身，工程里只存引用</span></div>' +
        kv('现在存在这里', '<tt class="st-path">' + esc(env.media) + '</tt>') +
        (env.mediaCustom ? kv('默认路径', '<tt class="st-path">' + esc(env.mediaDefault) + '</tt>') : '') +
        kv('里面有多少', env.files + ' 个文件 · ' + size(env.bytes)) +
        '<div class="st-act"><button class="st-btn" data-a="opendir">打开这个文件夹</button>' +
        '<button class="st-btn" data-a="changedir">更改存储路径…</button>' +
        (env.mediaCustom ? '<button class="st-btn" data-a="resetdir">改回默认路径</button>' : '') +
        '<button class="st-btn" data-a="scanorphans">扫描未引用素材</button>' +
        '</div>' +
        (orphanScan ? (
          orphanScan.error ? '<p class="st-note">扫描未通过：' + esc(orphanScan.error) + '</p>'
          : '<div class="st-act" style="margin-top:8px">' +
            '<span class="st-note" style="margin:0">' +
            (orphanScan.orphanCount
              ? '发现 ' + orphanScan.orphanCount + ' 个未引用素材文件（共 ' + size(orphanScan.orphanBytes) + '），可安全移入系统回收站。'
              : '没有发现未引用的孤儿素材文件（共扫描 ' + orphanScan.totalFiles + ' 个文件）。') +
            '</span>' +
            (orphanScan.orphanCount ? '<button class="st-btn" data-a="pruneorphans">清理到回收站</button>' : '') +
            '</div>'
        ) : '') +
        '<p class="st-note">改路径是先把现在这个文件夹里的素材一个个<b>复制</b>到新文件夹，原来那份不删 —— ' +
        '新位置在外接盘上、哪天没插上，点「改回默认路径」就回到原来那一份。' +
        '卡片上记的地址不带目录，换完照常读得出，工程不用重开。</p></div>';
    } else if (AC.desktopApi()) {
      out += '<div class="st-card"><div class="st-h"><b>工程素材存储路径</b><span class="st-sub">正在问主进程…</span></div></div>';
    } else {
      out += '<div class="st-card"><div class="st-h"><b>工程素材存储路径</b><span class="st-sub">浏览器版</span></div>' +
        kv('现在存在这里', '这个浏览器的 IndexedDB（库名 ac-media）') +
        '<p class="st-note">这一档要桌面版才改得动：浏览器管不了硬盘上的文件夹，' +
        '而且换浏览器、清站点数据就会丢；桌面版才是落到你自己硬盘上的文件。</p></div>';
    }
    out += '<div class="st-card"><div class="st-h"><b>这一趟会话里的媒体库</b><span class="st-sub">内存里缓存 + 小图档</span></div>' +
      kv('内存里原图', (s.cached || 0) + ' 张 · ' + size(s.bytes)) +
      kv('小图档', (s.thumbs || 0) + ' 张') +
      kv('已在磁盘上', (s.文件 || 0) + ' 张') +
      kv('后端', esc(s.后端 || '还没写过')) +
      '</div>';
    out += '<div class="st-card"><div class="st-h"><b>工程</b><span class="st-sub">每个项目一份独立存档，都在本机</span></div>' +
      (env && env.projectsDir ? kv('工程存档目录', '<tt class="st-path">' + esc(env.projectsDir) + '</tt>') : '') +
      kv('项目 / 文件夹', projN + ' 个 / ' + dirN + ' 个') +
      kv('当前项目', esc(app.doc.title || '（未命名）')) +
      '<div class="st-act"><button class="st-btn" data-a="export">导出工程 JSON</button>' +
      '<button class="st-btn" data-a="import">打开工程 JSON…</button>' +
      /* 整幅画布导出 PNG：原来只在画布空白处右键菜单里有一颗，2026-10-21 他把那一排删了 ——
         这是它唯一的入口，搬到这里跟导出 / 打开工程并排，不留成孤儿 */
      '<button class="st-btn" data-a="exportpng">导出 PNG</button></div>' +
      '<p class="st-note">删项目只删这一份画布内容，素材字节一律留着 —— 撤销和别的项目可能还指着同一张图。</p>' +
      '<p class="st-note">接口密钥怎么存：<b>' + esc(secSt.加密 || '没报') + '</b>' +
      (secSt.能用 ? '：库里只留密文（拷到别的机器 / 别的 Windows 账户都解不开），界面那一行照旧是掩码。'
                  : '：这台机器给不了加密，所以库里就是明文（原因：' + esc(secSt.原因 || '没报') + '）。') + '</p></div>';
    return out;
  }

  /* ---------------- 关于 ---------------- */

  function aboutHtml() {
    return '<div class="st-card"><div class="st-h"><b>出图两条路</b></div>' +
      '<p class="st-note">「豆包生成」= 用你登录着的豆包网页账号，按节点面板上的模型 / 比例 / 张数去点它自己的控件；' +
      '「API生成」= 直接调接口（火山方舟 / OpenAI 兼容），要填 API Key 和模型 ID。</p></div>' +
      '<div class="st-card"><div class="st-h"><b>常用快捷键</b></div>' +
      '<div class="st-keys">' +
      '<span><tt>滚轮</tt>平移</span><span><tt>Ctrl + 滚轮</tt>缩放</span><span><tt>空格 / 中键</tt>拖动画布</span>' +
      '<span><tt>Ctrl + Z</tt>撤销</span><span><tt>Ctrl + Shift + Z</tt>重做</span><span><tt>Ctrl + C / V</tt>复制 / 粘贴</span>' +
      '<span><tt>Ctrl + S</tt>导出工程</span><span><tt>Ctrl + O</tt>打开工程</span><span><tt>Ctrl + 2</tt>适应画布</span>' +
      '<span><tt>Ctrl + 3</tt>聚焦选中（卡片摆正中、占画布 50%）</span>' +
      '<span><tt>Ctrl + Enter</tt>发送这一张（生成面板那颗发送钮的快捷键）</span>' +
      '<span><tt>Delete</tt>删除选中</span><span><tt>双击卡片</tt>播放 / 改文字</span><span><tt>双击名字行</tt>改名字</span>' +
      '</div></div>';
  }

  /* ---------------- 软件更新（参考 SanTian-Singbox：GitHub Releases 检测 + 断点下载 + SHA-256 校验 + 拉起安装） ---------------- */

  function updateHtml() {
    var curVer = String((env && env.version) || '1.0.0').replace(/^v/i, '');
    var repoUrl = 'https://github.com/santian666/SanTian-Canvas/releases';
    var statusText = '点击「检查更新」获取线上最新版本信息';
    if (updChecking) statusText = '正在连接 GitHub 检查最新版本…';
    else if (updErr) statusText = updErr;
    else if (updInfo) {
      if (updInfo.status === 'update_available') statusText = '发现可用新版本：' + esc(updInfo.latestVersion);
      else if (updInfo.status === 'check_failed') statusText = updInfo.message || '检查软件更新失败';
      else statusText = (updInfo.message || '当前已是最新版本') + '（v' + esc(curVer) + '）';
    }

    var out = '<div class="st-card"><div class="st-h"><b>软件版本与更新检测</b>' +
      '<span class="st-sub">GitHub Releases</span></div>' +
      kv('当前版本', 'v' + esc(curVer)) +
      kv('更新仓库', '<tt class="st-path">santian666/SanTian-Canvas</tt>') +
      kv('更新状态', esc(statusText)) +
      '<div class="st-act">' +
      '<button class="st-btn" data-a="checkupdate"' + (updChecking || updBusy ? ' disabled' : '') + '>' +
      (updChecking ? '检查中…' : '检查更新') + '</button>' +
      '<button class="st-btn" data-a="openreleases">打开发布页</button>' +
      '</div></div>';

    if ((updInfo && updInfo.available) || updBusy || updProg) {
      var info = updInfo || {};
      var newVer = String(info.latestVersion || '').replace(/^v/i, '') || '最新';
      var pct = updProg ? Math.min(100, Math.max(0, Math.round(updProg.percent || 0))) : 0;
      var progMsg = updProg && updProg.message ? updProg.message : (updBusy ? '正在准备更新…' : '');
      var speed = updProg && updProg.speedString ? ' · ' + updProg.speedString : '';
      out += '<div class="st-card"><div class="st-h"><b>发现软件新版本</b>' +
        '<span class="st-sub">v' + esc(curVer) + ' → v' + esc(newVer) + '</span></div>' +
        (info.assetName ? kv('安装包', '<tt class="st-path">' + esc(info.assetName) + '</tt>' +
          (info.assetSize ? '（' + size(info.assetSize) + '）' : '')) : '') +
        (info.publishedAt ? kv('发布时间', esc(String(info.publishedAt).slice(0, 19).replace('T', ' '))) : '') +
        '<div class="st-upd-notes">' + esc((info.releaseNotes && info.releaseNotes.trim()) ? info.releaseNotes.trim() : '暂无详细更新说明') + '</div>' +
        ((updBusy || updProg) ? (
          '<div class="st-prog-box">' +
          '<div class="st-prog-head"><span>' + esc(progMsg) + esc(speed) + '</span><span>' + pct + '%</span></div>' +
          '<div class="st-prog-track"><div class="st-prog-bar" style="width:' + pct + '%"></div></div>' +
          '</div>'
        ) : '') +
        '<div class="st-act" style="margin-top:12px">' +
        '<button class="st-btn st-btn-primary" data-a="applyupdate"' + (updBusy ? ' disabled' : '') + '>' +
        (updBusy ? '正在更新…' : (updErr ? '重试更新' : '立即更新')) + '</button>' +
        '</div></div>';
    }
    return out;
  }

  /* ---------------- 渲染 ---------------- */

  function body() {
    if (!bodyEl) return;
    closeSndPop();          /* 整栏要重画：弹层是挂在面板上的，不跟着收就会飘在错位置 */
    closeChanPop();         /* #495 渠道那颗同理 */
    var list = '', detail = '';
    if (page === 'api') { list = apiListHtml(); detail = apiDetailHtml(); }
    else if (CAPS[page]) { list = modelListHtml(page); detail = modelDetailHtml(page); }
    else if (page === 'chan') detail = chanHtml();
    else if (page === 'sound') detail = soundHtml();
    else if (page === 'update') detail = updateHtml();
    else detail = page === 'dir' ? dirHtml() : aboutHtml();
    listEl.innerHTML = list;
    /* 默认设置 / 提示音 / 数据目录 / 关于没有中间列：整栏收掉，右边铺满（跟原来两栏一个样） */
    listEl.className = 'st-list' + (list ? '' : ' off');
    bodyEl.innerHTML = detail;
    var items = navEl.querySelectorAll('[data-pg]');
    for (var i = 0; i < items.length; i++) {
      items[i].classList.toggle('on', items[i].getAttribute('data-pg') === page);
    }
    revealCard();
    /* 这一屏一亮起来 / 重画之后，地址 + 密钥齐了又还没模型的卡会自己去拉一次（延迟一点，别在渲染里同步发请求） */
    if (page === 'api') armAuto(400);
  }

  /** 从账号池那边跳过来（或刚点完「＋ 添加服务商」）：选中那张卡、光标进名字框 */
  function revealCard() {
    if (!focusCard) return;
    var id = focusCard;
    focusCard = null;
    var card = bodyEl.querySelector('.st-api[data-id="' + id + '"]');
    if (!card) return;
    card.scrollIntoView({ block: 'nearest' });
    var nm = card.querySelector('[data-a="rename"]');
    if (nm) { nm.focus(); nm.select(); }
  }

  function say(id, text, bad) {
    msg[id] = { text: text, bad: !!bad };
    if (page === 'api') body();
  }

  function askEnv() {
    var d = AC.desktopApi();
    if (envTried || !d || !d.envInfo) { body(); return; }
    envTried = true;
    Promise.resolve(d.envInfo()).then(function (r) { env = r || null; body(); }, function () { body(); });
  }

  function show(id, card) {
    if (id) page = id;
    if (card) { page = 'api'; sel.api = card; }
    focusCard = card || null;
    el.classList.add('on');
    body();
    if (page !== 'api') askEnv();
  }

  function hide() {
    /* 关面板不清草稿：回来还在，只是标着未保存 —— 但得吭一声，别让人以为关了就已经存了 */
    var n = dirtyCount();
    el.classList.remove('on');
    if (n) app.ui.toast('有 ' + n + ' 张卡改了还没保存：回到「设置 · 模型API」还看得到，点「保存」才算落库', 1);
  }

  /* ---------------- 动作 ---------------- */

  /** 勾了「图片」的模型 = 接口出图默认用的那个（面板名字没绑对照时才轮到它，见 AC.ai.modelFor）。
      「图片模型 / 视频模型」那一页可以点名要哪一条 —— 那条只要还勾着就不许被这里抢走，
      否则用户在独立页里选的默认，一回卡上点胶囊就被冲掉了。 */
  function pickKeep(cur, rows) {
    for (var i = 0; i < rows.length; i++) if (rows[i].id === cur) return cur;
    return rows[0].id;
  }

  function syncDefaults(acc) {
    var img = (acc.models || []).filter(function (m) { return m.image; });
    var vid = (acc.models || []).filter(function (m) { return m.video; });
    var txt = (acc.models || []).filter(function (m) { return m.text; });
    var patch = {};
    if (img.length) patch.model = pickKeep(acc.model, img);
    if (vid.length) patch.videoModel = pickKeep(acc.videoModel, vid);
    if (txt.length) patch.textModel = pickKeep(acc.textModel, txt);
    if (patch.model || patch.videoModel || patch.textModel) AC.Accounts.update(acc.id, patch);
  }

  /** 改「模型清单」这一族：先进草稿，点保存才落库。清单里那条要是当前默认，勾掉它就把默认一起撤下来 */
  function writeModels(id, models) { setDraft(id, 'models', cloneModels(models)); }

  /** 勾 / 去勾某条模型的「图片」「视频」—— 卡里和独立页里那颗是同一个动作 */
  function toggleCap(b) {
    var id = b.getAttribute('data-id'), acc = AC.Accounts.byId(id);
    if (!acc) return;
    var k = b.getAttribute('data-k');
    var arr = cloneModels(viewOf(acc).models);
    var one = arr[+b.getAttribute('data-i')];
    if (!one) return;
    one[k] = !one[k];
    writeModels(id, arr);
    AC.Pool.refresh();
    body();
  }

  /** 「图片模型 / 视频模型 / 文本模型」那三页要写的格（右上角那颗开关、备注）：**直接落库**。
      那三页上没有「保存」那颗，写进草稿就等于永远不生效（面板的模型下拉读的是库里那份）。
      草稿里正改着同一份 models 的话，那一格跟着同步，别让两边对不上。 */
  function writeModelField(id, i, k, v) {
    var acc = AC.Accounts.byId(id);
    var one = acc && (acc.models || [])[i];
    if (!one) return false;
    one[k] = v;
    var d = draft[id] && draft[id].models;
    if (d && d[i]) d[i][k] = v;
    AC.Accounts.save();
    return true;
  }

  /** 右上角那颗：这一条模型在**这一类**里用不用。停用 = 不进节点面板的模型下拉；
      中间那一列还给它留着（暗着），不然再也点不回来。 */
  function toggleModelOn(b) {
    var k = b.getAttribute('data-k');
    var id = b.getAttribute('data-id'), i = +b.getAttribute('data-i');
    var acc = AC.Accounts.byId(id), one = acc && (viewOf(acc).models || [])[i];
    if (!one) return;
    writeModelField(id, i, 'off_' + k, !one['off_' + k]);
    AC.Pool.refresh();
    body();
  }

  function runAsync(acc, kind, text, fn) {
    busy[acc.id] = kind;
    say(acc.id, text);
    Promise.resolve().then(fn).then(function (r) {
      busy[acc.id] = '';
      return r;
    }, function (e) {
      busy[acc.id] = '';
      return { ok: false, error: (e && e.message) || String(e) };
    }).then(function (r) {
      if (!r) return;                     /* 自动那一路没拉到不出声，返回 null 就是"什么都别说" */
      if (r.ok) say(acc.id, r.report, false);
      else say(acc.id, r.error || '没成功', true);
    });
  }

  function doCheck(acc) {
    var v = viewOf(acc);
    /* 回报里一律不印地址（用户 2026-10-16 圈掉了那句「用的地址 …」）：屏幕上要看的都是遮过的 */
    runAsync(v, 'check', '正在问 ' + (v.base ? maskBase(v.base) : '（没有地址）') + ' …', function () {
      return AC.ai.check(v).then(function (r) {
        if (!r.ok) return { ok: false, error: '不通：' + r.error };
        return { ok: true, report: '通了 · 这个地址的 /models 给了 ' + r.count + ' 个模型' +
          (r.count ? '（点「同步模型」收进来）' : '（模型列表是空的）') };
      });
    });
  }

  /** 拉模型：手动点「同步模型」，或地址 + 密钥存好了又还没模型时自动跑一次（auto = true）。
      「同步」是点一下就该看到结果的动作，所以它**直接落库**（顺带把草稿里那份 models 撤下来，
      因为拉回来的这份已经含屏幕上那些勾）；打字那一族还是要按保存。 */
  function doSync(acc0, auto) {
    var acc = viewOf(acc0);
    runAsync(acc, 'sync', '正在拉模型列表…', function () {
      return AC.ai.check(acc).then(function (r) {
        if (!r.ok) {
          if (auto) return null;          /* 自动那趟不吭声：地址改对了会再试，也可以自己点「同步模型」 */
          return { ok: false, error: '拉不到：' + r.error };
        }
        var merged = AC.ai.mergeModels(acc, r.ids);
        var before = (acc.models || []).length;
        var nI = merged.filter(function (m) { return m.image; }).length;
        var nV = merged.filter(function (m) { return m.video; }).length;
        AC.Accounts.update(acc.id, { models: merged });
        if (draft[acc.id]) { delete draft[acc.id].models; if (!Object.keys(draft[acc.id]).length) delete draft[acc.id]; }
        syncDefaults(AC.Accounts.byId(acc.id));
        return { ok: true, report: (auto ? '地址和密钥一对上就自动拉了 ' : '拉到 ') + r.count + ' 个（原来清单里 ' + before +
          ' 个）· 认作出图 ' + nI + ' 个、出视频 ' + nV + ' 个' +
          (nI || nV ? '' : '（一个都没认出来，自己点那两颗胶囊勾上）') };
      });
    });
  }

  function fingerprint(acc) {
    var k = String(acc.apiKey || '');
    return String(acc.base || '') + '#' + k.length + '#' + k.slice(-4);
  }

  /** 「直接根据 API 地址和密钥获取模型」：地址和密钥都**存好了**、清单还是空，就自己去拉一次，
      不用先点「检测」再点「同步模型」。换地址 / 换密钥会再试一回；每张卡每种指纹只自动跑一次。
      有草稿的卡跳过：那串地址还没按保存，不该拿它去发请求，也不该让拉回来的清单盖掉草稿。 */
  function autoSync() {
    if (page !== 'api' || !AC.Settings.isOpen()) return;
    AC.Accounts.list().forEach(function (acc) {
      if ((AC.ai.PROVIDERS[acc.provider] || {}).web) return;
      if (busy[acc.id] || (acc.models || []).length || draft[acc.id]) return;
      if (!acc.base || !acc.apiKey) return;
      var fp = fingerprint(acc);
      if (autoTried[acc.id] === fp) return;
      autoTried[acc.id] = fp;
      doSync(acc, true);
    });
  }

  function armAuto(ms) {
    clearTimeout(autoTimer);
    autoTimer = setTimeout(autoSync, ms == null ? 900 : ms);
  }

  function onNav(e) {
    var b = e.target.closest('[data-pg]');
    if (!b) return;
    page = b.getAttribute('data-pg');
    body();
    if (page !== 'api') askEnv();
  }

  function onInput(e) {
    var t = e.target, a = t.getAttribute('data-a');
    if (!a) return;
    /* 中间那一列的搜索框：三页都有，重画之后要把光标放回原来那一格 */
    if (a === 'lq') {
      var w = t.getAttribute('data-w');
      lq[w] = t.value;
      body();
      var back = listEl.querySelector('[data-a="lq"][data-w="' + w + '"]');
      if (back) { back.focus(); back.setSelectionRange(back.value.length, back.value.length); }
      return;
    }
    if (page !== 'api') return;
    var acc = AC.Accounts.byId(t.getAttribute('data-id'));
    if (!acc) return;
    var v = viewOf(acc);          /* 读屏幕上的那一份（草稿 + 库），写才写进草稿 */
    /* 打字只进草稿：按「保存」才落库（也不会在你还没打完的时候就去拉模型） */
    if (a === 'key') setDraft(acc.id, 'apiKey', t.value.trim());
    else if (a === 'findq') {
      find = t.value.trim().toLowerCase();
      body();
      var again = fieldOf('findq', acc.id);
      if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); }
      return;
    }
    else if (a === 'rename') setDraft(acc.id, 'name', t.value);
    else if (a === 'mid') {
      var ms = cloneModels(v.models);
      var one = ms[+t.getAttribute('data-i')];
      if (!one) return;
      one.id = t.value.trim();
      setDraft(acc.id, 'models', ms);
    } else if (a === 'base') {
      setDraft(acc.id, 'base', t.value.trim().replace(/\/+$/, ''));
    } else { paintDirty(); return; }
    paintDirty();
  }

  /** 备注那一格：写完移开（或回车）就落库 —— 那三页上没有「保存」那颗。
      故意不重画：重画会把光标弄丢，字还没打完就跳了。 */
  function onChange(e) {
    var t = e.target;
    if (!t || !t.getAttribute) return;
    if (t.getAttribute('data-a') === 'note') {
      writeModelField(t.getAttribute('data-id'), +t.getAttribute('data-i'), 'note', String(t.value || '').trim());
    }
  }

  /** 中间那一列单独重画（改名字时让列表跟着走，又不动右边正在打字的那一格） */
  function renderList() {
    if (page === 'api' && listEl) listEl.innerHTML = apiListHtml();
  }

  /** 只刷"改过了"这个记号，不重画右边：正在打字的那一格一飞掉光标就没了。
      中间那一列可以整列重画（里面没有正在打字的东西），所以名字 / 未保存 / 那颗点都跟着刷新。 */
  function paintDirty() {
    if (!bodyEl) return;
    [].forEach.call(bodyEl.querySelectorAll('.st-api'), function (c) {
      var on = isDirty(c.getAttribute('data-id'));
      c.classList.toggle('dirty', on);
      var sv = c.querySelector('[data-a="save"]');
      if (sv) { sv.classList.toggle('hot', on); sv.disabled = !on; }
    });
    renderList();
  }

  /* 密钥和地址这两格一模一样：平时（没聚焦）写着遮过的样子，点进来换成真值 + 打点（看得见长度、看不见内容），
     移开又遮回去；各自那颗眼睛管的是"连打点都不要，一直看得见"。
     读的都是屏幕上那一份（草稿优先），不然刚打的字一移开就被库里那份顶掉了。 */
  function secretOf(a, v) { return a === 'key' ? (v.apiKey || '') : (v.base || ''); }
  function hideOf(a, s) { return a === 'key' ? AC.Accounts.mask(s) : maskBase(s); }
  function isShown(a, id) { return (a === 'key' ? shown2 : shown3)[id]; }

  function onSecIn(e) {
    var t = e.target, a = t.getAttribute('data-a');
    if (a !== 'key' && a !== 'base') return;
    var acc = AC.Accounts.byId(t.getAttribute('data-id'));
    if (!acc) return;
    t.value = secretOf(a, viewOf(acc));
    if (!isShown(a, acc.id)) t.classList.add('sec');
  }

  function onSecOut(e) {
    var t = e.target, a = t.getAttribute('data-a');
    if (a !== 'key' && a !== 'base') return;
    t.classList.remove('sec');
    var acc = AC.Accounts.byId(t.getAttribute('data-id'));
    if (!acc || isShown(a, acc.id)) return;
    var s = secretOf(a, viewOf(acc));
    t.value = s ? hideOf(a, s) : '';
  }

  function copyText(s) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(s).then(function () { return true; }, function () { return false; });
    }
    return Promise.resolve(false);
  }

  /** 重画之后按 data-a + 账号 id 找回那一格：几张卡同时在页上，不能用固定 id */
  function fieldsOf(action, id) {
    var list = bodyEl ? [].slice.call(bodyEl.querySelectorAll('[data-a="' + action + '"]')) : [];
    return list.filter(function (x) { return x.getAttribute('data-id') === id; });
  }

  function fieldOf(action, id) { return fieldsOf(action, id)[0] || null; }

  /* 卡头那颗「删除」：只删这一条账号记录，画布和素材都不动。
     （原来这颗藏在标题齿轮的菜单里，用户 2026-10-16 要它摆到明面上，那颗齿轮就一并去了。） */
  function delAcc(id) {
    var acc = AC.Accounts.byId(id);
    if (!acc) return;
    var nm = AC.Accounts.title(viewOf(acc));
    if (!window.confirm('删掉「' + nm + '」？只删这一条账号记录，画布和素材都不动。')) return;
    delete draft[id];
    AC.Accounts.remove(id);
    if (sel.api === id) sel.api = '';
    AC.Pool.refresh();
    body();
  }

  /** 「＋ 添加服务商」= 直接建一张空的接口卡（不弹表单、也不预设任何家的地址和类型）：
      用户填什么地址就是什么家，密钥填上就自动去 {地址}/models 拉一次（见 autoSync）。 */
  function addProvider() {
    var made = AC.Accounts.add({
      name: '', provider: 'openai', base: '', apiKey: '',
      model: '', videoModel: '', models: [], enabled: true, status: '未测试', note: ''
    });
    AC.Pool.refresh();
    sel.api = made.id;
    focusCard = made.id;
    body();
  }

  /** 「工程素材存储路径」那颗「更改」：桌面版弹一次"选文件夹"，主进程先把旧文件夹里的素材
      一个个复制到新文件夹，全副本都成了才换地址（传空 = 改回默认）。
      成功之后重新问一遍 envInfo —— 路径、文件数都变了。
      按钮在原地写成「正在复制…」是故意留的：几千个文件要跑一会儿，得让人看见软件还在干活。 */
  function changeMediaDir(btn, toDefault) {
    var d = AC.desktopApi();
    var back = btn.textContent;
    if (!d || !d.setMediaDir) return app.ui.toast('改「工程素材存储路径」要桌面版：浏览器管不了硬盘上的文件夹', 1);
    var apply = function (dir) {
      btn.disabled = true;
      btn.textContent = '正在复制素材…';
      var done = function (msg, bad) {
        btn.disabled = false;
        btn.textContent = back;
        if (msg && bad) app.ui.toast(msg, 1);   /* 换成了哪个目录不响（他自己挑的）；没换成必须响 */
      };
      return Promise.resolve(d.setMediaDir(dir)).then(function (r) {
        if (!r || r.error) return done('没换成：' + ((r && r.error) || '未知原因'), true);
        done('素材改存在 ' + r.dir + '（复制过去 ' + r.copied + ' 个，那边本来就有 ' + r.kept + ' 个；原处那份没删）');
        env = null; envTried = false; askEnv();
      }, function (e) { done('没换成：' + String((e && e.message) || e), true); });
    };
    if (toDefault) return apply('');
    if (!d.pickDir) return app.ui.toast('这版软件没有选文件夹的入口', 1);
    return Promise.resolve(d.pickDir('选一个文件夹存放工程素材')).then(function (p) {
      if (!p || !p.dir) return;                 /* 取消：什么都不动 */
      return apply(p.dir);
    });
  }

  function onClick(e) {
    /* #495：渠道弹层里挑了一条 —— 落库、收弹层、重画（钮上那行字要跟着换）。
       只重画这一屏，不动别的；已经建好的卡片保持它自己选过的那一边（这句话原来就写在卡片里）。 */
    var cr = e.target.closest ? e.target.closest('[data-chan]') : null;
    if (cr) {
      AC.Prefs.setChan(cr.getAttribute('data-chan'));
      closeChanPop();
      body();
      return;
    }
    /* 弹层里挑了一条：落库 + 当场响一声试听，然后收弹层、重画（按钮上那行字要跟着换） */
    var sr = e.target.closest ? e.target.closest('[data-snd]') : null;
    if (sr) {
      AC.Prefs.setSound(sr.getAttribute('data-snd'));
      AC.Prefs.play();
      closeSndPop();
      body();
      return;
    }
    var b = e.target.closest('[data-a]');
    if (!b) {
      if (sndPop) { closeSndPop(); return; }   /* 点外面先收弹层，别顺手把整个设置收掉 */
      if (chanPop) { closeChanPop(); return; } /* #495 同上：渠道那颗弹层开着时，点外面只收弹层 */
      if (e.target === el) hide();          /* 点遮罩（面板外面）收回 */
      return;
    }
    var a = b.getAttribute('data-a'), id = b.getAttribute('data-id');
    if (a === 'close') return hide();
    if (a === 'sound-pop') {
      var reopen = !sndPop;
      closeSndPop();
      if (reopen) openSndPop(b);
      return;
    }
    if (a === 'chan-pop') {                    /* #495：同一颗再点一下就收起来 */
      var reopenC = !chanPop;
      closeChanPop();
      if (reopenC) openChanPop(b);
      return;
    }
    if (page === 'dir') {
      if (a === 'export') return app.storage.exportJSON();
      if (a === 'import') return app.storage.pickAndImport();
      if (a === 'exportpng') return app.storage.exportPNG(2, false);
      if (a === 'opendir') {
        var d = AC.desktopApi();
        if (!d || !d.openMediaDir) return app.ui.toast('浏览器版没有本地文件夹：素材存在浏览器自己的存储里', 1);
        return Promise.resolve(d.openMediaDir()).then(function (r) {
          if (r && r.ok === false) app.ui.toast('打不开那个文件夹：' + (r.error || '未知原因'), 1);
        });
      }
      if (a === 'changedir') return void changeMediaDir(b, false);
      if (a === 'resetdir') return void changeMediaDir(b, true);
      if (a === 'scanorphans') {
        var dm = AC.desktopApi();
        if (!dm || !dm.mediaScanOrphans) return app.ui.toast('扫描未引用素材需要桌面版支持', 1);
        var live = AC.Media.collectLiveRefs ? AC.Media.collectLiveRefs(app) : { refs: [], unreadableProjects: [] };
        if (live.unreadableProjects && live.unreadableProjects.length) {
          orphanScan = { error: '存在无法读取的工程（' + live.unreadableProjects.join('、') + '），为避免误删已暂停清理' };
          return body();
        }
        b.disabled = true;
        b.textContent = '扫描中…';
        return Promise.resolve(dm.mediaScanOrphans(live.refs, 0)).then(function (r) {
          orphanScan = r || { totalFiles: 0, orphanCount: 0, orphanBytes: 0, files: [] };
          body();
        }, function (err) {
          orphanScan = { error: String((err && err.message) || err) };
          body();
        });
      }
      if (a === 'pruneorphans') {
        var dp = AC.desktopApi();
        if (!dp || !dp.mediaPruneOrphans || !orphanScan || !orphanScan.files || !orphanScan.files.length) return;
        if (!window.confirm('确认将 ' + orphanScan.orphanCount + ' 个未引用素材（' + size(orphanScan.orphanBytes) + '）移入系统回收站？')) return;
        var names = orphanScan.files.map(function (f) { return f.name; });
        b.disabled = true;
        b.textContent = '清理中…';
        return Promise.resolve(dp.mediaPruneOrphans(names)).then(function (r) {
          orphanScan = null;
          env = null; envTried = false; askEnv();
          app.ui.toast('已清理 ' + ((r && r.removed) || 0) + ' 个未引用素材，释放 ' + size((r && r.freedBytes) || 0));
          body();
        }, function (err) {
          app.ui.toast('清理失败：' + String((err && err.message) || err), 1);
          body();
        });
      }
      return;
    }
    if (page === 'update') {
      var du = AC.desktopApi();
      if (a === 'openreleases') {
        var url = (updInfo && updInfo.htmlUrl) || 'https://github.com/santian666/SanTian-Canvas/releases';
        if (du && du.openExternal) du.openExternal(url);
        else window.open(url, '_blank');
        return;
      }
      if (a === 'checkupdate') {
        if (!du || !du.updateCheck) return app.ui.toast('软件更新功能需要桌面版支持', 1);
        updChecking = true; updErr = ''; updProg = null;
        body();
        return Promise.resolve(du.updateCheck()).then(function (r) {
          updChecking = false;
          updInfo = r || null;
          if (r && r.status === 'check_failed') updErr = r.message || '检查软件更新失败';
          body();
        }, function (err) {
          updChecking = false;
          updErr = '检查软件更新失败：' + String((err && err.message) || err);
          body();
        });
      }
      if (a === 'applyupdate') {
        if (!du || !du.updateApply) return app.ui.toast('软件更新功能需要桌面版支持', 1);
        if (updBusy) return;
        updBusy = true; updErr = '';
        updProg = { phase: 'downloading', percent: 0, message: '正在连接 GitHub 下载更新包...' };
        body();
        return Promise.resolve(du.updateApply()).then(function (r) {
          if (!r || !r.ok) {
            updBusy = false;
            updErr = (r && r.error) || '执行软件更新失败';
            app.ui.toast(updErr, 1);
            body();
          }
        }, function (err) {
          updBusy = false;
          updErr = '执行软件更新失败：' + String((err && err.message) || err);
          app.ui.toast(updErr, 1);
          body();
        });
      }
      return;
    }
    /* 中间那一列和三个模型页共用的动作（不用管当前是哪一页） */
    if (a === 'addapi') return void addProvider();
    if (a === 'goto') { page = b.getAttribute('data-pg'); return body(); }
    if (a === 'selapi') { sel.api = id; return body(); }
    if (a === 'selmodel') { sel[b.getAttribute('data-k')] = id + '|' + b.getAttribute('data-i'); return body(); }
    /* 「图片 / 视频」两颗胶囊在卡里和独立页里都出现，写的是同一个值（独立页那两颗是 disabled，进不到这儿） */
    if (a === 'cap') return void toggleCap(b);
    if (a === 'mtoff') return void toggleModelOn(b);      /* 那三页右上角那颗「这条用不用」 */
    /* 「默认设置」右上角那颗：豆包生成 ⇄ API生成，只管新建的卡片（见 core/prefs.js + genPanel 的 defGen） */
    /* #495：原来这颗 `data-a="chan"` 两态开关已经换成上面那颗三选一下拉（chan-pop），
       这里再留一条"点开关切换"的路等于给同一个值开两个入口、还表达不了 Muse —— 删掉。 */
    if (a === 'confirm') { AC.Prefs.setAutoConfirm(!AC.Prefs.autoConfirm()); return body(); }
    if (page !== 'api') return;
    var acc = AC.Accounts.byId(id);
    if (!acc) return;
    switch (a) {
      case 'save': {
        if (!commit(id)) return void say(id, '没有要保存的改动');
        AC.Pool.refresh();
        body();
        armAuto(300);                 /* 地址 / 密钥是这一按才存进去的，存好了才轮到自动拉模型 */
        return void say(id, '已保存', false);
      }
      case 'del': return delAcc(id);
      case 'eye': shown2[id] = !shown2[id]; return body();
      case 'eye2': shown3[id] = !shown3[id]; return body();
      case 'newkey': {
        /* 换一把 = 清空 + 光标进去直接填新的（填完移开自动遮回掩码，按保存才落地） */
        setDraft(id, 'apiKey', '');
        body();
        var kf = fieldOf('key', id);
        return void (kf && kf.focus());
      }
      case 'check': return doCheck(acc);
      case 'sync': return doSync(acc);
      case 'foldall': foldAll = !foldAll; return body();
      case 'find':
        findOpen = !findOpen;
        if (!findOpen) find = '';
        body();
        var fq = fieldOf('findq', id);
        if (fq) fq.focus();
        return;
      case 'filter':
        wantFilter = wantFilter === 'all' ? 'image' : wantFilter === 'image' ? 'video' : wantFilter === 'video' ? 'text' : 'all';
        return body();
      case 'clearf':
        find = ''; findOpen = false; wantFilter = 'all';
        return body();
      case 'copybase': {
        var url = b.getAttribute('data-b') || '';
        return copyText(url).then(function (ok) {
          if (ok) app.ui.toast('地址已复制：' + url);
          else app.ui.toast('这个环境不让程序写剪贴板：在地址框里全选复制就行', 1);
        });
      }
      case 'addmodel': {
        var models = cloneModels(viewOf(acc).models);
        models.push({ id: '新模型 ID（点一下改）', image: false, video: false });
        setDraft(id, 'models', models);
        body();
        var mids = fieldsOf('mid', id);
        if (mids.length) { var last = mids[mids.length - 1]; last.focus(); last.select(); }
        return;
      }
      case 'delmodel': {
        var ms = cloneModels(viewOf(acc).models);
        ms.splice(+b.getAttribute('data-i'), 1);
        setDraft(id, 'models', ms);
        return void body();
      }
      case 'fold': {
        var key = id + '|' + b.getAttribute('data-g');
        folded[key] = !folded[key];
        return body();
      }
    }
  }

  AC.Settings = {
    init: function (a) {
      app = a;
      el = document.createElement('div');
      el.id = 'settings';
      el.innerHTML =
        '<div class="st-box">' +
        '<div class="st-head"><b>设置</b><button class="st-x" data-a="close" title="关闭（Esc）">×</button></div>' +
        '<div class="st-main">' +
        '<nav class="st-nav" id="stNav">' + PAGES.map(function (p) {
          return '<button data-pg="' + p.id + '">' + esc(p.label) + '</button>';
        }).join('') + '</nav>' +
        '<div class="st-list" id="stList"></div>' +
        '<div class="st-body" id="stBody"></div>' +
        '</div></div>';
      /* 和「我的项目」一样挂进 #app：挂在 body 上就永远压着 #app 里的 #menu，
         地址那一行齿轮的菜单（设为当前 / 复制 / 删掉）会跑到面板底下去 */
      document.getElementById('app').appendChild(el);
      navEl = document.getElementById('stNav');
      listEl = document.getElementById('stList');
      bodyEl = document.getElementById('stBody');
      navEl.addEventListener('click', onNav);
      el.addEventListener('click', onClick);
      el.addEventListener('input', onInput);
      el.addEventListener('change', onChange);            /* 备注那一格：移开就存 */
      el.addEventListener('focusin', onSecIn);
      el.addEventListener('focusout', onSecOut);
      var du = AC.desktopApi && AC.desktopApi();
      if (du && du.onUpdateProgress) {
        du.onUpdateProgress(function (data) {
          updProg = data || null;
          if (page === 'update' && AC.Settings.isOpen()) body();
        });
      }
    },

    show: show,
    hide: hide,
    isOpen: function () { return !!(el && el.classList.contains('on')); },

    /** 自测用：当前这一屏的实情 */
    debug: function () {
      var imgR = modelRows('image'), vidR = modelRows('video'), txtR = modelRows('text');
      return { open: AC.Settings.isOpen(), page: page, pages: PAGES.map(function (p) { return p.id; }),
        env: !!env, cards: bodyEl ? bodyEl.querySelectorAll('.st-card').length : 0,
        apis: bodyEl ? bodyEl.querySelectorAll('.st-api').length : 0,
        models: bodyEl ? bodyEl.querySelectorAll('.st-mrow').length : 0,
        bases: bodyEl ? bodyEl.querySelectorAll('.st-baserow').length : 0,
        /* 中间那一列：服务商条数 / 能出图的条数 / 能出视频的条数 / 各页当前选中哪条 */
        li: listEl ? listEl.querySelectorAll('.st-li').length : 0,
        listOn: !!(listEl && listEl.className.indexOf('off') < 0),
        imgN: imgR.length, vidN: vidR.length, txtN: txtR.length,
        defImg: imgR.filter(function (r) { return isDefOf('image', r); }).map(function (r) { return r.key; }).join(','),
        defVid: vidR.filter(function (r) { return isDefOf('video', r); }).map(function (r) { return r.key; }).join(','),
        defTxt: txtR.filter(function (r) { return isDefOf('text', r); }).map(function (r) { return r.key; }).join(','),
        /* 哪几张卡上有没保存的草稿 / 那张卡草稿里改了哪几格 */
        dirty: Object.keys(draft).join(','),
        pend: draft[sel.api] ? Object.keys(draft[sel.api]).join(',') : '',
        sel: sel,
        /* 「默认设置」「提示音」这两页的实情（偏好本身在 AC.Prefs.debug 里也有一份） */
        navN: navEl ? navEl.querySelectorAll('[data-pg]').length : 0,
        /* 「默认设置」这一页：#495 起渠道那颗改成三选一下拉，页上剩下的开关只有「视频确认生成」一颗；
           tgOn 那一格已经删掉，渠道的当前值走 chanBtn（下面几格） */
        tgs: (function () {
          var o = {};
          if (bodyEl) [].slice.call(bodyEl.querySelectorAll('.st-tg')).forEach(function (b) {
            o[String(b.getAttribute('data-a'))] = b.classList.contains('on');
          });
          return o;
        })(),
        /* #495：渠道那颗不再是开关 —— 现在是下拉：钮上写当前这一条，点开才有三行，选中那行打勾 */
        chanBtn: (function () {
          var b = bodyEl ? bodyEl.querySelector('[data-a="chan-pop"]') : null;
          if (!b) return null;
          return { cur: String(b.getAttribute('data-cur') || ''),
            tx: String((b.querySelector('.sb-tx') || {}).textContent || '') };
        })(),
        chanOpen: !!chanPop,
        chanRows: chanPop ? [].slice.call(chanPop.querySelectorAll('[data-chan]')).map(function (r) {
          return r.getAttribute('data-chan');
        }) : [],
        chanOn: chanPop ? [].slice.call(chanPop.querySelectorAll('.mi.on')).map(function (r) {
          return r.getAttribute('data-chan');
        }) : [],
        /* 提示音那颗下拉：按钮上写的是当前这条，弹层是点开才存在的 */
        soundOpts: AC.Prefs.SOUNDS.length,
        sndOpen: !!sndPop,
        sndRows: sndPop ? [].slice.call(sndPop.querySelectorAll('[data-snd]')).map(function (r) {
          return r.getAttribute('data-snd');
        }) : [],
        sndOn: sndPop ? [].slice.call(sndPop.querySelectorAll('.mi.on')).map(function (r) {
          return r.getAttribute('data-snd');
        }) : [],
        soundVal: (bodyEl && bodyEl.querySelector('[data-a="sound-pop"]') || {}).getAttribute
          ? bodyEl.querySelector('[data-a="sound-pop"]').getAttribute('data-cur') : '',
        msg: (msg[Object.keys(msg)[0]] || {}).text || '',
        html: bodyEl ? bodyEl.innerHTML.length : 0 };
    }
  };
})(window.AC = window.AC || {});
