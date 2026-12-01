(function (AC) {
  'use strict';

  /* 比例 + 数量合在同一个下拉。比例排 4 列两行（图片和视频共用这一份），顺序按你指定的：
     第一行 自适应 / 9:16 / 16:9 / 1:1，第二行 3:4 / 4:3 / 21:9（#505 起：2:3 / 3:2 去掉了）。
     label 是格子上显示的字，name 是存进工程、交给出图接口的值（保留 /2K，免得动到尺寸映射）；
     w/h 只用来画那个形状框 */
  /* #505（用户 2026-11-16 点名）：**去掉 2:3 / 3:2，加一档 21:9**，而且**图片卡和视频卡一起改**、
     豆包生成 / API生成 / Muse生成 三条渠道都算 —— 这一张清单是三条渠道共用的那一个值（`g.ratio`），
     豆包和 Muse 走提示词那句「图片比例21:9 / 视频比例21:9」，API 图片走 `AC.ai.sizeFor`、API 视频走
     `AC.ai.videoParams`，所以只改这一张 + 那张尺寸表就三条渠道一起到位。
     ⚠ 老工程里已经存着 `2:3 / 2K` 的卡片**不动它的值**（见 paintChips 里那格：查不到这一档就照原样发、
       只把显示归一成「2:3」）—— 偷偷换比例 = 换他的画面构图，那是比少一档更坏的事。 */
  var RATIOS = [
    { name: '自动', label: '自适应', w: 1, h: 1, auto: true },
    { name: '9:16 / 2K', label: '9:16', w: 9, h: 16 },
    { name: '16:9 / 2K', label: '16:9', w: 16, h: 9 },
    { name: '1:1 / 2K', label: '1:1', w: 1, h: 1 },
    { name: '3:4 / 2K', label: '3:4', w: 3, h: 4 },
    { name: '4:3 / 2K', label: '4:3', w: 4, h: 3 },
    { name: '21:9 / 2K', label: '21:9', w: 21, h: 9 }
  ];
  var COUNTS = [1, 2, 3, 4];
  var PROMPT_MAX = 50000;
  /* 提示词框随字数变宽：42 字以内用基础宽，42→54 线性撑宽，再长就到上限然后换行 */
  var PROMPT_BASE_CHARS = 42;
  var PROMPT_MAX_CHARS = 54;
  /* 高度同理：5 行是基础高，第 6 行起逐行长高，15 行封顶后文字开始滚动 */
  var PROMPT_BASE_LINES = 5;
  var PROMPT_MAX_LINES = 15;
  /* 展开窗：宽就是 54 字那一档，文字区钉 35 行，再多出滚动条 */
  var PROMPT_EXPAND_LINES = 35;
  /* 展开窗里"不写字的那几排"总共占多高（实测各排加起来）：上下内缩 14×2 + 顶排 30 +
     文字区上间距 10 + 字数条 4+11 + 参考图排 8+66 + 底部按钮排 8+34 = 199。
     窗的总高 = 35 行 + 这一坨，文本卡片那颗 ⤢ 展开的窗照同一个总数（两边要一样大）。 */
  var PROMPT_BIG_EXTRA = 199;
  /* 第一个下拉 = 这一单走哪条路（你定的两个模式）：
       豆包生成 = 在豆包窗口里按它自己的界面出图/出视频；API生成 = 拿账号里填的 Key 直接调接口。
     出图还是出视频不看这个，看节点本身是图片节点还是视频节点。 */
  var CHANS = { doubao: '豆包生成', api: 'API生成', muse: 'Muse生成' };
  /* 下拉里点回来的是**文字**，所以要有一张反表（写这张表的地方只有这一处，加渠道只改 CHANS 那一行）。
     顺序 = CHANS 的写法顺序：豆包生成 / API生成 / Muse生成。 */
  var CHAN_LABELS = Object.keys(CHANS).map(function (k) { return CHANS[k]; });
  function chanOfLabel(v) {
    var ks = Object.keys(CHANS);
    for (var i = 0; i < ks.length; i++) if (CHANS[ks[i]] === v) return ks[i];
    return 'doubao';
  }

  /* 模型下拉按截图那种卡片排：名字 + 角标 + 一行说明，选中的打勾。
     列表内容照截图2 的文字（Seedream 5.0 Flash / 5.0 Pro 带「升级」/ 4.5 / 4.0），
     #501 加一条 Seedream 5.5（用户 2026-11-15 点名：**排在 5.0 Flash 下面**，不照豆包自己那排的次序）——
     第一条还是 Flash，所以新建卡片的默认档、以及 `syncModel` 那条"名字不在清单里就落第一条"的兜底，
     都跟着留在 Flash 上（落进旗舰档是花钱的事，不该由一次加条目顺手带出来）。
     第二行那句「旗舰生图」照他给的截图原文；消耗倍数他没给数，这里不编。 */
  var IMAGE_MODELS = [
    { name: 'Seedream 5.0 Flash', desc: '专业快速' },
    { name: 'Seedream 5.5', desc: '旗舰生图' },
    { name: 'Seedream 5.0 Pro', up: '升级', desc: '专业出图 · 4 倍消耗' },
    { name: 'Seedream 4.5', desc: '日常生成' },
    { name: 'Seedream 4.0', desc: '基础生图' }
  ];
  /* 视频节点的模型列表：照你截图那四条。渲染走的是跟图片同一个卡片式列表
     （名字 + 「✦ 升级」角标 + 一行说明，当前选中的打勾），所以两边样式天然一致。 */
  var VIDEO_MODELS = [
    { name: 'Seedance 2.5', up: '升级', desc: '旗舰视频标杆 · 5 倍消耗' },
    { name: 'Seedance 2.0', up: '升级', desc: '进阶画面表现 · 2 倍消耗' },
    { name: 'Seedance 2.0 Fast', desc: '快速出片选择' },
    { name: 'Seedance 2.0 Mini', desc: '日常生成使用' }
  ];

  /** 走「API生成」时模型下拉列什么：就是「设置 · 图片模型 / 视频模型 / 文本模型」那三页
      （图片节点看图片、视频节点看视频、文本节点看文本）。名字用接口给的那条模型 ID（发出去要完全等于它），
      第二行写「【备注】这张卡的名字」（用户 2026-10-18 定的样子：备注「2.5一张」+ 卡名「服务商1」→「【2.5一张】服务商1」，
      没写备注就只留名字），同一家里同一个 ID 只列一次。返回 null = 这一单走的是豆包，用上面那两张写死的卡。 */
  function modelOpts(g) {
    if (g.chan !== 'api') return null;
    var kind = g.kind === 'video' ? 'video' : g.kind === 'text' ? 'text' : 'image';
    var seen = {}, out = [];
    AC.Accounts.capModels(kind).forEach(function (r) {
      var id = String(r.m.id || ''), k = r.acc.id + '|' + id;
      if (!id || seen[k]) return;
      seen[k] = 1;
      var note = String(r.m.note || '').trim();
      out.push({ name: id, desc: (note ? '【' + note + '】' : '') + AC.Accounts.title(r.acc), accId: r.acc.id });
    });
    return out;
  }

  /* 这一单能不能挑分辨率 = 视频节点 + 「API生成」，且模型认得出是 Seedance / 万相 wan3.0 /
     MiniMax 哪一家（档位表在 AC.ai.RES_FAMILY，加一家只改那张表）。认不出返回 null：
     「比例」那层里就不给这一栏，请求退回按「比例」里那档推分辨率（不猜一个值骗接口）。 */
  function resFam(g) {
    if (g.kind !== 'video' || g.chan !== 'api') return null;
    return AC.ai.resFamily(g.modelAcc ? AC.Accounts.byId(g.modelAcc) : null, g, g.model);
  }

  /* 文本节点走「豆包生成」时的模型那一颗：豆包网页上的模型选择器叫什么名字我们还没实地核过
     （出图/出视频那两张卡是你截图逐条对着抄的），所以这里先只放一条实话选项，不编版本号。
     等对着豆包那个弹层截一张图，再把它换成真正的几条。 */
  var TEXT_MODELS = [
    { name: '豆包', desc: '用豆包那边当前选的模型' }
  ];

  /* 豆包那几张卡里的名字（按 kind 取） */
  function webModels(kind) {
    return kind === 'video' ? VIDEO_MODELS : kind === 'text' ? TEXT_MODELS : IMAGE_MODELS;
  }

  /* 视频时长的默认档：豆包 / API 那两条 = 15 秒（你指定的），「Muse生成」那条 = 10 秒（你 2026-11-12 点的）。
     可选区间也不一个固定数：按模型家族给（Seedance 2.0 / MiniMax = 4~15，Seedance 2.5 / 万相
     wan3.0 最长 30，认不出的照旧 2~15），Muse 那一档单独给 4~60 —— 表都在 ai.js
     （AC.ai.DUR_FAMILY / AC.ai.DUR_MUSE）。滑杆、提示词里的秒数、豆包末尾补的那一句、下单请求体
     四处都问 AC.ai.durRange 要区间、问 AC.ai.durDefault 要默认档，别在这儿再钉一份数。 */

  /* 这一单能用哪一档时长。账号名也要给它（MiniMax 的模型 ID 常写成 Hailuo-02 认不出家） */
  function durR(g) {
    return AC.ai.durRange(g.modelAcc ? AC.Accounts.byId(g.modelAcc) : null, g, g.model);
  }

  /** 这一单没选秒数时该落哪一档（渠道不同数不同，所以它必须拿 g 问，不能再用一个全局常数） */
  function durDef(g) {
    return AC.ai.durDefault(g);
  }

  /** 提示词里有没有写比例：16:9 / 16：9（全角冒号）/ 16比9 都认，
      只认**这一张清单里真有的那几档**（"5:30"、"7:5" 这种不认，免得把比例切到一档发不出去的值）。
      #505 起清单里有 21:9、没有 2:3 / 3:2 —— 所以提示词写 21:9 会切过去，写 2:3 就当没看见（照旧用面板上那档）。
      出现多个就用最后那一个 —— 用户通常是先写一个再改口。 */
  function ratioInText(text) {
    var re = /(\d{1,2})\s*[:：比]\s*(\d{1,2})/g, m, hit = null;
    while ((m = re.exec(String(text || '')))) {
      var name = m[1] + ':' + m[2] + ' / 2K';
      if (RATIOS.some(function (r) { return r.name === name; })) hit = name;
    }
    return hit;
  }

  /** 提示词里的秒数 → 时长档：四舍五入后夹进**这一家**的区间（r = durR(g)）。
      写了 30 秒而这一家只到 15 秒就按 15、写了 1 秒而这一家最短 4 秒就按 4 ——
      有个数就贴着它走，比"当没看见、退回默认 15 秒"更讲得通。 */
  function durInText(text, r) {
    var sec = AC.ai.secondsInText(text);
    return sec ? AC.clamp(Math.round(sec), r.min, r.max) : 0;
  }

  /** 一根参考图的线是哪儿来的：'' = 手拖的；'match' = 点「匹配素材」按名字连的；
      'at' = 在提示词里打 @ 从弹层挑的（挑的时候名字是程序写进去的）。
      ⚠ 断开连线时这两种 @ 的删法**不一样**（用户 2026-10-23 点名要分情况）：
      'at' 连 `@[名字]` 整段一起删；'match' 只删那条【参考XN】标识，他自己打的字留着。 */
  function isAtVia(v) { return v === 'match' || v === 'at'; }

  /** 这张节点的参考图：连在它身上的 图片 / 视频 / 文本 节点（拖根线过来就算引用，两个方向都算）
      + @匹配素材 挑中的那些。每张记下来源，✕ 才知道该剪线还是该去掉列表项。
      via 见上面 `isAtVia` 那段：'' = 手拖、'match' = 匹配素材连的、'at' = @ 弹层挑的 —— 按钮该不该亮只看后两种。
      视频、文本也算（用户 2026-10-17 要的）。
      注意发出去那一步只带图片，见 send()。 */
  var REF_RANK = { image: 0, video: 1, text: 2 };
  /** 名单排成「先图片、再视频、最后文本」（用户 2026-10-18 定的），同一类里保持连进来的先后。
      提示词里那条【参考图N】取的就是这份名单的下标，所以它跟着一起重排，不会跟卡片错位。 */
  function refCards(app, node) {
    if (!node) return [];
    var out = [], seen = {};
    function push(id, edge, via) {
      var n = app.doc.byId(id);
      if (!n || seen[n.id]) return;
      /* 图片 / 视频要有字节，文本要有内容 —— 空卡片当参考没意义 */
      if (n.type === 'image' || n.type === 'video') { if (!n.src) return; }
      else if (n.type !== 'text' || !String(n.text || '').trim()) return;
      seen[n.id] = 1;
      out.push({ id: n.id, type: n.type, edge: edge, via: via || '' });
    }
    app.doc.edges.forEach(function (e) {
      /* 连到**编组框**上的那一根 = 给框里每张卡各喂一根（用户 2026-11-07：「节点1和节点2作为一个编组，
         节点3 的输出端连接这个编组框的输入端，节点3 是分别连接到了节点1和节点2上」）。
         跟下面"框当来源"那一条正好对称：线只有一根、进的是框，框里每张卡自己那排参考图都看见节点3。 */
      var 进的是谁 = app.doc.byId(e.to);
      if (进的是谁 && 进的是谁.type === 'frame') {
        if (e.from !== node.id) {
          app.doc.members(进的是谁.id).forEach(function (m) {
            if (m.id === node.id) push(e.from, e.id, 'group-in');
          });
        }
        return;
      }
      /* 只认"连进来的"那一头：A → B 是 A 的图给 B 用，所以 B 上有 A 的缩略图，A 上没有 B 的。
         （2026-10-14 你定的：线的方向就是引用的方向，反着不算。左边=输入端、右边=输出端本来就分好了） */
      if (e.to !== node.id) return;
      var src = app.doc.byId(e.from);
      /* 连过来的是编组框：把框里那几张卡一起当参考 —— 用户 2026-10-19 要的就是
         「A 和 B 在组里，用编组框的输出端连到 C 的输入端」，一根线顶两根线 */
      if (src && src.type === 'frame') {
        app.doc.members(src.id).forEach(function (m) { if (m.id !== node.id) push(m.id, e.id, 'group'); });
        return;
      }
      push(e.from, e.id, e.via);
    });
    (node.refs || []).forEach(function (id) { push(id, null, 'match'); });
    /* Array.sort 从 ES2019 起保证稳定，同类之间谁先谁后就按上面 push 的次序 */
    return out.sort(function (a, b) {
      return (REF_RANK[a.type] || 0) - (REF_RANK[b.type] || 0);
    });
  }

  /** 连进来的文本卡 = 这一单的提示词（用户 2026-10-23 #295 说的第一种用法：
      「文本框内输入文字作为输入端，连到图片/视频节点，作为它的提示词」）。
      方向跟参考图同一套：只认"连进来的"那一头（文本 → 图片 才算，反过来不算）。
      几张都认，按**连线的先后**从上到下拼（他点的口径：全都要）；两张之间空一行，读着分得开。
      ⚠ 目标**是文本卡也算**（用户 2026-10-26：「文本节点连接到文本节点的效果跟文本节点连接到图像节点一样」）——
        以前这里把文本目标整个跳过，那条线连上了什么也不发生（只有卡片左边那颗「文本N」缩略图），
        他要的是同一套效果：灰字那块照显示、发送时照拼进去。
        不会有自引用：这一趟只看连进来的那一头，而 `Cmd.connect` 本来就不许自己连自己。 */
  GenPanel.prototype.textPrompts = function (node) {
    var out = [], seen = {};
    if (!node || node.recog) return out;
    var app = this.app;
    function push(id) {
      var n = app.doc.byId(id);
      if (!n || n.type !== 'text' || n.recog || seen[n.id]) return;
      var t = String(n.text || '').trim();
      if (!t) return;
      seen[n.id] = 1;
      out.push(t);
    }
    app.doc.edges.forEach(function (e) {
      if (e.to === node.id) { push(e.from); return; }
      /* 连到**编组框**上的那一根 = 框里每张卡都吃到（跟上面 refCards 的 group-in 同一套口径，
         用户 2026-11-07：文本连编组框的输入端，框里每张卡的「被引用的文本」都要跟直连一样显示出来）。 */
      var 进的是谁 = app.doc.byId(e.to);
      if (进的是谁 && 进的是谁.type === 'frame' && e.from !== node.id) {
        var 在框里 = app.doc.members(进的是谁.id).some(function (m) { return m.id === node.id; });
        if (在框里) push(e.from);
      }
    });
    return out;
  };

  /** 这一段提示词是不是从连进来的文本卡拿的（是 → 返回拼好的整段；不是 → 空串）。
      面板、发送、补要求那几处都问这一个，别两处各判各的。
      图片 / 视频 / 文本 三种目标同一套（2026-10-26 他点名要文本→文本也跟文本→图片一样）。 */
  GenPanel.prototype.linkedPrompt = function (node) {
    if (!node) return '';
    var list = this.textPrompts(node);
    return list.length ? list.join('\n\n') : '';
  };

  /** 连进来的文本卡那段话，画在白字那一栏**下面的那块灰字里**（他 2026-10-23 23:5x 那张截图钉死的长相）：
      白字那栏还是他自己的、能改能删；灰字这段改不了，线一断就自己没了。发出去的是「他那段 + 这段」。
      ⚠ 别把灰字塞进 textarea：那一栏的值会写回 node.prompt，他一改就把引用和自己那句搅成一体，
        断开线还删不干净（上一版就是这么做的，他截图纠正了）。 */
  GenPanel.prototype.paintLinked = function () {
    var box = this.linkedBox, node = this.node();
    if (!box) return '';
    var linked = node ? this.linkedPrompt(node) : '';
    if (!linked) {
      if (box.style.display !== 'none') { box.style.display = 'none'; box.textContent = ''; }
      return '';
    }
    if (box.textContent !== linked) box.textContent = linked;
    box.style.display = '';
    return linked;
  };

  /** 这一单要发给接口的"图"（#295 用法二 反推）：连进来的**图片卡**发它本身的 base64，
      连进来的**视频卡**发它的首帧小图档（接口不收视频，发首帧是唯一说得通的带法）。
      ⚠ 必须转成 base64：接口服务器在我们这台机器外面，读不到 `acmedia://` 那种本地文件地址。
      拿不到字节的那几张不拦这一单 —— 照发，并把"哪几张没带上"点名报出来（他定的口径：说清缺什么）。
      `onlyImg` = 出视频那一趟用的（#316）：只收图片卡，视频卡记进 `视频没带` 照实说，不拿首帧冒充参考视频。 */
  GenPanel.prototype.visionFor = function (onlyImg, 这一单的) {
    /* ⚠ #7（G1）：名单**要由调用方在这一单起手时抄进来**（`这一单的`）。留着读 `this._refList`
       就是拿"面板此刻显示的是哪张卡"当"这一单连了哪几张卡"—— 编组「一键生成」是同步循环
       show+send（`commands.js:939`），循环一跑完 `_refList` 只剩最后一张的，而取字节的活排在微任务里，
       n 发扣费的请求带的全是同一张卡的参考图。没传才退回旧的那一份（自测里那三处直接调它的走这条）。 */
    var app = this.app, list = 这一单的 || this._refList || [],
      out = { imgs: [], 没带上: [], 视频没带: [] }, jobs = [];
    list.forEach(function (r) {
      if (r.type !== 'image' && r.type !== 'video') return;
      var n = app.doc.byId(r.id);
      if (!n || !n.src) return;
      if (r.type === 'video') {
        /* #316 出视频这一路先只带图片卡：他这轮要的是"用图固定人物/场景"，
           视频卡要带得另说形状（参考视频得先上传换地址），所以这一版照实记下"没带"，不冒充带上了。 */
        if (onlyImg) { out.视频没带.push(n.name || '视频'); return; }
        var t = AC.thumbUrl(n.src);
        if (t && /^data:image\//i.test(t)) out.imgs.push(t);
        else out.没带上.push((n.name || '视频') + '（首帧还没取出来）');
        return;
      }
      jobs.push(AC.Media.dataUrl(n.src).then(function (u) {
        if (u) out.imgs.push(u); else out.没带上.push(n.name || '图片');
      }));
    });
    return Promise.all(jobs).then(function () { return out; });
  };

  /** 参考图卡片该挂的地址：图片走小图档优先（卡片才 66 像素，挂整张 2K 原图就是几百兆解码位图）；
      小档做不出来的（远端图被判污染）才退回原图。视频没有"小图档"这一档，直接给媒体地址，
      卡片挂一个 paused 的 <video> 显示首帧。 */
  function refAddr(node) {
    if (!node || !node.src) return '';
    if (node.type === 'video') return AC.Media.url(node.src) || '';
    var t = AC.thumbUrl(node.src);
    return t || (AC.thumbFailed(node.src) ? (AC.Media.url(node.src) || '') : '');
  }

  /** 视频卡要带进这一单的那张「首帧」—— 等它做出来，不是问一句没有就判死。
      首帧那张小图档是**按需现做**的：第一次问 AC.thumbUrl 只会发起生成并当场返回 null
      （画布只远看时永远不做，后台补档那条也只列图片卡），取帧慢的时候要到 4 秒那一刀才收场。
      上一版就是不等 —— 用户 2026-11-01 报的：视频连到文本卡、走 Muse 点生成，
      气泡说「有 1 张参考图取不到图片字节…这一单只带了 0 张过去」，那个参考视频压根没送到那一页。
      等不到才照实说等不到（已经判过死的那张不白等 6 秒）。 */
  function videoFrameRef(node, cb) {
    var src = node.src, 到点 = Date.now() + 6000;
    (function 问一次() {
      var u = AC.thumbUrl(src);
      if (u) return cb(u, '');
      if (AC.thumbFailed(src)) return cb(null, '首帧解不出来（那段视频在这台电脑上打不开）');
      if (Date.now() >= 到点) return cb(null, '等了 6 秒还没把首帧取出来');
      setTimeout(问一次, 200);
    })();
  }

  function defGen(node) {
    /* 新建节点的默认：渠道跟着「设置 · 默认设置」那颗下拉走（你 2026-10-19 定的：默认豆包生成，
       切过去之后新建的卡片就落在 API生成）、图用 Seedream 5.0 Flash、视频用 Seedance 2.0 Fast（你指定的默认档），
       比例自适应，1 张；视频再带一个时长。
       2026-10-21 用户点名：**文本节点也照这一颗**，不再单独落在 API生成 上。
       2026-11-14 #495：这一颗从两态开关变成三选一下拉（豆包 / API / Muse），这里读的仍是同一个 `AC.Prefs.chan()`。
       （2026-10-24 起豆包那一边也接上了：把参考图和这句反推要求发进一条新对话，等豆包把那段字写完读回来，
         写进这张文本卡 —— 见 send() 里 `g.kind === 'text'` 那两支。） */
    if (!node.gen) node.gen = {
      kind: node.type, chan: AC.Prefs.chan(),
      model: node.type === 'video' ? 'Seedance 2.0 Fast' : node.type === 'text' ? '' : 'Seedream 5.0 Flash',
      ratio: '自动', count: 1
    };
    node.gen.kind = node.type;
    if (!node.gen.chan) node.gen.chan = 'doubao';     /* 老工程里没这个字段，一律按豆包生成起步 */
    /* 渠道两颗都能选、模型清单跟着换（文本也一样：豆包那条读回答，API 那条把连进来的图一起发过去） */
    if (node.gen.kind === 'video' && !node.gen.duration) node.gen.duration = durDef(node.gen);
    return node.gen;
  }

  /* ------------------------------------------------------------------ */
  /* 节点下方的生成面板                                                   */
  /* ------------------------------------------------------------------ */

  /* @名字 或 @[名字]：后面遇到空白、方括号或中文标点就停（分镜脚本里名字后面常跟 、，。）
     前面不能紧跟字母/数字/点，否则邮箱 a@b.com 会被当成一个 @提及。
     终止符这一份是**拼出来**的，不是写死的字面量 —— 认名字（这里）和删名字（stripMention）
     必须用同一套，两份各写各的迟早一边认得、一边删错。
     ⚠ 【 也算终止符：标识【参考图N】就是紧贴着名字插进去的，不把 【 当断点，
     裸写的 @小禾 会被读成「小禾【参考图1】」这么个"名字"，下次打字就对不上、线被误剪。
     ⚠ @ 也算终止符（同一类毛病）：`@甲@[乙]` 连着写，不把 @ 当断点就会读成一个"名字"
     「甲@[乙」—— 甲 那条匹配不上、乙 那条整个看不见（自测里手动 @ 接在裸 @名字 后面就撞上了）。
     邮箱那条不受影响：管它的是前面那半截 `[^\w.@]`，跟这里无关。 */
  var MENTION_STOP = '\\s\\]【@，。、；：！？》」』】）】"\'()（）\\[';
  var MENTION_RE = new RegExp('(^|[^\\w.@])@\\[?([^' + MENTION_STOP + ']+)', 'g');

  /** 扫出文字里所有 @ 提及的名字（`@[名字]` 或 `@名字`），一条一次交给 fn。
      ⚠ 每找到一条，扫描位置要**往回退一个字**：MENTION_RE 要求 @ 前面有一个"不是字母数字点"的字，
      两条挨着写（`@甲@[乙]`）时前一条名字的最后一个字就是后一条唯一的断点，
      停在 @ 上就再也找不到第二条（renumberMarks 那边同一个道理）。 */
  function eachMention(text, fn) {
    var s = String(text || ''), m;
    MENTION_RE.lastIndex = 0;
    while ((m = MENTION_RE.exec(s))) {
      fn(m[2], m);
      MENTION_RE.lastIndex = m.index + Math.max(1, m[0].length - 1);
    }
  }

  /** 扫提示词里的 @提及，跟画布上图片节点的名字精确比对。
      只认「有图、没锁、没隐藏」的图片节点 —— 空节点当参考图没意义。
      exceptId = 正在写这段提示词的那张卡自己：它的名字现在会跟着 @[名字] 改，
      不改掉自己就等于让卡片当自己的参考图（连线自己连自己、缩略图那排出现它本人）。 */
  function matchMentions(app, text, exceptId) {
    var names = [], seen = Object.create(null);
    eachMention(text, function (nm) { if (!seen[nm]) { seen[nm] = 1; names.push(nm); } });
    var hit = [], miss = [];
    names.forEach(function (nm) {
      var n = app.doc.nodes.filter(function (x) {
        return x.type === 'image' && x.name === nm && x.src && !x.hidden && !x.locked && x.id !== exceptId;
      })[0];
      if (n) hit.push(n.id); else miss.push(nm);
    });
    return { hit: hit, miss: miss, names: names };
  }

  /** @[名字]：方括号里那几个字就是这张图片节点的名字（用户 2026-10-18，边打字就改）。
      只认带方括号的这一种写法 —— 裸 @名字 那套仍是「匹配素材」（那是去找同名节点，不是给它起名）；
      程序自己插的【参考图N】是中文方括号，跟这里的英文 [] 撞不上。取第一个非空的。
      ⚠ 例外：从 @ 素材弹层里挑进来的那几条也算引用、不算起名（`node.refMentions`，见 syncName）——
      否则「引用一张叫 陆伯山 的图」会把正在写提示词这张卡改名叫 陆伯山。 */
  var NAME_RE = /@\[([^\]\n]*)\]/g;

  function nameFromPrompt(text, skip) {
    var s = String(text || '');
    NAME_RE.lastIndex = 0;
    var m;
    while ((m = NAME_RE.exec(s))) {
      var v = m[1].trim();
      /* 从 @ 弹层里挑进来的那几条 @[名字] 是给"别的卡片"用的引用，不是给这张卡起的名字 */
      if (v && !(skip && skip[v])) return v;
    }
    return '';
  }

  /** 提示词里出现过的所有 @[名字]（去空白、保序）—— 用来对账：文字里删干净了，
      那张引用名就该从"别拿来起名"的名单里掉出去 */
  function bracketNames(text) {
    var s = String(text || ''), out = [], m, seen = {};
    NAME_RE.lastIndex = 0;
    while ((m = NAME_RE.exec(s))) {
      var v = m[1].trim();
      if (v && !seen[v]) { seen[v] = 1; out.push(v); }
    }
    return out;
  }

  /* 分镜表那种行首「001-15秒」= 第 1 条、15 秒（用户 2026-10-18：视频节点照这个改名，名字写「画面1」）。
     号数取第一个出现的、前导零去掉；后面那半秒数归 syncDuration 管，这里不看它等于几。
     横线认 - – —，单位认 秒 / s / S（跟 ai.js 认秒数那套同一口径）。 */
  var SHOT_RE = /(\d+)\s*[-–—]\s*\d+(?:\.\d+)?\s*(?:秒|[sS])/;

  function shotNameFromPrompt(text) {
    var m = SHOT_RE.exec(String(text || ''));
    if (!m) return '';
    var n = parseInt(m[1], 10);
    return n > 0 ? '画面' + n : '';
  }

  /* 标识的措辞跟着**被引用那张卡**的类型走（用户 2026-10-23）：图片【参考图N】、视频【参考视频N】、
     文本【参考文本N】。序号按类型各数各的 —— 跟缩略卡上那行字（参考N / 视频N / 文本N）同一个数，
     以前视频排第三就标【参考图3】、卡片上却写着「视频1」，对不上就等于让人自己猜哪条是哪条。 */
  var REF_WORD = { image: '参考图', video: '参考视频', text: '参考文本' };
  var MARK_RE = /【参考(?:图|视频|文本)\d+】/g;

  /** 按当前参考图名单算「名字 → 该标哪一条」。refCards 已经排成 图片 → 视频 → 文本，
      所以各数各的正好跟卡片那一排一致；顺带把这张卡连的是哪根线（edge）也记下，
      删标识才知道要顺手剪哪根。 */
  function refMarkMap(app, node) {
    var nums = { image: 0, video: 0, text: 0 }, out = Object.create(null);
    refCards(app, node).forEach(function (rec) {
      var n = app.doc.byId(rec.id);
      if (!n) return;
      nums[n.type] = (nums[n.type] || 0) + 1;
      out[n.name] = {
        id: n.id, name: n.name, type: n.type, edge: rec.edge || '', via: rec.via || '',
        num: nums[n.type], text: '【' + (REF_WORD[n.type] || REF_WORD.image) + nums[n.type] + '】'
      };
    });
    return out;
  }

  /** 把一张引用从提示词里**整段**摘掉：`@[名字]【参考XN】` / `@名字【参考XN】` 一起没，不留半截。
      断开连线（卡片上 ✕、画布上剪那根线、那张卡被删）和退格删标识都走这一份。
      ⚠ 裸写那种要卡"名字后面正好是终止符（或到文末）"：不卡这道，删「小禾」会啃掉
      「@小禾-童装」的前半截，剩一个「-童装」。带方括号那种不用卡 —— 那个 ] 本身就是断点。
      ⚠ 这道卡口在标识**前面**：标识是紧贴着名字插进去的，放后面就变成"名字后面得是标点，
      可它后面是【参考图1】" —— 带标识的那几条一条都删不掉。 */
  function stripMention(text, name) {
    var s = String(text || ''), nm = String(name == null ? '' : name);
    if (!nm) return s;
    var esc = nm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return s.replace(new RegExp('@(?:\\[' + esc + '\\]|' + esc + '(?=[' + MENTION_STOP + ']|$))' +
      '(?:【参考(?:图|视频|文本)\\d+】)?', 'g'), '');
  }

  /** 点亮一张卡的「匹配素材」：按提示词里的 @名字 找画布上同名的图片节点，连一根线过来当参考图，
      再在每个匹配上的名字后面标一条【参考图N】/【参考视频N】/【参考文本N】。
      面板那颗钮和编组框那颗「一键匹配」共用这一份，差别只在**改过的文字交给谁**：
      面板交回那块 textarea（走 setPromptText，光标不动），批量交回节点自己的 `node.prompt`。
      ⚠ 序号必须等线连完再算（`refMarkMap` 读的就是那些线）—— 先算后连会标错号。
      ⚠ 一个名字都没匹配上时不动文字（跟开关那版一样：`matchOn` 没亮就不重排标识）。 */
  function matchEnable(app, node, text, apply) {
    var r = matchMentions(app, text, node.id);
    node.matchOn = !!r.hit.length;
    var wired = 0;
    r.hit.forEach(function (id) {
      var linked = app.doc.edges.some(function (ed) {
        return (ed.from === id && ed.to === node.id) || (ed.from === node.id && ed.to === id);
      });
      if (linked) return;
      app.doc.addEdge(app.doc.makeEdge(id, node.id, { via: 'match' }));
      wired++;
    });
    /* 参考图统一走连线这一条路，不留第二份名单 */
    node.refs = [];
    if (node.matchOn) apply(renumberMarks(text, refMarkMap(app, node)));
    return { hit: r.hit, miss: r.miss, names: r.names, wired: wired };
  }

  /** 先把旧标识全抹掉，再按 @ 在文字里出现的先后把各类型自己的编号插回去。
      幂等：反复点开关、改完提示词再点，都不会叠出一串【参考图1】【参考图1】。
      同一个名字在文里出现好几遍 → 只标最前面那一处（你定的：优先在文本框前面做标识） */
  function renumberMarks(text, marks) {
    var s = String(text || '').replace(MARK_RE, '');
    var out = '', last = 0, m, marked = Object.create(null);
    MENTION_RE.lastIndex = 0;
    while ((m = MENTION_RE.exec(s))) {
      /* ⚠ 每找到一条就先把扫描位置**退回到名字最后一个字上**（不管这条标不标）：
         MENTION_RE 要求 @ 前面有一个"不是字母数字点"的字，两条挨着写（`@甲@[乙]`）时
         前一条名字的最后一个字就是后一条唯一的断点，停在 @ 上就再也扫不到第二条
         （踩过两次：先是每条都不标，后来是"没匹配上的那条"一 continue 就把后面那条吞了）。 */
      MENTION_RE.lastIndex = m.index + Math.max(1, m[0].length - 1);
      var mk = marks[m[2]];
      if (!mk || !mk.text || marked[m[2]]) continue;
      marked[m[2]] = 1;
      var at = m.index + m[0].length;
      /* MENTION_RE 的名字组不含右括号（它把 ] 当终止符），所以 @[名字] 这种写法要跳过那个 ]，
         否则标识会插成 @[名字【参考图1】] —— 跑到括号里面去了 */
      if (s.charAt(at) === ']') at++;
      out += s.slice(last, at) + mk.text;
      last = at;
    }
    return out + s.slice(last);
  }

  /** 程序改写提示词之后，光标该落在哪儿：按「两头一模一样的字数」换算。
      标识没变的那些位置会被原样抹掉再原样插回，文字只有真正改动的那一段不同，
      所以这样换算足够准，光标不会一打字就跳到文末。 */
  function mapPos(old, t, pos) {
    var n = Math.min(old.length, t.length), p = 0;
    while (p < n && old.charAt(p) === t.charAt(p)) p++;
    if (pos <= p) return pos;
    var s = 0;
    while (s < n - p && old.charAt(old.length - 1 - s) === t.charAt(t.length - 1 - s)) s++;
    if (pos >= old.length - s) return pos + (t.length - old.length);
    return p;
  }

  function GenPanel(app, parent) {
    this.app = app;
    this.el = document.createElement('div');
    this.el.id = 'genpanel';
    this.expanded = false;
    this.nodeId = null;
    this.tucked = false;
    parent.appendChild(this.el);
    /* 展开时的背景遮罩：把画布和侧栏一起糊掉，只留编辑窗是清楚的 */
    var scrim = document.createElement('div');
    scrim.id = 'gp-scrim';
    parent.appendChild(scrim);
    this.scrim = scrim;
    /* 「查看原图」那层浮层（右键缩略卡直接开它）。跟遮罩同一个爹：
       浮层必须挂在 #app 里面，挂 body 上会被 #app 那个层叠上下文整块压住 */
    var view = document.createElement('div');
    view.id = 'gp-view';
    parent.appendChild(view);
    this.view = view;
    this.build();
    var self = this;
    this.el.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    this.el.addEventListener('wheel', function (e) { e.stopPropagation(); }, { passive: true });
    /* 点遮罩任意位置也收回编辑窗。挂在遮罩自己身上、用 pointerdown：
       在文字区里按下再拖到遮罩上松手不会触发，选中文字不会被误收 */
    this.scrim.addEventListener('pointerdown', function () { self.setExpanded(false); });
    /* 缩略卡那两个手势（用户 2026-10-18）：双击 = 把那张卡拉到画布正中；
       右键 = 直接进看原图那一层。都只认卡片自己，别处一律放行给画布那套 */
    this.el.addEventListener('dblclick', function (e) { self.refDbl(e); });
    this.el.addEventListener('contextmenu', function (e) { self.refView(e); });
    view.addEventListener('pointerdown', function (e) {
      e.stopPropagation();
      if (e.target === view) self.closeView();          /* 点在图自己身上不关，点背景才关 */
    });
  }

  GenPanel.prototype.build = function () {
    var ic = AC.iconSvg;
    this.el.innerHTML =
      '<div class="gp-top">' +
      '<button class="gp-pill" data-act="match" title="扫提示词里的 @名字，跟画布上的图片节点名对上就作为参考图">匹配素材</button>' +
      '<button class="gp-exp" data-act="expand" title="展开 / 收起">' + ic('expand') + '</button>' +
      '</div>' +
      '<div class="gp-inwrap"><div class="gp-hl"></div>' +
      '<textarea class="gp-input" placeholder="描述你想生成的画面..." maxlength="' + PROMPT_MAX + '" spellcheck="false"></textarea></div>' +
      /* 连进来的文本卡那段话就挂在这里（#295 用法一，他 23:5x 那张截图钉死的长相）：
         白字那栏还是他自己的、能改；这段灰字在他那段**后面**，改不了，线一断就自己没了 */
      '<div class="gp-linked" style="display:none"></div>' +
      '<div class="gp-count"><b>0</b>/' + PROMPT_MAX + '</div>' +
      /* 参考图那一排（缩略图 + 末尾那颗「添加参考图」虚线钮）放在提示词下面、贴着底部那排按钮，
         靠左对齐（你圈的位置）。虚线钮在这一排的最后，所以它永远跟着最后一张图走 */
      '<div class="gp-refs"><button class="gp-sq dash" data-act="ref" title="添加参考图">' + ic('ref') + '</button></div>' +
      '<div class="gp-bar">' +
      '<button class="gp-chip" data-act="chan" title="这一单走哪条路：豆包生成 = 在豆包窗口里按它自己的界面出图出视频；API生成 = 拿账号里填的 Key 直接调接口；Muse生成 = 同样的流程换打在 Muse 那张账号的页面上">' + ic('bolt') + '<span class="lb"></span>' + ic('chevron') + '</button>' +
      '<button class="gp-chip" data-act="model"><span class="lb"></span>' + ic('chevron') + '</button>' +
      '<button class="gp-chip" data-act="ratio"><span class="lb"></span>' + ic('chevron') + '</button>' +
      '<span class="gp-gap"></span>' +
      /* 这一单在跑就露着（见 paintBusy）：还在等确认那一档写「取消等待」，已经在出片/排队那一档写「取消生成」。
         停的是我们这一单 —— 豆包那边拦不下来，所以后者的说法是"不再等结果"，不是"生成停了"。 */
      '<button class="gp-cancel" data-act="cancel" style="display:none">取消等待</button>' +
      '<button class="gp-send" data-act="send" title="生成">' + ic('up') + '</button>' +
      '</div>';
      /* 「一键识别」那张卡**不走这块面板**（用户 2026-10-20：卡片下面那块整块删掉）——
         那颗钮画在卡片里面左上角，见 renderer 的 AC.recogRunRect；show() 开头直接不给它开面板。 */

    var self = this;
    this.input = this.el.querySelector('.gp-input');
    this.hl = this.el.querySelector('.gp-hl');
    this.linkedBox = this.el.querySelector('.gp-linked');   /* 连进来的文本卡那段话显示在这（#295 用法一） */
    /* 立刻 sync()+paintHeight()：不然要等下一帧才变宽变高，打字时会慢半拍。
       reconcileMarks = 删掉的文字里如果有某个 @名字，它带进来的那张参考图跟着一起走 */
    this.input.addEventListener('input', function () {
      self.paintCount(); self.syncPrompt(); self.reconcileMarks(); self.sync(); self.paintHeight();
      /* @ 那一下：等字符真进了框再开层（判据是"框里 @ 后面那几个字"，早了读不到）。
         层已经开着的话，这几个字就是筛选词 */
      if (self._mtArm) { self._mtArm = false; self.openMention(self.input.selectionStart - 1); }
      else if (self._mt) self.trackMention();
    });
    /* 镜像层跟着滚，不然超过 15 行一滚，着色的【参考图N】就跟光标那行错开了 */
    this.input.addEventListener('scroll', function () { if (self.hl) self.hl.scrollTop = self.input.scrollTop; });
    /* 粘贴完浏览器把视图停在末尾（光标落在那儿），超过 15 行时用户看到的就是一段尾巴。
       贴完跳回开头 —— 只管粘贴，不管手打，否则打字时会被反复拽回顶部 */
    this.input.addEventListener('paste', function () {
      setTimeout(function () { self.input.scrollTop = 0; }, 0);
    });
    this.input.addEventListener('keydown', function (e) {
      e.stopPropagation();
      /* 弹层开着时 Esc 先收层（不是把输入框焦点丢掉）：收完光标还在原地接着打字 */
      if (e.key === 'Escape') {
        if (self._mt) { self.closeMention(); return; }
        self.input.blur();
      }
      /* ⚠ `!e.repeat`（#7 G6）：忙态下这颗是 disabled 的，可键盘这一路没有那道闸 —— 长按 Ctrl+Enter
         会以约 30 次/秒一直"作废旧票 + 再交一发"，每一发都花额度。按住不放从来不是本意，直接不吃。
         （真要点第二下还是照 2026-10-13 那一条：旧单作废、这一单照发。） */
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.repeat) { e.preventDefault(); self.send(); }
      /* 中文输入法正在拼字时别抢退格键 */
      if ((e.key === 'Backspace' || e.key === 'Delete') && !e.isComposing && !e.ctrlKey && !e.metaKey && !e.altKey) self.dropMark(e);
      /* 图片 / 视频节点的提示词里打 @ = 弹出「素材引用」那一层（用户 2026-10-23 要的）。
         不拦这次输入：@ 照常被打进框，接着往下打的那几个字就在这一层里筛名字 ——
         手打 @名字 + 匹配素材 那套老用法不能因为弹层开着一字都打不进去 */
      if (e.key === '@' && !e.isComposing && !e.ctrlKey && !e.metaKey && !e.altKey && self.canMention()) self._mtArm = true;
    });
    this.el.addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]');
      if (!b) return;
      self.act(b.getAttribute('data-act'), e);
    });
  };

  GenPanel.prototype.node = function () { return this.nodeId ? this.app.doc.byId(this.nodeId) : null; };

  /** 每帧调用：只选中一个未锁定的卡片节点（图片 / 视频 / 文本）时出现 */
  GenPanel.prototype.update = function () {
    var app = this.app;
    /* 画布一动 —— 滚轮平移、空格 / 中键拖着走、Ctrl+滚轮缩放 —— 把摊开的那层下拉收掉（用户 2026-10-19）。
       它是钉在面板上的，跟着卡片一起乱晃，晃的同时还挡着你要看的画面。
       比"相机位置有没有变"而不是"在不在拖"：点下拉里的格子不挪画布，那层该留着（比例那一栏选完还不关层）。 */
    var cam = app.camera, seen = cam.x + ',' + cam.y + ',' + cam.scale;
    if (this.pop && this.camSeen && this.camSeen !== seen) { this.pop.remove(); this.pop = null; this._mt = null; }
    this.camSeen = seen;
    /* 整体拖着卡片走、以及**中键 / 空格拖着画布走**的那段时间，整块面板（下面那块提示词文本框）收起：
       一大段提示词跟着卡片乱晃很碍眼，松手自己回来。拉角缩放不算 —— 那是在盯着尺寸看，面板得留着（你定的）。
       中键那一条是用户 2026-10-21 晚点名的：选中卡片后中键拖着平移，那块文本框也该收掉（跟拖卡片同一口径）。 */
    var iState = app.input && app.input.state;
    /* ⚠ 「按下」不等于「拖动」：点一下卡片也会先进 'move'，可那一下不该把面板藏起来 ——
       旧写法只看 state，面板在按下的那一帧就消失，松手又没人排下一帧（软件有变化才画），
       于是鼠标停着不动时它要等好几秒、撞上别的补帧才回来（他 2026-11-09 报的"有时几秒才显示"）。
       现在真拖出阈值（input.moved）才收；松手时 input.up 的 finally 会主动补一帧。 */
    var dragging = (iState === 'move' && !!(app.input && app.input.moved)) || iState === 'pan';
    if (dragging !== this.tucked) {
      this.tucked = dragging;
      this.el.style.display = dragging ? 'none' : (this.nodeId ? 'block' : 'none');
    }
    if (dragging) return;
    var n = null;
    if (app.selection.size === 1) {
      var cand = app.doc.byId(app.selection.first);
      /* 识别卡不给它开面板（用户 2026-10-20：卡片下面那块整块删掉）—— 那颗「一键识别」画在卡片里面左上角 */
      if (cand && AC.isCard(cand) && !cand.recog && !cand.locked) n = cand;
    }
    if (!n) { if (this.nodeId) this.hide(); return; }
    if (this.nodeId !== n.id) this.show(n);
    else {
      /* 刚连上一根线 / 剪断一根：缩略图、下面那块灰字、**比例档位**都要立刻跟着变
         （引用的文本卡里写了 16:9 → 下拉自己切过去；线一断 → 回到自适应） */
      var rr = this.syncRatio(n, true);
      this.sync(); this.paintRefs(); this.paintLinked();
      if (rr) { this.paintChips(); app_touch(app); }
    }
  };

  GenPanel.prototype.show = function (node) {
    this.nodeId = node.id;
    defGen(node);
    this.el.style.display = 'block';
    this.paintBusy();                    /* 切到别的卡上：转圈只该出现在正在生成的那张卡上 */
    /* 选中卡片**不再**把豆包那一页跳到它那条对话（用户 2026-10-21 明确取消：#194/#197 那条反过来了）。
       以前一选卡就跟页，跟过去那一下可能"加载那条地址"把整页刷一遍 —— 正在等的注入排在加载后面干等，
       而且你眼前那一页被我们推来推去。现在选卡片只改面板，那一页一个字都不动；
       要去看某条对话，自己在豆包里点，或者右键「回传图片/回传视频」（那一趟自己去取，不刷整页）。 */
    this.el.querySelector('.gp-input').value = node.prompt || '';
    /* 这张卡左边连着文本卡 → 白字下面那块灰字立刻显出被引用的那段（#295 用法一） */
    this.paintLinked();
    this.paintCount();
    this.paintRefs();
    /* 引用的文本里有「16:9」这种比例时，打开面板这一刻就把比例下拉切过去（不抢他手挑的档） */
    this.syncRatio(node, true);
    this.paintChips();
    this.sync();
    this.paintHeight();
  };

  /** 基础宽度 = 正好写满 42 个字那一行的宽度。
      按输入框自己的实际字体量出来（不是拍一个像素数），所以字号一改它就跟着变准。
      量一次存起来：面板每帧都要定位，反复读 computed style 会强制重排。 */
  GenPanel.prototype.baseWidth = function () {
    if (this._baseW) return this._baseW;
    var cs = getComputedStyle(this.input);
    var st = getComputedStyle(this.el);
    var ctx = this.app.measureCtx;
    var old = ctx.font;
    ctx.font = cs.fontSize + ' ' + cs.fontFamily;
    var textW = ctx.measureText(new Array(PROMPT_BASE_CHARS + 1).join('字')).width;
    ctx.font = old;
    var pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) +
      parseFloat(st.paddingLeft) + parseFloat(st.paddingRight) +
      parseFloat(st.borderLeftWidth) + parseFloat(st.borderRightWidth);
    this._baseW = Math.ceil(textW + pad);
    return this._baseW;
  };

  /** 展开窗的尺码 —— 宽和高都只从这一处出。文本卡片那颗 ⤢ 展开的窗照同一个返回值，
      两扇才一定一样大（用户 2026-10-18：「高度与宽度都跟下拉框展开的一致」）。
      窗口比这档窄/矮时跟着窗口收。 */
  GenPanel.prototype.bigSize = function () {
    var cw = this.app.canvas.clientWidth, ch = this.app.canvas.clientHeight;
    var lh = parseFloat(getComputedStyle(this.input).lineHeight) || 22.4;
    return {
      w: Math.min(Math.round(this.baseWidth() * (PROMPT_MAX_CHARS / PROMPT_BASE_CHARS)), cw - 16),
      h: Math.min(ch - 16, Math.round(lh * PROMPT_EXPAND_LINES) + PROMPT_BIG_EXTRA)
    };
  };

  /** 高度按行数走：5 行是基础高，第 6 行起逐行长高，超过 15 行就定高并让文字滚动。
      量 scrollHeight 之前要先把高度暂时收成 0，否则量到的是上一次的高度而不是内容高度。 */
  GenPanel.prototype.paintHeight = function () {
    if (this.expanded) { this.paintHl(); return; }              // 展开态高度由 flex 定，别写内联高度抢
    var cs = getComputedStyle(this.input);
    var lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.6 || 22;
    var lo = Math.round(lh * PROMPT_BASE_LINES), hi = Math.round(lh * PROMPT_MAX_LINES);
    this.input.style.height = '0px';
    var need = this.input.scrollHeight;
    this.input.style.height = Math.max(lo, Math.min(hi, need)) + 'px';
    this.input.style.overflowY = need > hi ? 'auto' : 'hidden';
    this.paintHl();
  };

  /** 镜像层真正要跟上文字区的只有三样：宽、高、滚到哪。字是画在这一层上的（textarea 那层字是透明的），
      盒子比文字区矮一格，下面那一截就一个字都没有 ——「显示一半、下面一大片空白」（#487，用户 2026-11-13）。
      scrollTop 不跟着走，第一行还会被切掉半截。
      ⚠ 这里只搬盒子、不重建文字（重建是 paintHl 的事），所以每帧调也不会把这一大段字重新排一遍。 */
  GenPanel.prototype.syncHlBox = function () {
    var hl = this.hl, ta = this.input;
    if (!hl || !ta) return;
    var w = ta.clientWidth + 'px', h = ta.clientHeight + 'px';
    if (hl.style.width !== w) hl.style.width = w;
    if (hl.style.height !== h) hl.style.height = h;
    /* 先量后搬：盒子一改，浏览器可能把镜像层自己的 scrollTop 夹到新上限，
       所以 scrollTop 必须写在宽高之后才留得住 */
    var top = ta.scrollTop;
    if (hl.scrollTop !== top) hl.scrollTop = top;
  };

  /** 输入框底下那层镜像：文字跟 textarea 一字不差（【参考图N】本身就是真文字），
      只是把它染成截图那个黄色 —— textarea 做不到只给一部分字上色。
      字体、行高、字距、宽度全从输入框现抄，撑宽/改行数/出滚动条都不会跟丢。
      注意：镜像里绝不能给标记加粗或改字号，宽度一变两层就错位了。 */
  GenPanel.prototype.paintHl = function () {
    var hl = this.hl, ta = this.input;
    if (!hl || !ta) return;
    var cs = getComputedStyle(ta);
    hl.style.fontFamily = cs.fontFamily;
    hl.style.fontSize = cs.fontSize;
    hl.style.fontWeight = cs.fontWeight;
    hl.style.lineHeight = cs.lineHeight;
    hl.style.letterSpacing = cs.letterSpacing;
    hl.textContent = '';
    var v = ta.value || '', last = 0, m;
    MARK_RE.lastIndex = 0;
    while ((m = MARK_RE.exec(v))) {
      if (m.index > last) hl.appendChild(document.createTextNode(v.slice(last, m.index)));
      var s = document.createElement('span');
      s.className = 'mk';
      s.textContent = m[0];
      hl.appendChild(s);
      last = m.index + m[0].length;
    }
    if (last < v.length) hl.appendChild(document.createTextNode(v.slice(last)));
    hl.appendChild(document.createTextNode('\u200b'));
    this.syncHlBox();
  };

  /** 按当前参考图的顺序，把提示词里的标识重排一遍（匹配上、✕ 掉一张、断开连线之后都要调，
      不然文字里标着 1、3 而卡片是 1、2，对不上）。措辞和号都出自 `refMarkMap` 那一份。
      ⚠ 该不该维护标识，看的是**场上还有没有一条 @ 来的引用**（匹配素材连的 + 弹层挑的），
      不是那颗灯亮不亮 —— 手动 @ 挑的引用不点灯（用户 2026-10-23 点名），但标识照样得跟着走。
      一条 @ 来的引用都不剩了 → 文字里剩的都是旧标识，一并清掉。 */
  GenPanel.prototype.renumberMarks = function (list) {
    var node = this.node();
    if (!node) return;
    list = list || refCards(this.app, node);
    if (!list.some(function (r) { return isAtVia(r.via); })) {
      var bare = String(this.input.value || '').replace(MARK_RE, '');
      if (bare !== this.input.value) this.setPromptText(bare, true);
      return;
    }
    this.setPromptText(renumberMarks(this.input.value, refMarkMap(this.app, node)), true);
  };

  /** 打字之后对账：提示词里已经不 @ 某张自动匹配进来的图了，就把那张的连线和缩略图一起摘掉
      （你要的「删文本 = 参考图跟着删」，用户 2026-10-23 补：视频 / 文本那份也一样）。
      只动 @ 这一系连的线（匹配素材连的 + 弹层挑的都算）—— 手拖的那根是你自己接的，
      句子里 @ 没 @ 不该管它。改名重排时走 keepCaret，光标留在原处。 */
  GenPanel.prototype.reconcileMarks = function () {
    var node = this.node(), app = this.app;
    if (!node) return;
    /* 判据是"场上有没有 @ 来的引用"，不是那颗灯亮不亮：手动 @ 弹层挑的引用不点灯，
       但把句子里那个名字删掉，它带进来的那条引用照样该走 */
    if (!refCards(app, node).some(function (r) { return isAtVia(r.via); })) return;
    var listed = Object.create(null), names = Object.create(null);
    matchMentions(app, this.input.value, node.id).hit.forEach(function (id) { listed[id] = 1; });
    eachMention(this.input.value, function (nm) { names[nm] = 1; });
    var text = String(this.input.value || '');
    var cut = app.doc.edges.filter(function (ed) {
      if (!isAtVia(ed.via) || (ed.from !== node.id && ed.to !== node.id)) return false;
      var n = app.doc.byId(ed.from === node.id ? ed.to : ed.from);
      if (!n) return false;
      /* 视频 / 文本也能是 @ 弹层挑进来的（匹配素材按名字只认图片节点，那是 10-18 定的老规矩），
         所以这里按"这个名字在文字里还写着没有"再认一道。
       ⚠ 最后那一下 `@[整串名字]` 是给"名字里有 @ 认不出的符号"那种卡兜底的（图2(1) 这种）：
         它们标不出标识，但线不该被下一次打字误剪。 */
      if (listed[n.id] || names[n.name] || text.indexOf('@[' + n.name + ']') >= 0) return false;
      return true;
    }).map(function (ed) { return ed.id; });
    if (cut.length) app.cmd.deleteEdges(cut);
    this.renumberMarks();
    if (cut.length) this.paintRefs();
  };

  /** 【参考XN】当一个字来删：退格/删除一次抹掉整串，不留半截标识，并把对应那张参考图摘掉
      （等于点卡片上的 ✕）。删到哪一步跟这根线的来源走（见下面那段）：
      手动 @ 挑的连 `@[名字]` 一起删，匹配素材按名字连的 / 手拖的只删标识、他打的字留着。
      按住选区删也算 —— 选区盖到哪几串标识，那几串就整串带走（少删半截都不算数）。
      标识本身是「@名字」带出来的附属品：只是改到别的字、名字还在、线还在，它会自己补回来。 */
  GenPanel.prototype.dropMark = function (e) {
    var ta = this.input, node = this.node(), app = this.app;
    if (!node) return;
    var s = ta.selectionStart, en = ta.selectionEnd, v = ta.value, m;
    var marks = [];                                 /* 这次要整串删掉的标识：[起, 终] */
    if (s === en) {
      var back = e.key === 'Backspace';
      /* 光标紧贴标识的头/尾才算：各取一小截来匹配（标识最长 9 个字符：【参考视频12】） */
      var seg = back ? v.slice(Math.max(0, s - 12), s) : v.slice(s, s + 12);
      m = seg.match(back ? /【参考(?:图|视频|文本)\d+】$/ : /^【参考(?:图|视频|文本)\d+】/);
      if (!m) return;
      marks.push([back ? s - m[0].length : s, back ? s : s + m[0].length]);
    } else {
      MARK_RE.lastIndex = 0;
      while ((m = MARK_RE.exec(v))) {
        if (m.index >= en) break;
        if (m.index + m[0].length > s) marks.push([m.index, m.index + m[0].length]);
      }
      if (!marks.length) return;                    /* 选区里没标识 = 常规删除，别抢 */
    }
    /* 选区和整串标识可能搭在一起，先并成几段再删；从后往前删，前面的下标才不乱 */
    var spans = (s === en ? marks.slice() : marks.concat([[s, en]])).sort(function (p, q) { return p[0] - q[0]; });
    var merged = [];
    spans.forEach(function (sp) {
      var la = merged[merged.length - 1];
      if (la && sp[0] <= la[1]) { if (sp[1] > la[1]) la[1] = sp[1]; }
      else merged.push(sp.slice());
    });
    /* 编号要在动手之前读：删完线就少了、后面的编号全往前挪（措辞和号都出自 refMarkMap 那一份） */
    var map = refMarkMap(app, node), byMark = Object.create(null);
    Object.keys(map).forEach(function (k) { byMark[map[k].text] = map[k]; });
    var gone = [];
    marks.forEach(function (r) {
      var hit = byMark[v.slice(r[0], r[1])];
      if (hit && gone.indexOf(hit) < 0) gone.push(hit);
    });
    e.preventDefault();
    app.history.push();                             /* 记一笔：一次撤销能把整段字和那些图一起还原 */
    var v1 = '', from0 = 0, caret = 0;
    merged.forEach(function (sp, i) {
      v1 += v.slice(from0, sp[0]);
      if (!i) caret = v1.length;
      from0 = sp[1];
    });
    v1 += v.slice(from0);
    /* 删到哪一步，跟这根线的来源走（跟 ✕ 同一个口径，用户 2026-10-23 两张截图）：
       手动 @ 弹层挑的（'at'）→ 连它前面那个 @[名字] 一起删；
       匹配素材按名字连的 / 手拖的 → **只删这一条标识**，他自己打的 @名字 留在句子里。
       线一律要剪：不剪的话下一帧 renumberMarks 照着"还连着 + 还 @ 着"把标识原样补回来（#52）。 */
    var v2 = v1;
    gone.forEach(function (g) { if (g.via === 'at') v2 = stripMention(v2, g.name); });
    ta.value = v2;
    var cp = mapPos(v1, v2, caret);
    ta.setSelectionRange(cp, cp);
    var cut = [], unref = [];
    gone.forEach(function (g) { if (g.edge) cut.push(g.edge); else unref.push(g.id); });
    if (cut.length) app.doc.removeEdges(cut);
    unref.forEach(function (id) {
      var at = (node.refs || []).indexOf(id);
      if (at >= 0) node.refs.splice(at, 1);
    });
    this.paintCount();
    this.syncPrompt();
    this.renumberMarks();                           /* 少了一张 → 后面的编号往前挪；文字没变时直接早退 */
    this.paintRefs();
    this.paintHeight();                             /* 早退时 setPromptText 不会重画着色层，这儿补一次：
                                                       不然最后一串标识删掉了，黄色的它还糊在镜像层上 */
    this.sync();
    app.renderer.invalidate();
    app_touch(app);
  };

  /** 字数计数 n/50000。到顶了变红 —— 不然 maxlength 悄悄吃掉后面的字，看起来像输入框坏了 */
  GenPanel.prototype.paintCount = function () {
    var n = this.input.value.length;
    var el = this.el.querySelector('.gp-count');
    if (!el) return;
    el.querySelector('b').textContent = n;
    el.classList.toggle('full', n >= PROMPT_MAX);
  };

  GenPanel.prototype.hide = function () {
    this.nodeId = null;
    this.el.style.display = 'none';
    this.paintBusy();                    /* 没选中卡片时面板上不该留着任何"还在生成"的样子 */
    /* 大编辑窗是给"这一个节点"用的，换节点就收回，不然下一个节点一选中就弹个满屏窗 */
    this.expanded = false;
    this.el.classList.remove('big');
    this.scrim.classList.remove('on');
    if (this.pop) this.pop.remove();
    this.pop = null;
    this._mt = null;
    this._mtArm = false;
  };

  /** 走「API生成」时，面板上这条模型必须是设置那两页里的一条（用户 2026-10-16 定的）：
      库里一条都没有 → 清空（那颗钮跟着灰掉、写着「无」）；存的那条已经被删掉/不在清单里 → 换成清单第一条。
      返回 true = 改过值，调用方要落一次盘。 */
  GenPanel.prototype.syncModel = function (g, opts) {
    if (!opts) { var had = !!g.modelAcc; g.modelAcc = ''; return had; }   /* 走豆包：不该记住谁家的 */
    var hit = null, byName = null;
    opts.forEach(function (o) {
      if (o.name !== g.model) return;
      if (!byName) byName = o;
      if (!hit && (!g.modelAcc || o.accId === g.modelAcc)) hit = o;
    });
    hit = hit || byName || opts[0] || null;
    var m = hit ? hit.name : '', a = hit ? hit.accId : '';
    if ((g.model || '') === m && (g.modelAcc || '') === a) return false;
    g.model = m; g.modelAcc = a;
    return true;
  };

  GenPanel.prototype.paintChips = function () {
    var node = this.node();
    if (!node) return;
    var g = defGen(node);
    /* 提示词框那句灰字跟着类型走：文本节点上写「描述你想生成的画面」是答非所问 */
    var inpPh = this.el.querySelector('.gp-input');
    if (inpPh) inpPh.placeholder = g.kind === 'text' ? '想让模型写点什么...' : '描述你想生成的画面...';
    var set = function (act, text, key) {
      var b = this.el.querySelector('[data-act="' + act + '"] .lb');
      if (!b) return;
      if (!key) { b.textContent = text; return; }
      /* 字段名单独一个 span，好跟后面的值拉开距离 —— 挤成「比例自适应」一串读着像一个词 */
      b.textContent = '';
      var k = document.createElement('span');
      k.className = 'gp-lb-k';
      k.textContent = key;
      b.appendChild(k);
      b.appendChild(document.createTextNode(text));
    }.bind(this);
    var capPage = g.kind === 'video' ? '视频模型' : g.kind === 'text' ? '文本模型' : '图片模型';
    var capPill = g.kind === 'video' ? '「视频」' : g.kind === 'text' ? '「文本」' : '「图片」';
    /* 文本节点只有"比例"没意义（豆包/API 两颗渠道都在，模型下拉跟着渠道换清单 —— 用户 2026-10-17 要的） */
    var noRatio = g.kind === 'text';
    var cRatio = this.el.querySelector('[data-act="ratio"]');
    if (cRatio) cRatio.classList.toggle('hide', noRatio);
    set('chan', CHANS[g.chan] || '豆包生成');
    /* 模型那一颗：走 API 时它只认设置那三页里的清单，一条都没有就写「无」并且点不动（按你 2026-10-16 定的） */
    var mOpts = modelOpts(g);
    if (this.syncModel(g, mOpts)) app_touch(app);
    set('model', g.model || '无');
    var mBtn = this.el.querySelector('[data-act="model"]');
    if (mBtn) {
      /* 这颗只在"面板挑的模型真有人拿它办事"的时候留着，其余整颗不见：
         · API生成 → 就是它决定发去哪家、调哪个模型（图片/视频/文本都要）
         · 豆包生成的图片、视频 → 名字会写进提示词末尾那句「生成图片使用 X 模型」（#58）
         · Muse生成 → 那一页没有这颗（用户 2026-10-31 23:18 点名去掉，图片/视频卡都算）
         · 文本卡走豆包 / Muse → 值只是「豆包」两个字：文本那条不写「使用 X 模型」那半句
           （见 syncTail 里 `g.kind !== 'text'` 那一句），也不决定发去哪儿 —— 摆着像个坏掉的下拉。
           用户 2026-11-02 两张截图（豆包生成、Muse生成 各一张）圈的红框点的就是它，说"可以去掉"。 */
      var 模型有用 = g.chan === 'api' || (g.chan === 'doubao' && g.kind !== 'text');
      mBtn.classList.toggle('hide', !模型有用);
      var none = !!mOpts && !mOpts.length;
      mBtn.disabled = none;
      mBtn.title = none
        ? '设置 · ' + capPage + ' 里还没有可选项：先去「设置 · 模型API」同步模型并勾上' + capPill + '，这一单才能选模型'
        : '这一单用哪个模型：' + (mOpts ? '走 API 时这里列的就是「设置 · ' + capPage + '」那一页' : '豆包那边的模型列表');
    }
    /* 比例、数量/时长、分辨率都在同一个下拉里（用户 2026-10-18：分辨率不要单开一颗）。
       图片显示「比例 4:3 · 3张」，视频显示「比例 16:9 · 720p · 5秒」；选自动就是「比例 自适应」。
       分辨率那截只有视频 + API生成 + 认得出模型家族才挂上（见 resFam / AC.ai.RES_FAMILY）：
       手里那档不在新清单里就落到那一家的默认档（别留一个发不出去的值），
       换回认不出的模型就清空（不偷偷带着老档位发）。 */
    var famR = resFam(g);
    if (famR) { if (famR.list.indexOf(g.res) < 0) { g.res = famR.def; app_touch(this.app); } }
    else if (g.res) { g.res = ''; app_touch(this.app); }
    /* 时长同理夹进这一家的区间：在 Seedance 2.5 上拉到 30 秒，换回 2.0 那一档得落回它给得到的最大秒数，
       不能留着一个发不出去的值（老工程里存的 2 秒、3 秒也一样，换到最短 4 秒的一家就被抬上来） */
    var dr = durR(g);
    if (g.duration) {
      var cd = AC.clamp(Math.round(g.duration), dr.min, dr.max);
      if (cd !== g.duration) { g.duration = cd; app_touch(this.app); }
    }
    var rItem = RATIOS.filter(function (x) { return x.name === g.ratio; })[0];
    /* #505：老卡里存着已经从清单上删掉的档（2:3 / 3:2）时，**值一个字不动**，只把显示归一：
       不归一就会在钮上印出「2:3 / 2K」这种内部写法（跟别的档印「2:3」对不齐，看着像坏了）。
       ⚠ 这里绝不做"落到最近的一档"那种换算 —— 比例是他构图的一部分，偷偷换比少一档更坏。 */
    var rLbl = rItem ? rItem.label : String(g.ratio || '').split('/')[0].trim() || '自适应';
    set('ratio', rLbl + (famR ? ' · ' + (g.res || famR.def) : '') + ' · ' +
      (g.kind === 'video' ? (g.duration || durDef(g)) + '秒' : g.count + '张'), '比例');
    this.el.querySelector('[data-act="expand"]').innerHTML = AC.iconSvg(this.expanded ? 'shrink' : 'expand');
  };

  /** 上一帧这张卡还连着哪几条**@ 弹层挑的**引用（按节点 id 记）。这一帧少掉的，就是"断开连线"
      那一下，把它的名字报回去，让 paintRefs 把提示词里那一整段（`@[名字]【参考XN】`）摘掉。
      ⚠ 只认 via='at'：点「匹配素材」按名字连的那几条，断开时只该掉标识、他打的字要留着
      （用户 2026-10-23 点名要分这两种情况）。
      基线按节点存着、面板收起来也不丢：画布上剪线要点那根线，卡片跟着就失选了。 */
  GenPanel.prototype.syncCutRefs = function (node, list) {
    var app = this.app, mine = Object.create(null);
    if (!node) return [];                    /* 媒体字节回来时也会叫 paintRefs，那一刻可能没选中卡片 */
    list.forEach(function (r) {
      if (r.via !== 'at') return;
      var n = app.doc.byId(r.id);
      if (n) mine[n.id] = n.name;
    });
    var seen = this._refSeen || (this._refSeen = Object.create(null));
    var prev = seen[node.id], gone = [];
    if (prev) {
      Object.keys(prev).forEach(function (id) { if (!mine[id]) gone.push(prev[id]); });
    }
    if (Object.keys(mine).length) seen[node.id] = mine;
    else delete seen[node.id];
    return gone;
  };

  /** 参考图缩略图排在「添加参考图」那颗虚线钮的左边（照你截图的位置和样式）：
      圆角方块、底部一条通栏深色带上写「参考图N」，鼠标滑上去右上角才冒出红底白叉。
      连线来的 ✕ 剪断那条线，@匹配素材 来的 ✕ 从列表里去掉 —— 删完都不会自己长回来。 */
  GenPanel.prototype.paintRefs = function () {
    var box = this.el.querySelector('.gp-refs'), node = this.node(), self = this;
    if (!box) return;
    if (node && node.refs && node.refs.length) {
      var keep = node.refs.filter(function (id) {
        var n = self.app.doc.byId(id);
        if (!n) return false;
        if (n.type === 'image' || n.type === 'video') return !!n.src;
        return n.type === 'text' && !!String(n.text || '').trim();
      });
      if (keep.length !== node.refs.length) node.refs = keep;
    }
    var list = refCards(this.app, node);
    this._refList = list;
    /* 线被剪掉了（✕、画布上双击那根线、把那张卡删了）→ 提示词里那条 @[名字]【参考XN】整段跟着走
       （用户 2026-10-23）。只跟 @ 绑来的那几条：手拖的线他随时会剪、剪完还想留着句子里那个名字。
       对账按**节点 id**，不按名字 —— 他把素材卡改了名，那条引用还在，不该当成断开。 */
    var cutNames = this.syncCutRefs(node, list);
    if (cutNames.length) {
      var t0 = this.input.value;
      cutNames.forEach(function (nm) { t0 = stripMention(t0, nm); });
      if (t0 !== this.input.value) {
        this.setPromptText(t0);
        this.syncPrompt();
        this.renumberMarks();
        list = refCards(this.app, node);
        this._refList = list;
      }
    }
    /* 「匹配素材」这颗灯：只有**点过它、并且真的按名字连上了**才亮（你 2026-10-23 又点明一次：
       手动 @ 弹层挑的那种不算，别把它撑亮）。所以判据只看 via='match' 那些线还在不在 ——
       手拖的、@ 弹层挑的都跟这颗灯无关。灯灭的时候标识由下面那份 renumberMarks 一起清。 */
    if (node && node.matchOn && !list.some(function (r) { return r.via === 'match'; })) {
      node.matchOn = false;
      this._refsKey = '';                    /* 强制走一遍下面的重画，别把空列表留在 DOM 上 */
      app_touch(this.app);
    }
    /* 按钮亮不亮 = 这个开关开没开（node.matchOn），不是点过没点过 */
    var pill = this.el.querySelector('[data-act="match"]');
    if (pill) {
      var onRef = !!(node && node.matchOn);
      pill.classList.toggle('on', onRef);
      pill.title = onRef ? '已按 @名字 匹配素材：再点一下切回不匹配（会剪断参考图的连线）'
        : '点击按提示词里的 @名字，把画布上同名的图片节点连过来当参考图';
    }
    /* key 里带上"图到位没有"：到了要重画一次，不然缩略图会一直空着。
       卡片只有 66 像素见方，拿的必须是小图档 —— 直接把 2K 原图塞进 <img>，
       点一次匹配素材挂十几张就是几百兆解码位图，界面要停好几秒 */
    var key = list.map(function (r) {
      var n = self.app.doc.byId(r.id);
      /* 文本卡片没有"字节到位没"这一说，拿内容长度当版本：改了字就要重画那几句话 */
      var ready = n && n.type === 'text' ? 't' + String(n.text || '').length : (refAddr(n) ? '1' : '0');
      return r.id + ':' + (r.edge || '') + ':' + ready;
    }).join(',');
    if (key === this._refsKey && box.querySelectorAll('.gp-ref').length === list.length) return;
    this._refsKey = key;
    /* 参考图名单变了（连线进来、✕ 掉、节点被删）→ 提示词里的编号跟着重排，不能留跳号。
       标识归不归这份管，看场上还有没有一条 @ 来的引用（renumberMarks 自己判，灯亮不亮不算） */
    if (node) this.renumberMarks(list);
    /* 只重画缩略图那几张，虚线钮一直留在这排的最后（它得跟着最后一张走，不能当兄弟） */
    var dash = box.querySelector('.gp-sq.dash');
    [].slice.call(box.querySelectorAll('.gp-ref')).forEach(function (el) { el.remove(); });
    /* 序号按类型各数各的（用户 2026-10-18 的排法）：图片参考1…、视频1…、文本1…；
       名单本身已经按 图片 → 视频 → 文本 排好（见 refCards） */
    var nums = { image: 0, video: 0, text: 0 };
    list.forEach(function (r, i) {
      var n = self.app.doc.byId(r.id);
      var isVid = !!(n && n.type === 'video');
      var isTxt = !!(n && n.type === 'text');
      var kind = isTxt ? 'text' : isVid ? 'video' : 'image';
      nums[kind]++;
      var card = document.createElement('div');
      card.className = 'gp-ref' + (isTxt ? ' tx-ref' : '');
      var ph = document.createElement('div');
      ph.className = 'ph';
      /* 字节在媒体库里：引用没到位就先空着，mediaReady 会重画这一排。
         挂的是小图档：66 像素的卡片去解码整张 2K 原图，点一次匹配素材要停好几秒。
         视频那一档没有"小图档"，挂一个不播的 <video> 当封面（跟画布上那个节点同一个路子） */
      var addr = refAddr(n);
      var img = isTxt ? document.createElement('div') : document.createElement(isVid ? 'video' : 'img');
      if (isTxt) {
        /* 文本节点没有画面可缩略：封面是一块灰底 + 四道横杠（照用户 2026-10-18 那张截图），
           底下那行字也跟着改成「文本N」—— 序号仍是这一排的顺序，跟提示词里那条【参考图N】对得上 */
        img.className = 'ic';
        img.innerHTML = AC.iconSvg('txref');
        img.title = n.name + '：' + String(n.text || '').trim();
      } else if (isVid) {
        img.muted = true; img.playsInline = true; img.preload = 'metadata';
        img.addEventListener('loadedmetadata', function () {
          /* 挪到 0.1 秒：只 preload=metadata 的话，有些浏览器不把第一帧画出来 */
          try { img.currentTime = 0.1; } catch (e) { void e; }
        });
        if (addr) img.src = addr;
      } else {
        img.alt = '';
        if (addr) img.src = addr;
      }
      var nm = document.createElement('span');
      nm.className = 'nm';
      nm.textContent = (isTxt ? '文本' : isVid ? '视频' : '参考') + nums[kind];
      card.setAttribute('data-i', String(i));
      ph.appendChild(img);
      ph.appendChild(nm);
      var x = document.createElement('button');
      x.className = 'x';
      x.setAttribute('data-act', 'unref');
      x.setAttribute('data-i', String(i));
      /* 同一颗 ✕，删法分三种（用户 2026-10-23 点名要分情况）—— 鼠标上先说清楚，别按完才发现 */
      x.title = !r.edge ? '移除这张参考图'
        : r.via === 'at' ? '断开这根线：提示词里 @[' + n.name + '] 和它后面那条【参考…】一整段一起删'
        : r.via === 'match' ? '断开这根线：只删【参考…】那条标识，你写的 @' + n.name + ' 留着'
        : '断开这张参考图的连线（手拖的那根，提示词不动）';
      x.textContent = '✕';
      card.appendChild(ph);
      card.appendChild(x);
      box.insertBefore(card, dash);
    });
  };

  /** 事件目标 → 它所在那张缩略卡对应的那条引用（卡片上的 data-i 是排好序那份名单的下标） */
  GenPanel.prototype.refAt = function (target) {
    var card = target && target.closest ? target.closest('.gp-ref') : null;
    if (!card) return null;
    var rec = (this._refList || [])[parseInt(card.getAttribute('data-i'), 10)];
    var n = rec && this.app.doc.byId(rec.id);
    return n ? { rec: rec, n: n } : null;
  };

  /** 双击缩略卡 = 把那张被引用的卡拉到画布正中（跟素材清单双击定位同一个算法）。
      只挪相机、不改选中：面板还绑在当前这张卡上，跳走反而碍事。 */
  GenPanel.prototype.refDbl = function (e) {
    var hit = this.refAt(e.target);
    if (!hit) return;
    var cam = this.app.camera, n = hit.n;
    e.preventDefault();
    e.stopPropagation();
    cam.x = n.x + n.w / 2 - cam.vw / 2 / cam.scale;
    cam.y = n.y + n.h / 2 - cam.vh / 2 / cam.scale;
    this.app.renderer.invalidate();
  };

  /** 右键缩略卡 = 直接进看原图那一层，中间不再弹菜单（用户 2026-10-18 点名）。
      文本那张没有"原图"可看，看层里摆的是整段原文。 */
  GenPanel.prototype.refView = function (e) {
    var hit = this.refAt(e.target);
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    this.viewOriginal(hit.n);
  };

  /** 看原图那层浮层：图片按原始尺寸摆（超屏等比缩进去）、视频给它自己播、文本整段读。
      字节还没回来就点名一句，不静默。 */
  GenPanel.prototype.viewOriginal = function (n) {
    var app = this.app, box = this.view, self = this;
    var isTxt = n.type === 'text';
    var url = isTxt ? '' : AC.Media.url(n.src);
    if (!isTxt && !url) { app.ui.toast('这张的原图还没回来，等它到了再点一次', 1); return; }
    this.closeView();
    var el;
    if (isTxt) {
      el = document.createElement('div');
      el.className = 'gv-tx';
      el.textContent = String(n.text || '');
    } else if (n.type === 'video') {
      el = document.createElement('video');
      el.className = 'gv-media';
      el.src = url; el.controls = true; el.loop = true; el.playsInline = true;
      var pr = el.play && el.play();
      if (pr && pr.catch) pr.catch(function () { void 0; });
    } else {
      el = document.createElement('img');
      el.className = 'gv-media';
      el.src = url; el.alt = '';
    }
    box.appendChild(el);
    box.classList.add('on');
    /* Esc 关：挂在 document 的捕获那一层 —— 输入框自己的 keydown 会 stopPropagation，
       不抢在它前面按 Esc 就只关得掉输入框、关不掉这层 */
    this._viewKey = function (ev) {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      self.closeView();
    };
    document.addEventListener('keydown', this._viewKey, true);
  };

  GenPanel.prototype.closeView = function () {
    var box = this.view;
    if (!box || !box.classList.contains('on')) return;
    box.classList.remove('on');
    var v = box.querySelector('video');
    if (v) { try { v.pause(); } catch (e) { void e; } }
    box.innerHTML = '';
    if (this._viewKey) {
      document.removeEventListener('keydown', this._viewKey, true);
      this._viewKey = null;
    }
  };

  /** 展开 / 收回编辑窗：⤡ 按钮和点遮罩都走这一个入口 */
  GenPanel.prototype.setExpanded = function (on) {
    if (this.expanded === on) return;
    this.expanded = on;
    this.paintChips();
    this.sync();
    if (!on) this.paintHeight();   // 收回来了才重新按行数定高
  };

  /** 跟随相机：面板贴在节点下方，尺寸不随缩放变化，只跟着移动。
      展开态例外 —— 那是居中的大编辑窗，不再贴着节点。 */
  GenPanel.prototype.sync = function () {
    var app = this.app, node = this.node();
    if (!node || this.el.style.display === 'none') return;
    /* 参考图列表要跟着画布走：引用的节点可能在面板一直开着的时候被删掉。
       paintRefs 自己有"没变就不重画"的短路，每帧调也不浪费 */
    this.paintRefs();
    var cam = app.camera;
    var tl = cam.toScreen(node.x, node.y + node.h);
    var br = cam.toScreen(node.x + node.w, node.y + node.h);
    if (this.expanded) {
      var cw = app.canvas.clientWidth, ch = app.canvas.clientHeight;
      var sz = this.bigSize();
      this.el.classList.add('big');
      this.scrim.classList.add('on');
      /* display 必须写在这里：show() 用内联 style 设过 display，内联样式优先级高于
         #genpanel.big{display:flex}，只加 class 的话 flex 根本不生效（实测文字区被挤成 53px） */
      this.el.style.display = 'flex';
      /* 整扇窗的宽和高都钉在这一档（文本卡片那颗 ⤢ 展开的窗照 bigSize() 同一个数，
         两扇才一样大）；文字区吃剩下的那点高度、自己滚 */
      this.el.style.maxHeight = '';
      this.el.style.width = sz.w + 'px';
      this.el.style.height = sz.h + 'px';
      this.input.style.height = '';
      this.input.style.overflowY = 'auto';
      this.el.style.left = Math.max(8, Math.round((cw - sz.w) / 2)) + 'px';
      this.el.style.top = Math.max(8, Math.round((ch - sz.h) / 2)) + 'px';
      /* ⚠ 窗的尺码落在 DOM 上之后才能量到文字区的真身高 —— 镜像层那盒必须在**这一行**之后跟一次。
         旧写法只有上面那句「宽度对不上就 paintHl」，它在尺码还没变之前跑、又只看宽，
         于是展开后镜像层一直留着收起那档的 15 行高（实测 336 vs 文字区 601）：
         字画在它自己那块盒子里，下面 265 像素一个字都没有 =「显示一半、下面一大片空白」（#487）。 */
      this.syncHlBox();
      return;
    }
    this.el.classList.remove('big');
    this.scrim.classList.remove('on');
    this.el.style.display = 'block';
    this.el.style.height = '';
    /* 面板大小不跟画布缩放走：宽只由字数决定（42 字基础宽 → 54 字封顶），
       缩放/平移只让它跟着节点挪位置。之前拿节点在屏幕上的宽度定尺寸，
       结果放大一点框就变宽、缩小就变窄，字数的档位也就没意义了。 */
    var w = this.baseWidth();
    var len = (this.input.value || '').length;
    if (len > PROMPT_BASE_CHARS) {
      var t = Math.min(1, (len - PROMPT_BASE_CHARS) / (PROMPT_MAX_CHARS - PROMPT_BASE_CHARS));
      w = w * (1 + t * (PROMPT_MAX_CHARS / PROMPT_BASE_CHARS - 1));
    }
    var left = (tl.x + br.x) / 2 - w / 2;
    /* 窗口窄到装不下这个框时（侧栏开着 + 面板 795 宽），上限会小于下限，
       直接 clamp 会把面板甩到屏幕左边外面去；这时就贴左边 8px */
    left = AC.clamp(left, 8, Math.max(8, app.canvas.clientWidth - w - 8));
    var wStr = Math.round(w) + 'px';
    /* 宽度一变，折行数就变，高度得重算；只在真的变了时算，避免每帧强制重排 */
    if (this.el.style.width !== wStr) {
      this.el.style.width = wStr;
      this.paintHeight();
    }
    this.el.style.left = Math.round(left) + 'px';
    this.el.style.top = Math.round(tl.y + 12 * (node.w / 814) + 12) + 'px';
    this.el.style.maxHeight = Math.max(160, app.canvas.clientHeight - parseFloat(this.el.style.top) - 16) + 'px';
    /* 收起态同理：那一排参考图、面板被画布下边缘压矮，都会改文字区的可视高度，
       镜像层只在这时候跟一次（同一次比较：宽高 scrollTop 都没变就一个样式都不写） */
    this.syncHlBox();
  };

  /** 提示词里写了比例就自动切到那一档，并记住"这是文字带来的"；
      文字里没有了才退回自适应 —— 用户手动挑过的不抢回来（不然打字会把人家选的冲掉）。
      图片和视频走同一套逻辑。
      `linkedOnly`：只认连进来的文本卡，不重读卡片自己的提示词。面板每帧刷新、每次打开都走这一档
      —— 自己的提示词在打字/识别/发送那一刻已经同步过了；每帧重读会把"尾巴里旧的图片比例"当成
      他刚说的话（自测里那条"一次下拉都没碰过"就是这样被冲回自适应的）。 */
  GenPanel.prototype.syncRatio = function (node, linkedOnly) {
    var g = defGen(node);
    /* 卡片自己写的提示词优先；没写才看连进来的文本卡（2026-11-07 他要的：
       文本卡里写了「画面为16:9横版构图」，引到图片/视频节点上，比例下拉自己切到 16:9）。
       ⚠ 引用文本只当“默认值”：用户已经在比例下拉里手挑过的档不抢回来（跟手打提示词区分开，
         否则连着文本卡时每帧都会把他手选的 4:3 顶回 16:9）。 */
    var own = ratioInText(node.prompt);
    if (linkedOnly && own) return false;          /* 自己的提示词说了算，这趟不碰 */
    var hit = linkedOnly ? null : own, fromLinked = false;
    if (!hit) {
      hit = ratioInText(this.linkedPrompt(node));
      fromLinked = !!hit;
    }
    if (hit) {
      if (g.ratio === hit) return false;
      if (fromLinked && !g.ratioAuto && g.ratio !== '自动') return false;
      g.ratio = hit; g.ratioAuto = true;
      return true;
    }
    if (!g.ratioAuto) return false;
    g.ratio = '自动'; g.ratioAuto = false;
    return true;
  };

  /** 时长跟比例同一套：文字里写了秒数就自动切到那一档（好几段取最后一段，夹进这一条的区间），
      文字里没有了才退回这一条的默认档（豆包 / API 15 秒、Muse 10 秒）；用户在拉条上手动拖过的那档不抢回来。 */
  GenPanel.prototype.syncDuration = function (node) {
    if (node.type !== 'video') return false;
    var g = defGen(node);
    var hit = durInText(node.prompt, durR(g));
    if (hit) {
      if (g.duration === hit) return false;
      g.duration = hit; g.durationAuto = true;
      return true;
    }
    if (!g.durationAuto) return false;
    g.duration = durDef(g); g.durationAuto = false;
    return true;
  };

  GenPanel.prototype.syncPrompt = function () {
    var node = this.node();
    if (!node) return;
    node.prompt = this.input.value;
    var r = this.syncRatio(node), d = this.syncDuration(node);
    if (r || d) this.paintChips();
    this.syncName(node);
    app_touch(this.app);
  };

  /** 提示词给卡片起名字（用户 2026-10-18 两条，同一套机制）：
        图片节点 ← `@[xxx]` → 名字就是 xxx；
        视频节点 ← 行首「001-15秒」→ 名字「画面1」（他选的写法，不是「生成画面1」）。
      把那段删掉 → 名字回到它自己那一个（「新建的名称」= 被提示词抢走之前那个名字：
      拖进来的就是文件名、新建的就是「图片N」「视频N」）。第一次抢之前把原名记在 **`node.nameBase`**
      （`makeNode` 是 `Object.assign(n, extra)`，所以这字段自动跟着工程存/读），还回去之后抹掉。
      只管这两种节点（文本节点没提过）；锁住的不改也不还。
      跟手打提示词同一档处理：直接落在节点上、不占撤销格 —— 名字是从提示词派生出来的，
      一个字一压撤销会把撤销栈灌满（提示词自己也是这么直接写的）。 */
  GenPanel.prototype.syncName = function (node, text) {
    node = node || this.node();
    var app = this.app;
    if (!node || node.locked) return;
    if (node.type !== 'image' && node.type !== 'video') return;            /* 文本节点没提过，碰都不碰 */
    /* 默认读输入框（跟手打提示词那一下）；「一键识别」建卡时输入框里根本不是这段字，
       所以那条路把整段文字当参数递进来（applyPrompt） */
    var raw = text === undefined ? this.input.value : text;
    /* @ 弹层挑进来的那几个名字不参与起名（见 pickMention）：那是"别的卡片"的名字。
       文字里已经删干净的就从这份名单掉出去 —— 下次他手打同样的 @[名字] 仍按老规矩起名。 */
    if (node.refMentions && node.refMentions.length) {
      var present = Object.create(null);
      bracketNames(raw).forEach(function (k) { present[k] = 1; });
      var kept = node.refMentions.filter(function (k) { return !!present[k]; });
      if (kept.length !== node.refMentions.length) node.refMentions = kept;
    }
    var skip = Object.create(null);
    (node.refMentions || []).forEach(function (k) { skip[k] = 1; });
    var v = node.type === 'image' ? nameFromPrompt(raw, skip) : shotNameFromPrompt(raw);
    if (v) {
      if (v === node.name) return;
      if (!node.nameBase) node.nameBase = node.name;
      node.name = v;
    } else {
      if (!node.nameBase) return;
      node.name = node.nameBase;
      node.nameBase = '';
    }
    app.renderer.invalidate();
  };

  /** 一段已经写进 `node.prompt` 的文字，把它该带的三样补齐：比例（写了 16:9 就切那一档）、
      时长（行首「001-15秒」→ 15 秒）、名字（`@[名字]` / 「画面N」）。
      「一键识别」批量建卡走的就是这一条 —— 跟他在输入框里手打的是同一套逻辑，不另算一份，
      免得两处判据以后各走各的（那两个起名字的式子本来就只该有一份）。
      面板没打开也照跑：这三样只动节点字段，不碰 DOM。 */
  GenPanel.prototype.applyPrompt = function (node) {
    if (!node || node.recog) return false;
    var r = this.syncRatio(node), d = this.syncDuration(node);
    this.syncName(node, node.prompt);
    if (this.nodeId === node.id) this.paintChips();      /* 正好是面板上那张卡：那几颗的字跟着改 */
    this.app.renderer.invalidate();
    return !!(r || d);
  };

  /* 下拉里选的"几张 / 几秒 / 哪个模型 / 什么比例"要落到提示词的文字上：
     图片（豆包生成）= 「生成图片使用 X 模型，图片比例16:9，一次生成N张不同的图片」
       （用户 2026-10-20 定的原话格式）。豆包页面上那几颗设置钮本来就点不着（张数那颗藏在没有
        标签的 ··· 里，真机从来没成功过），而且现在**根本不再进「图像生成」那个页面** ——
        文字是这条路的唯一出口。少了哪一档就不写哪一半：1 张不多嘴、比例"自动"不写、没模型不写。
     视频（豆包生成）= 「生成视频使用 X 模型，视频比例16:9，视频时长15秒」
       （用户 2026-10-21 定的原话格式，跟图片那一句同一个说法；它取代 10-14 那五行「明确要求」，
        也取代更早那句「视频时长为：X秒」—— 那两份现在只当"旧东西"削，不再补）。
     同一句只留一条：换档是改写那一条（不会越选越多），退回 1 张 / 换回自动就把那半句削干净。 */
  var COUNT_TAIL = /(?:[，,、；;。\s]*一次生成\s*\d+\s*张不同的图)+\s*$/;
  var DUR_TAIL = /(?:[，,、；;。\s]*视频时长为\s*[:：]?\s*\d+(?:\.\d+)?\s*秒)+\s*$/;
  /* 老版那五行「明确要求」整段挂在末尾：按「1.明确要求」起、吃到串尾（换成一句话这一版后
     它属于"旧的东西"，必须继续削得动 —— 他工程里那些卡片提示词已经带着这段了） */
  var SPEC_TAIL = /\s*1\.明确要求：必须使用[\s\S]*$/;
  /* 我们给图片补的那句长什么样，一条正则说不清（三半句可有可无），所以循环削：
     每次只吃"末尾那句我们补的话"，吃到不吃为止。⚠ 分隔符里不能放句号 ——
     他自己写的提示词多半以「。」收尾，把句号吃掉等于改了人家的正文。 */
  var OUR_IMG_TAIL = [
    /[，,、；;\s]*生成图片使用[^\n]*$/,
    /* 老版（「生成图片…」那一句还没有之前）只往末尾补过一句「图片比例X」：它得单独削得动，
       否则换一次渠道就叠成「…，图片比例9:16，图片比例9:16」（他 2026-10-31 23:18 那张截图里
       正是这一串 —— 后面那句是我们补的，前面那句是上一次留下的旧尾巴）。 */
    /[，,、；;\s]*图片比例\s*[:：]?\s*\d+\s*[:：]\s*\d+[。.]?$/,
    /[，,、；;\s]*生成图片一次生成[^\n]*$/,
    /[，,、；;\s]*(?:图片比例)?[^\n]*一次生成\s*\d+\s*张不同的(?:图|图片)[。.]?$/
  ];
  function stripOurImageTail(s) {
    var last;
    do { last = s; for (var i = 0; i < OUR_IMG_TAIL.length; i++) s = s.replace(OUR_IMG_TAIL[i], ''); } while (s !== last);
    return s.replace(/\s+$/, '');
  }
  /* 视频那一句同样循环削（三半句可有可无，一条正则说不清）。分隔符里比图片那份多了个 \n ——
     老版那五行是整段换行挂在末尾的，换档时得连换行一起收干净。 */
  var OUR_VID_TAIL = [
    /[，,、；;\s\n]*生成视频使用[^\n]*$/,
    /[，,、；;\s\n]*视频比例[^\n]*$/,
    /* #507：API 那条的新句子是「视频比例X，视频分辨率Y，视频时长为Z秒」—— 上面那行「视频比例…」
       已经把整条吃到行尾，但**比例是「自动」时句子从「视频分辨率」开头**，那一档必须单独削得动，
       否则换一次分辨率就叠成「…，视频分辨率1080P，视频分辨率720P」（11-08 那张截图的形状）。 */
    /[，,、；;\s\n]*视频分辨率[^\n]*$/,
    /[，,、；;\s\n]*视频时长\s*\d+(?:\.\d+)?\s*秒[。.]?$/
  ];
  function stripOurVideoTail(s) {
    var last;
    do { last = s; for (var i = 0; i < OUR_VID_TAIL.length; i++) s = s.replace(OUR_VID_TAIL[i], ''); } while (s !== last);
    return s.replace(/\s+$/, '');
  }

  /** 视频 + 豆包生成：末尾那一句照面板下拉选的三档写（用户 2026-10-21 定的原话格式 ——
      选 Seedance 2.0 Fast、16:9、15 秒 → 「生成视频使用 Seedance 2.0 Fast 模型，视频比例16:9，视频时长15秒」）。
      它**取代**原先那五行「明确要求」：他现在给的这条路是"豆包回一句要确认 → 我们回一句确认生成视频"，
      不再靠那段话压着它别问；值也只写一遍，读着清楚。
      缺哪一档就不写哪一半：没模型不写模型、比例「自动」不写比例；时长视频一定要（下拉里总有个值）。 */
  function vidTail(g) {
    /* 「Muse生成」不写模型那半句：那一页没有这颗下拉（用户 2026-10-31 点名去掉红框那颗）*/
    var m = g.chan === 'muse' ? '' : String(g.model || '').trim();
    var r = String(g.ratio || '').split('/')[0].trim();
    if (r === '自动') r = '';
    var dr = durR(g);
    var d = AC.clamp(Math.round(g.duration || durDef(g)), dr.min, dr.max);
    var parts = [];
    if (m) parts.push('使用 ' + m + ' 模型');
    if (r) parts.push('视频比例' + r);
    parts.push('视频时长' + d + '秒');
    return (m || r ? '生成视频' : '') + parts.join('，');
  }

  /** #507（用户 2026-11-16 点名）：「API生成」那条视频也要在提示词末尾带上面板选的三档 ——
      例：万相 3.0 + 16:9 + 1080P + 12 秒 → 「视频比例16:9，视频分辨率1080P，视频时长为12秒」
      ⚠ 这三样**同时也在请求体里**（`ratio` / `resolution` / `duration` 是真参数），所以这一句不是唯一出口，
        是"给会读文字的那家 + 给人一眼看见这单按什么档发的"。也因此有两个约束：
        · **缺哪档就不写哪一半**：比例「自动」不写；分辨率要这一版认得出才写（认不出时面板那颗本来就灰着写「无」，
          这里绝不硬造一个值 —— 造出来的字符串和请求体里发的不是同一串，等于写假话）；时长一定写。
        · **大小写照这一版官方 Enum 原样**（万相/MiniMax 大写 `1080P`、Seedance/可灵小写 `1080p`，
          见 `AC.ai.VID_VERSIONS`）—— 别在这里顺手改成大写，改了就和实际发出去的那个值对不上。
      ⚠ 换档必须是**改写这一条**，不是再补一条：11-08 那张截图（「生成图片，生成图片，图片比例16:9」）
        就是"补句之前没先削旧句"的形状，所以 `OUR_VID_TAIL` 里跟着加了能削掉「视频分辨率…」的那一行。 */
  function apiVidTail(g) {
    var r = String(g.ratio || '').split('/')[0].trim();
    if (r === '自动') r = '';
    var famR = resFam(g);
    var res = famR ? ((g.res && famR.list.indexOf(g.res) >= 0) ? g.res : famR.def) : '';
    var dr = durR(g);
    var d = AC.clamp(Math.round(g.duration || durDef(g)), dr.min, dr.max);
    var parts = [];
    if (r) parts.push('视频比例' + r);
    if (res) parts.push('视频分辨率' + res);
    parts.push('视频时长为' + d + '秒');
    return parts.join('，');
  }

  /** 这一单该补的那句"要求"（模型 / 比例 / 张数 / 时长）—— 单独拎出来是因为还有第二种用法：
      提示词是从**连进来的文本卡**拿的（#295 用法一），那种时候不能往那张卡的提示词框里写，
      但这句话照样得挂在发出去的那段后面（豆包页面上那些设置钮不点了，这句话是唯一出口）。
      API 那条路：图片仍旧只有"几张 > 1"要在文字里说一遍；**视频从 #507 起也带那一句**（见 `apiVidTail`）。 */
  function tailSentence(g) {
    var isVid = g.kind === 'video';
    if (isVid) return g.chan !== 'api' ? vidTail(g) : apiVidTail(g);
    var want = '';
    var c = Math.max(1, Math.min(4, g.count || 1));
    if (g.chan === 'api') { if (c > 1) want = '一次生成 ' + c + ' 张不同的图'; }
    else {
      /* 「Muse生成」同样不写模型那半句（那颗下拉在这一条上已经去掉了） */
      var m = g.chan === 'muse' ? '' : String(g.model || '').trim();
      /* 面板比例存的是「16:9 / 2K」这种整名，写进话里只留「16:9」这一半；「自动」不写 */
      var r = String(g.ratio || '').split('/')[0].trim();
      if (r === '自动') r = '';
      var parts = [];
      if (m) parts.push('使用 ' + m + ' 模型');
      if (r) parts.push('图片比例' + r);
      if (c > 1) parts.push('一次生成' + c + '张不同的图片');
      /* 三档全空（没模型、比例自动、就 1 张）→ 一个字都不补，别在人家正文后面挂个空壳。
         只有"几张"这一项时沿用老那句的写法（前面不挂「生成图片」，读着才顺）。 */
      if (parts.length) want = (m || r ? '生成图片' : '') + parts.join('，');
    }
    return want;
  }

  /** 正文后面接这句话时的连接符：他自己写的多半以「。」收尾，那就空格接上，别再塞一个逗号进去 */
  function joinTail(body, want) {
    if (!want) return body;
    if (!body) return want;
    return body + (/[。.!！?？;；]$/.test(body) ? ' ' : '，') + want;
  }

  /** 换档时**收掉一长串重复的「，生成图片 / ，生成视频」**（只认连着两句以上的那种）：
      旧版换档只削「图片比例X」那半句、没削尾巴开头的「生成图片」，于是每换一次比例就多一句
      （2026-11-08 他那两张截图：框里变成「生成图片，生成图片，…，图片比例2:3」）。
      正文自己只有一句「生成图片」的不动 —— 那多半就是他写的正文。 */
  function 收重复字样(s, 字样) {
    var re = new RegExp('(?:[，,、；;\\s]*' + 字样 + '){2,}$');
    var m = re.exec(s);
    if (!m) return s;
    return m.index === 0 ? 字样 : s.slice(0, m.index) + '，' + 字样;
  }

  /** 正文 + 那句要求。**正文自己就以「生成图片 / 生成视频」收尾时，那两个字不再补一遍**：
      他要的是「生成图片，图片比例1:1」，换 16:9 时只把 1:1 换掉，绝不变成
      「生成图片，生成图片，图片比例16:9」。后面如果是「使用 X 模型」，直接连着写
      （原格式就是「生成图片使用 X 模型，图片比例Y」），别的项仍旧用逗号接。 */
  function 接尾巴(body, g) {
    var want = tailSentence(g);
    if (!want) return body;
    var b = String(body || '').replace(/\s+$/, '');
    if (!b) return want;
    var pre = /^(生成图片|生成视频)/.exec(want);
    if (pre && b.slice(-pre[1].length) === pre[1]) {
      var rest = want.slice(pre[1].length).replace(/^[，,、；;\s]+/, '');
      return b + (/^使用/.test(rest) ? '' : '，') + rest;
    }
    return joinTail(b, want);
  }

  GenPanel.prototype.syncTail = function (node) {
    var g = defGen(node);
    /* 提示词来自连进来的文本卡 → 一个字都不往这张卡的框里写（那句要求挂在发出去的那份后面，见 send()） */
    if (this.linkedPrompt(node)) return false;
    var raw = String(this.input.value || '');
    /* 只削当前这一类的那句：图片不该顺手删掉用户自己写的时长，视频也不该删张数 */
    var body = g.kind === 'video' ? stripOurVideoTail(raw) : stripOurImageTail(raw);
    if (g.kind !== 'video') body = body.replace(COUNT_TAIL, '');   /* 老版那句「一次生成 N 张不同的图」也认，一并收编 */
    /* 视频这里再收两份"旧东西"：更早那句「视频时长为：X秒」，和上一版那五行「明确要求」
       （他工程里那些卡片已经带着整段了，换这一版必须连段一起削干净，不然两套要求并存） */
    if (g.kind === 'video') body = body.replace(DUR_TAIL, '').replace(SPEC_TAIL, '');
    body = body.replace(/\s+$/, '');
    body = 收重复字样(body, g.kind === 'video' ? '生成视频' : '生成图片');
    var t = 接尾巴(body, g);
    if (t === raw) return false;
    this.setPromptText(t);
    return true;
  };

  /** 程序改提示词（插入/清除【参考图N】标识）一律走这里：
      输入框、节点、字数、高度、镜像着色层一起跟上，不留半套状态。
      keepCaret = 打字过程中改的（重排标识、删了 @名字 顺手删参考图）：光标必须留在原地，
      不然直接改 value 会把光标甩到文末，打一个字就跳走。 */
  GenPanel.prototype.setPromptText = function (t, keepCaret) {
    var node = this.node(), ta = this.input, old = ta.value;
    if (old === t && (!node || node.prompt === t)) return;
    var s0 = ta.selectionStart, e0 = ta.selectionEnd;
    ta.value = t;
    if (keepCaret) ta.setSelectionRange(mapPos(old, t, s0), mapPos(old, t, e0));
    if (node) node.prompt = t;
    this.paintCount();
    this.paintHeight();
  };

  function app_touch(app) {
    app.storage.autosave();
  }

  GenPanel.prototype.act = function (a, e) {
    var app = this.app, node = this.node();
    if (!node) return;
    var g = defGen(node);
    switch (a) {
      case 'expand':
        this.setExpanded(!this.expanded);
        break;
      case 'chan':
        this.openPop(e.target.closest('[data-act]'), CHAN_LABELS, function (v) {
          var was = g.chan === 'api' ? 'api' : 'doubao', next = chanOfLabel(v);
          /* 换路 = 能选的模型换了一整套。先把这一路选的那条记在 modelWeb / modelApi 上，
             换回来还是原来那条（不然两边来回切一次，之前的选择就没了）；
             要换过去的那条在新清单里没有，就落到新清单的第一条（API 那边一条都没有 → 清空，那颗钮变灰写「无」）*/
          if (was === 'api') { if (g.model) g.modelApi = g.model; } else g.modelWeb = g.model;
          g.chan = next;
          /* 时长跟着渠道走（他 2026-11-12 点名：切到「Muse生成」那一下就该落 10 秒，不是只有新建的卡）。
             三条规矩，别一刀切：
             ① 他**在这条渠道上亲手拖过**的那一档记住，来回切不许冲掉（跟 modelWeb/modelApi 同一个路子；
                "我的选择被切没了"他报过一整轮，见 #388）；
             ② 提示词里写了秒数（durationAuto）= 文字驱动，这一趟不动它，别把人家写的 25 秒改成 10；
             ③ 两条都不满足才落到新渠道的默认档。 */
          if (g.kind === 'video' && !g.durationAuto) {
            var 记 = g.durBy || (g.durBy = {});
            g.duration = 记[next] || durDef({ chan: next });
          }
          if (next === 'api') {
            if (g.modelApi) g.model = g.modelApi;
            this.syncModel(g, modelOpts(g));
          } else {
            g.modelAcc = '';
            if (g.modelWeb) g.model = g.modelWeb;
            else if (!webModels(g.kind).some(function (o) { return o.name === g.model; })) g.model = webModels(g.kind)[0].name;
          }
          /* 视频那一句只在豆包这条路写；换成 API 就整句撤掉（时长本来就随请求体下单）。
             图片那句同理 —— 模型/比例/张数现在是**唯一**的出口（页面钮不点了），换渠道就得改写 */
          if (g.kind !== 'text') this.syncTail(node);
          app.history.push();
          this.paintChips();
          app_touch(app);
        }.bind(this), CHANS[g.chan] || '豆包生成');
        break;
      case 'model':
        /* 走 API = 设置里那两页（图片节点看图片模型、视频节点看视频模型）；走豆包 = 照旧那几张卡。
           清单是空的时这颗钮本来就是灰的（paintChips 里 disabled），这里再挡一道，别开出空层 */
        var 接口清单 = modelOpts(g);
        var mo2 = 接口清单 || webModels(g.kind);
        if (!mo2.length) return;
        this.openPop(e.target.closest('[data-act]'), mo2, function (v, it) {
          g.model = v;
          g.modelAcc = (it && it.accId) || '';    /* 这条是谁家的：发的时候就去那一家发 */
          if (g.kind !== 'text') this.syncTail(node);   // 那段第 1 条 / 那句「使用 X 模型」写的就是这个名字
          app.history.push();
          this.paintChips();
          app_touch(app);
        }.bind(this), g.chan === 'api'
          ? function (name, it) { return name === g.model && it && it.accId === g.modelAcc; }
          : g.model,
          /* 豆包/Muse 那几张写死的卡一条都不折进滚动（#501）；接口那侧清单能到几十条，照旧露 4 条滚 */
          !接口清单);
        break;
      case 'ratio': {
        /* 一个弹层里几栏：图片是「比例 + 数量」；视频是「比例 + 分辨率 + 时长滑杆」
           （数量对视频没意义 —— 一次就出一段）。分辨率就在这一层里挑，不单开下拉（用户 2026-10-18），
           所以只有「视频 + API生成 + 认得出模型家族」才有那一栏。选完不关层，点外面才关 */
        var famR = resFam(g), dr = durR(g);
        var secs = [{ title: '比例', items: RATIOS }];
        if (g.kind === 'video') {
          if (g.chan === 'api') {
            secs.push(famR
              ? { title: '分辨率', items: famR.list.map(function (r) { return { name: r, res: true }; }) }
              : { title: '分辨率', note: '这个视频模型认不出是 Seedance / 万相 wan3.0 / MiniMax / 可灵 哪一家，' +
                  '这一单按「比例」里那档推分辨率 —— 换到认得出的模型就能选' });
          }
          /* 滑杆的上下限跟着这一条走（Seedance 2.0 / MiniMax 到 15 秒，Seedance 2.5 / 万相 wan3.0 到 30 秒，
             可灵只给 5 / 10 两档，「Muse生成」那条给到 60 秒），底下那行灰字说明为什么拉不过去 —— 光看拉条停在 15 上，分不清是坏了还是这一家就到这儿。
             「默认」那一句也照这一条的区间报（写死 15 秒的话，可灵那一行就成"能出 5~10 秒，默认 15 秒"这种自相矛盾） */
          secs.push({ title: '时长', dur: {
            min: dr.min, max: dr.max, value: AC.clamp(g.duration || durDef(g), dr.min, dr.max),
            onStart: function () { app.history.push(); },
            onPick: function (v) {
              g.duration = v; g.durationAuto = false;
              /* 这一档是他在这条渠道上亲手挑的 → 记下来，切走再切回来还是它（渠道各记各的） */
              (g.durBy || (g.durBy = {}))[g.chan] = v;
              this.syncTail(node); this.paintChips(); app_touch(app);
            }.bind(this)
          }, note: (dr.话 || (dr.name ? '这一家（' + dr.name + '）能出 ' : '这个模型认不出是哪一家，按 ')) +
            dr.min + '~' + dr.max + ' 秒，默认 ' + AC.clamp(durDef(g), dr.min, dr.max) + ' 秒' });
        } else {
          secs.push({ title: '数量', items: COUNTS.map(function (c) { return { name: c + '张', label: c + '张' }; }) });
        }
        this.openPop(e.target.closest('[data-act]'), secs, function (v, it) {
          /* ⚠ #508：这一栏**也必须 syncTail**。原来这里只写 `g.res = v` 就完事，注释是
             「改完不用动提示词尾巴」—— 那是 #507 之前的规矩。现在 API 那条视频末尾那句里
             **有「视频分辨率X」这一半**，不补这一手就是：面板钮上换了、请求体换了、
             可提示词里还写着上一档（他 11-16 报的「选择分辨率，没有实时改变」）。
             豆包/Muse 那两条的句子里没有分辨率这一半，syncTail 走下去是空转，不多写字。 */
          if (it && it.res) { g.res = v; this.syncTail(node); }
          else if (/^\d+张$/.test(v)) {
            g.count = parseInt(v, 10);
            this.syncTail(node);                       // 2/3/4 张要在提示词里说出来，1 张撤掉
          }
          else { g.ratio = v; g.ratioAuto = false;      // 手动挑过就不再被提示词抢走
            this.syncTail(node); }                      // 那段第 1 条 / 那句「图片比例X」跟着换
          app.history.push(); this.paintChips(); app_touch(app);
        }.bind(this), function () { return [g.ratio, g.count + '张', g.res || (famR && famR.def)]; });
        break;
      }
      case 'ref':
        /* 导入一张图当参考：落到画布上（就在这张卡左边）、名字用文件名、连一根线过来 ——
           跟"自己拖根线过来当引用"是同一条路，所以 ✕ 剪线、节点删了自动掉这些行为全都一致 */
        app.storage.pickAndImportImage(function (src, fname) {
          var t = this.node();
          if (!t || !src) return;
          var d = AC.DEFAULTS.image;
          var n = app.cmd.addMediaAt('image', src, t.x - 140 - d.w / 2, t.y + t.h / 2, AC.baseName(fname));
          app.cmd.connect(n.id, t.id, 'right', 'left');
          app.cmd.selectOnly(t.id);   /* addMediaAt 会选中新节点、面板会跳走 —— 选回来 */
          this.paintRefs();
          app_touch(app);
        }.bind(this));
        break;
      case 'match': {
        /* 这是个开关。默认暗色 = 不匹配；点亮 = 按提示词里的 @名字，把画布上同名的图片节点
           连一根线过来当参考；再点回暗 = 这一排参考图整排断开 —— 不管这根线是 匹配素材
           连的还是你手拖的，只要是当时列成「参考图N」的那张，线剪掉、缩略图删掉、
           提示词里的【参考图N】也一并清掉（你定的：已识别的参考图全部断开） */
        app.history.push();
        if (node.matchOn) {
          var cut = refCards(app, node).filter(function (r) { return !!r.edge; })
            .map(function (r) { return r.edge; });
          if (cut.length) app.doc.removeEdges(cut);
          node.matchOn = false;
          node.refs = [];
          /* 断开对账的基线跟着抹掉：关开关是"整排先断开、字都留着"（#50 你定的），
             不该被 paintRefs 那句"线没了就把 @[名字] 一起删"顺手把提示词清空 */
          if (this._refSeen) delete this._refSeen[node.id];
          /* 标识也跟着清：提示词里那些【参考图N】一并抹掉 */
          this.setPromptText(String(this.input.value || '').replace(MARK_RE, ''));
          this.paintRefs();
          app_touch(app);
          app.ui.toast('已切为不匹配素材：断开 ' + cut.length + ' 张参考图的连线');
          break;
        }
        var gp = this;
        var r = matchEnable(app, node, gp.input.value || '', function (t) { gp.setPromptText(t, true); });
        var wired = r.wired;
        gp.paintRefs();
        app_touch(app);
        var msg;
        if (!r.names.length) msg = '提示词里没找到 @名字：写成 @图片节点名 就能匹配';
        else if (!r.hit.length) msg = '找到 ' + r.names.length + ' 个 @名字，但画布上没有同名的图片节点：' + r.miss.join('、');
        else {
          msg = '匹配到 ' + r.hit.length + ' 张参考图，已连线' + (wired ? '（新连 ' + wired + ' 根）' : '（都连过了）');
          if (r.miss.length) msg += '；没找到 ' + r.miss.join('、');
        }
        app.ui.toast(msg, 1);
        break;
      }
      /* 「取消等待 / 取消生成」：这一单在跑这颗就在（paintBusy 管的），卡片上那颗同名的一颗走的是
         同一个 cancelWait（见 input.js 的 cancel-wait）。
         取消 = 不再替他那句确认打字、这一单的忙态放开、卡片上那句状态字清掉，发送键重新能点；
         已经在出片那种时候取消，票据就作废 —— 晚到的成果不写进这张卡（要捞回来右键「回传图片/回传视频」）。 */
      case 'cancel': {
        var cn = node;
        if (!cn || !this.isBusy(cn.id)) break;
        this.cancelWait(cn.id, '面板那颗');
        break;
      }
      case 'unref': {
        var ub = e.target.closest('[data-act="unref"]');
        var ui2 = ub ? parseInt(ub.getAttribute('data-i'), 10) : -1;
        var rec = (this._refList || [])[ui2];
        if (!rec) break;
        /* 提示词里那一整段（@[名字] + 标识）不用在这儿管：线一没，paintRefs 那份对账就把它摘掉
           （只认 @ 绑来的那几条，手拖的那根剪了不动他写的字） */
        if (rec.edge) {
          app.cmd.deleteEdges([rec.edge]);
          this.renumberMarks();      /* 少了一张，提示词里的编号跟着重排，别留 1、3 */
          this.paintRefs();
          break;
        }
        var at = (node.refs || []).indexOf(rec.id);
        if (at < 0) break;
        app.history.push();
        node.refs.splice(at, 1);
        this.renumberMarks();
        this.paintRefs();
        app_touch(app);
        break;
      }
      case 'send':
        this.send();
        break;
    }
  };

  /** 忙态按节点记（`busyIds` 是一张表，不是单个标记）：面板是全局共用的一块 DOM，
      以前一个布尔管所有节点 —— 一张卡在等豆包（网页那条路最长 150 秒）时，切到任何别的卡
      发送键都在转、还点不动第二张。现在几张卡可以各发各的。
      busy 这个旧字段留着（自测和别处都在读），含义 = "当前显示的这张卡正在生成"。
      哪张卡在生成看 busyAt（值 = 这一单在做啥：image / video）—— 渲染器据此把卡片盖成骨架并在框内写那句话；
      busyAhead（值 = 这一单前面还排着几单**没交出去**）同一张表决定那句写"正在生成中"还是"排队中：前面还有 N 单"
      —— 豆包只有一扇网页窗口、同一个输入框，所以提示词是一张接一张填的；填完送出去那一刻就归 0，
      之后几条对话在豆包那边**同时生成**，谁先出图谁先回到自己卡片上（#199）。
      发送钮按节点禁用（2026-10-20 #194 你改的口径：只有正在生成的那张灰掉，切到没在忙的卡照点）。 */
  /** 这张卡占着不放吗：正常那一档看 busyIds（链路还在跑，票据对得上才算）；
      quotaHold 那一档是**已经知道这一单不会再有结果**（豆包说额度用完了，#293）—— 链路早收了，
      可卡片要停在「账号免费额度次数已用完」那句上等他点掉，所以这张表里还有它。
      ⚠ 别把它塞进 busyIds：那一份是"这一单还在跑"的账（`alive()` 靠它、发单排也数它），
        一张早就没在跑的卡占着名额，别的卡发单时"前面还有几单"就算错了。 */
  GenPanel.prototype.isBusy = function (id) {
    return !!(this.busyIds && this.busyIds[id]) || !!(this.quotaHold && this.quotaHold[id]);
  };

  GenPanel.prototype.paintBusy = function () {
    var on = this.isBusy(this.nodeId);
    this.busy = on;
    if (!this.el) return;
    var b = this.el.querySelector('[data-act="send"]');
    /* 生成中这一颗点不动（用户 2026-10-20 改的，推翻 #77 那条"不禁用"）：
       判据是 `busyIds[当前这张卡]` —— **只禁正在生成的那一张**，切到别的卡它就是能点的，
       所以 A 在等豆包时 B 照样发得出去（#63 那个"一单卡住所有节点"不会回来）。
       真卡住了也不会永远点不动：图片 150 秒、整批 20 分钟各有看门狗自己放开。 */
    if (b) {
      b.disabled = on;
      b.title = on ? '这张卡正在生成中，图好了会自动回到卡片上' : '生成';
    }
    /* 「取消等待 / 取消生成」：这一单在跑就一直露着（用户 2026-10-23 #293：正在生成中也要有一颗能结束，
       别让他对着一直加载的卡片没办法）。名字跟着卡片那句状态走：豆包还在等他回那句确认 = 「取消等待」，
       已经在出片/排在后面 = 「取消生成」。
       ⚠ 说清这颗停的是什么：豆包那一页我们拦不下来，这颗停的是**我们这一单** —— 不再等结果、
       卡片退出加载态、晚到的成果不往这张卡上写（要捞回来右键「回传图片/回传视频」）。 */
    var cx = this.el.querySelector('[data-act="cancel"]');
    if (cx) {
      var note = on ? String(this.busyNote && this.busyNote[this.nodeId] || '') : '';
      var nd = this.node(), nt = (nd && nd.type) || '';
      cx.style.display = on ? '' : 'none';
      cx.textContent = AC.cancelLabel(note, nt);
      var genTip = '这一单不等了：这张卡不再加载，可以重新发。豆包那边停不下来 —— 真出好了右键这张卡「' +
        (nt === 'video' ? '回传视频' : '回传图片') + '（去这条对话取）」还能取回来';
      /* 文本卡这一档不写"右键回传"：那段字没有"回传"那一手（右键那两颗只管图和视频），
         说了就是骗人 —— 它要重看就在豆包那条对话里自己复制，或者再点一次生成。 */
      var askTip = '这一单不等了：这张卡退出反推，可以重新发。豆包那边停不下来 —— 它把那段字写完也不会自己回到这张卡上';
      var quotaTip = '点一下把这句提示语从卡片上清掉，这张卡回到能重新发的样子：' +
        '换一个还有额度的豆包账号、或者等它明天恢复，再点发送';
      /* ③（#493）「没找到这一单自己那条对话」：底下那颗的名字跟 WAIT_CONFIRM/ASK_FAIL 同一档（停的是同一件事），
         但这句要点明"是这一单没认出自己那条对话"，不是"豆包还在等他回确认" —— 两档他要做的事不一样。 */
      var noChatTip = '这一单没找到自己的那条对话（手里那枚门牌在抓包里一条返回都没带来过）：点这颗这张卡就放开、' +
        '回到没点发送的样子；那条对话真出好了，右键这张卡「' +
        (nt === 'video' ? '回传视频' : '回传图片') + '（去这条对话取）」还能取回来';
      cx.title = on ? (note === AC.NO_CHAT ? noChatTip
        : (note === AC.WAIT_CONFIRM || note === AC.ASK_FAIL)
        ? '不等这句确认了：豆包那条对话停在原地没开始生成，这张卡回到没点发送的样子'
        /* C（#504）：豆包自己说这一单没做出来（那句还写着额度没扣）—— 这一档没有结果可丢，
           所以这颗跟额度那一档一样**立刻就能点掉**，不做"才发出去几秒先不办事"那道防误点。 */
        : note === AC.FAILED_OUT ? '豆包自己说这一单没生成出来（那句写着额度未扣除）：点这颗这张卡就放开，' +
          '要重来直接点发送；这一单不会再有结果，右键「回传」也取不到东西'
        : note === AC.QUOTA_OUT ? quotaTip : nt === 'text' ? askTip : genTip) : '';
    }
    /* 卡片的生成态（骨架微光 + 那句"正在生成中"）是画在画布上的，忙态变了就要补一帧（不然刚点下去没反应） */
    if (this.app && this.app.renderer) this.app.renderer.invalidate();
  };

  /** 右键「回传图片 / 回传视频」：网页那条对话明明已经出好了，卡片还空着（回传那一趟断了、
      看门狗放手了、或者他自己在页面上点过确认）。做法 = 选中这张卡，按面板那套忙态 + 存回媒体库
      的流程再走一趟"只收不发"的链路（`send(true)`）—— 不点新对话、不写词、不重发。
      豆包 2026-10 起接上，Muse 2026-11-03 接上（先去卡上 `genChat` 记的那条对话，再只取排到我们那句词之后的媒体）。 */
  GenPanel.prototype.recover = function (node) {
    if (!node) return;
    this.app.cmd.selectOnly(node.id);
    this.show(node);
    this.send(true);
  };

  /** 按 W 走 **Muse** 那一支（他 2026-11-03 点的：选一张 Muse 生成的卡按 W 跳不到它那条对话）。
      跟豆包那一支同一条合约：**跳没跳成都要照实说话、办不成要落现场**，不许"发了一枪就当跳到了"。
      门牌是这一单提交时从 Muse 那一页抄下来的 `/thread/<uuid>`（见 send 里 `onChat` 那一行）。 */
  function Muse那一趟(n, app) {
    function 落(r, how) {
      AC.dumpDiag('Muse按W跳转现场.json', {
        at: new Date().toISOString(), 节点: n.name, 类型: n.type,
        账号: n.genAccName || n.genAcc, 手里那条: n.genChat || '',
        提示词: String(n.prompt || '').slice(0, 120),
        那一页回的: { ok: !!(r && r.ok), 靠: (r && r.靠) || '', how: (r && r.how) || how || '',
          停在: (r && r.停在) || '', 条数: r && r.条数, 侧栏: ((r && r.侧栏) || []).slice(0, 12),
          桥断: !!(r && r.桥断), 等了ms: (r && r.等了ms) || 0 } });
    }
    if (!n.genChat) {
      /* 门牌没记下（多半是这一版之前发出去的那张卡）也别直接放弃：那一页常常**还停在同一条对话上**。
         去问它此刻停在哪个号、那条对话上有没有写着我们这句词 —— 两条都对上就当场把门牌补到这张卡上，
         这一次就算跳到了，以后按 W 直达；对不上才照实说 + 落现场（绝不拿"页面上随便一条"糊过去）。 */
      AC.museWeb.pageChat(n.genAcc, n.prompt || '').then(function (猜) {
        if (猜 && 猜.ok) {
          n.genChat = 猜.url;
          app.ui.toast('这一单当初没记下门牌，不过那一页正停在写着这句词的那条对话上 —— 门牌已经记到这张卡上，以后按 W 直达');
          return;
        }
        落(猜 ? { how: 猜.how, 停在: 猜.url } : null, '这一单当初没记下 Muse 那条对话的号');
        app.ui.toast('没跳到那条 Muse 对话：' + ((猜 && 猜.how) || '那一页没回话') +
          '—— 在这一页右边那一栏会话历史里自己点一下那条', 1);
      });
      return '';
    }
    /* 这一账号还有单子在飞 → **不跳**：Muse 这一支是整页换页，那一单等结果靠的就是这一页此刻挂着的 DOM，
       跳过去等于把它弄没（他今天报的"切账号把在飞的单子弄没了"是同一个形状）。宁可这一次不跳，也不悄悄吃他的单子。 */
    if (AC.Pool.pageBusy && AC.Pool.pageBusy(n.genAcc)) {
      return '这一账号还有一单正在等结果，跳到别的对话会把那一页换掉、那一单就回不到卡片上了：等它回来再按 W';
    }
    AC.museWeb.jumpToChat(n.genAcc, n.genChat).then(function (r) {
      if (r && r.ok) {
        /* 卡片还空着 = 他按 W 的真正原因，这一句要说清下一步（成功的回执平时是静音的） */
        if (!n.src) app.ui.toast('到这条 Muse 对话了：右键这张卡点「' + (n.type === 'video' ? '回传视频' : '回传图片') +
          '（去这条对话取）」就能取回来（这一趟不重写、不重发，不会再占它的额度）');
        return;
      }
      落(r, '');
      app.ui.toast('没跳到那条 Muse 对话：' + ((r && r.how) || '那一页没回话') +
        '—— 在这一页右边那一栏会话历史里自己点一下那条', 1);
    });
    return '';
  }

  /** W 键：跳到这张卡当初提交时那个账号那一页，并切到它自己那条对话
      （用户 2026-10-21 点名：选中图片/视频卡 + 按 W，账号管理器选中那个账号、豆包页展开、
       页面换到这张卡的生成对话）。
      返回一句"哪儿没办成"的人话（办成了返回空串）—— 调用方只管把这句说出来。 */
  GenPanel.prototype.jumpToChat = function (id) {
    var app = this.app;
    var n = app.doc.byId(id || this.nodeId);
    if (!n || (n.type !== 'image' && n.type !== 'video')) return '要选中一张图片卡或视频卡，再按 W';
    if (!n.genAcc) return '这张卡还没提交给网页账号（豆包 / Muse，没记下走的哪一个）：先选中它点一次发送';
    var 这一账号 = AC.Accounts.byId(n.genAcc);
    if (!AC.Pool.openAccount(n.genAcc)) {
      return 这一账号 ?
        '这张卡当初用的账号（' + (n.genAccName || '未命名') + '）走的是接口 Key，没有网页那一页可跳' :
        '这张卡当初用的账号（' + (n.genAccName || '已删的账号') + '）已经不在账号管理器里了';
    }
    /* 走的是哪家，跳法就不一样：豆包在那一页里换对话（改地址 + 补发 popstate，不重载），
       Muse 是整页去它那条 `/thread/<uuid>`。见 `Muse那一趟`。 */
    if (这一账号 && 这一账号.provider === 'muse') return Muse那一趟(n, app);
    if (!n.genChat) return '账号页给你展开了，但这一单当初没记下落在哪条对话（豆包那会儿没回话）：对话要你在左边点一下';
    /* ⚠ #368 起"页内那一段一个字都不改地址"，手里是**服务器真号**而左边这一屏又没挂出那一条时，
       唯一还能一下子跳过去的手段是**整页加载那条地址** —— 而刷新那一页会把这一账号**别张卡**正在等的
       那一单弄没（它靠的就是这一页此刻挂着的 DOM，跟 #348/寄养拆页同一个形状）。
       宁可这一次不跳，也不悄悄吃他的单子（他的硬要求：无论并发多少张都要能回传回来）。
       ⚠ 不许把自己算进去：他按 W 十有八九就是要看"这张卡生成到哪了"。 */
    var 在飞 = Object.keys(this.busyIds || {}).filter(function (nid) {
      if (nid === n.id) return false;
      var b = app.doc.byId(nid);
      return !!(b && b.genAcc === n.genAcc);
    }).length;
    if (在飞) return '这一账号还有 ' + 在飞 + ' 张卡在等结果，这时候跳对话会把那一页换掉、它们的图就回不到卡片上了：等它们回来再按 W';
    /* ⚠ 页内换对话这一趟是**异步**的：`showChat` 回 true 只等于"脚本注进去了"，换没换成要看它回头写的那笔账。
       以前这里就是病灶 —— 注进去就当他成功了，于是**豆包页没动、气泡也不响、什么现场都没留**，
       他只知道"按 W 没反应"（2026-10-29 他点的就是这一条）。现在：等回话 → 换成就把真号写回这张卡，
       没换成就把"靠哪一段走的、点开验过哪几条、停在哪个地址"照实说出来并落一份现场。 */
    var self = this;
    var 起点 = Date.now(), 注过 = false, 发于 = 0, 最好 = null;
    /* 8 秒，而且**只打一趟** —— 他 2026-10-29 第二次点名：按 W 要一下子跳到，不许在侧栏里一直往下滚。
       所以这一趟：认标题（提示词开头 + 这张卡的名字）→ 认不出最多再点开 6 条对正文 → 还不成就照实说。
       只有"那一页还在加载"才隔 400 毫秒再打一次；`没翻完` **不再续枪**（那正是他一直往下滚的原因）。 */
    var 限 = self.jumpWaitMs || 8000;
    function 说(j) {
      var 翻 = (j.点开试过 || []).length;
      app.ui.toast('没跳到那条对话：' + (j.how || '那一页没回话') +
        (翻 ? '（这一趟对过 ' + 翻 + ' 条，都不是这条）' : '') +
        '—— 左边那条对话请你自己点一下，再右键这张卡「回传图片」', 1);
      AC.dumpDiag('豆包按W跳转现场.json', {
        at: new Date().toISOString(), 节点: n.name, 类型: n.type,
        账号: n.genAccName || n.genAcc, 手里那条: n.genChat,
        /* 手里是豆包的临时号（local_）= 这张卡从来没认到过自己那条对话的真号：
           按 W 跳不过去的第一原因（他 13:38 三份「玉佩」就是这一格），现场里得一眼看得见 */
        手里是临时号: /\/chat\/local_/i.test(String(n.genChat || '')),
        提示词: String(n.prompt || '').slice(0, 120), 等了ms: Date.now() - 起点,
        那一页回的: { ok: !!j.ok, 靠: j.靠 || '', how: j.how || '', 换成真号: j.换成真号 || '',
          认词长: j.认词长 || 0, 点开试过: (j.点开试过 || []).slice(0, 12), 没翻完: !!j.没翻完,
          顶回原处: j.顶回原处 == null ? null : j.顶回原处, 一页没动: !!j.一页没动,
          不许加载: !!j.不许加载,
          侧栏对上的: j.侧栏对上的 || '',
          停在: j.停在 || j.url || '', 页内等了ms: j.waited || 0,
          侧栏里有: ((j.证据 || {}).侧栏 || []).slice(0, 12) },
        窗口实况: AC.webGen.turnInfo ? AC.webGen.turnInfo() : null,
        催同步: AC.催同步账 ? AC.催同步账.slice(-4) : null });
    }
    function 成(j) {
      var 真号 = String(j.换成真号 || '');
      /* 临时号（local_xxx）不写；换成真号才写 —— 往后按 W 走第一段就中，右键回传也认得这条对话 */
      if (真号 && !/^local_/i.test(真号)) {
        n.genChat = String(n.genChat).replace(/\/chat\/[^/?#]+/, '/chat/' + 真号);
      }
      /* 卡片还空着 = 他按 W 的真正原因：只跳过去不吭声，他下一步不知道该干什么 */
      if (!n.src) app.ui.toast('到这条对话了：右键这张卡点「' + (n.type === 'video' ? '回传视频' : '回传图片') + '（去这条对话取）」就能取回来');
    }
    function 发一枪() {
      发于 = Date.now();
      /* 第三个参数 = 这张卡的名字：豆包的对话标题常是「卡名 + 生图提示词」，认名字一条就中 */
      if (AC.Pool.showChat(n.genChat, n.prompt || '', n.name)) 注过 = true;
    }
    发一枪();
    (function tick() {
      var j = AC.Pool.chatJumpInfo ? (AC.Pool.chatJumpInfo() || {}) : {};
      var 回了 = !!j.at && j.at >= 起点;
      /* 撞上"那一页还在加载"时回的是空账 —— 留下点开得最多那一笔，别说废话 */
      if (回了 && (!最好 || (j.点开试过 || []).length >= (最好.点开试过 || []).length)) 最好 = j;
      /* 一枪一个结果：办成/办不成都当场收尾，**绝不因为"侧栏还没翻完"再打第二趟** */
      if (回了 && !j.不动) { if (j.ok) 成(j); else 说(j); return; }
      if (Date.now() - 起点 > 限) {
        说(最好 || { how: '这一页 ' + Math.round(限 / 1000) + ' 秒里一直没回话（多半还在加载，等它出来再按一次 W）' });
        return;
      }
      /* 只有"这一枪根本没打出去"（抽屉没开 / 那一页还在加载）才隔 400 毫秒再打一次 */
      if ((!注过 || (回了 && j.at >= 发于 && j.不动)) && Date.now() - 发于 > 400) 发一枪();
      setTimeout(tick, 200);
    })();
    return '';
  };

  GenPanel.prototype.stopBusy = function (id, why, by) {
    id = id || this.nodeId;
    if (!this.isBusy(id)) return false;
    /* 记下"这张卡的票据是被哪一路清掉的"（用户 2026-10-24 两份现场都是「结果晚到」却查不到谁干的）：
       只有四条路会走到这里 —— 卡片上那颗、面板上那颗、同一张卡又按了一次发送、右键「回传」（G7 才分得出来）。
       这一笔跟着「结果晚到」那份现场出去，下一次一眼定案。 */
    (this.busyKilled || (this.busyKilled = {}))[id] = (by || '没署名') +
      '@' + new Date().toISOString().slice(11, 23);
    delete this.busyIds[id];
    if (this.quotaHold) delete this.quotaHold[id];      // 「额度用完那句」停在卡片上那一档也一起清掉
    if (this.busyAt) delete this.busyAt[id];
    if (this.busyAhead) delete this.busyAhead[id];
    if (this.busyNote) delete this.busyNote[id];
    this.paintBusy();
    this.app.ui.toast(why || '已经不等你刚才那一单了（豆包那边可能还在出图）：现在可以重新发', 1);
    return true;
  };

  /** 不等这一单了（卡片上那颗和面板里那颗走同一条路，用户 2026-10-21 点名、2026-10-23 #293 又要它
      连「正在生成中」也给）：忙态放开、卡片上那句状态字清掉、发送键重新能点，
      链路那边靠 job.alive 的票据发现自己不作数了 —— 绝不会再替他打那句确认、也不会再占着窗口，
      成果晚到了也不会写进这张卡（票据对不上那一段）。
      ⚠ 手动那一档我们**已经把「确认生成视频」打进豆包那条对话的输入框了**（提交那一下留给他），
      取消不碰页面 —— 撤字要再注一次脚本去改他眼前的输入框，那一步他没要，也不许我们悄悄做。 */
  GenPanel.prototype.cancelWait = function (id, by) {
    var nid = id || this.nodeId;
    var note = String((this.busyNote && this.busyNote[nid]) || '');
    var nd = this.app.doc.byId(nid);
    /* **刚发出去那一秒多不认这一下**（用户 2026-10-24 08:18 那份现场：`票据是被谁清的=面板那颗@…`，
       时间是发送后约 0.7 秒）。这颗就长在发送键旁边，一按发送它才冒出来、还顺手把发送键挤灰 ——
       他"看没反应又点了一下"的那一下落在它身上，单子就悄悄没了；文本那一单没了之后豆包回来的字没人接，
       症状就是"等很久都没回传"。所以这一档只说一句、不办事（真不想等了再点一次就行）。
       ⚠ 额度用完那句那一档不拦：这一单早没有结果可丢了，他要的就是当场把这句清掉。 */
    var since = (this.busySince || {})[nid];
    var arm = this.cancelArmMs == null ? 1500 : this.cancelArmMs;
    if (arm > 0 && this.busyIds && this.busyIds[nid] && note !== AC.QUOTA_OUT && note !== AC.FAILED_OUT &&
      since && Date.now() - since < arm) {
      this.app.ui.toast('这一单才发出去 ' + Math.round((Date.now() - since) / 100) / 10 +
        ' 秒，这颗先不办事（多半是又点了一次发送那一下）：真不想等了，再点一次', 1);
      return false;
    }
    if (note === AC.QUOTA_OUT) {
      return this.stopBusy(nid,
        '额度那句已经从这张卡上清掉了：换一个还有额度的账号、或者等它明天恢复，再点发送就行', by);
    }
    /* C（#504）：豆包自己说这一单没做出来 —— 停法跟额度那一档一样（这一单早没有结果可丢），
       但下一步不一样：那档要换号/等明天，这一档**直接重发这一单**就行（那句写着额度没扣，没花你的量）。 */
    if (note === AC.FAILED_OUT) {
      return this.stopBusy(nid,
        '豆包那句失败已经从这张卡上清掉了：这一句说**生成额度未扣除**，没花你的量 —— ' +
        '这张卡回到没点发送的样子，直接再点一次发送就行', by);
    }
    /* ③（#493）：这一档那颗也叫「取消等待」（AC.cancelLabel），办的是同一件事 —— 这张卡不再等这一单了。
       话要说准：不是"豆包还没开始出片"，是"我们没认出这一单自己那条对话"。 */
    if (note === AC.NO_CHAT) {
      return this.stopBusy(nid,
        '取消了这一单：这一单没找到自己的那条对话（手里那枚门牌在抓包里一条返回都没带来过），这张卡放开、' +
        '回到没点发送的样子；那条对话真出好了，右键这张卡点「' +
        ((nd && nd.type === 'video') ? '回传视频' : '回传图片') + '（去这条对话取）」就能取回来', by);
    }
    if (note === AC.WAIT_CONFIRM || note === AC.ASK_FAIL) {
      return this.stopBusy(nid,
        '取消了等待：豆包那边没开始出片，这张卡回到没点发送的样子' +
        '（输入框里要是已经替你打好了那句「确认生成视频」，我没撤 —— 要发就点发送，不想要就删掉）', by);
    }
    /* 文本那一单（反推）：那段字没有"回传"那一手，说"右键回传"就是骗人。
       它要是已经写完了，就在豆包那条对话里自己复制，或者再点一次生成。 */
    if (nd && nd.type === 'text') {
      return this.stopBusy(nid,
        '取消了这一单：这张卡退出反推，可以重新发。豆包那边停不下来 —— 它把那段字写完也不会自己回到这张卡上，' +
        '要是它其实已经写完了，去那条对话里自己复制，或者再点一次生成', by);
    }
    return this.stopBusy(nid,
      '取消了这一单：这张卡不再加载了，可以重新发。豆包那边停不下来 —— 待会儿真出好了，' +
      '右键这张卡点「' + ((nd && nd.type === 'video') ? '回传视频' : '回传图片') + '（去这条对话取）」就能取回来', by);
  };

  /** 这一单的看门狗该给多久：自测可以拿 `watchMs` 覆盖（那是要量"忙态必须自己放开"的用例），
      否则问 `AC.ai.watchMsFor`（豆包那一路三档 / 接口那一路的视频单跟着 60 分钟往后放）。 */
  GenPanel.prototype.watchFor = function (g, 这一单的参考) {
    return this.watchMs || AC.ai.watchMsFor(g, 这一单的参考);
  };

  /** 发单之前先等"这个账号那一扇页真开出来了"（用户 2026-11-02 20:02 那份现场：抽屉收起来点生成 =
      当场弹「没找到网页窗口」，一次都发不出去，也就谈不上"A 那张还在生成、切 B 那张再发一张"）。
      为什么收起来就没页：`drawerPage()` 头一句就是 `!drawerOpen → null`，而后台 prewarm 刚挂上的那一扇
      要几秒才走到豆包 / Muse 的域名 —— 那几秒里主进程挑页挑不到（`hasPage` 只看元素在不在，会说谎）。
      所以这里等它：等到 → 重新钉一次页（那一扇这时候才刚出现）再交；等不到 → 把账号、等了多久、
      那一扇停在哪个地址念出来，别让它往下撞成一句看不懂的"没找到网页窗口"。
      返回 null = 可以交单；返回一个对象 = 这一单到此为止（交给 done() 收尾、写现场）。
      ⚠ 这一段**不占那条窗口队列**，所以几张卡各等各的，互不挡。 */
  /** 网页交单的「打字位」：一次只许一单拿着（从搬页到字交出去）。
      为什么非排不可：豆包 / Muse 的页共用同一个抽屉和焦点，后挂的那一张会把前一张挤出屏幕外；
      前一张的打字/回车就丢了 —— 它的提示词留在输入框里，下一张卡点「新对话」撞上"有字"，
      整批跟着失败（2026-11-09 21:25 那趟：木桶那张读到新房那段字）。等结果不占这一位：
      链路报 onSubmitted（字已经交出去）就放。返回 Promise<放()>；重复放、超时放都不卡下一单。 */
  GenPanel.prototype.拿打字位 = function () {
    var self = this;
    /* 自测/压测这一层不排队：那里全是假页、假链路，很多单故意"挂着不结"量忙态，
       真排队会把后面所有用例堵死。机制本身由自测里单独一条（打开 _打字自测 这个后门）量。 */
    if (window.__acTest && !self._打字自测) return Promise.resolve(function () { });
    if (!self._打字尾) self._打字尾 = Promise.resolve();
    var 放我 = null;
    var 我这一位 = new Promise(function (r) { 放我 = r; });
    var 前 = self._打字尾;
    self._打字尾 = 前.then(function () { return 我这一位; }, function () { return 我这一位; });
    return 前.then(function () {
      var 放了 = false;
      var 表 = null;
      var 放 = function () {
        if (放了) return;
        放了 = true;
        if (表) clearTimeout(表);
        放我();
      };
      /* 保险：正常一单交字几秒到几十秒；真卡住也不能把后面所有网页单永远堵死 */
      表 = setTimeout(放, 300000);
      return 放;
    });
  };

  GenPanel.prototype.waitPage = function (acc, 说) {
    var P = AC.Pool;
    if (!acc || !P || !P.pageReady || !P.waitReady) return Promise.resolve(null);
    if (P.pageReady(acc.id).ok) return Promise.resolve(null);
    var 那一家 = (AC.ai.PROVIDERS[acc.provider] || {}).label || '豆包';
    /* 那句「正在打开…那一页」由 waitReady 在**真开始等**的那一刻叫回来（它第一眼看页没好才会叫）：
       不是每次发单都闪一下 —— 页早就开着的常态一个字都不写，卡片直接进「正在生成中」。 */
    return P.waitReady(acc.id, 25000, function () {
      if (typeof 说 !== 'function') return;
      try { 说('正在打开' + 那一家 + '那一页…'); } catch (e) { void e; }
    }).then(function (r) {
      if (r.ok) { if (P.ensurePage) P.ensurePage(acc.id); return null; }
      return { ok: false, stage: 'window', 页: r,
        error: '「' + (acc.name || '这个账号') + '」那一页还开不出来（等了 ' +
          Math.round((r.等了ms || 0) / 1000) + ' 秒' +
          (r.有页 ? '，它停在 ' + (r.url || '（还没地址）')
            : '，连一扇页都没挂上' + (r.断因 ? '，' + r.断因 : '')) +
          '）：先在左边「账号管理器」点开那张卡，等页面加载出来（没登录就先登录）再点一次发送' };
    }, function (e) {
      return { ok: false, stage: 'window', error: '等那一页开出来这一步自己炸了：' + String((e && e.message) || e) };
    });
  };

  /** ④（#493）落现场时挑"这一本账"：先查**这张卡自己那一份**（链路上按卡名另存了一份，见 `AC.webGen.本单账`），
      查不到才退回旧那一步 —— 全局那一份 + `AC.账署名` 核署名，对不上就印一句"那是别张卡的账"（旧行为留着）。
      为什么不能只靠那道兜底：那几本全局账谁后收工盖谁，兜底只能**说出**"这不是你的账"，
      可这张卡自己跑了哪些步、每一版下载花了多久就**永远看不见了**（他 11-13 因此连发了三份文件）。
      `这本` = 现场里那一格 `本单账`：印的是这张卡**自己**那一份的账本名会记进这一栏，读的人不用再猜这一本是谁的。
      ⚠ Muse 那一条没有这本分账（`runr.本单账` 没有这个口子）→ 自动走旧兜底，行为跟现在一样。 */
  function 账给(这本, runr, 本, 卡名, 全局那份, 那份署名) {
    var 自 = runr && typeof runr.本单账 === 'function' ? runr.本单账(本, 卡名) : null;
    if (自 != null) { 这本.push(本); return 自; }
    return AC.账署名(全局那份, 那份署名, 卡名);
  }

  GenPanel.prototype.send = function (byHand) {
    var app = this.app, node = this.node(), self = this;
    /* 这颗标记只认死 true：菜单之外还有按钮/快捷键的调用点，别哪天传进来一个事件对象就被当成"回传" */
    byHand = byHand === true;
    /* 是不是**编组那一批**（只有编组框「一键生成」一次点好几张时挂这个标记，见 Cmd.generateGroup）。
       要在这一步**当场抄下来**：真正交给豆包那一步排在参考图那一串 promise 后面，到时候标记早清了。 */
    var asGroup = this.batchRun === true;
    if (!node) return;
    /* 编组一键生成时的文本卡兜底：面板提示词空着、但卡片本体已经有字 → 用本体那段当提示词。
       单张点发送仍要求面板写词（避免把卡里已经生成好的结果又拿去重写一遍）；
       他 2026-11-09 的场景：图片连文本、文本面板写反推要求，多张文本卡编组一键生成。 */
    var 文本当提示词 = false;
    if (node.type === 'text') {
      var 边们 = app.doc.edges;
      for (var 边i = 0; 边i < 边们.length; 边i++) {
        if (边们[边i].from === node.id) { 文本当提示词 = true; break; }
      }
    }
    var 文本自带词 = (asGroup && node.type === 'text' && !文本当提示词 && !String(this.input.value || '').trim())
      ? String(node.text || '').trim() : '';
    /* 「一键识别」那张卡不出图（它只把卡里的文字切成一张一张卡），面板上那几排生成控件对它整排收掉了。
       编组框那颗「一键生成」会把组里每张卡都送一遍 —— 走到这儿就跳过它，
       不然它会冒出一句「先写一句想生成的画面」，像在说这张卡没填词。 */
    if (node.recog) return;
    /* 这一单连的是哪几张卡：**在这里就地抄一份**（`refCards` 按线算，跟面板显示谁没关系）。
       接口那两路（文本 / 视频）真正取字节排在微任务里，那时编组的循环早就把面板翻到最后一张了。 */
    var 这一单的参考 = refCards(app, node);
    /* 同一张卡再点一次 = 上一单的晚到结果作废，但**这一单照发**。
       以前把这次点击吞成"停止"什么也不做（2026-10-13 真机：用户第二下点下去，豆包页面一个字都没收到，
       而第一张其实已经出好了 —— 正因为这次点击取消了它，结果被当"晚到"丢掉，看起来就是"不回传"）。 */
    if (this.isBusy(node.id)) this.stopBusy(node.id, null,
      /* 审计⑦（G7）：这一格（现场里「票据是被谁清的」）是"结果晚到"定案的唯一依据。
         右键「回传图片/回传视频」也走 send(true)，旧写法把它一起写成"他又按了一次发送" ——
         明明是回传那一枪顶掉的，翻现场却读成他多点了一下，该不该重试就判不准。 */
      byHand ? '右键「回传」顶掉了上一单' : '同一张卡又按了一次发送');
    var g = defGen(node);
    /* 手工回传也要有这句提示词：它是"那条对话里哪一张才是结果"的唯一凭据。
       自己框里空着、但连进来的文本卡有字 → 照样能发（那张文本卡就是这一单的提示词，#295；
       编组框输入端喂进来的也算，见 linkedPrompt）。两处都空才拦。 */
    if (!(this.input.value || '').trim() && !this.linkedPrompt(node) && !文本自带词) {
      this.input.focus(); app.ui.toast('先写一句想生成的画面（或者把一张有字的文本卡连到这张卡 / 它所在的编组框上）', 1);
      return;
    }
    /* 手工回传只走豆包那条路（API生成没有"豆包页面里已经出好了没回来"这回事） */
    if (byHand && g.chan === 'api') {
      app.ui.toast('这张卡走的是「API生成」，没有豆包对话可回传：把第一个下拉换成「豆包生成」再点发送', 1);
      return;
    }
    /* 下单前再认一次提示词里的比例和时长：老工程里可能存的时候还没同步过，别拿旧值去出图 */
    this.syncRatio(node);
    this.syncDuration(node);
    /* 模型也再对一次清单：设置那一屏可能在你打字这段时间里被改过（走 API 时清单就是那两页）。
       放在补那句话之前 —— 句子里写的就是模型名字 */
    if (this.syncModel(g, modelOpts(g))) app_touch(app);
    /* 豆包生成那两条路：面板选的档位必须随这一单送出去（他只在面板上选，不该自己抄一遍），
       所以发送前按此刻面板上的值补进提示词 —— 补完再取 prompt，送的就是带要求的那份。
       视频 = 「生成视频使用 X 模型，视频比例16:9，视频时长15秒」；图片 = 「生成图片使用 X 模型，图片比例Y，一次生成N张不同的图片」
       （用户 2026-10-20 #195：页面钮不点了，这句话就是唯一的出口，一次下拉都没碰过也得有） */
    if (g.kind !== 'text') this.syncTail(node);
    var prompt = (this.input.value || '').trim() || 文本自带词;
    /* 连进来的文本卡那段话**接在他自己那句后面**（#295 用法一，他 23:5x 那张截图就是这个次序），
       最后才挂那句要求（模型 / 比例 / 张数 / 时长）。这三样只活在"发出去这一份"里，
       一个字都不写回卡片 —— 他框里存的永远只有他自己打的那段，线一断就回到原样。 */
    var linked = this.linkedPrompt(node);
    if (linked) {
      prompt = (prompt ? prompt + '\n' : '') + linked;
      /* 那句要求（用的模型 / 比例 / 张数 / 时长）是图片、视频两档才有的话，文本单没有这一句
         —— 跟上面 :1795 那道 `g.kind !== 'text'` 同一条判据。拼进来的那段字三种目标一视同仁。 */
      if (g.kind !== 'text') prompt = 接尾巴(prompt, g);
    }
    /* 走哪条路由面板第一个下拉说了算（三个模式：豆包生成 / API生成 / Muse生成）：
       豆包生成 = 在豆包窗口里按它自己的界面出图，API生成 = 拿账号里填的 Key 直接调接口，
       Muse生成 = 同样的流程换打在 Muse 那张账号的页面上。账号也按这个挑 —— 挑不到对应类型的就直说缺什么，
       绝不悄悄拿另一条路凑数（那样用户会以为自己在用 Key 出图）。 */
    var chan = (g.chan === 'api' || g.chan === 'muse') ? g.chan : 'doubao';
    /* #7（G3）：这张卡**当初走的是哪家哪一个账号**记在 `genAcc` 上（按 W、在飞那一扇的保护都问它）。
       旧写法一律拿"当前活跃账号"，于是卡是 A 出的、他后来在抽屉里点了 B，右键「回传图片」就到 B 那一扇页上
       去找 A 那条对话（门牌和页不同家，永远认不出），还把 `genAcc` 当场改成 B —— 而 `pageBusy` 是按
       `node.genAcc === 账号` 数在飞的单（accountPool.js:855），改完之后 A 那一扇从此不算"有人等结果"。
       ⚠ 但这一支**只许在回传那一趟认账**（2026-11-06 真机）：节点1 在 A 上发过 → `genAcc=A`，A 的豆包额度用完，
       他整张卡片切到 B 再点「生成」，单子还是打到 A。原因是这道门只看 `enabled` 和 `canGenerate`，而
       `canGenerate` 对网页账号既不查额度也不查登录（ai.js:100-102 那句 `return { ok: true, web: true }`）
       —— "额度用完"根本不让 A 变得不合用，`genAcc` 每次都赢，他刚选中的 B 一次都读不到。
       现在：发新单照**当前选中的账号**走（下面那句记 `genAcc` 的会顺手把它改成新这一个，按 W 和回传跟着对上）；
       回传/手动捞图那一趟仍照 `genAcc` 去当初那一扇 —— 那才是 #7 G3 原本要挡的事。 */
    var acc = null;
    if (byHand && node.genAcc) {
      var 记的账号 = AC.Accounts.byId(node.genAcc);
      if (记的账号 && 记的账号.enabled !== false && AC.canGenerate(记的账号, chan).ok) acc = 记的账号;
    }
    if (!acc) acc = AC.pickAccount(chan);
    /* 面板上选的那条模型是谁家的，这一单就发去那一家（下拉里那一条第二行就写着服务商）。
       那一家被停用/删掉了，才退回"当前用的那一家"，让下面的 canGenerate 说清楚缺什么。 */
    if (chan === 'api' && g.modelAcc) {
      var mAcc = AC.Accounts.byId(g.modelAcc);
      if (mAcc && mAcc.enabled !== false) acc = mAcc;
    }
    var usable = AC.canGenerate(acc, chan);
    if (!usable.ok) {
      app.ui.toast(usable.why, 1);
      AC.Pool.open();
      return;
    }
    /* 记下这一单走的是哪个账号（用户 2026-10-21 要：选中卡片按 W 跳回那个账号那页、它自己那条对话）。
       只有网页那一条有"哪一扇页"这回事 —— 接口那一条没有页面，就不记，免得 W 跳去一个没页的账号。
       ⚠ **回传那一趟不许改这一格**（#7 G3）：它不是"新的一单走哪家"，而是"去这一单当初那条对话捞图"，
       改了就把这张卡的来历改写成了当前账号，还顺手把老那一扇的"有单在飞"计数清空。 */
    if (chan !== 'api' && node && acc && !byHand) {
      node.genAcc = acc.id; node.genAccName = acc.name || '';
      app_touch(app);
    }
    /* 文本 + 豆包（#295 用法二，用户 2026-10-24 两张截图点名的那条）：开一条新对话、把参考图和
       面板里那句"反推要求"发过去，等豆包把那段字**写完**再把它读回来，写进这张文本卡。
       前面几步跟图片单一条路都不变，只有"等结果"那一段换成认字（见 doubaoWeb 里 answerFn）。 */
    /* 点发送就把这一单的豆包页翻到他眼前（用户 2026-10-22 18:2x：图片、视频都要）：
       展开那一账号的抽屉，页面跟着我们点「新对话」走到这一单那条对话上。
       ⚠ 只在**这一批头一单**时切（他选的口径：「一键生成」一次发十几单，页面跟着每一单跳就没法看了）；
       ⚠ 只切给**此刻已经有活页**的账号（见 AC.Pool.hasPage 那句注释：冷页要几秒才加载好）。
       切在钉页之前：这样 ensurePage 钉到的就是眼前这一扇，注入和他看见的是同一页。 */
    var firstOrder = !Object.keys(this.busyIds || {}).length;
    if (chan !== 'api' && firstOrder && acc && AC.Pool.hasPage && AC.Pool.hasPage(acc.id)) AC.Pool.openAccount(acc.id);
    /* 发之前把"这一单用的是哪一扇豆包页"钉死给主进程：多扇同时活着（你开着的 + 屏幕外寄养的 + 后台预热的）
       时不钉这一下，注入和抓包可能打到**另一个账号**那一扇上 —— 看着就是"提示词写了、回车按了、什么也没送出去"。
       只钉不拦：那一页还没开起来就当场在后台开一扇，然后照常发（你要的是点了就出图，不是多点一次）；
       那一页真没加载好，主进程只认它自己那个分区，找不到就照实报错，不会偷偷发到别人账号上。 */
    if (chan !== 'api' && AC.Pool.ensurePage) AC.Pool.ensurePage(acc.id);
    /* 忙态按节点记：别的卡各发各的；同一张卡再点一次，旧票据作废 + 立刻发新的一单（见函数开头） */
    var seq = this.busySeq = (this.busySeq || 0) + 1;
    (this.busyIds || (this.busyIds = {}))[node.id] = seq;
    /* ⚠ 方案 B（2026-11-11 客户那份「豆包明明生成了、卡片却空着」）：这一单从按下去到回话要跑 20~80 秒，
       中间文档只要被重建过一次（撤销 / 换工程 / 编组整理 / 导入还原），上面那个 `node` 就成了**旧货** ——
       往它身上写字，卡上永远看不见，而分支还写着"成功"。文本那一路 #341 早就改成按 id 写了，
       图片这一路一直漏着。所以这里记下出发时那份工程的键，回来只认"活的那张卡"：
         · `app.doc.byId(node.id)` 是 Map 查表（model.js:400，每帧连线都在调）→ 纳秒级，不碰并发、不碰下载；
         · 键不一样 = 中途换了工程 → **绝不写**（新工程里同 id 的卡不是他那张，写过去更糟）；
         · 卡找不到了 = 被删了 → 点名，不许静默丢。
       撤销栈不受影响：setMedia 的调用次数没变，只是换了目标对象。 */
    var 出发键 = app.storage.key;
    function 活卡() { return 出发键 === app.storage.key ? app.doc.byId(node.id) : null; }
    /* 这一单是什么时候发出去的：刚发出去那一秒多不认「取消」那一下（见 cancelWait 开头） */
    (this.busySince || (this.busySince = {}))[node.id] = Date.now();
    /* 渲染器看这张表：有这一项就把卡片盖成骨架、框内写"图片/视频正在生成中"（值 = 这一单在做啥）。
       busyAhead 记的是"这张卡前面还排着几单"（豆包只有一扇窗口，见 doubaoWeb 那段队列），渲染器据此改写那句。 */
    (this.busyAt || (this.busyAt = {}))[node.id] = g.kind === 'video' ? 'video' : g.kind === 'text' ? 'text' : 'image';
    (this.busyAhead || (this.busyAhead = {}))[node.id] = 0;
    /* busyNote 是那句"等待确认生成视频中"那一档（用户 2026-10-21：确认没提交上去之前不许写着像已经在出了）。
       这句话归面板写、状态归 doubaoWeb 报（那边才知道豆包到底被确认了没），渲染器只照这张表念。 */
    (this.busyNote || (this.busyNote = {}))[node.id] = '';
    this.paintBusy();
    /* 看门狗：哪一环的 promise 永远不回来（桌面桥卡住、豆包窗口没了），忙态也必须自己放开 ——
       用户没有别的办法打断的话，"永久转圈"比慢更糟。
       预算从 AC.ai.watchMsFor 拿：豆包那一路是"页面里等结果的预算 < 这条 < 一单占着豆包窗口的上限"
       （2026-10-20 他那几份现场里"图没回传"全是这句「这一单等太久（200 秒）」—— 图回来了但比看门狗晚，
       被当晚到丢掉了，所以这条一律不许比豆包自己等结果的预算短）；
       ⚠ **接口那一路不占豆包窗口**，视频单的看门狗要跟着接口的 60 分钟往后放，
       不然卡片 16 分钟就放开、晚到的片子照样被丢掉。 */
    var wdMs = this.watchFor(g, 这一单的参考);
    function wdFire() {
      done({ ok: false, error: '这一单等太久（' + Math.round(wdMs / 1000) + ' 秒）没等到回音：先放开你，再点一次发送就能重来' });
    }
    var wd = setTimeout(wdFire, wdMs);
    var until = AC.now() + wdMs;
    /* 交单排里前面还有几单 → 看门狗按"前面几单"往后推（不然第 5 张还在排队就被判超时放开，
       图真回来也只算"晚到"丢掉）。⚠ 只许往后推、不许往回缩：#199 分时收图之后，卡片一交出去
       ahead 就变成 0，照 now+wdMs 重新上弦会把一张本来排在第 4 位、已经拿到 4 格预算的卡砍回 1 格 ——
       图正好在那中间回来就成了"晚到"被丢掉，正是 2026-10-20 他报的那个病。 */
    function onQueue(ahead) {
      ahead = Math.max(0, ahead || 0);
      if (!self.busyIds || self.busyIds[node.id] !== seq) return;
      if (self.busyAhead[node.id] === ahead) return;
      self.busyAhead[node.id] = ahead;
      var want = AC.now() + wdMs * (ahead + 1);
      if (want > until) {
        until = want;
        clearTimeout(wd);
        wd = setTimeout(wdFire, until - AC.now());
      }
      app.renderer.invalidate();
    }

    /* 面板选的那一单，跟实际发出去的对不上的每一项（你定的：照常生成，但要告诉我是哪几项）。
       豆包页面那些设置钮现在一个都不点了（模型/比例/张数全靠提示词那句话说过去，见 syncTail），
       所以这里只剩三样能当场验真的：新对话点没点着、模型名对不对、图和参考图到没到齐。 */
    function missNote(res) {
      if (!res) return '';
      var bits = [];
      /* 每单开头要在豆包点一次「新对话」（一个节点一条对话）。没点着不拦生成，但要说出来 */
      if (res.chat && res.chat.ok === false) {
        bits.push('新对话（没点着：' + (res.chat.how || '页面上没有那个钮') + '，这一单发在了当前那条对话里）');
      }
      if (res.sent && res.sent.unmatched) {
        bits.push('模型（面板选的是「' + res.sent.modelWant + '」，这一单实际发的是「' + res.sent.model + '」：' + res.sent.unmatched + '）');
      }
      if (res.shortCount) bits.push(res.shortCount);
      if (res.countWant && res.srcs && res.srcs.length < res.countWant) {
        /* 那句里的名字跟这一单实际走的那一条走（Muse 那一单不能写着"豆包只给了 1 张"） */
        bits.push('张数（要 ' + res.countWant + ' 张，' + (res.渠道名 || '豆包') + '这次只给了 ' + res.srcs.length + ' 张）');
      }
      /* 参考图没粘进去 = 豆包根本看不到那几张图，这条必须摆在显眼处 */
      var pp = res.pasted;
      if (pp && pp.ok < pp.want) {
        bits.push('参考图（要传 ' + pp.want + ' 张，只粘上 ' + pp.ok + ' 张' +
          (pp.errs && pp.errs.length ? '：' + pp.errs.join('；') : '') + '）');
      }
      /* 主进程粘成功、**那一页却没收下**（他 11-10 混编组那次：豆包没把参考图提交上去，
         回来的是一段没看图的反推词，而我们一个字都没说 —— `ok` 记的是主进程那一份，盖不住这种）。
         不拦单（照发），但要点名：那几张没进这一单，回的内容可能没看图。 */
      if (pp && pp.没认下 > 0) {
        bits.push('参考图（主进程粘了 ' + pp.ok + ' 张，按回车前那一页只数到 ' + pp.页上认下 +
          ' 张 —— 有 ' + pp.没认下 + ' 张没进这一单，回的内容可能没看图）');
      }
      /* 框里还挂着上一单的附件（Muse，#342）：这一单是跟它们一起发出去的，回的那段字可能根本不是
         这一单要的东西 —— 这一条 ok 和 want 相等，上面那句盖不住它，得单独点名（不拦单）。 */
      if (pp && pp.框内残留 > 0) {
        bits.push('那一页的输入框里还挂着上一单留下的 ' + pp.框内残留 + ' 个附件，' +
          '这一单是跟它们一起发出去的，回的内容未必是这一单的');
      }
      /* 没开出一条新对话（Muse：要走到 /thread/new 那条才算，停在根路径不算 —— #344）：
         这条只在真没开成时响，开成了不啰嗦 */
      if (pp && pp.开新对话 && pp.开新对话.ok === false) {
        bits.push('那一页没开出一条新对话（' + (pp.开新对话.靠 || '不知道哪一步') +
          ((pp.开新对话.条数后 || 0) > 0 ? '，还挂着 ' + pp.开新对话.条数后 + ' 段旧消息' : '') + '），' +
          '回的内容未必是这次交的那份');
      }
      if (!bits.length) return '';
      return bits.join('；');
    }

    /* 按渲染器那条路试一次能不能开：cors=true 就是 AC.getImage / 小图档用的那种带跨域取法 */
    function loadProbe(u, cors) {
      return new Promise(function (res2) {
        if (!u) { res2({ ok: false, why: '没有地址' }); return; }
        var im = new Image();
        if (cors) im.crossOrigin = 'anonymous';
        im.onload = function () { var r = { ok: true, w: im.naturalWidth, h: im.naturalHeight }; im.src = ''; res2(r); };
        im.onerror = function () { res2({ ok: false, why: cors ? '带 CORS 取失败（协议/服务器没给跨域头）' : '这个地址根本打不开' }); };
        im.src = u;
      });
    }

    function done(res) {
      clearTimeout(wd);
      /* ⚠ 现场那几格必须跟**这一单实际走过的那条链**拿：Muse 那一单要是照旧读 AC.webGen，
         文件里就会印着豆包上一次的抓包数、步点、水印体检 —— 他发我那份我读到的是别人的账（#322 那一轮
         就是这种"证据看着对、其实来自另一扇页"的病）。两条链给的是同一份字段名，所以这里只换来源。 */
      var runr = chan === 'muse' ? AC.museWeb : AC.webGen;
      /* ④（#493）：这一份现场里**哪几本账印的是这张卡自己的那一份**（`账给` 顺手记进来的）。
         没列出来的那几本就是全局那一份 —— 对不上署名时 `AC.账署名` 会直接印成一句"那是别张卡的账"。 */
      var 本单账 = [];
      /* ⚠ 现场文件名带上卡名（2026-11-11 他那份「三张里错了两张」）：旧写法每一单都写同一个
         `豆包回传链路.json`，**只有最后一单留得下来** —— 一次编组跑三张，我要看的那两张正好被覆盖掉，
         拿到的永远是幸存那一张（这一轮排查就卡在这里）。卡名是他手打的，Windows 不让当文件名的字符一并抹掉。 */
      var 现场名 = '豆包回传链路·' + String(node.name || '没名的卡')
        .replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, '').slice(0, 40) + '.json';
      /* 票据对不上 = 这一单已经被打断，或者这张卡又发了新的一单：结果丢掉，别写脏 */
      if (!self.busyIds || self.busyIds[node.id] !== seq) {
        /* 丢掉也要留一份：两轮之前"图其实回来了、节点却空着"就是断在这儿，谁也看不见。
           ⚠ 这一份必须带得上"过程"：他 2026-10-23 07:35 那份现场里这条只写了 4 个字段，
             结果那一单到底卡在等确认还是卡在等结果、页面上当时写着什么 —— 全看不出来（白跑一趟）。 */
        AC.dumpDiag(现场名, {
          at: new Date().toISOString(), 分支: '结果晚到：这一单已经不等了（票据对不上，不写进卡）',
          节点: node.name, 类型: node.type, 这一单票据: seq, 此刻还在等的单: Object.keys(self.busyIds || {}),
          /* 「面板票据计数」比"这一单票据"大 = 这张卡后来又按过一次发送（旧单被新单顶掉，晚到的结果按规矩丢）；
             一样大 = 没重按过，票据是被别的路清掉的 —— 这两种的修法完全不同，上次那份现场分不出来。 */
          面板票据计数: self.busySeq || 0, 此刻忙表: Object.keys(self.busyAt || {}),
          /* 这一笔是定案用的：票据不会自己消失 —— 只有"卡片上那颗 / 面板那颗 / 又按了一次发送 /
             右键「回传」"这四条路会清它（G7 之前回传和"又按了一次发送"写的是同一句，分不清是哪一条）。 */
          票据是被谁清的: (self.busyKilled || {})[node.id] || '没人清过（那票据根本没挂上过 —— 查发送那一步）',
          几张: (res && res.srcs) ? res.srcs.length : 0, 存回来的: (res && res.saved) || null,
          结果: res ? { ok: !!res.ok, error: res.error || null, stage: res.stage || null,
            等结果的判据: res.hit || null, 等了ms: res.waited || null } : '没结果',
          /* 他中途点取消的那一份也要带着"最后几眼看见了什么"：不然我拿到的永远只是"票据对不上"，
             看不出是认不出回答、还是认到了判不成写完（#299 就是靠这份定位到 DOM 嵌套太深的） */
          读回答: (res && res.读回答) || null,
          /* 三本全局账（步点 / 水印体检 / 每版下载）谁后收工盖谁 —— ④（#493）先查这张卡**自己那一份**，
             查不到才按卡名核全局那一份的署名，对不上就点名"那是别张卡的账"
             （11-12 606 的文件里三本全是 605 的，读的人跟着错账走）。 */
          步点: (res && res.步点) || 账给(本单账, runr, '步点', node.name, runr.lastSteps, runr.lastStepsFor),
          步点属于: runr.lastStepsFor || null, 确认这一步: (res && res.confirm) || null,
          参考图: (res && res.pasted) || 账给(本单账, runr, '参考图', node.name,
            runr.lastPaste, runr.lastPaste && runr.lastPaste.属于) || null,
          本单账: 本单账,
          钉页: AC.Pool.pageInfo ? AC.Pool.pageInfo() : null,
          抓包实况: runr.capInfo ? runr.capInfo() : '这一条不抓包：Muse 的成果在页面上只有 blob: 地址，读的是页内字节',
          /* 单子收工时抓包早松手了，上面那份「附着」这一刻必然 false —— 这两栏才是**在飞那一段**的证据：
             交单那一下挂没挂上（为什么没挂上、挂在哪一扇）、交卷那一眼抓包里读到几条/对上几条/凭哪层认的 */
          交单时抓包: (res && res.交单时抓包) || null,
          抓包这一路: (res && res.抓包) || null, 交卷前扫了几片: (res && res.交卷前扫了几片) == null ? null : res.交卷前扫了几片,
          /* 提前放手那句断在哪一根凭据上（页跳不动 / 请求没认上 / 号没捞到 / 号被人占了）—— 一份现场只给这一格 */
          放手因: (res && res.放手因) || null, 提前放手: (res && res.提前放手) || null,
          窗口实况: runr.turnInfo ? runr.turnInfo() : (runr.queueInfo ? runr.queueInfo() : null),
          催同步: AC.催同步账 ? AC.催同步账.slice(-4) : null,
          轮跳: (res && res.轮跳) || null });
        /* 丢掉结果也得把按钮重画一次：忙态表已经不由这一单说了算了，
           不重画的话 `busy` 这个镜像会一直停在 true —— 发送钮就永久灰着（#194 把它禁用了才照出来）。 */
        self.paintBusy();
        return;
      }
      /* 豆包说额度用完了那一类（stage='quota'，用户 2026-10-23 点名）：**这一单不再轮片了**（窗口已经让出去），
         但卡片不退回普通样子 —— 停在「账号免费额度次数已用完」那句上，底下那颗「取消加载」由他点掉。
         为什么不自动清掉：他要的就是"看得见它卡在哪 + 我随时能结束"，一秒清掉他就不知道刚才发生了什么。
         他点掉那颗、或者再按一次发送，这张卡就回到能重新发（见 cancelWait / send 开头那句 stopBusy）。
         C（#504）：豆包自己说「视频生成失败，生成额度未扣除」那一类（stage='failed'）**照同一套停法** ——
         两档都是"这一单不会再有结果"，只有卡片那行字和下一步不一样（那档换号/等明天，这档直接重发）。 */
      if (res && (res.stage === 'quota' || res.stage === 'failed')) {
        var 是失败 = res.stage === 'failed';
        delete self.busyIds[node.id];                 // 这一单真的不再轮片了（窗口、发单排的名额都还出去）
        (self.quotaHold || (self.quotaHold = {}))[node.id] = seq;   // 但卡片要占着这句，等他点「取消加载」
        (self.busyAt || (self.busyAt = {}))[node.id] = 'quota';
        (self.busyAhead || (self.busyAhead = {}))[node.id] = 0;
        (self.busyNote || (self.busyNote = {}))[node.id] = 是失败 ? AC.FAILED_OUT : AC.QUOTA_OUT;
        self.paintBusy();
      } else {
        delete self.busyIds[node.id];
        if (self.busyAt) delete self.busyAt[node.id];      // 卡片上那句"正在生成中"到这就该没了
        if (self.busyAhead) delete self.busyAhead[node.id];
        if (self.busyNote) delete self.busyNote[node.id];
        self.paintBusy();
      }
      /* 一次性记录仪：这条链路来回修了五轮还在猜"哪一环断的"，因为没人把过程留下来。
         每发一单写一份 **带卡名的** 现场（`豆包回传链路·图片531.json`），从地址 → 媒体库 → 能不能解码 → 卡片状态，
         全在里面。⚠ 2026-11-11 起不再共用一个文件名：编组一次跑三张时"只留最后一单"正好把要看的那两张覆盖掉了。 */
      var tr = { at: new Date().toISOString(), 节点: node.name, 类型: node.type,
        面板选的: { 通道: g.chan, 模型: g.model, 比例: g.ratio, 张数: g.count, 类型: g.kind },
        忙态: { 这一单票据: seq, 当时还在跑的: Object.keys(self.busyIds || {}) },
        结果: res ? { ok: !!res.ok, error: res.error || null, stage: res.stage || null, kind: res.kind || null,
          几张: ((res && res.srcs) || []).length, 候选多出的: res.extra || 0,
          等结果的判据: res.hit || null, 等了ms: res.waited || null } : '没结果',
        /* ④（#502）：发送那一站的**两条凭据**要留在现场里。原来只有一句「输入框没清空」，可三份现场
           （10-29 两份 535 字 + 11-16 这份 2225 字）明明 `seen.gone=true`、`里剩0字`，
           文案与证据相反，于是每一轮都往"字没送进去"那头上查。现在这一格把四样一次摊开：
           页面上认得出那段词吗 / 地址拿到这条对话的真号了吗 / 提交前后各是什么地址 / 拿去比的那 24 字。
           下次一眼分得清是**真没送出去**还是**送出去了但我们认不出**（后者才是 900 秒一秒都没等的那个根）。 */
        送出去的凭据: (res && res.送出去的凭据) ||
          ((res && res.stage === 'send' && res.seen) ? {
            gone: res.seen.gone, onPage: res.seen.onPage, 号跃迁: !!res.seen.号跃迁,
            词头: res.seen.词头 || null, 提交前: res.seen.提交前 || null,
            提交后号: res.seen.提交后号 || null, settledMs: res.seen.settledMs || null
          } : null),
        /* #499 乙：等结果那一眼**到底看见了什么**得留在现场里 —— 他那句"页面 img 44 / video 0"只有这一格能展开：
           是哪 44 张、都是哪一类、页停在哪个地址。⚠ 只统计 + 前 6 条地址：整排全塞会把文件撑爆
           （"他传不动的现场"是老账，见 4.3 MB 那一轮），短的字段一条都不许折。 */
        等结果那一眼: (res && res.seen) ? {
          img: ((res.seen.stats || {}).img || 0), video: ((res.seen.stats || {}).video || 0),
          页内地址: ((res.seen.stats || {}).页内地址 || 0),
          停在: String(res.seen.url || '').slice(0, 90),
          前几条: ((res.seen.imgs || []).slice(0, 6).map(function (one) {
            return (one.media || 'image') + ' ' + String((one && one.url) || '').slice(0, 60) +
              (one && one.gen ? ' 像产物' : '');
          }))
        } : null,
        接口看过几条: (!res || res.apiSeen == null) ? null : res.apiSeen,
        存回来的: (res && res.saved) || null, 设置核对: (res && res.settings) || null,
        /* 接口这一路"实际发出去的东西"成功的这一单也要看得见（#316：参考图到底进没进请求体，
           只有这一份说得出 —— 失败那份只在出错时才留，出好了反而没证据） */
        '实际发的': (res && res.sent) || null,
        新对话: (res && res.chat) || runr.lastChat || null,
        /* 文本那一单：页面上那条分界线认到没认到、切掉了多少字（他只要线以上那一段，#297） */
        分界: (res && res.分界) || null,
        /* 最后那一片在页面上看见了什么（我方那块 / 答案块多大 / 停在哪条对话 / 认不到时的父链清单）：
           "豆包早就写完了、我们却说不算写完"这一类，只有这一份分得清是哪一层断的 */
        读回答: (res && res.读回答) || null,
        /* 参考图那几张到底进没进豆包的输入框：要几张 / 主进程粘上几张 / 页面上数到几张（框里、那一排）。
           「视频节点的参考图没提交上去」这一类报告，从这一份就能分清是没去粘、粘失败、还是粘完被抹了 */
        /* 本单没走到粘图（拦在新对话/写词那一段）时 res.pasted 是空的 —— ④（#493）先查这张卡自己那一份，
           查不到才核全局那一份的署名，不然印的是上一张卡的账
           （11-12 副本-副本：它压根没粘图，`参考图` 栏抄的全是副本的）。 */
        参考图: (res && res.pasted) || 账给(本单账, runr, '参考图', node.name,
          runr.lastPaste, runr.lastPaste && runr.lastPaste.属于) || null,
        参考图几张: { 卡片上连着: refWant, 拿到字节: refGot, 整段视频走文件框: 视频单.length },
        /* 这一单开头把"用的是哪一扇豆包页"钉成了什么（现成的 / 没钉）—— 他报"根本没提交"时，
           这一份加上一句"这一页没登录"就能分清是打错了账号、还是那个账号没登录 */
        钉页: AC.Pool.pageInfo ? AC.Pool.pageInfo() : null,
        /* 这一单的账号那一格"登录状态"是怎么判出来的（问到了页 / 没页可问 / 页上挂着「登录」那颗） */
        登录判据: AC.Pool.loginProbe ? AC.Pool.loginProbe(acc.id) : null,
        /* 那一页最近一眼整份回报（有没有「登录」字样 / 有没有登录着才有的那一排 / 有没有输入框 / 地址）：
           他报"某一家明明没登录却写着登录"时，这份直接说清是页说的还是 cookie 说的 */
        登录凭据: AC.Pool.loginRaw ? AC.Pool.loginRaw(acc.id) : null,
        /* 抓包有没有跟着这一单换页、此刻有几单挂着（debugger 常驻就是从这里看出来的，审计 B9） */
        抓包实况: runr.capInfo ? runr.capInfo() : '这一条不抓包：Muse 的成果在页面上只有 blob: 地址，读的是页内字节',
        /* 单子收工时抓包早松手了，上面那份「附着」这一刻必然 false —— 这两栏才是**在飞那一段**的证据：
           交单那一下挂没挂上（成/败 + 为什么 + 挂在哪一扇）、交卷那一眼抓包里读到几条、对上几条、凭哪层认的。
           他 2026-11-04 01:48 那张 `等结果的判据:"ready"`、62.6 秒才知道出好了，差的就是这两栏 */
        交单时抓包: (res && res.交单时抓包) || null,
        抓包这一路: (res && res.抓包) || null, 交卷前扫了几片: (res && res.交卷前扫了几片) == null ? null : res.交卷前扫了几片,
        /* 提前放手那句到底断在哪一根凭据上：`页跳不动` / `请求没认上` / `号没捞到` / `号被人占了`
           （#362 —— 这三种的修法完全不同，旧现场只写"跳了 3 次都没换成"，我看不出该修跳转还是该修捞号） */
        放手因: (res && res.放手因) || null, 提前放手: (res && res.提前放手) || null,
        窗口实况: runr.turnInfo ? runr.turnInfo() : (runr.queueInfo ? runr.queueInfo() : null),
        催同步: AC.催同步账 ? AC.催同步账.slice(-4) : null,
        /* ⚠ 这一本账必须跟着现场走：他 18:34 那份是**手动回传等满 40 秒**，错误对象里本来带着 `轮跳`
           （要求跳的片数 / 跳过去没换成 / 这一页不在自己这条 / 手里要的号 / 页上现在的号），
           可导出时没印出来 —— 我拿到的只有"等了 40 秒"，看不出它到底跳了几腿、每一眼在哪个号上。
           他报"一直在切换对话条"这种病，只有这一本能定是谁在跳。 */
        轮跳: (res && res.轮跳) || null,
        /* 他报"点了发送半天页面没反应"：这份步点能分清是排在别人那一单后面，还是我们自己哪一段在睡。
           ⚠ 三本全局账（步点 / 水印体检 / 每版下载）谁后收工盖谁：11-12 他三份现场里 图片606 的文件
           三本写的全是 图片605 的账 —— 落现场前按卡名核署名，对不上就点名"那是别张卡的"，不再冒充本单。 */
        步点: (res && res.步点) || 账给(本单账, runr, '步点', node.name, runr.lastSteps, runr.lastStepsFor),
        步点属于: runr.lastStepsFor || null, 确认这一步: (res && res.confirm) || null,
        /* 他报"回传的图片有水印"：这一份写明豆包给了哪几版、我们挑到的那一版带不带标识。
           只记录地址上本来就有的参数名/值，不做任何修改 */
        水印体检: 账给(本单账, runr, '水印体检', node.name, runr.lastWm, runr.lastWm && runr.lastWm.属于) ||
          (chan === 'muse' ? 'Muse 这一条不碰水印：存回卡片的就是它给的那一份字节' : null),
        取址用的多版: ((res && res.srcs) || []).slice(0, 3).map(function (o) {
          return { 存成: String((o && o.src) || '').slice(0, 90), 外链: String((o && (o.url || o.temp)) || '').slice(0, 90) };
        }),
        /* 每一版地址花了多久 / 多少字节 / 解出多大 / 成没成：那句「取回 N 个图片（候选 M 版）」的耗时
           到底花在"下载一张大的"还是"试了好几版"上，只有这份分得清（2026-11-04 那 75.9 秒就是这么悬着的） */
        每版下载: 账给(本单账, runr, '每版下载', node.name, runr.lastGrab, runr.lastGrabFor),
        每版下载属于: runr.lastGrabFor || null,
        /* ④（#493）：这一栏列出来的那几本，印的是**这张卡自己**那一份（链路上按卡名另存的），
           不是全局那一份被后收工那张盖过去的 —— 没列出来的才走 `AC.账署名` 那句"那是别张卡的账"。 */
        本单账: 本单账,
        媒体库体检: AC.Media.stats ? AC.Media.stats() : null };
      tr.finish = function (tag) {
        if (tr.done2) return;
        tr.done2 = true; tr.分支 = tag;
        var n = app.doc.byId(node.id), s = n ? n.src : '';
        tr.卡片 = { 节点还在: !!n, 节点src: String(s).slice(0, 90), 是媒体库引用: AC.Media.isRef(s),
          小图档做出来了吗: !!(n && AC.thumb(s)), 小图档标记为失败: !!(n && AC.thumbFailed(s)) };
        /* 文本那一单要看的是卡上那段字（上面那几格 src / 小图档对它没意义）：按 id 读回来**有没有字**、
           **手里那个对象还是不是文档里那一份**、这一单本来交回几个字 ——
           "链路交回 829 字、卡片却还是空的"这一类只有这三格能定是谁的锅（11-01 23:45 那份就缺这一格） */
        tr.卡片.卡上几个字 = n ? String(n.text || '').length : -1;
        tr.卡片.卡上字开头 = String((n && n.text) || '').replace(/\s+/g, ' ').slice(0, 30);
        tr.卡片.还是那份对象 = n === node;
        tr.卡片.卡宽高 = n ? [Math.round(n.w), Math.round(n.h)] : null;
        tr.卡片.这一单交回几个字 = (res && res.text != null) ? String(res.text).length : null;
        Promise.all([
          AC.Media.ensure(s).then(function (u) { return u ? String(u) : null; },
            function (e) { return '出错：' + String((e && e.message) || e); })
        ]).then(function (p) {
          var use = p[0];
          /* 探针要拿"渲染器真正会去加载的那个地址"去试：med:// 只是内部引用，直接喂给 Image 必然打不开
             （上一版记录里两条探针都报打不开，就是这么来的假线索） */
          tr.卡片.引用换到的地址 = use ? use.slice(0, 70) : null;
          return Promise.all([loadProbe(use || s, true), loadProbe(use || s, false)]);
        }).then(function (q) {
          tr.卡片.按渲染那条路能开吗 = q[0];
          tr.卡片.不带CORS能开吗 = q[1];
          /* 小图档是异步现做的，等一帧队列跑完再看一眼，才能分清"没触发"和"触发了但失败" */
          setTimeout(function () {
            var n2 = app.doc.byId(node.id);
            tr.卡片.一秒后小图档 = !!(n2 && AC.thumb(n2.src));
            tr.卡片.一秒后媒体库 = AC.Media.stats ? AC.Media.stats() : null;
            AC.dumpDiag(现场名, tr);
          }, 1000);
        }, function () { AC.dumpDiag(现场名, tr); });
      };
      /* stage:'refs' = 参考闸已经把病说全（这一单没发）；再叠 missNote 那句"回的内容可能没看图"
         会变成同一句里两种说法（根本没发，哪来的"回的内容"）。这一档不叠。 */
      var miss = (res && res.stage === 'refs') ? '' : missNote(res);
      if (!res || !res.ok) {
        var msg = (res && res.error) || '未知错误';
        /* 网页链路失败必须留现场：我隔着屏幕猜不到豆包改了什么选择器 */
        if (res && res.stage) {
          var scene = {
            at: new Date().toISOString(), error: msg, stage: res.stage, kind: res.kind || node.type || null,
            节点: node.name, 类型: node.type,
            mode: res.mode || null, apiSeen: res.apiSeen || 0,
            settings: res.settings || null,
            /* 换不回那条对话时这份最值钱：想去的门牌 / 现在停在哪 / 侧栏看到哪些标题 / 那句词在不在页上 */
            对话: res.对话 || null, 证据: res.证据 || null, 靠: res.靠 || null,
            /* ⚠ 链路深层产出的这几份一定要抄进文件：等结果那一段的三种空手（抓包没认上 / 页面跳不动 /
               注入没回音）全靠它们分辨，漏一份现场就白留（2026-10-21 就是这么白留了两轮） */
            抓包: res.抓包 || null, 跳转: res.跳转 || null, 注入: res.注入 || null,
            /* 交单那一下挂抓包的实况（成/败 + 为什么 + 挂在哪一扇）+ 交卷是第几眼：
               「附着」是收工之后才读的、那一刻永远 false，这两栏才是在飞那一段的证据（#359） */
            交单时抓包: res.交单时抓包 || null, 交卷前扫了几片: res.交卷前扫了几片 == null ? null : res.交卷前扫了几片,
            收到: res.收到 || null, 等了ms: res.waited == null ? null : res.waited,
            确认这一步: res.confirm || null, 参考图: res.pasted || null,
            apiVideos: runr.apiVideos ? runr.apiVideos() : 'Muse 这一条没有抓包（成果只在页内 blob 里）',
            apiHints: runr.apiHints ? runr.apiHints() : null,
            seen: res.seen || null, btns: res.btns || null
          };
          /* 手抄必然漏：上面这份点名的抄完之后，把 res 上**没点名的键**整份也带走（大件除外）。
             以后链路里新加一条线索，不用记得回来这里加一行 —— 现场自动就有。 */
          var heavy = { srcs: 1, imgs: 1, items: 1, api: 1, raw: 1 };
          for (var rk in res) if (!heavy[rk] && !(rk in scene)) scene[rk] = res[rk];
          AC.dumpDiag('豆包出图失败现场.json', scene);
          msg += '（现场已放进你的「下载」文件夹：豆包出图失败现场.json，发我）';
        } else if (res && !res.ok) {
          /* 超时/异常这两条兜底以前不带 stage → 只弹气泡不留现场（审计洞4）。补一份最小现场。 */
          AC.dumpDiag('豆包出图失败现场.json', {
            at: new Date().toISOString(), error: msg, stage: null,
            节点: node.name, 类型: node.type, 参考图: res.pasted || null,
            收到: res.srcs ? res.srcs.length : 0, 等了ms: res.waited == null ? null : res.waited });
          msg += '（现场已放进你的「下载」文件夹：豆包出图失败现场.json，发我）';
        }
        /* 接口链路失败也一样：模型名、字段名对不对，只有原始返回能说明问题。
           `没发`（认出来不是方舟那一套视频口，我们**没扣这一枪**）也要落一份 ——
           那句弹窗他会截图发我，可"面板选了哪张卡、实际会发成什么"只有这份说得出。 */
        if (res && (res.raw || res.没发)) {
          AC.dumpDiag('方舟视频失败现场.json', {
            at: new Date().toISOString(), error: msg, raw: res.raw || null, 没发: !!res.没发,
            /* 轮询那一段的三件线索：问的是哪条地址、问了几次、哪一套形状。
               他 19:58 那一单"任务还在 running、卡片先断了"就是靠这几行才看出我们读的是清单回话 */
            问到: res.问到 || null, 轮了几次: res.轮了几次 == null ? null : res.轮了几次, 形状: res.口 || null,
            '面板选的': { 类型: g.kind, 模型: g.model, 比例: g.ratio, 时长: g.duration, 张数: g.count },
            '实际发的': res.sent || null
          });
          msg += '（现场已放进你的「下载」文件夹：方舟视频失败现场.json，发我）';
        }
        /* 那一扇页停着的地址跟这一单选的渠道**对不上家** —— 这是"找不到网页窗口 / 点不出新对话"里
           最常见的一种，而原来那句话完全看不出来（他 2026-11-01 00:25 那份现场：卡片渠道是「豆包生成」、
           抽屉里挂着的那一扇是 Muse 的页，弹窗只念了一句"没找到网页窗口"，他以为自己走的是 Muse）。
           渠道是**一张卡一个**（不是全局开关），所以这里必须把这一单实际按的是哪一颗念出来。 */
        var 钉住 = AC.Pool.pageInfo ? AC.Pool.pageInfo() : null;
        var 停在哪 = String((钉住 && 钉住.停在) || '');
        var 这一家 = chan === 'muse' ? /muse\.ai/i : /doubao\./i;
        if (chan !== 'api' && /^https:\/\//i.test(停在哪) && !这一家.test(停在哪) &&
            (res.stage === 'window' || res.stage === 'newChat')) {
          msg += '（这一单实际按的渠道是「' + (CHANS[chan] || chan) + '」，可抽屉里那一扇停在 ' +
            停在哪.slice(0, 60) + ' —— 那不是' + (chan === 'muse' ? ' Muse ' : '豆包') + '的页。' +
            '渠道是**一张卡一个**：想走 Muse 就把这张卡面板第一颗切成「Muse生成」，想走豆包就点一下那张豆包卡把它的页面挂出来（那颗写着「收纳」就是还没挂）、等页面加载出来再发）';
        }
        if (miss) msg += '；还有几项没对上：' + miss;
        /* 接口说了"字段不认"但状态不是 4xx（5xx / 429 / 连不上）时不自动补发第二发：
           那一发可能已经在服务商那边真的生成了，重发就是同一句提示词扣两次费（审计 B10）。
           把"没有重发"和为什么说明白，要不要再点一次由你决定。 */
        if (res && res.noRetry) msg += '；' + res.noRetry;
        app.ui.toast('生成失败：' + msg, 1);
        tr.finish('失败：' + ((res && res.stage) || '没报阶段'));
        /* 豆包那条路要求登录窗口开着：没开就顺手把它打开，用户登录/重试都在原地 */
        if (res && res.stage === 'window') AC.Pool.open();
        return;
      }
      /* 文本那一单（#295 用法二走豆包）：回来的是一段**字**，不是图 —— 不写 src、不进媒体库、
         不比张数，直接写进这张文本卡的正文（就是截图2 那支箭头指的位置：卡片里看得见、双击能改）。
         成了不弹气泡（字出现在卡上就是回执）；只在这段字空得没法用时才说一声。 */
      if (g.kind === 'text') {
        var txt = String(res.text == null ? '' : res.text).replace(/^\s+|\s+$/g, '');
        if (!txt) {
          AC.dumpDiag('豆包出图失败现场.json', { at: new Date().toISOString(), error: '豆包回了，但那段字是空的',
            stage: 'wait', kind: 'text', 读回答: res.读回答 || null, 对话: res.chat || node.genChat || '',
            参考图: res.pasted || null, 步点: 账给(本单账, runr, '步点', node.name, runr.lastSteps, runr.lastStepsFor),
            步点属于: runr.lastStepsFor || null, 本单账: 本单账 });
          /* 平台名跟着渠道走（#325 那条规矩）：走 Muse 时不能报"豆包回话了" */
          app.ui.toast(((res && res.渠道名) || '豆包') + '回话了，但那段回答是空的：这一单没往卡片上写字（现场已放进你的「下载」文件夹：豆包出图失败现场.json，发我）', 1);
          tr.finish('回答是空的');
          return;
        }
        /* ⚠ 按 id 走命令层写，不往手里那个 node 对象上直接写字（11-01 23:45 那份现场：
           museWeb 交回 829 字、分支写着「成功（文本 829 字）」，卡上却是空的）——
           这一单从按下去到回话要跑 20~80 秒，中间文档一旦被重建过一次（撤销 / 换工程 / 编组整理 /
           导入进来那份还原），手里这个对象就是旧货：往它上面写字，卡上永远看不见。
           setProp 是"文本卡片"平时手打那条路同一个口子（接口那一路的反推也是走它写的，一直没出过这问题）。 */
        app.cmd.setProp([node.id], 'text', txt);
        var 卡 = app.doc.byId(node.id) || node;
        AC.autoHeight(app.measureCtx, 卡);      /* 卡高跟着这段字长，跟他在卡里手打时同一套 */
        if (miss) app.ui.toast('反推好了，但这几项跟你面板选的不一样：' + miss, 1);
        tr.finish('成功（文本 ' + txt.length + ' 字）');
        AC.chime();
        self.paintChips();
        app.renderer.invalidate();
        app.storage.autosave();
        return;
      }
      /* 这一条是画布里生成的 —— 打上标记，资产管理按它分「导入的 / 生成的」 */
      var 卡 = 活卡();
      if (!卡) {
        /* 图真的回来了，可这张卡已经不在这份工程里了（被删 / 中途换工程）。
           ⚠ 不许把这份图丢掉 —— 字节已经到手、额度已经花掉了。所以：存进媒体库 + 挂进「资产管理」
           （公共媒体库，切工程也不用搬），那一行写着「没落到卡片上」，他点下载就能拿走，
           也可以自己再拖回画布。「点名放弃」只在这份图连字节都留不下的时候才用。 */
        var 换了 = 出发键 !== app.storage.key;
        var 存进 = [];
        (res.srcs || []).forEach(function (one, ix) {
          try {
            var ref = one && one.src ? AC.Media.keep(one.src) : '';
            if (!ref) return;
            存进.push(ref);
            AC.未落卡.加({ ref: ref, kind: one.video ? 'video' : 'image',
              name: (node.name || (one.video ? '视频' : '图片')) +
                ((res.srcs.length > 1) ? ' 第' + (ix + 1) + '张' : ''),
              原因: 换了 ? '换了工程' : '卡片被删', 节点: node.name || '' });
          } catch (e) { void e; }
        });
        AC.dumpDiag(现场名, {
          at: new Date().toISOString(),
          分支: 换了 ? '图回来了但卡不在这份工程里了：已存进资产管理（换了工程）' : '图回来了但卡不在这份工程里了：已存进资产管理（卡片被删）',
          节点: node.name, 类型: node.type, 这一单票据: seq,
          出发时的工程: 出发键 || '（没工程）', 此刻的工程: app.storage.key || '（没工程）',
          卡在这个工程里吗: !!app.doc.byId(node.id),
          交回几张: ((res && res.srcs) || []).length, 存进资产管理几条: 存进.length,
          存的引用: 存进.slice(0, 3), 清单现在几条: AC.未落卡 ? AC.未落卡.条数() : -1,
          渠道名: (res && res.渠道名) || null, 对话: (res && res.chat) || node.genChat || ''
        });
        app.ui.toast((换了
          ? '图生成好了，但你中途换过工程，这张卡不在现在这份工程里 —— '
          : '图生成好了，但那张卡已经被删掉 —— ') +
          (存进.length
            ? '图已经替你存进「资产管理」（那一行写着「没落到卡片上」），点下载就能拿走'
            : '而且这份图连字节都没留住，只能重发一次（现场已放进你的「下载」文件夹）'), 1);
        tr.finish(换了 ? '图没处放 → 已存进资产管理（换了工程）' : '图没处放 → 已存进资产管理（卡片没了）');
        return;
      }
      /* 参考图永远不许当成果落卡：同一份媒体引用直接拒；像素/字节那一档走 AC.回显判据 ——
         与链路两处（交卷前剔候选、页面扫筛回显）**共用一份纯判据**，三处口径不会再漂。
         只比像素会误杀（11-12 616：比例自动，新图跟参考图同尺寸是常态），判据里同尺寸必须还同字节，
         产物命名空间（gen）放行。命中就拒收并留现场（00:26 那份 585 回显的原形靠它保住）。 */
      function 撞参考(one) {
        if (!one || !one.src) return '';
        if (refAddrs[String(one.src)]) return '同一份媒体引用';
        var 尺 = (res && res.pasted && res.pasted.尺寸) || [];
        var 节 = (res && res.pasted && res.pasted.字节) || [];
        return AC.回显判据(one, 尺, 节);
      }
      var 撞 = 撞参考(res.srcs[0]);
      if (撞) {
        tr.拒收 = '这一单回来的图就是它自己的参考图（' + 撞 + '）';
        AC.dumpDiag(现场名, {
          at: new Date().toISOString(), 分支: '回来的图是参考图：没往卡片里写',
          节点: node.name, 拒收: tr.拒收, 参考图: res.pasted || null,
          回来的图: { src: String(res.srcs[0].src || '').slice(0, 90), w: res.srcs[0].w || 0, h: res.srcs[0].h || 0 },
          对话: (res && res.chat) || node.genChat || '' });
        app.ui.toast('这一单回来的图跟参考图是同一张，我没往卡片里写（现场已放进你的「下载」文件夹：' + 现场名 + '）', 1);
        tr.finish('失败：回来的图是参考图');
        return;
      }
      app.cmd.setMedia(卡, res.srcs[0].src, 'gen');
      /* 多出来的那几张同样过一道：参考图不许长成新节点（他说的"丢失的图重新在画布创建了图片节点"）。 */
      var extra = res.srcs.slice(1).filter(function (one) { return !撞参考(one); });
      /* ⚠ 只有"面板要 2/3/4 张、豆包给得更多"时这一路才会有东西（链路那边 `keep = srcs.slice(0, want)`，
         要 1 张时多出来的根本进不到 srcs，只记进 `res.extra`）。这里只负责"真有多张就挂在卡片右边"；
         "哪张像参考图"由上面 `撞参考` 挡掉。 */
      extra.forEach(function (one) {
        /* 新卡挂在**活的那张**旁边（旧对象上的 x/y 是他移动之前的老位置，会看着像"错位多出一张"） */
        var n = app.cmd.addConnected(卡, one.video ? 'video' : 'image', 'right');
        if (n) { n.src = AC.Media.keep(one.src); n.made = 'gen'; n.at = Date.now(); }   /* 生成的那一刻 = 图落回卡片这一刻（资产管理按它排最新） */
      });
      tr.多出来几张 = extra.length;
      /* "回传成功"不等于"画得出来"：节点空着的时候用户只能报"没回传"，所以我按渲染那条路亲眼看一次，
         并把整条链路（地址 → 媒体库 → 能不能解码 → 卡片）记进 豆包回传链路.json */
      var first = res.srcs[0];
      if (first && !first.video && first.src) {
        loadProbe(first.src, true).then(function (p) {
          tr.抓回来的地址能开吗 = p;
          if (p.ok) return;
          app.ui.toast('图片抓回来了但画不出来（' + String(first.src).slice(0, 40) +
            (first.temp ? '，而且只是临时链接' : '') + '）：证据已放进你的「下载」文件夹：' + 现场名, 1);
        });
      }
      tr.finish('成功');
      AC.chime();      /* 「设置 · 提示音」：字节真的落到卡片上了才响，失败不响 */
      if (res.extra) {
        app.ui.toast('豆包一次给了 ' + (res.srcs.length + res.extra) + ' 张候选，按你选的张数只取前 ' + res.srcs.length + ' 张', 1);
      }
      if (res.srcs.some(function (r) { return r.temp; })) {
        app.ui.toast(res.srcs[0].video
          ? '注意：视频存的是豆包的播放地址，要联网才能看，链接会过期'
          : '注意：图片只拿到了临时链接，没能存成本地图片，链接会过期', 1);
      } else if (res.srcs[0].local) {
        app.ui.toast('视频已存进本地工程目录，离线也能播');
      }
      /* 水印体检：把"服务端这次给了什么档"说清楚，用户不用猜是我没抓到还是它就没给 */
      if (res.srcs[0].video && runr.lastWm && !runr.lastWm.clean) {
        app.ui.toast(runr.lastWm.hint || ('豆包这次只给了带 AI 标识的版本：返回的 ' + runr.lastWm.videos + ' 条地址里没有不带标的那档'), 1);
      } else if (res.srcs[0].video && runr.lastWm && runr.lastWm.clean) {
        app.ui.toast('用的是不带 AI 标识的那版（来自' + (runr.lastWm.source || '服务端返回') + '，' +
          runr.lastWm.clean + '/' + runr.lastWm.videos + '）', 1);
      }
      /* 面板选的跟这一单实际到齐的对不上 → 点名说清楚，不闷着生成
         （页面上的设置钮不点了，所以能当场验真的只剩模型名、张数、参考图） */
      if (miss) app.ui.toast('已生成，但这几项跟你面板选的不一样：' + miss, 1);
      self.paintChips();
      app.renderer.invalidate();
      app.storage.autosave();
    }

    /* 参考图这一单该带几张、真拿到几张字节（跟着现场一起导出去 —— 「参考图没提交上去」那类报告
       先要分得清是卡片上没连、媒体库取不到、还是粘进豆包后被抹了） */
    var refWant = 0, refGot = 0;
    /* 2026-11-12：这一单自己的参考图（媒体引用）—— 落卡前拿它挡住"把参考图当成果"。
       他 00:26 那份现场里，单发 585 三次失败后卡上写着的就是它自己的参考图（870×1300），
       画布上看着就是"参考图又长出一张节点"。 */
    var refAddrs = {};
    function 记参考(n) {
      if (n && n.src) refAddrs[String(n.src)] = 1;
    }
    if (byHand && node && node.refs) {
      node.refs.forEach(function (id) { var rn = app.doc.byId(id); if (rn && rn.src) refAddrs[String(rn.src)] = 1; });
    }
    /* 整段视频那一条路（#338）：文本卡（反推）和 **Muse 视频节点**里连进来的视频**整段交给那一页的文件框**，
       不再只送首帧 —— 他 22:48 那份现场里 Muse 自己说的：「视频本身不能直接当参考喂给生成工具…
       你发一段过来，我就按这个流程跑给你看」。每一项 {址: 本机可取的媒体地址, 名, 帧: 首帧（退路）}。 */
    var 视频单 = [];
    if (usable.web) {
      /* 不再在发送前插一步"核对水印"：那一步要开后台窗口点六七下，慢的时候十几秒，
         busy 一直挂着，用户就会觉得"点了没反应，要再点一次"。登录时已经核对过了。 */
      app.ui.toast((chan === 'muse' ? '在 Muse 窗口里生成，先别关它…' : '在豆包窗口里生成，先别关它…'));
      Promise.resolve().then(function () {
        /* 参考图（连进来的那些图片节点）一起带过去：先把字节读回来（做完小图档后原图可能
           已经放掉，这时会从媒体库再取一次），然后一张张粘进豆包的输入框。
           只带图片 + 整段视频另走一条 —— 视频能连进来当引用（卡片上看得见首帧），文本那一单把**整段**
           交给那一页自己的文件框（豆包、Muse 同一形，他 2026-11-05 点名要对齐），交不进才退回首帧
           ⚠ 这一份对**图片单和视频单是同一条路**：他 2026-10-22 18:2x 报的就是视频卡上三张参考图没进对话框 */
        var rc = byHand ? [] : refCards(app, node).filter(function (r) {
          var n = app.doc.byId(r.id);
          /* 图片照旧；视频在三种单子里带：文本卡（反推）、Muse 视频单、豆包视频单。
             Muse 视频单先试整段（交给那一页自己的文件框），收不下由那边退回首帧；
             豆包视频单带**首帧**（豆包上传框实测不收 mp4，见 #377，走下面 交(null) 首帧路），
             以前这里把豆包视频单的参考视频整条滤掉 = 静默裸发（审计洞A）。接口那一条只带图片。 */
          return !!n && (n.type === 'image' ||
            (n.type === 'video' && (g.kind === 'text' || g.kind === 'video')));
        });
        refWant = rc.length;
        return Promise.all(rc.map(function (r) {
          var n = app.doc.byId(r.id);
          if (!n || !n.src) return Promise.resolve({ 没带: '这张卡没有媒体地址' });
          if (n.type === 'video') {
            记参考(n);   /* 视频参考也署名：回传若把它自己当成果，撞参考要认得（审计洞5） */
            /* 首帧是现做的活，等它（见 videoFrameRef）：不等就是"视频连进来当参考 → 一句取不到字节 → 整单裸发"。
               两条网页渠道（豆包 / Muse）的文本卡（#338 + 他 2026-11-05 点名）都把**整段视频**交给
               那一页自己的文件框，首帧退居退路 —— 同一张卡换个渠道就该换个结果，不该一边整段一边静止。 */
            var 走文件 = (g.kind === 'text' && (chan === 'muse' || chan === 'doubao')) ||
              (g.kind === 'video' && chan === 'muse');
            return new Promise(function (res) {
              /* Muse 视频节点：整段视频先交，首帧只是"整段被拒"时的退路，并行准备即可。
                 以前先等首帧（最多 6 秒）再交整段，提交白慢一截（2026-11-09 他报的"提交视频有点慢"）。 */
              if (走文件 && g.kind === 'video' && chan === 'muse') {
                var 帧等 = new Promise(function (r) {
                  videoFrameRef(n, function (tf) { r(tf || ''); });
                });
                AC.Media.ensure(n.src).then(function (u) {
                  if (!u) { res({ 没带: '媒体库里那一张读不出来' }); return; }
                  refAddrs[String(u)] = 1;
                  视频单.push({ 址: u, 名: n.name || '视频', 帧: '', 帧等: 帧等 });
                  res({ 视: true });
                }, function () { res({ 没带: '媒体库里那一张读不出来' }); });
                return;
              }
              videoFrameRef(n, function (tf, 为什么) {
                if (tf) refAddrs[String(tf)] = 1;   /* 首帧也是参考：回传把它当成果时要认得 */
                function 交(址) {
                  if (走文件 && 址) {
                    /* 帧原样带着（那是 data: 或小图档地址，交不进那一页时主进程那条粘贴通道照样读得动字节），
                       不在这里 ensure 一遍：ensure 会把同一张首帧再往媒体库塞一份，而这一单可能压根用不上它 */
                    视频单.push({ 址: 址, 名: n.name || '视频', 帧: tf || '' });
                    return res({ 视: true });
                  }
                  if (!tf) return res({ 没带: 走文件 ? ('那段视频取不到字节（' + 为什么 + '）') : 为什么 });
                  AC.Media.ensure(tf).then(function (u) {
                    if (u) refAddrs[String(u)] = 1;
                    res(u ? { url: u } : { 没带: '首帧那张图在媒体库里读不出来' });
                  }, function () { res({ 没带: '首帧那张图在媒体库里读不出来' }); });
                }
                if (!走文件) return 交(null);
                /* 整段视频本机取不回（比如那张卡的字节压根不在库里）→ 照旧走首帧那条老路 */
                AC.Media.ensure(n.src).then(交, function () { 交(null); });
              });
            });
          }
          记参考(n);
          return AC.Media.ensure(n.src).then(function (u) {
            if (u) refAddrs[String(u)] = 1;
            return u ? { url: u } : { 没带: '媒体库里那一张读不出来' };
          }, function () { return { 没带: '媒体库里那一张读不出来' }; });
        })).then(function (list) {
          var got = [], 缺 = [];
          list.forEach(function (x, i) {
            if (x && x.url) { got.push(x.url); return; }
            if (x && x.视) return;      /* 这一件整段交给那一页的文件框，不在这排图里 */
            var n = app.doc.byId(rc[i].id);
            缺.push((n ? n.name : '?') + '（' + ((x && x.没带) || '没取到字节') + '）');
          });
          refGot = got.length + 视频单.length;
          /* 连上了却没带过去 = 这一单会少带几张，照实点名 + 说清卡在哪一步（不拦：剩下的几张照发） */
          if (缺.length) {
            app.ui.toast('有 ' + 缺.length + ' 张参考图没带过去，这一单只带了 ' + (got.length + 视频单.length) + ' 张过去：' +
              缺.join('、'), 1);
          }
          return got;
        });
      }).then(function (srcs) {
        /* 面板的四项下拉 + 参考图一起带过去：网页这条路靠去那一页点它自己的控件来对齐。
           ⚠ Muse 那一条走 AC.museWeb（同一份返回值合约，收尾这套代码不用分叉）：
              挑页那条路不一样 —— 豆包走 evalInDoubao（只认豆包域名），Muse 走 evalInAccountPage（认账号分区），
              两条各认各的页，谁也挑不到别人那一扇（#322 的成因就是把 muse.ai 塞进了豆包那份域名名单）。
           `acc` 一定要带：Muse 那一头按分区找页，没有账号 id 就谁也不认识。 */
        /* 交单那一下要有焦点：寄养在屏幕外那一扇点得动按钮、读得动页面，**打不进字**
           （假写入 + 发送钮一直「禁用」，他 23:04 那份现场）。所以抽屉收着、或者抽屉里挂着的是
           别的账号时，先把这一账号那一扇搬进抽屉，交完（提示词送出去那一刻）再照原样收回 ——
           等结果不需要焦点。图片、视频、文本三种节点走的是同一个口子：视频要等「确认生成视频」
           那一句也打上、提交完才报 onSubmitted（焦点在那之前一直要用），文本要打字进那一页同理。
           豆包、Muse 两条网页渠道都搬：两边都是"往那一页的框里写字再提交"，同一道焦点坎。
           手工回传那一趟不重写不重发，也不用焦点 → 不搬。 */
        var 搬 = { ok: true, 搬了: false, 收回: function () { } };
        /* 这一单拿着的「打字位」放不放（见 GenPanel.prototype.拿打字位）：拿到就在搬页之前记下来，
           链路一报 onSubmitted（字交出去了）就放；失败/收尾那两条路也会接着放，绝不让下一单干等。 */
        var 放打字 = null;
        var 放这一位 = function () {
          if (!放打字) return;
          var f = 放打字; 放打字 = null;
          try { f(); } catch (e) { void e; }
        };
        var 交完收回 = function () {
          if (!搬.搬了) return;
          搬.搬了 = false;
          try { 搬.收回(); } catch (e) { void e; }
        };
        /* #497（2026-11-14）：Muse 这一条**单张也改成"交完让页、轮着收结果"**了，所以"要不要把那扇页收回"
           不能再只看是不是编组 —— 连着点几张 Muse 单发时，同一扇页后面还有单排着要打字，
           这时候收回就等于把下一单的字丢在屏幕外（11-07 那个焦点坑，只不过这次是单发撞单发）。
           豆包那一条维持原口径：编组不收、单张交完就收。 */
        var 交完该收 = function () {
          if (asGroup) return false;
          if (chan !== 'muse') return true;
          var m = AC.museWeb;
          return !(m && typeof m.还要交字 === 'function' && m.还要交字());
        };
        var 交出去 = function () { return (chan === 'muse' ? AC.museWeb : AC.webGen).run(prompt, {
          acc: acc.id,
          kind: g.kind, count: byHand ? 1 : g.count, model: g.model, ratio: g.ratio, duration: g.duration,
          nodeName: node.name,      /* 现场里要点名是哪张卡（链路那一层自己写"还在等"那份时用得上） */
          refs: srcs,
          /* 整段参考视频（#338 + 2026-11-05 对齐豆包）：文本卡那一单连进来的视频**整段**交给那一页
             自己的文件框，交不进去由那一条自己退回首帧那张图（帧就在每一项里带着）。
             豆包那一头的 参考视频 走的是"探头认框 + CDP 交件"那一路（见 doubaoWeb 的 贴豆包视频），
             页里没收下就照实点名并退回首帧 —— 同一张卡不该因为渠道不同就只能给他一张静止画面。 */
          参考视频: 视频单,
          /* 右键「回传图片/回传视频」那一趟：不重写不重发，就去这一单记下的那条对话把成果捞回来。
             没记下对话（老工程 / 那次没拿到地址）也照走 —— 链路会只看当前这一页，扫不到就照实说 */
          recover: !!byHand, chat: byHand ? (node.genChat || '') : '',
          /* 编组那一批（一键生成点下去的不止一张）：链路据此决定要不要一片一片把各自那条对话跳出来。
             单张点生成 = false → 页面就停在提交那一页，谁都不许去翻侧栏（他 13:19 那份的根） */
          batch: asGroup,
          /* 手工回传那一趟给 40 秒（原先 20 秒）：编组一次发 20 张时豆包左栏是虚拟列表，
             「一条条点开侧栏、拿正文认我们那条」一趟只能翻 8 条、两趟之间要隔 12 秒（别把你眼前
             那一页翻个不停），20 秒只够翻两趟 = 16 条 —— 第 17~20 张就永远找不到那条对话。
             认中一次就把真号记在这张卡上，往后再回传都不用翻了。 */
          waitMs: byHand ? (self.recoverMs || 40000) : undefined,
          /* 记下这一单落在豆包哪条对话上：开着页面时选中这张卡，就把页面跳到这条对话（#194）。
             只认带上对话 id 的地址（/chat/xxxx）—— 那种光秃秃的 /chat/ 是"新对话"的入口，
             拿它跳过去等于又开一条新对话（用户 2026-10-20 报的就是这个）。 */
          onChat: function (u) {
            /* 票据对不上 = 这一单已被打断/取代（用户又点了一下发）：结果丢掉，别把旧对话地址写进当前这一单 */
            if (!self.busyIds || self.busyIds[node.id] !== seq) return;
            u = String(u || '');
            /* 两家网页渠道的门牌不是一个形状：豆包是 `/chat/<号>`，Muse 是 `/thread/<uuid>`
               （他 2026-11-03 按 W 跳不到 Muse 那条对话，就是这一行只认豆包那一式）。
               ⚠ `/thread/new` 是"还没提交的那条空对话"，记下来等于什么都没记 —— 按 W 跳过去只会再开一条。 */
            if (/\/chat\/[^/?#]/.test(u) ||
              (/\/thread\/[^/?#]/.test(u) && !/\/thread\/new([/?#]|$)/i.test(u))) {
              /* 门牌也只往**活的那张卡**上记（同上面方案 B 那一条）：写到旧对象上 = 卡上压根没有门牌，
                 以后按 W 跳不过去、右键「回传图片」也找不到这条对话 —— 同一个根的第二种表现。 */
              var 卡c = 活卡();
              if (卡c) 卡c.genChat = u;
            }
          },
          /* 豆包那扇窗口一次只跑一单：这张卡前面排了几单，卡片上那句就改成「排队中」，看门狗也往后推 */
          onQueue: onQueue,
          /* 提示词已经送出去了（焦点不再需要）：① 把「打字位」让给下一单（混编组里豆包/Muse 共用一扇焦点页，
             不让就会把下一单的字挤丢）；② 该不该把为了这一枪临时搬进抽屉的那一扇收回原样，看 `交完该收` ——
             编组批量不收，#497 起 Muse 单发只要后面还排着要打字的单也不收。见 AC.Pool.mountForSubmit */
          onSubmitted: function () {
            放这一位();
            if (交完该收()) 交完收回();
          },
          /* 豆包那一步「确认」的档：'waitConfirm' = 它还在等他回那句「确认生成视频」，卡片上就写这一句;
             'quota' = 豆包回了一句"这次不给你出了"（额度用完那一类，#293）；
             'gen' / 空 = 已经提交（我们替他发的，或他自己点/回的），照旧写「正在生成中」；
             'noChat' = ③（#493）这一单在抓包里一次都没带回自己那条对话的返回（门牌认错了），
             卡片上那句要跟"正常在等"分开写 —— 这一单**照旧还在等**，只是多告知一次 */
          onStatus: function (st) {
            if (!self.busyIds || self.busyIds[node.id] !== seq) return;
            /* 'askFail'（#491）= 开着「自动发送」却没能把那句确认递上去。**卡片那行字要跟"正常在等"分开写**：
               一句「等待确认生成视频中」分不出"在等他动手"还是"我们没办成"，而那条 2.4 秒的气泡他盯不到。
               底下那颗仍旧是「取消等待」（两档停的是同一件事：这一单我们不等了）。 */
            if (st === 'askFail') {
              self.busyNote[node.id] = AC.ASK_FAIL;
              app.ui.toast('自动确认没递上去：那句「确认生成视频」我们没打上、也没提交，还停在豆包那一页（你也可以自己回它一句）', 1);
            } else if (st === 'noChat') {
              /* ③（#493）：这一档跟"正常在等"必须分得开 —— 卡片上那行字是主提示，那条气泡只是附带一句。
                 ⚠ 这一单**还在等**（预算、看门狗一个字没动）：说清楚"还在等它，回来就收"，
                    别让他以为这一单已经废了、当场去点那颗「取消等待」。文案只写状态词，细节全在现场。 */
              self.busyNote[node.id] = AC.NO_CHAT;
              app.ui.toast('这一单没找到自己的那条对话（还在等它，回来就收）', 1);
            } else {
              /* 'failed' = C（#504）：豆包自己回了一句「视频生成失败，生成额度未扣除」，
                 这一单不会再有结果 —— 卡片那行字要停在"豆包说这一单生成失败"，不许再写「正在生成中」骗他还在等。 */
              self.busyNote[node.id] = st === 'waitConfirm' ? AC.WAIT_CONFIRM
                : st === 'quota' ? AC.QUOTA_OUT : st === 'failed' ? AC.FAILED_OUT : '';
            }
            /* 状态一变就要重画那一排：「取消等待」那颗只在等确认这一档才露脸（见 paintBusy） */
            self.paintBusy();
            app.renderer.invalidate();
          },
          /* 分时收图（#199）：提示词送进豆包之后，那一页会一片一片轮着回到这条对话来看图。
             这张卡要是又点了一次发送（票据换了）或者看门狗放手了，就回话"不等了"，那片循环当场停 ——
             不然它会在后台一直轮这条对话，还把窗口从别的卡手上抢走。 */
          alive: function () { return !!(self.busyIds && self.busyIds[node.id] === seq); }
        }, function (name) { app.ui.toast(name + '…'); }); };
        /* 页没开出来就别交（见 waitPage）：那一句要点名是哪个账号、等了多久、那一扇停在哪个地址，
           不是继续往下撞成一句看不懂的「没找到网页窗口」。
           等到了才搬页：搬页要 0.26 秒那一拍（等焦点），排在"页还没开出来"那 25 秒前面就是白等。 */
        return self.waitPage(acc, function (话) {
          /* 审计⑦（G8）：票据对不上 = 这一单已被打断/取代（他又点了一次发送，或看门狗已经放手）。
             这一句「正在打开…那一页」是**旧单**在最长 25 秒里叫回来的话，写进表里就盖到新单卡片上：
             新单明明在出图，卡上却还写着"正在打开那一页"，`cancelWait` 那句文案和那颗钮的名字跟着错。
             隔壁 onChat / onStatus / 结果回写都先比了号，唯独这一句漏了。 */
          if (!self.busyIds || self.busyIds[node.id] !== seq) return;
          self.busyNote[node.id] = 话; self.paintBusy(); app.renderer.invalidate();
        }).then(function (坏) {
          if (坏) return 坏;
          if (byHand || !AC.Pool || !AC.Pool.mountForSubmit) return 交出去();
          /* 搬页 + 打字这一段排队：谁拿到「打字位」谁先交字，交完（onSubmitted）才轮到下一张。
             等结果不占位 —— 所以"分别提交、谁先好谁先回"的并行收图照旧。 */
          return self.拿打字位().then(function (放) {
            放打字 = 放;
            return AC.Pool.mountForSubmit(acc.id);
          }).then(function (r) {
            搬 = r || 搬;
            return 交出去();
          }).then(function (res) {
            /* 收完这一单要不要把那扇页收回：见上面 `交完该收` ——
               编组那一整批不收（后面几张还要在同一个抽屉里提交/切回来看结果，整批跑完页留在那儿给他看，
               他要收自己关抽屉）；#497 起 **Muse 单发也不收**，只要队列里还有别的 Muse 单排着等打字。
               ⚠ 这里判的必须是 `asGroup`（是不是编组那一批），`g` 是 defGen 那份生成设置、根本没有 batch 这一格 ——
               旧写法恒为 undefined，编组里先收完的那张会把后面还在打字的页挪回屏幕外。 */
            放这一位();
            if (交完该收()) 交完收回();
            return res;
          }, function (e) { 放这一位(); if (交完该收()) 交完收回(); throw e; });
        });
      }).then(done, function (e) { done({ ok: false, error: String((e && e.message) || e) }); });
      return;
    }
    /* 文本这一单：接口那条把连进来的图**一起发过去**（#295 用法二"反推"）。
       视频发的是它的首帧小图档（接口不收视频，发首帧是唯一说得通的带法）；首帧还没取出来就照实说没带上。 */
    if (g.kind === 'text') {
      var vis = { imgs: [], 没带上: [] };
      Promise.resolve().then(function () { return self.visionFor(false, 这一单的参考); }).then(function (v) {
        vis = v;
        return AC.ai.generateText(acc, prompt, g, onQueue, vis.imgs);
      }).then(function (r) {
        clearTimeout(wd);
        /* 票据对不上 = 这一单已经被打断：结果丢掉，别写脏 */
        if (!self.busyIds || self.busyIds[node.id] !== seq) return;
        delete self.busyIds[node.id];
        if (self.busyAt) delete self.busyAt[node.id];
        if (self.busyAhead) delete self.busyAhead[node.id];
        if (self.busyNote) delete self.busyNote[node.id];
        self.paintBusy();
        if (!r || !r.ok) {
          AC.dumpDiag('文本生成失败现场.json', {
            at: new Date().toISOString(), error: (r && r.error) || '未知错误',
            raw: (r && r.raw) || null, 面板选的: { 模型: g.model, 账号: acc && acc.name },
            /* 反推这一单最容易"模型压根没看见图"：带出去几张、哪几张没带上，必须写在现场里 */
            连进来的图: { 带上: vis.imgs.length, 没带上: vis.没带上 },
            实际发的: (r && r.sent) || null });
          app.ui.toast('生成失败：' + ((r && r.error) || '未知错误') +
            '（现场已放进你的「下载」文件夹：文本生成失败现场.json，发我）', 1);
          return;
        }
        app.cmd.setProp([node.id], 'text', r.text);
        /* 有没带上的图就点名：那种"反推出来跟图没关系"的结果，根因都在这里（不拦这一单，但要说清缺什么） */
        app.ui.toast('文本已经写进这张卡' + (vis.没带上.length
          ? '（这次有图没带上：' + vis.没带上.join('、') + '）' : ''));
        AC.chime();      /* 文本这条分支不走 done()，提示音在这儿补一声 */
        self.paintChips();
        app.renderer.invalidate();
        app.storage.autosave();
      }, function (e) {
        clearTimeout(wd);
        delete self.busyIds[node.id];
        if (self.busyAt) delete self.busyAt[node.id];
        if (self.busyAhead) delete self.busyAhead[node.id];
        if (self.busyNote) delete self.busyNote[node.id];
        self.paintBusy();
        app.ui.toast('生成失败：' + ((e && e.message) || e), 1);
      });
      return;
    }
    app.ui.toast('正在用「' + acc.name + '」生成…');
    if (g.kind === 'video') {
      var visV = { imgs: [], 没带上: [], 视频没带: [] };
      Promise.resolve().then(function () { return self.visionFor(true, 这一单的参考); }).then(function (v) {
        if (v) visV = v;
        /* 少带了要在**扣费那一枪之前**说：他要的就是"用图钉住人物 / 场景 / 物品"，
           悄悄少一张 = 出一段不是他要的东西，还花一次钱。什么都不缺就不响（他定的：只有"事情没发生"才弹）。 */
        var 缺 = [];
        if (visV.没带上.length) 缺.push('读不出字节：' + visV.没带上.join('、'));
        if (visV.视频没带.length) 缺.push('连着的视频卡这一版还不带：' + visV.视频没带.join('、'));
        if (visV.imgs.length > AC.ai.REF_MAX) {
          缺.push('一共 ' + visV.imgs.length + ' 张、这一家最多收 ' + AC.ai.REF_MAX + ' 张，后 ' +
            (visV.imgs.length - AC.ai.REF_MAX) + ' 张没带');
        }
        if (缺.length) {
          app.ui.toast('参考图：' + Math.min(visV.imgs.length, AC.ai.REF_MAX) + ' 张进请求；' + 缺.join('；'), 1);
        }
        return AC.ai.generateVideo(acc, prompt, g, function (st, sec) {
          app.ui.toast('方舟视频任务：' + st + (sec ? '（已等 ' + sec + ' 秒）' : ''));
        }, onQueue, visV.imgs);
      }).then(done, function (e) { done({ ok: false, error: String((e && e.message) || e) }); });
      return;
    }
    /* 接口渠道也照豆包那一条报排队位次：并发闸（AC.ai 里那一串）把这张卡排在第几位交回卡片上。
       ⚠ #498：图片这一支以前**根本不读参考图** —— 挂着的图被静默丢掉，发出去的是纯文生图，
       接口照样回 200、卡片照样变绿，只能靠肉眼看"人物不对"才发现。现在照文本/视频那一支的规矩：
       先把连进来的图读成字节 → 交给 `AC.ai.generate` 的第 5 个参数。
       没挂图时 `imgs` 是空数组，`AC.ai.body()` 走的是原来那条一字不变的路（纯文生图完全不受影响）。 */
    var visI = { imgs: [], 没带上: [], 视频没带: [] };
    Promise.resolve().then(function () { return self.visionFor(false, 这一单的参考); }).then(function (v) {
      if (v) visI = v;
      /* 少带要在**扣费那一枪之前**说（跟视频那一条同一句口径，`3101` 那段）：他要的就是用图钉住
         人物/场景/物品，悄悄少一张 = 出的不是他要的东西，还花一次钱。什么都不缺就不响（他定的）。 */
      var 缺 = [];
      if (visI.没带上.length) 缺.push('读不出字节：' + visI.没带上.join('、'));
      if (visI.视频没带.length) 缺.push('连着的视频卡这一版还不带：' + visI.视频没带.join('、'));
      if (visI.imgs.length > AC.ai.REF_MAX) {
        缺.push('一共 ' + visI.imgs.length + ' 张、这一家最多收 ' + AC.ai.REF_MAX +
          ' 张，后 ' + (visI.imgs.length - AC.ai.REF_MAX) + ' 张没带');
      }
      if (缺.length) {
        app.ui.toast('参考图：' + Math.min(visI.imgs.length, AC.ai.REF_MAX) + ' 张进请求；' + 缺.join('；'), 1);
      }
      return AC.ai.generate(acc, prompt, g, onQueue, visI.imgs);
    }).then(done, function (e) { done({ ok: false, error: String((e && e.message) || e) }); });
  };

  /** 下拉浮层。options 三种写法：
        ['字符串', …]                                    普通一行
        [{ name, desc, tag, up, vip }, …]                模型卡片：名字 + 角标 + 一行说明，选中打勾
        [{ title, items: [{ name, label, w, h }] }, …]   分组方格：比例 + 数量两栏，选完不关层
      current 给一个值、一个数组（分组时一次标亮多个）、或一个谓词 function (name, 整条)。 */
  /** 弹层通用渲染。`全露` = 这一份清单一条都不许被折进滚动里（豆包/Muse 那几张写死的卡，
      用户 2026-11-15 点名"5 条都展示出来"）；接口那侧不传，走下面 #494 那档"露 4 条 + 层内滚"。 */
  GenPanel.prototype.openPop = function (anchor, options, cb, current, 全露) {
    var self = this;
    if (this.pop) this.pop.remove();
    var pop = document.createElement('div');
    var grouped = !!(options[0] && options[0].items);
    var flat = grouped ? [].concat.apply([], options.map(function (s) { return s.items || []; })) : options;
    var tiles = flat.some(function (o) { return o && (o.w || o.auto); });
    var isOn = function (name, it) {
      /* current 给函数时把整条一起递进去：可以是"懒取当前值"（返回一个值或数组，比例那一栏就这么用），
         也可以是一条谓词（返回真假）—— 模型那一栏用它，因为同一个 ID 可能住在两家里，光比名字会两条都打勾 */
      var c = typeof current === 'function' ? current(name, it) : current;
      if (typeof c === 'boolean') return c;
      return Array.isArray(c) ? c.indexOf(name) >= 0 : name === c;
    };
    var rows = [];
    /* 分组弹层选完不关层，亮框得跟着挪；不刷新的话会一直停在点之前的那格上 */
    var refreshOn = function () {
      rows.forEach(function (r) { r.el.classList.toggle('on', isOn(r.name, r.it)); });
    };
    pop.className = 'gp-pop' + (tiles ? ' grid'
      : (grouped || flat.some(function (o) { return typeof o !== 'string'; })) ? ' rich' : '');

    function tile(it) {
      var d = document.createElement('div');
      d.className = 'mi mtile' + (it.w && it.h ? '' : ' mnum') + (isOn(it.name, it) ? ' on' : '');
      if (it.w && it.h) {
        /* 形状框按比例画，一眼看得出是横档还是竖档；「自适应」也留一圈，跟其它格子排齐 */
        var box = document.createElement('i');
        box.className = 'mt-box' + (it.auto ? ' auto' : '');
        var k = (it.auto ? 18 : 22) / Math.max(it.w, it.h);
        box.style.width = Math.max(10, Math.round(it.w * k)) + 'px';
        box.style.height = Math.max(10, Math.round(it.h * k)) + 'px';
        d.appendChild(box);
      }
      var lb = document.createElement('span');
      lb.className = 'mt-lb';
      lb.textContent = it.label || it.name;
      d.appendChild(lb);
      return d;
    }

    function card(it) {
      var d = document.createElement('div');
      d.className = 'mi' + (it.desc || it.tag || it.up || it.vip ? ' mcard' : '') +
        (it.vip ? ' dis' : '') + (isOn(it.name, it) ? ' on' : '');
      var top = document.createElement('span');
      top.className = 'mc-top';
      var nm = document.createElement('span');
      nm.className = 'mc-name';
      nm.textContent = it.name;
      top.appendChild(nm);
      if (it.tag) {
        var tg = document.createElement('span');
        tg.className = 'mc-tag';
        tg.textContent = it.tag;
        top.appendChild(tg);
      }
      if (it.up) {
        var up = document.createElement('span');
        up.className = 'mc-up';
        up.textContent = '✦ ' + it.up;
        top.appendChild(up);
      }
      if (it.vip) {
        var vip = document.createElement('span');
        vip.className = 'mc-vip';
        vip.textContent = '💎 仅会员可用 ›';
        top.appendChild(vip);
      }
      if (isOn(it.name, it)) {
        var ck = document.createElement('i');
        ck.className = 'mc-check';
        ck.textContent = '✓';
        top.appendChild(ck);
      }
      d.appendChild(top);
      if (it.desc) {
        var ds = document.createElement('span');
        ds.className = 'mc-desc';
        ds.textContent = it.desc;
        d.appendChild(ds);
      }
      return d;
    }

    function row(o) {
      var it = typeof o === 'string' ? { name: o } : o;
      var d = tiles ? tile(it) : card(it);
      rows.push({ el: d, name: it.name, it: it });
      d.onclick = function () {
        /* 会员档不是"我们做不了"，是豆包那侧就锁着：不关掉浮层，让用户接着挑别的 */
        if (it.vip) { self.app.ui.toast(it.name + ' 在豆包那边标了「仅会员可用」，这里选不了', 1); return; }
        cb(it.name, it);
        if (grouped) refreshOn();
        else { pop.remove(); self.pop = null; }
      };
      return d;
    }

    /* 时长那一栏：一条滑杆 + 右边「数字 S」带上下箭头的小方框（照你截图那样）。
       拖动过程中只改值、不记撤销点，松手算一次 —— 不然拖一下 2→15 会往历史里塞十几条 */
    function durRow(cfg, titleEl) {
      var base = titleEl.textContent;
      var box = document.createElement('div');
      box.className = 'gp-dur';
      var rng = document.createElement('input');
      rng.type = 'range'; rng.className = 'gp-dur-r';
      rng.min = cfg.min; rng.max = cfg.max; rng.step = 1; rng.value = cfg.value;
      var num = document.createElement('input');
      num.type = 'number'; num.className = 'gp-dur-n';
      num.min = cfg.min; num.max = cfg.max; num.step = 1; num.value = cfg.value;
      var su = document.createElement('i');
      su.textContent = 'S';
      var st = document.createElement('span');
      st.className = 'gp-dur-step';
      var up = document.createElement('button'), dn = document.createElement('button');
      up.type = dn.type = 'button';
      /* 箭头用 CSS 边框画（▴▾ 那种字符在不同字体下粗细、大小都不稳，跟截图对不上） */
      up.appendChild(document.createElement('i'));
      dn.appendChild(document.createElement('i'));
      up.title = '加 1 秒'; dn.title = '减 1 秒';
      st.appendChild(up); st.appendChild(dn);
      var holder = document.createElement('span');
      holder.className = 'gp-dur-box';
      holder.appendChild(num); holder.appendChild(su); holder.appendChild(st);
      box.appendChild(rng); box.appendChild(holder);

      var pushed = false;
      function paint(v) {
        rng.value = v; num.value = v;
        /* 到顶就灰掉「加」，到底就灰掉「减」：能点的地方不该骗人 */
        up.disabled = v >= cfg.max;
        dn.disabled = v <= cfg.min;
        titleEl.textContent = base + ' ' + v + 'S';
      }
      function set(v, end) {
        v = Math.round(+v);
        if (!(v >= cfg.min && v <= cfg.max)) v = AC.clamp(v || cfg.min, cfg.min, cfg.max);
        if (!pushed) { cfg.onStart(); pushed = true; }
        paint(v);
        cfg.onPick(v);
        if (end) pushed = false;
      }
      rng.oninput = function () { set(rng.value, false); };
      rng.onchange = function () { set(rng.value, true); };
      num.onchange = function () { set(num.value, true); };
      up.onclick = function () { set(+rng.value + 1, true); };
      dn.onclick = function () { set(+rng.value - 1, true); };
      paint(cfg.value);
      return box;
    }

    if (grouped) {
      options.forEach(function (sec) {
        var wrap = document.createElement('div');
        wrap.className = 'gp-sec';
        var t = document.createElement('div');
        t.className = 'gp-sec-t';
        t.textContent = sec.title;
        wrap.appendChild(t);
        if (sec.dur) {
          wrap.appendChild(durRow(sec.dur, t));
          if (sec.note) {
            var dn = document.createElement('div');
            dn.className = 'gp-sec-note';
            dn.textContent = sec.note;
            wrap.appendChild(dn);
          }
          pop.appendChild(wrap);
          return;
        }
        var line = document.createElement('div');
        line.className = 'gp-sec-row';
        if (sec.items && sec.items.length) {
          sec.items.forEach(function (o) { line.appendChild(row(o)); });
          wrap.appendChild(line);
        }
        /* 没格子可挑的一栏（认不出模型家族时的「分辨率」）：留一行灰字说明为什么这栏是空的，
           别让人以为这一栏坏了 */
        if (sec.note) {
          var nt = document.createElement('div');
          nt.className = 'gp-sec-note';
          nt.textContent = sec.note;
          wrap.appendChild(nt);
        }
        pop.appendChild(wrap);
      });
    } else {
      options.forEach(function (o) { pop.appendChild(row(o)); });
    }
    this.el.appendChild(pop);
    this.pop = pop;
    /* 「API生成」的模型那一列现在有 8+ 条（列的就是设置 · 图片/视频模型那两页），这个弹层以前**没有高度上限**：
       条数一多就往上顶出面板，最上面那条被裁掉一半（他 11-13 那张截图）。样式跟豆包那款本来就是同一个组件
       （.gp-pop + .mi/.mcard），这里只把高度钉成**固定露 4 条**，超出在层内滚；
       条数 ≤4 的（渠道那三项）一个字都不动，也不出滚动条。
       ⚠ #501 起多一个口子：调用点传了 `全露` 的（豆包/Muse 那几张写死的卡，图片 5 条 / 视频 4 条，
       本来就是给人一眼挑完的）**不钉这一档**，几条都摊开 —— 用户 2026-11-15 要的就是"5 条都展示出来"。
       接口那侧不传这一格，清单能有多长就多长，照旧露 4 条滚。
       ⚠ 行高从第一行实测，不写死像素 —— 以后改字号/内边距不会把这里带歪。
       ⚠ 只做内联样式，不碰 styles/app.css：那份 CSS 不在出包的 26 份运行层里，动它就得重打安装包、客户重新拿包。 */
    if (!全露 && !grouped && !tiles && rows.length > 4) {
      var 首行 = rows[0].el, 次行 = rows[1] ? rows[1].el : null;
      var 行高 = 次行 ? (次行.offsetTop - 首行.offsetTop) : (首行.offsetHeight + 2);
      var cs = window.getComputedStyle ? window.getComputedStyle(pop) : null;
      var 内边 = cs ? (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0) : 8;
      if (行高 > 0) {
        pop.style.maxHeight = Math.round(行高 * 4 + 内边) + 'px';
        pop.style.overflowY = 'auto';
        /* ⚠ 这里**不许**写 scrollbar-width / scrollbar-color：那两行会让 Chromium 放弃
           `styles/app.css` 里那三条全局 `::-webkit-scrollbar`（9px 宽、滑块 #3a3a45、圆角 9px、透明轨道），
           于是这一层的滚动条跟提示词框那颗长得不一样（他 11-14 圈出来点的就是这件事）。
           全局规则本来就作用在任何会滚的元素上，弹层什么都不写才是对的 —— 也正好避开"改 CSS 要重打包"。 */
        /* 打开时把选中的那条滚到中间：清单长的时候别一进来停在空白处，也别说"当前选的看不见" */
        var 亮行 = pop.querySelector('.mi.on');
        if (亮行) pop.scrollTop = Math.max(0, 亮行.offsetTop - (pop.clientHeight - 亮行.offsetHeight) / 2);
      }
    }
    var ar = anchor.getBoundingClientRect(), er = this.el.getBoundingClientRect();
    pop.style.maxWidth = Math.min(360, window.innerWidth - 24) + 'px';
    pop.style.left = Math.max(8, ar.left - er.left) + 'px';
    /* 朝下开（跟参考图一致）；只有下面放不下、快贴到屏幕底时才翻到上面去 */
    if (window.innerHeight - ar.bottom > pop.getBoundingClientRect().height + 16) {
      pop.style.top = (ar.bottom - er.top + 6) + 'px';
      pop.style.bottom = 'auto';
    } else {
      pop.style.bottom = (er.bottom - ar.top + 6) + 'px';
      pop.style.top = 'auto';
    }
    var pr = pop.getBoundingClientRect();
    if (pr.right > window.innerWidth - 8) {
      pop.style.left = Math.max(8, parseFloat(pop.style.left) - (pr.right - window.innerWidth + 8)) + 'px';
    }
    this.armClose(pop);
  };

  /** 点外面就收掉这一层。挂 pointerdown 的捕获阶段、并且"点在自己里面"时先返回：
      先把自己从文档里摘掉的话，浏览器算 click 目标时那一行已经不在 DOM 里，onclick 压根不触发
      —— 表现就是"下拉里点了模型没反应、上面文字不变"。`=== pop` 那一下是防着后开的层把先开的顶掉。 */
  GenPanel.prototype.armClose = function (pop) {
    var self = this;
    setTimeout(function () {
      var h = function (ev) {
        if (self.pop === pop && ev.target && pop.contains(ev.target)) return;
        if (self.pop === pop) { pop.remove(); self.pop = null; self._mt = null; }
        window.removeEventListener('pointerdown', h, true);
      };
      window.addEventListener('pointerdown', h, true);
    }, 0);
  };

  /* ------------------------------------------------------------------ */
  /* 提示词里打 @ 弹出的「素材引用」弹层（用户 2026-10-23 两张截图）        */
  /* ------------------------------------------------------------------ */

  /** 一次最多列出这么多张：画布上可能挂着上千张卡，全铺成 DOM 行会把这一层撑爆、
      开一次卡好几秒（性能是第一优先级）。剩下的说一句"输入名字筛一下"就够了。 */
  var MENTION_MAX = 60;

  var MENTION_CATS = [
    { k: 'image', label: '图片', icon: 'image', one: '图片' },
    { k: 'video', label: '视频', icon: 'video', one: '视频' },
    { k: 'text', label: '文本', icon: 'note', one: '写过字的文本' }
  ];

  /** 只有图片 / 视频节点的提示词参与（用户点名这两个）；文本节点那块照旧不打 @ 层 */
  GenPanel.prototype.canMention = function () {
    var n = this.node();
    return !!(n && (n.type === 'image' || n.type === 'video'));
  };

  /** 能当素材的卡片：判据跟参考图那一排同一条（图片/视频要有字节、文本要写过字，
      不含自己、不含锁住和藏起来的）。编组框不在三格里 —— 它走连线那一根，一根顶三张。 */
  GenPanel.prototype.mentionSources = function () {
    var node = this.node(), out = { image: [], video: [], text: [] };
    if (!node) return out;
    this.app.doc.nodes.forEach(function (n) {
      if (n.id === node.id || n.hidden || n.locked) return;
      if (n.type === 'image' && n.src) out.image.push(n);
      else if (n.type === 'video' && n.src) out.video.push(n);
      else if (n.type === 'text' && String(n.text || '').trim()) out.text.push(n);
    });
    return out;
  };

  /** 搜索词比对：名字为主，文本卡片再带上它写的那几句话；两边空白都抹掉再比，
      所以搜「陆伯山」能命中「陆伯山 - 旧布衣夹克」这种带空格的 */
  function mentionHit(n, q) {
    if (!q) return true;
    var hay = String(n.name || '') + (n.type === 'text' ? String(n.text || '') : '');
    return hay.replace(/\s+/g, '').indexOf(q) >= 0;
  }

  /** 光标落在屏幕哪儿：textarea 自己给不出坐标，所以照它的排版临时铺一层一样的字量出来。
      只在按 @ 那一下算一次，不进每帧。 */
  GenPanel.prototype.caretPoint = function (pos) {
    var ta = this.input, cs = getComputedStyle(ta);
    var d = document.createElement('div');
    d.style.cssText = 'position:fixed;left:-9999px;top:0;visibility:hidden;white-space:pre-wrap;' +
      'word-break:break-word;width:' + ta.clientWidth + 'px;font-family:' + cs.fontFamily +
      ';font-size:' + cs.fontSize + ';line-height:' + cs.lineHeight +
      ';letter-spacing:' + cs.letterSpacing + ';font-weight:' + cs.fontWeight;
    d.textContent = ta.value.slice(0, pos);
    var s = document.createElement('span');
    s.textContent = '\u200b';
    d.appendChild(s);
    document.body.appendChild(d);
    var dr = d.getBoundingClientRect(), r = s.getBoundingClientRect();
    var lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.6;
    d.remove();
    /* ⚠ 那层是停在 left:-9999px 上量字的，所以偏移要拿**它自己**的矩形来减 ——
       减输入框的矩形会把 -9999 一起算进去，光标看着就跑到屏幕外面（弹层整个飞左） */
    return {
      x: r.left - dr.left,
      top: r.top - dr.top - ta.scrollTop,
      bottom: r.top - dr.top - ta.scrollTop + (r.height || lh)
    };
  };

  /** 按 @ 弹出的那一层：左边「搜索 + 图片/视频/文本」三行，滑到哪一行，右边就开出那一类的卡片。
      子菜单是这一层的**孩子**（CSS 摆到右边去）：这样"点外面就收"那一条判据把它一起算进
      "里面"，点卡片不会先把整层摘掉。 */
  GenPanel.prototype.openMention = function (at) {
    var self = this, ta = this.input;
    if (!this.canMention() || at < 0 || String(ta.value).charAt(at) !== '@') return;
    this.closeMention();
    /* 有别层开着（模型/比例那几颗下拉）也一并摘掉：一屏只留一层，别留一张没人管的旧皮 */
    if (this.pop) { this.pop.remove(); this.pop = null; }
    var pop = document.createElement('div');
    pop.className = 'gp-mpop';
    var box = document.createElement('div');
    box.className = 'mp-search';
    box.innerHTML = AC.iconSvg('search');
    var sIn = document.createElement('input');
    sIn.type = 'text';
    sIn.placeholder = '搜索当前画布素材';
    sIn.addEventListener('input', function () { self.paintMentionSub(); });
    sIn.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Escape') { self.closeMention(); ta.focus(); }
    });
    box.appendChild(sIn);
    pop.appendChild(box);
    var cap = document.createElement('div');
    cap.className = 'mp-cap';
    cap.textContent = '素材引用';
    pop.appendChild(cap);
    var cats = MENTION_CATS.map(function (c) {
      var r = document.createElement('div');
      r.className = 'mp-cat';
      r.innerHTML = AC.iconSvg(c.icon) + '<span class="lb">' + c.label + '</span><em></em>';
      r.addEventListener('mouseenter', function () { self.mentionCat(c.k); });
      r.addEventListener('click', function () { self.mentionCat(c.k); });
      pop.appendChild(r);
      return { k: c.k, el: r, one: c.one };
    });
    var sub = document.createElement('div');
    sub.className = 'mp-sub';
    pop.appendChild(sub);
    this._mt = { at: at, typed: '', cat: '', cats: cats, pop: pop, sub: sub, search: sIn };
    /* 挂在面板的爹（#chrome）身上，不挂 #genpanel：展开成大编辑窗时那扇是 overflow:hidden 的，
       挂在里面会被整块裁掉 */
    this.el.parentNode.appendChild(pop);
    this.pop = pop;
    this.placeMention();
    this.mentionCat('image');
    this.armClose(pop);
  };

  /** 贴着光标那一行的下面开；右边塞不下子菜单就整块往左挪、再不行把子菜单翻到左边；
      下面放不下就翻到光标那一行上面。
      ⚠ 一律在**页面坐标**里算完再换成宿主（#chrome）坐标：#chrome 自己让开了顶栏和左右两栏，
      拿它的相对坐标直接比 innerWidth / innerHeight 会偏掉一整栏（量出来就是弹层跑到屏幕外面）。 */
  GenPanel.prototype.placeMention = function () {
    var m = this._mt;
    if (!m) return;
    var ta = this.input, pop = m.pop, host = this.el.parentNode;
    var pt = this.caretPoint(m.at);
    var tr = ta.getBoundingClientRect(), hr = host.getBoundingClientRect();
    var pw = pop.offsetWidth || 250, ph = pop.offsetHeight || 250, sw = 262, gap = 8;
    var W = window.innerWidth, H = window.innerHeight;
    var x = tr.left + pt.x;
    if (x + pw + gap + sw > W - 8) x = W - 8 - pw - gap - sw;        /* 整块（主栏 + 右边子菜单）先往左挪 */
    if (x < 8) {
      /* 连窗口左沿都不够了（窗口比这一整块还窄）：把子菜单翻到主栏左边，主栏贴着光标 */
      x = Math.min(Math.max(x, 8), W - 8 - pw);
      m.sub.classList.add('flip');
      x = Math.max(x, 8 + gap + sw);
    } else m.sub.classList.remove('flip');
    pop.style.left = Math.round(x - hr.left) + 'px';
    var y = tr.top + pt.bottom + 6;
    if (y + ph > H - 8) y = Math.max(8, tr.top + pt.top - ph - 6);   /* 朝上开 */
    pop.style.top = Math.round(y - hr.top) + 'px';
  };

  GenPanel.prototype.mentionCat = function (kind) {
    var m = this._mt;
    if (!m) return;
    m.cat = kind;
    m.cats.forEach(function (c) { c.el.classList.toggle('on', c.k === kind); });
    this.paintMentionSub();
  };

  GenPanel.prototype.paintMentionSub = function () {
    var m = this._mt, self = this;
    if (!m) return;
    var q = String(m.search.value || '').replace(/\s+/g, '');
    var all = this.mentionSources(), hit = {};
    MENTION_CATS.forEach(function (c) {
      hit[c.k] = (all[c.k] || []).filter(function (n) { return mentionHit(n, q); });
    });
    /* 搜完这一类一张都不剩：那一行灰掉，点进去只会看见一句空话 */
    m.cats.forEach(function (c) { c.el.classList.toggle('dis', !hit[c.k].length); });
    var list = hit[m.cat] || [];
    m.sub.innerHTML = '';
    if (!list.length) {
      var none = document.createElement('div');
      none.className = 'mp-none';
      var one = (m.cats.filter(function (c) { return c.k === m.cat; })[0] || { one: '素材' }).one;
      none.textContent = (q ? '没有名字带「' + m.search.value + '」的' : '画布上还没有') + one;
      m.sub.appendChild(none);
      return;
    }
    list.slice(0, MENTION_MAX).forEach(function (n) { m.sub.appendChild(self.mentionItem(n)); });
    if (list.length > MENTION_MAX) {
      var more = document.createElement('div');
      more.className = 'mp-none';
      more.textContent = '这里先列 ' + MENTION_MAX + ' 张，还有 ' + (list.length - MENTION_MAX) +
        ' 张：输入名字筛一下';
      m.sub.appendChild(more);
    }
  };

  /** 一行卡片：封面 + 名字。图片挂小图档（不是 2K 原图）、视频挂一个不播的 <video> 看首帧、
      文本给那颗四道横杠的图标 —— 跟参考图那一排完全同一套，两处别各画各的 */
  GenPanel.prototype.mentionItem = function (n) {
    var self = this;
    var row = document.createElement('div');
    row.className = 'mp-it';
    var th = document.createElement('div');
    th.className = 'mp-th';
    if (n.type === 'text') {
      th.innerHTML = AC.iconSvg('txref');
      th.title = String(n.text || '').trim();
    } else {
      var isVid = n.type === 'video';
      var el = document.createElement(isVid ? 'video' : 'img');
      if (isVid) {
        el.muted = true; el.playsInline = true; el.preload = 'metadata';
        el.addEventListener('loadedmetadata', function () {
          try { el.currentTime = 0.1; } catch (e) { void e; }
        });
      } else el.alt = '';
      var addr = refAddr(n);
      if (addr) el.src = addr;
      th.appendChild(el);
    }
    var nm = document.createElement('span');
    nm.className = 'mp-nm';
    nm.textContent = n.name;
    nm.title = n.name;
    row.appendChild(th);
    row.appendChild(nm);
    row.addEventListener('click', function () { self.pickMention(n); });
    return row;
  };

  /** 挑中一张：@ 后面那几个字换成 @[名字]，那张卡连到这张卡上（素材 → 这张），
      提示词里补一条【参考图N】，参考图那一排立刻多一张缩略图。
      连线记成 via:'at'（跟「匹配素材」按名字连的那种分开记，见 isAtVia）：✕ 掉、删节点、
      删掉那句 @名字 都会把参考图一起带走，而且断开这根线时提示词里 `@[名字]【参考XN】`
      整段一起删 —— 匹配素材连的那根只删标识，不留第二份名单。 */
  GenPanel.prototype.pickMention = function (n) {
    var app = this.app, m = this._mt, ta = this.input;
    var node = this.node();
    if (!node || !m) return;
    var v = ta.value, span = '@' + m.typed;
    /* 那个 @（和他跟着打的那几个字）还在原地就整段换掉；他已经跑到别处去编辑了就插在光标那儿 */
    var from = v.slice(m.at, m.at + span.length) === span ? m.at : ta.selectionStart;
    var to = from === m.at ? m.at + span.length : from;
    var ins = '@[' + n.name + ']';
    app.history.push();
    ta.setRangeText(ins, from, to, 'end');
    /* 这个名字登记成"引用"，不参与给这张卡起名（见 syncName 那段） */
    if (!node.refMentions) node.refMentions = [];
    if (node.refMentions.indexOf(n.name) < 0) node.refMentions.push(n.name);
    /* 那张卡连过来当参考图：还没连就补一根，已经手拖过一根就把那根**改记成 @ 挑的**。
       记成 'at'（用户 2026-10-23 点名要分的情况）：① 断开这根线时提示词里那一整段跟着删，
       不像匹配素材那种只删标识；② 它**不点亮**「匹配素材」那颗灯 —— 那颗灯只认按名字匹配来的线 */
    var ed = app.doc.edges.filter(function (e2) { return e2.from === n.id && e2.to === node.id; })[0];
    if (!ed) app.doc.addEdge(app.doc.makeEdge(n.id, node.id, { via: 'at' }));
    else if (ed.via !== 'at') ed.via = 'at';
    this.paintCount();
    this.syncPrompt();
    this.renumberMarks();          /* 序号要等线连完再算（refCards 读的就是那些线） */
    /* 光标停在标识**后面**：renumberMarks 走的是 keepCaret，按"两头一样的字数"换算会把光标
       留在 @[名字] 和【参考图N】中间 —— 那样接着打字会把字塞进标识前面，看着像标识坏了 */
    var cp = ta.value.indexOf(ins, from);
    cp = cp < 0 ? ta.selectionStart : cp + ins.length;
    var mk = /^【参考(?:图|视频|文本)\d+】/.exec(ta.value.slice(cp));
    ta.setSelectionRange(cp + (mk ? mk[0].length : 0), cp + (mk ? mk[0].length : 0));
    this.paintRefs();
    this.paintHeight();
    app.renderer.invalidate();
    app_touch(app);
    this.closeMention();
    ta.focus();
    /* 名字里有 @ 认不出的符号（空格、括号、中文标点）就标不出【参考图N】：
       线是接上了，但这一条得说清楚，别让他以为按了没反应 */
    if (matchMentions(app, ta.value, node.id).hit.indexOf(n.id) < 0) {
      app.ui.toast('「' + n.name + '」已经连过来当参考图了，但这个名字里有 @ 认不出的符号' +
        '（空格、括号、中文标点），提示词里标不出【参考图N】：把名字改短一点再 @ 一次', 1);
    }
  };

  /* mention 打到这些字符就算说完了（跟 MENTION_RE 的终止符同一套）—— @ 那一层也该跟着收，
     不然他写完「@[陆伯山]，」那层还杵在屏幕上筛出一个空列表 */
  var MENTION_END = /[\s\]，。、；：！？》」』】）】"'()（）[]/;

  /** 弹层开着的时候他又打了几个字：那几个字就是筛选词；@ 被删了、光标跑到 @ 前面、
      或者 mention 已经打到头（空格、标点）→ 收起这层，别挡着画面 */
  GenPanel.prototype.trackMention = function () {
    var m = this._mt, ta = this.input;
    if (!m) return;
    var caret = ta.selectionStart, typed = ta.value.slice(m.at + 1, caret);
    if (!this.pop || caret < m.at || ta.value.charAt(m.at) !== '@' || MENTION_END.test(typed)) {
      this.closeMention();
      return;
    }
    m.typed = typed;
    m.search.value = typed;
    this.paintMentionSub();
  };

  GenPanel.prototype.closeMention = function () {
    var m = this._mt;
    if (!m) return;
    this._mt = null;
    this._mtArm = false;
    if (m.pop && m.pop.parentNode) m.pop.remove();
    if (this.pop === m.pop) this.pop = null;
  };

  /* ------------------------------------------------------------------ */
  /* 标题旁的铅笔：就地改节点名                                           */
  /* ------------------------------------------------------------------ */

  function Renamer(app) {
    this.app = app;
    this.el = document.createElement('input');
    this.el.id = 'renameBox';
    this.el.type = 'text';
    this.el.style.display = 'none';
    document.getElementById('chrome').appendChild(this.el);
    this.id = null;
    var self = this;
    this.el.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    this.el.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); self.commit(e.key !== 'Escape'); }
    });
    this.el.addEventListener('blur', function () { self.commit(true); });
  }

  /** 就地改名：输入框正好盖在名字那几个字上（参考截图：选中蓝 #0236a0、字是白的，
      类型图标和铅笔这一帧都不画 —— 由渲染器读 opts.nameEditing 让开），不是另起一个白框 */
  Renamer.prototype.begin = function (node) {
    var app = this.app;
    if (!node || !node.name) return;
    this.id = node.id;
    this.before = node.name;
    var cam = app.camera;
    var info = AC.labelRect(app.measureCtx, node);
    var t = info.text || info, f = info.font;
    this.el.style.display = 'block';
    this.el.value = node.name;
    this.el.style.left = Math.round((t.x - cam.x) * cam.scale) + 'px';
    /* 往下挪 0.08 个字高：input 是按行高居中的，画布那句是按基线画的，不补会差一小截 */
    this.el.style.top = Math.round((info.y + f * 0.08 - cam.y) * cam.scale) + 'px';
    this.el.style.width = Math.max(48, Math.round(t.w * cam.scale + 6)) + 'px';
    this.el.style.height = Math.max(18, Math.round(info.h * cam.scale)) + 'px';
    this.el.style.fontSize = Math.max(12, Math.round(f * cam.scale)) + 'px';
    this.el.style.lineHeight = Math.max(18, Math.round(info.h * cam.scale)) + 'px';
    this.el.focus();
    this.el.select();
    app.renderer.invalidate();
  };

  Renamer.prototype.commit = function (keep) {
    var app = this.app;
    if (!this.id) return;
    var node = app.doc.byId(this.id);
    var v = this.el.value.trim();
    this.el.style.display = 'none';
    var id = this.id;
    this.id = null;
    if (node && keep && v && v !== this.before) {
      /* 他自己动手改的名就是这张卡的名字了：把"提示词抢来之前的原名"那份底账抹掉，
         否则回头删掉 @[xxx] 会把他刚打的名字又换回老的那个 */
      if (node.nameBase) node.nameBase = '';
      app.cmd.setProp([id], 'name', v);
    }
    app.renderer.invalidate();
  };

  AC.GenPanel = GenPanel;
  AC.Renamer = Renamer;
  /* 「一键识别」给每一段分类用的就是这两个现成判据（commands.js 里问它们）：
     带 @[名字] 的那段建图片节点、行首「001-15秒」的那段建视频节点 ——
     起名字的式子只此一份，别处不重抄一遍 */
  AC.mentionName = nameFromPrompt;
  AC.shotName = shotNameFromPrompt;
  /* #507：把"这一单该补的那句要求"单独交出去给自测喂数 —— 它是 `syncTail`（往框里写）和
     `send()` 里 `接尾巴`（连进来的文本卡那条，往发出去的那份后面挂）**共用的同一处出口**，
     所以钉住这一份就等于钉住"两条路不会各写一套"。 */
  AC.tailSentenceFor = tailSentence;
  /* 编组框那颗「一键匹配」批量点亮组里视频卡的匹配素材，走的就是面板那颗钮同一份逻辑（commands.js 里调） */
  AC.matchEnable = matchEnable;
})(window.AC = window.AC || {});
