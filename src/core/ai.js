(function (AC) {
  'use strict';

  /** 面板上的比例 → 明确的 WxH，避开各家预设名不一致的问题。
      「自动」不在表里 —— sizeFor 会返回空串，body 里就不带 size，让模型按默认出图。
      #505（用户 2026-11-16 点名）：加 21:9（2K 那档最长边照旧 2048，另一边 2048×9/21≈878 → 贴到 16 的倍数 880）。
      ⚠ 2:3 / 3:2 这两行**留着**：面板上不再给选（`genPanel.js` 那张 RATIOS 里已经删了），
        但老工程里存着这两档的卡片照旧要能发出去 —— 删这两行会让它们变成"不带 size"，
        那是偷偷改人家已经存好的出图尺寸。 */
  var SIZES = {
    '16:9 / 2K': '2048x1152',
    '1:1 / 2K': '2048x2048',
    '9:16 / 2K': '1152x2048',
    '4:3 / 2K': '2048x1536',
    '3:4 / 2K': '1536x2048',
    '21:9 / 2K': '2048x880',
    '2:3 / 2K': '1360x2048',
    '3:2 / 2K': '2048x1360'
  };

  /* 四个网页平台（登录 + CK）+ 两种 API 凭据。只有 API 类型能直接出图。 */
  /* 四个网页平台（登录 + CK）+ 两种 API 凭据。只有 API 类型能直接出图。
     两种 API 只差个名字：请求口都是 OpenAI 那一套（/models、/images/generations），
     所以**不在这里内置任何一家的地址** —— 地址是用户自己填的那一个，填谁就是谁。 */
  var PROVIDERS = {
    doubao: { label: '豆包', login: 'https://www.doubao.com/', web: true, host: 'www.doubao.com' },
    dola: { label: 'DOLA', login: 'https://www.dola.com/', web: true, host: 'www.dola.com' },
    gpt: { label: 'GPT', login: 'https://chatgpt.com/', web: true, host: 'chatgpt.com' },
    /* 用户 2026-10-31 点名要加的第四家。跟 DOLA / GPT 同一档：这一栏只负责挂登录窗 + 按账号独立存 CK，
       自动出图/回传那条链只标定过豆包，别的一律还没接（别照豆包那套选择器去猜它的页面）。 */
    muse: { label: 'Muse', login: 'https://muse.ai/', web: true, host: 'muse.ai' },
    ark: { label: '火山方舟 Ark', doc: 'https://www.volcengine.com/docs/82379/1541523' },
    openai: { label: 'OpenAI 兼容', doc: '' }
  };

  /** 桌面桥的唯一入口：自测里换成假实现，就能在浏览器里跑通桌面链路 */
  AC.desktopApi = function () { return window.desktop || null; };

  /** 标定那一排入口（设为无水印 / 编辑 / 导出页面结构 / 并行探针 / 结果图地址 / 开始抓取）和那句
      标定说明，给不给：**客户包不给**（用户 2026-11-08 点名，#397）。
      判据是主进程递出来的 `desktop.acDev`（= tests/ 在这台机器上有没有，跟 #386 那四个开发开关同一把尺），
      不是命令行 —— 客户拿不到开关。认「明确说 false」才摘：浏览器里没这座桥、旧包 preload 还没这个字段，
      两者都该照开发那侧留着，不然日常调试少工具。
      做成函数、挂在 AC 上，是为了让自测能把这一格拨到客户那一侧再验一次。 */
  AC.calibUi = function () {
    var d = AC.desktopApi();
    return !(d && d.acDev === false);
  };

  /* ---------------- 接口渠道的并发闸 + 超时档（审计 B10） ----------------
     一键生成会把组里每张卡**同时**发出去（用户 #196 要的就是这个），豆包那条有窗口分时管着，
     接口这一条以前什么闸都没有：30 张 = 30 发同时打到服务商，一般那边有并发/速率上限，
     回来就是一堆 429 + 一堆现场文件，卡片上还都写着"正在生成中"。
     现在同一个进程里最多 3 发在跑，多的排队，排队位次交给卡片写「排队中：前面还有 N 单」。 */
  var API_MAX = 3, apiRun = 0, apiQ = [];
  /* 一发请求给多少毫秒（主进程到点掐断连接，并把"可能已经计费"说明白）：
     图 = 240 秒（跟豆包那条等结果的预算同档），视频提交 = 60 秒（只是提交任务），
     轮状态 = 30 秒（GET 本该秒回），文本 = 120 秒。都必须比面板看门狗短，不然用户先看到的是那句笼统的"等太久"。 */
  var API_MS = { image: 240000, videoSubmit: 60000, poll: 30000, text: 120000 };
  function apiTell() {
    for (var i = 0; i < apiQ.length; i++) {
      var q = apiQ[i];
      if (!q.onQueue) continue;
      try { q.onQueue(apiRun + i); } catch (e) { void e; }
    }
  }
  function apiRelease() { apiRun = apiRun > 0 ? apiRun - 1 : 0; apiPump(); }
  function apiPump() {
    while (apiRun < API_MAX && apiQ.length) {
      var j = apiQ.shift();
      apiRun++;
      if (j.onQueue) { try { j.onQueue(0); } catch (e) { void e; } }
      j.res(apiRelease);
    }
    apiTell();
  }
  function apiGate(onQueue) {
    return new Promise(function (res) { apiQ.push({ res: res, onQueue: onQueue }); apiPump(); });
  }
  /** 闸的实况（体检/自测看数用，不改行为） */
  AC.aiApiInfo = function () { return { 在跑: apiRun, 在排: apiQ.length, 上限: API_MAX, 超时: API_MS }; };

  /** 这个账号能不能出图。chan 给 'doubao' / 'api' / 'muse' 时是"这一条路能不能走"（面板第一个下拉选的模式），
      不给就是老意思：哪条路能用算哪条。 */
  AC.canGenerate = function (acc, chan) {
    var web = chan === 'doubao' || chan === 'muse', api = chan === 'api';
    var 渠道名 = chan === 'muse' ? 'Muse生成' : '豆包生成';
    if (!acc) {
      return { ok: false, why: web ? '还没有可用的' + (chan === 'muse' ? ' Muse' : '豆包') +
          '账号：在左边「' + (chan === 'muse' ? 'Muse' : '豆包') + '」那一页加一个账号并登录'
        : api ? '「API生成」要先加一个填了 API Key 的接口账号：在「设置 · 模型API」点「＋ 添加服务商」（方舟 Key 现在就能出图）'
          : '还没有选择可用账号' };
    }
    var p = PROVIDERS[acc.provider] || {};
    var nm = '「' + (acc.name || p.label || '账号') + '」';
    /* 暗灯 = 用户自己把它停用了（accountPool 那颗灯的原话：「暗灯 = 停用（生成时不派它）」）。
       选着它点生成时必须原样落到它身上并**当场点名**，绝不能悄悄换一张同家的绿灯账号 ——
       2026-11-07 他报的「选 02 发到 04」就是 02 是暗灯、这里不拦，pickAccount 退成了列表第一个绿灯。 */
    if (acc.enabled === false) {
      return { ok: false, why: nm + '现在是暗灯（已停用），生成不会派它：在左边账号管理器点一下它那张卡上的指示灯变回绿灯，或换一个在用的账号' };
    }
    if (api && p.web) return { ok: false, why: nm + '是豆包网页账号，走不了 API生成：在「设置 · 模型API」点「＋ 添加服务商」加一个接口账号' };
    if (web && !p.web) return { ok: false, why: nm + '是接口账号，走不了' + 渠道名 + '：在「' + (chan === 'muse' ? 'Muse' : '豆包') + '」那一页加一个账号并登录，或把面板上那一栏切成「API生成」' };
    /* 渠道与账号**必须对得上家**：「Muse生成」这一枪只能打在 Muse 那张卡的页面上。
       拿豆包账号跑 Muse = 把这一单写进他正开着的那条豆包对话（#322 就是这么串页的，别再开一次）。 */
    var 要的那家 = chan === 'muse' ? 'muse' : 'doubao';
    if (web && acc.provider !== 要的那家) {
      return { ok: false, why: nm + '是' + (p.label || '别家') + '的账号，走不了' + 渠道名 +
        '：在账号管理器「' + (chan === 'muse' ? 'Muse' : '豆包') + '」那一页加一张卡并登录' };
    }
    if (p.web) {
      if (chan === 'muse') {
        /* Muse 这一条已经按他导出的那份结构标定好了（新对话页 = https://muse.ai/、
           写词那枚原生 textarea、没有发送按钮只有回车、成果只有 blob: 地址 → 读页内字节）。
           这里只拦"根本读不到那一扇页"的一种；**页面还没挂出来不在这里拦** ——
           由 museWeb.run 带着"哪一步没成、最后看见什么"报，并把账号管理器打开给他点「展开」。 */
        if (!AC.museWeb || !AC.museWeb.available()) {
          return { ok: false, why: 'Muse 网页出图只能在桌面版里用：浏览器读不到那张 Muse 卡的登录窗口' };
        }
        return { ok: true, web: true };
      }
      if (acc.provider !== 'doubao') return { ok: false, why: (p.label || '网页') + ' 账号还没接入自动出图，需要先做页面标定' };
      if (!AC.webGen.available()) return { ok: false, why: '豆包网页出图只能在桌面版里用：浏览器读不到登录窗口' };
      return { ok: true, web: true };
    }
    if (!acc.apiKey) return { ok: false, why: nm + '还没填 API Key：在「设置 · 模型API」那张卡里填' };
    /* 密文原样留在库里 = 这一台机器解不开（换过 Windows 登录账户 / 拷到别的机器）：
       不能拿它当密钥发出去（那只会得到一个看不懂的 401），当场说要重填 */
    if (/^enc:/i.test(String(acc.apiKey))) {
      return { ok: false, why: nm + '的密钥在这一台机器上解不开（换过 Windows 登录账户或换机？）：'
        + '去「设置 · 模型API」把密钥重填一次' };
    }
    if (!acc.base) return { ok: false, why: nm + '没有接口地址：在「设置 · 模型API」那张卡里填' };
    return { ok: true };
  };

  /** 出图用哪个账号：先按面板选的那条路（chan）挑，当前账号合用就用它，否则从开着的账号里找一个合用的。
      一个合用的都没有时，仍把当前账号交回去 —— 让 canGenerate 说出"它为什么不合用"，
      比一句"没有可用账号"更能告诉用户该去补什么。 */
  AC.pickAccount = function (chan) {
    var fit = function (a) { return a && a.enabled !== false && AC.canGenerate(a, chan).ok; };
    /* 面板切到具体一条路（豆包 / Muse / API）时：**选中的那张卡就是命令**。
       同一家的账号哪怕现在是暗灯，也原样交回去让 canGenerate 点名“停用”；
       绝不悄悄换成另一张同家账号 —— 2026-11-07 他报的「选 02 发到 04」就是
       旧写法用 `Accounts.active()`（停用返回 null）退成了“列表第一个绿灯”。
       只有选中的卡压根不是这一家（例如选了 Muse 卡却切到豆包生成）才照旧往下挑。 */
    if (chan) {
      var sel = AC.Accounts.activeAny ? AC.Accounts.activeAny() : null;
      var 家 = chan === 'muse' ? 'muse' : (chan === 'doubao' ? 'doubao' : '');
      var 同家 = 家 ? !!(sel && sel.provider === 家)
        : !!(sel && !(PROVIDERS[sel.provider] || {}).web);
      if (同家) return sel;
    }
    var cur = AC.Accounts.active();
    if (fit(cur)) return cur;
    var list = AC.Accounts.list().filter(fit);
    if (list[0]) return list[0];
    /* 一条都发不出去时，也要把**这一条路对应那一家**的账号交回去 —— 报的那句话才点得准
       （"这张 Muse 卡的页面还没挂出来"），而不是指着当前用着的别家账号说"那是别家的账号"。 */
    var 家 = chan === 'muse' ? 'muse' : (chan === 'doubao' ? 'doubao' : '');
    if (家) {
      var 同家 = AC.Accounts.list().filter(function (a) { return a.provider === 家 && a.enabled !== false; });
      if (同家[0]) return 同家[0];
    }
    return cur;
  };

  AC.ai = {
    PROVIDERS: PROVIDERS,
    SIZES: SIZES,

    /** 「自动」返回空串：调用方据此不带 size，让模型按默认出图 */
    sizeFor: function (ratio) {
      var r = String(ratio || '');
      if (/自动|auto/i.test(r)) return '';
      return SIZES[r] || SIZES['16:9 / 2K'];
    },

    endpoint: function (acc) {
      /* 没有"这一家的默认地址"这种东西：地址没填就是没填，宁可报"没有接口地址"也不悄悄发去别家。
         一家就一个地址（用户 2026-10-16 定的：多端点那一套拆了），所以也没有"换下一个地址再试"。 */
      var b = String(acc.base || '').replace(/\/+$/, '');
      return b + '/images/generations';
    },

    /** 面板下拉选的模型 → 真正发给接口的模型名/ID（你定的：发出去的要完全等于面板上的选择）。
        顺序：① 它就在「设置 · 模型API」这张卡的模型清单里（**不分大小写**）→ 照清单里记的那串原样发。
           这一条排在最前面是 2026-10-30 补的：MiniMax 那批官方 ID 本来就写成 `MiniMax-H3` / `MiniMax-H3-Max`
           这种**带大写**的样子，而他手工添的那条可能大小写敲得不一样 —— 只认"全小写才算 ID"就会把
           面板里选得好好的那一条判成"名字"，退回账号里那条，再回头念一句"面板那个名字它不认"
           （他 18:1x 的现场：面板=实际=「minimax-h3-CE」，接口点名的却是 MiniMax-H3 / MiniMax-H3-Max，
           那句自相矛盾的废话就是这么来的）。清单里有 = 它就是接口给过的那条 ID，以清单那串为准。
        ② 清单里没有、但这个名字本身就像个 ID（全小写无空格）→ 照发（老工程 / 没同步过模型的那些靠这一条）。
        ③ 都不是才退回「设置 · 模型API」那张卡里勾了「图片」/「视频」的第一条 —— 并把"没对上"记下来。
        以前是 acc.model 无条件抢在面板前面，等于面板的模型下拉白选。 */
    modelFor: function (acc, g, kind) {
      var want = String((g && g.model) || '').trim();
      if (want) {
        var low = want.toLowerCase(), hitId = '';
        ((acc && acc.models) || []).forEach(function (m) {
          var id = String((m && m.id) || '');
          if (!hitId && id && id.toLowerCase() === low) hitId = id;
        });
        if (hitId) return { model: hitId, want: want, from: '面板（设置里那条模型）', ok: true };
      }
      if (want && /^[a-z0-9][a-z0-9._\-]*$/.test(want)) return { model: want, want: want, from: '面板', ok: true };
      var fb = String((kind === 'video' ? (acc && (acc.videoModel || acc.model)) : (acc && acc.model)) || '').trim();
      if (!want) {
        return { model: fb, want: fb, from: '账号', ok: !!fb, unmatched: fb ? '' : '面板和账号里都没有模型名' };
      }
      if (fb) {
        return { model: fb, want: want, from: '卡里勾了标记的那条', ok: false,
          unmatched: '接口要的是模型 ID，面板那个名字「' + want + '」在「设置 · 模型API」那张卡里也没这么一条；' +
            '这一单按「设置 · 模型API」卡里勾了' + (kind === 'video' ? '「视频」' : '「图片」') + '的那条（' + fb + '）发了' };
      }
      /* 面板名字不像 ID、卡里也没勾任何模型：只能照原名发，认不认由接口说，我们先把话说在前面 */
      return { model: want, want: want, from: '面板原名', ok: false,
        unmatched: '「' + want + '」是面板上的名字，不像接口要的模型 ID，卡里也没勾模型 —— 这一单照原名发了' };
    },

    body: function (acc, prompt, g, imgs, shape) {
      var size = this.sizeFor(g.ratio);
      /* ⚠ #498 硬要求：**没挂参考图时这一发要跟今天逐字一样**（纯文生图那条路一个字段都不许多），
         所以下面每一处带图改动都挂在 `imgs.length` 后面，不在主干上。 */
      if (imgs && imgs.length && shape && shape.key === 'chat') {
        /* Nano Banana / Gemini 那一类中转形状：图放在 chat/completions 的 content[] 里，
           跟我们文本那一支（generateText，1717-1725）用的是同一套键 —— 不是猜的，见 imageShape 那段注释 */
        var parts = [{ type: 'text', text: String(prompt || '') }];
        imgs.forEach(function (u) {
          if (/^data:image\//i.test(String(u || ''))) parts.push({ type: 'image_url', image_url: { url: u } });
        });
        var cb = { model: this.modelFor(acc, g).model, messages: [{ role: 'user', content: parts }] };
        if (size) cb.size = size;                    // 有的站认，不认也只是被忽略，不影响带图这件事本身
        if (g.count > 1) cb.n = g.count;
        return cb;
      }
      var body = {
        model: this.modelFor(acc, g).model,
        prompt: prompt,
        response_format: 'b64_json',
        watermark: !!acc.watermark
      };
      if (size) body.size = size;          // 「自动」就不带 size，让模型按默认出
      if (g.count > 1) {
        body.n = g.count;
        // Ark 的批量走 sequential_image_generation，OpenAI 兼容只看 n，多带一个字段无害
        body.sequential_image_generation = 'auto';
      }
      /* GPT-Image 那一类：官方带图口是 multipart 的 /images/edits（字段 `image[]`），
         而桌面版这条通道只能发"字符串 body"（`httpPost(url, headers, raw)`）拼不出二进制 multipart，
         所以这里发中转站普遍支持的 **JSON + data URL** 写法（`image: [dataURL,…]`）。
         站子不认就是 4xx 校验错（没开始生成、不扣费）—— 那一发之后我们**不重发**，照实点名。 */
      if (imgs && imgs.length && shape && shape.key === 'image') body.image = imgs.slice();
      return body;
    },

    /** #498：这一家的**图片口**收参考图走哪种形状。按模型名认（地址只当辅助），
        认不出就返回 `key:''` —— 调用方**必须**因此一枪不发，不许闷着发纯文生图（那是这次要根除的静默错）。
        两套形状的出处（不是猜的）：
        · Nano Banana / Gemini 图：中转站普遍挂在 `POST {base}/chat/completions`，
          参考图在 `messages[0].content[]` 的 `{type:'image_url', image_url:{url}}`；
        · GPT-Image：官方带图口 `POST {base}/images/edits`（multipart，字段 `image[]`，回 `b64_json`），
          桌面通道发不了 multipart，所以先按 JSON 的 `image:[dataURL]` 试，不中就点名。 */
    imageShape: function (model, base) {
      var m = String(model || '').toLowerCase(), b = String(base || '').toLowerCase();
      if (/nano[-_ ]?banana|banana|gemini[^\s"'/]*(image|banana|pro)|imagen/i.test(m)) {
        return { key: 'chat', tag: 'Nano Banana / Gemini 图（chat/completions 的 content[]）', 口: '/chat/completions' };
      }
      if (/gpt[-_ ]?image|dall[·\-]?e|sunburst/i.test(m) || /openai|azure/i.test(b)) {
        return { key: 'image', tag: 'GPT-Image 系（/images/generations 带 image[]）', 口: '/images/generations' };
      }
      return { key: '', tag: '', 口: '' };
    },

    /** 发一次请求。先要 b64_json，服务商**明确说这个字段不认**（4xx 校验错）才退回 url 再发一次。
        一家就一个地址，所以没有"换下一个地址再试"这一说：这个地址不行就是把话说清楚的失败。
        ⚠ 不许拿"看着像字段问题"的一句话就当理由重发（审计 B10）：5xx / 429 / 网络断这些情况下
        第一发很可能已经真在接口那边生成了，重发 = 同一句提示词扣两次费。只有 4xx 请求校验失败
        才是"根本没开始生成"，那种才允许自动补发。 */
    generate: function (acc, prompt, g, onQueue, imgs) {
      var self = this;
      var can = AC.canGenerate(acc);
      if (!can.ok) return Promise.resolve({ error: can.why });
      var mm = self.modelFor(acc, g);
      /* 这一单实际发出去的东西，原样带回去给面板报账（模型用的是哪个名字、比例、张数、有没有对不上） */
      var sent = { model: mm.model, modelWant: mm.want, modelFrom: mm.from, unmatched: mm.unmatched || '',
        size: self.sizeFor(g.ratio) || '（自适应，不带 size）', asked: g.count > 1 ? g.count : 1 };
      var url = self.endpoint(acc);
      sent.base = String(acc.base || '').replace(/\/+$/, '');
      /* ---- #498：参考图要不要带、往哪个口带、带不了怎么说 ---- */
      var 挂进来 = (imgs || []).filter(function (u) { return /^data:image\//i.test(String(u || '')); });
      var 带上 = 挂进来.slice(0, AC.ai.REF_MAX);
      sent.参考图 = { 连进来: (imgs || []).length, 带上: 带上.length,
        超上限: Math.max(0, 挂进来.length - 带上.length) };
      var sh = self.imageShape(mm.model, acc.base);
      if (带上.length && !sh.key) {
        /* 认不出这一家的图片口收图字段 = 一枪都不发。理由跟视频那一支同一条（`ai.js` 视频那段：
           不敢拿你扣费的一枪去试字段名），而且这里更必须 —— 发出去会**静默变成纯文生图**，
           你只会看到"人物不对"，永远猜不到是没带图。 */
        return Promise.resolve({ ok: false, 没发: true, sent: sent,
          error: '这张卡挂着 ' + 带上.length + ' 张参考图，但这个模型（' + mm.model + '）的图片口收参考图用哪个字段' +
            '我还没核实到：这一发**没有发出去**，免得你以为带了图、其实发的还是纯文生图。' +
            '两条路：① 面板第一个下拉切成「豆包生成」（那条是真的把参考图交进豆包那一页的文件框）；' +
            '② 告我这家接口收图的确切字段名（或它的接口文档地址），我把它补进形状表再发',
          出路: '切「豆包生成」/ 补字段名' });
      }
      if (带上.length) { sent.参考图.写法 = sh.tag; url = String(acc.base || '').replace(/\/+$/, '') + sh.口; }
      var fmt = (sh.key === 'chat' && 带上.length) ? null : 'b64_json';   /* chat 那个口不认 response_format，别多塞 */
      return self.post(url, acc, self.body(acc, prompt, g, 带上, sh), fmt, onQueue).then(function (r) {
        if (!r.ok && r.maybeBadField) {
          r.retried = '第一发接口明确拒了（' + r.status + '：' + r.error + '，没开始生成），改走 url 又发了一发';
          return self.post(url, acc, self.body(acc, prompt, g, 带上, sh), 'url', onQueue);
        }
        if (!r.ok && r.badFieldLooked) {
          r.noRetry = '接口说了字段不认，但这一发的状态是 ' + (r.status || '没回来') +
            '：不能确定它有没有已经开始生成，所以**没有自动重发**（重发可能再扣一次费）';
        }
        /* 带图那一发被站子按"字段不认"退回时，话要说准：它到底是没带图、还是压根没成 */
        if (!r.ok && 带上.length && r.status >= 400 && r.status < 500) {
          r.带图失败 = '这一发带着 ' + 带上.length + ' 张参考图打到 ' + sh.口 + '（写法：' + sh.tag + '），' +
            '站子回的是 ' + r.status + '：' + String(r.error || '').slice(0, 120);
        }
        return r;
      }).then(function (r) {
        r.sent = sent;
        if (r.ok && r.srcs.length < sent.asked) {
          r.countGot = r.srcs.length;
          r.shortCount = '接口只给了 ' + r.srcs.length + ' 张（你要 ' + sent.asked + ' 张）';
        } else if (r.ok) r.countGot = r.srcs.length;
        return r;
      });
    },

    /** 浏览器那一档（或自测的假桥）的带超时 fetch —— 主进程那档走 AbortSignal.timeout，
        两边口径要一样：到点就断，并把"可能已经计费，先去后台看一眼再重发"说清楚。 */
    fetchTimed: function (url, init, ms) {
      var ctl = null;
      try { ctl = new AbortController(); } catch (e) { void e; }
      var opt = {};
      for (var k in init) if (Object.prototype.hasOwnProperty.call(init, k)) opt[k] = init[k];
      if (!ctl) return fetch(url, opt);
      opt.signal = ctl.signal;
      var n = Math.max(1000, ms || 0);
      var t = setTimeout(function () { try { ctl.abort(); } catch (e) { void e; } }, n);
      return fetch(url, opt).then(function (res) { clearTimeout(t); return res; }, function (e) {
        clearTimeout(t);
        var m = String((e && e.message) || e);
        var err = new Error(/abort/i.test(m) ? '等不到回音（' + Math.round(n / 1000) +
          ' 秒超时：这一发可能已经计费，先去服务商后台看一眼再重发）' : m);
        throw err;
      });
    },

    post: function (url, acc, body, format, onQueue) {
      var self = this;
      return apiGate(onQueue).then(function (release) {
        return self.postNow(url, acc, body, format).then(function (r) { release(); return r; },
          function (e) { release(); throw e; });
      });
    },

    /** 真正发一发（已经在闸里了）：超时由主进程掐，浏览器那一档自己掐 */
    postNow: function (url, acc, body, format) {
      var payload = JSON.parse(JSON.stringify(body));
      /* #498：`format` 给 null = 这一发走的是 chat/completions 那个口，它不认 response_format，别多塞一个字段 */
      if (format) payload.response_format = format;
      var headers = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + acc.apiKey };
      var raw = JSON.stringify(payload);
      /* Electron 下走主进程，没有 CORS 限制；浏览器里或自测时退回 fetch */
      var d = AC.desktopApi();
      var call = (!AC.forceWeb && d && d.httpPost)
        ? d.httpPost(url, headers, raw, API_MS.image)
        : AC.ai.fetchTimed(url, { method: 'POST', headers: headers, body: raw }, API_MS.image)
          .then(function (res) {
            return res.text().then(function (t) { return { ok: res.ok, status: res.status, text: t }; });
          });

      return call.then(function (r) {
        var j = null;
        try { j = JSON.parse(r.text); } catch (e) { void e; }
        if (!r.ok) {
          var msg = (j && ((j.error && (j.error.message || j.error.code)) || j.message)) || ('HTTP ' + r.status);
          var looks = /response_format|size|watermark|sequential/i.test(String(msg));
          /* 只有 4xx 那种"请求本身不合格"才敢自动改走 url 重发：那种情况下接口根本没开始生成。
             5xx / 429 / 连不上（status 0）都可能是它已经收了这一发，重发就是再扣一次费（审计 B10）。 */
          var reject4xx = r.status >= 400 && r.status < 500;
          return { ok: false, error: msg, status: r.status,
            maybeBadField: looks && reject4xx, badFieldLooked: looks && !reject4xx };
        }
        var list = (j && j.data) || [];
        /* #498：走 chat/completions 那一个口时（Nano Banana 那一类），图不在 `data[]` 而在
           `choices[0].message` 里，各家回法还不一样：`images[].image_url.url`、`content[]` 里的
           image_url 段、或 `message.content` 直接是一串 url。
           ⚠ 这里"多读几种字段"只是读响应，**不会多发一发、不会多扣费**，所以可以放宽。 */
        if (!list.length) list = AC.ai.imagesFromChat(j);
        if (!list.length) return { ok: false, error: '接口没返回图片' };
        return AC.ai.collect(list).then(function (srcs) {
          /* 一格能用的字节都没有 = 这一单没成，别挂着 ok:true 交回空地址（审计 B11） */
          if (!srcs.length) {
            return { ok: false, status: r.status,
              error: '接口回来了，但里面没有能用的图字节' + (srcs.errors.length ? '：' + srcs.errors.join('；') : '（一格都没有内容）') };
          }
          return { ok: true, srcs: srcs, usage: (j && j.usage) || null };
        });
      }).catch(function (e) {
        return { ok: false, error: (e && e.message) || String(e) };
      });
    },

    /** #498：把 chat/completions 那个口回来的图折成 `data[]` 那一套形状（`{b64_json}` 或 `{url}`），
        好让下面 `collect()` 那条已经验过的落盘路一字不动地复用。dataURL 一律拆成 b64_json。 */
    imagesFromChat: function (j) {
      var out = [];
      var ch = (((j || {}).choices || [])[0] || {}).message || {};
      function 收(u) {
        u = String(u || '');
        var m = /^data:image\/[a-z0-9.+-]+;base64,([\s\S]+)$/i.exec(u);
        if (m) { out.push({ b64_json: m[1] }); return; }
        if (/^https?:\/\//i.test(u)) out.push({ url: u });
      }
      (ch.images || []).forEach(function (it) {
        if (!it) return;
        收((it.image_url || {}).url || it.url || (it.b64_json ? 'data:image/png;base64,' + it.b64_json : ''));
      });
      var c = ch.content;
      if (Array.isArray(c)) c.forEach(function (p) {
        if (!p) return;
        if (p.image_url) 收(p.image_url.url);
        else if (p.type === 'image' && p.data) 收('data:image/png;base64,' + p.data);
      });
      else if (typeof c === 'string' && /^data:image\//i.test(c)) 收(c);
      return out;
    },

    /** b64 / url 都先落成本地文件（acmedia://）；存不下才退回 dataURL，浏览器版只能 dataURL
        w/h = 这张图**真像素**，由主进程解一次字节报回来（桌面版才有）：回传那一条靠它拦住
        "抓回来的其实是页面上的图标/封面"。0 = 不知道，调用方不许把不知道当太小。
        ⚠ 这里绝不为了量像素在渲染进程再解一次图（试过）：给下载链多挂一个异步步骤，
           整条回传会卡在半路 —— 自测里"两单同时交给豆包 / 排队让位"那几条当场红成 结果=undefined。 */
    collect: function (list, referer) {
      var d = AC.desktopApi();
      var hasDesk = !AC.forceWeb && d;
      var viaFile = hasDesk && !!d.saveImage;
      var viaDataUrl = hasDesk && !!d.fetchAsDataUrl;
      var opts = referer ? { referer: referer } : null;
      /* ⚠ 空字节不算"拿到了一张图"（审计 B11）：'data:image/png;base64,' 后面没内容，可它是个 truthy 的
         地址 —— 后面每一关（媒体库、像素闸、卡片）看它"有 src"就放行，最后卡片画出来是坏图。
         这种一格直接丢掉并把原因记下，让调用方说实话（宁可是这一单失败，也不是一张坏图挂着"成功"）。 */
      function asDataUrl(b64) {
        var b = String(b64 || '');
        if (!b.trim()) return { src: '', temp: true, error: '接口给的那一格是空的（没有 base64 内容）' };
        return { src: 'data:image/png;base64,' + b, temp: false };
      }
      function sized(r, back) {          /* 只把主进程报的宽高原样带出去，一个异步都不加 */
        if (!r || !r.src) return r;
        r.w = (back && back.w) || 0; r.h = (back && back.h) || 0;
        return r;
      }
      var jobs = list.map(function (item) {
        if (item.b64_json) {
          if (!viaFile) return Promise.resolve(asDataUrl(item.b64_json));
          return d.saveImage(item.b64_json, item.mime || 'image/png').then(function (r) {
            return (r && r.src) ? sized({ src: r.src, temp: false, size: r.size || 0, type: r.type || '' }, r)
              : asDataUrl(item.b64_json);
          }, function () { return asDataUrl(item.b64_json); });
        }
        if (!item.url) return Promise.resolve(null);
        if (viaFile) {
          return d.saveImage(item.url, item.mime).then(function (r) {
            if (r && r.src) return sized({ src: r.src, temp: false, size: r.size || 0, type: r.type || '' }, r);
            /* 为什么没落成本地文件要留着：真机上这条一失败，图就只能以几 MB 的 dataURL 走内存，
               而 豆包回传链路.json 里那个 error 是唯一能看出原因的地方 */
            var why = (r && r.error) || '落盘没回地址';
            return viaDataUrl
              ? d.fetchAsDataUrl(item.url, opts).then(function (r2) {
                return (r2 && r2.src) ? { src: r2.src, temp: false, error: '没能存成本地文件：' + why }
                  : { src: item.url, temp: true, error: why };
              })
              : { src: item.url, temp: true, error: why };
          });
        }
        if (viaDataUrl) {
          /* 落盘这条路在这台机器上不通（主进程没给 saveImage）才会走到这里。
             拿回来的地址到底多大、有没有内容，主进程报得出来 —— 别把"没量过"写成"没问题"（审计 B11）。 */
          return d.fetchAsDataUrl(item.url, opts).then(function (r) {
            return (r && r.src) ? { src: r.src, temp: false, size: r.size || 0, type: r.type || '' }
              : { src: item.url, temp: true, error: '没能拿到字节：' + ((r && r.error) || '主进程没回地址') + '（这是外链地址，链接会过期）' };
          });
        }
        return fetch(item.url).then(function (r) { return r.blob(); }).then(function (b) {
          return new Promise(function (ok) {
            var fr = new FileReader();
            fr.onload = function () { ok({ src: String(fr.result), temp: false }); };
            fr.onerror = function () { ok({ src: item.url, temp: true, error: '把字节读成图片时失败了，只能留外链地址' }); };
            fr.readAsDataURL(b);
          });
        }, function (e) {
          /* 跨域取不到 ≠ 拿到了：只给外链，并把原因说明白（以前这一句和"成功"长得一样，
             面板只能报"图回传了"，重开一看卡片是黑的） */
          return { src: item.url, temp: true, error: '跨域取不到字节（' + String((e && e.message) || e) + '），这是外链地址：重开或对方清掉就没了' };
        });
      });
      return Promise.all(jobs).then(function (rs) {
        var out = [], errs = [];
        rs.filter(Boolean).forEach(function (r) {
          if (r.src) out.push(r); else if (r.error) errs.push(r.error);
        });
        out.temp = out.some(function (r) { return r.temp; });
        out.errors = errs;
        return out;
      });
    },

    /** 连通性测试：用最便宜的一次调用探活 */
    test: function (acc) {
      return this.generate(acc, 'a red circle on white background, test', { ratio: '1:1 / 2K', count: 1, model: acc.model });
    }
  };

  /* ---------------- 视频任务口：按模型那一家挑形状 ----------------
     四家（用户 2026-10-30 要接上：Seedance 系列 / MiniMax 系列 / 阿里通义万相 / Kling）的视频口
     长得完全不一样：提交地址、请求体字段名、任务号在返回的哪里、轮询问哪条地址、成片地址在哪个字段，
     五件事各家各写各的。所以下面按"一套形状 = 一个对象"写，一张表加一家。 */

  /** 提示词里最后出现的那段秒数，返回数字（没写就 0）。面板的时长档和下单都用它，
      两边口径要一致，否则下拉显示 15 秒、实际下单 5 秒这种就没人发现了。
      认 15秒 / 15 s / 15.0S / 0-3.0秒 / 11.0-15.0秒（区间取尾数，那是这一段的结束时间），
      横线认 - – — ~ ～ 至 到。写了好几段取最后一段 —— 用户通常是先写一个再改口。 */
  AC.ai.secondsInText = function (text) {
    var re = /(\d+(?:\.\d+)?)(?:\s*[-–—~～至到]\s*(\d+(?:\.\d+)?))?\s*(?:秒|[sS])(?![a-z])/gi, m, hit = 0;
    while ((m = re.exec(String(text || '')))) {
      var v = parseFloat(m[2] || m[1]);
      if (v > 0) hit = v;
    }
    return hit;
  };

  function baseOf(acc) { return String((acc && acc.base) || '').replace(/\/+$/, ''); }
  function originOf(u) { var m = /^(https?:\/\/[^/]+)/i.exec(String(u || '')); return m ? m[1] : ''; }
  /** 同一个 root（+ 提交地址）给好几条时把重复的挑掉：地址本身就填成 https://x 和 https://x/v1 的
      人都有，两条候选拼出来是同一个 URL，那就只发一枪。 */
  function uniqRoots(arr) {
    var s = {}, out = [];
    arr.forEach(function (r) { if (r && !s[r]) { s[r] = 1; out.push(r); } });
    return out;
  }
  function uniqCands(arr) {
    var s = {}, out = [];
    arr.forEach(function (c) { if (c && c.url && !s[c.url]) { s[c.url] = 1; out.push(c); } });
    return out;
  }
  /** 地址尾巴上有版本段（…/v1、…/api/v3）就当它已经指到接口根，没有的按这一家官方那个前缀补一份。
      为什么一家要给两条候选：他用的多是中转站（api.lk888.ai 这种），有的把官方整段路径照挂，
      有的只挂到自家 /v1 后面 —— 只有 HTTP 404/405（对面说"没这个口"）才会落到下一条，那种没建成任务、不扣费。 */
  function withVer(root, ver) { return /\/v\d+(\/|$)/i.test(root) ? root : root + ver; }
  /** 面板存的是 768p / 1080p / 2K，MiniMax 和万相要写大写尾巴（768P / 1080P / 2K）。
      2K 那一档本身没有 p 可换，原样给。 */
  function upperP(r) {
    var s = String(r || '');
    return /K$/i.test(s) ? s.toUpperCase() : s.replace(/p$/i, 'P');
  }
  /** 状态词归一：四家各写各的（Success / succeeded / SUCCEEDED / succeed），统一成 done / fail / 等 */
  function stOf(v) { return String(v || '').toLowerCase(); }
  function isDone(s) { return s === 'success' || s === 'succeeded' || s === 'succeed' || s === 'completed'; }
  function isFail(s) { return s === 'fail' || s === 'failed' || s === 'canceled' || s === 'cancelled' || s === 'unknown'; }

  /* 一套"形状"说的就是六件事：提交到哪几条地址、请求体怎么拼、要不要额外请求头、任务号在返回的哪一个字段、
     轮询问哪几条地址、回话里哪一个是成片（以及有的家只给 file_id、要再问一次 files/retrieve）。
     字段名全部照各家官方文档抄（2026-10-30 逐家查过）：
       方舟 Seedance  = POST {base}/contents/generations/tasks，体里是 content:[{type:'text',text}]，轮问同一个口 /{id}
       MiniMax        = POST {base}/video_generation，轮问 /query/video_generation?task_id=…（也有文档写成 /{task_id}），
                        成功里回 content.url 或只回 file_id
       通义万相（百炼）= POST {根}/services/aigc/video-generation/video-synthesis，**必须带 X-DashScope-Async: enable**，
                        体里是 input.prompt + parameters，任务号在 output.task_id，轮问 {根}/tasks/{id}，成片在 output.video_url
       可灵 Kling      = POST {base}/videos/text2video，字段叫 model_name、duration 是字符串、分辨率走 mode=std/pro，
                        任务号在 data.task_id，成片在 data.task_result.videos[0].video_url */
  /* MiniMax 那套口收的六个画幅（2026-10-30 18:3x 它自己回话里点名的：
     「文生视频必须传 ratio（21:9 / 16:9 / 4:3 / 1:1 / 3:4 / 9:16）」）。
     面板上有 2:3 / 3:2 这两档它不收 —— 按数值挑最近的一档发（2:3→3:4、3:2→4:3），
     别为这个把整单打回去（提交是**真扣费**的一发，被拒 = 白点一次）。 */
  AC.ai.MM_RATIOS = ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'];
  AC.ai.pickRatio = function (r) {
    var s = String(r || ''), list = AC.ai.MM_RATIOS;
    if (list.indexOf(s) >= 0) return s;
    var m = /^(\d{1,2})[:：](\d{1,2})$/.exec(s), v = m ? (+m[1]) / (+m[2]) : 0;
    if (!v) return '16:9';
    var best = '16:9', gap = -1;
    list.forEach(function (x) {
      var p = x.split(':'), xv = (+p[0]) / (+p[1]), d = Math.abs(Math.log(xv / v));
      if (gap < 0 || d < gap) { gap = d; best = x; }
    });
    return best;
  };

  /** 有的家把"查任务"回成一份**任务清单**而不是单个任务（2026-10-30 19:58 他那家中转站的原文：
      `{"items":[{"id":"197050386","status":"running",…},{"id":"196970316","status":"failed",…}],"total":2}`）。
      不挑出我们那一条的话，顶层永远读不到 `status` —— 卡片就一路写着"正在生成中"到预算用完
      （他报的那句"视频还没生成好，回传就自动断了"就是这么来的）。
      ⚠ 号对不上时**不许拿清单里第一条凑**：那是别人那一单的状态和地址，写进这张卡就是"回传错"（见 #255/#301）。
      返回 `{项:那一条|null, 清单:是不是清单回话}`。 */
  function taskOf(j, id) {
    var arr = null;
    if (j) {
      if (Array.isArray(j.items)) arr = j.items;
      else if (Array.isArray(j.data)) arr = j.data;
      else if (j.data && Array.isArray(j.data.items)) arr = j.data.items;
      else if (Array.isArray(j.tasks)) arr = j.tasks;
    }
    if (!arr) return { 项: (j && j.data && typeof j.data === 'object') ? j.data : (j || {}), 清单: false };
    var want = String(id || '');
    for (var i = 0; i < arr.length; i++) {
      var it = arr[i] || {};
      if (want && String(it.id || it.task_id || '') === want) return { 项: it, 清单: true };
    }
    return { 项: null, 清单: true };
  }

  var F_ARK = {
    key: 'ark', tag: '方舟（Seedance）那一套：POST {地址}/contents/generations/tasks',
    submits: function (acc) { var b = baseOf(acc); return [{ root: b, url: b + '/contents/generations/tasks' }]; },
    body: function (acc, prompt, g) { return AC.ai.videoBody(acc, prompt, g); },
    refs: function (b, u) { AC.ai.refToContent(b, u); },
    idOf: function (j) { return String(j.id || j.task_id || (j.data && j.data.id) || (j.output && j.output.task_id) || ''); },
    polls: function (at, id) { return [at.root + '/contents/generations/tasks/' + encodeURIComponent(id)]; },
    errOf: function (j) {
      if (j.error && (j.error.message || j.error.code)) return String(j.error.message || j.error.code);
      if (j.code && String(j.code) !== '0') return String(j.message || j.code);
      return '';
    },
    read: function (j) {
      var c = j.content || {};
      return { status: stOf(j.status), url: c.video_url || c.video || j.video_url || '', file: '' };
    }
  };
  var F_MINIMAX = {
    key: 'minimax', tag: 'MiniMax 官方那一套：POST {地址}/video_generation → GET {地址}/query/video_generation',
    submits: function (acc) {
      var b = baseOf(acc), out = [];
      /* 版本段两家都有：官方老的那套挂在 /v1 下，2026 这批（H3 一类）在 /v2 下 —— 中转站常常只开其中一条
         （api.lk888.ai 的 /v1/video_generation 直接回"不提供"，同一句里写着 /v2/* 才是 MiniMax 官方格式）。
         地址里本来就带版本段的照它接，不带的两条都挂上试。 */
      uniqRoots([b, originOf(b)]).forEach(function (r) {
        if (/\/v\d+(\/|$)/i.test(r)) out.push({ root: r, url: r + '/video_generation' });
        else ['/v1', '/v2'].forEach(function (v) {
          out.push({ root: r + v, url: r + v + '/video_generation' });
        });
      });
      return uniqCands(out);
    },
    body: function (acc, prompt, g) {
      var mm = AC.ai.modelFor(acc, g, 'video');
      /* 官方文档给的是 prompt，2026 那批（H3 一类）的示例里换成 content 数组。两边都带上：
         多一个字段被忽略是常态，少一个就是整单被拒 —— 而这一发是真扣费的。 */
      var body = { model: mm.model, prompt: prompt, content: [{ type: 'text', text: prompt }],
        resolution: upperP(AC.ai.videoRes(acc, g, mm.model).resolution),
        /* 这一家**要**比例（18:3x 它回话点名「文生视频必须传 ratio」），面板那档不在它给的那六个里就挑最近的 */
        ratio: AC.ai.pickRatio(AC.ai.videoParams(g.ratio).ratio) };
      var dur = AC.ai.videoDur(acc, g, mm.model, prompt);
      if (dur) body.duration = dur;
      return body;
    },
    idOf: function (j) { return String(j.task_id || j.id || (j.output && j.output.task_id) || ''); },
    refs: function (b, u) { AC.ai.refToContent(b, u); },
    polls: function (at, id) {
      var q = encodeURIComponent(id);
      return [at.root + '/query/video_generation?task_id=' + q, at.root + '/query/video_generation/' + q];
    },
    errOf: function (j) {
      var b = j.base_resp || {};
      /* 这一家 HTTP 200 里挂着 base_resp.status_code != 0 也算失败（额度用完、模型没开都长这样），
         不当失败认的话会去轮一个根本没建成的任务，卡片一路转圈到超时。 */
      if (b.status_code && String(b.status_code) !== '0') return String(b.status_msg || b.status_code);
      if (j.error && (j.error.message || j.error.code)) return String(j.error.message || j.error.code);
      return '';
    },
    read: function (j, id) {
      /* 这一家的查询口回的是**任务清单**（见 taskOf 那段原文），所以先按我们的任务号挑出那一条再读；
         清单里号对不上就照实说"没这一单"，绝不拿第一条凑（那是别人那一单的状态和地址）。 */
      var t = taskOf(j, id), it = t.项 || {}, c = it.content || {};
      return { status: stOf(it.status || it.task_status || j.status || j.task_status),
        url: c.url || c.video_url || it.video_url || it.url || it.download_url || j.video_url || '',
        file: String(it.file_id || j.file_id || ''),
        没对上: !!t.清单 && !t.项, 几条: t.清单 ? (((j && (j.items || j.data || j.tasks)) || []).length || 0) : 0,
        err: String((it.error && (it.error.message || it.error.code)) || it.failed_message || '') };
    },
    /* 老那一套成功只给 file_id，成片地址要再问一次 files/retrieve（?file_id= 和 /{file_id} 两种文档都见过） */
    retrieves: function (at, file) {
      var q = encodeURIComponent(file);
      return [at.root + '/files/retrieve?file_id=' + q, at.root + '/files/retrieve/' + q];
    },
    pickFile: function (j) {
      var f = j.file || j.data || j, dl = f.download_list || {};
      return String(f.download_url || f.url || dl.normal || dl.cdn || j.download_url || '');
    }
  };
  var F_DASH = {
    key: 'dashscope', tag: '阿里云百炼（通义万相，也在那家下面转售 MiniMax H3）那一套：POST {根}/services/aigc/video-generation/video-synthesis',
    submits: function (acc) {
      var b = baseOf(acc);
      return uniqCands(dashRoots(b).map(function (root) {
        return { root: root, url: root + '/services/aigc/video-generation/video-synthesis' };
      }));
    },
    headers: function () { return { 'X-DashScope-Async': 'enable' }; },   // 少了这一句它当同步请求处理，直接拒
    body: function (acc, prompt, g) {
      var mm = AC.ai.modelFor(acc, g, 'video'), vp = AC.ai.videoParams(g.ratio);
      var p = { resolution: upperP(AC.ai.videoRes(acc, g, mm.model).resolution), ratio: vp.ratio,
        /* 它默认 true = 把这句话再交给大模型改写一遍。我们下过去的词是逐字写好的分镜，不许它动。 */
        prompt_extend: false };
      var dur = AC.ai.videoDur(acc, g, mm.model, prompt);
      if (dur) p.duration = dur;
      /* 不带 watermark：那一家的默认就是按它自己的规矩加"AI 生成"标识，我们不去拧它 */
      return { model: mm.model, input: { prompt: prompt }, parameters: p };
    },
    idOf: function (j) { return String((j.output && j.output.task_id) || j.task_id || ''); },
    refs: function (b, u) { AC.ai.refToMedia(b, u); },
    polls: function (at, id) { return [at.root + '/tasks/' + encodeURIComponent(id)]; },
    errOf: function (j) {
      var o = j.output || {};
      if (o.code || o.message) return String(o.code || '') + ' ' + String(o.message || '');
      if (j.code && !j.output) return String(j.code) + ' ' + String(j.message || '');
      return '';
    },
    read: function (j) {
      var o = j.output || {}, rs = o.results || [];
      return { status: stOf(o.task_status || j.task_status || j.status),
        url: o.video_url || (rs[0] && (rs[0].url || rs[0].video_url)) || j.video_url || '', file: '' };
    }
  };
  var F_KLING = {
    key: 'kling', tag: '可灵（Kling）那一套：POST {地址}/videos/text2video → data.task_result.videos',
    submits: function (acc) {
      var b = baseOf(acc);
      return uniqCands(uniqRoots([b, originOf(b)]).map(function (r) {
        var root = withVer(r, '/v1');
        return { root: root, url: root + '/videos/text2video' };
      }));
    },
    body: function (acc, prompt, g) {
      var mm = AC.ai.modelFor(acc, g, 'video'), vp = AC.ai.videoParams(g.ratio);
      var res = String(AC.ai.videoRes(acc, g, mm.model).resolution || '');
      /* 这一家不接分辨率数值，接的是档位：std（省钱快）/ pro（画质高、消耗大）。
         认得出家族时面板那颗就是 720p / 1080p，1080p 以上算 pro。 */
      var body = { model_name: mm.model, prompt: prompt, aspect_ratio: vp.ratio,
        mode: (/1080|2K|4K/i.test(res) ? 'pro' : 'std') };
      var dur = AC.ai.videoDur(acc, g, mm.model, prompt);
      /* 官方把秒数写成字符串（"5" / "10"）。面板给的是数字，照它的意思转成字符串再发。 */
      if (dur) body.duration = String(dur);
      return body;
    },
    idOf: function (j) { return String((j.data && j.data.task_id) || j.task_id || ''); },
    polls: function (at, id) {
      var q = encodeURIComponent(id);
      /* 官方是按任务类型问（/videos/text2video/{id}）；有的中转站把它收成一个通用口（/videos/{id}），
         两条都问、GET 不扣费，所以 404 就换下一条 */
      return [at.root + '/videos/text2video/' + q, at.root + '/videos/' + q];
    },
    errOf: function (j) {
      if (j.code && String(j.code) !== '0') return String(j.code) + ' ' + String(j.message || j.msg || '');
      return (j.error && (j.error.message || j.error.code)) || '';
    },
    read: function (j) {
      var d = j.data || {}, v = (d.task_result && d.task_result.videos) || d.videos || [];
      var one = v[0] || {};
      return { status: stOf(d.task_status || j.task_status), url: String(one.video_url || one.url || one.video || ''),
        file: '', err: String(one.failed_message || one.error_message || '') };
    }
  };
  /** 中转站那种"通用异步口"：不分家，`POST {地址}/media/generate` 提交（model 就传视频模型名）、
      `GET {地址}/media/status?task_id=…` 轮。这条是照着他那家（api.lk888.ai）自己在回话里写的话接的：
      「本平台不提供 OpenAI 视频格式端点…视频生成请使用平台异步端点：POST /v1/media/generate 提交，
      GET /v1/media/status?task_id=xxx 轮询结果」。
      ⚠ 它排在每一家的**最后一套**：先按官方形状打，官方那几条被回 404（这家没开官方口）才落到这一条。
      请求体字段名它没写在回话里，所以读回话时几种常见位置都认一遍；真被拒了原文整份留在现场里。 */
  var F_MEDIA = {
    key: 'media', tag: '中转站的通用异步口：POST {地址}/media/generate → GET {地址}/media/status?task_id=…',
    /* ⚠ 挂了参考图就**跳过这一套**（#316 的口径）：这一套的收图字段名没有任何一家回话点过名，
       硬塞进去最坏的情况是它**收下那一发、把图悄悄丢了**出一段没人要的片子还照扣一次费 ——
       那比不发还糟。所以宁可跳过并在报错里点名，也不猜。 */
    noRefs: '中转站那个通用异步口（/media/generate）收参考图的字段名还没哪家回话点过名',
    submits: function (acc) {
      var b = baseOf(acc);
      return uniqCands(uniqRoots([b, originOf(b)]).map(function (r) {
        var root = withVer(r, '/v1');
        return { root: root, url: root + '/media/generate' };
      }));
    },
    body: function (acc, prompt, g) {
      var mm = AC.ai.modelFor(acc, g, 'video'), vp = AC.ai.videoParams(g.ratio);
      var body = { model: mm.model, prompt: prompt, content: [{ type: 'text', text: prompt }],
        ratio: AC.ai.pickRatio(vp.ratio),
        resolution: AC.ai.videoRes(acc, g, mm.model).resolution };
      var dur = AC.ai.videoDur(acc, g, mm.model, prompt);
      if (dur) body.duration = dur;
      return body;
    },
    idOf: function (j) {
      var d = j.data || j.result || j.output || {};
      return String(j.task_id || j.id || d.task_id || d.id || (Array.isArray(j.data) ? '' : '') || '');
    },
    polls: function (at, id) {
      var q = encodeURIComponent(id);
      return [at.root + '/media/status?task_id=' + q, at.root + '/media/' + q];
    },
    errOf: function (j) {
      if (j.error && (j.error.message || j.error.code)) return String(j.error.message || j.error.code);
      if (j.code && String(j.code) !== '0') return String(j.code) + ' ' + String(j.message || j.msg || '');
      if (isFail(stOf(j.status || (j.data && j.data.status))) && (j.message || j.msg)) return String(j.message || j.msg);
      return '';
    },
    read: function (j, id) {
      /* 通用异步口也可能回成任务清单（MiniMax 那家就是这样）：先按号挑，挑不到照实说 */
      var t = taskOf(j, id), d = t.项 || j.result || j.output || j;
      var url = d.video_url || d.url || d.video || j.video_url || '';
      /* 地址也可能塞在数组里（videos / results / urls 这几种写法都见过） */
      var arr = d.videos || d.results || d.urls || j.videos || [];
      if (!url && Array.isArray(arr) && arr.length) {
        var one = arr[0];
        url = typeof one === 'string' ? one : (one.video_url || one.url || one.video || '');
      }
      return { status: stOf(d.status || j.status), url: String(url || ''), file: String(d.file_id || ''),
        没对上: !!t.清单 && !t.项, 几条: t.清单 ? (((j && (j.items || j.data || j.tasks)) || []).length || 0) : 0,
        err: String((d.error && (d.error.message || d.error.code)) || d.failed_message || '') };
    }
  };
  /* OpenAI 那一套视频口：`POST {地址}/videos` → `GET {地址}/videos/{号}` → 成片**不是地址、是字节流**，
     要 `GET {地址}/videos/{号}/content` 带着密钥去下。
     2026-10-30 23:2x 他给的截图里那行「端点 openai-video」就是这一套 —— New API 那种网关把各家视频模型
     都包装成 OpenAI 的形状卖，所以 MiniMax 官方那套 `/video_generation` 在它身上全是 404，
     而拿假号去探 `/v1/videos/{号}` 会回 401、`/content` 会回 502「no cdn url」（= 路由真在）。
     ⚠ 官方文档写的是 multipart/form-data（`input_reference` 是个文件），我们这一版**先发 JSON**、
       而且只发 `{model, prompt, seconds}` 三样：`size` 那些取值我没实测到，宁可不带（文档说默认为空），
       成不成由它自己回话点名 —— 400 不建任务、不扣费，正是用来问字段名的（上次 ratio 就这么定的）。
       ⚠ 收参考图那一档**已接上**（#320）：字段名不是猜的，是这家网关自己的插件源码写的，见下面 refs 那段。 */
  var F_OVIDEO = {
    key: 'ovideo', tag: 'OpenAI 那一套视频口：POST {地址}/videos → GET {地址}/videos/{号} → /content 下字节',
    submits: function (acc) {
      /* 候选要的是 {root, url} 那种形状（root 给 polls/content 拼查询地址用） */
      var b = baseOf(acc), o = originOf(b), out = [], 见 = {};
      uniqRoots([b, o ? o + '/v1' : '']).forEach(function (r) {
        var u = r + '/videos';
        if (!见[u]) { 见[u] = 1; out.push({ root: r, url: u }); }
      });
      return out;
    },
    body: function (acc, prompt, g) {
      var mm = AC.ai.modelFor(acc, g, 'video');
      var body = { model: mm.model, prompt: prompt };
      var sec = AC.ai.videoDur(acc, g, mm.model, prompt);
      /* 它要的是字符串秒数（"4" / "8" / "12"），面板给的是数字 */
      if (sec) body.seconds = String(sec);
      return body;
    },
    /* #320 参考图进这一套。字段名来自**这家网关自己的插件源码**（开源 QuantumNous/new-api，
       plugins/tasks/hailuo.js · alibaba.js · sora.js 里 `protocols.openai_video.decodeRequest`），不是我编的：
       · MiniMax-H3：`metadata.content` 是整套多模态直通 —— 正好就是我们 #316 给官方 /v2 那套用的
         `[{type:'text'},{type:'image_url',image_url:{url},role:'reference_image'}]`（它限参考图 9 张，跟我们同一档）；
       · 万相 wan3.0：`media:[{type:'reference_image',url}]`（它限 10 张，且**首帧和参考图不许混**）；
       · 其余（方舟/可灵/认不出家）：只认 `input_reference` 那一张，而且网关把它当**首帧**用（不是"参考图"）
         → 带第一张，其余几张在 `sent.参考图.说明` 里点名 —— 不许悄悄丢（#316 的口径）。
       ⚠ 全是 **JSON 字段**：这一套不收 multipart 文件（万相那条插件明写「Alibaba requires image references
         to be URLs」，海螺那条只允许一个名为 input_reference 的文件）→ 我们那串 `data:image/…;base64,` 照旧发。 */
    refs: function (b, urls, ctx) {
      var fam = (ctx && ctx.fam) || '';
      if (fam === 'minimax') {
        b.metadata = { content: [{ type: 'text', text: String((ctx && ctx.prompt) || '') }].concat(
          urls.map(function (u) { return { type: 'image_url', image_url: { url: u }, role: AC.ai.REF_ROLE }; })) };
        return '';
      }
      if (fam === 'wan') {
        b.media = urls.map(function (u) { return { type: AC.ai.REF_ROLE, url: u }; });
        return '';
      }
      b.input_reference = urls[0];
      return urls.length > 1 ? ('这一套我只问到一张的字段（input_reference，而且它是**首帧**不是参考图）：' +
        '带了第 1 张，其余 ' + (urls.length - 1) + ' 张没进这一发') : '';
    },
    idOf: function (j) {
      var d = (j && j.data) || (j && j.output) || {};
      return String(j.id || j.video_id || j.task_id || d.id || d.video_id || '');
    },
    polls: function (at, id) { return [at.root + '/videos/' + encodeURIComponent(id)]; },
    /** 这一套的成片没有地址可给：状态 completed 之后要拿号去 /content 下字节（带密钥） */
    content: function (at, id) { return at.root + '/videos/' + encodeURIComponent(id) + '/content'; },
    errOf: function (j) {
      if (j.error && (j.error.message || j.error.code)) return String(j.error.message || j.error.code);
      var e = j.error || {};
      if (j.message || j.msg) return String(j.message || j.msg);
      return String(e.message || e.code || '');
    },
    read: function (j) {
      var d = (j && j.data) || j || {};
      var url = d.video_url || d.download_url || d.url || j.video_url || j.download_url || j.url || '';
      return { status: stOf(d.status || j.status), url: String(url || ''), file: '',
        err: String((d.error && (d.error.message || d.error.code)) || (j.error && j.error.message) || '') };
    }
  };

  /** 百炼那一套的"根"住在哪里：地址里写了 /api/vN 的就用它；写了 /vN 的（OpenAI 兼容口那种）
      既补一份 /api/v1（官方那个根），也留原样（有的中转站把整段路径接在自己 /v1 后面）。 */
  function dashRoots(b) {
    var out = [];
    uniqRoots([b, originOf(b)]).forEach(function (r) {
      if (/\/api\/v\d+$/i.test(r)) out.push(r);
      else out.push(r.replace(/\/v\d+$/i, '') + '/api/v1');
      out.push(r);
    });
    return uniqRoots(out);
  }

  AC.ai.VIDEO_FORMS = { ark: F_ARK, minimax: F_MINIMAX, dashscope: F_DASH, kling: F_KLING,
    media: F_MEDIA, ovideo: F_OVIDEO };
  /* 一家给几套写法：第一条是它官方那一套，后面的留给"把它转售/代理"的中转站
     （百炼现在就把 MiniMax H3 挂在它自己那套 video-synthesis 下面；api.lk888.ai 那种只开它自己那套
     通用异步口 /media/generate —— 所以每一家最后都挂一份 F_MEDIA，官方那几条被回 404 才落到它）。
     ⚠ 只有 HTTP 404 / 405 才换下一条 —— 那是对面说"这个地址没这个口"，任务没建成、没扣费；
     401 / 400 / 429 / 5xx 一律当场停（审计 B10：那一发可能已经真生成了，补第二发就是扣两次）。 */
  AC.ai.VIDEO_SHAPE = [
    { name: 'MiniMax', fam: 'minimax', hit: /minimax|hailuo|海螺/i, forms: [F_MINIMAX, F_DASH, F_MEDIA, F_OVIDEO] },
    { name: '万相 wan', fam: 'wan', hit: /wan[\s._-]*\d|wanx|tongyi|通义|dashscope|aliyun|百炼/i, forms: [F_DASH, F_MEDIA, F_OVIDEO] },
    { name: 'Kling', fam: 'kling', hit: /kling|可灵/i, forms: [F_KLING, F_MEDIA, F_OVIDEO] },
    { name: 'Seedance', fam: 'ark', hit: /seedance|jimeng|即梦|volc|ark|doubao|豆包/i, forms: [F_ARK, F_MEDIA, F_OVIDEO] }
  ];
  /* 认不出是哪一家 = 照方舟那一套发（2026-10-30 之前一直就是这个行为，别处还指着它），
     它被回"没这个口"再落到通用异步口。
     拼法跟 resFamily 一样：实际发出去的 ID + 面板选的那条 + 账号名。 */
  AC.ai.videoShape = function (acc, g, model) {
    var s = [model, g && g.model, acc && acc.name].filter(function (x) { return !!x; }).join(' ');
    for (var i = 0; i < AC.ai.VIDEO_SHAPE.length; i++) {
      if (AC.ai.VIDEO_SHAPE[i].hit.test(s)) return AC.ai.VIDEO_SHAPE[i];
    }
    return { name: '', fam: '', forms: [F_ARK, F_MEDIA, F_OVIDEO] };
  };

  /** 只发一次拿 JSON：图片链路要把 data 转成图，任务接口不需要。
      POST 一律走并发闸（提交视频任务是**真扣费**的一发，不许几十发同时打过去），
      GET 轮状态不进闸（那是查询，不扣费、也便宜）。
      extra：这一家额外要的请求头（百炼那套视频口非带 X-DashScope-Async: enable 不可）。 */
  /** 回话开头是网页标记 = 这个地址被前端页面兜底了，压根没进 API 路由。
      ⚠ 这类网关的 404 还会带上方法名（「Invalid URL (GET /v1/…)」），所以**用 GET 探不出 POST 口开没开** ——
      只能看它回的是 JSON 还是 HTML。 */
  function looksLikeWebPage(t) { return /^\s*<(!doctype\s+html|html|head|body)/i.test(String(t || '')); }

  AC.ai.json = function (method, url, acc, payload, onQueue, timeoutMs, extra) {
    function send() {
      var headers = Object.assign({ 'Content-Type': 'application/json', Authorization: 'Bearer ' + acc.apiKey }, extra || {});
      var raw = payload === undefined ? undefined : JSON.stringify(payload);
      var d = AC.desktopApi();
      var isGet = method === 'GET';
      var ms = timeoutMs || (isGet ? API_MS.poll : API_MS.videoSubmit);
      var call;
      if (!AC.forceWeb && d && (isGet ? d.httpGet : d.httpPost)) {
        call = isGet ? d.httpGet(url, headers, ms) : d.httpPost(url, headers, raw, ms);
      } else {
        call = AC.ai.fetchTimed(url, { method: method, headers: headers, body: raw }, ms).then(function (res) {
          return res.text().then(function (t) { return { ok: res.ok, status: res.status, text: t }; });
        });
      }
      return call.then(function (r) {
        var j = null;
        try { j = JSON.parse(r.text); } catch (e) { void e; }
        if (!r.ok) {
          var msg = (j && ((j.error && (j.error.message || j.error.code)) || j.message)) || ('HTTP ' + r.status);
          /* status 要带回去：404 / 405 是"这个地址没这个口"，别的和"地址写错了"要分开报 */
          return { ok: false, status: r.status, error: msg, raw: String(r.text).slice(0, 4000) };
        }
        var 原文 = String(r.text == null ? '' : r.text);
        var 是网页 = looksLikeWebPage(原文);
        if (是网页 || !j) {
          /* 200 不等于打中了。这类网关（New API 那一套开源中转站）把**没路由到的地址全交给前端页面**，
             POST 过去回你 200 + 一段 HTML：任务根本没建、一分钱没扣，可我们上一版把它当"发出去了"，
             只在后面留一句"接口没给任务 ID"，还把原文丢了（他 22:32 那份现场里 `raw` 就是 `{}`，白绕一圈）。
             判成"这个地址没这个口" = 跟 404 同一类，允许换下一套写法 / 下一个根。 */
          return { ok: false, status: r.status, 口没有: true, 是网页: 是网页, raw: 原文.slice(0, 4000),
            error: 是网页 ? '这个地址回的是**网页**（前端首页），不是接口回话 —— 它没把这个地址路由到 API'
              : '这个地址回 HTTP 200，可回话不是 JSON，读不出内容' };
        }
        return { ok: true, json: j, raw: 原文.slice(0, 4000) };
      }, function (e) {
        return { ok: false, error: (e && e.message) || String(e) };
      });
    }
    if (method !== 'POST') return send();
    return apiGate(onQueue).then(function (release) {
      return send().then(function (r) { release(); return r; },
        function (e) { release(); throw e; });
    });
  };

  /** 「设置 · 模型API」那两颗钮（检测 / 同步模型）共用：GET {地址}/models。
      只认「地址 + 密钥」这一件事，不分方舟还是 OpenAI 兼容。
      地址末尾漏了 /v1 的（很多人从中转站文档里只复制到域名）第一次会 404，所以再补一次 { origin }/v1/models。 */
  AC.ai.check = function (acc, base) {
    var b = String(base || (acc && acc.base) || '').replace(/\/+$/, '');
    if (!b) return Promise.resolve({ ok: false, error: '没有接口地址' });
    if (!acc || !acc.apiKey) return Promise.resolve({ ok: false, error: '没有 API Key' });
    var tries = [b];
    var m = /^(https?:\/\/[^/]+)/i.exec(b);
    if (m && !/\/v\d[^/]*$/i.test(b)) tries.push(m[1] + '/v1');
    var got = null;
    function at(i) {
      if (i >= tries.length) return got || { ok: false, error: '404：这个地址没有 /models 这个口（有的服务商确实不开），点「+」自己填模型 ID', base: b };
      return AC.ai.json('GET', tries[i] + '/models', acc).then(function (r) {
        if (!r.ok) {
          /* 连不上 / 401 / 403 这些不用换地址试了，就是地址或密钥本身不对 */
          if (r.status && r.status !== 404 && r.status !== 405) return { ok: false, error: r.error, base: tries[i], status: r.status };
          return at(i + 1);
        }
        got = { ok: true, count: 0, ids: [], base: tries[i] };
        var j = r.json || {};
        var arr = j.data || j.models || j.result || j.body || [];
        if (!Array.isArray(arr)) arr = [];
        arr.forEach(function (x) {
          /* 三种常见形状：对象 {id|name|model}、纯字符串、方舟那种 {model: '...'} */
          var id = typeof x === 'string' ? x : (x && (x.id || x.name || x.model || x.model_name));
          if (id && got.ids.indexOf(String(id)) < 0) got.ids.push(String(id));
        });
        got.count = got.ids.length;
        if (!got.count) { got.error = '地址通了，但它给的模型列表是空的'; }
        return got;
      });
    }
    return at(0);
  };

  /** 从模型 ID 猜它是出图 / 出视频 / 写字的：新拉到的 ID 三个标记都空着的话，面板下拉就永远对不上号。
      猜错不要紧 —— 卡上那三颗胶囊就是给人改的，这里只是让"拉完就能直接用"成立。
      写字这一档反过来认：先排掉所有明显是图/视频/向量的名字，再要求它像个对话模型
      （不然一条 'gpt-4o-vision' 之类会被三档同时点亮）。 */
  AC.ai.kindOf = function (id) {
    var s = String(id || '').toLowerCase();
    /* 视频那一批要认出四家的写法（用户 2026-10-30 要接上 Seedance / MiniMax / 万相 / Kling）：
       minimax 家的视频模型 ID 常写成 minimax-h3、MiniMax-Hailuo-02，万相写成 wan3.0-t2v / wan2.6-i2v，
       光看老的几个关键词会认成"不是视频"，结果设置里同步完，视频节点的模型下拉里就没这一条。 */
    var media = /(image|seedream|dall[-_.]?e|gpt-image|flux|stable|imagen|sd-|draw|jimeng[-_.]?(t2i|i2i)|video|seedance|sora|kling|veo|wan[\s._-]?\d|wanx|hailuo|minimax[-_.]?h\d|t2v|i2v|animat|embed|whisper|tts|asr)/;
    return {
      image: /(image|seedream|dall[-_.]?e|gpt-image|flux|stable|imagen|sd-|draw|jimeng[-_.]?(t2i|i2i))/.test(s) && !/video/.test(s),
      video: /(video|seedance|sora|kling|veo|wan[\s._-]?\d|wanx|hailuo|minimax[-_.]?h\d|t2v|i2v|animat)/.test(s),
      text: !media.test(s) && /(gpt[-_.]|chatgpt|^o[1-9](?:[-_.]|$)|claude|gemini|deepseek|qwen|llama|moonshot|kimi|hunyuan|doubao|ernie|spark|glm|grok|mistral)/.test(s)
    };
  };

  /** 拉到的模型 ID 并进账号清单：已有的保留它们的「图片 / 视频 / 文本」标记，
      新 ID 按名字自动猜一个（没猜中的三个都不勾，等用户点）；接口没给但用户手工加过的也不许丢 */
  AC.ai.mergeModels = function (acc, ids) {
    var old = {};
    ((acc && acc.models) || []).forEach(function (m) { if (m && m.id) old[m.id] = m; });
    var out = (ids || []).map(function (id) {
      /* 凡是 {地址}/models 给回来的都记一笔 fromApi ——「图片模型 / 视频模型 / 文本模型」那三页的绿点就认这个，
         手动点「+」填的 ID 没这个记号，所以不亮。手填过的那条要是这次接口也给了它，就当被读到了。 */
      var o = old[id];
      /* 老记录整个留着（备注、那颗停用开关都挂在上面），只按接口给回来的事实刷新 fromApi 和三个能力位。
         ⚠ 三个标记**全空**的那条 = 当年猜不出家、留给用户自己勾的（minimax-h3 在 2026-10-30 之前就是这么
         躺在「视频模型」那一页外面的）：这次重新猜一遍，不然我改了认法，也得他逐条手工勾一次才用得上。
         只要有一位是他勾过的（true）就照旧的走 —— 他手动关掉的那条不许被自动猜的结果又点回来。 */
      if (o) {
        var k0 = (o.image || o.video || o.text) ? null : AC.ai.kindOf(id);
        return Object.assign({}, o, { id: String(id), image: k0 ? k0.image : !!o.image,
          video: k0 ? k0.video : !!o.video, text: k0 ? k0.text : !!o.text, fromApi: true });
      }
      var k = AC.ai.kindOf(id);
      return { id: String(id), image: k.image, video: k.video, text: k.text, fromApi: true };
    });
    Object.keys(old).forEach(function (id) {
      var have = out.some(function (m) { return m.id === id; });
      if (!have) out.push(old[id]);
    });
    return out;
  };

  /** 面板上「16:9 / 2K」这种写法拆成接口要的两个字段 */
  AC.ai.videoParams = function (ratio) {
    var p = String(ratio || '').split('/');
    var key = (p[0] || '').trim();
    /* 视频接口只认具体比例，「自动」这种不是比例的字得先落回 16:9，不然整单会被拒 */
    if (!/^\d+:\d+$/.test(key)) key = '16:9';
    var q = String(p[1] || '').trim().toUpperCase();
    return { ratio: key, resolution: q === '2K' || q === '4K' ? '1080p' : '720p' };
  };

  /* 视频「分辨率」按模型家族给档（用户 2026-10-18）：Seedance 和万相 wan3.0 = 480p / 720p / 1080p（默认 720p），
     MiniMax = 768p / 1080p / 2K（默认 768p）。认不出来的模型 = null → 面板那颗灰着写「无」，
     请求里继续按「比例」里那档 2K 推（= 加这颗之前一直在发的行为），不瞎猜一个值给接口。
     认法：把模型 ID 和这张卡用的账号名拼一起找关键词 —— MiniMax 家的视频模型 ID 常写成
     MiniMax-Hailuo-02 / T2V-01 这种，光看 ID 不一定带 minimax 三个字。**要加一家只改这张表。** */
  /* ---------------- #506（用户 2026-11-16 点名，走「甲」：不加新控件，从模型 ID 认版本）----------------
     **一张表同时给「分辨率可选档 + 默认档」和「时长 min/max」** —— 原来那是两张表（下面 `RES_FAMILY`
     和更下面的 `DUR_FAMILY`），两张表各写一份正则就会分叉：Seedance 在分辨率表里**根本没有 2.5 这一行**
     （所有 seedance 一律给 480p/720p/1080p），MiniMax 把 H3 和老 Hailuo 混成一行给（H3 其实只有 768P/2K、
     根本没有 1080P）。这次逐家核官方文档就是为了让这两处不再各说各话。
     ⚠ 顺序 = **从具体到宽**：带后缀的那几档（flash / fast / mini / max / lite / highspeed / prime / omni /
       turbo）必须排在同代"标准版"那一行**之前**，否则 `doubao-seedance-2-0-fast-260128` 会被标准行先抓走。
     ⚠ 大小写**照各家官方 Enum 原样写**（这是这次核出来的一条硬事实，不能全局统一）：
       Seedance 与可灵写小写 `720p / 1080p / 4k`；MiniMax 与万相写大写 `768P / 1080P / 2K / 480P`。
     ⚠ 表里**没有**的（Hailuo-02 / T2V-01 / kling-v2-master / Seedance 1.0 pro…）一律落回下面两张旧表，
       行为与今天一字不差 —— 那些档我这次没逐页复核（只有 subagent 那份抄录），不拿没核过的值去改已经在跑的东西。
     ⚠ 他给的清单里 Seedance **2.5 标准版不含 4k**，而方舟接口页的 Enum 写的是 `480p、720p、1080p、4k`
       （2.0 标准版两边一致都有 4k）。这里**照他的口径钉**，差异记在这一行：中转站若放行，
       给 2.5 标准版补回 `'4k'` 只改下面那一行。 */
  AC.ai.VID_VERSIONS = [
    /* —— Seedance 2.5 —— */
    { name: 'Seedance 2.5 Flash', hit: /seedance[\s._-]*2[.\-_]?5[\w\s._-]{0,10}?flash/i,
      list: ['480p', '720p'], def: '720p', min: 4, max: 30 },
    { name: 'Seedance 2.5', hit: /seedance[\s._-]*2[.\-_]?5/i,
      list: ['480p', '720p', '1080p'], def: '720p', min: 4, max: 30 },
    /* —— Seedance 2.0 —— */
    { name: 'Seedance 2.0 Fast', hit: /seedance[\s._-]*2[.\-_]?0[\w\s._-]{0,10}?fast/i,
      list: ['480p', '720p'], def: '720p', min: 4, max: 15 },
    { name: 'Seedance 2.0 Mini', hit: /seedance[\s._-]*2[.\-_]?0[\w\s._-]{0,10}?mini/i,
      list: ['480p', '720p'], def: '720p', min: 4, max: 15 },
    { name: 'Seedance 2.0', hit: /seedance[\s._-]*2[.\-_]?0/i,
      list: ['480p', '720p', '1080p', '4k'], def: '720p', min: 4, max: 15 },
    /* —— MiniMax H3 ——
       ⚠ 后缀前面**只许是分隔符**（`[\s._-]*`），不许是"往后随便跳八个字符再找 max"：上一版写
         `h3[\w\s._-]{0,8}?max`，而认家族时喂进去的那串是「实际模型 ID + 面板那条 + **账号名**」拼起来的 ——
         账号叫 "MiniMax 07" 的话，`minimax-h3 … MiniMax` 里的 `h3` 后面隔一个空格就撞上 "Max"，
         于是标准版被读成 **H3-Max** 那一档：默认档从 768P 掉到 480P、区间从 4~15 变 5~15。
         自测两条请求体判据当场红给我看（真机上就是"面板写 768P、请求体发 480P"那种对不上的账）。
         尾巴再加 `(?![\w])`，免得 'max2' 这种也算命中。 */
    { name: 'MiniMax H3 Max', hit: /h3[\s._-]*max(?![\w])/i,
      list: ['480P', '768P'], def: '480P', min: 5, max: 15 },
    { name: 'MiniMax H3 Highspeed', hit: /h3[\s._-]*high[\s._-]?speed/i,
      list: ['480P', '768P'], def: '480P', min: 4, max: 15 },
    { name: 'MiniMax H3 Lite', hit: /h3[\s._-]*lite(?![\w])/i,
      list: ['480P', '768P'], def: '480P', min: 4, max: 15 },
    { name: 'MiniMax H3', hit: /minimax[\s._-]*h3|(?:^|[^\w])h3(?![\w])/i,
      list: ['768P', '2K'], def: '768P', min: 4, max: 15 },
    /* —— 万相 Wan 3.0 ——（Prime 他写"时长支持 30s"，我按**上限 30 秒**钉 —— 官方 API 页两版共用 `[2,30]`；
       若那意思是 Prime 只能 30 秒整，把 min 改成 30 就行，别的地方不用动）
       ⚠ 默认档**不跟官方**：官方默认 1080P，我们仍旧落 720P —— 卡片没挑过分辨率就被抬到最高档 = 白花钱白等久，
         跟 #501「5.5 排第二、第一条留给 Flash 保住默认档」是同一条理由。1080P 在清单里，他要就自己点。 */
    { name: '万相 wan3.0 Prime', hit: /wan[\s._-]*3[\w\s._-]{0,12}?prime/i,
      list: ['480P', '720P', '1080P'], def: '720P', min: 2, max: 30 },
    { name: '万相 wan3.0', hit: /wan[\s._-]*3/i,
      list: ['480P', '720P', '1080P'], def: '720P', min: 2, max: 30 },
    /* —— 可灵 Kling ——（分辨率官方 Enum 是小写；4.0 的 4K 官方写"coming soon"、接口 Enum 里没有，所以不给）
       ⚠ 中间那段字符类**必须容得下版本号自己的数字**：上一版写成 `[^a-z0-9]{0,8}`，于是
         `kling-4.0-flash` 里那个 `0` 把匹配挡断、`wan3.0-video-prime` 同理 —— 四个带后缀的 ID 全落回
         "标准版"那一行（离线拿真 ID 喂才抓得到，`--check` 和肉眼都看不出来）。 */
    { name: 'Kling 4.0 Flash', hit: /kling[\s._-]*4[\w\s._-]{0,10}?flash/i,
      list: ['720p'], def: '720p', min: 3, max: 20 },
    /* 默认档同上：官方 4.0 写 1080p，我们仍旧落 720p（没挑过不抬档） */
    { name: 'Kling 4.0', hit: /kling[\s._-]*4/i,
      list: ['720p', '1080p'], def: '720p', min: 3, max: 30 },
    { name: 'Kling 3.0 Turbo', hit: /kling[\s._-]*3[\w\s._-]{0,10}?turbo/i,
      list: ['720p', '1080p'], def: '720p', min: 3, max: 15 },
    { name: 'Kling 3.0 Omni', hit: /kling[\s._-]*3[\w\s._-]{0,10}?omni/i,
      list: ['720p', '1080p', '4k'], def: '720p', min: 3, max: 15 },
    { name: 'Kling 3.0', hit: /kling[\s._-]*3/i,
      list: ['720p', '1080p', '4k'], def: '720p', min: 3, max: 15 }
  ];

  AC.ai.RES_FAMILY = [
    { name: 'Seedance', hit: /seedance/i, list: ['480p', '720p', '1080p'], def: '720p' },
    { name: '万相 wan3.0', hit: /wan[\s._-]*3/i, list: ['480p', '720p', '1080p'], def: '720p' },
    { name: 'MiniMax', hit: /minimax|hailuo/i, list: ['768p', '1080p', '2K'], def: '768p' },
    /* 可灵不给分辨率数值，给的是档位（std / pro）：面板这一栏挑出来的 720p / 1080p 在下单那边翻成 mode
       （见 AC.ai.VIDEO_FORMS.kling）。只列这两档是因为它就只有这两档。
       ⚠ 这一行现在只兜**没进上面 VID_VERSIONS 的老可灵 ID**（kling-v2-master 这些）；
         4.0 / 3.0 那几代走上面那张表。官方新文档里 `mode: std/pro` 这一套已经没有了 ——
         但那是"改请求体发什么字段"，比"面板给哪几档"风险高一档，**这一轮没动**，等点头再改。 */
    { name: 'Kling', hit: /kling|可灵/i, list: ['720p', '1080p'], def: '720p' }
  ];

  AC.ai.resForModel = function (text) {
    var s = String(text || '');
    /* #506：先查那张"按版本"的新表 —— 命中就它给（分辨率 + 时长同一行，两处不可能分叉）；
       没命中才落回下面这张按家族的旧表（Hailuo / 老可灵 / Seedance 1.0 这些的行为一字不变）。 */
    for (var w = 0; w < AC.ai.VID_VERSIONS.length; w++) {
      if (AC.ai.VID_VERSIONS[w].hit.test(s)) return AC.ai.VID_VERSIONS[w];
    }
    for (var i = 0; i < AC.ai.RES_FAMILY.length; i++) {
      if (AC.ai.RES_FAMILY[i].hit.test(s)) return AC.ai.RES_FAMILY[i];
    }
    return null;
  };

  /** 认这一单用的是哪一家：只看「实际发出去的模型 ID + 面板选的那条 + 账号名」。
      账号名也算进来是因为 MiniMax 那家的模型 ID 常写成 Hailuo-02 / T2V-01，认不出"minimax"三个字。
      **故意不看 acc.videoModel**：那只是"面板没选时发哪条"的兜底，它自己已经进了 model 这一项 ——
      再单独看一眼会变成"账号里存过 seedance 的 ID，面板换成别家也照 Seedance 给档"（踩过）。 */
  AC.ai.resFamily = function (acc, g, model) {
    return this.resForModel([model, g && g.model, acc && acc.name]
      .filter(function (s) { return !!s; }).join(' '));
  };

  /** 这一单实际发出去的分辨率：认得出模型家族就照面板那颗（没挑过用这一家的默认档），
      认不出就照「比例」里那档推。请求体和报账那份都问这一个函数，别两处各算一遍算歪。 */
  AC.ai.videoRes = function (acc, g, model) {
    var fam = this.resFamily(acc, g, model), vp = this.videoParams(g.ratio);
    if (!fam) return { resolution: vp.resolution, from: '' };
    return { resolution: (g && g.res && fam.list.indexOf(g.res) >= 0) ? g.res : fam.def, from: fam.name };
  };

  /* 视频「时长」的可选区间同样按模型家族给（用户 2026-10-18）：Seedance 2.0 和 MiniMax = 4~15 秒，
     Seedance 2.5 = 4~30 秒，万相 wan3.0 最长 30 秒（他只说了上限，下限跟其余几家一样取 4）；
     默认档不分家，一律 15 秒。认不出来的（Seedance 1.0 那一代、kling 这些）照旧的 2~15，
     不动别处行为。**要加一家只改这张表。** */
  AC.ai.DUR_DEF = 15;
  AC.ai.DUR_RANGE = { name: '', min: 2, max: 15 };
  /* 「Muse生成」这一条**不按模型家族给区间**：那一页没有模型下拉（#347 他点名把那颗去掉了），
     面板选的秒数唯一的出口是提示词末尾那句「视频时长X秒」（见 genPanel 的 vidTail）。
     他 2026-11-12 点名这一条的档位：最长能到 60 秒、默认落 10 秒。
     ⚠ def 单独挂在这一档上，别去改全局那个 15（豆包/API 那两条的默认档还是 15）。 */
  AC.ai.DUR_MUSE = { name: 'Muse', min: 4, max: 60, def: 10, 话: 'Muse 这一条能出 ' };
  /** 这一单的默认档：Muse 那条 10 秒，其余一律 15 秒。区间跟默认分开给 ——
      拿 `AC.clamp(DUR_DEF, dr.min, dr.max)` 当默认会说不清"这 10 秒是谁定的"。 */
  AC.ai.durDefault = function (g) {
    return (g && g.chan === 'muse') ? AC.ai.DUR_MUSE.def : AC.ai.DUR_DEF;
  };
  AC.ai.DUR_FAMILY = [
    { name: 'Seedance 2.5', hit: /seedance/i, ver: 2.5, min: 4, max: 30 },
    /* 这一行是 Seedance 其余那几代（2.0 / 1.0）的兜底，所以名字不写死成 2.0 —— 面板那行灰字会照着报 */
    { name: 'Seedance', hit: /seedance/i, min: 4, max: 15 },
    { name: '万相 wan3.0', hit: /wan[\s._-]*3/i, min: 4, max: 30 },
    { name: 'MiniMax', hit: /minimax|hailuo/i, min: 4, max: 15 },
    /* 可灵文档里 duration 只给两档（"5" / "10"，秒数还得写成字符串），所以区间就是 5~10：
       分镜卡上写着 15 秒的那种会被夹到 10 —— 面板那行灰字会当场报"这一家（Kling）能出 5~10 秒"，
       不偷偷发一个它不认的数。 */
    { name: 'Kling', hit: /kling|可灵/i, min: 5, max: 10 }
  ];

  /* 模型名里第一个「数字 . - _ 数字」就当版本号：'Seedance 2.5' 和 'doubao-seedance-2-5-251015'
     都读成 2.5。日期尾巴（250528）几位连在一起、中间没分隔，不算版本。 */
  AC.ai.modelVersion = function (text) {
    var m = /(\d)[.\-_](\d)/.exec(String(text || ''));
    return m ? parseFloat(m[1] + '.' + m[2]) : 0;
  };

  /* 表里带 ver 的那一行只认这一个版本（Seedance 2.5 能出 30 秒，2.0 不能），
     排在它前面的行没命中就往下落，所以 2.5 那一行必须写在 Seedance 那一行之前。 */
  AC.ai.durForModel = function (text) {
    var s = String(text || ''), v = AC.ai.modelVersion(s);
    /* #506：跟 resForModel **同一张表、同一行**（命中就返回那个对象，它同时带 list/def 和 min/max）——
       这样"面板给的分辨率档"和"面板给的时长区间"永远出自一行，不会再出现"2.5 在时长表里有 30 秒、
       在分辨率表里却被当成 2.0"那种分叉。没命中才落回下面这张按家族的旧表。 */
    for (var w = 0; w < AC.ai.VID_VERSIONS.length; w++) {
      if (AC.ai.VID_VERSIONS[w].hit.test(s)) return AC.ai.VID_VERSIONS[w];
    }
    for (var i = 0; i < AC.ai.DUR_FAMILY.length; i++) {
      var f = AC.ai.DUR_FAMILY[i];
      if (!f.hit.test(s)) continue;
      if (f.ver && f.ver !== v) continue;
      return f;
    }
    return null;
  };

  /** 这一单的时长区间：认得出家族用那一家的，认不出退回 2~15。
      面板滑杆、提示词里补的那一句、下单请求体四处都问它，别各算各的。
      拼法跟 resFamily 一样（实际发出去的 ID + 面板那条 + 账号名）。
      ⚠ 「Muse生成」这条先拦一道：那一页认不出"哪一家"（卡片上挂的模型名是豆包那套的默认档，
      拿它去比家族会把 Muse 报成「这一家（Seedance）能出 4~15 秒」—— 2026-11-12 实测到的就是这个），
      所以渠道是 muse 就直接给 Muse 那一档，不再看家族。 */
  AC.ai.durRange = function (acc, g, model) {
    if (g && g.chan === 'muse') return AC.ai.DUR_MUSE;
    var fam = this.durForModel([model, g && g.model, acc && acc.name]
      .filter(function (s) { return !!s; }).join(' '));
    return fam || AC.ai.DUR_RANGE;
  };

  /** 这一单实际发出去几秒（0 = 这个字段干脆不填）。面板那档优先，没选才看提示词里写的秒数；
      两边都夹进这一家的区间 —— 面板给不了、写着 30 秒却发 15 秒那种不一致就出在这里。 */
  AC.ai.videoDur = function (acc, g, model, prompt) {
    var dr = this.durRange(acc, g, model);
    var d = (g && g.duration) || this.secondsInText(prompt);
    return d ? AC.clamp(Math.round(d), dr.min, dr.max) : 0;
  };

  /* #316 参考图进请求体。连进来的图片卡是拿来**固定人物 / 场景 / 物品**的（他 2026-10-30 说的原话），
     所以进的是各家文档里的 reference_image 那一档 —— ⚠ **不是 first_frame**：那一档的意思是
     "这张图就是开场第一帧"，把他的分镜图钉成开场画面是另一回事，出片会整段从那张图动起。
     上限取两家里小的那个：MiniMax 参考图最多 9 张、万相 10 张；连进来超过就带前 9 张、多出来的照实点名。
     ⚠ 必须是 base64 的 dataURL：接口服务器在我们这台机器外面，读不到 acmedia:// 那种本地地址（#295 踩过）。 */
  AC.ai.REF_ROLE = 'reference_image';
  AC.ai.REF_MAX = 9;
  /** content 数组那一套（方舟 / MiniMax / 中转站通用异步口）：{type:'image_url', image_url:{url}, role} */
  AC.ai.refToContent = function (body, urls) {
    var c = body.content || (body.content = []);
    urls.forEach(function (u) { c.push({ type: 'image_url', image_url: { url: u }, role: AC.ai.REF_ROLE }); });
  };
  /** input.media 那一套（万相 / 百炼）：{type:'reference_image', url} */
  AC.ai.refToMedia = function (body, urls) {
    var m = body.input.media || (body.input.media = []);
    urls.forEach(function (u) { m.push({ type: AC.ai.REF_ROLE, url: u }); });
  };
  /** 现场里印"图进了体里哪一处"：一张 2K 图的 base64 是几兆字，整串抄进 json 就没法看了 ——
      只留头一段和长度，字段名和位置照抄（上一轮 `ratio` 就是靠这种印法才对上账的）。 */
  function maskImgBytes(items) {
    return String(JSON.stringify(items)).replace(/data:image\/[a-z+.-]+;base64,[A-Za-z0-9+/=]+/gi,
      function (m) { return m.slice(0, 22) + '…（base64 共 ' + m.length + ' 字，现场里截了）'; });
  }

  AC.ai.videoBody = function (acc, prompt, g) {
    var vp = this.videoParams(g.ratio);
    var mm = this.modelFor(acc, g, 'video');
    var body = {
      /* 面板的模型下拉说话才算（原来这行是 g.videoModel || acc.videoModel || acc.model，
         而 g.videoModel 从来没地方会写，等于账号里的 ID 永远压过面板） */
      model: mm.model,
      content: [{ type: 'text', text: prompt }],
      ratio: vp.ratio,
      resolution: this.videoRes(acc, g, mm.model).resolution
    };
    var dur = this.videoDur(acc, g, mm.model, prompt);
    if (dur) body.duration = dur;
    return body;
  };

  /** 接口那条等出片的总预算（毫秒）。2026-10-30 20:2x 他定的：**60 分钟** —— 15 秒的片子在 MiniMax
      那边排队十几分钟是常态，原来 10 分钟就判失败（"视频还没生成好，回传先断了"）。
      ⚠ 这条不许比豆包那一路等结果的预算短（`BUDGET.video.poll` = 15 分钟）：短了就会出现
      "接口那边还在 running、这张卡已经写失败"，而片子晚回来只算"晚到"被丢掉。
      面板那颗看门狗要走 `videoWatchMs()`，跟着这条往后放 —— 不然 16 分钟就把卡片放开，60 分钟的预算白给。 */
  AC.ai.VIDEO_WAIT_MS = 3600000;
  /** 面板那颗看门狗该给接口视频单多久：总预算 + 1 分钟余量（让"等满"那句由轮询自己说，不是看门狗抢答） */
  AC.ai.videoWatchMs = function () { return AC.ai.VIDEO_WAIT_MS + 60000; };
  /** 面板那颗看门狗该给这一单多久。豆包那一路照旧的三档（等结果 < 看门狗 < 一单占着窗口的上限）；
      ⚠ **接口那一路不占豆包窗口**，所以视频单要看门狗跟着接口的预算往后放（60 分钟 + 1 分钟）——
      不然还是 16 分钟就把卡片放开、把"再点一次"写给人看，而 40 分钟真回来的片子只算"晚到"被丢掉。 */
  AC.ai.watchMsFor = function (g, 这一单的参考) {
    var web = AC.webGen.budgetOf(g && g.kind).watch;
    /* Muse 那一条的链跟豆包不是同一条：它自己多一趟"把整段视频交给那一页的文件框"（#338），
       封顶按 AC.museWeb.chainMs 那份算 —— 看门狗只取两边大的那一档，绝不比这一单实际会跑的时间短。
       后面那 20 秒是**故意留的尾巴**：结果晚到一步，按规矩只算"晚到"被丢掉（他报过好几轮的就是这一类），
       所以看门狗必须比"一整单最长"还长一截，不能刚好顶在那条线上。 */
    if (g && g.chan === 'muse' && AC.museWeb.chainMs) return Math.max(web, AC.museWeb.chainMs(g.kind) + 20000);
    /* 豆包这一单要交**整段参考视频**（他 2026-11-05 点名）：回车之前多一趟"等它传完"（封顶 20 秒），
       这一段全落在原来那份 watch 里就会"看门狗先放手、片子晚到一步只算晚到被丢掉"（他报过好几轮的就是这一类）。
       判"这一单有没有视频"要看**起手抄进来的那份参考名单**（g.参考视频 那是面板后面才交给链路的，看门狗这一刻还没有）。 */
    if (g && g.chan !== 'muse' && g.chan !== 'api' && g.kind === 'text' && AC.webGen.视档 &&
      (这一单的参考 || []).some(function (r) { return r && r.type === 'video'; })) {
      var 档 = AC.webGen.视档();
      return Math.max(web, web + 档.封顶ms + 15000);
    }
    return (g && g.chan === 'api' && g.kind === 'video') ? Math.max(web, AC.ai.videoWatchMs()) : web;
  };

  /** 轮这一家的任务状态。polls() 给的是"同一套形状的几种问法"（MiniMax 官方把 task_id 写在查询串里、
      另一些文档写在路径尾巴上；可灵官方按类型问，有的中转站把它收成一个通用口），
      第一条问通了就记住它、后面每轮都问那一条 —— 不能每 5 秒重新探一遍地址。
      ⚠ 落到下一条只发生在 404/405（对面说"没这个口"）：轮询是 GET、不扣费，多问几条无害，
      但绝不把"任务还在排队"（200 + PENDING）当成"没这个口"。 */
  AC.ai.waitTask = function (acc, id, g, step, form, at) {
    var self = this, t0 = Date.now();
    /* 默认预算 = `VIDEO_WAIT_MS`（他 2026-10-30 20:2x 定的 60 分钟）。原来这里写死 10 分钟，
       比他 19:58 那一单实际排队的时间还短：接口那边任务还在 running，卡片已经写着失败了，
       片子晚回来只算"晚到"被丢掉。面板那颗看门狗跟着 `videoWatchMs()` 往后放，不抢答。 */
    var limit = (g && g.waitMs) || AC.ai.VIDEO_WAIT_MS, every = (g && g.pollMs) || 5000;
    var 轮了几次 = 0;
    form = form || AC.ai.VIDEO_FORMS.ark;
    at = at || { root: baseOf(acc) };
    var urls = (form.polls(at, id) || []).filter(function (u) { return !!u; });
    var 问顺 = 0;
    function ask(i) {
      if (i >= urls.length) {
        return Promise.resolve({ ok: false, error: '这几条问任务状态的地址它都不接：' + urls.join(' ｜ ') });
      }
      return self.json('GET', urls[i], acc).then(function (r) {
        /* 换下一条的判据跟提交那一发一样：404 / 405，或者**回的是网页/不是 JSON**（这类网关把没路由的
           地址全交给前端页面，回 200 + HTML —— 只认状态码就会把它当"这条问法通了、状态读不出来"一路空转到预算用完）。
           轮询是 GET、不扣费，多问几条无害。 */
        if (!r.ok && (r.status === 404 || r.status === 405 || r.口没有)) return ask(i + 1);
        if (r.ok) 问顺 = i;
        return r;
      });
    }
    /** MiniMax 老那一套：成功只回 file_id，下载地址要再问一次 files/retrieve */
    function 取文件(file) {
      if (!form.retrieves || !file) return Promise.resolve('');
      var cands = form.retrieves(at, file) || [];
      function go(i) {
        if (i >= cands.length) return Promise.resolve('');
        return self.json('GET', cands[i], acc).then(function (r) {
          if (!r.ok) return (r.status === 404 || r.status === 405) ? go(i + 1) : Promise.resolve('');
          var u = form.pickFile ? String(form.pickFile(r.json || {})) : '';
          return u ? Promise.resolve(u) : go(i + 1);
        });
      }
      return go(0);
    }
    function once() {
      return ask(问顺).then(function (r) {
        if (!r.ok) return r;
        轮了几次++;
        var j = r.json || {};
        var v = form.read(j, id) || {};
        var st = v.status || '', dump = String(JSON.stringify(j)).slice(0, 4000);
        if (isFail(st)) {
          var m = v.err || form.errOf(j) || (j.error && (j.error.message || j.error.code)) || j.message || st;
          return { ok: false, raw: dump, 口: form.tag, 问到: urls[问顺], 轮了几次: 轮了几次,
            error: '任务' + (st === 'unknown' ? '查不到（号可能过期了，或根本没建成）' : '失败/被取消') + '：' + m };
        }
        if (v.url) return { ok: true, videoUrl: v.url, usage: j.usage || null };
        /* OpenAI 那一套 completed 了也**不给地址**：成片要拿号去 /content 下字节（要带密钥）。
           认得出这一套的记号就是它有 `content()` 这个方法（别家都没有）。 */
        if (isDone(st) && form.content) {
          return { ok: true, videoUrl: form.content(at, id), 要带钥: true, usage: j.usage || null };
        }
        if (isDone(st) && v.file) {
          return 取文件(v.file).then(function (u) {
            if (u) return { ok: true, videoUrl: u, usage: j.usage || null };
            return { ok: false, raw: dump, 口: form.tag, 轮了几次: 轮了几次,
              error: '任务说成了，可它只给了文件号（' + v.file + '），再问 files/retrieve 也没拿到下载地址' };
          });
        }
        /* 认到"成功"却没有地址 = 这一家的回话形状我读错了。照实说并留原始返回，
           别让他对着一张写"还在等"的卡片干转到超时。 */
        if (isDone(st)) {
          return { ok: false, raw: dump, 口: form.tag, 问到: urls[问顺], 轮了几次: 轮了几次,
            error: '任务说成了，但回话里读不出成片地址（这一套形状：' + form.tag + '）' };
        }
        if (Date.now() - t0 > limit) {
          /* 话要说清到底卡在哪：状态读不出来 = 多半是它回话的形状我们没读对（比如回的是任务清单）；
             清单里没有我们这一单 = 它把号换了或还没挂出来。这两种都不许只留一句"状态未知"。 */
          var 多久 = limit >= 60000 ? Math.round(limit / 60000) + ' 分钟' : Math.round(limit / 1000) + ' 秒';
          var 卡在哪 = v.没对上 ? '它回的任务清单里没有我们这一单（号 ' + id + '，清单里 ' + (v.几条 || 0) + ' 条）'
            : (st ? '状态 ' + st : '回话里读不出状态（这一套形状：' + form.tag + '）');
          return { ok: false, raw: dump, 口: form.tag, 问到: urls[问顺], 轮了几次: 轮了几次,
            error: '等了 ' + 多久 + ' 还没出片（' + 卡在哪 + '，问 ' + 轮了几次 + ' 次，问的是 ' + urls[问顺] + '）' +
              '：接口那边可能还在生成，先别当失败重发（重发 = 同一句提示词扣两次费）—— ' +
              '可以去服务商后台看这一单，或把这份现场发我核对回话形状' };
        }
        step(st || (v.没对上 ? '清单里还没这一单' : 'queued'), Math.round((Date.now() - t0) / 1000));
        return new Promise(function (res) { setTimeout(res, every); }).then(once);
      });
    }
    return once();
  };

  /** 这一家的口全被回 404 时，顺手问一句"那你开哪些接口"（GET、不扣费、只打他自己配的那个地址）。
      他用的多是中转站，这类站会自己把开着的接口列出来（api.lk888.ai 的回话里就写着
      「可调 GET /v1/skills 查看所有可用接口」）—— 清单进现场，下一版照它给的形状写，不再靠猜。
      ⚠ 只问一次、15 秒封顶、任何错都当"它没列出来"交回空，绝不把这一手变成新的报错来源。 */
  AC.ai.probeSkills = function (acc) {
    var self = this, b = baseOf(acc), o = originOf(b);
    var urls = uniqRoots([b ? b + '/skills' : '', o ? o + '/v1/skills' : '']);
    if (!urls.length) return Promise.resolve({ 问: '', 状态: 0, 路径: [] });
    function at(i) {
      if (i >= urls.length) return Promise.resolve({ 问: urls[0], 状态: 0, 路径: [], 原文: '' });
      return self.json('GET', urls[i], acc, undefined, null, API_MS.poll).then(function (r) {
        if (!r.ok) return at(i + 1);
        var j = r.json || {}, t = String(JSON.stringify(j));
        /* 清单长什么样各家没准（有的是 ["…","…"]，有的是 [{path, method}]，有的整段是说明文字）：
           先把像路径的字符串抠出来，抠不到就把原文留在现场里，我看现场一样能认。 */
        var got = [], m, re = /\/[a-z0-9_\-\/:.{}]{3,}/gi;
        while ((m = re.exec(t))) { if (got.indexOf(m[0]) < 0) got.push(m[0]); }
        return { 问: urls[i], 状态: 200, 路径: got.slice(0, 60), 原文: t.slice(0, 6000),
          几条: (j.data && j.data.length) || (Array.isArray(j) ? j.length : 0) || got.length };
      });
    }
    return at(0);
  };

  /** New API 那一类网关有个**不要登录、不要密钥**的公开在售列表：`GET {域名}/api/rankings`
      （今晚就是靠它看出 jiulicm.cn 只在售 4 个图片模型 + 1 个文本模型，一个视频模型都没有）。
      视频那几套口全被回"没这个口"时顺手问一句，把结论直接写进气泡 ——
      ⚠ 它只统计"有人用过"的模型，所以"没看到视频"是**强提示、不是铁证**，话要这么说；问不到就照实说问不到。
      ⚠ 绝不把这一手变成新的报错来源：任何错都交回空。 */
  AC.ai.probeRankings = function (acc) {
    var o = originOf(baseOf(acc));
    if (!o) return Promise.resolve({ 问: '', 状态: 0 });
    var url = o + '/api/rankings';
    return this.json('GET', url, acc, undefined, null, API_MS.poll).then(function (r) {
      if (!r.ok) return { 问: url, 状态: r.status || 0, 有: false };
      var d = (r.json || {}).data || {}, ms = d.models;
      /* ⚠ "问到了"必须真是**一份模型清单**才算：lk888.ai 这一家对这个路径回的是 200 + 一句
         「未找到接口路径 /api/rankings」（不是清单）。要是把那种回话当成"清单是空的"，
         气泡就会对一家**真有视频**的站念"一个视频模型都没有、别再点了" —— 那句指错方向的代价
         比念不出来大得多，所以判据是 models 得是个数组。 */
      if (!Array.isArray(ms) || !ms.length) return { 问: url, 状态: 200, 有: false, 几个: 0, 全部: [], 视频: [] };
      var 名 = [];
      ms.forEach(function (m) { var n = String((m && (m.model_name || m.name)) || ''); if (n && 名.indexOf(n) < 0) 名.push(n); });
      return { 问: url, 状态: 200, 有: 名.length > 0, 几个: 名.length, 全部: 名.slice(0, 12),
        视频: 名.filter(function (n) {
          return /video|i2v|t2v|s2v|seedance|sora|kling|hailuo|万相|可灵|即梦|海螺|视频/i.test(n);
        }).slice(0, 8) };
    }, function () { return { 问: url, 状态: 0, 有: false }; });
  };

  AC.ai.generateVideo = function (acc, prompt, g, onStep, onQueue, imgs) {
    var self = this, step = onStep || function () { void 0; };
    if (!acc) return Promise.resolve({ ok: false, error: '还没有选择可用账号' });
    /* 出视频只认"地址 + 密钥"这一种账号，不再按 provider 挑（用户 2026-10-16：不要内置成火山方舟）：
       按这一单那一家那一套任务口发，服务家不认就照实报它的状态码。 */
    var pv = PROVIDERS[acc.provider] || {};
    if (pv.web) {
      return Promise.resolve({ ok: false, error: '出视频这一单要 API 账号（接口地址 + 密钥）：「' + (pv.label || acc.provider) + '」是网页账号，把面板上那一栏切成「豆包生成」用它，或者加一个接口账号' });
    }
    var can = AC.canGenerate(acc);
    if (!can.ok) return Promise.resolve({ ok: false, error: can.why });
    /* 这一单实际发出去的东西带回去给面板报账：模型名从哪来的、比例、分辨率、时长 */
    var mm = self.modelFor(acc, g, 'video');
    var vp = this.videoParams(g.ratio);
    var vr = this.videoRes(acc, g, mm.model);
    var dr = this.durRange(acc, g, mm.model);
    var sent = { model: mm.model, modelWant: mm.want, modelFrom: mm.from, unmatched: mm.unmatched || '',
      ratio: vp.ratio, resolution: vr.resolution, resFrom: vr.from,
      /* 时长跟请求体问同一个函数：面板写了 30 秒、这一家只到 15 秒时，报账这里要跟实际发出去的一致，
         并把"是哪一家给的区间"一起带回去（认不出的写空，区间就是老的 2~15） */
      duration: self.videoDur(acc, g, mm.model, prompt), durFrom: dr.name, durRange: dr.min + '~' + dr.max + '秒' };
    step('提交任务');
    var vbase = String(acc.base || '').replace(/\/+$/, '');
    sent.base = vbase;
    /* ⚠ **提交到哪一套口，是按这一单实际发出去的那个模型 ID 认的**（用户 2026-10-30 要接上四家）。
       四套形状长得不一样：方舟 = POST {地址}/contents/generations/tasks（体里是 content 数组）；
       MiniMax = POST {地址}/video_generation（体里是 prompt）→ /query/video_generation → 可能还要 files/retrieve；
       万相 = POST {根}/services/aigc/video-generation/video-synthesis（**必须带 X-DashScope-Async: enable**，
       体里是 input.prompt + parameters）→ {根}/tasks/{号}；可灵 = POST {地址}/videos/text2video
       （字段叫 model_name、秒数是字符串、画质走 mode=std/pro）→ data.task_result.videos。
       上一版只会发方舟那一套：MiniMax 的单拿方舟口发 → 中转站回 404 → 我们还在后面教他"改模型名"，指错了路。
       认不出是哪一家 = 照旧按方舟那一套发（别处的行为没变）。 */
    var sh = self.videoShape(acc, g, mm.model);
    sent.家 = sh.name || '认不出是哪一家（照方舟那一套发）';
    sent.写法 = sh.forms.map(function (f) { return f.tag; });
    /* 报账那一栏要跟**实际发出去**的一致：MiniMax 那套口只收六个画幅，面板那档不在里面会被换成最近的
       （2:3→3:4）。不跟着改就会出现"面板写 2:3、现场也写 2:3、请求体发出去 3:4"这种对不上的账。 */
    if (sh.name === 'MiniMax') sent.ratio = AC.ai.pickRatio(vp.ratio);
    /* #316 参考图：连进来的图片卡要跟着这一发进请求（他拿图固定人物/场景/物品，不带图就是纯文生视频，
       出来的东西不是他要的，而这一发**真扣费**）。
       ⚠ 认不出这一家收不收图 = 不能照发。所以判据看**要打响的第一套写法有没有 refs**：
       没有（可灵那一套的字段名我只查到第三方镜像的二手话，不敢猜）就一枪都不发，照实说缺什么、给两条出路。
       同 #314：宁可先发不出去，也不要花他的钱出一段他不想要的片子。 */
    var 挂进来 = (imgs || []).filter(function (u) { return /^data:image\//i.test(String(u)); });
    var urls = 挂进来.slice(0, AC.ai.REF_MAX);
    sent.参考图 = { 连进来: (imgs || []).length, 带上: urls.length, 超上限: Math.max(0, 挂进来.length - urls.length) };
    if (urls.length && !(sh.forms[0] && sh.forms[0].refs)) {
      return Promise.resolve({ ok: false, 没发: true, sent: sent,
        error: '这张卡挂着 ' + urls.length + ' 张参考图，但 ' + (sh.name || '这一家') +
          ' 的视频口收图那一项我还没实测到字段名（不敢拿你扣费的一枪去试）。' +
          '两条路：① 面板第一个下拉切成「豆包生成」（那条是按图生视频，参考图会粘进输入框）；' +
          '② 我把这一家的字段名补上再发 —— 需要你去它后台看一眼它列的接口参数，或先拿一张不扣费的图试一次别的家。' });
    }
    var tried = [];
    sent.打过 = tried;              // 每一发打到哪个地址、回了什么状态（现场里看得见到底试了几条）
    var 换过 = 0;

    /* 一套形状：候选地址一条条试。
       ⚠ 只有 404 / 405（这个地址压根没这个口 = 任务没建成、没扣费）才落到下一条；
       401 / 400 / 429 / 5xx 一律当场停 —— 提交视频任务是**真扣费**的一发，补第二发就是扣两次（审计 B10）。 */
    function 发一套(form) {
      var cands = (form.submits(acc) || []).filter(function (c) { return c && c.url; });
      if (!cands.length) return Promise.resolve({ ok: false, 口没有: true, error: form.tag + '：这个账号的接口地址拼不出提交地址' });
      var body = form.body(acc, prompt, g, mm);
      /* 参考图按这一套写法自己的形状塞进去（content[] / input.media[] / 这一套那几种），塞完把"塞成什么样"抄一份进现场 */
      if (form.refs && urls.length) {
        var 带不进 = form.refs(body, urls, { prompt: prompt, fam: sh.fam });
        sent.参考图.写法 = form.tag;
        sent.参考图.体里 = maskImgBytes(body.content || (body.input && body.input.media) || body.media ||
          (body.metadata && body.metadata.content) || (body.input_reference ? [body.input_reference] : []));
        /* 这一套带不进去的那几张必须留下字据（#316 的口径：不拦这一单，但说清缺什么） */
        if (带不进) sent.参考图.说明 = String(带不进);
      }
      var hd = form.headers ? form.headers(acc) : null;
      function go(i) {
        var cand = cands[i];
        return self.json('POST', cand.url, acc, body, onQueue, API_MS.videoSubmit, hd).then(function (r) {
          tried.push({ 地址: cand.url, 状态: r.ok ? 200 : (r.status || '连不上'), 写法: form.key,
            /* 每一发它到底回了什么，现场里要留前 300 字（折掉换行）—— 这次那句「回的是网页」就是靠它一眼定性的 */
            回话: String(r.raw || '').replace(/\s+/g, ' ').slice(0, 300) });
          if (!r.ok && (r.status === 404 || r.status === 405 || r.口没有) && i + 1 < cands.length) return go(i + 1);
          if (!r.ok) {
            r.口没有 = r.status === 404 || r.status === 405 || !!r.口没有;
            /* 失败原因各家藏在自己那种字段里（MiniMax 挂在 base_resp.status_msg、可灵挂在 message、百炼挂在 code+message），
               通用那层读者只认 error/message，读不到就只剩一句"HTTP 400" —— 现场要能用，就得把这一家那句原文顶上去。 */
            var bj = null;
            try { bj = JSON.parse(String(r.raw || '{}')); } catch (e) { void e; }
            r.error = String((bj && form.errOf(bj)) || r.error || ('HTTP ' + (r.status || ''))) + '（打到 ' + cand.url + '）';
            /* 503「没有启用的渠道」= **这家服务商自己没配好**（他 23:59 那一单就是：模型被 hailuo 任务插件
               认领了，那个插件下面一条启用渠道都没有）。这话必须翻成人话，不然他会以为是自己的地址、
               参考图写错 —— 他为此连换了三家、点了好几单。这一发没建任务、不扣费。
               ⚠ 但"模型名"这一项**不能一口咬定不是它的锅**（2026-10-31 他那份别的软件的模型名单给的证据）：
               这类中转站常给模型起自己的名字（`jiuli-wan3-480P-GZ`、`minimax-h3-video`），
               跟厂商本名（`MiniMax-H3`）在它家是**两条不同的模型** —— 所以要点名"去它自己列的名单里挑"。 */
            if (/no enabled channel|No available channel|model_not_found/i.test(String(r.error))) {
              r.error += ' —— 这句是**这家服务商没给"这个名字"的模型配渠道**（后台那条渠道没启用、下架了，' +
                '或者它给这个模型起的是另一个名字 —— 这类中转站常自己取名，例如 jiuli-wan3-480P-GZ、minimax-h3-video，' +
                '跟厂商本名 MiniMax-H3 在它家是两条）。这一发它没建任务、不扣费。' +
                '下一步在「设置 · 模型API」那一卡点「获取模型」，**从它自己列出来的名单里挑一个**再点；' +
                '名单里压根没有视频模型就是真没货 —— 换一家，或把这句甩给他们客服开渠道。';
            }
            /* 「该填 Seedance 模型 ID」这句只在**这一单看着就是方舟那一套**（或压根认不出家）时才补：
               给 MiniMax 的卡念这句话，他会去改模型名 —— 而真正缺的是那一家没这个口。
               ⚠ 判据看的是"这一单是哪一家"，不是"刚才那一发是哪套口"：方舟那一套被回 404 之后还会落到
               通用异步口，最后回来的那句错就挂在 media 那一发上，只认 form.key==='ark' 这句话就丢了。 */
            if (/model/i.test(String(r.error)) && (form.key === 'ark' || form.key === 'media') &&
              (!sh.name || /Seedance/i.test(sh.name))) {
              r.error += '（方舟的视频任务要填 Seedance 模型 ID，例如 doubao-seedance-1-0-pro-250528；这一单发的是「' + mm.model + '」）';
            }
            return r;
          }
          var j = r.json || {}, em = form.errOf(j), id = form.idOf(j);
          /* ⚠ 现场里的 `raw` 必须是**服务器回的原文**，不是"解析完再 stringify"那份 —— 上一版这里印的是解析后的
             对象，回话不是 JSON 时就只剩 `{}`，等于把证据丢了（他 22:32 那份就是这样，白绕一圈）。 */
          var 原文 = String(r.raw || JSON.stringify(j)).slice(0, 4000);
          /* HTTP 200 里挂着业务失败码的（MiniMax 的 base_resp.status_code、可灵的 code、百炼的 code）当场判死：
             那种任务根本没建成，去轮它只会一路转到超时还没人说明为什么。 */
          if (em && !id) {
            return { ok: false, error: '接口回的是失败：' + em, raw: 原文, 口: form.tag, 打到: cand.url };
          }
          if (!id) {
            return { ok: false, error: '接口没给任务 ID（这一套形状：' + form.tag + '）；它回的话原文是：' +
              原文.replace(/\s+/g, ' ').slice(0, 200), raw: 原文, 打到: cand.url };
          }
          sent.发到 = cand.url; sent.用的写法 = form.tag; sent.任务号 = id;
          if (em) sent.接口回话 = em;
          step('排队中 ' + id);
          return self.waitTask(acc, id, g, step, form, cand);
        });
      }
      return go(0);
    }
    /* 「这一家能给的所有写法都不接」那套话（含顺手问它开哪些接口）抽成一个函数：
       **主动跳过最后一套**（挂了参考图、而那一套收不了图）也要走同一句 ——
       不然他会看到一句读不懂的「这一家的几套写法都没试着发出去」，而其实我们打了 6 发。 */
    function 全没有(r) {
      /* 走到这里 = 这一家能给的所有写法（最多还有换根的那种地址）都被回了"没这个口"。
         话要说清楚：不是模型名写错，是这个地址不开视频口 —— 出图不受影响。
         再顺手问它一句"那你开哪些接口"（GET、不扣费）：中转站一般自己列得出来，
         清单整份进现场（`实际发的.接口清单`），下一版照它给的形状写，不再靠猜。 */
      return self.probeSkills(acc).then(function (sk) {
        return self.probeRankings(acc).then(function (rk) {
        sent.接口清单 = sk || null;
        r.接口清单 = sk || null;
        sent.在售清单 = rk || null;
        r.在售清单 = rk || null;
        r.error = '这个地址没有 ' + (sh.name || '这一家') + ' 的视频任务口（照它的写法试了 ' + (换过 + 1) + ' 套：' +
          tried.map(function (t) { return t.地址 + ' → ' + t.状态; }).join(' ｜ ') + '）。' + r.error +
          (sk && sk.状态 === 200 ? ' 我问了它一句 ' + sk.问 + '，它列的接口清单在现场里（' + (sk.路径 || []).length + ' 条）。'
            : ' 我问了它 ' + ((sk && sk.问) || '接口清单') + '，它没列出来。') +
          ' 出图不受影响；要出视频有两条路：① 面板第一个下拉切成「豆包生成」（走豆包那条，不要 API）；' +
          '② 换一家真开这个视频任务口的服务，在「设置 · 模型API」里填它的地址和密钥。' +
            (rk && rk.有 ? (rk.视频 && rk.视频.length
              ? ' 我又问了它家公开的在售列表，上面有视频模型（' + rk.视频.slice(0, 3).join('、') + '）—— 那多半是地址或形状的问题，把这份现场发我。'
              : ' 我又问了它家**公开的在售列表**（不要密钥），上面 ' + rk.几个 + ' 个模型里**一个视频模型都没有**（' +
                (rk.全部 || []).slice(0, 6).join('、') + '）—— 这家大概率不卖视频，别再在它身上点视频了（这只是强提示：那个列表只统计有人用过的模型）。')
              : '') +
          /* 跳过的写法也要说：不然他看到"试了 4 套"却不知道还有一套我们**主动没发**（挂图时不能发没接图的写法）。
             ⚠ 这句不许写成"你自己剪掉参考图再点一次" —— 那等于把活儿推给他（他为一件事连贴了三次截图）。 */
          (sent.参考图 && sent.参考图.跳过 && sent.参考图.跳过.length
            ? ' 另外有写法我主动没发（你那 ' + sent.参考图.带上 + ' 张参考图它这一版带不进去）：' +
              sent.参考图.跳过.join('；') + '。要把图也带进这一套，跟我说一声，我来接（得照它自己回话点名的字段办，我不猜）。'
            : '');
        return r;
        });
      });
    }
    function 试写法(fi) {
      if (fi >= sh.forms.length) {
        return tried.length
          ? 全没有({ ok: false, 口没有: true, error: '这几套写法它都不接（打了 ' + tried.length + ' 发）。' })
          : Promise.resolve({ ok: false, error: '这一家的几套写法都没试着发出去' });
      }
      var form = sh.forms[fi];
      /* 挂了参考图、而这一套"收图"的写法还没接上（OpenAI 那套是 multipart 的 input_reference）→ **跳过这一套**。
         绝不"先发出去再说"：那等于悄悄把他的图丢了还照扣一次费（#316 定的口径：带不进去就点名，不许静默）。 */
      if (urls.length && form.noRefs) {
        (sent.参考图.跳过 || (sent.参考图.跳过 = [])).push(form.key + '：' + form.noRefs);
        return 试写法(fi + 1);
      }
      return 发一套(form).then(function (r) {
        if (!r || !r.口没有) return r;
        if (fi + 1 < sh.forms.length) { 换过++; return 试写法(fi + 1); }
        return 全没有(r);
      });
    }
    return 试写法(0).then(function (r) {
      if (!r.ok) return r;
      step('下载存本地');
      /* OpenAI 那一套的 /content 是"带密钥才能下的字节流"，没有可公开访问的地址：
         下载要走到主进程（渲染进程 fetch 会被 CORS 挡），所以把这一家的 Authorization 一起递下去。 */
      return AC.webGen.saveVideo(r.videoUrl, r.要带钥 ? { Authorization: 'Bearer ' + acc.apiKey } : null)
        .then(function (one) {
        return { ok: true, srcs: [one], usage: r.usage || null, videoUrl: r.videoUrl };
      });
    }).then(function (r) { r.sent = sent; return r; });
  };

  /* ---------------- 账号存储 ---------------- */

  var KEY = 'ac.accounts.v1';

  /* ---------------- 接口密钥：库里不写明文（审计 E） ----------------
     主进程 safeStorage（Windows = 系统 DPAPI：同一台机器 + 同一个登录用户才解得开），
     内存里那份照旧是明文 —— 界面、发请求都直接用它，所以只有"落盘/读回"这两步过一道加密。
     拿不到加密能力（浏览器版、或这台机器钥匙环不可用）就**照旧明文落盘**并把原因留在 secretState() 里：
     宁可能见地降级，也绝不把用户的密钥弄丢。解不开的密文也照原样留着（不填空串），
     免得"某一次没解开"下一次保存就把密钥抹了。 */
  var ENC_PFX = 'enc:';
  var secWhy = '', secOk = false;
  function secBridge() {
    if (AC.forceWeb) return null;
    var d = AC.desktopApi && AC.desktopApi();
    return (d && d.secret) ? d.secret : null;
  }
  function encKey(v) {
    var s = String(v || '');
    if (!s || s.indexOf(ENC_PFX) === 0) return s;
    var sec = secBridge();
    if (!sec) return s;
    var r = sec('enc', s);
    if (r && r.ok && r.data) return ENC_PFX + r.data;
    secWhy = String((r && r.why) || '加密没回话');
    return s;
  }
  function decKey(v) {
    var s = String(v || '');
    if (s.indexOf(ENC_PFX) !== 0) return s;              // 老库 / 这台机器不给加密：本来就该是明文
    var sec = secBridge();
    if (!sec) return s;
    var r = sec('dec', s.slice(ENC_PFX.length));
    if (r && r.ok) return String(r.text || '');
    secWhy = '这条密钥解不开（换过 Windows 登录账户 / 换机？）：' + String((r && r.why) || '没回话');
    return s;                                            // 原样留着，等他自己重填
  }

  AC.Accounts = {
    cache: null,
    /** 存储键可以换：自测走独立键，绝不碰用户的真实账号库 */
    key: KEY,

    load: function () {
      if (this.cache) return this.cache;
      var o = null;
      try { o = JSON.parse(localStorage.getItem(this.key) || 'null'); } catch (e) { o = null; }
      if (!o || !o.list) o = { list: [], activeId: null };
      /* 接口账号不再有「启用 / 停用」这回事：账号池那颗「API」分类（连带那排开关）按用户
         2026-10-16 的要求去掉了，设置那张卡上也不给开关。库里万一还留着一条关着的，读进来就
         当它是开着的 —— 不然界面上没有任何地方能把它打开，那一家人就永远用不上了。 */
      o.list.forEach(function (a) {
        if (a && a.enabled === false && !(PROVIDERS[a.provider] || {}).web) a.enabled = true;
        if (a && a.apiKey) a.apiKey = decKey(a.apiKey);      // 库里是密文，内存这一份照旧是明文
      });
      this.cache = o;
      return o;
    },
    save: function () {
      /* 写出去的那一份只把密钥换成密文，别的一个字段都不动（也不碰缓存本身）：
         顶层有什么就照原样带着写 —— 只挑 list/activeId 重建会把库里别的字段抹掉。 */
      var o = this.load();
      var out = {};
      for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) out[k] = o[k];
      out.list = (o.list || []).map(function (a) {
          if (!a) return a;
          var b = {};
          for (var key in a) if (Object.prototype.hasOwnProperty.call(a, key)) b[key] = a[key];
          if (b.apiKey) b.apiKey = encKey(b.apiKey);
          return b;
        });
      try { localStorage.setItem(this.key, JSON.stringify(out)); } catch (e) { void e; }
    },
    /** 加密到底有没有在工作（体检 / 设置那一页用）：不工作的时候要说清为什么，别让人以为密钥是安全的 */
    secretState: function () {
      var sec = secBridge();
      if (!sec) return { 加密: '没有桌面桥（浏览器版 / 自测）：库里是明文', 能用: false, 原因: '' };
      if (secOk) return { 加密: '系统钥匙环（本机本用户才解得开）', 能用: true, 原因: secWhy || '' };
      var r = sec('enc', 'x');
      if (!(r && r.ok)) return { 加密: '这台机器给不了：库里是明文', 能用: false, 原因: String((r && r.why) || '没回话') };
      secOk = true;                                       // 一次探到就够了，这台机器不会中途变卦
      return { 加密: '系统钥匙环（本机本用户才解得开）', 能用: true, 原因: secWhy || '' };
    },
    list: function () { return this.load().list; },
    byId: function (id) { return this.list().filter(function (a) { return a.id === id; })[0] || null; },
    /** 这一条在界面上叫什么：自己起了名字就用名字，没起就叫「服务商1 / 服务商2 …」
        —— 按创建顺序数接口账号，第几个就是几（只看位置，不看谁起了名字；删掉一条，后面的往前挪一位）。
        这只是显示层的兜底，不写回库里：哪天打上字，名字就是那几个字。 */
    title: function (acc) {
      if (!acc) return '';
      if (acc.name) return acc.name;
      var isApi = function (a) { return !(AC.ai.PROVIDERS[a.provider] || {}).web; };
      if (!isApi(acc)) return '未命名';
      var all = this.list(), n = 0;
      for (var i = 0; i < all.length; i++) {
        if (!isApi(all[i])) continue;
        n++;
        if (all[i].id === acc.id) break;
      }
      return '服务商' + n;
    },
    active: function () {
      var o = this.load();
      var a = this.byId(o.activeId);
      if (a && a.enabled === false) return null;
      return a || null;
    },
    /** 选中的那张卡，**不看暗灯**：发单要“选谁就发谁、暗灯就点名”，不能把停用当成“没选”。 */
    activeAny: function () {
      var o = this.load();
      return this.byId(o.activeId) || null;
    },
    /** 「设置 · 图片模型 / 视频模型」那两页列的就是这一份：接口账号里勾了「图片」/「视频」的模型，
        按账号创建顺序排，每条带上它是哪一家的。
        节点面板切到「API生成」时模型下拉也读这里 —— 两处必须同一份清单，所以这条规矩放在库里，
        不放在设置那一屏的界面代码里（面板不该去依赖设置面板）。
        只看**已经存下来**的：设置那张卡上还没点「保存」的草稿不算。
        另外「设置 · 图片/视频/文本模型」右上角那颗开关停用的那条（off_图片类 = 1）也不算 ——
        停用只影响这一类，同一条模型在别类里还照旧。 */
    capModels: function (kind) {
      var out = [];
      this.list().forEach(function (a) {
        if ((AC.ai.PROVIDERS[a.provider] || {}).web) return;
        (a.models || []).forEach(function (m, i) {
          if (m && m[kind] && !m['off_' + kind]) out.push({ acc: a, m: m, i: i });
        });
      });
      return out;
    },
    setActive: function (id) {
      this.load().activeId = id;
      this.save();
      var acc = this.byId(id);
      if (acc && AC.Prefs && typeof AC.Prefs.syncChanFromAccount === 'function') {
        AC.Prefs.syncChanFromAccount(acc);
      }
    },
    add: function (acc) {
      var o = this.load();
      acc.id = acc.id || AC.uid('acc');
      acc.enabled = acc.enabled !== false;
      o.list.push(acc);
      if (!o.activeId) {
        o.activeId = acc.id;
        if (AC.Prefs && typeof AC.Prefs.syncChanFromAccount === 'function') {
          AC.Prefs.syncChanFromAccount(acc);
        }
      }
      this.save();
      return acc;
    },
    update: function (id, patch) {
      var a = this.byId(id);
      if (!a) return null;
      for (var k in patch) a[k] = patch[k];
      this.save();
      return a;
    },
    remove: function (id) {
      var o = this.load();
      o.list = o.list.filter(function (a) { return a.id !== id; });
      if (o.activeId === id) o.activeId = o.list.length ? o.list[0].id : null;
      this.save();
    },
    mask: function (k) {
      var s = String(k || '');
      if (s.length <= 8) return s ? '••••' : '（未填）';
      return s.slice(0, 4) + '••••' + s.slice(-4);
    },

    openCount: function () { return this.list().filter(function (a) { return a.enabled !== false; }).length; },

    /** 网页账号默认名 = 「平台名-序号」：豆包-01、Muse-01…（用户 2026-10-31 点名：在哪个页签加就叫哪个名）。
        序号取该平台上已有名字末尾数字里最大的 +1 —— 判据只看结尾那串数字，
        所以老名字「01」这种光杆号照样认得，改了命名法之后新建的不会回头撞已有的号。 */
    nextName: function (provider) {
      var max = 0;
      this.list().forEach(function (a) {
        if (a.provider !== provider) return;
        var m = /(\d+)\s*$/.exec(String(a.name || ''));
        if (m) max = Math.max(max, parseInt(m[1], 10));
      });
      var n = max + 1;
      return ((PROVIDERS[provider] || {}).label || '账号') + '-' + ((n < 10 ? '0' : '') + n);
    },

    /** 导出成 JSON 文件（含 Key / CK，桌面版自动从各账号独立分区提取最新完整 Cookie，落盘前提示一次） */
    exportFile: function () {
      var o = this.load();
      var d = AC.desktopApi();
      var list = (o.list || []).map(function (a) {
        var copy = {};
        if (a) for (var k in a) if (Object.prototype.hasOwnProperty.call(a, k)) copy[k] = a[k];
        return copy;
      });
      var tasks = list.map(function (item) {
        if (!item || !d || !d.accountCookies || !(PROVIDERS[item.provider] || {}).web) {
          return Promise.resolve(false);
        }
        return Promise.resolve(d.accountCookies(item.id, item.provider)).then(function (res) {
          if (res && Array.isArray(res.cookies) && res.cookies.length) {
            item.cookies = res.cookies;
            if (res.cookieHeader) item.cookieHeader = res.cookieHeader;
            if (!item.cookie && res.cookieHeader) item.cookie = res.cookieHeader;
            return true;
          }
          return false;
        }, function () { return false; });
      });
      return Promise.all(tasks).then(function (flags) {
        var withCookies = flags.filter(Boolean).length;
        var payload = {
          kind: 'canvas.accounts',
          version: 2,
          exportedAt: new Date().toISOString(),
          list: list,
          activeId: o.activeId
        };
        AC.download('画布账号管理器-' + new Date().toISOString().slice(0, 10) + '.json',
          new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
        return { count: list.length, withCookies: withCookies };
      });
    },

    importFile: function (file) {
      var self = this;
      var d = AC.desktopApi();
      return AC.readFileAsText(file).then(function (text) {
        var j;
        try { j = JSON.parse(text); } catch (e) { return { error: '文件不是合法 JSON' }; }
        var list = Array.isArray(j) ? j : j.list;
        if (!list || !list.length) return { error: '文件里没有账号' };
        var o = self.load(), added = 0, restoreTasks = [];
        list.forEach(function (raw) {
          if (!raw || !raw.name) return;
          var a = {};
          for (var k in raw) if (Object.prototype.hasOwnProperty.call(raw, k)) a[k] = raw[k];
          a.id = AC.uid('acc');
          a.enabled = a.enabled !== false;
          var ckPayload = (Array.isArray(a.cookies) && a.cookies.length)
            ? a.cookies
            : (String(a.cookie || a.cookieHeader || '').trim() || null);
          delete a.cookies;
          o.list.push(a);
          added += 1;
          if (ckPayload && d && d.setAccountCookies && (PROVIDERS[a.provider] || {}).web) {
            restoreTasks.push(
              Promise.resolve(d.setAccountCookies(a.id, ckPayload, a.loginUrl, a.provider)).then(function (r) {
                return (r && r.applied > 0) ? 1 : 0;
              }, function () { return 0; })
            );
          }
        });
        if (!o.activeId && o.list.length) o.activeId = o.list[0].id;
        self.save();
        return Promise.all(restoreTasks).then(function (counts) {
          var cookiesRestored = counts.reduce(function (s, n) { return s + n; }, 0);
          return { added: added, cookiesRestored: cookiesRestored };
        });
      });
    }
  };
  /** 文本节点走接口生成：{地址}/chat/completions，把助手回答的那段文字原样带回。
      模型 ID 就是面板上从「设置 · 文本模型」挑的那条；没挑就用这家勾了「文本」的第一条。
      失败要把原始返回带上 —— 模型名、字段名对不对，只有原始返回能说明问题（跟出图那几条一样）。 */
  /** 文本这一单（#295 用法二"反推"走接口那一条）。
      `imgs` = 连进来的那几张图的 base64（dataURL）：接口服务器读不到我们磁盘上的 acmedia:// 文件，
      所以必须把字节带过去 —— 上一版只发了一句文字，模型压根没看见图，"根据图片反推提示词"当然推不出来。
      ⚠ 没有图时**照旧发纯字符串**那种写法：不少纯文本端点不收数组形式的 content，别为了统一格式把它弄挂。 */
  AC.ai.generateText = function (acc, prompt, g, onQueue, imgs) {
    var base = String((acc && acc.base) || '').replace(/\/+$/, '');
    if (!acc || !base || !acc.apiKey) return Promise.resolve({ ok: false, error: '这条接口账号还没填地址或密钥' });
    var model = String((g && g.model) || acc.textModel || '').trim();
    if (!model) return Promise.resolve({ ok: false, error: '还没选文本模型：去「设置 · 文本模型」勾一条' });
    var list = [], parts = [];
    (imgs || []).forEach(function (u) {
      u = String(u || '');
      if (/^data:image\//i.test(u)) { list.push(u); parts.push({ type: 'image_url', image_url: { url: u } }); }
    });
    parts.push({ type: 'text', text: String(prompt || '') });
    var body = { model: model };
    body.messages = list.length
      ? [{ role: 'user', content: parts }]
      : [{ role: 'user', content: String(prompt || '') }];
    /* 现场里那份"实际发的"不能带 base64（一张 2K 图就是几兆，文件会撑爆）：只留每张的头 + 长度 */
    var brief = { model: model, messages: [{ role: 'user', content: list.length
      ? parts.map(function (p) {
          return p.type === 'text' ? p : { type: 'image_url', image_url: { url: String(p.image_url.url).slice(0, 30) + '…共 ' + p.image_url.url.length + ' 字' } };
        })
      : String(prompt || '') }] };
    return AC.ai.json('POST', base + '/chat/completions', acc, body, onQueue, API_MS.text).then(function (r) {
      if (!r.ok) return { ok: false, status: r.status, error: r.error, raw: r.raw, sent: brief };
      var j = r.json || {};
      var ch = ((j.choices || [])[0] || {}).message || {};
      var txt = typeof ch.content === 'string' ? ch.content
        : (typeof j.content === 'string' ? j.content : '');
      if (!String(txt).trim()) {
        return { ok: false, error: '接口回来了，但里面没有文字', raw: JSON.stringify(j).slice(0, 4000), sent: brief };
      }
      return { ok: true, text: String(txt).trim(), 带了几张图: list.length };
    });
  };
})(window.AC = window.AC || {});
