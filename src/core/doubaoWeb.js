(function (AC) {
  'use strict';

  /* 豆包网页出图：把提示词写进豆包自己的输入框、触发发送、把它新生成的图捞回来。
     选择器来自用户导出的标定文件（2026-10-10）：
       地址   https://www.doubao.com/chat/
       输入框 div.tiptap.ProseMirror（ProseMirror 富文本，不是 textarea）
       结果图 同一张图会在页面上挂两份：~tplv-...-cthumb_lwm3（384 缩略）和
              ~tplv-...-cgen_lwm3（2048 原图），资源 id 相同、模板不同，
              所以要先按资源 id 合并，再取分辨率最高的那份。
     下面的函数会被拼进注入脚本在豆包页面里执行，因此彼此只能用参数传递、
     只依赖浏览器全局，不能引用本文件外层变量。 */


  var DI = AC.Inject.doubao;
  var unesc = DI.unesc, urlsIn = DI.urlsIn, videoUrlsIn = DI.videoUrlsIn;
  var assetKey = DI.assetKey, rankTpl = DI.rankTpl, pickOf = DI.pickOf, cidOf = DI.cidOf, isTempId = DI.isTempId, 是临时号 = DI.是临时号, 是真号 = DI.是真号, tipOf = DI.tipOf, insertFn = DI.insertFn, 清框Fn = DI.清框Fn, 合成粘Fn = DI.合成粘Fn, 图标框Fn = DI.图标框Fn, 摘框标Fn = DI.摘框标Fn, 量字节 = DI.量字节, 送出去了 = DI.送出去了, sendFn = DI.sendFn, selectBoxFn = DI.selectBoxFn, focusFn = DI.focusFn, attachFn = DI.attachFn, 数页上 = DI.数页上, 贴图等 = DI.贴图等, 视探头Fn = DI.视探头Fn, 视读数Fn = DI.视读数Fn, 视摘探头Fn = DI.视摘探头Fn, 视点上传Fn = DI.视点上传Fn, 视点视频项Fn = DI.视点视频项Fn, 视件数Fn = DI.视件数Fn, DOU_VIDEO_FLOOR_MS = DI.DOU_VIDEO_FLOOR_MS, DOU_VIDEO_QUIET = DI.DOU_VIDEO_QUIET, DOU_VIDEO_SETTLE_MS = DI.DOU_VIDEO_SETTLE_MS, DOU_实测 = DI.DOU_实测, dou传完了 = DI.dou传完了, dou记账 = DI.dou记账, newChatFn = DI.newChatFn, chatIdFn = DI.chatIdFn, chatJumpFn = DI.chatJumpFn, planOf = DI.planOf, settingsFn = DI.settingsFn, pollFn = DI.pollFn, answerFn = DI.answerFn, CONFIRM_WORD = DI.CONFIRM_WORD, navSafe = DI.navSafe, chatCid = DI.chatCid, confirmFn = DI.confirmFn, wmFn = DI.wmFn, pullFn = DI.pullFn, wmInfo = DI.wmInfo, pickVideoUrl = DI.pickVideoUrl, PARTS = DI.PARTS, 输入框配方 = DI.输入框配方, 发送钮配方 = DI.发送钮配方, 上传钮配方 = DI.上传钮配方, 成果命名配方 = DI.成果命名配方, 成果最小边 = DI.成果最小边;

  /* ---------------- 「已经回传完的那些对话」名单（编组一次发十几张时用） ----------------
     他 2026-11-04 把这条口径又点了一遍：『**已经成功回传的，不用再次滚动到对话页面进行识别回传**；
     滚动到对应，发现生成成功，就立马回传』。00:51 那份现场就是这个形状：卡上门牌还停在
     `local_…`（发送那一刻豆包还没换上真号），于是能一步跳过去的 `clickById/huntById` 都没触发，
     退回的那几手（照标题点 / 照链接一个个改地址 / 一条条点开验正文）把侧栏**挂着的那 8 条**
     —— 全是这一批里已经回完的别家对话 —— 一遍遍点开重看：`要求跳的片数 8 / 跳过去没换成 7 /
     在自己这条上扫过 0`，240 秒就这么烧完了。
     所以：每一单交卷时把它的门牌记进这份名单，注入页面那几手（点标题 / 轮链接 / 逐条点开）
     一律**跳过名单里的那些号**。只认最近 120 条，别无限长。 */
  var 已回号 = {}, 已回序 = [];
  function 记已回(u) {
    var id = cidOf(u);
    if (是临时号(id) || 已回号[id]) return;
    已回号[id] = 1; 已回序.push(id);
    while (已回序.length > 120) { delete 已回号[已回序.shift()]; }
  }
  function 已回名单() { return 已回序.slice(-120); }
  /** **这道闸是护栏，不是装饰**：记进名单的号会被"以后一次都不再点开"。
      要是把**别人那条对话**的号记进来（手里是临时号时扫到了碰巧开着的那条 → 串号），
      那条真正需要它的卡就永远被挡在名单外面 —— 表现正好是"它明明挂在侧栏里，我们再也不点它"
      （他 2026-11-04 02:29 那批 20 张里就有一条 `侧栏里有` 写着 红衣执伞人设定图 →真号、
      而 `点开试过` 8 条都不是它，现场还印着「这一趟跳开了 40 条已经回传完的对话」）。
      所以只认一种情况：**卡上这个门牌 与 交卷那一刻页面上的号 都是服务器真号、而且彼此相等**
      = 我们确实是在它自己那条对话里收的工。对不上、或任一边还是 `local_` → 一个都不记（宁可慢，不可漏）。 */
  function 可记号(jobUrl, pageUrl) {
    var a = cidOf(jobUrl), b = cidOf(pageUrl);
    var 真 = 是真号;
    return 真(a) && 真(b) && a === b ? a : '';
  }
  /** 「认不出自己那条对话，还要不要继续占着窗口」这道判断单独拎出来（自测钉得住，也免得把三道条件写成一坨）：
      ① 只在**编组**里放手（单个节点不占别人，等到预算用完没关系）；② 手工回传那一趟不放手（它本来就不找对话）；
      ③ 跳了 `次` 回都没换成；④ **一次都没在自己那条上扫成过**（只要扫成过就说明认路，继续等值得）；
      ⑤ 已等过 `ms` 毫秒 —— 豆包出图本身要几十秒，别在它可能还在写的时候放弃。
      ⑥ **#366 新加，也是最要紧的一条：抓包已经认上这一单那条请求（`抓包认上`）就绝不放手。**
        页面跳不跳得回去跟"能不能拿到图"已经没关系了（#365 之后认领不靠窗口），
        而豆包的成果地址可能晚几十秒才挂进返回里 —— 12:09 那批第 4 张就是被这条放手规则在 90 秒掐掉的，
        同一批成功那张的返回体是发送后 9245 毫秒才出现的。认得上请求 = 我们还认得出这一单，值得等完。 */
  function 该放手(rot, isBatch, recMode, 已等ms, 次, ms, 抓包认上) {
    if (抓包认上) return false;
    return !!(isBatch && !recMode && rot && (rot.跳过去没换成 || 0) >= 次 &&
      !(rot.在自己这条上扫过) && 已等ms > ms);
  }
  /** 放手那句要一眼看出**断在哪一根凭据**上（他 2026-11-04 03:12 那份：抓包明明认上了这一单那条请求
      （`凭哪层认的:门牌+整句`），缺的只是"那条请求里没读到真号"，可旧文案只写"跳了 3 次都没换成" ——
      这一句我看不出该修跳转还是该修捞号）。一条错误文案不装两种病，每种病给一个机器读的 `码`：
      ① `页跳不动`：手里已经是真号，问题在页面不肯换过去 / 侧栏里根本没有这条；
      ② `请求没认上`：抓包一条请求都没认上 —— 这句提示词被豆包改写了，请求正文里找不到原话；
      ③ `号没捞到`：认上了请求，但它的正文和返回里没有豆包给这条对话的门牌（`号字段` 看得见它写了哪些字段）；
      ④ `号被人占了`：捞到的号已经在"已回传的对话"名单里 = 这条对话已经给别张卡收过工，两张卡认到同一条必有一张错。 */
  function 放手因(jobUrl, lastCap) {
    if (navSafe(jobUrl)) return { 码: '页跳不动',
      话: '手里已经是真门牌（' + (chatCid(jobUrl) || '').slice(0, 24) + '），可一次都没跳回那一页 —— 页面不肯换过去，或侧栏里根本没有这一条' };
    if (!lastCap || !(lastCap.请求对上 >= 1)) return { 码: '请求没认上',
      话: '抓包里一条请求都没认上（查过 ' + ((lastCap && lastCap.查过的正文) || 0) + ' 条正文，这句提示词被豆包改写了、原话不在里面）' };
    if (lastCap.号被占) return { 码: '号被人占了',
      话: '捞到的门牌 ' + String(lastCap.号被占).slice(0, 24) + ' 已经记在别的卡名下（那张已经从这条对话收过工）—— 两张卡认到同一条对话必有一张是错的，我不换' };
    return { 码: '号没捞到',
      话: '抓包认上了这一单那条请求（' + lastCap.请求对上 + ' 条，凭「' + (lastCap.凭哪层认的 || '?') + '」），' +
        '可那 ' + (lastCap.捞号查过 || 0) + ' 条里没读到豆包给这条对话的真号（它写过的字段：' +
        ((lastCap.号字段 || []).join('/') || '一个号字段都没有') + '，认出几枚互相矛盾的号：' + (lastCap.号捞到几枚 || 0) + '）' };
  }

  /* ④（#493）这几本账原本**全局只有一份**（`步点` / `参考图` / `每版下载` / `水印体检`），谁后收工盖谁 ——
     编组几张一起发时，先收工那张导出的现场里印的是后收工那张的账。`AC.账署名` 那道兜底只把这件事**说出来**
     （"这是「画面6」的账，不是「图片779」的"），可那张卡自己跑了哪些步、每一版下载花了多久**就永远看不见了**
     （他 11-13 就是被这点卡住，只能连发三份文件）。
     这里做的事很窄：同一份东西**再按卡名存一份**，落现场时先查这张卡自己那一份，查不到才退回旧的署名兜底。
     ⚠ 不改那几本全局账的写法，也不改现场里已有的字段名（我按那些名字读）；
     ⚠ 只留最近 30 张 —— 这一本是给人看现场的，不参与链路任何判断，不许无限长。 */
  var 按卡账 = { 步点: {}, 参考图: {}, 每版下载: {}, 水印体检: {} };
  var 按卡账序 = { 步点: [], 参考图: [], 每版下载: [], 水印体检: [] };
  var 按卡账上限 = 30;
  /** 记一笔"这张卡自己那份账"。卡名空（老调用方 / 自测没带 nodeName）就不记 —— 记了也没人查得到。 */
  function 记本单账(本, 卡名, 这份) {
    var 格 = 按卡账[本];
    if (!格 || !卡名 || 这份 == null) return;
    卡名 = String(卡名);
    if (!格[卡名]) {
      按卡账序[本].push(卡名);
      while (按卡账序[本].length > 按卡账上限) delete 格[按卡账序[本].shift()];
    }
    格[卡名] = { 账: 这份, 属于: 卡名 };
  }
  /** 读这张卡自己那一份（署名对不上就当没有：这一本只服务"这张卡自己干了什么"） */
  function 本单账(本, 卡名) {
    var 格 = 按卡账[本], 卡 = 卡名 == null ? '' : String(卡名);
    var 那 = (格 && 卡) ? 格[卡] : null;
    return 那 && 那.属于 === 卡 ? 那.账 : null;
  }


  function code(fn, arg, arg2) {
    var args = [];
    if (arg2 !== undefined) args = [arg === undefined ? null : arg, arg2];
    else if (arg !== undefined) args = [arg];
    return AC.WebChannelBase.buildInjectScript(PARTS, fn, args);
  }

  /** 抓包认领回来的地址**先量一次尺寸再交卷**（2026-11-04 他那份 14 张现场里第 12 条就是这样断的：
      `stats.via=capture-claim` 认回来那张实测只有 **320×320**（豆包显示/封面那一档），老写法照样交卷
      → 存图那一步被像素闸拦下 → 整单当场报「抓回来的那张只有 320×320」判死，
      而原图档再过几秒就挂在页上了（同一份里 `imgs[0]` 的 w/h 都是 0 = 那一刻还没解码）。
      现在：① 过得了尺寸闸的**顺手就存进媒体库**（`已存`），下面 saveOne 直接用这一份，不重下一遍；
      ② 过不了的这一片算**空手**，下一片再认、或由页面那一路扫到原图 —— 直到这张卡自己的预算用完才照实说。
      ⚠ 视频不在这里量（grab 是图片口径，视频那档另有取法），视频照旧直接交卷。 */
  /* ⚠ 交回的顺序**照候选原来的次序**（面板按这个序取前 want 张），并行只改"什么时候开始下"，不改谁在前。
     单张卡（want=1、几版候选）在这里本来就是一条链试到通为止 —— 那是 `grab` 的回退语义，不动它。 */
  var 每单下载并发 = 3;
  function 量一档(items, 记下, 挡过的, 并) {
    var 限 = Math.max(1, 并 > 0 ? 并 : 每单下载并发);
    var 位 = new Array(items.length), 下一个 = 0, 在飞 = 0, 收了 = false;
    return new Promise(function (d) {
      function 交回() {
        var 好 = [];
        for (var k = 0; k < 位.length; k++) if (位[k]) 好.push(位[k]);
        d(好);
      }
      function 一格完了() {
        在飞--;
        泵();
        if (!在飞 && 下一个 >= items.length && !收了) { 收了 = true; 交回(); }
      }
      function 跑(第) {
        var one = items[第];
        /* 同一版地址**只下一遍**：挡过的直接跳过（编组轮着看时这一片每一片都会再 peek 到同一张 320 的，
           不去重就是拿一条 240 秒的预算反复下载同一份废图） */
        if (挡过的 && 挡过的[one.url]) return setTimeout(一格完了, 0);
        grab([one.url].concat(one.alts || [])).then(function (r) {
          if (r && r.src) {
            one.已存 = r.src; one.w = r.w || 0; one.h = r.h || 0;
            one.size = r.size || 0; one.temp = !!r.temp;
            位[第] = one;
          } else {
            if (挡过的) 挡过的[one.url] = 1;
            if (记下 && r && r.error) 记下.最后一句 = r.error;
          }
          一格完了();
        }, 一格完了);
      }
      function 泵() {
        while (在飞 < 限 && 下一个 < items.length) { 在飞++; 跑(下一个++); }
      }
      泵();
      if (!items.length) { 收了 = true; 交回(); }
    });
  }

  /** 先试挑出来的那版地址，抓不到（签名对不上等）就退回下一版；
      **抓回来的字节真像素不到成果那一档的，也退回下一版，一版都不够就老实报"没拿到结果图"。**
      为什么要在下载之后再拦一道：地址上的模板名会骗人 —— 豆包的对话封面/头像那种地址常常不带 `~tplv-` 模板，
      而 `rankTpl` 给"没模板"的那一档是 419 万分，比聊天里真产物 `-cgen`（400 万）还高，
      `pickOf` 又是从第一条起步、只严格大于才换 —— 结果就是"回传的是对话的图标"（用户 2026-10-21 报的，
      现场量到那张错图 320×320）。字节解出来的宽高不会骗人，所以让它当最后一道闸。
      ⚠ 解不出像素（w/h 有一个是 0）时**不拦**：那是"不知道"，不能当"太小"，否则只是把回传变成不回传。
      `bad` 是递归里带上来的那份"被拦掉的记录"，全链都拦光时靠它说清到底拦了什么。 */
  var MIN_RESULT_EDGE = 480;         // 豆包生成出来的图最长边至少 720 那一档，480 是留了余量的地板
  /* 配方（T5-B）：这个地板也允许服务器改（64~4096 之外整版丢弃，见 recipe.js） */
  function 最小边() { return 成果最小边(MIN_RESULT_EDGE); }
  /** 下载那一步没量到像素（w/h 是 0 = "不知道"）时，拿**已经存好的字节**在渲染进程再解一次。
      他 2026-10-21 深夜那份现场就是：320×320 的对话头像被存进了卡片，而下载回报的宽高是 0 ——
      "不知道"不能当"不拦"的豁免证，本地字节解得出来就照旧拦（acmedia 是本进程协议，没有 CORS 那一关）。 */
  function edgeOfSaved(src) {
    return new Promise(function (res) {
      var settled = false;
      var done = function (w, h) { if (settled) return; settled = true; res(Math.max(w || 0, h || 0)); };
      var im = new Image();
      im.onload = function () { done(im.naturalWidth, im.naturalHeight); };
      im.onerror = function () { done(0, 0); };
      setTimeout(function () { done(0, 0); }, 4000);
      im.src = src;
    });
  }
  /* ---------------- #363 下载那一段的并发（他点的"4 单独做：纯提速、风险最小"） ----------------
     **全局只许 6 条同时在飞**，而且闸圈的是"真要发网络请求那一下"（`AC.ai.collect` 那一行），
     `grab` 递归试下一版**之前**先把到手的槽还掉 —— 所以"挑最好的那版、不行退下一版"的语义一个字没动。
     为什么要这道闸（不是每张卡各开各的）：编组 20 张同时在等结果时，每张都会在自己的那一眼里下候选。
     旧写法每张串行 → 最多 20 条同时飞；改成每张并行 3 条就变 60 条，60 份几 MB 的字节同时压进渲染进程
     （一份 5.6 MB ≈ 360 MB），慢的那张还把 CDN 的连接池占满 —— 他那份「5.6 MB 下 75.9 秒」正是这一形状。
     6 条 × 6 MB ≈ 36 MB 峰值，比旧写法的最坏情况还小，但每一张卡内部的候选是并着下的。 */
  var 下在飞 = 0, 下排 = [], 下限 = 6;
  function 放一格() {
    if (下在飞 >= 下限 || !下排.length) return;
    下排.shift()();
  }
  function 下闸(活) {
    return new Promise(function (d, e) {
      下排.push(function () {
        下在飞++;
        活().then(function (r) { 下在飞--; 放一格(); d(r); },
          function (x) { 下在飞--; 放一格(); e(x); });
      });
      放一格();
    });
  }
  function grab(urls, bad, 账) {
    var list = (urls || []).filter(function (u, i, a) { return u && a.indexOf(u) === i; });
    var 记 = 账 || [];
    var 地板 = 最小边();
    AC.webGen.lastGrab = 记;
    /* 一个都不剩就交 null（**不是**那份"被拦记录"）：让调用它的那一层去拼那句人话。
       第一版图省事把记录当结果 return 出去，那条链上头就拿到一个"既没有 src、也没有 error"的东西，
       面板只能报「生成失败：未知错误」—— 自测里四条当场红给他看。 */
    if (!list.length) return Promise.resolve(null);
    var 起 = Date.now();   /* ⚠ 这一刻在**排队之前**：所以 `每版下载[].ms` = 等槽 + 真下载，现场里别把它只当网速 */
    return 下闸(function () { return AC.ai.collect([{ url: list[0] }], 'https://www.doubao.com/'); }).then(function (r) {
      var one = r && r.length ? r[0] : null;
      /* 每一版地址花了多久 / 多少字节 / 解出多大 / 成没成 —— 现场里那句「取回 X 个图片」量的只是候选条数，
         分不清"下载慢"还是"试了好几版"（他 2026-11-04 那份 75.9 秒就是这么悬着的）。 */
      记.push({ 址: String(list[0]).slice(0, 90), ms: Date.now() - 起, 字节: (one && one.size) || 0,
        w: (one && one.w) || 0, h: (one && one.h) || 0, 成: !!(one && one.src),
        临时: !!(one && one.temp), 错: String((one && one.error) || '').slice(0, 80) });
      if (!one) return grab(list.slice(1), bad, 记);
      if (one.temp) return grab(list.slice(1), bad, 记).then(function (alt) { return alt || one; });
      var edge = Math.max(one.w || 0, one.h || 0);
      var know = Promise.resolve(edge);
      if (!edge && one.src) know = edgeOfSaved(one.src);
      return know.then(function (eg) {
        if (!(eg > 0 && eg < 地板)) return one;
        var note = (bad && bad.tooSmall) ? bad
          : { tooSmall: true, w: one.w || eg, h: one.h || eg, edge: 地板, urls: [] };
        note.urls.push(String(list[0]).slice(0, 120));
        return grab(list.slice(1), note, 记).then(function (alt) {
          return alt || { stage: 'fetch',
            error: '这一单只认到 ' + note.w + '×' + note.h + ' 那一档，够不上生成结果那一档（最长边要 ≥ ' +
              note.edge + '）—— 那是页面上的图标/封面或还没换出原图的那版，不是这次生成好的图，我没往卡片里存。' +
              '抓包那一路现在认回地址会**先量一次尺寸**，只有显示档就一直等这条对话、不再当场判死；' +
              '豆包那边要是已经出好了，右键这张卡再点一次「回传图片（去这条对话取）」就能取到',
            small: note, 每版: 记.slice(0, 8) };
        });
      });
    });
  }

  /** 从抓到的服务端返回（SSE / JSON）里按资源 id 归堆图片地址。
      豆包在接口里给了 DOM 上拿不到的版本，其中 ~tplv-...-image_raw 就是没烧水印的原图。 */
  function apiUrls(reqs) {
    var map = {}, vids = [];
    (reqs || []).forEach(function (r) {
      var text = String((r && r.body) || '');
      if (!text) return;
      urlsIn(text).forEach(function (u) {
        if (!/imagex-sign\.byteimg\.com|labis\/image|tos-cn-i/i.test(u)) return;
        var k = assetKey(u);
        if (!k) return;
        if (!map[k]) map[k] = [];
        if (map[k].indexOf(u) < 0) map[k].push(u);
      });
      videoUrlsIn(text).forEach(function (u) { if (vids.indexOf(u) < 0) vids.push(u); });
    });
    if (vids.length) {
      map.__video = vids.map(function (u) { return { url: u, shown: u, alts: [u], w: 0, h: 0, media: 'video' }; });
    }
    return map;
  }

  /* ---------------- #362 A：从**我们自己发出去的那条请求**里认这条对话的号 ----------------
     他 2026-11-04 问的"提交的提示词和节点卡片的提示词对应上，就知道哪个对话回传给哪张卡"，靠的就是这一条：
     那条请求的正文里**同时**写着这句提示词和这条对话的号，而它是我们自己按这张卡发出去的 ——
     一个字节都不必往提示词里加（往提示词里塞暗号那套会把这串字的风险铺满整批，他已经否了）。
     旧那一捞只翻**返回体**、还限定"整句对上"两档（见下面 realCid），所以 03:12 那份「残破铜镜」白丢：
     `凭哪层认的:门牌+整句`、`带门牌的:45` —— 请求明明认上了，`换成真号` 却一个字没有，
     于是这张卡攥着 `local_2231981278596180` 一路跑到提前放手，而拿临时号一跳就被豆包顶回空对话。
     ⚠ 只认**唯一**的一枚号：同一堆请求里认出两枚不同的号 = 证据互相矛盾，宁可不换。
        换错的下一片就会"名正言顺"地停在别人那条对话上取图，越错越深（#323 那道硬闸防的就是这个）。
     ⚠ 字段名不硬编码：键名里带 conversation|chat|thread|session|dialog、值是 12~24 位纯数字的都算候选，
        认到的键名跟着现场出去 —— 下份现场就能回答"豆包到底把这条对话的号写在哪个字段"。
        `local_xxx` 这种临时号天然过不了纯数字那道，不会被当成真号。 */
  function 号从请求(reqs, 只看返回) {
    var 强 = {}, 弱 = {}, 键 = {}, 几条 = 0;
    /* 认号字段分两档：`conversation_id / chat_id / thread_id / dialog_id / session_id` 这种**就叫号**的字段最硬；
       其他键名里带着 conversation/chat/thread/session/dialog 又以 id 结尾的算软一档（`session_start_time` 那类
       13 位时间戳不算候选 —— 不然每条请求都自带一枚假号，这一路永远"认不出唯一号"）。
       硬档认到唯一一枚就用它；硬档一枚都没有、软档恰好一枚才用软档；两边混出两枚以上 = 矛盾，一枚都不换。 */
    var 硬式 = /^(conversation_?id|chat_?id|thread_?id|dialog_?id|session_?id)$/i;
    /* #368 只做证据：**每个字段名各自认到了哪几枚号、是从"我们发出去的那段正文"还是从"返回体"里读的**，
       再加上这些号出自哪几条请求（地址尾）。04:09 那份「玉佩」只有 `号捞到几枚:8` + 一列字段名，
       分不出这 8 枚是「消息列表那条请求里挂着整列对话的号」带进来的，还是 `session_id` 这种
       字段本来就不是对话号 —— 而这两种改法完全不同（前者只喂 postData、后者把那个键剔掉）。
       ⚠ 这一栏不许顺手改判据：没有数据之前猜哪个字段可信 = 拿"不错传"去赌（#323 那道硬闸）。 */
    var 各 = {}, 出处 = {};
    function 归(从, k, v) {
      var o = 各[k] || (各[k] = {});
      if (从 === '发' || o[v] !== '发') o[v] = o[v] === '发' ? '发' : 从;
    }
    function 扫(文, 从, 址) {
      if (!文 || 文.length < 24) return;
      var m, re = /"([A-Za-z_]*(?:conversation|chat|thread|session|dialog)[A-Za-z_]*id)"\s*:\s*"?\s*(\d{12,24})(?!\d)/gi;
      while ((m = re.exec(文))) {
        if (硬式.test(m[1])) 强[m[2]] = 1; else 弱[m[2]] = 1;
        if (键[m[1]] == null) 键[m[1]] = 1;
        归(从, m[1], m[2]);
        if (址) 出处[址] = (出处[址] || 0) + 1;
      }
    }
    (reqs || []).forEach(function (r) {
      var 发 = unesc(String((r && r.postData) || ''));
      var 回 = unesc(String((r && r.body) || ''));
      if ((只看返回 ? 回 : 发 + ' ' + 回).length < 24) return;
      几条++;
      var 址 = String((r && r.url) || '').replace(/^https?:\/\/[^/]+\//, '').replace(/\?.*$/, '').slice(0, 42);
      if (只看返回) 扫(回, '回', 址);
      else { 扫(发, '发', 址); 扫(回, '回', 址); }
    });
    var 强清单 = Object.keys(强);
    var 弱清单 = Object.keys(弱).filter(function (k) { return !强[k]; });
    /* 两档的关系是**互相同意才算数**，不是"硬的压过软的"：
       硬档唯一且软档没有另一枚不同的号 → 用它；硬档一枚都没有、软档恰好一枚 → 用它；
       软硬各说各话（03:12 那种最阴的形状：我们自己的请求里软字段写着这条对话的号，
       消息列表返回里硬字段写着**别条**对话的号）= 证据打架，一枚都不换，宁可可攥着临时号把病照实说。 */
    var 号 = '';
    if (强清单.length === 1 && !弱清单.length) 号 = 强清单[0];
    else if (!强清单.length && 弱清单.length === 1) 号 = 弱清单[0];
    var 各清单 = {};
    Object.keys(各).slice(0, 8).forEach(function (k) {
      各清单[k] = Object.keys(各[k]).slice(0, 4).map(function (v) { return v + ':' + 各[k][v]; });
    });
    return { 号: 号, 几个: 强清单.length + 弱清单.length,
      键: Object.keys(键).slice(0, 6), 几条: 几条,
      各: 各清单, 出处: Object.keys(出处).slice(0, 4) };
  }

  /** 从抓包里把"这一单自己那条请求"认出来，把它返回里挂出来的成果地址交回去（#201 的真并行收图）。
      为什么不能只靠"跳回那条对话在页面上看"：豆包新建那条对话，地址上写的是**临时号** `local_xxx`，
      服务器认的是后来才换上去的真号 —— 拿临时号去 pushState，豆包的路由直接把这一页顶回一条**空对话**
      （2026-10-21 他的现场：`现在` 那栏写着 https://www.doubao.com/chat，正文里那句提示词也没了，
      `侧栏` 只有一列「新对话 / 定时任务」那种导航钮，连历史对话的标题都看不见）。
      而这条请求本来就在我们眼皮底下发出去过：POST 正文里有这句提示词，它的返回里就是成果图 / 视频地址。
      按"哪条请求的正文里有这句提示词"来认领，几条对话各归各的，那一页一个字都不用动。 */
  function mineFromReqs(reqs, prompt, wantVideo, since, mustWhole, chatId) {
    var raw = String(prompt == null ? '' : prompt).replace(/\s+/g, '');
    var flat = tipOf(prompt, 24);
    /* 这条对话的门牌（/chat/ 后面那一截，去掉 query/hash）：豆包每次生成请求的正文里都带着它落在哪条对话。
       拿门牌认比拿提示词认**可靠得多** —— 提示词在页面上会被摊平、加【参考图N】、被豆包改写，
       整句/前 64/前 24 三把钥匙一起打不开是真发生过的（2026-10-21 他那份现场就是「请求对上=0」，
       于是这一单改去页面上扫，扫到**别条对话的封面**当成果回了卡片）。
       门牌对不上不会更糟：照旧走提示词那三层。 */
    var cid = String(chatId || '').replace(/^.*\/chat\//, '').split(/[?#]/)[0].replace(/\s+/g, '');
    /* 认上之后还要留一份"为什么认不上"的账：查过几条正文、里面有几条带着这个门牌 ——
       下次他再发一份现场，我一眼能看出是豆包正文里压根不带门牌，还是我们没拿到门牌。 */
    /* 认不上门牌时才按提示词**一层一层**试，长者优先：整句 → 前 64 字 → 前 24 字，哪一层先认上就只留那一层的命中。
       ⚠ 不能"三条里中一条就算"（keys.some）：那等于拿最短那把钥匙开门 —— 编组里几张卡的分镜提示词
       开头一模一样（只差行首「001-」「002-」），前 24 字互相都能在对方正文里找到，
       于是 A 也把 B 那条请求认领了 → 他 2026-10-21 报的「编组内一键生成的图，全部回传成错误的图片」。
       一层都不认上就退回页面按对话看，绝不硬认（宁可慢，不要把别人那条的图写进这张卡）。 */
    var keys = [raw, raw.slice(0, 64), flat].filter(Boolean);
    /* 一档一档定级（数字越小越硬）：
         0 = 门牌 + 整句都对上   —— 最硬，两样证据互相印证
         1 = 整句   2 = 前 64 字   3 = 前 24 字
         4 = 只有门牌 —— 最软：一条对话的**所有**请求都带门牌（消息列表那条里面装着上一轮的图和他自己
             粘的参考图），所以这一档必须再过一道产物命名空间的筛，见下面 onlyCid
       ⚠ 门牌不能压过"整句对上"：那等于把别人那条请求的证据让位给一条最软的。 */
    var tier = 9, cand = [], seenPost = 0, withCid = 0;
    (reqs || []).forEach(function (r) {
      var post = unesc(String((r && r.postData) || '')).replace(/\s+/g, '');
      if (!post) return;
      seenPost++;
      var hasCid = !!(cid && post.indexOf(cid) >= 0);
      if (hasCid) withCid++;
      var lv = -1;
      for (var k = 0; k < keys.length; k++) { if (post.indexOf(keys[k]) >= 0) { lv = k; break; } }
      var t = lv >= 0 ? (hasCid ? 0 : lv + 1) : (hasCid ? 4 : -1);
      if (t < 0) return;
      /* F2（发布前体检 #254）：带 since 时，**没带时刻**的请求只许在"整句对上"那两档（0/1）算数。
         前 64 / 前 24 / 只门牌这几档证据本来就软，再配上"不知道几点发的"，就会在新一单自己的请求
         还没到之前，把上一单同开头那条老请求认成本单的成果（生产抓包每条都盖 t，这条只挡漏的）。 */
      if (since && r.t == null && t >= 2) return;
      if (t < tier) { tier = t; cand = []; }
      if (t === tier) cand.push(r);
    });
    /* F1（发布前体检 #254；2026-10-21 深夜他那份现场把这道筛从门牌档扩到了**所有档**）：
       同一档里若**生成请求也在场**，就不信"拉消息列表"那类载体 —— 消息列表的正文会**回声你的提示词**
       （整句档也认得上它），里面还装着对话头像和上一轮的图；他 22:59 那单就是整句认上了消息列表、
       把 320×320 的头像存进了卡片。只有消息列表一条证据时照旧信它：那是 #227 的救命档
       （豆包改写了提示词，门牌是唯一钥匙）。 */
    function isHist(r) { return /\/im\/(chain|conversation|message)\b/.test(String((r && r.url) || '')); }
    var candAll = cand.slice();       /* 真门牌从"过滤前"那一堆里捞：消息列表的返回里也带着它，别因为上面那道筛丢掉 */
    if (cand.length > 1 && cand.some(function (r) { return !isHist(r); })) {
      cand = cand.filter(function (r) { return !isHist(r); });
    }
    /* 手工回传那一趟（mustWhole）只许**整句**（或门牌+整句）对上：这一趟不比底片、手里就这一条凭据，
       拿"前 24 字相同"去认，很可能认到同一段分镜里别的卡片那条请求 —— 图就在这页上，
       却把别人那张的成果写进这张卡（他 2026-10-21 报的「手动回传抓到错误的图片」）。 */
    if (mustWhole && tier > 1) { cand = []; tier = 9; }
    /* ⚠ #7（G2）第二道：光把手里的门牌送去认那几档**还不够** —— #364 已经量过「豆包那条写提示词的请求
       根本不写门牌」，所以几张兄弟卡共用同一句提示词时，上面那一档会把它们**全都**收进同一份候选，
       而回传这一趟不比时刻（`since=0` 是对的：成果可能早就在那条对话里了）。
       这一道按**每条候选自己那份正文里的号**判：那条请求明摆着属于**别条对话**就不是这一单的，一条不留。
       认不出号的（正文里没写号 / 写了几枚互相矛盾）**不许**当成"不是"—— 那样会把 #227 那种"只有消息列表
       一条证据"的救命档也筛掉。手里是 `local_` 临时号时这一道整个不走（拿临时号去比 = 条条都"属于别条"）。 */
    if (mustWhole && 是真号(cid) && cand.length > 1) {
      var 是自己的 = [];
      cand.forEach(function (r) {
        var 属 = 号从请求([r], false);
        if (属.号 && 属.号 !== cid) return;      /* 这条请求属于别条对话 */
        是自己的.push(r);
      });
      cand = 是自己的;                            /* 全被筛光 = 照实说"没认上"，绝不猜一条写进卡片 */
      if (!cand.length) tier = 9;
    }
    var hit = cand.length, bodies = 0, urls = [], vids = [];
    /* 时间也要认：这一单是自己几点送出去的面板知道（job.sentAt）。抓包缓冲整扇窗口共用，
       里面可能还留着**上一单**那条同句提示词的请求（他喜欢把一段词复制给几张卡）。
       没带时刻的请求（自测里那些假抓包）照旧认，不让这条改动把老用例判红。 */
    if (since) cand = cand.filter(function (r) { return !r.t || r.t >= since; });
    hit = cand.length;
    /* 门牌核对闸（2026-11-12 他三张卡同一句话：图片605 交卷交成了图片607 的图）：
       交卷前把每条候选**返回体自己**写的 conversation_id 读出来 —— 那是豆包亲口说"这条回答是给哪条对话的"。
       ⚠ 11-12 13:5x 第二轮把拦的条件从"那枚号正被别单攥着"改成**只要跟手里这枚真号不同就拦**。
       为什么必须改：图片637（单发）认领的那条 57KB 返回体明写着 `38453304414945026`，而它手里的号是
       `38453350104910082` —— 号对不上，可旧条件要"我们已经知道那是别人的"才拦；那一刻 635 还没交卷
       （晚 4.7 秒才登记）、它的号也只在**它自己的返回体里**，两个名单里都没有 → 闸当"没人在用的号"放过去，
       637 和 635 于是下载了**同一个成果地址**（`每版下载.址` 两边逐字相同）。兄弟单的号我们只有等它先认领才知道，
       所以"要已知"这一条永远慢一步 —— 只能改成照返回体自己那张嘴判。
       剩下的风险照实说：万一手里这枚真号本身是记岔的（我们记了旧对话的号），这一拦会**等不到自己那条**、
       最后超时 —— 超时那句现在会把 `串号拦下` 几条带出来，看得见，而不是静默拿一张错的回卡片。
       号读不出 / 一枚返回体里有几枚互斥的号 / 手里是 local_ 临时号（#227/#362 的升级那一档）→ 一个字都不做。
       旧的 G2 那道只在**手动回传**、只比请求正文；豆包写提示词那条请求根本不写门牌（#364 量过），
       所以同句并发的正常那一趟一直没人核返回体 —— 这一道补的就是那个盲区。时刻筛只能挡"比我先发"的
       兄弟卡，"比我后发"的只有号能分。 */
    var 串号拦下 = 0, 串号样例 = [];
    /* ②（#493）被这道闸挡下的每一条：那枚号 + 它是从哪条请求看见的 + 那条请求的正文里有没有**这一单发出去
       的那句原话**。这一份只喂下面的 `号改认`（现场里看得见"该改认成哪枚、凭什么"），不参与收图。 */
    var 拦下的号 = [];
    cand.forEach(function (r) {
      var body = unesc(String((r && r.body) || ''));
      if (!body) return;
      if (是真号(cid)) {
        var 枚 = {}, 几 = 0, 哪枚 = '', mC, reC = /"conversation_?id"\s*:\s*"?\s*(\d{12,24})(?!\d)/gi;
        while ((mC = reC.exec(body))) { if (!枚[mC[1]]) { 枚[mC[1]] = 1; 哪枚 = mC[1]; 几++; } }
        if (几 === 1 && 哪枚 !== cid) {
          串号拦下++;
          if (串号样例.length < 3) 串号样例.push(哪枚);
          /* ②（#493）留一份证据：拦下来的这枚号是**从哪条请求**看见的，那条请求的正文里有没有
             这一单发出去的那句原话。尺子跟上面"整句对上"**同一把**（`raw` = 提示词压掉所有空白，
             正文也照 `unesc + 压空白` 摊平）—— 两处各写一套就会有两种口径，那正是最怕的事。
             ⚠ 只数不改：这一条照旧丢掉，收不收跟现在一个字都不差。 */
          var 那笔发 = unesc(String((r && r.postData) || '')).replace(/\s+/g, '');
          拦下的号.push({ 号: 哪枚, 条: r, 整句: !!(raw && 那笔发.indexOf(raw) >= 0) });
          return;
        }
      }
      bodies++;
      urlsIn(body).forEach(function (u) {
        if (!/imagex-sign\.byteimg\.com|labis\/image|tos-cn-i/i.test(u)) return;
        if (u.indexOf('data:') === 0) return;
        if (urls.indexOf(u) < 0) urls.push(u);
      });
      videoUrlsIn(body).forEach(function (u) { if (vids.indexOf(u) < 0) vids.push(u); });
    });
    /* ②（#493）门牌认错之后**按铁证认回来**：两条同时成立才有这一栏，缺一条就跟现在逐字一样（照旧拦、照旧不收）。
         条件一 `!bodies` —— 手里这枚门牌这一路**一条返回都没带来过**（直接拿这道闸自己那本账判，
                   不另起一遍筛选，免得两处口径不一样）；
         条件二 —— 被拦下的那枚号所属的**请求正文**（postData，不是返回体）摊平之后就包含
                   **这一单发出去的那句原话**（跟"整句对上"同一把尺子，见上面 `那笔发`）。
       ⚠ 这一栏**只是证据，不是放行**：上面那道闸一个字没动，这一眼照样一条地址都不交。
         改不改门牌由**调用方**（capTry → noteChat）判，那边还要过两道现成的闸：
           · 这枚号正被别的在飞的单握着 → #492 那第四道守卫（`在握号`）不记；
           · 这枚号已经给别的卡收过工 → 照 `号被占` 那条规矩不换。
         所以 11-12 那种"637 拿回 635 的图"（几张卡复制**同一句词** → 条件二也成立）在这里仍然被挡住：
         635 那一刻就在收图排里握着自己的号，`在握号` 命中 → 一个字都不改。
       ⚠ 拦下来的是**几枚互不相同的号** = 证据互相矛盾，一枚都不认（跟 `号从请求` 那条"只认唯一的一枚号"同规矩）。 */
    var 号改认 = null;
    if (!bodies && 拦下的号.length) {
      var 那枚 = '', 打架 = false, 凭整句 = null;
      for (var ci = 0; ci < 拦下的号.length; ci++) {
        var 那笔拦 = 拦下的号[ci];
        if (!那枚) 那枚 = 那笔拦.号;
        else if (那笔拦.号 !== 那枚) { 打架 = true; break; }
        if (!凭整句 && 那笔拦.整句) 凭整句 = 那笔拦;
      }
      if (!打架 && 那枚 && 凭整句) {
        号改认 = { 号: 那枚, 拦下几条: 拦下的号.length,
          凭哪条请求: { 址: String((凭整句.条 && 凭整句.条.url) || '').replace(/^https?:\/\/[^/]+\//, '').slice(0, 46),
            正文几字: unesc(String((凭整句.条 && 凭整句.条.postData) || '')).length,
            有返回几字: String((凭整句.条 && 凭整句.条.body) || '').length,
            发于送出后ms: (凭整句.条 && 凭整句.条.t != null && since) ? 凭整句.条.t - since : null } };
      }
    }
    var alts = {}, out = [];
    /* Compute server conversation ID before finalizing video results so async / follow-up requests
       (such as manual confirmation POSTs, /im/chain GET polls, and WebSocket push frames) for this
       conversation can be mined when message #1 only returned the confirmation prompt. */
    var 手里真号 = 是真号(cid);
    var 我的请求 = 手里真号 ? [] : (reqs || []).filter(function (r) {
      var post = unesc(String((r && r.postData) || '')).replace(/\s+/g, '');
      if (!post) return false;
      if (since && r.t && r.t < since) return false;
      if (cid) return post.indexOf(cid) >= 0;
      return !!raw && (post.indexOf(raw) >= 0 || post.indexOf(keys[1]) >= 0);
    });
    var 号眼 = 号从请求(我的请求, false);
    var realCid = 号眼.号, 号从哪 = 号眼.号 ? '这一单那条请求的正文' : (手里真号 ? '手里已经是真号' : '');
    if (!realCid && tier <= 1 && !号眼.几个) {
      /* ⚠ 只在正文那一路**一枚号都没看见**时才退到返回体那一路。它看见过矛盾（认出两枚打架的号）时不许翻案：
         返回体那一路读的是同一堆请求里更松的一层，翻案就等于"第一眼看出的矛盾不算数"——
         而矛盾恰恰是最该拦住的那次升级（翻成功就是把卡片停到了别人那条对话上）。 */
      var 旧眼 = 号从请求(candAll, true);
      if (旧眼.号) { realCid = 旧眼.号; 号从哪 = '那条请求的返回'; }
      /* 现场里报"看见更多的那一路"：正文那一路一枚号都没见过（比如手里没门牌、没一条请求喂得进去）才换成返回体的账，
         它已经认出两枚互相矛盾的号时就留着它那本 —— 不然"号字段都没有"和"号对不上"这两种病在文件里长一个样。 */
      if (旧眼.几条 && !号眼.几个) 号眼 = 旧眼;
    }
    var effCid = 手里真号 ? cid : (是真号(realCid) ? realCid : '');
    if (wantVideo && !vids.length && 是真号(effCid)) {
      (reqs || []).forEach(function (r) {
        if (!r || (since && r.t != null && r.t < since)) return;
        var post = unesc(String(r.postData || '')).replace(/\s+/g, '');
        var uStr = String(r.url || '');
        var body = unesc(String(r.body || ''));
        if (!body) return;
        var 枚2 = {}, 几2 = 0, 哪枚2 = '', mC2, reC2 = /"conversation_?id"\s*:\s*"?\s*(\d{12,24})(?!\d)/gi;
        while ((mC2 = reC2.exec(body))) { if (!枚2[mC2[1]]) { 枚2[mC2[1]] = 1; 哪枚2 = mC2[1]; 几2++; } }
        if (几2 === 1 && 哪枚2 !== effCid) return;
        if (post.indexOf(effCid) < 0 && uStr.indexOf(effCid) < 0 && !(几2 === 1 && 哪枚2 === effCid)) return;
        var vFound = videoUrlsIn(body);
        if (vFound.length) {
          vFound.forEach(function (u) { if (vids.indexOf(u) < 0) vids.push(u); });
          bodies++;
          if (hit === 0) hit = 1;
          if (tier === 9) tier = 4;
        }
      });
    }
    (wantVideo ? vids : urls).forEach(function (u) {
      var k = wantVideo ? '' : assetKey(u);
      if (!k) { out.push(u); return; }
      if (!alts[k]) { alts[k] = []; out.push(k); }
      alts[k].push(u);
    });
    /* 配方（T5-B）：哪些地址算生成产物，跟 pollFn 里同一个口径 */
    var 命名 = 成果命名配方();
    function 像成果(s) {
      var t = String(s || '').toLowerCase();
      for (var ni = 0; ni < 命名.length; ni++) if (命名[ni] && t.indexOf(String(命名[ni]).toLowerCase()) >= 0) return true;
      return false;
    }
    var items = out.map(function (k) {
      var list = wantVideo ? [k] : (alts[k] || [k]);
      var sel = wantVideo ? pickVideoUrl(list) : null;
      return wantVideo
        ? { url: sel.url, shown: sel.url, alts: sel.urls, w: 0, h: 0, media: 'video', api: sel.urls, clean: sel.hasClean }
        : { url: pickOf(list), shown: list[0], alts: list, w: 0, h: 0, media: 'image',
            ready: true, gen: 像成果(list.join(' ')), api: list };
    });
    /* 只认上"门牌"（tier = 4，这一档最软）时必须再过一道**产物命名空间**的筛：
       豆包凡是跟这条对话有关的请求都带着门牌 —— 消息列表那条（/im/chain/single）里面装着这一条对话
       **上一轮**出的图、还有他自己粘进去的参考图，光认门牌就会把那些当成本次的成果写进卡片。
       认上句子的那几档（0~3）没这个问题（那句话就是这一单刚发的），所以那道筛只加在这一档。 */
    var onlyCid = tier === 4 && !wantVideo;
    var kept = onlyCid ? items.filter(function (o) { return o.gen; }) : items;
    /* 发送之前就上过这条对话线的地址，不可能是本次成果：头像、上一轮的图、他自己粘的参考，
       全都在开对话那几次拉取里出现过（t 早于这一单发送）。22:59 那单里头像就是这么混进候选的 ——
       像素闸是最后一道，这一道是把脏候选直接挡在门外。 */
    if (since) {
      var preSeen = {};
      (reqs || []).forEach(function (r) {
        if (!r || r.t == null || r.t >= since) return;
        var b0 = unesc(String(r.body || ''));
        if (!b0) return;
        urlsIn(b0).forEach(function (u) { preSeen[u] = 1; });
        videoUrlsIn(b0).forEach(function (u) { preSeen[u] = 1; });
      });
      kept = kept.filter(function (o) {
        var al = (o.alts && o.alts.length) ? o.alts : [o.url];
        return !al.every(function (u) { return preSeen[u]; });
      });
    }
    return { items: kept, 请求对上: hit, 有返回的: bodies,
      /* 现场里要说清是**凭哪一层**认上的：认到「前24字」那一档就该警惕（几张卡开头一样时会认错），
         只写「请求对上=1」看不出这是硬认的还是整句对上的。
         没认上时那两条账最值钱：查过几条正文（0 = 抓包里压根没正文可查）、带门牌的几条
         （>0 却没认上 = 我手里的门牌是临时号 local_xxx，跟豆包正文里那个真号不是一回事）。 */
      凭哪层认的: tier === 9 ? '没认上' : ['门牌+整句', '整句', '前64字', '前24字', '只有门牌'][tier],
      门牌: cid ? cid.slice(0, 40) : '（这一单没拿到对话地址）',
      真门牌: realCid,
      /* 没换到真号时这两栏就是答案：见过哪些字段名（`号字段`里根本没有 conversation_id 那类 = 豆包
         这条请求不带号，得换别的路）、查过几条请求、里面认出几枚互相矛盾的号（`几个`>1 = 不敢认） */
      号从哪: 号从哪, 号字段: 号眼.键, 号捞到几枚: 号眼.几个, 捞号查过: 号眼.几条,
      /* #368 只做证据（`号捞到几枚:8` 那一栏回答不了"这 8 枚是谁给的"）：
         `号谁给的` = 每个字段名各自认到的号，后缀 `:发` = 从我们发出去的那段正文读的、`:回` = 从返回体读的；
         `号出自哪几条` = 这些号出自哪几类请求（地址尾）。下一份现场就能定：
         只喂 postData 就能把「消息列表那条把整列对话的号都写进来」那种污染摘掉，
         还是得把 `session_id` 这类根本不写对话号的字段剔掉 —— 在那之前不动判据。 */
      号谁给的: 号眼.各, 号出自哪几条: 号眼.出处,
      门牌档滤掉的: onlyCid ? items.length - kept.length : 0,
      /* 串号拦下（2026-11-12 605/607 那单的形状）：返回体明写着别条对话的门牌、被门牌核对闸挡下的条数 + 那几枚号。
         >0 而这一单最后还是收了图 = 闸起作用、收的是自己那条的；到预算用完还是 0 张，账也在这两栏里。 */
      串号拦下: 串号拦下, 串号样例: 串号样例,
      /* ②（#493）门牌认错那一档的证据（见上面那段）：`!bodies` + 被拦那条请求的正文里有这一单那句原话 才有；
         没有就一直是 null —— **它不放行任何东西**，只是把"该改认成哪枚号、凭什么"交给调用方去判。 */
      号改认: 号改认,
      /* 正文指纹（只做证据，不改判据）：认上的那几条请求，各自正文有多长、挂着几枚图地址（前 3 段 key）、
         返回体里的对话号。下一份现场就能回答"参考图不同能不能当指纹分卡"——他 11-12 那三份里三张卡
         文字一模一样、只有图不同，若每条请求的图 key 稳定且互不相同，就把"图"从证据升成判据。 */
      正文指纹: cand.slice(0, 3).map(function (r) {
        var 发 = unesc(String((r && r.postData) || ''));
        var 回 = unesc(String((r && r.body) || ''));
        var ks = [], mm, reU = /https?:\/\/[^"\\ ]+/g;
        while ((mm = reU.exec(发))) {
          var uu = mm[0];
          if (!/imagex-sign\.byteimg\.com|labis\/image|tos-cn-i/i.test(uu)) continue;
          var kk = assetKey(uu) || uu.split('/').pop().slice(0, 12);
          if (kk && ks.indexOf(kk) < 0) ks.push(kk);
        }
        var cn = {}, cN = 0, mc, reC2 = /"conversation_?id"\s*:\s*"?\s*(\d{12,24})(?!\d)/gi;
        while ((mc = reC2.exec(回))) { if (!cn[mc[1]]) { cn[mc[1]] = 1; cN++; } }
        return { 文字: 发.length, 图几枚: ks.length, 图样: ks.slice(0, 3),
          回号: cN === 1 ? Object.keys(cn)[0] : (cN > 1 ? '几枚互斥' : '') };
      }),
      /* #364：认上的到底是**哪一条**请求 —— 地址尾、它的 mimeType、那一刻有没有返回体、它是发送后第几毫秒发出去的。
         04:29 那两份 `请求对上:1 / 有返回的:0 / 地址数:0` 一直到预算用完，光这三栏分不出是
         ①那条本来就是流式（拿不到 body）②body 还没到 ③我们认上的根本是另一类请求（比如消息列表）。
         下一份现场照这一栏就能定"抓包到底能不能给地址"，不用再猜。 */
      认上的是哪条: cand.slice(0, 3).map(function (r) {
        return { 址: String((r && r.url) || '').replace(/^https?:\/\/[^/]+\//, '').slice(0, 46),
          类: String((r && r.mimeType) || ''), 有返回: String((r && r.body) || '').length,
          发于送出后ms: (r && r.t != null && since) ? r.t - since : null };
      }),
      查过的正文: seenPost, 带门牌的: withCid };
  }

  /** 那一页是不是**没登录的豆包**：「登录」那颗只有没登录时才在（他 2026-10-22 01:28 那份：
      写进去 0/47 字，现场那份按钮清单里明晃晃一颗「登录」）。判据用注入回报里已经带回来的按钮清单，
      不为此多注入一次。 */
  function loggedOutPage(a) {
    var bs = (a && a.btns) || [];
    for (var i = 0; i < bs.length; i++) {
      var one = bs[i] || {};
      if (String(one.t || one.a || '').replace(/\s+/g, '') === '登录') return true;
    }
    return false;
  }
  function loggedOutHint(a) {
    return loggedOutPage(a) ? '：这一页是**没登录的豆包**（页上有「登录」那颗）—— 在左边账号管理器里点一下那张卡、把它的页面挂出来登录一次，或换成你登录着的那个账号再发' : '';
  }

  /** 「他那句确认到底提交上去了没」的凭据：抓包里出现一条**正文写着「确认生成视频」**的请求
      （时刻不早于这一单发送那一刻 —— 上一单残留的那句不算）。
      ⚠ 不能拿「这一单自己那条生成请求出现了」（`请求对上 > 0`）当凭据：那条请求里写的是**提示词**，
        我们第一次发送就已经有了。用它翻牌等于一点发送就写「正在生成中」，
        而豆包那句确认还压根没人提交（用户 2026-10-21 重述的第⑤条：提交了才许换那句）。 */
  var VIDEO_STARTED_RE = /视频生成好后[^。！？；]{0,12}主动发送|预计等待\s*\d+\s*分钟|你的视频生成好了|视频已生成|视频生成完成|本次使用[^。！？；]{0,40}生成[^。！？；]{0,20}预计/;
  var SHORT_CONFIRM_POST_RE = /"(?:text|content|query|prompt|message)":"(?:1|确认(?:生成(?:视频)?)?|开始生成|生成|好的?|是|ok|yes)"|(?:^|&)(?:text|content|prompt)=1(?:&|$)/i;
  function confirmSent(rl, since, chatId) {
    var n = 0, w = String(CONFIRM_WORD).replace(/\s+/g, '');
    var cid = chatCid(chatId || '');
    var hasRealCid = 是真号(cid);
    (rl || []).forEach(function (r) {
      if (!r) return;
      if (since && r.t != null && r.t < since) return;
      var post = unesc(String(r.postData || '')).replace(/\s+/g, '');
      var uStr = String(r.url || '');
      var body = unesc(String(r.body || '')).replace(/\s+/g, '');
      var isHist = /\/im\/(chain|conversation|message)\b/.test(uStr);
      if (post && post.indexOf(w) >= 0) { n++; return; }
      if (!isHist && post && hasRealCid && post.indexOf(cid) >= 0 && SHORT_CONFIRM_POST_RE.test(post)) {
        n++; return;
      }
      if (body && VIDEO_STARTED_RE.test(body)) {
        var 枚 = {}, 几 = 0, 哪枚 = '', mC, reC = /"conversation_?id"\s*:\s*"?\s*(\d{12,24})(?!\d)/gi;
        while ((mC = reC.exec(body))) { if (!枚[mC[1]]) { 枚[mC[1]] = 1; 哪枚 = mC[1]; 几++; } }
        if (hasRealCid) {
          if (几 === 1 && 哪枚 !== cid) return;
          if (post.indexOf(cid) >= 0 || uStr.indexOf(cid) >= 0 || (几 === 1 && 哪枚 === cid)) n++;
        } else if (!几 || 几 === 1) {
          if (post || uStr === 'ws://push') n++;
        }
      }
    });
    return n;
  }

  /** 抓包里认出**豆包回的那句要确认的话** —— 编组一次发三四张视频时的唯一快路（用户 2026-10-23 09:10 那三份现场）。
      为什么不能只靠"去页面上看一眼"：豆包只有一扇窗口，三张卡轮着看自己那条对话，每张只有约三成时间
      在自己那条上；那句回话挂在 B 那条里时，页面可能正停在 C —— 于是"认到"要等下一轮，慢就是从这里来的
      （那三份 确认这一步 里写着「回头盯了 1 眼」而盯了 14~21 秒，因为每一眼都要排队领窗口）。
      抓包这一眼**不要窗口、不切页面**，三条对话的回话同时都看得见；认的还是文字（返回正文里那句「确认后…开始…生成」），
      并且只认**正文里带着我们这段提示词的那条请求**的返回 —— 别人那一单、别人那条对话都不算。
      认到了也只当个信号：真正打字前仍要回自己那条对话、由 confirmFn 再判一遍（绝不在别人那条里打字）。 */
  function askInReqs(rl, prompt, since) {
    var w = tipOf(prompt, 24), RE = /确认后[^。！？；]{0,12}?(?:再|才)?开始[^。！？；]{0,8}?生成/;
    var whole = String(prompt == null ? '' : prompt).replace(/\s+/g, '');
    var o = { 看见: 0, 第几字: -1, 那句: '' };
    (rl || []).forEach(function (r) {
      if (!r) return;
      var post = unesc(String(r.postData || '')).replace(/\s+/g, '');
      /* 时刻这一道跟 mineFromReqs 的 F2 同一条：生产抓包每条都盖 t，漏盖的那条只许"整句对上"才算 ——
         不然上一单同开头那条老请求会把这一单的门铃按响（真打字前还有 confirmFn 把关，最坏是多问一眼）。 */
      if (since) {
        if (r.t != null) { if (r.t < since) return; }
        else if (post.indexOf(whole) < 0) return;
      }
      if (/\/im\/(chain|conversation|message)\b/.test(String(r.url || ''))) return;   /* 消息列表会回声正文，不算它 */
      if (!post || (w && post.indexOf(w) < 0)) return;                               /* 不是这一单问的那条 */
      var body = unesc(String(r.body || '')).replace(/\s+/g, '');
      if (!body || body.indexOf('确认后') < 0) return;
      var m = RE.exec(body);
      if (!m) return;
      o.看见++;
      if (o.第几字 < 0) { o.第几字 = m.index; o.那句 = body.slice(Math.max(0, m.index - 10), m.index + 40); }
    });
    return o;
  }

  /** 视频落到本地文件（acmedia://），这样离线能看、工程重载还在；存不下就退回豆包链接 */
  function saveVideo(url, headers) {
    var d = AC.desktopApi();
    if (!d || !d.saveMedia) return Promise.resolve({ src: url, temp: true, video: true });
    /* headers：有的服务商（OpenAI 那一套视频口）成片只能带着自己的密钥去下，
       主进程那边才有跨域能力，所以这一层只是把请求头递下去。 */
    return d.saveMedia(url, undefined, headers).then(function (r) {
      if (r && r.src) return { src: r.src, temp: false, video: true, local: true };
      return { src: url, temp: true, video: true, error: (r && r.error) || '' };
    }, function () { return { src: url, temp: true, video: true }; });
  }

  /** 抓包里找 vid（`"vid":"v0…"` 或 `"video_id":"v0…"`） */
  function vidsIn(text) {
    var out = [], s = String(text || '').replace(/\\+/g, '');
    var re = /"(?:vid|video_id)"\s*:\s*"(v[0-9a-z]{16,})"/gi, m;
    while ((m = re.exec(s))) { if (out.indexOf(m[1]) < 0) out.push(m[1]); }
    return out;
  }

  /** 豆包页面调自家接口那串会话参数（device_id / web_id 等），从已抓到的同域请求里抄 */
  function sessionQuery(reqs) {
    for (var i = 0; i < (reqs || []).length; i++) {
      var u = String((reqs[i] && reqs[i].url) || '');
      if (/^https:\/\/www\.doubao\.com\/(im|chat)\//.test(u) && u.indexOf('device_id=') > 0) return u.split('?')[1] || '';
    }
    return '';
  }

  /* 豆包自己就提供这个接口：页面用自己的登录态 POST 一批 vid，服务端直接回不带标识的地址
     （实测 2026-10-10 18:39 抓包：{"code":0,"data":{"without_watermark":true,…lr=unwatermarked}}）。
     这一枪也在豆包页面里发，Cookie 和来源头都由浏览器自己带；不改任何签名参数，它给什么用什么。 */
  function noWmFn(opt) {
    var vids = (opt && opt.vids) || [];
    if (!vids.length) return { tried: false, why: '没有 vid' };
    var qs = (opt && opt.qs) || 'version_code=20800&language=zh&device_platform=web&aid=497858&real_aid=497858&region=CN&web_platform=browser';
    return fetch('https://www.doubao.com/creativity/resource/get_without_watermark?' + qs, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/plain, */*', 'Agw-Js-Conv': 'str' },
      credentials: 'include',
      body: JSON.stringify({ vid: vids })
    }).then(function (res) {
      return res.text().then(function (t) { return { status: res.status, text: t }; });
    }).then(function (r) {
      var j = null;
      try { j = JSON.parse(r.text); } catch (e) { return { tried: true, status: r.status, why: '返回不是 JSON' }; }
      var map = (j && j.data && j.data.download_video) || {};
      var list = Object.keys(map).map(function (k) { return { vid: k, url: String((map[k] || {}).download_url || '') }; })
        .filter(function (o) { return /^https?:/i.test(o.url); });
      return { tried: true, code: j && j.code, msg: (j && j.msg) || '', status: r.status,
        flag: !!(j && j.data && j.data.without_watermark), list: list };
    }, function (e) { return { tried: true, why: '请求失败：' + ((e && e.message) || e) }; });
  }

  /** 只在"服务端只给了带标档"时补这一枪；拿回干净地址就挂到对应的候选上 */
  function tryNoWatermark(picked, reqs, call) {
    var vids = [];
    (reqs || []).forEach(function (r) {
      vidsIn(String((r && r.body) || '')).forEach(function (v) { if (vids.indexOf(v) < 0) vids.push(v); });
    });
    if (!vids.length) return Promise.resolve({ tried: false, why: '抓包里没找到 vid' });
    return call(code(noWmFn, { vids: vids, qs: sessionQuery(reqs) })).then(function (r) {
      r = r || { tried: true, why: '注入没返回' };
      var clean = (r.list || []).filter(function (o) { return wmInfo(o.url).clean; });
      r.cleanCount = clean.length;
      if (r.code === 0 && clean.length) {
        picked.forEach(function (one, i) {
          var hit = clean.filter(function (o) { return one.url && o.url === one.url; })[0] || clean[i] || clean[0];
          if (hit) one.nwUrl = hit.url;
        });
      }
      AC.webGen.lastNoWm = r;
      return r;
    }, function (e) {
      var r = { tried: true, why: '请求失败：' + ((e && e.message) || e) };
      AC.webGen.lastNoWm = r;
      return r;
    });
  }

  /* 一单的预算（毫秒）。2026-10-20 他报"有些生成好的图没回传到卡片"，那几份 豆包回传链路.json
     写的都是同一句「这一单等太久（200 秒）没等到回音」—— 图其实回来了，只是比看门狗晚，
     被当"晚到"丢掉了；几张卡一起发给豆包时它们在服务端也是排队的，一张 2K 图慢的时候两三分钟。
     三档各管一件事，改一处就要三处对得上，所以只写在这一张表里：
       · poll —— 这一单总共愿意等结果等多久（分时收图：一片一片加起来，不是死占窗口）
       · watch —— 面板放手的看门狗（必须比 poll 长，不然图回来了也不等了 = 上一条的病根）
       · turn —— 一次动作最多占着豆包那扇窗口多久（桥卡住 / 页面半路没了时的兜底） */
  var BUDGET = {
    image: { poll: 240000, watch: 300000, turn: 60000 },
    video: { poll: 900000, watch: 960000, turn: 120000 },
    /* 反推提示词（#295 用法二走豆包那条）：豆包回一段字比出图快得多，但它写起来是一个字一个字吐的，
       给的预算比图片短一档、比看门狗短一档就够；真等满也要照实说"没等到那段回答"。 */
    text: { poll: 180000, watch: 240000, turn: 60000 }
  };
  function budgetOf(kind) { return BUDGET[kind === 'video' ? 'video' : kind === 'text' ? 'text' : 'image']; }

  /* #499（2026-11-14 他那份「画面10-副本-副本」）：**这一眼扫到的东西里，有没有这一单要的那一类**。
     原来 waitRot 的交卷条件是 `c.imgs.length > 0` —— 页面上有"任何图"就交卷，可它要的是**视频**。
     豆包那条对话里 44 个 img（刚交出去的参考图回显、侧栏封面、上一轮残留）会把这一单提前拽出等结果循环，
     交回外层后 `6640` 再按 `media === 'video'` 一筛全丢 → 当场判"页面 img 44 / video 0"，
     **900 秒的视频预算只用了 229 秒**，而豆包那边其实还在做（他后来去那条对话手动回传，视频是出好了的）。
     ⇒ 内层"要不要交卷"和外层"挑哪一类"必须是同一把尺，否则每一张图多的视频单都会提前假失败。 */
  function 有这一类(video, c) {
    var 要类 = video ? 'video' : 'image';
    var 项 = (c && c.imgs) || [];
    for (var i = 0; i < 项.length; i++) if (项[i] && 项[i].media === 要类) return true;
    /* 接口/页面直接给的地址也算（视频常常只以 blob 或接口直链出现，见 6644 / 6650 那两段） */
    return !!(c && c.srcs && c.srcs.length);
  }

  /* 分时收图一片多久（#199）。轮着看的那几单越多，每片越短 —— 这样"隔多久回来看这条对话"
     基本不随单数变：编组一次发 30 张时若还按 4.5 秒一片，转一圈要两分半，图早就在豆包挂好了
     却迟迟没人看，正好又长成他报的那种"图没回传到卡片上"。 */
  var SLICE_ROUND_MS = 24000;
  /* 一片的**上限**从 4.5 秒（视频 9 秒）收到 1.6 秒（视频 3 秒）：
     这一片是"占着那扇唯一窗口往里看"的时间 —— 交单排里有人等着发下一张时，他等的就是这一片的尾巴。
     他 2026-10-21 报的「图片点击发送，到提交给豆包页面很慢」一大半是这么排出来的（另一处见 settleMs）。
     收图不会变慢：一片之内是 150ms 一轮地盯，出好了当场就交；片短了只是"隔多久回来看这条对话"更勤。 */
  function sliceFor(count, video, fixed) {
    if (fixed) return fixed;
    var hi = video ? 3000 : 1600, lo = video ? 1500 : 700;
    return Math.max(lo, Math.min(hi, Math.round(SLICE_ROUND_MS / (Math.max(0, count) + 1))));
  }

  /* ---------------- 窗口分时（#199：A/B/C 三条对话同时在生成）----------------
     豆包只有一扇网页窗口，主进程的注入永远打在这一扇上，所以任何时刻只能有一个动作在里面跑。
     但"一整单独占、从头跑到尾"不是必须的 —— 用户 2026-10-20 真机实测：三张卡分别提交进三条对话，
     豆包在服务端是**同时**生成这三条的，页面切走再切回来，图还在。于是这一层改成两排：
       · 交单排 subQ：点新对话 → 粘参考图 → 写提示词 → 发送。这一段共用同一个输入框，必须一张接一张，
         优先级也更高 —— 用户点一次发送要当场亮，不该排在别人等结果后面。
       · 收图排 waitQ：已经交出去、豆包正在生成的每一单只领**一小片**时间：跳回自己那条对话看一眼，
         没出好立刻把窗口还给下一单。谁先看出来，谁先回到自己那张卡片上 —— 就是他要的那句话。
     唯一的例外：视频那颗「确认生成」按设置留着**手动**时，页面必须停在那条对话等他点（这种单子
     回到交单排里占着窗口，别的等它）—— 不然页面一直来回跳，他根本来不及点。 */
  var subQ = [], waitQ = [], turnNow = null;
  /* ①（#492）：**此刻这一批在飞的单各自握着哪枚真号** —— 交单排 + 收图排 + 正在攥窗口那一单。
     只给 `noteChat` 用：挡住"手里还空着号、一眼读到的是别人那条的真号"这一类认错门牌
     （11-13 那次图片779 把画面3 的 38452229005273090 记成了自己的号，之后 240 秒筛的全是别人的流量）。
     它不做等待、不改道、不影响排队 —— 查不到就照旧。 */
  function 在握号() {
    var out = [], 见 = {};
    function add(j) {
      if (!j || j.dead || !navSafe(j.url)) return;
      var c = chatCid(j.url);
      if (!c || 是临时号(c) || 见[c]) return;
      见[c] = 1;
      out.push({ 号: c, 卡: String((j.g && j.g.nodeName) || '') });
    }
    subQ.forEach(function (t) { add(t.job); });
    waitQ.forEach(function (t) { add(t.job); });
    if (turnNow) add(turnNow.job);
    return out;
  }
  var TURN_CAP = 60000;       /* 一次动作最多占窗口这么久：桥卡住 / 页面半路没了，不能把一整排人堵死 */

  /** 交单排里"前面还有几单"→ 面板据此把卡片上那句写成「排队中：前面还有 N 单」，看门狗也往后推。
      正在交的那一单也算在前面（它手上那扇窗口还没让出来）；已经交出去的（submitted）不再看这条排。 */
  function qTell() {
    var ahead = turnNow && !turnNow.job.submitted ? 1 : 0;
    for (var i = 0; i < subQ.length; i++) {
      var j = subQ[i].job;
      if (j.submitted) continue;
      try { j.tell(ahead + i); } catch (e) { void e; }
    }
  }
  function pump() {
    if (turnNow) return;
    var t = subQ.length ? subQ.shift() : (waitQ.length ? waitQ.shift() : null);
    if (!t) return;
    turnNow = t; qTell();
    /* 还窗口这件事可以**提前**：交单那一段（点新对话→粘图→写词→发送）跑完就该还，
       等结果不用占着 —— 所以 run() 收到一个 free()，它自己说"我这页用完了"。
       ⚠ 提前还的时候这一片的兜底计时器也要一起拆掉：不拆的话它会在 60 秒后把这个**还在正常等图**的
       单判成"卡死"交回一个假错误，正好是要避免的那种"图回来了但被当晚到丢掉"。 */
    function free() {
      clearTimeout(timer);
      if (turnNow !== t) return;
      turnNow = null;
      followNow(); pump();
    }
    var timer = setTimeout(function () {
      if (t.over) return;
      t.over = true;
      if (turnNow === t) turnNow = null;
      /* 窗口硬收回来的时候，被放弃的那一段 chain 并不会自己停 —— 它手上还有好几个 await 在排队，
         下一个 `call()` 照样打进那一页，而这一页此刻已经归下一单用了：两单同时写同一个输入框，
         谁提交的是哪句就没人说得清（审计 B8）。打上这一单的"死牌"，注入那一道闸（见 call）就此拦住。 */
      t.job.dead = 'turn';
      t.give({ error: '这一单在豆包窗口里卡了 ' + Math.round(t.cap / 1000) + ' 秒没回音：窗口先让给下一单', stage: 'turn' });
      followNow(); pump();
    }, t.cap);
    Promise.resolve().then(function () { return t.run(free); }).then(function (r) {
      if (t.over) return;                       /* 已经判它卡死：晚到的结果丢掉（窗口早还给别的单了） */
      t.over = true; free(); t.give(r);
    }, function (e) {
      if (t.over) return;
      t.over = true; free();
      t.give({ error: '豆包这一单半路崩了：' + String((e && e.message) || e), stage: 'turn' });
    });
  }
  /** 领一次窗口：排到了就跑 `fn(free)`，它的返回值原样交回去（连出错也当成结果，不 reject —— 老约定）。
      `fn` 里如果提前 `free()` 了，窗口就还给下一单，这一单的尾巴在窗口外面继续跑（分时收图就靠这个）。 */
  function turn(q, job, fn) {
    return new Promise(function (d) {
      var t = { job: job, run: fn, give: d, cap: (job && job.turnCap) || TURN_CAP, over: false };
      q.push(t); qTell(); pump();
    });
  }

  /* ---------------- 抓包：每个账号一格，按"这一格里还有几单在用"计数开关 ----------------
     几单同时在等结果时不能各自 captureStart/captureStop —— 后一单会把前一单要用的返回清掉。
     所以：第一单交进来时开，最后一单收完才关；每一单取自己要的那几张时只 peek（不动缓冲）。
     ⚠ #349 把这个计数从"全局一个数"改成"每个账号一个数"：A 那一格不能因为 B 交了一单就被关掉，
     主进程那边也是一格一份缓冲（见 main.cjs 的 `caps`）—— 两个账号同时在飞靠的就是这两句对上。
     键 = 这一单的账号 id；没带账号的（老口径、手动回传没记到号那一趟）落在空串那一格。 */
  var capN = {}, capOn = {}, capMove = '';
  function capKey(job) { return String((job && job.g && job.g.acc) || ''); }
  /* 交单那一下挂没挂上，是这一路最想知道又最难看见的事：主进程本来把原因写全了
     （「这一张卡的页面还没挂出来…」/「接管调试协议失败：…」/「打开 Network 事件失败：…」），
     旧写法 `!!r.ok` 压成一个布尔就丢了 —— 于是等结果那 60 秒到底是**压根没挂上**还是**挂上了但认领不上**，
     现场里一个字都看不出来（他 2026-11-04 01:48 那份只有 `等结果的判据:"ready"`，就是这个疑问）。
     ⚠ 只记账、不改时序：这里不多等、不重试 —— 每一次 peek 主进程自己会 `ensureCapture` 补挂。 */
  var capLast = {};
  function capOpen(job) {
    var k = capKey(job);
    capN[k] = (capN[k] || 0) + 1;
    if (capOn[k]) return capOn[k];
    var api = AC.desktopApi();
    if (!api || !api.captureStart) {
      capLast[k] = { at: Date.now(), ok: false, 为什么: '这一台读不到抓包通道（没有 captureStart 这条路）' };
      capOn[k] = Promise.resolve(false); return capOn[k];
    }
    /* 抓包附着也认主进程那枚全局钉号：混合渠道并发时它可能正指着 Muse 那一页（21:25 那张木桶的
       `交单时抓包` 就是「没找到网页窗口」）。这一枪之前先把本单账号那一扇钉回去，跟 call() 同一句。 */
    if (job && job.g && job.g.acc && AC.Pool && AC.Pool.pin) {
      try { AC.Pool.pin(job.g.acc); } catch (e) { void e; }
    }
    capOn[k] = Promise.resolve(api.captureStart(k, false)).then(function (r) {
      capLast[k] = { at: Date.now(), ok: !!(r && r.ok), 为什么: (r && r.error) || '',
        停在: (r && r.停在) || '', 有扇: !!(r && r.有扇), 换页: (r && r.换页) || '', 一格: (r && r.一格) || '' };
      if (r && r.换页) capMove = String(r.换页);
      return !!(r && r.ok);
    }, function (e) {
      capLast[k] = { at: Date.now(), ok: false, 为什么: 'captureStart 这一下自己抛了：' + String((e && e.message) || e) };
      return false;
    });
    return capOn[k];
  }
  function capPeek(job) {
    var k = capKey(job), api = AC.desktopApi();
    if (!capOn[k] || !api || !api.capturePeek) return Promise.resolve({ urls: [], seen: 0, reqs: [] });
    return capOn[k].then(function () {
      return api.capturePeek(k).then(function (r) {
        if (r && r.换页) capMove = String(r.换页);      /* 中途换了钉：现场里要看得见是哪一扇换过去的 */
        var reqs = (r && r.requests) || [], urls = [];
        reqs.forEach(function (q) { urls = urls.concat(videoUrlsIn(String(q.body || ''))); });
        if (reqs.length) AC.webGen.lastApi = reqs;
        return { urls: urls, seen: reqs.length, reqs: reqs };
      }, function () { return { urls: [], seen: 0, reqs: [] }; });
    });
  }
  function capClose(job) {
    var k = capKey(job);
    capN[k] = Math.max(0, (capN[k] || 0) - 1);
    if (capN[k] || !capOn[k]) return Promise.resolve(null);
    var p = capOn[k]; delete capOn[k];
    return p.then(function () {
      var api = AC.desktopApi();
      if (!api || !api.captureStop) return null;
      return api.captureStop(k).then(function (r) {
        var reqs = (r && r.requests) || [];
        if (reqs.length) AC.webGen.lastApi = reqs;
        return reqs;
      }, function () { return null; });
    });
  }

  /* 「选中哪张卡，展开着的豆包页就跟到哪条对话」——**产品上 2026-10-21 已经取消这条**（genPanel.show 不再叫 follow，
     选卡片时那一页一个字都不动）。下面这一小段 helper 保留着：它只被测试喂到，将来要做"手动跳到那条对话"
     一类动作时是现成的（分时收图那套窗口让位逻辑也还有效：正有单在等结果时不硬抢，改成把这一单插到收图排最前）。 */
  var followWant = null;
  function pageState() {
    return { busy: !!turnNow, url: (turnNow && turnNow.job && turnNow.job.url) || '' };
  }
  function followNow() {
    if (!followWant) return;
    var ps = pageState();
    if (ps.busy && ps.url && ps.url !== followWant.url) return;      /* 还在跑一个动作：下一次还窗口时再来 */
    var f = followWant;
    followWant = null;
    if (AC.Pool && AC.Pool.showChat) { try { AC.Pool.showChat(f.url, f.probe); } catch (e) { void e; } }
  }

  AC.webGen = {
    /** 注入用的纯函数，拿出来是为了能在自测里直接喂真数据 */
    parts: PARTS,
    /** 面板下拉 → 要在豆包页面上核对的清单；settingsFn 是页面里跑的那一段。
        两个都暴露出来：自测拿假豆包 DOM 直接喂，不用开登录窗口 */
    planFor: planOf,
    settingsFn: settingsFn,
    /** 「确认生成」那一段也直接喂假 DOM 测（自测里点的是我们造的那颗钮） */
    confirmFn: confirmFn,
    /** 「那句确认到底提交上去了没」——抓包那份判据也直接喂假抓包测（#218 第②条翻牌的凭据） */
    confirmSent: confirmSent,
    /** 「豆包那句要确认的回话在抓包里认出来」——同样直接喂假抓包测（编组几张同时等确认那一档的门铃） */
    askInReqs: askInReqs,
    /** 发送开头那一步：在豆包页面里点「新对话」。也暴露出来给自测直接喂假 DOM 跑 */
    newChatFn: newChatFn,
    /** 发送那一步（等输入框回来 → 回车 → 回查那段字是不是真离开了输入框）。同样给自测直接喂假 DOM */
    sendFn: sendFn,
    /** ①（#502）「这一单送出去了没」那把尺的**纯函数部分**：自测直接喂四个数（gone / onPage / 提交前地址 /
        提交后地址）验它的真值表，不用造一整个假页面。页里 settled 那份是照这一份内联抄的（注入片段不许
        引用模块级 helper），抄歪了由调用方那一道 `送出去了(...) !== true` 当场拦下。 */
    送出去了: 送出去了,

    /** 写词那一步（也是先等输入框挂回来，最多第二个参数那么多毫秒）。给自测直接喂假 DOM */
    insertFn: insertFn,
    /** 主进程代打代按之前那一步：把光标放进输入框并选中框里全部内容（paste 是替换选区，不选中会长两份） */
    selectBoxFn: selectBoxFn,
    /** 数一眼"这一页收下了几张参考图"（三档 img + 一档附件小卡）。给自测直接喂假 DOM 跑 */
    attachFn: attachFn,
    /** 那几档怎么取数（小卡 >0 就只信小卡）。给自测钉判据 */
    数页上: 数页上,
    /** 返回体里认视频地址（封面/海报/图片一律不算）。给自测直接喂假返回体钉判据 */
    videoUrlsIn: videoUrlsIn,
    /** 粘完参考图之后等它挂出来的时间（每张 / 最后 / 硬上限）。自测调小它跑得快 */
    贴图等: 贴图等,
    /** 最近一次"先在豆包点新对话"的结果（点着了吗 / 怎么知道的 / 当时页面上有哪些钮） */
    lastChat: null,
    /** 最近一单的步点（每步多久 + 从点开那张卡起多久）：随「豆包回传链路.json」一起导出去，
        他报"反应慢"时靠这份分清是排队排的还是哪一段在睡固定时间 */
    lastSteps: null,
    /** 最近一次往豆包输入框里粘了几张参考图（want / ok / errs） */
    lastPaste: null,
    /** 最近一次网页出图在页面上看到的图片地址，供「结果图地址」导出用 */
    last: null,
    /** 出图期间抓到的豆包服务端请求和返回，同一次导出一起给出去 */
    lastApi: null,
    /** 最近一次出视频时，服务端给的视频地址里有几档是不带 AI 标识的（只统计，不改参数） */
    lastWm: null,
    /** 向豆包自己的 get_without_watermark 接口要干净档的结果（code / 拿到几条 / 失败原因） */
    lastNoWm: null,
    /** 自动核对水印开关失败时的现场（内存里留一份；要文件请在账号抽屉里手动点一次「设为无水印」） */
    lastNoWmScene: null,

    available: function () { var d = AC.desktopApi(); return !!(d && d.evalInDoubao); },

    /** 豆包那扇窗口的分时情况（诊断和自测看这个，别去猜"为什么这张卡还不动"）：
        交单 = 还没把提示词送进豆包的；收图 = 已经交出去了、正在轮着看的。 */
    queueInfo: function () {
      return { 交单: subQ.filter(function (t) { return !t.job.submitted; }).length,
        收图: waitQ.length, 正在用窗口: !!turnNow,
        停在: (turnNow && turnNow.job && turnNow.job.url) || '' };
    },

    /** 一单的三档预算（turn < poll < watch）—— 面板的看门狗也从这里拿，两边不许各写一个数 */
    budgetOf: budgetOf,

    /** 整段参考视频那几步（页里跑的探针）给自测：拿**本页**摆一枚真 input[type=file] 跑一遍 ——
        拼错一个变量名、或哪个控件没认出来，真跑那一趟只会量到"0 件"、不会点名，这几条就是钉这一件事的。 */
    视段: { 探头: 视探头Fn, 读数: 视读数Fn, 摘探头: 视摘探头Fn, 点上传: 视点上传Fn, 点视频项: 视点视频项Fn, 数件: 视件数Fn },
    /** 等它传那一档的三个数 + 判据本身（自测照这三个数验，别在测试里另猜秒数 —— 改档时这里跟着走），
        外加现场要带的那句实测结论 和 视频那一笔并账的算法 */
    视档: function () {
      return { 地板ms: DOU_VIDEO_FLOOR_MS, 连停眼: DOU_VIDEO_QUIET, 封顶ms: DOU_VIDEO_SETTLE_MS,
        传完了: dou传完了, 实测: DOU_实测, 记账: dou记账 };
    },
    /** 把上面某一段探针在**本页**跑一次（跟真注进豆包那一页时同一条路：code() 拼 + 当场执行） */
    runInThisPage: function (fn, arg) {
      /* eslint-disable no-new-func */
      return new Function('return (' + code(fn, arg) + ')')();
    },

    /** 抓包那一份的实况（体检/现场用）：还有几单挂着、此刻有没有附着、中途换过哪一扇。
        capN 只增不减 = debugger 常驻在别人页面上，这一眼就是用来发现它的（审计 B9）。 */
    /* 现场导出/自测读这一格：`还有几单在用` 是**所有账号加起来**（回不去 0 = debugger 常驻在人家页面上），
       `按账号` 那一栏才看得出并发时每个账号各自压着几单、各自开没开。 */
    capInfo: function () {
      var 总 = 0, 几格 = 0, 每格 = {};
      for (var k in capN) 总 += capN[k];
      for (var k2 in capOn) { 几格++; }
      for (var k3 in capN) {
        每格[k3 || '（没带账号）'] = { 几单在用: capN[k3], 开着: !!capOn[k3],
          /* 这一格**最近一次开挂**的实况：`开着` 是"导出现场这一刻"的状态（单子收工就早关了，
             永远 false，看不出在飞那一段挂没挂上）—— 这一栏才是那一刻的证据 */
          开挂: capLast[k3] || null };
      }
      return { 还有几单在用: 总, 附着: 几格 > 0, 几格: 几格, 换页: capMove, 按账号: 每格 };
    },
    /** 窗口分时实况：谁攥着窗口、两条排里各几单（同一眼给现场，也供自测钉住"收回来的那一单不再注入"） */
    turnInfo: function () { return { 攥着: !!(turnNow && turnNow.job && turnNow.job.url), 死牌: (turnNow && turnNow.job && turnNow.job.dead) || '', 交单排: subQ.length, 收图排: waitQ.length }; },

    /** 分时收图：此刻排着 N 单时，每一片给多少毫秒（自测直接喂数验节奏，不用真跑一单） */
    sliceFor: sliceFor,
    /** 这条对话地址能不能安全"加载"过去（临时号 local_xxx / 光秃秃的 /chat 会把豆包顶成一条新对话） */
    navSafe: navSafe,
    /** 「这一批里已经回传完的对话」那份名单（暴露给自测：交卷之后必须从"找对话"那几手里被跳过） */
    已回名单: 已回名单, 记已回: 记已回, 可记号: 可记号, 该放手: 该放手, 放手因: 放手因,
    /** #363：交卷前"先量尺寸那一档"的下载（暴露给自测：并发上去了、交回次序必须还是候选原序）
        + 下载闸此刻的实况（现场里要能回答"这 60 秒是不是卡在下载排队上"） */
    量档: 量一档,
    下载实况: function () { return { 在飞: 下在飞, 排队: 下排.length, 全局限: 下限, 每单限: 每单下载并发 }; },
    /** 按抓包认领这一单的成果地址（暴露给自测：两条开头一样的提示词不许互相认错） */
    claimOf: function (reqs, prompt, video, since, mustWhole, chatId) {
      return mineFromReqs(reqs, prompt, video, since, mustWhole, chatId).items.map(function (o) { return o.url; });
    },
    /** 下载+像素闸那一把（暴露给自测：下载回报 0×0 时拿存好的字节再量一次，量得到就照旧拦） */
    grab: grab,
    /** 同一件事的**完整回报**（凭哪层认的、门牌、捞到的真门牌、查过几条正文）：
       他报"回传慢/不回传"时，这几条就是分清"豆包没发请求"还是"我们认不上"的依据（#227/#228） */
    claimInfo: function (reqs, prompt, video, since, mustWhole, chatId) {
      return mineFromReqs(reqs, prompt, video, since, mustWhole, chatId);
    },

    /** ④（#493）：这张卡**自己那一份**全局账（'步点' / '参考图' / '每版下载' / '水印体检'），
        没有就返回 null —— 面板落现场时先查这一本，查不到才退回 `AC.账署名` 那句"那是别张卡的账"。
        （那几本全局账谁后收工盖谁，先收工那张卡自己的账在旧现场里就一个字都看不见了。） */
    本单账: function (本, 卡名) { return 本单账(本, 卡名); },
    /** 给自测：同一份东西按卡名存一笔（卡名为空不存；只留最近 30 张，超了扔最旧的） */
    记本单账: 记本单账,

    /** 认对话用的两把尺：门牌（/chat/xxxx 那截）和拿提示词在页面上认那条对话的词（自测直接喂字符串） */
    cid: cidOf, tip: tipOf,

    /** 这一页现在被哪一单占着、停在哪个对话上（诊断用） */
    pageState: pageState,

    /** 「选中这张卡 → 豆包那一页跟到它那条对话」。窗口正被某一单的一片时间占着时不硬抢
        （抢走 = 那一单当场看不见自己的图，回传就丢了 —— 2026-10-20 他报的"有些图没回传"有一部分这么来的）；
        改成把**这一单**插到收图排最前：下一片时间切的就是用户刚选的那条对话。 */
    follow: function (url, probe) {
      url = String(url || '');
      if (!url) return 'no-url';
      var ps = pageState();
      if (ps.busy && ps.url && ps.url !== url) {
        followWant = { url: url, probe: probe };
        for (var i = 0; i < waitQ.length; i++) {
          if (waitQ[i].job.url === url) { waitQ.unshift(waitQ.splice(i, 1)[0]); break; }
        }
        return 'queued';
      }
      followWant = null;
      if (!(AC.Pool && AC.Pool.showChat)) return 'no-pool';
      return AC.Pool.showChat(url, probe) ? 'now' : 'no-drawer';
    },

    /** 视频落盘也给接口链路复用：方舟返回的同样是会过期的点播地址 */
    saveVideo: saveVideo,

    /** 点豆包自己那个开关的注入脚本（无头窗口里跑的就是这一段） */
    noWmScript: function (want) { return code(wmFn, { want: want || '无水印' }); },

    /** 「展开着的那一页跳到这张卡提交过的那条对话」用的注入脚本 —— 账号抽屉调这个，别自己拼 */
    chatJump: function (url, probe, name) {
      return code(chatJumpFn, { url: url, probe: probe, names: name ? [String(name)] : [] });
    },

    /** 等豆包出图的那段注入脚本：拼好给出去，自测可以在本页跑它掐时间 */
    pollSrc: function (opts) { return code(pollFn, opts || { ms: 1000, video: false }); },
    /** #499 自测用：把"这一眼该不该交卷"那把尺单独拎出来问 —— 不碰页面、不联网。
        它钉的是**内层交卷条件和外层挑货条件一致**这件事（不一致就是这次 229 秒假失败的根因）。 */
    交卷判据: function (video, c) { return 有这一类(video, c); },

    /** 等豆包回**那段文字**的那段注入脚本（#295 用法二走豆包那条）：同样拼好给自测在本页跑
        —— 假页面（挂在自测这一页上）搭一条"我们的消息 + 下面一段回答"，就能验那块认得对不对、
        字数还在长时不许交、停下 1.2 秒才交。 */
    answerSrc: function (opts) { return code(answerFn, opts || { ms: 1000, probe: '' }); },

    /** 操作豆包自己的「AI 生成水印管理」开关。want='无水印' 关掉标识，'有水印' 打开。
        优先在看不见的后台窗口里跑（同一个登录分区），眼前那个窗口一点不动；
        没有桌面桥的时候才退回当前登录窗口。 */
    setNoWatermark: function (acc, want) {
      var api = AC.desktopApi();
      var script = code(wmFn, { want: want || '无水印' });
      if (api && api.runInAccount && acc && acc.id) {
        return api.runInAccount(acc.id, script, (acc.loginUrl || 'https://www.doubao.com/') + 'chat/').then(function (r) {
          if (r && r.error) return { ok: false, stage: 'inject', why: r.error };
          return r ? r.result : { ok: false, stage: 'inject', why: '没返回' };
        }, function (e) { return { ok: false, stage: 'inject', why: String((e && e.message) || e) }; });
      }
      if (!api || !api.evalInDoubao) return Promise.resolve({ ok: false, stage: 'window', why: '桌面版里才能操作豆包页面' });
      return api.evalInDoubao(script).then(function (r) {
        if (!r) return { ok: false, stage: 'inject', why: '注入没有返回' };
        if (r.error) return { ok: false, stage: 'window', why: r.error };
        return r.result;
      }, function (e) { return { ok: false, stage: 'inject', why: String((e && e.message) || e) }; });
    },

    /** ⚠ 自测专用的一道保险：在**一个干净的函数作用域**里跑一遍 PARTS 里的某个 helper，
        跟注入到豆包页面那一刻完全一样（同样只带 PARTS 那批名字，别的一个都没有）。
        为什么要这一句：helper 里引用了模块级变量，编译不报错、在本进程里也能跑，
        一到豆包页面就 ReferenceError —— 而它要是抛在轮询的 setInterval 里，done() 永不执行、
        注入永远不回话，整套自测停在某一条后面（这条坑已经踩过两次）。 */
    evalPart: function (name, args) {
      return AC.WebChannelBase.evalPartIsolated(PARTS, name, args);
    },

    /** 注入脚本的成品，自测用它确认拼接后还能编译（真跑只能在豆包页面里） */
    scripts: function () {
      return { write: code(insertFn, 'x', 输入框配方()),
        send: code(sendFn, { mode: 'key', want: 'x', 输入框: 输入框配方(), 发送钮: 发送钮配方() }),
        wait: code(pollFn, { ms: 1000, video: false, 命名: 成果命名配方() }),
        upload: code(视点上传Fn, { 选: 上传钮配方() }),
        focus: code(focusFn), pull: code(pullFn, 'blob:x'),
        set: code(settingsFn, { items: [{ key: 'ratio', label: '比例', owners: ['比例'], look: '\\d+[:]\\d+', want: ['16:9'], ms: 1 }], mode: '图像生成' }),
        nw: code(noWmFn, { vids: ['v0269cg10004db51av27dldef5c05kug'], qs: 'a=1' }),
        wm: code(wmFn, { want: '无水印' }) };
    },

    /** 抓到的接口返回里所有能播的视频地址（诊断用：分不清是"没抓到"还是"它就没给"） */
    apiVideos: function () {
      return (apiUrls(AC.webGen.lastApi || []).__video || []).map(function (o) { return o.url; });
    },

    /** 返回里和视频有关的片段：看清豆包把地址放在哪个字段里 */
    apiHints: function () {
      var out = [];
      (AC.webGen.lastApi || []).forEach(function (r) {
        var clean = unesc((r && r.body) || '');
        if (!/video|play_addr|duration|mp4/i.test(clean)) return;
        out.push({
          url: String(r.url || '').split('?')[0], status: r.status, type: r.mimeType,
          hits: (clean.match(/.{0,50}(video|play_addr|duration|mp4).{0,150}/gi) || []).slice(0, 3)
        });
      });
      return out.slice(0, 8);
    },

    /** 在豆包登录窗口里跑一遍：开新对话 →（粘参考图）→ 写词 → 发送 → 等新图 → 抓成 dataURL。
        豆包一次常给出一组候选图（选 1 张也可能回 3 张），所以按 g.count 截断。
        这一层管的是**分时**（#199 用户真机实测：三条对话在豆包那边同时生成，切走再切回来图还在）：
        这一单立刻挤进交单排，排到了就一口气把提示词送进豆包（同一个输入框，一张接一张），
        送出去之后**立刻把窗口还给下一单**；等结果改成一片一片来 —— 轮到这片就跳回自己那条对话
        看一眼，没出好就还窗口。谁先出图，谁先回到自己那张卡片上。
        `g.onQueue(交单排里前面还有几单)` 每次排队情况变了都会回调一次，面板用它改写卡片上那句话。 */
    run: function (prompt, g, onStep) {
      if (!prompt) return Promise.resolve({ error: '提示词是空的' });
      if (!AC.webGen.available()) return Promise.resolve({ error: '这里读不到豆包登录窗口', stage: 'window' });
      g = g || {};
      var job = { prompt: prompt, g: g, url: (g && g.recover && g.chat) || '', submitted: false, dead: false,
        /* 面板说"这一单我不等了"（看门狗放手 / 又点了一次发送作废上一单）时，分时循环要立刻停：
           不然它会在后台一直轮那条对话，还把窗口从别的单手上抢走。 */
        alive: typeof g.alive === 'function' ? g.alive : null,
        tell: typeof g.onQueue === 'function' ? function (n) { try { g.onQueue(n); } catch (e) { void e; } } : function () {},
        turnCap: g.turnCap || budgetOf(g.kind).turn, t0: Date.now() };
      return capOpen(job).then(function () {
        job.cap = capLast[capKey(job)] || null;   /* 交单那一下挂抓包的实况（成/败 + 为什么 + 挂在哪一扇）*/
        return turn(subQ, job, function (free) { return AC.webGen.chain(prompt, g, onStep, job, free); });
      }).then(function (r) {
        return capClose(job).then(function () {
          /* 不管成没成都把这一笔记在结果上：现场里"回传慢"要能一眼分清是**压根没挂上抓包**
             还是**挂上了但认领不上**（他 01:48 那份只有 `等结果的判据:"ready"`，这个问题答不了）*/
          if (r && typeof r === 'object' && !r.交单时抓包) r.交单时抓包 = job.cap || null;
          return r;
        }, function () { return r; });
      }, function (e) {
        var bad = { error: String((e && e.message) || e), stage: 'chain' };
        return capClose(job).then(function () { return bad; }, function () { return bad; });
      });
    },

    /** 一整条链路。`job` 是这一单在分时调度里的身份（见上面那段窗口分时），`free()` =
        "提示词已经送进豆包，窗口还给别人" —— 发送那一步之后必须叫一次，不然这张卡会在等结果的
        几分钟里把唯一那扇窗口占死，别的卡片只能干等（#196 的老样子）。
        自测里不传 free 也能跑完：不调它就一路占着窗口 = 老行为。 */
    chain: function (prompt, g, onStep, job, free) {
      var api = AC.desktopApi();
      var want = Math.max(1, (g && g.count) || 1);
      var wantVideo = !!(g && g.kind === 'video');
      /* #295 用法二走豆包那条：这一单要的不是图，是豆包**回的那段字**（反推出来的提示词）。
         前面几步（开新对话 → 粘参考图 → 写这句要求 → 发送）跟图片单完全一样，
         不一样的只有"等结果那一段"：不扫图、不认抓包，改成把回答那块读完 + 判它写完没有。 */
      var wantText = !!(g && g.kind === 'text');
      /* 右键「回传图片 / 回传视频」那一趟：提示词早发出去了、豆包也早出好了，只是没回到卡片上。
         所以这一趟**不点新对话、不粘图、不写、不发、不确认** —— 直接去这一单记下的那条对话
         （没有就在当前这一页）按"产物地址"把成果捞回来，存回媒体库那段照原路走。 */
      var recMode = !!(g && g.recover);
      /* 这一单是不是**编组「一键生成」那一批里的一张**（面板明说的，见 Cmd.generateGroup → g.batch）。
         为什么不能拿队列长度猜：`pump()` 是领到窗口那一刻才把这一单从 waitQ 摘出去，队里永远含着自己
         —— 上一版写 `waitQ.length > 0`，单个节点也照样是 true，那道闸等于没关（他 13:19 那份：
         单张点生成 → 一直在切换对话条、一张图都没回）。 */
      var isBatch = !!(g && g.batch) && !recMode;
      var steps = [], tStep = Date.now(), awaitingConfirm = false, lastStatus = '';
      var step = function (name) {
        /* 每一步盖两个时间（这一步花了多久 / 从点开这张卡起多久）：他报"点了发送半天页面没反应"，
           只有这份步点能分清是排在别人后面、还是自己哪一段在睡固定时间 —— 随现场一起导出去 */
        var now = Date.now();
        steps.push({ 步: name, 这一步ms: now - tStep, 从点开ms: now - (job.t0 || now) });
        tStep = now; AC.webGen.lastSteps = steps;
        /* ⚠ `步点`/`水印体检`/`每版下载` 这三本都是**全局共用一份**：编组一次发十几张时，
           现场里那几格可能是**别的那张卡**留下的（我 2026-11-04 就把别人那张 2048×2048/2.1 秒的下载
           读成了这张卡的）。所以每一本都写上"是谁留下的"，④（#493）起再**按卡名各存一份**
           （`记本单账`）：全局那一本会被后收工的盖掉，那张卡自己的步点就从现场里消失了。 */
        AC.webGen.lastStepsFor = (g && g.nodeName) || '';
        记本单账('步点', (g && g.nodeName) || '', steps);
        if (onStep) onStep(name);
      };
      /* 卡片上那句话的状态（面板据此写「正在生成中」还是「等待确认生成视频中」）：
         他 2026-10-21 要的 —— 没把那句确认提交上去之前，不许写着像已经在出了。 */
      function sayStatus(state) {
        /* 同一档不重复报：面板每报一次都要重画那一排 + 补一帧，重复等于白折腾，
           自测里那份状态序列也会多出「waitConfirm→waitConfirm」这种看不出名堂的串 */
        if (state === lastStatus) return;
        lastStatus = state;
        /* ⚠ #492 ③ 那一档「没找到这一单自己那条对话」**只许换卡片上那行字**，不许动 `awaitingConfirm`：
           这一本是"那句确认递没递"的账，它是下面那几腿的门 —— 抓包里认那句确认自己的请求把卡片翻回
           「正在生成中」、认出豆包挂出来的「确认后我再开始生成视频」去替他打字提交、以及盯确认那一段的
           缩片与跳转节奏。让它跟着状态字一起变 false，编组里那张视频卡一旦触发 ③ 就再没人替它确认，
           比改之前更收不到图 —— 跟这一档自己那句"等待预算、看门狗、该放手一个字都不动"正好相反。 */
        if (state !== 'noChat') awaitingConfirm = state === 'waitConfirm';
        if (typeof (g && g.onStatus) !== 'function') return;
        try { g.onStatus(state); } catch (e) { void e; }
      }
      job = job || { url: '', submitted: false, dead: false, tell: function () {} };
      /* 交完单把窗口还出去。还过再叫 = 没事（pump 里那句 turnNow!==t 挡着），所以随便调几次都行。
         「确认生成」留着手动那一档时**不还**：页面必须停在这条对话等他点（见 confirmStep）。 */
      function handOver() {
        if (job.submitted) return;
        job.submitted = true;
        /* 卡片上那句从「排队中：前面还有 N 单」换回「正在生成中」—— 交出去了，前面没人挡它了 */
        try { job.tell(0); } catch (e) { void e; }
        /* 交单这一段完了 = 焦点已经不需要了（等结果靠抓包 + 读页面）—— 叫一声，让面板把
           为了这一枪临时搬出来的那一扇收回原样（见 AC.Pool.mountForSubmit）。
           手动那一档「确认生成视频」不走这里（那时 `handOver` 根本没被叫，页面继续停在抽屉里等他点）。 */
        try { if (g && typeof g.onSubmitted === 'function') g.onSubmitted(); } catch (e) { void e; }
        if (typeof free === 'function') { try { free(); } catch (e) { void e; } }
        qTell();
      }
      function call(text, budgetMs) {
        /* 窗口不属于这一单了（被硬收回 / 你重新点了发送 / 面板放手）就一个字都不许再打进那一页：
           那一页此刻归别人用，两单同时写同一个输入框谁都分不清最后提交的是哪句（审计 B8）。
           检查点只放在段落之间是不够的 —— 段落里还有好几个 await，中途被收回就照打不误。 */
        if (quit()) {
          return Promise.resolve({ error: '这一单已经不占着豆包窗口了（窗口被收回、你重新点了发送，或面板放开了等待），停止后面的动作',
            stage: 'abort', stopped: true });
        }
        /* ⚠ 每一枪之前把自己账号那一扇重新钉一次。主进程那枚钉号是**全局一份**，
           而 `ensurePage` 只在点发送那一刻钉过一次（genPanel.send）—— 这一单在分时队列里排队那几分钟
           可能已经被别的卡换走（他 2026-11-02 20:40 那份现场：提示词已送进豆包、发送也过了，
           等结果那一片再来领窗口，钉号指着的那一扇已经被换掉 → 「没找到网页窗口」，
           而豆包那边图其实出好了）。`pin` 只报号、不搬页也不拆页，很便宜。 */
        if (g && g.acc && AC.Pool && AC.Pool.pin) {
          try { AC.Pool.pin(g.acc); } catch (e) { void e; }
        }
        /* ⚠ 每一段注入都要有自己的上限：那一页正在加载 / 被豆包挂住时，executeJavaScript 会一直排在后面，
           以前它能把整扇窗口占满 60 秒，最后只报一句"这一单在豆包窗口里卡了 60 秒"（2026-10-21 他那份
           豆包回传链路：步点停在"回传：去它自己那条对话把成果取回来"，之后整单被窗口收回去）。 */
        var cap = budgetMs == null ? ((g && g.injectMs != null) ? g.injectMs : 15000) : budgetMs;
        return new Promise(function (d) {
          var over = false;
          var timer = setTimeout(function () {
            if (over) return; over = true;
            d({ error: '注入豆包页面 ' + Math.round(cap / 1000) + ' 秒没回音（那一页可能正在加载，或被豆包挂住了）',
              stage: 'inject', hung: true });
          }, cap);
          api.evalInDoubao(text).then(function (r) {
            if (over) return;
            over = true; clearTimeout(timer);
            if (!r) return d({ error: '注入没有返回' });
            if (r.error) return d({ error: r.error, stage: /没找到网页窗口/.test(r.error) ? 'window' : 'inject' });
            d(r.result);
          }, function (e) {
            if (over) return;
            over = true; clearTimeout(timer);
            d({ error: '注入抛错：' + String((e && e.message) || e), stage: 'inject' });
          });
        });
      }
      /* 出图时顺带抓服务端返回，用户不用再手动开抓包。
         抓包缓冲是**整扇窗口共用**的一份（几单同时在等结果时都往里看），所以开/关在 run() 那层
         按"还有几单在用"计数（capOpen / capClose），这一单要拿就只 peek，不许 stop。 */
      var apiSeen = 0;
      var mode = null;
      var chat = null;        /* 这一单开头有没有真的在豆包点出「新对话」 */
      var sett = null;        /* 面板四项在豆包页面上的核对结果（模型/比例/时长） */
      var pasted = null;      /* 参考图往豆包输入框里粘了几张（want/ok/errs） */
      /* 文本那一单（#295 用法二）最后一片量到的东西：认到了哪一块、多少字、认不到时那一份父链清单。
         放在链这一层而不是 waitRot 里面，是因为**任何**一条断掉的路（预算用完 / 窗口没了 / 注入没回音）
         都要能把它带走 —— 上一版只挂在"预算用完"那一句上，他这份现场就什么线索都没有。 */
      var lastText = null;
      /* 文本那一单"字数停了多少毫秒"的账本跨片带着走（answerFn 里那段说明）：
         上一片量到的整段字 + 它最后一次变化的时刻，下一片交给它接着掐。 */
      var ansTxt = null, ansAt = 0;
      var confirmed = null;   /* 豆包那句「确认生成」：找没找到、替不替他点（见 confirmFn） */
      /* 等结果那几十片里"再认一眼那句要确认的话"的那一手，由 confirmStep 装进来（见它里面的赋值）。
         为什么要有这一手：「确认后我再开始生成视频」是豆包的**回话**，它得先把分镜脚本写完，
         挂出来可能比 confirmStep 那 45 秒预算还晚 —— 预算一走就再没人回头看这一眼，
         那句明明挂在页上，输入框里却始终没打上「确认生成视频」（用户 2026-10-23 报的正是这个形状）。 */
      var askAgain = null;
      var capLed = null;        /* 这一次是**抓包**先看见那句回话（不是页面上扫到的）—— 现场里要分得开两路 */
      /* 等结果那几十片里"把自己那条对话跳出来"这一本的账（由 waitRot 填，跟着这一单的现场一起导出）。
         编组几张一起发时这份就是全部线索：到底请没请跳转、跳成没跳成、没跳成卡在哪一条腿上 ——
         他 10:18 那三份里 画面12/13 从头到尾没回过自己那条对话，可旧现场里一个字都看不出来。 */
      var rot = { 要求跳的片数: 0, 在自己这条上扫过: 0, 跳过去没换成: 0, 这一页不在自己这条: 0,
        /* #479：片内被切走、临交卷前拦下来的次数（`交卷前被切走`，跟片头那一眼分开数） */
        交卷前被切走: 0,
        /* 第 2 步（页归属）的账：单发被抢了几次、夺回了几次、抽屉当时开没开 —— 出问题一眼看出卡在哪 */
        单发夺回: 0, 单发被抢: 0, 柜开着: null,
        手里要的号: '', 页上现在的号: '', 最近一次: null, 不许换号: [] };
      /* 正常那一趟的账跟着返回值走（`res.轮跳`）；这一格是给"跑完才回头看"的场合留的活扣（自测、
         右键回传那种没拿到 res 的现场）。跟 `lastPaste` 同一个规矩：读的人要拿 `lastRotFor` 核署名，
         对不上就当没有，不许把上一张卡的账印到这张卡上。 */
      AC.webGen.lastRot = rot; AC.webGen.lastRotFor = (g && g.nodeName) || '';
      var abort = null;       /* 核对那段发现这页根本没法操作时用它掐掉后面：不要半发一条消息出去 */
      function finish(res) { return res; }
      /* 这一单落在豆包哪条对话上：开头点「新对话」拿到的地址常常还没带对话 id（发送之后才写进地址栏），
         拿那种空地址去"跳回这条对话"等于又开一条新的 —— 用户 2026-10-20 报的就是这个。
         所以发送、出图这两步各自把页面上的地址带回来一次（sendFn / pollFn 的回报里都带 url，
         不用额外注入一次脚本），只认 /chat/xxxx 这种真对话地址。
         这个地址同时是分时调度的门牌：每一片时间就是照着它跳回自己那条对话的（见 pageState / follow）。 */
      function noteChat(h, 铁证) {
        h = String(h || '');
        if (!/\/chat\/[^/?#]/.test(h)) return;
        /* 只往"更像真号"的方向改：已经握着真对话号了，就别被一片还没换上真号的 local_xxx 顶回去
           （顶回去 = 这张卡记的去处又变成那条加载了就新开对话的临时地址） */
        if (job.url && navSafe(job.url) && !navSafe(h)) return;
        /* ⚠ 真号 A 也**不许**被另一枚真号 B 顶掉（用户 2026-10-30 那份"回传的不是这条对话的图"）：
           这一单落在哪条对话上，发送那一刻就定死了；后面每一片从页面上读回来的地址只是**线索**，
           线索对不上已经握着的真号 = 这一眼看的不是我们那条对话，那它扫到的图也不是我们的。
           让它顶掉手里的号，下一片就会"名正言顺"地停在别人那条对话上取图，越错越深，
           而他手工回传时抓回来的正是那张别的对话的图。宁可不换，也不能换错。
           ⚠ `铁证`（#493 ②）是**唯一**能过这一道的一手，调用点只有 `capTry` 那一处：那不是"从页面上又读到
             一枚别的号"，而是①手里这枚门牌到这一刻**一条返回都没带回过** + ②被"返回体写着另一枚号"
             那道闸挡下的那条请求，它**自己发出去的正文里就写着这一单那句原话**（跟"整句对上"同一把尺子）。
             即便如此它也**只关掉这一道**：下面 #492 那第四道（正被别的在飞的单握着就不记）照旧管用，
             所以"几张卡复制同一句词"那种形状里，兄弟卡的号还是换不过来（11-12 637/635 钉的就是这件事）。 */
        var 旧 = chatCid(job.url), 新 = chatCid(h);
        if (!铁证 && navSafe(job.url) && navSafe(h) && 旧 !== 新) {
          if (rot.不许换号.length < 8) rot.不许换号.push({ 手里: 旧, 想换成: 新 });
          return;
        }
        /* ①（#492）：**这枚真号是不是别的在飞的单已经握着的**。
           他 11-13 那三份现场就是这里漏的：图片那单点完新对话，地址是光秃秃的 `/chat`（号还没生成），
           于是它有一段"手里空号"的窗口期；这期间编组里的卡把页面切走了（`单发被抢:71`），
           它下一眼读回来的 38452229005273090 是**画面3 的真号** —— 上面三道守卫全都在跟
           "这一单自己的过去"比，旧号是空 → 一路放行，门牌就这么认错人了。
           之后 240 秒它筛的全是别人的流量（`带门牌的:86 / 有返回的:0`），自己那条真正的返回
           （`回号 38453583137659138`）反被 #475 那道闸拦下 → 一张都收不到。
           ⚠ 这里只做"不记"，不做"改等别的"：记不上就照旧用正文那句提示词找自己那条（#362 A 那路），
           等不到由 ③ 当场点名。查的表是现成的两条排（交单排 + 收图排 + 攥窗口那一单）。
           ⚠ #493 ② 那条 `铁证` 的路**也要过这一道**（旧写法只在"手里空号"时查，手里已经握着一枚真号就整个不走；
             那正好漏掉最该挡的形状：11-12 图片637 手里是自己的真号、条件二又因为"几张卡复制同一句词"而成立，
             没有这一道它就会把 635 的号认成自己的 → 两张卡下载同一个成果地址）。 */
        if (新 && !是临时号(新) && (!navSafe(job.url) || 铁证)) {
          var 占 = 在握号().filter(function (x) {
            return x.号 === 新 && x.卡 !== String((job.g && job.g.nodeName) || '');
          });
          if (占.length) {
            rot.号被占 = rot.号被占 || [];
            if (rot.号被占.length < 6) rot.号被占.push({ 号: 新, 在别人手上: 占[0].卡 || '没名的卡' });
            return;
          }
        }
        if (job.url !== h) job.url = h;
        if (g && typeof g.onChat === 'function') { try { g.onChat(h); } catch (e) { void e; } }
      }
      /** 豆包那一步「确认」（设置 · 默认设置里那颗开关决定这一下谁做）。页面上有过两副样子，
          哪一副由 confirmFn 报回来（见它上面那段注释）：
            ① 一颗「确认生成」钮 → 自动档当场点掉；手动档先 handOver 再一片一片问"钮还在不在"
              （不占窗口，一片只问 0.5 秒；不在了 = 他点过了）。
            ② 对话里回一句「确认后我再开始生成视频」（用户 2026-10-21 点名的这一种）→ 自动档就在
              **这条对话**的输入框里回「确认生成视频」并发送（不点「新对话」，走发提示词同一套
              insertFn + sendFn）；手动档只把话说清楚就照常去等片 —— 那句气泡会一直留在对话里，
              拿"它还在不在"当他确认没确认的凭据不成立，所以不等它（收图走抓包认领，本来也不占页面）。
          两样都没看见 ≠ 它没问：那句是**回话**，比发送慢，所以**两档都回头继续盯**（watchAsk），
          盯到了各按各的规矩办；盯到预算用完还没有 = 豆包这次直接就开始出了，照常规等片。
          `g.confirm` 只给自测用，正常照设置里那档走。 */
      function confirmStep() {
        var auto = (g && g.confirm != null) ? !!g.confirm : !!(AC.Prefs && AC.Prefs.autoConfirm());
        var typed = false;      /* 这一单的确认**了结了**没有（#491 改了含义）：真送出去了 / 手动档字打进框里了 /
                                   试满上限放弃 —— 以前它一进门就置真，失败也照样"了结"，于是报警器当场变瞎 */
        /* 这一单的确认**真办成了**没有：打字并提交了 / 替他点掉那颗钮且复核到它没了。
           只有它=false 才允许报「自动确认没递上去」—— 别拿"我们跑过一手"当"事情办了"（#489）。 */
        var 确认上了 = false;
        var lateEyes = 0;       /* 等结果那一段里"再认一眼"认到第几片（导出现场用） */
        var lateNote = null;    /* 最后那一眼没认到的现场 */
        var lateJumpAt = 0, lateJumps = 0;    /* 等结果那一段里"把页面跳回自己那条"的次数与节奏 */
        var seenAskAt = 0;      /* 认到那句「确认后…开始…生成」的那一刻（量"从出现到打上字"用） */
        /* 认到之后每一手都会把 `confirmed` 换成"自己这一手"的回报，于是**之前那些没认到的那一眼**的现场
           整个丢掉 —— 而他报的"慢"就藏在那几眼里（那一页当时到底写着什么、我们判成了什么）。
           换之前先把现场搬到新回报上，一份都别丢。 */
        function keep(rec) {
          var prev = confirmed || {};
          if (rec && !rec['晚到那一眼']) rec['晚到那一眼'] = prev['晚到那一眼'] || lateNote || null;
          if (rec && prev['之前几眼']) rec['之前几眼'] = prev['之前几眼'];
          if (rec && capLed && !rec.抓包先看见) rec.抓包先看见 = capLed;
          /* 点掉的是哪一格 + 点完之后复核还在不在 —— 这两格是 #489 那次唯一缺的证据（`keep` 是**整块换掉**
             confirmed 的，不接上就等于"我们替他点了个东西、事后谁也说不清点了谁、有没有生效"） */
          if (rec && !rec.点的是 && prev.点的是) rec.点的是 = prev.点的是;
          if (rec && !rec.复核 && prev.复核) rec.复核 = prev.复核;
          /* 轮流切对话那本账是**同一个对象**（waitRot 一直在往上添），换回报也别把它换掉 */
          if (rec) rec.轮流切对话 = rot;
          confirmed = rec;
        }
        /* 从点发送到这一刻（现场里所有"第几毫秒"都以它为原点，不然看不出慢在哪一段） */
        function since0() { return Math.round(Date.now() - (job.t0 || Date.now())); }
        /* 从这一秒起卡片上就写「等待确认生成视频中」，**一直写到那句确认真的提交上去**为止
           （用户 2026-10-21 重述的第②条，两档都一样）。以前只有手动档说这句：自动档一点发送
           就写着「视频正在生成中」，可那时豆包还在等确认、片根本没开始出 —— 就是他说"没提交却像已经在出了"。
           它要是压根没要确认（直接开始出片），抓包一看见这一单的成果请求就把这句翻回「正在生成中」（见 capTry）。 */
        sayStatus('waitConfirm');
        step(auto ? '看豆包要不要确认，要就替你确认掉' : '看豆包要不要确认（默认留给你自己在页面上确认）');
        /* 替你回那一句确认。**两档都把这句话打进那条对话的输入框**（用户 2026-10-21 拿截图点清的：
           「手动发送」= 话我们打，**提交那一下他自己按**；「自动发送」= 打完顺手替他按发送）。
           上一版手动档一个字都不打，害他得自己从头敲 —— 那一档要省的是打字，不是提交。
           ⚠ 必须在**攥着窗口**的那一段里跑完：中间把窗口还出去，这句话就写进别人那条对话里去了。 */
        /* ⚠ 甲（#491）：`typed` 以前在**进门第一行**就置真，意思是"这一单只回那一句，回过就不再回"，
           可它不管那一手成没成。他 11-13 那份编组+单发的现场就是这么废掉的：28.4 秒认到那句、
           458 毫秒里那一页被单发切走 → sendFn 回「输入框是空的：那段提示词没留在框里」= 失败，
           可 typed 已经立着 ⇒ `askAgain.live()` 转假、`jumpNow()` 直接 false，**连"跳回自己那条"都不许再做**，
           之后 709 眼抓包、210 眼"不在自己这条"再没打第二次，卡片一直「等待确认生成视频中」。
           现在它的含义是**了结**：真送出去了 / 手动档字打进去了 / 试满上限用尽 —— 只有这三种才停；
           失败保留重试资格，每手都记进现场（`第几手` + 为什么不算成 + `凭据`）。 */
        var 试手上限 = 3;
        /* ⚠ 这一份文件顶上就是 `'use strict'`：这个计数器**必须声明**。
           我 11-13 第一次写的时候只写了 `试手++` 没写这行，后果是每一次"替你打那句确认"进门就
           ReferenceError（被外层吞成"这一单没办成"），10 条走「句」那一路的老判据一起红 ——
           `--check` 查不出来（语法完全合法），只有真跑才露。同 durDef/durDefault 那一坑。 */
        var 试手 = 0;
        /* 丙（**认凭据这件事不能写在"打字"那一段里**：上一版在这里 await 了一次抓包 peek，多出来的一跳
           把攥着窗口的打字让给了别的卡，11 条走「句」那一路的老判据当场全红 —— 那一版的教训记进备忘）。
           现在凭据分两处：① 打字这一手自带回读（sendFn：框里没留着那句话就不按回车、按了还要框清空才算送走 = 乙）；
           ② 翻牌之后仍由 capTry 在抓包里认那句确认自己的请求（见 confirmSent 那两处），认不到就一直写着没提交。
           ⇒ 一次 ok 就了结，**绝不重打第二遍**（重打的代价是可能多提交一次、多扣一次额度）。 */
        function 成了(证) {
          typed = true; 确认上了 = true;
          if (证 && confirmed) confirmed.凭据 = 证;
          sayStatus('gen');
        }
        function 没成(why, ms, 打上了) {
          keep({ found: true, kind: '句', clicked: false, typed: !!打上了, sent: false,
            第几手: 试手, '认到→打上ms': ms, 从点开ms: since0(),
            how: why + (试手 >= 试手上限 ? '（试满 ' + 试手上限 + ' 手，不再重试）' : '（这一手没成，还会再试一次）') });
          step('第 ' + 试手 + ' 手没办成：' + why);
          if (试手 < 试手上限) return;
          /* 试满了才**了结**（报警器这时才允许停）。也是 ④ 的那一声的准确时机：
             以前放在整段确认走完那一刻报，可那时候只是"头一手没成、后面还要重试"，
             卡片上「等待确认生成视频中」并没错 —— 真该点名的是"我们已经放弃了"这一秒。 */
          typed = true;
          if (confirmed) confirmed.没递上去 = true;
          step('自动确认没递上去：试满 ' + 试手上限 + ' 手都没办成，这一单还停在豆包那条对话上等你');
          sayStatus('askFail');
        }
        function typeConfirm(submit) {
          if (typed) return Promise.resolve(null);
          return 一手(submit);
        }
        function 一手(submit) {
          /* 「从认到那句 → 把字打完/送完」用了多久，写进这一单的现场：
             他 2026-10-23 要的是"那句挂出来一秒钟内就把字打上"，这一栏就是那条的尺子。 */
          function since() { return seenAskAt ? Date.now() - seenAskAt : null; }
          试手++;
          step('第 ' + 试手 + ' 手：替你在豆包那条对话的输入框里打好「' + CONFIRM_WORD + '」' +
            (submit ? '并提交' : '（提交那一下留给你）'));
          return call(code(insertFn, CONFIRM_WORD, 输入框配方())).then(function (a) {
            if (!a || a.error || !a.ok) {
              没成('那句话没打进豆包的输入框：' + ((a && a.error) || '框没接受'), since(), false);
              return null;                     /* 没写进去 = 没提交，卡片继续写「等待确认」，不说假话 */
            }
            if (!submit) {
              /* 手动档的"办成" = 字在框里，就此了结（#288：打完就别再推页面，他还得自己找那颗发送钮）。
                 卡片继续写「等待确认生成视频中」—— 他真提交了，抓包里会出现那句确认自己的请求。 */
              typed = true;
              keep({ found: true, kind: '句', clicked: false, typed: true, sent: false, 第几手: 试手,
                '认到→打上ms': since(), 从点开ms: since0(),
                how: '已经替你打在那条对话的输入框里了，等你自己点发送' });
              return null;
            }
            return call(code(sendFn, { mode: 'key', want: CONFIRM_WORD, 输入框: 输入框配方(), 发送钮: 发送钮配方() })).then(function (b) {
              /* 乙：sendFn 本来就有一道回读（框是空的就不按回车，见它里面那句 `输入框是空的…`）——
                 这次不重造它，只把它的失败接进甲：这一手不算成，还能重来 */
              if (!(b && b.ok)) { 没成((b && b.error) || '按了回车，那句「' + CONFIRM_WORD + '」没送走', since(), true); return null; }
              noteChat(b && b.url);
              keep({ found: true, kind: '句', clicked: true, typed: true, sent: true, 第几手: 试手,
                '认到→打上ms': since(), 从点开ms: since0(), how: '替你发送了「' + CONFIRM_WORD + '」' });
              /* 一次 ok 就了结，**绝不重打第二遍**（重打可能多提交一次、多扣一次额度）。
                 "到底送没送走"往后仍由 capTry 在抓包里认那句确认自己的请求 —— 认不到就一直写着没提交。 */
              成了('按回车前读回框里是那句、按完框空了；往后的硬凭据 = 抓包里那句确认的请求（capTry 认）');
              return null;
            });
          });
        }
        /* 手动档：先把那句话**打进了那条对话的输入框**（页面上是颗钮那一副样子时没东西可打，只等他自己点），
           然后页面**停在这条对话上**等他按发送（他 2026-10-21 报的第一条就是"没对应打开提交内容的页面"——
           窗口一让出去，下一页就被别的单点成别条对话，他根本找不到该在哪儿提交）。
           攥着窗口每 confirmGap 毫秒看一眼，等满 confirmWaitMs 就照实说并把窗口还出去：
             ① 那是颗钮 → 钮不在了 = 他点过了；
             ② 那是句问确认的话 → 那句气泡会一直留在对话里，不能拿"它还在不在"当凭据，
               改看抓包：**那句确认自己的请求**一出现，就是他按过发送了。
           卡片上那句话在这段时间里写「等待确认生成视频中」，提交进去了才改回「正在生成中」。 */
        function waitHim(cf) {
          var isBtn = cf.kind === '钮';
          step(isBtn ? '豆包在等你点那颗「' + (cf.word || '确认生成') + '」' :
            '替你在那条对话的输入框里打好「' + CONFIRM_WORD + '」，等你自己点发送（设置 · 默认设置里可以改成自动发送）');
          sayStatus('waitConfirm');
          var w0 = Date.now();
          /* 攥窗口有时间上限：这一单整个交单片段最多占 turnCap 毫秒（超了调度会硬收回并报错），
             留出余量；不够等就早点让出去，后面靠抓包把状态翻回来（见 waitRot 里那一句）。
             ⚠ 就算等不了几秒，那句打字也要先办完再让窗口 —— 不然他连现成的输入框都拿不到。 */
          var left = (job.turnCap || 120000) - (Date.now() - (job.t0 || Date.now())) - 8000;
          var wait = Math.min((g && g.confirmWaitMs) || 75000, left);
          var pre = isBtn ? Promise.resolve(null) : typeConfirm(false);
          /* ⚠ 打完字（或认出那颗钮）就把窗口让出去，不再攥着等他按发送 —— 他要的是
             "这条打上就切下一条"。攥着等（原来 75 秒）等于让后面几条几分钟都轮不到页面：
             他 16:07 那三份里 画面12 打上字后攥了 75 秒，画面13 的 20 次跳转一次都没换成。
             他到底提没提交，改由**抓包**认（见 capTry 里的 confirmSent，那句卡片文案在那儿翻回「正在生成中」）。 */
          wait = 0;
          if (wait < 6000) return pre.then(function () { handOver(); return null; });
          return pre.then(function () { return new Promise(function (d) {
            (function tick() {
              if (quit() || Date.now() - w0 > wait) {
                if (Date.now() - w0 > wait) {
                  keep({ found: true, kind: cf.kind, clicked: false, waited: Date.now() - w0,
                    how: '等你在豆包页面上提交等了 ' + Math.round((Date.now() - w0) / 1000) + ' 秒没等到（' +
                      (isBtn ? '那颗钮没被点' : '打在输入框里的那句「' + CONFIRM_WORD + '」没被发送') +
                      '）：窗口让给下一单，这一单继续等结果' });
                }
                return d();
              }
              var probe = isBtn
                ? call(code(confirmFn, { auto: false, ms: 0, chat: job.url, probe: prompt }))
                    .then(function (r) { return (r && r.found && r.kind === '钮') ? null : r; })
                : capPeek(job).then(function (p) {
                    /* 认的是**那句确认本身的请求**（正文写着「确认生成视频」/ 手动回「1」/ 豆包回复已开始生成） */
                    var n = confirmSent(p.reqs, job.sentAt, job.url);
                    return n > 0 ? { 抓包: n } : null;
                  });
              probe.then(function (r) {
                if (!r) return new Promise(function (s) { setTimeout(s, g.confirmGap || 700); }).then(tick);
                keep({ found: true, kind: cf.kind, clicked: true, waited: Date.now() - w0,
                  how: isBtn ? '看到你点了那颗钮，开始出片了' : '看到你提交那句确认了（抓包里出现了「' + CONFIRM_WORD + '」那条请求）' });
                d();
              });
            })();
          });
          /* 只有真看到他把那句确认提交了（钮被点了 / 抓包里出现那句的请求）才改回「正在生成中」；
             等满时间没等到就**继续写着等待确认** —— 后面抓包一见到那句请求会翻回来（见 capTry），
             半路翻成「正在生成中」等于告诉他片在出了，其实豆包还停在原地等他动手。 */
          }).then(function () { if (confirmed && confirmed.clicked) sayStatus('gen'); });
        }
        /* 一眼没看见也要回头再盯（**两档都要**）：那句「确认后我再开始生成视频」是豆包的**回话**，
           比发送慢好几秒，第一片（ms 到点就撒手）常常正好错过。盯到了当场交给 act ——
           act 跑在攥着窗口的那一片里（打字、点钮都必须在攥着窗口时办完）。
           ⚠ 一片里先问"这一页是不是我这单那条对话"（confirmFn 拿 chat/probe 自己会判，不是就 skipped），
              绝不在别人那条对话里打字。 */
        function watchAsk(act) {
          handOver();
          var w0 = Date.now(), askMs = (g && g.confirmAskMs != null ? g.confirmAskMs : 30000);
          /* 为什么从 45 秒砍到 6 秒（用户 2026-10-23 07:35 那份还是"等很久"）：这一段的"问一眼"要
             **一次 IPC + 一整页摊平**，而且问完就要把窗口还给等结果那一排；真正盯得紧的是等结果那一片里的
             那颗报警器（每 300 毫秒在页面里看一眼，认到当场交回）。所以在外面盯满 45 秒不但慢，还把
             后面那条快路堵在它后面 —— 现在只补"回话特别快（发送后几秒）"那一小段，其余交给报警器。 */
          var lastJump = 0, jumps = 0;
          /* 盯了几眼、其中几眼被判成"不在自己这条"、最后那一眼的现场 —— 三样都得留着。
             以前只把**找着了**的那一眼存进 confirmed，所以 2026-10-23 他那份「没自动打字」的现场里，
             确认那一步记的是发送后 2.6 秒那一眼（豆包根本还没回话），后面几十秒里页面上写着什么全丢了：
             那种现场等于没证据。 */
          var eyes = 0, offEyes = 0, last = null;
          /* 每约 2 秒允许再把自己那条对话跳出来一次（最多 8 次）。以前整段只让跳一次，
             而那一次几乎必然花在"它还没回话"上 —— 等那句真挂出来，页面早被别的卡推走了，
             往后每一片都只得到一句「这一页不在这单那条对话上」，盯满预算走人，字自然没打上
             （他 2026-10-22 01:10 那份：自动发送开着、页面上明明有那句，输入框却空的）。
             页面本来就停在我们这条对话上时 confirmFn 自己不会跳（它先判 hereIsMine），
             所以这一条只在"确实被别人推走了"时才动页面。 */
          function jumpNow() {
            /* 替他回过那句就再也不动页面（他要的"打完那条就不再翻页、停在最后打字那条"） */
            if (typed) return false;
            /* 每一眼都可以要求"先回到我那条再看"（以前整段最多 8 次、且没门牌就一次都不跳 ——
               他 15:49 三份里三本账 要求跳的片数 全是 0：打字全发生在这一段，寻路却卡在另一段）
               节奏还留着（默认 1.2 秒一次），免得一眼一跳把用户那一页推成幻灯片。 */
            if (jumps >= 40) return false;
            if (Date.now() - lastJump < (g && g.confirmJumpMs != null ? g.confirmJumpMs : 3000)) return false;
            lastJump = Date.now(); jumps++; return true;
          }
          return new Promise(function (d) {
            /* 收场：盯到了就把那一眼交回去；**一眼都没盯到**也要把最后那一眼的现场留进这一单的导出
               （只记发送后 2.6 秒那一眼前例 = 他报了"没自动打字"而我们手上那份现场里豆包还没回话）。 */
            function finish(r) {
              if (r && r.found) return d(r);
              if (!(confirmed && confirmed.found)) {
                var L = last || confirmed || {};
                confirmed = { found: false, clicked: false, kind: null, waited: Date.now() - w0,
                  从点开ms: since0(),
                  how: '回头盯了 ' + eyes + ' 眼（其中 ' + offEyes + ' 眼被判成"不在这一单那条对话上"），' +
                    '页面上一直没认出那句要确认的话：' + (L.how || '这一眼都没跑成'),
                  现在: L.现在 || '', 门牌: L.门牌 || '', 词: L.词 || '', 词在第几字: L.词在第几字,
                  那句: L.那句 || '', 钮: L.钮 || [], 页尾: L.页尾 || '',
                  /* 这一份是**直接换掉** confirmed 的（没走 keep()），那本"轮流切对话"的账得自己接上 */
                  轮流切对话: rot };
              }
              return d(r || null);
            }
            var lastPeek = 0;
            (function tick() {
              if (quit() || typed || Date.now() - w0 > askMs) return finish(null);
              /* 盯的时候顺手看一眼抓包（这一眼**不占窗口**）：里面都已经出现这一单的成果地址了，
                 就是"它这次没问确认，直接开始出了"—— 这是唯一能拿来翻卡片那句的凭据。
                 ⚠ 但它一次要把整张抓包清单捞回来，别跟着认句那一档每 160 毫秒问一遍：
                   1 秒一次足够用来翻卡片那句，**替他打字那一趟不靠它**（用户 2026-10-23 要的是
                   "那句挂出来一秒钟内就把字打上"，卡在这上面的每一秒都是这一眼的开销）。 */
              var peek = Date.now() - lastPeek < 1000 ? Promise.resolve(null)
                : capPeek(job).then(function (p) {
                    lastPeek = Date.now();
                    return mineFromReqs(p.reqs, prompt, true, job.sentAt, false, job.url || '').items.length
                      ? { 在出了: true } : null;
                  });
              peek.then(function (e) {
                if (e) return d(e);
                turn(waitQ, job, function () {
                  return call(code(confirmFn, { auto: auto, ms: 0, chat: job.url, probe: prompt,
                    jump: jumpNow(), jumpMs: g && g.jumpMs })).then(function (r) {
                    var before = last;        /* 换掉之前那一眼：没认到的现场全在那一份里 */
                    eyes++;
                    if (r && r.skipped) offEyes++;
                    if (r) last = r;
                    if (r && r.found) {
                      /* 认到了，也不许把之前那几眼的现场丢掉：那几眼才是"为什么慢"的证据 */
                      if (before && !before.found) {
                        r.之前几眼 = { 几眼: eyes, 不在自己这条: offEyes, 从点开ms: since0(),
                          那句: before.那句, 词在第几字: before.词在第几字, 门牌: before.门牌,
                          现在: before.现在, 页尾: before.页尾 };
                      }
                      keep(r);
                    }
                    if (!(r && r.found)) return r;
                    return act(r).then(function () { return r; });
                  });
                }).then(function (r) {
                  /* ⚠ 认到了那句 **不等于** 这一手办了。以前这里 `r.found` 就直接收这一段，
                     于是"第一手被抢页打断"之后不再盯第二眼 —— 甲的重试根本没机会发生
                     （11-13 那份现场：第 1 手没办成 → 之后只剩 waitConfirm，从没打第二遍）。
                     现在只有三种情况才收：①了结（真送出去了 / 手动档字打进去了 / 试满上限）
                     ②抓包说这一单已经在出了 ③盯满这一段的预算。重试次数由 试手上限 卡着，不会打转。
                     （老判据不受影响：以前 `typed` 进门就真，这一条本来就靠 `typed` 收；现在成功那一路照样置真。） */
                  if (typed || (r && r.在出了)) return finish(r || null);
                  /* 上一版每 500 毫秒才问一眼，那句挂出来到我们把字打上，光是这个间隔就吃掉半秒
                     （再加上一次 IPC）—— 认句便宜，问到为止才 160 毫秒一眼。 */
                  return new Promise(function (s) { setTimeout(s, g.confirmGap || 160); }).then(tick);
                });
              });
            })();
          });
        }
        /* 盯到了怎么办（**只能在攥着窗口的那一段里调用**）：
           自动档 + 那句问确认 → 替你把「确认生成视频」打上并发送；
           那颗钮已经被 confirmFn 替你点掉了 → 确认真的提交了，卡片这才配写「正在生成中」；
           手动档 → 只把字打进去，页面停在这条对话等你按发送（页面给的是钮就一个字都不打，等你点那颗）。 */
        /* 替他点了那颗钮 **不等于** 确认过了（#489 那条红：旧写法一看见 `clicked` 就直接把卡片写成
           「正在生成中」，可那一眼点的其实是侧栏里一个写着「确认」的普通元素 —— 豆包还停在原地等）。
           所以点完当场复核一眼：那颗钮和那句问确认都不在页上了 = 真点掉了；
           还在 = 那一下没生效，**改回打字那一手**（打字+提交这条路是他真机验过的，比再猜一颗钮可靠）。
           ⚠ 复核必须趁还攥着窗口这一段办完，跟 typeConfirm 同一个规矩。 */
        function provedThenGen(cf) {
          return call(code(confirmFn, { auto: false, ms: 900, chat: job.url, probe: prompt })).then(function (r2) {
            if (!(r2 && r2.found)) {
              if (confirmed) confirmed.复核 = { 还在: false, how: '点完再看一眼：那颗钮和那句问确认都不在页上了' };
              成了();          /* 了结：这一单不再打第二遍（#491 —— 以前这里只翻牌不了结，后面还能再打一次） */
              return null;
            }
            if (confirmed) confirmed.复核 = { 还在: true, 认到: r2.kind, how: r2.how };
            step('点过那颗「' + ((cf && cf.word) || '确认生成') + '」之后页面上还在要确认 = 那一下没生效，改替你打「' +
              CONFIRM_WORD + '」并提交');
            return typeConfirm(true);
          });
        }
        /* ④ 整段走完还是没办成 = 照实说。卡片上那句「等待确认生成视频中」本身是真话（豆包确实在等），
           但它分不出"是我们没递上去"还是"在等你动手" —— 差的就是这一声 + 现场里那一格。 */
        function checkAsk() {
          if (!auto || 确认上了 || quit()) return null;
          /* 还留着重试资格（没试满）就现在不报 —— 这一段的结尾常常只是"头一手没成"，
             后面等结果那一片里报警器还会再打（#491 甲）。真放弃了由 没成() 当场点名，这里是补一道网。 */
          if (!typed) return null;
          /* 压根没看见要确认的东西（既没那句也没那颗钮）= 豆包这次直接就开始出了，不是我们没办成，别乱响 */
          if (!(confirmed && confirmed.found)) return null;
          if (confirmed) confirmed.没递上去 = true;
          step('自动确认这一手没办成：那句「' + CONFIRM_WORD + '」既没打上提交，也没证明点掉了哪颗钮');
          sayStatus('askFail');
          return null;
        }
        function onAsk(cf) {
          if (cf.kind === '句') seenAskAt = Date.now();   /* 量的那一秒从这里起算（见 typeConfirm 里 since） */
          if (cf.kind === '句' && auto) return typeConfirm(true);
          if (cf.clicked) return provedThenGen(cf);
          return Promise.resolve(waitHim(cf));
        }
        /* 装上"等结果那一段里再认一眼"这一手（waitRot 每片问一次，卡片还写着「等待确认」时才问）：
             句 → 自动档打上「确认生成视频」并发送；手动档只打上，提交那一下留给他自己按（#258 那条口径）；
             钮 → 自动档 confirmFn 已经点掉了，卡片这才配写「正在生成中」；手动档一个字不打，等他点那颗。
           回过就不再回（typeConfirm 里 typed 那道闸还在），也不会替他把那句话提交第二遍。
           ⚠ 没认到的那一眼把**这一眼**的现场记进确认那一步：confirmStep 那一眼是发送后几秒，
             豆包还没回话，那份页尾没有信息量 —— 下次他再报"没自动打字"，看得见的是这一份。 */
        askAgain = function (mayJump) {
          if (typed) return Promise.resolve(null);
          /* mayJump = 这一页压根不是我们那条对话（片里那颗报警器是瞎的）才把页面跳回来看看：
             一秒最多一次；没把握时整单最多四次，**抓包已经认出这一单的返回里挂着那句**时给到八次
             （那是"是我们的回话"的铁证，跳回自己那条是唯一该做的事；和 confirmStep 里盯确认那一段同一个数）。 */
          var jump = false, jumpMax = capLed ? 8 : 4;
          if (mayJump && lateJumps < jumpMax && Date.now() - lateJumpAt > 1000) {
            jump = true; lateJumpAt = Date.now(); lateJumps++;
          }
          return call(code(confirmFn, { auto: auto, ms: 0, chat: job.url, probe: prompt,
            jump: jump, jumpMs: g && g.jumpMs, 跳过号: 已回名单(),
            names: g && g.nodeName ? [g.nodeName] : [] })).then(function (r) {
            if (!(r && r.found)) {
              /* 留下**这一眼**的现场（覆盖上一眼的：越晚那一眼越接近"它到底怎么写的"） */
              lateNote = { 盯到第几片: ++lateEyes, 从点开ms: since0(), 那句: r && r.那句,
                词在第几字: r && r.词在第几字, 门牌: r && r.门牌, 现在: r && r.现在, 页尾: r && r.页尾 };
              if (confirmed) confirmed.晚到那一眼 = lateNote;
              return null;
            }
            keep(r);
            if (r.kind === '句') {
              seenAskAt = Date.now();         /* 报警器这一趟不经过 onAsk，这一秒在这里起算 */
              return typeConfirm(!!auto).then(function () { return null; });
            }
            if (r.clicked) return provedThenGen(r).then(function () { return null; });
            return null;
          });
        };
        /* 还要不要再花这一眼：替他回过了就不用再看；`confirmAskMs:0` 是自测里"这一趟完全不盯确认"那一档
           （waitRot 每片都问一眼的话，那条注入序列就不是它要验的东西了） */
        askAgain.live = function () { return !typed && !(g && g.confirmAskMs === 0); };
        return call(code(confirmFn, { auto: auto, ms: g && g.confirmMs, chat: job.url, probe: prompt }))
          .then(function (cf) {
            confirmed = cf || null;
            if (confirmed) confirmed.轮流切对话 = rot;   /* 第一眼那份没走 keep()，这一本账得自己接上 */
            /* 以前只有自动档回头再盯，手动档第一片没看见就直接放手 —— 他 2026-10-22 报的"页面上明明
               有那句，输入框里却没打上「确认生成视频」"就是这一条：手动档同样要盯到它回话为止。 */
            if (!(cf && cf.found)) {
              /* `confirmAskMs:0` = 这一趟不回头盯（只给自测里那些不测"确认"这一环的视频用例：
                 盯下去每片都在页面上多扫一遍，那条注入序列就不是它要验的东西了） */
              if (g && g.confirmAskMs === 0) return null;
              return watchAsk(onAsk).then(function (r) {
                /* 翻回「正在生成中」只认一条事实：**抓包里都出现这一单的成果地址了** = 它这次没问确认，
                   直接就开始出了。盯满预算"没看见"不算凭据 —— 那句可能挂在页上而我们一片都没领到窗口、
                   或领到时页面被别人占着（他 2026-10-22 01:10 那份卡片写着"正在生成中"、其实豆包还在等确认，
                   就是拿"没看见"当成了"没问"）。看不见就照实留着「等待确认生成视频中」。 */
                if (r && r.在出了 && !typed && !quit()) sayStatus('gen');
                return null;
              });
            }
            return onAsk(cf);
          }).then(checkAsk);
      }
      function asItems(urls) {
        return urls.map(function (u) { return { url: u, shown: u, alts: [u], w: 0, h: 0, media: 'video' }; });
      }
      function domPoll(ms, video, first, jump) {
        /* chat 只当"这条对话的底片"那把钥匙；**跳不跳那一页由调度那一层定**（jump，每单最多一次）——
           不跳又不在这条对话上时 pollFn 自己会 skipped 交回去，不在别人那条对话上乱扫。
           底片（这条对话本来有哪些图）在发送那一刻就按对话存好了，见 sendFn 里那段 __acBaseOf。
           第一片照旧等 1.2 秒打底：刚发出去那几张参考图要在这片里被认成"本来就有"，
           后面几片不再打底 —— 底片已经存下了，再打底会把慢半拍才挂出来的结果图一起吸收掉。 */
        /* 这一单还卡在「等待确认生成视频中」上 → 这一片里挂一颗报警器（见 pollFn 里 opts.ask 那段）：
           豆包那句一挂出来就当场交回来，不等到下一片才看见（用户 2026-10-23 要的就是这一秒内打上字）。 */
        var askWatch = !!(video && awaitingConfirm && askAgain && askAgain.live());
        /* 文本那一单（#295 用法二）：这一片扫的不是图，是**回答那块字**（见 answerFn） */
        if (wantText) {
          return call(code(answerFn, { ms: ms, probe: prompt, chat: job.url || '', jump: !!jump,
            jumpMs: g && g.jumpMs, every: g && g.answerEvery, settleMs: g && g.answerSettle,
            maySweep: isBatch,
            holdPage: !recMode && !isBatch,
            跳过号: 已回名单(),
            names: g && g.nodeName ? [g.nodeName] : [],
            prevTxt: ansTxt, prevAt: ansAt }),
            (g && g.injectMs != null) ? Math.max(g.injectMs, ms + 200) : ms + 12000);
        }
        return call(code(pollFn, { ms: ms, video: !!video, want: want, chat: job.url || '', probe: prompt,
          命名: 成果命名配方(),
          jump: !!jump, jumpMs: g && g.jumpMs, every: (g && g.pollEvery) || 0, graceMs: g && g.pollGrace,
          slowMs: g && g.pollSlow, settleMs: first ? g && g.pollSettle : 0, busyMaxMs: g && g.pollBusyMax,
          ask: askWatch ? { probe: prompt, every: (g && g.askEvery) || 0 } : null,
          /* 只有**编组里还有别的单在轮这一页**时，才允许"把侧栏一条条点开 + 往下滚"那最后一手
             （#312：一次发 20 张，我们那条常常没挂出来）。单个节点、以及手工回传一张卡那一趟
             一律 false —— 用户 2026-10-29 12:56 第二次点名：他眼前那一页不该被一张张对话顶来顶去。
             ⚠ 判"还有别人"要 `> 1`：`pump()` 是**领到窗口那一刻**才把这一单从 waitQ 里摘出去的，
             所以排队时队里一直含着自己 —— 上一版写 `> 0`，单个节点也照样是 true，那道闸等于没关
             （他 13:19 那份就是这样：一张图没回、对话条一直切）。
             `holdPage` 是同一件事的另一头：就这一单在用窗口 → **当前这一页就是提交那一页**，
             谁都没动过它 → pollFn 就在这页上扫，别再跳转（豆包会把地址上的临时号换成服务器真号，
             拿门牌比死永远"不在自己这条" → 一片一片 skip → 一片一片跳 → 正是他看到的反复切换）。 */
          maySweep: isBatch,
          holdPage: !recMode && !isBatch,
          /* 这一批里已经回传完的那些对话：页面那几手找对话的路一律跳过（他 2026-11-04 第二遍点名） */
          跳过号: 已回名单(),
          /* 认侧栏标题时把**这张卡的名字**也算上（02:29 那份：豆包给那条对话起的是「红衣执伞人设定图」= 卡名，
             而我们那句提示词开头是「少女：与柳如烟相似的红衣」—— 公共前缀 0，认标题永远空，
             手里又是临时号比不上地址 → 3 片一次都没跳到自己那条，240 秒白等、整批没回传） */
          names: g && g.nodeName ? [g.nodeName] : [],
          recover: recMode }),
          /* 这一片本来就要在页面里等 ms 毫秒，注入上限得比它宽一截，否则每片都被自己判成"没回音"
             （g.injectMs 只给自测钉死用，正常不传） */
          (g && g.injectMs != null) ? Math.max(g.injectMs, ms + 200) : ms + 12000);
      }
      /* 面板还等不等这一单（看门狗放手 / 用户又点了一次发送 = 不等了） */
      function quit() { return !!(job.dead || (typeof job.alive === 'function' && !job.alive())); }
      /* 等结果 = 一片一片来。每一片：领窗口 → 跳回自己那条对话 → 扫 ms 毫秒 → 还窗口。
         这一片没结果就去收图排尾巴上，下一轮再来看；累计等满 budgetOf(kind).poll 才认输。
         视频那一条页面上常常只是个 blob: 源，所以每一片再看看抓包里有没有真地址。 */
      function waitRot(video) {
        var LIMIT = (g && g.waitMs != null) ? g.waitMs : budgetOf(g && g.kind).poll;
        /* 一片多长按"此刻排着等结果的有几单"分（见 sliceFor 上面那段）；g.sliceMs 只给自测钉死用 */
        var t0 = Date.now(), n = 0, 眼n = 0, 眼里 = false, 停了 = false, 拍忙 = false, 抢 = null, 抢了 = null,
          triedJump = false, 单发跳过 = 0, lastCap = null, navFail = null, lastHung = null, hungN = 0,
          /* B（#504）：最后一片**真扫过这一页**的回报。预算用完那一支原来只带 `抓包`，
             现场里 `等结果那一眼`/`交卷前扫了几片` 全是 null（11-16 画面5 就这样）——
             于是"豆包没出片"和"出了片我们认不出"这两种病，只能靠他截图才能分开。 */
          /* C（#504）复核那一眼：第一片认到「视频生成失败，生成额度未扣除」只**记下**，
             下一片同一句还在、且抓包那边一条成果地址都没认到，才真停手。 */
          失败那句 = null, 失败第几片 = 0, lastDom = null,
          /* 交卷前量过尺寸、被判"不到成果那一档"的那些地址（同一版只下一遍，见 量一档） */
          量过的档 = {};
        /* 上一片发现"页面不在自己那条对话上"（空手）→ 这一片再要一腿跳转。
           他 10-28 那 11 份现场里 9 本账全是 `要求跳的片数 1 / 这一页不在自己这条 39~51 / 等满 240 秒`：
           头一腿没换成真号就**再也不跳了**，剩下几十片全在别人那条对话上干等 —— 图早就在页面上，够不着。 */
        var offChat = false;
        /* #479 甲：这一页被**切走**连看了几片还没夺回（延后一跳用的计数器；一旦回到自己那条就清零） */
        var 切走连击 = 0;
        /* 文本那一单最后几片量到的东西记在 `lastText`（链那层，见上面声明）：
           等满预算也好、半路窗口没了也好，"它当时认到了什么"都得跟着现场出去 */
        var askCap = false;      /* 抓包这一片认出那句要确认的话了 → 下一手就去把它替用户回掉（见 capAsk） */
        /* 文本那一单"卡住不回传"的时候，他多半等不到预算用完就去点取消了 —— 那份现场也就没了。
           所以等满 stuckMs（默认 25 秒）还没交卷，就**先把最后那一眼看见的东西写一份现场出去**（只写一次）。 */
        var stuckDumped = false;
        /* 还在等那句确认时"每 ~3 秒把自己那条对话跳出来一次"的次数与节奏（下面 domTry 里用） */
        var jumpN = 0, jumpAt = 0;
        /* ③（#493）两本**跨眼累计**的账（只给"没找到这一单自己那条对话"那一句用，不参与等待/放手的判断）：
             门牌带回过 = 到此刻为止，手里那枚门牌这条路有没有真带回过返回体或地址；
             串号拦下过 = 被"返回体明写着另一枚号"那道闸（11-12 605/607）挡下的条数 —— 它 >0 说明
                        **有返回、只是不认这枚门牌**，跟"豆包还没出东西"是两种病。
           为什么必须累计而不是只看最后那一眼：返回是一片一片到的，中间空一眼不代表一条都没来过，
           拿那一眼喊"没找到"就是在骗他（11-13 那三份现场里 `带门牌的:86 / 有返回的:0 / 串号拦下:1` 才是全貌）。 */
        var 门牌带回过 = 0, 串号拦下过 = 0;
        /* ① 每一片先按**抓包**认领这一单自己的成果（那一页一个字都不动）。
              豆包新建那条对话地址上写的是临时号 local_xxx，页内跳过去会被顶回一条空对话
              （2026-10-21 他三份现场里那两条"换不回那条对话"就是这个），
              而这条请求本来就在我们的抓包里：正文有这句提示词，返回里就是成果地址。 */
        function capTry() {
          /* #365：心跳那一路和正常那一轮**不重复跑同一眼** —— 两次 capPeek 会各下一遍同一张候选。
             这一眼还在飞的时候，另一路就当"这一眼没东西"，下一拍再来。 */
          if (眼里) return Promise.resolve(null);
          眼里 = true;
          眼n++;   /* #364：这一栏以前写的是 `n + 1`（页面扫完成了几片），**不是**抓包看了几眼 ——
                     04:29 两份现场里那个"第几眼:1"把我带偏了（其实每一轮都 peek 过）。现在数的是真·第几眼。 */
          return capPeek(job).then(function (p) {
            apiSeen = p.seen;
            /* 手工回传那一趟：整句对上才认（mustWhole），且不拿发送时刻筛（它没有这一单的时刻）；
               正常那一趟：拿 job.sentAt 把"我送出去之前那条同句请求"挡在外面 —— 几张卡复制同一句词时，
               光凭文字分不清哪条请求是谁的，时间能。
               ⚠ 门牌这把钥匙**只在正常那一趟用**（回传那一趟没有 job.sentAt 可筛时刻，
               而带门牌的消息列表里装着上一轮的图和参考图 —— 那正是他报的"手动回传抓到错误的图片"）。 */
            /* ⚠ #7（G2）：回传这一趟**门牌照样要带去认**（旧写法 `recMode ? '' : job.url` 把它摘了）。
               这一趟不筛发送时刻是对的（成果可能早就在那条对话里），可一旦连门牌也不筛，
               同一句提示词在抓包里对上**几张卡就并成一份候选**（下面 `同档命中几条合并` 那一段），
               锚定不到页面时取最后一张 —— 他把同一段词复制给几张卡（常态），右键那张空卡就可能把
               兄弟卡的图写进这张卡。带着门牌：对不上这一单那条对话的请求一条都不进候选池。
               （手里是 `local_` 临时号时它认不上任何真号 → 自动退回"整句对上"那一档，不比现在差。） */
            var m = mineFromReqs(p.reqs, prompt, video, recMode ? 0 : job.sentAt, recMode,
              String(job.url || ''));
            lastCap = { 请求对上: m.请求对上, 有返回的: m.有返回的, 地址数: m.items.length,
              凭哪层认的: m.凭哪层认的, 门牌: m.门牌, 查过的正文: m.查过的正文, 带门牌的: m.带门牌的,
              门牌档滤掉的: m.门牌档滤掉的, 用的时刻: recMode ? '回传（不筛时刻）' : (job.sentAt || '没记发送时刻'),
              /* 门牌核对闸的账（11-12 605/607）：返回体明写着别条对话的号、被挡下几条、那几枚号；
                 正文指纹 = 认上的那几条请求各自的「文字长度 / 挂了几枚图地址 / 图 key 前段 / 返回体里的号」，
                 同句并发的下一份现场照这两栏就能分清"闸收了谁的、每条请求到底是谁的"。 */
              串号拦下: m.串号拦下 || 0, 串号样例: m.串号样例 || [], 正文指纹: m.正文指纹 || [],
              /* #362 A：这一眼里"这条对话的号"到底捞到没有、从哪儿捞的、认到过哪些字段名。
                 没换到真号时这三栏就是下一步的依据（`号字段`里连 conversation_id 那类都没有 = 豆包
                 这条请求不带号，得换别的路；`号捞到几枚` >1 = 捞到的号互相矛盾，不敢认）。 */
              真门牌: m.真门牌 || '', 号从哪: m.号从哪 || '', 号字段: m.号字段 || [],
              号捞到几枚: m.号捞到几枚, 捞号查过: m.捞号查过,
              号谁给的: m.号谁给的 || null, 号出自哪几条: m.号出自哪几条 || null,
              /* 这一本是**抓包的第几眼**（每一轮 capTry 记一眼，跟页面扫了几片是两回事）。
                 没有 `这一眼交了卷` 就表示：到这一眼为止还没交卷（交卷那一眼才会写上）。 */
              第几眼: 眼n, 认上的是哪条: m.认上的是哪条 || null };
            /* 把手里的临时号换成服务器真号（local_xxx → 真数字门牌）：
               「跳回这一单那条对话」和「按 W 跳到它的对话」都只认真号（见 navSafe），
               他现场里那两条"换不回这一单那条对话"就是被临时号害的 —— 图早就在页上了，我们够不着。
               ⚠ 这枚号已经被名单里别的卡用过了（那一张已经从这条对话成功收过工）→ 不换：
                  两张卡认到同一条对话，必有一张是错的，而换错的下一片就会"名正言顺"地取别人那条的图。
                  手工回传那一趟不挡这道 —— 那张卡本来就是他自己指着要回传的，号多半就是它自己的。 */
            if (m.真门牌 && !navSafe(job.url)) {
              if (!recMode && 已回号[m.真门牌]) lastCap.号被占 = m.真门牌;
              else {
                var corigin = /^((?:https?:)?\/\/[^/]+)/i.exec(String(job.url || ''));
                noteChat((corigin ? corigin[1] : 'https://www.doubao.com') + '/chat/' + m.真门牌);
                lastCap.换成真号 = m.真门牌;
              }
            }
            /* ②（#493）门牌认错之后按铁证**认回来**。判据在 `mineFromReqs` 里那两条（缺一条 `m.号改认` 就是 null）：
                 ① 手里这枚门牌这一路**一条返回都没带来过**；② 被"返回体写着另一枚号"那道闸挡下的那条请求，
                 它**自己发出去的正文**里就写着这一单发出去的那句原话（跟"整句对上"同一把尺子）。
               这里只做"写门牌"这一手，而且再压四道（**一条地址都不收**，这一眼照旧空手）：
                 · 手工回传那一趟（recMode）整个不走 —— 它没有发送时刻可筛，同句词撞车的面积最大；
                 · 这一眼已经从门牌拿到东西（`门牌带回过`）就不改：那条路是通的，谈不上认错；
                 · 每一单最多改认一次（`job.门牌改认过`）—— 改认完还是空手，说明那枚号也不是这一单的，
                   照实走 ③ 那句"没找到自己的那条对话"，不再换第二回（换来换去只会越走越深）；
                 · 那枚号已经给别的卡收过工（`已回号`）→ 不换，照上面 `号被占` 那条规矩留证；
                 · 真去写门牌走的是 `noteChat(h, 铁证)`：它只关掉第三道（真号不许被另一枚**线索**顶掉），
                   #492 那第四道（正被别的在飞的单握着就不记）照旧管用 —— 所以 11-12 那种
                   "几张卡复制同一句词、637 条件二也成立"的形状里，635 握着号的时候一个字都换不动。 */
            var 这一眼改认了 = false;
            if (m.号改认 && m.号改认.号 && !recMode && !门牌带回过 && !job.门牌改认过) {
              var 换 = String(m.号改认.号);
              lastCap.号改认 = { 从: chatCid(job.url) || '', 换成: 换,
                拦下几条: m.号改认.拦下几条, 凭哪条请求: m.号改认.凭哪条请求 };
              if (!navSafe(job.url)) lastCap.号改认.没改 = '手里还不是真门牌（临时号那一路照旧走 #227/#362 那一档升级）';
              else if (已回号[换]) lastCap.号改认.没改 = '那枚号已经给别的卡收过工（两张卡认到同一条对话必有一张是错的）';
              else {
                var 门牌根 = /^((?:https?:)?\/\/[^/]+)/i.exec(String(job.url || ''));
                noteChat((门牌根 ? 门牌根[1] : 'https://www.doubao.com') + '/chat/' + 换, true);
                if (chatCid(job.url) === 换) {
                  job.门牌改认过 = 换; 这一眼改认了 = true;
                  lastCap.号改认.改认了 = true;
                } else {
                  lastCap.号改认.没改 = 'noteChat 那四道守卫没收（多半是 #492：那枚号正被别的在飞的单握着）';
                }
              }
              /* 每一眼都会换新的一份 `lastCap`，只挂在那上面的话**收工那一刻就看不见了** ——
                 这一本跟着这一单的 `轮跳` 走（现场里那一栏永远带得出去，跟 #492 的 `号被占` 同一个形状）。 */
              rot.改认门牌 = rot.改认门牌 || [];
              if (rot.改认门牌.length < 3) rot.改认门牌.push(lastCap.号改认);
            }
            /* ③（#493）"没找到自己的那条对话"要**当场**说出来，不许让他干等到预算用完只看一句红字。
               两个条件缺一个都不许多嘴：
                 · 手里这枚门牌到这一眼为止**一条返回都没带回过**（`门牌带回过`，跨眼累计）；
                 · 而这期间明明有返回被"返回体写着另一枚号"那道闸挡下（`串号拦下过 >= 1`）——
                   这说明豆包在出东西，是我们认错了自己那条对话（11-13 那次 240 秒就是这么烧掉的）。
               ⚠ 这一手**只是多告知一次**：等待预算、看门狗、`该放手`、#366/#361 那两条"不丢图优先"
                  一个字都不动 —— 成果回来照样收进这张卡。也只说一次（`job.没找到那条` 落定就不再判，
                  `sayStatus` 同一档本来也不重报）；他要是嫌这一句碍事，卡片底下那颗还是「取消等待」。 */
            串号拦下过 += (m.串号拦下 || 0);
            if ((m.有返回的 || 0) > 0 || (m.items || []).length > 0) 门牌带回过 = 1;
            /* `!这一眼改认了`：刚把门牌认回来的那一眼不喊这一句（下一眼就去认领它自己那条了），
               真还是空手，下一眼照样喊得出来 —— 这一句说的始终是"到这一刻为止没找到自己的那条对话"。 */
            else if (!job.没找到那条 && !门牌带回过 && 串号拦下过 >= 1 && !这一眼改认了) {
              /* 挂在已有的 `抓包这一路`（lastCap）那份对象上：现场里一眼看得出这一局是怎么判出来的 */
              lastCap.没找到那条 = { 串号拦下过: 串号拦下过, 带门牌的: m.带门牌的 || 0,
                查过的正文: m.查过的正文 || 0, 门牌: m.门牌, 第几眼: 眼n, 说给面板: 'noChat' };
              /* 同上：`lastCap` 每一眼换一份，这一句要一直留到收工那一刻才看得见 —— 跟着 `轮跳` 那份走 */
              rot.没找到那条 = { 第几眼: 眼n, 串号拦下过: 串号拦下过, 门牌: m.门牌,
                带门牌的: m.带门牌的 || 0, 查过的正文: m.查过的正文 || 0 };
              /* ⚠ 卡片那一行已经写着 #491 那档「自动确认没递上去，豆包还在等」时**不许把它顶掉**：那一句是
                 他能动手的那一条（自己去回那句确认），这一句只是"我们没找到自己的那条对话"。混跑时两档会
                 同时成立（兄弟卡的返回被门牌闸拦下 = `串号拦下过` 有数，自己那条还停在等确认上）。
                 现场照旧留证据；等那一行字翻回别的档，这里还会再说一次（所以这条闸不落到 `job.没找到那条`）。 */
              if (lastStatus !== 'askFail') {
                job.没找到那条 = true;
                sayStatus('noChat');
              }
            }
            /* 卡片上那句「等待确认生成视频中」在这儿翻回「正在生成中」，只认两条事实：
               ① 抓包里出现**那句确认自己的请求**（正文写着「确认生成视频」，且不早于这一单发送那一刻）。
               ⚠ 以前拿「请求对上 > 0」当凭据是错的：那条请求里写的是提示词，一点发送就有了，
                  等于一提交就写着"正在生成中"，可豆包还在等那句确认（他 2026-10-21 重述的第②条）。
               ⚠ 也不拿"成果地址都回来了"当凭据：那一刻这一单本来就要收尾了，卡片马上就不是生成态 ——
                  在此之前一直照实写「等待确认」，宁可保守也不骗他。 */
            if (awaitingConfirm && confirmSent(p.reqs, job.sentAt, job.url) > 0) sayStatus('gen');
            /* 抓包里认出**豆包那句要确认的回话** —— 编组一次发三四张视频时只有这一路跟得住：
               这一眼不要窗口、不切页面，三条对话的返回同时都在手里（用户 2026-10-23 09:10 那三份：
               每张只有约三成时间在自己那条对话上，"去页面上看一眼"要排好几次窗口，14~21 秒才轮到一眼，
               那句早就挂出来了却没人打字）。
               只在这一单还写着「等待确认」、且这条请求的返回里还没有成果时才认 —— 有成果 = 它这次没问确认。
               ⚠ 认到了不在这儿打字：打字要**攥着窗口**、还要先回到自己那条对话由 confirmFn 再判一遍。 */
            if (video && !recMode && !m.items.length && awaitingConfirm && askAgain && askAgain.live()) {
              var aq = askInReqs(p.reqs, prompt, job.sentAt);
              if (aq.看见) {
                capLed = { 看见: aq.看见, 第几字: aq.第几字, 那句: aq.那句,
                  从点开ms: Math.round(Date.now() - (job.t0 || Date.now())) };
                askCap = true;
                lastCap.那句确认 = capLed;
              }
            }
            if (m.items.length < (video ? 1 : want)) return null;
            /* 交卷这一眼把抓包那一路的账带走（哪一眼交的、这一眼看到几条、对上几条、凭哪层认的、
               交单时挂没挂上）—— 现场里"60 秒大头在哪"就只有这一个地方能证实 */
            lastCap.这一眼交了卷 = true;
            if (video) return { imgs: m.items, srcs: m.items.map(function (o) { return o.url; }),
              抓包: lastCap, 交卷前扫了几片: n, 交单时抓包: job.cap || null,
              waited: Date.now() - t0, busy: false, hit: 'api',
              stats: { via: 'capture-claim', reqs: p.seen, 对上: m.请求对上 } };
            /* ⚠ 图片这一档**先量一次真像素再交卷**（`量一档`）：2026-11-04 那份 14 张里断掉的那条就是
               认回来一张 320×320 的显示档、当场交卷 → 存图那一步被像素闸拦下 → 整单判死，
               而原图档再过几秒就挂上页面了。现在只认到显示档 = **这一片空手**，下一片再认、
               或由页面那一路扫到原图，直到这一张卡自己的预算用完才照实说。
               量过并且过闸的那一份已经顺手存进媒体库（`已存`），下面 saveOne 直接用，不重下一遍。 */
            var 量的账 = {};
            return 量一档(m.items, 量的账, 量过的档).then(function (好) {
              /* 参考图被豆包回显成候选（他 11-12 01:14 那份：回来那张 752×1332 就是刚粘上去的第一张参考图）：
                 只认落地的那几张（`gen` = 地址落在生成产物命名空间）；不像产物、真像素又跟刚粘出去的某张一样 → 不算结果。
                 全被滤掉就交回 null = 这一片空手，接着等真正的产物 —— 绝不把参考图写进卡片，也不提前收工。 */
              var 尺 = (pasted && pasted.尺寸) || [];
              var 节 = (pasted && pasted.字节) || [];
              /* 剔回显：判据与面板落卡那道同一份（AC.回显判据）—— 光同像素不够（比例自动的新图
                 常常跟参考图同尺寸，11-12 616 被误杀的形状），两边字节都拿得准时必须还同字节才算回显。 */
              var 好2 = 好.filter(function (o) { return !AC.回显判据(o, 尺, 节); });
              if (好2.length !== 好.length) {
                lastCap.滤掉参考图 = 好.length - 好2.length;
                if (量过的档) 好.forEach(function (o) { if (好2.indexOf(o) < 0 && o.url) 量过的档[o.url] = 1; });
              }
              if (好2.length < want) return null;
              lastCap.交卷前量过 = 好2.length;
              lastCap.挡下的档 = Object.keys(量过的档).length;
              lastCap.这一眼交了卷 = true;
              if (量的账.最后一句) lastCap.拦下那句 = String(量的账.最后一句).slice(0, 90);
              return { imgs: 好2, srcs: 好2.map(function (o) { return o.url; }),
                抓包: lastCap, 交卷前扫了几片: n, 交单时抓包: job.cap || null,
                waited: Date.now() - t0, busy: false, hit: 'api',
                stats: { via: 'capture-claim', reqs: p.seen, 对上: m.请求对上, 交卷前量过: 好2.length } };
            });
          }).then(function (r) { 眼里 = false; return r; }, function (e) { 眼里 = false; throw e; });
        }
        /* ② 抓包里还没齐，才到页面上看：每单最多跳一次那条对话（跳不成就别再跳 —— 每跳一次
              就把用户眼前那一页推走一下），往后每一片只在"页面本来就停在这条对话"时才扫。 */
        function domTry() {
          var left = LIMIT - (Date.now() - t0);
          var ms = Math.min(sliceFor(waitQ.length, video, g && g.sliceMs), left);
          /* 还在等那句确认：这一片**没东西可收**（没确认它就不出片），把片缩到 900 毫秒 ——
             缩片不是为了让这一条多看一眼，是为了"转一圈回到这一条"更快：三张轮着看时，
             一句挂出来到我们把字打上的间隔就由这一片的长度决定（用户 2026-10-23 要一秒内）。 */
          if (video && awaitingConfirm && askAgain && askAgain.live()) {
            ms = Math.min(ms, (g && g.askSliceMs) || 900);
          }
          /* 还在等那句确认 → 每 ~3 秒再把自己那条对话跳出来一次（用户 2026-10-23 09:31 那三份的病根：
             一扇窗口只有一页，编组三四张一起发时页面就停在最后动过的那条上，其余几张盯了 100 眼、
             `现在` 全是同一个号 —— 每一眼都只得到"这一页不在这单那条对话上"，谁都不打字）。
             不等确认的单子照旧最多跳一次：#216 那条还在，不该没完没了推用户眼前那一页。 */
          var wantAsk = !!(video && awaitingConfirm && askAgain && askAgain.live());
          /* 文本那一单也要**反复跳回自己那条对话**（理由跟编组几张视频一样：一扇页只装着一条对话，
             几张文本卡一起发时页面停在最后动过的那条上，只跳一次 = 后面几张永远在别人那条上扫，
             而 answerFn 现在会照实 skip —— 不跳回来就一路空到预算用完）。
             次数上限放宽一档：一段字比一句确认晚到得久（它写完可能要几十秒）。 */
          var wantBack = wantText;
          var jumpEvery = (g && g.askJumpEveryMs != null) ? g.askJumpEveryMs : 3000;
          /* 什么时候再要一腿跳转：① 盯确认那一段（老规矩）② 手工回传 ③ 上一片空手是因为"页面不在我这条"
             —— 这第三档就是 2026-10-28 那 20 张不回传的正主：以前只跳一回，跳不成就一直干等。 */
          var 该再跳 = offChat || wantAsk || wantBack;
          /* 页归属（2026-11-11 第 2 步）：**这一页此刻归谁，不由"是不是编组"决定** —— 谁点了「新对话」
             谁就把它挪走。单发以前被写死"不许跳"（怕把他眼前那一页顶来顶去，见 #313 第八轮），
             可混跑时抢页的是别的单：编组每张卡各点一次「新对话」= 抢 N 次，只跳一次也不够（#413），
             于是单发下一片看到门牌对不上就当场判死（23:18 那份 `要求跳的片数 0`）。
             现在统一：发现页不是自己那条 → 下一片夺回自己那条（不看抽屉开没开，抽屉状态只记现场）；
             额度默认 40 次（`g.单发跳额度` 可调；编组几张就抢几次），跳不回来照实点名。
             编组/手动回传那两套节奏原样保留（`isBatch` 只管"要不要翻侧栏认标题"，不再管"许不许跳"）。 */
          var 柜开着 = true;
          try { 柜开着 = AC.Pool && AC.Pool.柜况 ? !!AC.Pool.柜况().开着 : true; }
          catch (e柜) { 柜开着 = true; }
          rot.柜开着 = 柜开着;
          var 单发跳额度 = (g && g.单发跳额度 != null) ? g.单发跳额度 : 40;
          /* ⚠ 2026-11-12 真机（他 585 那三份现场）：他的账号抽屉**一直是开着的**（`柜开着: true`），
             上一版拿"抽屉开着"当"页在他眼前、不许动"，结果单发一次都没夺回（`单发被抢 1 / 单发夺回 0`）。
             页既然已经被别的单挪走，夺回来就是恢复他本来要看的那一条，不是打扰 —— 所以不再看抽屉。 */
          /* ⚠ 交单在飞（turnNow，另一单正点新对话/粘图/写词/回车）时**任何跳页都让路**：
             这一扇页同一时刻只装一条对话，收图那一腿若此时跳转，会把在飞那单的参考图/提示词
             整段顶掉（单发→编组、编组内互抢的同族根因）。等它交完下一片再跳。 */
          var 交单在飞 = !!turnNow;
          var 单发跳 = !isBatch && !recMode && !!job.url && offChat && !交单在飞 && 单发跳过 < 单发跳额度;
          /* 手动回传那一趟：**只给一腿**（认标题 → 照链接换，不点不滚），认不出就当这一页看。
             他 18:34 那份就是这个病：他已经把那条对话点开了，我们还是一片一片去换链接，
             40 秒到底一张也没抓到，眼里全是"页面一直在滚"。 */
          var jump = isBatch
            ? ((!!job.url || wantAsk || wantBack) && !交单在飞 &&
               (!triedJump || (该再跳 && jumpN < (wantText ? 60 : 20) && Date.now() - jumpAt > jumpEvery)))
            : (recMode ? (!!job.url && !triedJump) : 单发跳);
          if (jump) {
            triedJump = true;
            if (isBatch) { if (该再跳) { jumpN++; jumpAt = Date.now(); } }
            else if (!recMode) { 单发跳过++; rot.单发夺回 = 单发跳过; }
          }
          rot.手里要的号 = String(job.url || '');
          if (jump) rot.要求跳的片数++;
          return turn(waitQ, job, function () { return domPoll(ms, video, n === 0, jump); }).then(function (c) {
            n++;
            if (!c) return null;
            if (c.url) rot.页上现在的号 = String(c.url);
            /* 报警器响了：窗口还在自己手上，当场把那句确认按各档规矩办掉。
               这一片算空手 —— 没确认之前成果根本不会出，接着扫这一片没意义。 */
            if (c.ask) {
              if (c.videoStarted || c.videoDone) {
                if (awaitingConfirm) sayStatus('gen');
                return null;
              }
              return (askAgain ? askAgain(false) : Promise.resolve(null)).then(function () { return null; });
            }
            if (c.stage === 'jump') {
              navFail = c; rot.跳过去没换成++;
              offChat = true;         /* 跳这一腿没换成 = 下一片照旧不在自己这条，接着要跳转（别空一片再去报 skipped） */
              /* 这一腿到底怎么断的要留下：临时号那个门牌跳不成时，"靠"写的是「都没有」，
                 而 `证据.侧栏` 那份直接说清豆包列表里到底有哪几条标题（是不是压根对不上我们的词）。 */
              rot.最近一次 = { 为什么: c.error, 靠: c.靠 || '', 停在: c.url || '',
                顶回原处: c.顶回原处 == null ? null : c.顶回原处, 侧栏对上的: c.侧栏对上的 || '',
                点开试过: c.点开试过 || [], 侧栏里有: ((c.证据 || {}).侧栏 || []).slice(0, 8) };
              return null;
            }
            /* 这一片页面不在这单那条对话上、又没让跳（跳已经用掉了）—— pollFn 照实说"没在这一页上扫"。
               ⚠ 报警器这时候是**瞎的**（它只看得见这一页），所以改让 confirmFn 带着"敢不敢跳"去看一眼：
                 它自己先判归属，判不是就一个字都不办，绝不在别人那条对话里打字。
               ⚠ 这是**正常的一空**，绝不能掉进下面那句"没照口径回报"：那条会把整单判死。
                 （2026-10-21 他那三份 豆包出图失败现场(17)(18)(19) 全是 stage=inject 这句假错，
                   图其实就在页面上，整单却被我们自己掐掉了 —— 这就是"不回传"的头号原因） */
            if (c.skipped) {
              rot.这一页不在自己这条++;
              if (c.交卷前被切走) rot.交卷前被切走++;   /* #479：这一片是**临交卷前**被拦下来的（比片头那一眼更该看得见） */
              /* 手里是**服务器真门牌**、这一页却是另一条对话（他自己把那一页点走了）：
                 这一趟一次都不许跳页（#313 第八轮），所以别一片一片空转到预算用完 ——
                 当场点名"要的是哪条、这一页是哪条"。取回来的东西必须是这一单那条对话的，
                 宁可这一单不交东西，也不能把别人那条的图写进这张卡（用户 2026-10-30 报的就是这个）。 */
              if (c.门牌对不上) {
                /* 手里是**服务器真门牌**、这一页却是另一条对话 —— 这页被别的单的「新对话」挪走了。
                   编组里（#366）和单发（第 2 步）都**不判死**：编组记一笔继续轮；单发记一笔，
                   下一片夺回自己那条（不看抽屉；见上面 `单发跳`）。
                   手动回传那一趟照旧当场点名 —— 那条路是他自己指着这张卡要回传的，
                   我们不该替他跳页（#313 第九轮：只给一腿，认不出就照实说）。
                   夺回额度用完时也照旧点名，并且**一个字都不动他眼前那一页**。 */
                if (isBatch && !recMode) { offChat = true; return null; }
                if (!recMode) {
                  rot.单发被抢++; 切走连击++;
                  /* #479 甲「延后一跳」：这一页被切走时**先让抓包顶几片**（默认 2 片 ≈ 3 秒）—— 抓包那条
                     不读你那一页，你切过去看别的对话这几秒完全不受打扰；连空这么多片还等不到成果，才去跳页
                     （那一跳会把你正在看的那条顶走，能少一腿是一腿；图是 4 分钟预算，这 3 秒不算什么）。
                     ⚠ 不分"是你点的还是别的单挪的"：两档最后都得跳回来才不丢图，差别只有这 3 秒，
                     少一根判据就少一处会判错的地方（要立刻跳：`g.切走等片 = 0`，自测钉两档用）。 */
                  var 切走等片 = (g && g.切走等片 != null) ? g.切走等片 : 2;
                  rot.最近被抢 = { 页上是: c.门牌对不上.页上是 || '', 手里是: c.门牌对不上.手里要的 || '',
                    第几次: rot.单发被抢, 抽屉开着: 柜开着, 这是被切走后第几片: 切走连击, 先让抓包顶几片: 切走等片,
                    拦下时手上的活: c.交卷前被切走 ? (c.交卷前被切走.本该交几张 + ' 张（凭据 ' + c.交卷前被切走.凭据 + '）') : '片头就没号' };
                  if (切走连击 < 切走等片 && 单发跳过 < 单发跳额度 && !!job.url) {
                    offChat = false;      /* 这一片先不去跳页：让抓包顶上这几片（它不打扰你那一页） */
                    return null;
                  }
                }
                if (!recMode && 单发跳过 < 单发跳额度 && !!job.url) {
                  切走连击 = 0;
                  offChat = true;
                  return null;
                }
                return { error: '这一页已经不是这一单那条对话了（这一页是「' + (c.门牌对不上.页上是 || '没有号') +
                    '」，这一单那条是「' + c.门牌对不上.手里要的 + '」）：我没有在这条对话上取东西，也没动你那一页。' +
                    '请点回这一单那条对话，再右键这张卡「回传' + (wantVideo ? '视频' : '图片') + '（去这条对话取）」',
                  stage: 'wait', 轮跳: rot, 页面: c.url || '', 门牌对不上: c.门牌对不上,
                  等了ms: Date.now() - t0, 抓包: lastCap };
              }
              /* 手动回传那一趟：认不出这一页 = 这一页上看不到我们那句提示词（被豆包折起来了，或这压根
                 不是这一单那条对话）。**别再一片一片去换对话** —— 当场照实说下一步（他把那句点开就好），
                 这一页一个字都不动。编组那一批照旧接着轮（#312 那两条约束还在）。 */
              if (recMode) {
                return { error: '这一页上看不到我们那句提示词（可能被豆包折起来了，也可能这不是这一单那条对话）：' +
                  '请在左边点开那条对话、让我们那句话整条显示出来，再右键这张卡「回传' + (wantVideo ? '视频' : '图片') +
                  '（去这条对话取）」—— 这一趟我没有动你那一页，也没翻侧栏',
                  stage: 'wait', 轮跳: rot, 页面: c.url || '', 等了ms: Date.now() - t0, 抓包: lastCap };
              }
              offChat = true;         /* 下一片再要一腿跳转（见上面 该再跳） */
              return (askAgain ? askAgain(true) : Promise.resolve(null)).then(function () { return null; });
            }
            /* 注入没回音（那一页在加载 / 被豆包挂住）：这一片算空手，下一片再来看 ——
               整单的预算还在下面兜着，不会因为一次卡住就把已经出好的图判成"没生成" */
            if (c.hung) { lastHung = c; hungN++; return null; }
            if (c.error) return c;
            if (awaitingConfirm && (c.videoStarted || c.videoDone)) sayStatus('gen');
            /* 走到这里 = 这一片**真的在我们这条对话上扫过一眼**（skipped/jump/hung 那几片都在上面就回去了）。
               只把这种片留作"最后那一眼"，别拿"没看成"的片冒充它。 */
            lastDom = c;
            /* 豆包把"这次不给你出了"写在对话里（「今日视频生成免费次数用完了」那一类，用户 2026-10-23 点名）：
               这一单不会再有成果 —— 当场把片停下来（窗口让给别的卡，别再一片一片轮那 5 分钟），
               卡片则**翻成那句提示语**停住，底下留一颗「取消加载」由他自己点掉（见面板 done() 那一支）。
               那句原话既写进报错也写进现场，别只说"没等到"。 */
            if (c.refuse) {
              sayStatus('quota');
              return { error: '豆包说：「' + c.refuse + '」—— 这一单不会再有结果，卡片停在这句上（点「取消加载」就能重新发）',
                stage: 'quota', 那句: c.refuse, 等了ms: Date.now() - t0, 轮跳: rot,
                抓包: lastCap, 页面: c.url || '' };
            }
            /* C（#504）：豆包自己说「视频生成失败，生成额度未扣除」那一类。
               **第一片只记下、不当场判死**：认到这一句的那一片本来就是空手回来的（`imgs: []` 是那一路的
               构造），拿它自己当"没成果"的凭据不成立 —— 所以要下一片复核：同一句还在 **且** 抓包那边
               一条成果地址都没认到，才停手。这样"它一边说失败、片其实出好了"那种形状掐不掉真成果。
               省下来的是他那 900 秒：画面5 那次现场里 `等了ms: 900103`，而这句话早就挂在页上了。 */
            if (c.failed) {
              if (!失败那句) { 失败那句 = c.failed; 失败第几片 = n; return null; }
              if (失败那句 === c.failed && !(lastCap && lastCap.地址数 > 0)) {
                sayStatus('failed');
                return { error: '豆包说：「' + c.failed + '」—— 这一单它自己就没做出来（那句还写着额度没扣），' +
                    '不用再等满 ' + Math.round(LIMIT / 1000) + ' 秒；卡片停在这句上，要重来直接点发送',
                  stage: 'failed', 那句: c.failed, 认到在第几片: 失败第几片, 复核在第几片: n,
                  等了ms: Date.now() - t0, 轮跳: rot, 抓包: lastCap, 页面: c.url || '' };
              }
            }
            /* 文本那一单（#295 用法二）：`answerFn` 只在"字数不再长了"之后才交 text，
               所以拿到了就是写完的那段。pending / noanswer 都是**这一片空手**（豆包还在吐字，
               或回答还没挂出来），下一片再来看 —— 绝不能当成"没照口径回报"把整单判死。 */
            if (wantText) {
              if (c.adopt) noteChat(c.adopt);       /* 临时号 → 真门牌（见 answerFn 里 canAdopt 那段） */
              if (c.text != null) {
                c.抓包 = c.抓包 || lastCap; c.交卷前扫了几片 = n; c.交单时抓包 = job.cap || null;
                rot.在自己这条上扫过++; c.waited = Date.now() - t0; return c;
              }
              if (c.hit === 'pending' || c.hit === 'noanswer') {
                lastText = c;
                /* 这一片真正扫过（在我们这条对话上量到了字），才把账本交给下一片。
                   ⚠ 别拿 skipped/jump 那几片去清它：那些片根本没看这一条对话，字数没变是"没看"不是"停"。 */
                if (typeof c.文 === 'string') { ansTxt = c.文; ansAt = c.变于 || ansAt; }
                if (c.答案块) rot.在自己这条上扫过++;
                return null;
              }
            }
            /* 回来的这张**不像一份"等结果"的回报**：既没地址，也没有 hit / 扫描统计 / 等了多久。
               那是注入这条链路本身没跑对（桌面桥回了个别的东西），必须当场说清 ——
               分时收图把"这一片空手"当成"豆包还在生成"，会一路空转到预算用完（图是 4 分钟），
               用户等到最后只看到一句"没等到"，什么也没告诉他人家早就回错了。 */
            if (!c.imgs && !c.srcs && c.hit == null && !c.stats && c.waited == null) {
              return { error: '等豆包出' + (video ? '视频' : '图') + '那一段没照口径回报（页面上既没看到地址，也没看到扫描统计）',
                stage: 'inject', 收到: JSON.stringify(c).slice(0, 140) };
            }
            if (c.url) noteChat(c.url);
            rot.在自己这条上扫过++;      /* 这一片是真扫了的（这一页就在这一单那条对话上）*/
            offChat = false;              /* 已经在自己这条上了，别再每片都跳一遍打断眼前这一页 */
            切走连击 = 0;                 /* #479：回到自己那条了，"延后一跳"那几片重新数 */
            /* ⚠ #499：交卷与否按**这一单要的那一类**判（视频单要 video 项），不再"页上有图就交"。
               判据和外层 6640 同一把尺 —— 两处不一致时，视频单会被页面上那几十张参考图回显提前拽走，
               外层再全筛掉就变成"229 秒假失败"（根因见 有这一类 上面那段）。
               这一片没扫到要的那一类 = 空手，下一片再来看，预算（视频 900 秒）照原样用完。 */
            if (有这一类(video, c)) {
              /* 交卷这一眼把抓包那一路的账一起带走：等结果花了 60 秒时，"这一眼抓包里读到几条、
                 对上没对上、凭哪一层认的"和"页面上扫到的"必须能分开看（他 01:48 那份只有
                 `等结果的判据:"ready"`，看不出抓包那一路是压根没挂上还是挂上了没认领上）*/
              c.抓包 = c.抓包 || lastCap; c.交卷前扫了几片 = n; c.交单时抓包 = job.cap || null;
              c.waited = Date.now() - t0; return c;
            }
            return null;
          });
        }
        function again() {
          return new Promise(function (d) { setTimeout(d, g.turnGap == null ? 300 : g.turnGap); }).then(one);
        }
        function one() {
          /* #365：心跳那一路已经交过卷了 → 正常那一轮立刻收摊（不再等窗口、不再扫页面）。
             交回的就是心跳那份，Promise.race 早 settles 了，这一份只是把链条干净地结束掉。 */
          if (停了) return Promise.resolve(抢了);
          /* 他中途点取消留下的那份"被取消现场"也要带着最后几眼看见了什么 ——
             不然我拿到的永远是"票据对不上"，看不出卡住的那一层到底认没认到回答（#299 就是这么定位的） */
          if (quit()) return Promise.resolve({ error: '这一单已经不等了（你重新点了发送，或面板放手了）', stage: 'wait',
            读回答: lastText ? { 哪一步: lastText.hit, 我方: lastText.我方, 答案块: lastText.答案块,
              字数: lastText.字数, 停在: lastText.url || '', 分界: lastText.分界 || null,
              为什么没交卷: lastText.诊断 || null } : null });
          /* **认不出自己那条对话，就别把这一单一直挂在窗口上烧到预算用完**（他 2026-11-04 02:29 那批 20 张：
             `在自己这条上扫过 0` 还一路等满 240 秒 —— 一张卡找不到，整批的时间都被它吃掉，于是全丢）。
             要同时满足三道才收手，宁可保守：① 编组里（单个节点不占别人，让它等到预算用完没关系）；
             ② 跳过 >= 3 次都没换成；③ 一次都没在自己那条上扫成。再加一道下限：**已经等过 90 秒**
             （豆包出图本身就要几十秒，别在它可能还在写的时候就放弃）。
             收手必须照实说下一步（点一下那条对话 → 右键回传，那一趟认得上号），不许只写"没等到"。 */
          var 放手次 = g && g.认不出放手次 != null ? g.认不出放手次 : 3;
          var 放手ms = g && g.认不出放手ms != null ? g.认不出放手ms : 90000;
          if (该放手(rot, isBatch, recMode, Date.now() - t0, 放手次, 放手ms,
            !!(lastCap && lastCap.请求对上 >= 1))) {
            var 因 = 放手因(job.url, lastCap);
            /* 放手那一眼照实写着"没交卷"：现场里不用猜这一本的最后一眼到底收没收到东西 */
            if (lastCap) lastCap.这一眼交了卷 = false;
            return { error: '我一次都没跳回这张卡自己那条对话（跳了 ' + rot.跳过去没换成 + ' 次都没换成，也没一次是在自己那条上扫的）' +
              '；断在哪一根凭据：' + 因.话 +
              ' —— 这一单我提前放手，把窗口让给别的卡。下一步：在左边把这条对话自己点开一下，再右键这张卡点「' +
              (wantVideo ? '回传视频' : '回传图片') + '」（那一趟不必找对话，40 秒预算）',
              stage: 'jump', 等了ms: Date.now() - t0, 轮跳: rot, 抓包: lastCap, 提前放手: true,
              放手因: 因.码, 交单时抓包: job.cap || null };
          }
          if (wantText && !stuckDumped && Date.now() - t0 > (g && g.stuckMs != null ? g.stuckMs : 25000)) {
            stuckDumped = true;
            AC.dumpDiag('豆包反推等待中.json', {
              at: new Date().toISOString(), 节点: (g && g.nodeName) || '', 等了ms: Date.now() - t0,
              已经扫过片数: n,
              /* 最后那一片到底看见了什么 —— 分不清"豆包没写"和"我们认不出哪块是回答"就靠这一份 */
              最后那一眼: lastText ? { 哪一步: lastText.hit, 我方: lastText.我方, 答案块: lastText.答案块,
                字数: lastText.字数, 停在: lastText.url || '', 分界: lastText.分界 || null,
                为什么没交卷: lastText.诊断 || null } : '一片都还没扫到',
              轮跳: rot, 步点: AC.webGen.lastSteps || null, 步点属于: AC.webGen.lastStepsFor || null, 手里要的号: String(job.url || ''),
              钉页: AC.Pool.pageInfo ? AC.Pool.pageInfo() : null,
              窗口实况: AC.webGen.turnInfo ? AC.webGen.turnInfo() : null });
          }
          if (LIMIT - (Date.now() - t0) <= 0) {
            /* 分界线已经认到 = **线以上那一段豆包早就写完了**（那条线是它自己画的收束）。
               下面那些（精简版、它反问那句）再怎么写，也不该把这一单拖到预算用完 —— 直接把线以上交回去，
               别让他对着一张卡等到 180 秒只拿回一句"没等完"（2026-10-24 他报的"一直卡在回传中"）。 */
            if (wantText && lastText && lastText.分界 && lastText.分界.认到 && (lastText.文 || '').length) {
              rot.按线交回 = lastText.分界;
              return Promise.resolve({ text: lastText.文, hit: 'line', waited: Date.now() - t0,
                我方: lastText.我方, 答案块: lastText.答案块, 字数: lastText.字数,
                分界: lastText.分界, url: lastText.url || '' });
            }
            return Promise.resolve({ error: wantText
                ? '等豆包把那段回答写完，等了 ' + Math.round(LIMIT / 1000) + ' 秒还没等完（' +
                  (lastText ? (lastText.hit === 'pending' ? '它还在往外吐字，最后量到 ' + lastText.字数 + ' 字'
                    : lastText.我方 || '页面上没看到回答') : '一片都没扫到') + '）'
                : '等这条对话出' + (video ? '视频' : '图') + '等了 ' +
                  Math.round(LIMIT / 1000) + ' 秒还没出结果' +
                  /* 门牌闸拦下过几条就照实说一句：那是"这中间只等到别人那条对话的回答"的形状。
                     不写出来，现场里 `串号拦下` 明明有数、气泡却只有一句"没出结果"，下一轮还得猜。 */
                  (lastCap && lastCap.串号拦下 ? '（这中间 ' + lastCap.串号拦下 +
                    ' 条返回体写着别的对话的号，我没往这张卡里收；具体哪几枚号看现场 `串号样例`）' : '') +
                  /* #479：这一页被切走过几回、软件判它是"谁挪的"也一并写出来 —— 没有这一格，
                     "等满没结果"跟"你把那一页切走了、又刚好没抢回来"两种病在气泡里长得一模一样。 */
                  (rot.交卷前被切走 ? '（这中间 ' + rot.交卷前被切走 + ' 次临交卷前发现那一页已经不在我们这条对话上，' +
                    '那几张我没收；细节看现场 `轮跳`）' : ''),
              stage: 'wait', waited: Date.now() - t0,
              /* 文本那一单要把"我们那句话找没找到 / 回答那块多大"抄进现场：
                 分不清"豆包没回"和"我们认不出哪一块是回答"，下次改判据还是瞎猜 */
              读回答: lastText ? { 哪一步: lastText.hit, 我方: lastText.我方, 答案块: lastText.答案块,
                字数: lastText.字数, 停在: lastText.url || '', 为什么认不到: lastText.诊断 || null, 分界: lastText.分界 || null } : null,
              /* 到底没等来什么：抓包里这条请求认上没认上、页面那边跳成没跳成、注入卡没卡住，都写进现场。
                 ⚠ 跳转那一份要把 navFail 手里剩下的线索全接住（靠/停在/顶回原处/侧栏对上的）——
                 只抄 how 就等于把"敢不敢再跳、那条对话还在不在侧栏"这两个判断依据又丢了。 */
              抓包: lastCap,
              /* B（#504）：跟另一条 `stage:'wait'` 返回同一个口径 —— 预算用完这一支以前不带这两格，
                 所以"等满 900 秒"那种单子在现场里**看不见最后那一眼到底扫到了什么**
                 （页面 img/video 各几个、地址都是哪一族）。丙那条产物清单没修好之前，
                 这一格是唯一能把"豆包真没出片"和"出了片我们认不出"分开的尺。 */
              seen: lastDom || null, 交卷前扫了几片: n, 手里要的号: String(job.url || ''),
              跳转: navFail ? { how: navFail.error, 证据: navFail.证据 || null, 靠: navFail.靠 || null,
                停在: navFail.url || null, 顶回原处: navFail.顶回原处 == null ? null : navFail.顶回原处,
                侧栏对上的: navFail.侧栏对上的 || '' } : null,
              注入: lastHung ? { how: lastHung.error, 几次: hungN } : null });
          }
          /* 「等结果」那一段里回头认确认那句**不在这儿单独问**：每一片的 pollFn 里已经挂了那颗报警器
             （见 domPoll 里 opts.ask / pollFn 里 opts.ask 那段）—— 那一片本来就把窗口攥着，
             在外面再加一眼只会多一次 IPC，还照样慢在"这一片的尾巴"上。页面不在我们这条对话上时
             报警器看不见，那一趟由 domTry 里的 askAgain(true) 补一眼（它会先把页面跳回来）。 */
          /* 抓包先看见那句了 → 现在就去看一眼自己那条对话并当场办掉（capTry 不要窗口，这一手才要）。
             认句、打字、判断"是不是这一条对话"仍旧全在 confirmFn/askAgain 那一套里 —— 抓包只当门铃。 */
          function capAsk() {
            if (!askCap || !askAgain || !askAgain.live()) return Promise.resolve(null);
            askCap = false;
            return turn(waitQ, job, function () { return askAgain(true); })
              .then(function () { return null; }, function () { return null; });
          }
          /* 文本那一单不碰抓包：那条 POST 的返回是一段字，硬按"图 / 视频地址"那套去认领，
             最坏会把我们刚发上去的那张**参考图**当成成果写进文本卡（豆包常把附件地址原样回显在返回里）。 */
          return (wantText ? Promise.resolve(null) : capTry())
            .then(function (r) { return r || capAsk().then(function () { return domTry(); }); })
            .then(function (r) { return r ? r : again(); });
        }
        /* #365：**抓包认领不排窗口队**（他 04:5x 点名的"第三件"）。
           旧写法一轮 = capTry →（要窗口的）capAsk/domTry → 下一轮，所以编组十几张抢同一扇页时，
           一张卡的两眼抓包之间能隔几十秒：地址早就在返回里了，卡片还得等轮到它扫那一页才拿得到
           （04:29 那两份就是 `有返回的:0 / 地址数:0` 一路到 240 秒，回传全靠页面扫：一张 111 秒、一张空手）。
           这一路**不碰页面、不攥窗口**：每 `g.抓包心跳ms`（默认 2 秒）自己 peek 一眼，认出齐了就当场交卷。
           ⚠ 认领的闸门一条都没减：门牌硬闸、"只认这一单那条请求"、像素档先量尺寸、矛盾号不换，全在 capTry 里；
           ⚠ 同一眼不许被两路重跑（`眼里`），下载还有全局 6 条那道闸（#363），所以这张卡提前交卷不会把别人挤掉。
           `抓包心跳ms: 0` 关掉这一路 —— 自测拿它做 A/B：关掉只能在页面那一片结束才交卷，开着不必等那一片。 */
        var 心跳ms = (g && g.抓包心跳ms != null) ? g.抓包心跳ms : 2000;
        var 抢手P = new Promise(function (d) { 抢 = d; });
        function 交卷先(r) {
          if (抢了 || !r) return;
          抢了 = r; 停了 = true;
          if (心跳) { clearInterval(心跳); 心跳 = null; }
          if (抢) 抢(r);
        }
        var 心跳 = (!wantText && 心跳ms > 0) ? setInterval(function () {
          if (停了 || 拍忙) return;
          拍忙 = true;
          capTry().then(function (r) { 拍忙 = false; 交卷先(r); }, function () { 拍忙 = false; });
        }, 心跳ms) : null;
        var 轮子 = one();
        if (!心跳) return 轮子;
        return Promise.race([轮子, 抢手P]).then(function (r) {
          if (心跳) { clearInterval(心跳); 心跳 = null; }
          停了 = true;
          return r;
        }, function (e) {
          if (心跳) { clearInterval(心跳); 心跳 = null; }
          停了 = true;
          throw e;
        });
      }
      /* 参考图交给豆包那一页：走**那一页自己的文件框**（页里打标 → 主进程 CDP 一次塞进去，见下面 贴图那一趟），
         不碰系统剪贴板、不要窗口焦点 —— 他在这几秒点画布、切窗口都干扰不到它。
         ⚠ 时机：**写完提示词之后、按回车之前**（用户 2026-10-22 18:2x 报「视频节点的参考图没提交到豆包对话框上」）。
         原来这一手排在新对话之后、写词之前，而写词那一步（insertFn）是"选中整个框 + insertText"，
         框里已有的东西被它整段换掉 —— 先交图后写字，那三张图就这么被字抹了。
         发送失败重试那一路（sendTry 里会重写提示词）也跟着重粘一次：重写同样会抹掉上一轮的图。
         ⚠ 最后一档"主进程代打代按"（doubaoTrusted 把字和回车一次干完）中间插不进去，那一档要是走到了，
         图就还是只剩写字那一份 —— 现场里 参考图.框里 数得出来。 */
      /* 整段参考视频交给豆包那一页（他 2026-11-05 点名要的功能）。一件一件交、交完一眼一眼数页上多出来几件。
         ⚠ 只报数、不宣布成功：`ok` = 页上真认下的件数；交不进或没认下的那几件把各自首帧放进 `退帧`，
            由 pasteRefs 当普通参考图补送（跟 Muse 那一条 #338 同一份合约，面板收尾不用分叉）。
         ⚠ 那一排本来就挂着东西时**一枚都不交**（#342 报的就是"上一单挂在框那一排的附件跟着这一单发出去"）。 */
      var 视交过 = false, 视况 = null;
      function 贴豆包视频(件) {
        var t1 = Date.now();
        function 收场(结果) {
          结果.实测 = DOU_实测;
          return call(code(视摘探头Fn), 8000).then(function (摘) {
            结果.摘探头 = 摘 || null;
            return 结果;
          }, function () { 结果.摘探头 = { 恢复几样: 0, 没摘成: '那句摘探头没回话' }; return 结果; });
        }
        function 全退(为什么, 多带) {
          var r = { want: 件.length, ok: 0, 挂上: 0, 每件: [], 名字: 件.map(function (x) { return x.名 || '视频'; }),
            退帧: 件.map(function (x) { return x.帧; }).filter(Boolean),
            errs: [为什么 + '（已退回去送它的首帧那张图）'], 页上几件: null, 认到的框: null,
            等了ms: Date.now() - t1, 数了几眼: 0 };
          if (多带) for (var k in 多带) r[k] = 多带[k];
          return 收场(r);
        }
        function 交一件(件) {
          var 址 = String((件 && 件.址) || '');
          if (!api || !api.fileToAccountPage) {
            return Promise.resolve({ ok: false, 断在: '这个桌面版还没有"把文件交给那一页"那条通道：把窗口整个关掉重开一次就有了' });
          }
          if (!/^acmedia:\/\//i.test(址)) {
            return Promise.resolve({ ok: false, 断在: '这一段没在盘上（地址不是 acmedia：' + 址.slice(0, 18) + '），交不了文件' });
          }
          return Promise.resolve(api.fileToAccountPage(g.acc, 址)).then(function (r) {
            return { ok: !!(r && r.ok), 每件: (r && r.ok) ? [Math.round((r.bytes || 0) / 1024) + 'KB/盘上的文件'] : [],
              几枚: (r && r.几枚) || 0, 交的哪枚: (r && r.交的哪枚) || '',
              断在: (r && r.ok) ? null : String((r && r.error) || '主进程没回话') };
          }, function (e) { return { ok: false, 断在: String((e && e.message) || e) }; });
        }
        return call(code(视件数Fn), 8000).then(function (底) {
          if (!底) return 全退('数那一排挂着几件那一眼没回话');
          var 底卡 = 底.那一排卡 || 0, 底影 = 底.那一排视频 || 0, 底图 = 底.框里图 || 0;
          /* 只把"框里已经有图 / 那一排已经有视频"当残留 —— 那一排那些 class 里带 file/preview 的控件满页都是，
             拿它当闸会把这一路永久堵死（差值判"认下了几件"用它们没问题，闸门要严） */
          if (底影 > 0 || 底图 > 0) {
            return 全退('那一排本来就挂着东西（框里 ' + 底图 + ' 张图、那一排 ' + 底影 + ' 段视频，上一单留下的）：这一段视频我不交，免得跟它一起发出去',
              { 底细: { 卡: 底卡, 视频: 底影, 框里图: 底图 } });
          }
          return call(code(视探头Fn), 8000).then(function () {
            return call(code(视点上传Fn, { 选: 上传钮配方() }), 12000);
          }).then(function (点) {
            if (点 && 点.stopped) return 全退('这一单已经不占着豆包窗口了（被收回或你重新点了发送），交视频这一步没做');
            if (!点 || !点.点了) {
              /* 一句只装一种病：候选一片空 = 这一扇压根没排版（量不到尺寸），不是"豆包改了按钮" */
              var 没控件 = !(点 && 点.候选 && 点.候选.length);
              return 全退(没控件
                ? '那一页此刻量不出任何有尺寸的控件（这一扇没排版 —— 左边那一格收着时就是这样）'
                : '我没认出那一页哪一颗是「上传」，一个都没点', { 那一排: (点 && 点.候选) || [] });
            }
            return new Promise(function (d) { setTimeout(d, 700); }).then(function () {
              return call(code(视点视频项Fn), 12000);
            }).then(function (视) {
              return call(code(视读数Fn), 8000).then(function (读) {
                var 抓 = (读 && 读.抓) || [];
                if (!抓.length) {
                  return 全退('点了那颗「上传」（' + ((点.那颗 && (点.那颗.文 || 点.那颗.气)) || '图标钮') + '）之后那一页没把文件框交出来' +
                    (视 && 视.视频项几条 > 1 ? '，而且菜单里有 ' + 视.视频项几条 + ' 条写着「视频」，说不清是哪一条，我没乱点' : ''),
                    { 菜单: (视 && 视.菜单) || [], 点了的: 点.那颗 || null });
                }
                var 框 = 抓[0];
                var 收视频 = /video|\.mp4|\.mov|\.webm/i.test(String(框.accept || ''));
                var 挂上 = 0, 每件 = [], 名字 = [], 交失败 = [], 交的 = [];
                function 一件一件交(i) {
                  if (i >= 件.length) return Promise.resolve(null);
                  return 交一件(件[i]).then(function (r) {
                    交的.push(r);
                    if (r && r.ok) 挂上++; else 交失败.push((件[i].名 || '视频') + '：' + ((r && r.断在) || '没回话'));
                    每件 = 每件.concat((r && r.每件) || []); 名字 = 名字.concat([件[i].名 || '视频']);
                  }).then(function () { return 一件一件交(i + 1); });
                }
                var 上一多 = -1, 连停 = 0, 眼 = 0, 变到第几眼 = 0;
                function 数一眼() {
                  return call(code(视件数Fn), 8000).then(function (got) {
                    var 多 = got ? Math.max((got.那一排卡 || 0) - 底卡, (got.那一排视频 || 0) - 底影, (got.框里图 || 0) - 底图) : 0;
                    眼++;
                    连停 = 多 === 上一多 ? 连停 + 1 : 0;
                    if (多 !== 上一多) 变到第几眼 = 眼;
                    上一多 = 多;
                    var 已等 = Date.now() - t1, 好 = dou传完了(已等, 连停, 多, 挂上);
                    /* 一件都没交成功就别再等（没有东西要传，白等 4 秒） */
                    if (好 || 已等 > DOU_VIDEO_SETTLE_MS || 挂上 === 0) return { got: got, 多: 多, 好: 好 };
                    return new Promise(function (d) { setTimeout(function () { d(数一眼()); }, 600); });
                  });
                }
                return 一件一件交(0).then(数一眼).then(function (r) {
                  var got = r.got;
                  var 多卡 = got ? (got.那一排卡 || 0) - 底卡 : 0, 多影 = got ? (got.那一排视频 || 0) - 底影 : 0,
                    多图 = got ? (got.框里图 || 0) - 底图 : 0;
                  var 认了 = r.好 ? Math.min(件.length, Math.max(0, 多卡, 多影, 多图)) : 0;
                  var 退帧 = [], errs = 交失败.slice(0, 3);
                  for (var i = 0; i < 件.length; i++) {
                    var 交了 = 交的[i] && 交的[i].ok;
                    if ((!交了 || i >= 认了) && 件[i].帧) 退帧.push(件[i].帧);
                  }
                  if (挂上 > 0 && 认了 === 0) {
                    errs.push('那一页没把视频收下：交出去 ' + 挂上 + ' 件、等满 ' + Math.round(DOU_VIDEO_SETTLE_MS / 1000) +
                      ' 秒那一排只多到 ' + Math.max(0, 多卡, 多影, 多图) + ' 个（已退回去送它的首帧那张图。' +
                      '那种 10MB 上下的文件它有可能传到一半就断，换小一点的一段再试）');
                  } else if (认了 < 挂上) {
                    errs.push('视频只认下 ' + 认了 + ' 段，交出去的 ' + 挂上 + ' 件里另外 ' + (挂上 - 认了) + ' 段退回去送了首帧那张图');
                  }
                  if (!收视频 && 挂上 > 0) {
                    errs.push('（那一枚框的 accept 写着「' + String(框.accept || '').slice(0, 40) + '」，没写收视频 —— 这一单是硬交给它自己的那枚框的，' +
                      '它认不认由上面那几眼说话）');
                  }
                  return 收场({ want: 件.length, ok: 认了, 挂上: 挂上, 每件: 每件, 名字: 名字, 退帧: 退帧, errs: errs,
                    页上几件: got ? { 卡: got.那一排卡, 视频: got.那一排视频, 框里图: got.框里图 } : null,
                    塞之前几件: { 卡: 底卡, 视频: 底影, 框里图: 底图 },
                    认到的框: { accept: String(框.accept || '').slice(0, 80), 看得见: !!框.看得见, 多张: !!框.多张, 收视频: 收视频, 抓到几枚: 抓.length },
                    安静档: { 地板ms: DOU_VIDEO_FLOOR_MS, 连停眼: DOU_VIDEO_QUIET, 封顶ms: DOU_VIDEO_SETTLE_MS },
                    数了几眼: 眼, 变到第几眼: 变到第几眼, 点了的: 点.那颗 || null, 菜单: (视 && 视.菜单) || [],
                    等了ms: Date.now() - t1 });
                });
              });
            });
          });
        }, function (e) { return 全退('把视频交给那一页这一趟没走通：' + String((e && e.message) || e)); });
      }

      /** 按回车之前把这一单的参考料交出去：整段视频（文本卡那一单才有）先交，剩下当参考图粘。
          ⚠ 重试那一路会再调一次这里（写词那一步会把框里的东西整段换掉，图要补回来）——
            视频**一次只交一趟**（`视交过`），不然同一页挂两段一样的。 */
      function pasteRefs() {
        var refs = ((g && g.refs) || []).slice();
        var 视 = (!视交过 && wantText && g && g.参考视频 && g.参考视频.length) ? g.参考视频 : null;
        if (视) 视交过 = true;
        return (视 ? 贴豆包视频(视) : Promise.resolve(null)).then(function (v) {
          视况 = v || 视况;
          if (v) {
            step(v.ok ? ('把整段参考视频交给豆包那一页（认下 ' + v.ok + '/' + v.want + ' 段）')
              : '参考视频那一页没认下（这一单带回去送的是它们的首帧）');
            (v.退帧 || []).forEach(function (f) { if (f) refs.push(f); });
          }
          return 贴图那一趟(refs);
        }).then(function (r) {
          if (!视况) return r;
          /* 两趟的账合进同一份 want/ok（退回首帧的那几张为什么不再算进 want，见 dou记账） */
          pasted = pasted || { want: 0, ok: 0, errs: [] };
          var 那笔 = dou记账(视况);
          pasted.want += 那笔.want; pasted.ok += 那笔.ok;
          pasted.errs = ((pasted.errs) || []).concat(视况.errs || []).slice(0, 4);
          pasted.视频 = 视况;
          AC.webGen.lastPaste = pasted;
          /* ④（#493）视频参考图并账之后重存一份（这一本会长，按卡名那份也跟着长） */
          记本单账('参考图', (g && g.nodeName) || '', pasted);
          return r;
        });
      }

      /* 参考图交给豆包那一页 —— 11-12 #478 起**主路是那一页自己的文件框**（跟 Muse 同一条路）：
         页里给第 K 枚 `input[type=file]` 打标 → 主进程把这几张写成盘上临时 PNG → CDP
         `DOM.setFileInputFiles` 一次塞进那一枚（框是多选就一整批交，Muse 也是这个形状）。
         不碰系统剪贴板、不要窗口焦点、也没有字节上限 —— 他在这几秒点画布、切窗口都干扰不到它。
         为什么把旧那两条换掉：
           · 系统剪贴板那条（`clipboard.writeImage` + `wc.paste()`）：paste 打的是**当前有焦点的那一窗**，
             他点一下画布，图就被画布的粘贴处理接走、填进他选中的那张卡（11-12 图片 648/649 就是这个形状）。
             他点名要"像 Muse 一样无论我怎么操作都不受影响" → 这一条**整条删掉**，给它加闸不算终态。
           · 页内合成粘贴那条要把 base64 注进那一页：11-12 他几份现场里 `几块:4`（6~8M 字符）每次都抛
             "Script failed to execute"（626/648/649 的 `为什么` 全对上），单次注入稳的只到 ~4M 字符。
             留着当**退路**，只接注得进去的那几张；太大的一张当场点名"注不进去"，不再分块硬试。
         ⚠ 一趟只走一条路到底：交完立刻按页面张数确认，确认不到才换下一条路试**同一批**
            （他 11-11 定过：同一张送两遍 = 页上挂两张）。 */
      function 贴图那一趟(refs) {
        if (!refs.length) return Promise.resolve(null);
        var 有页内 = !!(AC.Media && AC.Media.dataUrl);
        var 有文件框 = !!(api.fileToAccountPage && g && g.acc);
        if (!有文件框 && !有页内) {
          pasted = { want: refs.length, ok: 0, errs: ['这一版既没有"把文件交给那一页"的通道，也没有页里取字节的口子：把窗口整个关掉重开一次就有了'],
            属于: (g && g.nodeName) || '' };
          AC.webGen.lastPaste = pasted;
          /* ④（#493）这一本也要按卡名留一份：这条"没有交文件的通道"的账最容易串到别张卡身上
             （那张卡压根没走到粘图那一步，现场里却印着兄弟卡的 want/ok） */
          记本单账('参考图', (g && g.nodeName) || '', pasted);
          return Promise.resolve(null);
        }
        step('把 ' + refs.length + ' 张参考图交给豆包那一页自己的文件框');
        var iR = 0, okR = 0, errsR = [], sizes = [], 字节 = [];
        var 每眼 = [], 交图 = [], 框账 = [], 窗口没了 = false, 框败因 = '';
        var 交开始 = Date.now();
        /* 交之前框里已经挂着几件（重试/上一单残留）。等认下比的是"底+已交"，否则残留会冒充新增（审计洞B）。 */
        var 底 = 0, 上几张 = 0, 焦 = null;
        /* 硬上限 16 秒：只放宽"卡住那一路"的等待 —— 健康那一路数够了当场就走，一个字不多等。 */
        var 等硬上限 = (g && g.贴图等Ms != null) ? g.贴图等Ms : 16000;
        function 还能等() { return Math.max(0, 等硬上限 - (Date.now() - 交开始)); }
        /* 每一眼都留一行（第几张 / 什么时候数的 / 页上几张 / 几张还在传 / 隔多久）：
           只留最后一眼就分不出"0 是从来没变过"还是"中途有过又被我们数飞了"。 */
        function 一眼记(w, 第, 标) {
          if (!w) return;
          var 几 = (w.几张 == null) ? null : w.几张;
          if (几 != null) 上几张 = 几;
          每眼.push({ 第: 第, 时: 标, 页上: 几, 无名: w.无名 || 0, 等了ms: w.等了ms || 0,
            框里: w.读 && w.读.框里, 小卡: w.读 && w.读.小卡, 卡片: w.读 && w.读.卡片, 读不到: !!w.数不动 });
        }
        /* 按回车前按**页面上真数到几张**等（旧写法"最后一张不睡直接回车"= 11-10 那份"没看图就回反推词"）。
           等认下自己只是"晚一点按回车"，到点就返回读数；发不发由下面 `参考闸` 按证据判。 */
        function 等认下(要, 最多ms) {
          var t0 = Date.now(), 稳 = 0, 前 = -1, 最后 = null;
          /* ⚠ 0 是"别再等了"（硬上限已到），不是"没传"——旧写法 `最多ms||1500` 把 0 当成 1500。 */
          var 上限 = (最多ms == null) ? 1500 : 最多ms;
          function 一眼() {
            return call(code(attachFn)).then(function (g) {
              if (g) 最后 = g;
              var n = 数页上(g);
              var 无 = g ? Math.max(0, +g.无名卡 || 0) : 0;
              if (n >= 要 && n === 前) 稳++; else 稳 = 0;
              前 = n;
              /* `无名卡`（还在传）顶进来的那几眼也照旧继续等 —— 有名那一档才算数，它绝不当放行。 */
              if (稳 >= 2 || 上限 <= 0 || Date.now() - t0 >= 上限) {
                return { 读: 最后, 几张: 前, 无名: 无, 等了ms: Date.now() - t0 };
              }
              return new Promise(function (d) { setTimeout(d, 250); }).then(一眼);
            }, function () { return { 读: 最后, 几张: 前, 无名: 0, 等了ms: Date.now() - t0, 数不动: true }; });
          }
          return 一眼();
        }
        /** 这一张交完那一眼怎么算账：三档，**读不到单独一档**。
            · 成了 = 页上张数比交之前多了，或那一带挂着"还在传、没起名"的卡；
            · 读不到 = 那一页整个读不出来（寄养/没排版那一档是常态）—— 老规矩「数不到 ≠ 没粘上」，
              这一档**当交出去了**：不许换一条路再交一遍（那就是双卡陷阱），也不许报错；
            · 没落地 = 页读得到、张数却没动 —— 这才允许换另一条路试**这一张**。 */
        function 交完一眼(w, 之前) {
          if (!w || w.几张 == null || w.几张 < 0 || w.数不动) return '读不到';
          if (w.几张 > 之前 || w.无名 > 0) return '成了';
          return '没落地';
        }
        /* 像素那本账：文件框这条路主进程只报字节，像素在我们自己这一页量（不注进第三方那一页）。
           落卡那一道"回来的图就是参考图"的闸要用它（`AC.回显判据`），所以交完必须等它量完再收尾。 */
        var 尺待 = [];
        function 量几张(名单) {
          名单.forEach(function (o) {
            尺待.push(量字节(o).then(function (尺) {
              if (尺.w && 尺.h) sizes.push(尺.w + 'x' + 尺.h);
            }, function () {}));
          });
        }
        function 等尺() { return Promise.all(尺待).then(function () {}, function () {}); }
        /* 页上到底有几枚文件框、每一枚 accept 写着什么：每次打标都记一行，最后一道闸和现场都读它。 */
        function 摘标() { return call(code(摘框标Fn)).then(function (x) { return x; }, function () { return null; }); }
        function 打标(第几枚) {
          return call(code(图标框Fn, { 第几: 第几枚 })).then(function (m) {
            /* 回话有三种病：注入闸自己拒的（stopped/hung，"这一单已经不占着窗口了"）、那一页压根找不到的
               （stage:'window'，主进程那句写着"先点一下这张卡"）、页里那段抛的错。
               前两种都是"后面再交也没人收"，一起当**这一趟到此为止**；句子只装这一种病。 */
            if (m && (m.stopped || m.hung || m.stage === 'window')) {
              return { 拒: true, 为什么: String(m.error || '注入没回音') };
            }
            if (m && m.error) return { 拒: false, 成: false, 有几枚: 0, 为什么: String(m.error).slice(0, 80) };
            框账.push({ 试的枚: 第几枚, 有几枚: (m && m.有几枚) || 0, 挑了: (m && m.挑了第几枚 != null) ? m.挑了第几枚 : null,
              框: (m && m.框) || null });
            if (!m || m.挑了第几枚 !== 第几枚) {
              return { 拒: false, 成: false, 有几枚: (m && m.有几枚) || 0,
                为什么: '页上没有第 ' + 第几枚 + ' 枚文件框（一共 ' + ((m && m.有几枚) || 0) + ' 枚）' };
            }
            return { 拒: false, 成: true, 有几枚: (m && m.有几枚) || 0 };
          });
        }
        /** 主路：把这一整批参考图一次交给那一页自己的第 第几枚 文件框。
            页里打标 → 主进程写成盘上临时 PNG → CDP `DOM.setFileInputFiles` 塞进那一枚。
            一整批只交一次：主进程那边有一件取不到字节就整件退回（错误里带着是哪一件），
            交完按**页面上真多出几张**判，判不出绝不换一枚框再交一遍（那会把已挂上的变成两张）。 */
        function 文件框交整批(第几枚) {
          var 条 = refs.map(function (o, j) { return { 第: j + 1, 路: '文件框', 框: 第几枚 }; });
          条.forEach(function (x) { 交图.push(x); });
          function 判批(判, 为什么) {
            条.forEach(function (x) { x.判 = 判; if (为什么) x.为什么 = 为什么; });
            return { 判: 判, 为什么: 为什么 || '' };
          }
          if (!有文件框) return Promise.resolve(判批('没落地', '这一版没有"把文件交给那一页"的通道（把窗口整个关掉重开一次就有了）'));
          if (quit()) return Promise.resolve(判批('窗口没了', '交这一批之前这一单已经不占着豆包窗口了'));
          return 打标(第几枚).then(function (m) {
            if (m.拒) return 判批('窗口没了', m.为什么);
            if (!m.成) return 判批('没落地', m.为什么);
            return Promise.resolve(api.fileToAccountPage(g.acc, refs.slice(), ['input[type=file][data-ac-n="1"]']))
              .then(function (r) { return 摘标().then(function () { return r; }); },
                function (e) { return 摘标().then(function () { throw e; }); })
              .then(function (r) {
                var 哪枚 = (r && r.交的哪枚) || '';
                条.forEach(function (x) { x.交的哪枚 = 哪枚; x.几枚 = (r && r.几枚) || null; });
                if (!r || !r.ok) return 判批('没落地', String((r && (r.error || r.为什么)) || '主进程没回话'));
                /* 每一件各自的字节都要进 `字节` 那本账（`AC.回显判据` 拿它比"回来的那张就是刚交出去的那张"），
                   整批的总数不行 —— 一个总数对不上任何一张候选。 */
                (r.每件 || []).forEach(function (x, j) {
                  if (x && x.bytes) { 字节.push(x.bytes); if (条[j]) 条[j].字节 = x.bytes; }
                });
                /* 主进程报"塞进去了" ≠ 豆包认下：还得页面上真多出这几张（Muse 那一条同一句话）。 */
                量几张(refs);
                return 等认下(底 + refs.length, Math.min(贴图等.每张 * refs.length, 还能等())).then(function (w) {
                  一眼记(w, refs.length, '文件框' + 第几枚 + '枚后');
                  var 新增 = (w && !w.数不动 && w.几张 != null) ? w.几张 - 底 : null;
                  var 判 = (!w || w.几张 == null || w.数不动) ? '读不到'
                    : (新增 >= refs.length || (w.无名 || 0) >= refs.length) ? '成了'
                      : 新增 > 0 ? '部分' : '没落地';
                  条.forEach(function (x) {
                    x.判 = 判; x.页上 = w ? w.几张 : null;
                    if (判 === '没落地') x.为什么 = '交进去了、页上一张都没多出来';
                  });
                  return { 判: 判, 新增: 新增, 为什么: '', 读: w };
                });
              }, function (e) {
                return 判批('没落地', String((e && e.message) || e).slice(0, 60));
              });
          });
        }
        /** 退路：页里拼真 File + 派发 paste（同样不碰系统剪贴板、不要焦点），但要把 base64 注得进那一页。
            单次注入的上限：11-12 他几份现场里 `几块:4`（6~8M 字符）每次都抛 "Script failed to execute"，
            而 3~4M 字符的单次注入同批全成。超过这一格直接点名"注不进去"，不再分块硬试。 */
        var 单次注入上限 = 4000000;
        function 页内交(one, 第, 之前) {
          if (!有页内) return Promise.resolve({ 判: '没落地', 为什么: '这一版没有取字节的口子' });
          return AC.Media.dataUrl(one).then(function (址) {
            址 = String(址 || '');
            if (址.slice(0, 5) !== 'data:') return { 判: '没落地', 为什么: '这张图取不回字节（' + (址 ? 址.slice(0, 18) : '空') + '）' };
            return 量字节(址).then(function (尺) {
              if (尺.w && 尺.h) sizes.push(尺.w + 'x' + 尺.h);
              var 条 = { 第: 第, 路: '页内', 字节: 址.length };
              交图.push(条);
              if (址.length > 单次注入上限) {
                条.判 = '没落地';
                条.为什么 = '这张的 base64 有 ' + Math.round(址.length / 104857.6) / 10 + 'M，一次注不进那一页（分块那一条实测抛错）';
                return { 判: '没落地', 为什么: 条.为什么 };
              }
              return call(code(合成粘Fn, { 址: 址, 名: 'image.png' }, 输入框配方())).then(function (回) {
                条.派发成 = !!(回 && 回.ok);
                条.有文件 = 回 && 回.有文件; 条.未被拦 = 回 && 回.未被拦; 条.页字节 = 回 && 回.字节;
                /* 回话有三种形状：页里那段自己报的 `为什么`、注入闸拒的 `error`（"这一单已经不占着窗口了"）、
                   超时 `hung`。以前只读第一种，所以 11-12 648/649 那批 `为什么` 全是空的。 */
                条.为什么 = (回 && 回.为什么) || (回 && 回.error) || (回 ? '' : '页里那一段没回话');
                条.拒 = !!(回 && (回.stopped || 回.hung));
                if (回 && 回.字节) 字节.push(回.字节);
                if (!条.派发成) { 条.判 = 条.拒 ? '窗口没了' : '没落地'; return { 判: 条.判, 为什么: 条.为什么 }; }
                return 等认下(底 + okR + 1, Math.min(贴图等.每张, 还能等())).then(function (w) {
                  一眼记(w, 第, '页内后'); 条.页上 = w ? w.几张 : null;
                  条.判 = 交完一眼(w, 之前);
                  return { 判: 条.判, 读: w };
                });
              }, function (e) { 条.派发成 = false; 条.判 = '没落地'; 条.为什么 = String((e && e.message) || e).slice(0, 50); return { 判: '没落地', 为什么: 条.为什么 }; });
            });
          }, function (e) { return { 判: '没落地', 为什么: '取字节那一步没回话：' + String((e && e.message) || e).slice(0, 40) }; });
        }
        /** 退路也得一张一张来（页内那条本来就是"交完就数页面"，天然串行）。 */
        function 页内一张一张() {
          function 交一张() {
            if (iR >= refs.length || 窗口没了) return Promise.resolve(null);
            var one = refs[iR++], 第 = iR, 之前 = 上几张;
            return 页内交(one, 第, 之前).then(function (r) {
              if (r.判 === '窗口没了') {
                窗口没了 = true;
                errsR.push('第 ' + 第 + ' 张还没交完，这一单已经不占着豆包窗口了（' + (r.为什么 || '注入闸拒了') +
                  '）：后面的参考图一张都不再交');
                return null;
              }
              /* 成了 / 读不到 都不再交第二遍（读不到 ≠ 没交上，再交就成两张），但**接着交下一张** */
              if (r.判 !== '没落地') { okR++; return 交一张(); }
              errsR.push('第 ' + 第 + ' 张两条路都没让页面上出现它（文件框：' + (框败因 || '那一枚没收') +
                '；页内：' + (r.为什么 || '页上张数没动') + '）');
              return 交一张();
            });
          }
          return 交一张();
        }
        /** 一整批走哪几条路：文件框第 0 枚 →（页上还有第二枚才）文件框第 1 枚 → 页内合成粘贴。
            系统剪贴板那一条**已经不在这儿**了：它是"写剪贴板 + 让当前有焦点的那一窗粘贴"，
            他点着画布时图就被画布接走、填进他选中的那张卡（11-12 图片 648/649）。 */
        function 交一趟() {
          if (!有文件框) 框败因 = '这一版没有"把文件交给那一页"的通道（把窗口整个关掉重开一次就有了）';
          function 试(第几枚) {
            return 文件框交整批(第几枚).then(function (r) {
              if (r.判 === '窗口没了') {
                窗口没了 = true;
                errsR.push('整批参考图还没交完，那一扇豆包窗口已经不能用了（' + (r.为什么 || '注入闸拒了') +
                  '）：后面一张都不再交，也没走系统剪贴板（那条会粘到你正点着的那一窗上）');
                return null;
              }
              /* 数不到 ≠ 没交上：这一档**当交出去了**，绝不换一条路重交（重交就成两张） */
              if (r.判 === '读不到') { okR = refs.length; return null; }
              if (r.判 === '成了') { okR = refs.length; return null; }
              if (r.判 === '部分') {
                okR = r.新增 || 0;
                errsR.push('第 ' + 第几枚 + ' 枚文件框只挂出 ' + okR + ' 张（要 ' + refs.length + ' 张）：' +
                  '已经挂上的那几张不再重交（重交就成两张），缺的这张由参考闸点名');
                return null;
              }
              框败因 = r.为什么 || ('第 ' + 第几枚 + ' 枚框没让页面上多出一张');
              var 有几枚 = 框账.length ? (框账[框账.length - 1].有几枚 || 0) : 0;
              if (第几枚 < 1 && 第几枚 + 1 < 有几枚) return 试(第几枚 + 1);
              return 页内一张一张();
            });
          }
          return 有文件框 ? 试(0) : 页内一张一张();
        }
        /* 交之前先数一份底（含"活动元素是谁"）：交完那一份跟它对差，才说得清"报成功了、页上却没多一张"断在哪。
           焦点那一步的回话（`抢回`：退了谁、光标放没放进框）以前只留在页里没带走。 */
        var before = null;
        return call(code(focusFn)).then(function (f) { 焦 = f || null; return call(code(attachFn)); })
          .then(function (b) { before = b || null; 底 = before ? Math.max(0, 数页上(before)) : 0;
            上几张 = 底; 一眼记({ 几张: 底, 无名: before ? Math.max(0, +before.无名卡 || 0) : 0, 读: before, 等了ms: 0 }, 0, '底');
            return 交一趟(); })
          .then(function () { return 等认下(底 + okR, Math.min(贴图等.最后, 还能等()))
            .then(function (收) { return 等尺().then(function () { return 收; }); }); })
          .then(function (收) {
            var got = (收 && 收.读) || null, 页上 = 收 ? 收.几张 : -1;
            var 该有 = refs.length + 底;
            var 新增 = 页上 < 0 ? -1 : Math.max(0, 页上 - 底);
            一眼记(收, refs.length, '最后');
            pasted = { want: refs.length, ok: okR, errs: errsR.slice(0, 3), 尺寸: sizes, 字节: 字节,
              属于: (g && g.nodeName) || '',
              框里: got && got.框里, 那一排: got && got.那一排, 卡片: got && got.卡片,
              小卡: got && got.小卡, 小卡样例: got && got.小卡样例, 底: 底,
              /* 页面上真多出来几张（交完 - 交之前，img 口径）。< want = 那一页没收下这么多 */
              进去: got && before && got.框里 != null && before.框里 != null ? got.框里 - before.框里 : null,
              /* 页面上"卡挂出来了、文件名还没写上"那几张（豆包还在传）。只定因、不放行。 */
              无名卡: got ? Math.max(0, +got.无名卡 || 0) : null,
              /* 这三格一起驱动 `参考闸`：页上数到几张 / 还差几张 / 多挂几张（多挂>0 = 同一张挂了两遍，
                 上一版就是这么发生的，所以它必须一直看得见）。 */
              页上认下: 页上 < 0 ? null : 页上,
              没认下: 页上 < 0 ? null : Math.max(0, 该有 - 页上),
              多挂: 页上 < 0 ? null : Math.max(0, 页上 - 该有),
              等到ms: (收 && 收.等了ms) || 0,
              落点: got ? '活动=' + got.活动 + ' 点心=' + got.点心 + ' 框字=' + got.框字 : null,
              /* 那一页有没有收图片的 input[type=file]：accept 这一格以前截在 40 字，正好把"收不收图"截掉了 */
              文件框: got ? got.文件框 : null,
              样例: (got && got.样例) || null,
              /* 每一眼 / 每张走的哪条路 / 每一枚文件框长什么样（accept 全文、收不收图、多不多选）/ 焦点抢回 */
              每眼: 每眼, 交图: 交图, 框账: 框账, 抢回: (焦 && 焦.抢回) || null, 焦点: (焦 && 焦.焦点) || null };
            AC.webGen.lastPaste = pasted;
            /* ④（#493）粘参考图这本也按卡名留一份（全局那一份照旧写，落现场时先查这张卡自己那份） */
            记本单账('参考图', (g && g.nodeName) || '', pasted);
          }, function () {
            pasted = { want: refs.length, ok: okR, errs: errsR.slice(0, 3), 属于: (g && g.nodeName) || '',
              每眼: 每眼, 交图: 交图, 框账: 框账, 抢回: (焦 && 焦.抢回) || null };
            AC.webGen.lastPaste = pasted;
            /* ④（#493）粘参考图这本也按卡名留一份（全局那一份照旧写，落现场时先查这张卡自己那份） */
            记本单账('参考图', (g && g.nodeName) || '', pasted);
          });
      }
      /* 最后一道闸（2026-11-12 他点名"一次性弄好"）：**页面自己数够了就放行**，数不够才不发。
         拦下=早停 stage:'refs'，面板留现场+点名，他重点一次生成即可；绝不静默裸发。
         ⚠ 11-12 #473 两轮返工钉死两条：
           · 那一句里过去装着**三种不同的病**，读了两份现场还分不出该重试还是该换送法 —— 现在是一个稳定
             前缀 + 机器可读的 `因`，各配一句下一步（他定的规矩：一句错误文案里不许装两种病）。
           · 判缺只照**页面上数到的张数**（含上一单残留的底）。`pasted.ok` 现在也按页面确认来记
             （不是"主进程报成功"），所以"交了几张"和"页上有几张"再也不是两本账。
         页面整个读不到（页上认下 null）而交件那一路又没报过错 → 不冤枉拦单（寄养/没排版那一档读不到是常态）。 */
      function 参考闸() {
        if (!pasted || !pasted.want) return null;
        var 该有 = pasted.want + (+pasted.底 || 0);
        var 读不到 = pasted.页上认下 == null;
        if (!读不到 && pasted.页上认下 >= 该有) return null;
        if (读不到 && !(pasted.errs && pasted.errs.length)) return null;
        var 在传 = +pasted.无名卡 || 0;
        var 每张 = (pasted.交图 || []).map(function (t) {
          return '第' + t.第 + '张走' + t.路 + (t.路 === '文件框' ? '第' + t.框 + '枚' : '') +
            (t.判 === '没落地' ? '（' + (t.为什么 || '页上张数没动') + '）'
              : t.判 === '读不到' ? '（那一页读不到，按交出去算）'
                : t.判 === '部分' ? '（只挂出一部分，已挂上的没再重交）'
                  : t.判 === '窗口没了' ? '（这一单已经不占着窗口了）' : '');
        }).join('、');
        var 因 = 读不到 ? '页读不到' : (在传 > 0 ? '在传没传完' : '没收下');
        var 话 = 因 === '页读不到'
          ? '要 ' + pasted.want + ' 张，可这一页此刻读不到（寄养/没排版那一档），而交件那一路报过 ' +
            pasted.errs.length + ' 次失败：' + pasted.errs.join('；')
          : 因 === '在传没传完'
            ? '要 ' + pasted.want + ' 张，页上挂着 ' + 在传 + ' 张**还没起名的卡**（豆包正在传那几张），' +
              '等满 ' + pasted.等到ms + ' 毫秒还没传完 —— 图已经进去了，差的是它还没传上'
            : '要 ' + pasted.want + ' 张，页上只数到 ' + pasted.页上认下 + ' 张' +
              (在传 > 0 ? '' : '（连"还在传、没起名"那种也数不到）') +
              (每张 ? '；这一趟每张的交法：' + 每张 : '') +
              /* 每张的"为什么"有些只在失败账里（例如这一版压根没有粘贴通道），不带出来就只剩"页上没出现"这句废话 */
              (pasted.errs && pasted.errs.length ? '；失败账：' + pasted.errs.join('；') : '');
        var 下一步 = 因 === '页读不到' ? '把那一页展开（或点一下这张卡）再发 —— 页读不到时我们不敢替你按回车'
          : 因 === '在传没传完' ? '再点一次生成就行（图本身交出去了，是它没传完，我们不催它）'
          : '再点一次生成；上面每张都写了走的哪条路、为什么没落成（现场 `交图` 与 `框账` 里还有每一枚文件框的 accept 全文），把那份发我就能定哪一枚框才对';
        return { error: '参考图没上传齐（因:' + 因 + '）：' + 话 + '。这一单我没发，避免豆包没看图就回。' +
          '下一步：' + 下一步 + '。若反复出现，把现场发我。',
          stage: 'refs', 因: 因, pasted: pasted, mode: mode, settings: sett };
      }
      /* 拦完别走人（11-12 副本-副本连坐）：把本单自己写进框、又没发出去的那段字清掉再交回错误 ——
         不清的话下一张卡点「新对话」撞 `因:有字` 拒绝提交，一张失败拖一串。清台结果记进闸的账。 */
      function 闸拦收尾(z) {
        return call(code(清框Fn, 输入框配方())).then(function (c) {
          z.清台 = (c && c.ok) ? '已清' : ('没清开：' + ((c && (c.为什么 || c.剩 != null ? String(c.剩) : '')) || '没回话'));
          return z;
        }, function () { z.清台 = '没清（清框那段没回话）'; return z; });
      }
      /* 「提示词是空的」「读不到豆包窗口」那两条在 run 那一层已经拦过了；
         真到跑的时候窗口关了，call() 会拿到「没找到网页窗口」，照样是 stage=window。 */
      /* 第一件事：在豆包点「新对话」—— 一个节点一条对话（用户 2026-10-14 点名要的）。
         必须在核对设置 / 粘参考图 / 写词之前，因为换对话会把整个输入区重挂一遍。
         没点着也不拦这一单（照发），但要把"没点着"说清楚并留在核对文件里。 */
      return Promise.resolve(recMode ? null : call(code(newChatFn, { ms: g && g.newChatMs, settleMs: g && g.newChatSettle })))
        .then(function (r) {
          if (recMode) return null;      /* 回传那一趟不点新对话：点了就离开这条对话，正要找的东西还在里面 */
          chat = r || { ok: false, how: '点「新对话」那段没有回话' };
          AC.webGen.lastChat = chat;
          /* 这一单落在哪条对话，回头告诉调用方（面板把它记在卡片的 genChat 上）：
             2026-10-21 起"选中卡片就自动跳到那条对话"已经取消，这份现在只给
             右键「回传图片/回传视频」和失败现场用 —— 几张卡同时在跑，各记各的，
             所以走回调，不读 lastChat 那一份全局（那一份只留诊断用）。 */
          if (g && typeof g.onChat === 'function') { try { g.onChat(chat && chat.url || ''); } catch (e) { void e; } }
          step(chat.ok ? '先在豆包开一条新对话' : '没能在豆包点出新对话（这一单不往当前这条里发）');
        }).then(function () {
        /* 图片这一条也照视频的规矩来（用户 2026-10-20，#195）：**不进「图像生成」那个页面**，
           就在刚建好的新对话里写提示词 + 粘参考图 + 发送。面板上选的模型/比例/张数由提示词
           那句「生成图片使用 X 模型，图片比例Y，一次生成N张不同的图片」带过去
           （补这句的是 genPanel.syncTail）—— 页面上那些设置钮本来也从来没点着过。
           所以这一整段"进模式 + 核对设置"不再执行：sett / mode 留空，只作诊断字段。
           输入框在不在，下一步写词那句自己会说清楚（insertFn 找不到输入框就报
           「这一单一个字都没发出去」，照样是早停）。 */
        return null;
      }).then(function () {
        /* ⚠ 没开出新对话就**停住这一单**（用户 2026-10-21 点名：提示词和参考图必须提交在刚开的那条新对话里，
           那一页也要显示这条对话）。以前是"没点着也照发"，结果就是写进你当时正开着的那条旧对话 ——
           那张卡的图落在别人的对话里，后面回传自然捞到错的图（#213 那几条同一个因）。
           停下来只亏这一单，而且当场说清为什么；照发是把成果和别的卡搅在一起，两单都废。 */
        if (!recMode && chat && !chat.ok) {
          /* 这一段被注入闸拦住（这一单已经不占窗口了）就照它自己那句报，不许改写成"没开出新对话"：
             那句会把排查带到"豆包改了按钮"上去，而真相是窗口已经让给下一单了（审计 B8）。 */
          if (chat.stopped) { abort = chat; return abort; }
          /* ⚠ 必须写进 abort，不能只 return：外面这几节 `.then(function () {...})` 一个都不看上一节的
             回值，只认 `if (abort) return abort;` —— 光 return 的话下一节照样去写词、发送，
             这一单就还是发进了他正开着的那条旧对话（自测 2026-10-21 就是这么红的）。 */
          /* ⚠ 那一页压根不是豆包时，别把话写成"豆包没找到「新对话」按钮" —— 那是把排查带到
             豆包改版上去。真相是这一枪打到了**别人那一页**（账号管理器现在四个平台，
             挑页挑错位过一次：现场里 url = https://muse.ai/）。照实说，现场里也留着那格的址。 */
          var 页串了 = !!(chat.url && !/doubao\./i.test(String(chat.url)));
          abort = { error: (页串了
              ? '这一单我没提交：那一枪打到的是「' + chat.url + '」那一页，**不是豆包**（挑页挑错了账号）。' +
                '先在左边「账号管理器」点一下你要用的那一张豆包卡（把它的页面挂出来），再点一次发送。'
              : '没能在豆包开出新对话，这一单我没提交（免得把提示词和参考图写进你正开着的那条旧对话）：')
            + (页串了 ? '' : (chat.how || '点「新对话」那段没回话') +
               /* 认不出这一页就当场点名下一步干什么（三种病各自不同，别笼统一句"再点一次"）*/
               (chat.因 === '有字' ? '｜下一步：框里那段字是你或上一张卡留下的，**我没敢替你清** —— 你把它删掉再点一次发送'
                 : chat.因 === '在换' ? '｜下一步：那一页一直在重挂输入区（我连点两回都没定住）—— 等它不再动，再点一次发送'
                 : chat.因 === '没框' ? '｜下一步：点完「新对话」输入区没回来（我连点两回、多等到 10 秒还是没有）—— 把那扇页刷新一次（或收起再展开）再点一次发送'
                 : '')),
            stage: 'newChat', 对话: chat.url || '', 页串了: 页串了, seen: chat, mode: mode, settings: sett };
          return abort;
        }
        if (abort) return abort;
        if (quit()) return { error: '这一单已被新的一单取代或取消，已停止', stage: 'abort' };
        /* 参考图不在这里粘了：挪到"写完提示词、按回车之前"那一步（见上面 pasteRefs 那段注释 ——
           写词那一次选中整框重写，会把先粘进去的图整段换掉）。这一节只管把"没开出新对话就停"走完。 */
        return null;
      }).then(function () {
        if (abort) return abort;
        if (quit()) return { error: '这一单已被新的一单取代或取消，已停止', stage: 'abort' };
        if (!recMode) step('写入提示词');
        /* 写完 → 发送。这一步最容易撞上的坑（2026-10-14 真机）：刚点完「新对话」，豆包把输入区
           重挂了一遍 —— 写词那一刻框还在，发送这一刻它没了 / 词被抹了，于是"内容提交了但没发送"。
           所以 sendFn 报没送出去就等一拍、重新写一遍再发，最多三回；三回都不成就如实报错。 */
        function sendTries(aIn, n) {
          /* 每一回按回车之前先把参考图粘进去（重试那一路刚重写过提示词 = 上一轮的图被抹了，要补回来） */
          return pasteRefs().then(function () {
            var z = 参考闸(); if (z) return 闸拦收尾(z);   /* 没上传齐就不发（最后闸），发前把自己写的字清掉 */
            return sendTry(aIn, n);
          });
        }
        function sendTry(aIn, n) {
          /* 按下回车**之前**盖时间戳：抓包认领要拿它把"我这一单之前那条同句请求"挡在外面
             （几张卡复制同一句提示词时，光凭文字分不清请求是谁的，时刻能分清）。
             盖在调用之后就不准了 —— 豆包那条 POST 比我们确认"输入框清空"还早一点。 */
          if (!job.sentAt) job.sentAt = Date.now();
          return call(code(sendFn, { mode: 'key', want: prompt, 输入框: 输入框配方(), 发送钮: 发送钮配方() })).then(function (b) {
            if (quit()) return { error: '发送前被取消', stage: 'abort' };
            if (b && b.ok) return { a: aIn, b: b };
            /* 写词那一步要是走过「假写入」（execCommand 在那扇没有焦点的页里静默失败 → 字硬塞进 DOM，
               豆包自己的编辑器里其实是空的），那"重写一遍再按回车"重来三回也送不出去，
               白烧掉七八秒（他 2026-10-22 20:03 那份现场正是三回全废才轮到主进程）。
               当场就交给主进程代打代按（真粘贴 + 真回车）。 */
            var 假写 = !!(aIn && aIn.写 && String(aIn.写).indexOf('假写入') >= 0);
            if (n < 2 && !假写) {
              step('没送走，重写一遍再发（第 ' + (n + 2) + ' 回）');
              return new Promise(function (d) { setTimeout(d, (g && g.ms) || 600); })
                .then(function () { return call(code(insertFn, prompt, 输入框配方())); })
                .then(function (a2) {
                  if (a2 && a2.stopped) return a2;      /* 注入闸拦下来的：照那一句报，不许算成"输入框没接受" */
                  if (!a2 || a2.error || !a2.ok) {
                    return { error: (a2 && a2.error) || '豆包输入框没接受这段文字', stage: 'write', seen: a2, mode: mode, settings: sett };
                  }
                  return sendTries(a2, n + 1);
                });
            }
            /* 三回都"字还原封不动在框里" = 我们这一发肯定没出去 —— 最后一回交给主进程代打代按
               （受信粘贴 + 真回车，见 main.cjs 的 desktop:doubaoTrusted）。
               ⚠ 只在 b.gone === false 时才补这一发：字要是已经离开框、只是没在对话里认出来，
               那一单很可能早就送出去了，再粘一遍 + 回车 = 同一句提示词发两回、豆包那边扣两次。 */
            if (b && b.gone === false && api.doubaoTrusted) {
              step(假写 ? '字是硬塞进框的（假写入）：直接改用主进程代打代按'
                : '三回都没送走：改用主进程代打代按（真粘贴 + 真回车）');
              return call(code(selectBoxFn)).then(function (p) {
                if (p && p.stopped) return p;
                /* 先只写不按回车：代打是"选中整框+粘贴"，会把先粘进去的参考图整段抹掉。
                   写完补粘参考图、过最后闸，再按真回车 —— 否则这一单又是裸发（审计洞5）。 */
                return api.doubaoTrusted({ text: prompt, enter: false }).then(function (t) {
                  if (!t || !t.ok) {
                    return { error: '主进程要替你把这一单送进那一页，那一步没成：' + String((t && t.error) || '没回话'),
                      stage: 'send', seen: b, 代打: t, 选中: p, 写: (aIn && aIn.写) || null,
                      btns: (b && b.钮) || null, 框: (b && b.框) || null, mode: mode, settings: sett };
                  }
                  return pasteRefs().then(function () {
                    var z = 参考闸(); if (z) return 闸拦收尾(z);
                    return api.doubaoTrusted({ text: '', enter: true }).then(function (t2) {
                      if (!t2 || !t2.ok) {
                        return { error: '主进程代打写完字、按回车那一步没成：' + String((t2 && t2.error) || '没回话'),
                          stage: 'send', seen: b, 代打: t2, 选中: p, 写: (aIn && aIn.写) || null,
                          btns: (b && b.钮) || null, 框: (b && b.框) || null, mode: mode, settings: sett };
                      }
                      /* 按键是主进程干的，判还是在这儿判：同一份凭据，一条都不松 */
                      return call(code(sendFn, { mode: 'check', want: prompt, 输入框: 输入框配方(), 发送钮: 发送钮配方() })).then(function (c) {
                        var did = (t.did || '') + '+' + (t2.did || '');
                        if (c && c.ok) {
                          c.how = (did || '主进程代打代按') + '；' + (c.how || '');
                          return { a: aIn, b: c, 代打: did };
                        }
                        return { error: '主进程代打代按（' + did + '）之后那段字还在框里 —— 这一单没送出去',
                          stage: 'send', seen: c || b, 代打: did, 选中: p, 写: (aIn && aIn.写) || null,
                          btns: ((c && c.钮) || (b && b.钮)) || null, 框: ((c && c.框) || (b && b.框)) || null,
                          mode: mode, settings: sett };
                      });
                    });
                  });
                });
              });
            }
            /* ④（#502）：这一句里原来装着两种病 —— 现场明明 `gone=true / 里剩0字`（字已经离开框了），
               文案却说「输入框没清空」，于是一轮一轮都往"字没送进去"那头上查（10-29 两份、11-16 这一份
               全是这个形状）。现在按凭据分两档，各说各的：
                 · `gone=false`（字还原封不动在框里）→ 照旧那句「输入框没清空」，既有判据钉的就是这一档；
                 · `gone=true` 而两条凭据都不认（页面上认不出那段词、地址也没换成这条对话的真号）→
                   照实说"字离开框了，但这两条凭据都没认到"。 */
            /* ②（#502）：门牌在**失败这一趟**也要记一次 —— 但只在"号跃迁"这一种跃迁成立时记。
               原来只有成功分支（下面那句 noteChat）才记，于是这一族卡上 `genChat` 是空的
               （三份现场里 `对话=null`），按 W 和右键「回传图片（去这条对话取）」两条退路一起断。
               ⚠ 不放宽到"页面上有号就记"：提交前那一页本来就停在某条对话上时，那枚号是**上一页的**，
                 记下来就是 #492 那一族（回传取到别人那条对话的图）。noteChat 那四道闸一条不松。 */
            if (b && b.号跃迁 && b.url) noteChat(b.url);
            return { error: (b && b.error) || (b && b.gone
                ? '字已经从输入框里出去了，但页面上认不出那段词、地址也没换成这条对话的真号 —— 先照没送出去处理'
                : '按了发送，豆包那个输入框没清空（这一单可能没送出去）'),
              stage: 'send', seen: b, 写: (aIn && aIn.写) || null, 焦点: (b && b.焦点) || null,
              btns: (b && b.钮) || null, 框: (b && b.框) || null,
              送出去的凭据: b ? { gone: b.gone, onPage: b.onPage, 号跃迁: !!b.号跃迁,
                词头: b.词头 || null, 提交前: b.提交前 || null, 提交后号: b.提交后号 || null } : null,
              mode: mode, settings: sett };
          });
        }
        return (recMode ? Promise.resolve({ ok: true, got: prompt.length, want: prompt.length, text: prompt })
                        : call(code(insertFn, prompt, 输入框配方()))).then(function (a) {
          if (a.stopped) return a;        /* 注入闸拦下来的：窗口已经不是这一单的了，别算成"输入框没接受这段文字" */
          if (a.error) return { error: a.error + loggedOutHint(a), stage: 'write', seen: a, mode: mode, settings: sett };
          if (!a.ok) return { error: '豆包输入框没接受这段文字（写进去 ' + a.got + '/' + a.want + ' 字）' +
            loggedOutHint(a), stage: 'write', seen: a, mode: mode, settings: sett };
          if (!recMode) step('发送');
          return (recMode ? Promise.resolve({ a: a, b: { ok: true, url: job.url, how: '回传：没重写没重发' } })
                          : sendTries(a, 0)).then(function (res) {
            if (res.error) return res;
            var a2 = res.a, b = res.b;
            /* ①（#502）权威那一道：页里那份内联判据只决定"还要不要再点那颗钮"，成不成在这里
               拿模块级 `送出去了` 再量一次。两边不一致就照没送出去报，并把这一格写进现场 ——
               内联那份是照这一份抄的（注入片段不许引用模块级 helper），抄歪了必须看得见。
               ⚠ 只在页里真的交回这两格布尔时才量：自测里那批假桥只交回 `{ok, url}`（有的连 gone 都没有），
                 拿缺了数的去判会把八条历史用例一起判成红 —— 那不是治病的红，是量具坏了。 */
            if (!recMode && b && typeof b.gone === 'boolean' && typeof b.onPage === 'boolean' &&
                送出去了(b.gone, b.onPage, b.提交前, b.url) !== true) {
              return { error: '页里报"送出去了"，可这一把尺量不出来（gone=' + b.gone + ' onPage=' + b.onPage +
                ' 号跃迁=' + !!b.号跃迁 + '）—— 先照没送出去处理', stage: 'send', seen: b,
                写: (a2 && a2.写) || null, mode: mode, settings: sett,
                送出去的凭据: { gone: b.gone, onPage: b.onPage, 号跃迁: !!b.号跃迁, 词头: b.词头 || null,
                  提交前: b.提交前 || null, 提交后号: b.提交后号 || null } };
            }
            noteChat(b && b.url);  /* 送出去了：这条对话的地址这时候才带 id，先记下来（生成中也要能跟过去） */
            /* ⚠ 发送完这几秒是**唯一一次白拿真号**的机会：这一页就停在刚发出去的那条对话上，
               豆包常在这两三秒里就把地址栏上的临时号 `local_xxx` 换成服务器真号 —— 读到就直接记到卡上。
               **探三眼（0 / 0.5 / 1.5 秒），拿不到就算了**：
               · 上一版只排两眼（0/0.5 秒）→ 他 00:51 那份里「沈砚-疯乞丐」卡上捏的还是
                 `local_1516016101641018`：手里没真号，`clickById`（点侧栏那条链到这个号的）和
                 `huntById`（只滚只读链接）这两条新路**等于没钥匙**，只能退回认标题，而豆包给对话起的是
                 AI 摘要名（跟卡名只有两三个字相同）→ 一整批认不上。他 2026-11-04 点头加第三眼。
               · 更早那一版排 5 眼跨 2.5 秒，同一份现场里 `发送`@1167ms、`等待豆包出图`@3142ms，
                 豆包压根没在 2.5 秒内换号 → 整单白等两秒。所以**只到 1.5 秒为止**，每张卡最多多占约 1 秒
                 那扇唯一窗口；换号也可能发生在出图之后，那一趟由 `轮跳`/抓包里的 `真门牌` 补记（见上面 m.真门牌 那段），不在这里死等。
               ⚠ 这一眼仍然必须**等**、不许丢在后面异步做：只有现在还攥着窗口，读到的地址才是我们这条；
                 `handOver()` 之后那一页归下一单，那时候读到的真号是**别人那条对话**的，写进这张卡就串号。 */
            /* 编组里多给第四眼（3 秒）：他 2026-11-04 02:29 那批 20 张，卡上到超时还捏着
               `local_2545612951391731` —— 豆包换号就晚于 1.5 秒，而**没有真号 = 三条凭据断两条**（地址比不上、
               只能认字面），一断就是整批不回传。单个节点不许多等（那一秒他眼前看得见，且只有一张卡）。 */
            var 探 = isBatch ? [0, 500, 1500, 3000] : [0, 500, 1500], 第 = 0, 起 = Date.now();
            function 等真号() {
              if (第 >= 探.length) return Promise.resolve('');
              return new Promise(function (d) { setTimeout(d, Math.max(0, 探[第++] - (Date.now() - 起))); })
                .then(function () { return call(code(chatIdFn, {}), 1200); })
                .then(function (r) {
                  if (r && r.stage === 'abort') return '';    /* 窗口被收回了：别再占着这一页 */
                  var u = String((r && r.href) || '');
                  return navSafe(u) ? u : 等真号();
                });
            }
            /* ⚠ 这一闸的判据是**卡片手里有没有真门牌**，不是"发送那一眼回的是不是 local_ 号"：
               上一版只在 `发的号` 是 local_ 时才探 —— 豆包那条新建对话地址上压根没写 `/chat/<号>`
               （正则直接不匹配，`发的号` 是 null）时就一眼都不探，卡片从此攥着一个**过期号**跑到底，
               后面每一片都拿它对地址 → 越对越不上。用户 2026-10-30 那份"回传的不是这条对话的图"里有这一半原因。
               `有地址` 那一半：发送那一步连地址都没带回、这一单又没记过号时没东西可升级，别白探两眼。 */
            var 有地址 = !!(b && b.url) || !!job.url;
            return (recMode || !有地址 || navSafe(job.url)
              ? Promise.resolve('') : 等真号()).then(function (真地址) {
              if (真地址) noteChat(真地址);
            step(recMode ? '回传：去它自己那条对话把成果取回来'
              : wantText ? '等豆包回那段提示词（它在写，可能要几十秒）'
              : '等待豆包出' + (wantVideo ? '视频（可能要几分钟，别关窗口）' : '图'));
            /* 视频：先过一遍「确认生成」（手动那一档会在里面 handOver 并一片一片等他点）；
               图片：立刻 handOver —— 提示词已经在豆包里了，窗口还给下一单，这一单改成一轮一轮回来看。
               回传那一趟不问确认（这一单早就过了确认那一步，再问一遍等于替他重答一次）。 */
            return (wantVideo && !recMode ? confirmStep() : Promise.resolve(null)).then(function () {
              handOver();
              return waitRot(wantVideo);
            }).then(function (c) {
              /* 哪一步断的就报哪一步（jump=换不回这条对话 / turn=这一片卡住了 / inject=注入没回话），
                 不许一律改写成 stage=wait —— 那正好把"豆包没出图"和"我看不到那条对话"混成同一种病 */
              if (c.error) return { error: c.error, stage: c.stage || 'wait', mode: mode, settings: sett,
                seen: c.seen, 证据: c.证据 || null, 靠: c.靠 || null, 对话: job.url || '',
                /* ⚠ 深层产出的诊断字段必须在这一层**一个个抄过去**，漏一个就等于没写（今天已经栽在
                   抓包 / 跳转 / 注入 上三次：现场文件里全是空的，什么也定位不了） */
                抓包: c.抓包 || null, 跳转: c.跳转 || null, 注入: c.注入 || null,
                门牌对不上: c.门牌对不上 || null, 页面: c.页面 || c.url || '',
                /* C（#504）：豆包那句原话 + "认到在第几片 / 复核在第几片"必须在这一层**抄过去** ——
                   这一层是出了名的"漏抄等于没写"（今天已经栽在 抓包/跳转/注入 上三次，注释就在上面）。
                   那两格片数是 C 那条"先复核再停"的唯一自证：只看到 stage=failed 看不出它是当场掐的还是复核过才掐的。 */
                那句: c.那句 || null, 认到在第几片: c.认到在第几片 == null ? null : c.认到在第几片,
                复核在第几片: c.复核在第几片 == null ? null : c.复核在第几片,
                收到: c.收到 || null, apiSeen: apiSeen, confirm: confirmed, 轮跳: rot, pasted: pasted,
                /* 文本那一单：不管这一腿断在哪一片（预算用完 / 窗口没了 / 注入没回音），
                   最后那一眼认到了什么都要跟着现场走 —— 他 00:52 那份就是断了才什么线索都没有 */
                读回答: c.读回答 || (wantText && lastText
                  ? { 哪一步: lastText.hit, 我方: lastText.我方, 答案块: lastText.答案块,
                    字数: lastText.字数, 停在: lastText.url || '', 为什么认不到: lastText.诊断 || null, 分界: lastText.分界 || null } : null),
                chat: chat, waited: c.waited == null ? null : c.waited };
              /* 文本那一单（#295 用法二走豆包）：那段字读回来了就到此为止 ——
                 不存媒体库、不比张数、不挑水印（那几段全是给图/视频写的，套在一段字上只会说错话）。
                 字交回面板，由面板写进这张文本卡（见 genPanel 里 res.kind === 'text' 那一支）。 */
              if (wantText) {
                if (!c.text) {
                  return { error: '没读到豆包那段回答（页面上认不出哪一块是回答）', stage: 'wait',
                    读回答: { 哪一步: c.hit, 我方: c.我方, 答案块: c.答案块, 字数: c.字数, 停在: c.url || '',
                      分界: c.分界 || null },
                    mode: mode, settings: sett, apiSeen: apiSeen, 轮跳: rot, pasted: pasted, chat: chat };
                }
                noteChat(c.url);
                /* ⚠ 只记"门牌与页面这一刻对得上"的那一个号（见 可记号 那段）—— 记错了就是把别人那条对话永久挡在名单外 */
                var t记 = 可记号(job.url, c.url);
                if (t记) 记已回(t记);
                return { ok: true, kind: 'text', text: c.text, 字数: c.字数, waited: c.waited, hit: c.hit,
                  mode: mode, settings: sett, apiSeen: apiSeen, confirm: confirmed, 轮跳: rot,
                  pasted: pasted, chat: chat, 分界: c.分界 || null,
                  抓包: (c && c.抓包) || null,
                  交卷前扫了几片: (c && c.交卷前扫了几片) == null ? null : c.交卷前扫了几片,
                  读回答: { 我方: c.我方, 答案块: c.答案块, 分界: c.分界 || null } };
              }
              noteChat(c && c.url);   /* 再补一次：发送那一刻地址可能还没写上 id */
              var kindWord = wantVideo ? '视频' : '图片';
              var items = (c.imgs && c.imgs.length) ? c.imgs.slice()
                : (c.srcs || []).map(function (u) { return { url: u, shown: u, alts: [u], w: 0, h: 0, media: 'image' }; });
              /* 先收抓包再判断有没有结果：视频在页面上往往只是 blob: 源，
                 真正能播的地址在接口返回里；DOM 空手而归时接口可能就是唯一的来源 */
              /* 抓包缓冲是**这个账号那一格**（同一账号的别的单也在里面）→ 只 peek，不收 */
              return capPeek(job).then(function (p) {
                apiSeen = p.seen;
                var reqs = p.reqs || [];
                var byKey = apiUrls(reqs);
                items.forEach(function (one) {
                  var extra = byKey[assetKey(one.url)] || [];
                  one.api = extra;
                  if (extra.length && one.media !== 'video') one.url = pickOf(extra.concat(one.alts));
                });
                /* 参考图回显别当候选（页面那条路）：不像产物、真像素又跟刚粘出去的某张一样 → 丢掉；
                   全丢光 = 这一片空手，接着等真正的产物。 */
                if (!wantVideo) {
                  /* 参考图回显别当候选（页面那条路）：判据同一份（AC.回显判据）——这一路候选还没下载、
                     没有字节可比，尺寸撞上先剔，下载后的最终把关在面板那道（那边量得到真字节）。 */
                  var 尺页 = (pasted && pasted.尺寸) || [];
                  items = items.filter(function (one) { return !AC.回显判据(one, 尺页, []); });
                }
                var picked = items.filter(function (one) {
                  return one.media === (wantVideo ? 'video' : 'image') && !(wantVideo && one.blob);
                });
                if (!picked.length && !wantVideo && !(c.srcs || []).length) return null;
                if (!picked.length && wantVideo && (byKey.__video || []).length) {
                  picked = byKey.__video;
                  step('用接口返回的视频地址');
                }
                if (!picked.length && wantVideo) {
                  /* 页面里只有 blob: 源、接口也没给直链 —— 那就从页面内部把视频读出来 */
                  var blobs = items.filter(function (one) { return one.media === 'video' && one.blob; });
                  if (blobs.length) { picked = blobs; step('从豆包页面里读回视频数据'); }
                }
                if (!picked.length) {
                  var st = c.stats || {};
                  return { error: '等了 ' + Math.round(c.waited / 1000) + ' 秒：' +
                    (c.busy ? '豆包那边还在生成中，还没出结果' : '页面和接口返回里都没有可用的' + kindWord + '地址') +
                    '（页面 img ' + (st.img || 0) + ' / video ' + (st.video || 0) + '）',
                    /* ⚠ #499 乙：这一处以前**只带 seen、不带 轮跳/抓包** —— 于是现场里那两格是 null，
                       "门牌有没有被兄弟卡占着、抓包认上几条、跳过几次没换成"这些全都看不到
                       （他 11-14 那份「画面10-副本-副本」就是这么变成"只能靠猜"的）。
                       同一函数里预算用完那一处（见上面 5834 那段）是带的，**只有这一路漏了**。
                       ⚠⚠ `lastCap` / `n` 住在 `waitRot` 那层闭包里，在这儿直接提它们是 **ReferenceError**
                       （6679 那段注释记过一次：整条回传 then 链当场炸掉、面板只剩"生成失败：未知错误"，
                       自测四条同时红）—— 所以只能取 `c` 上 waitRot 交卷时抄好的那两份。 */
                    stage: 'wait', seen: c, btns: a2.btns, mode: mode, settings: sett, apiSeen: apiSeen,
                    轮跳: rot, 抓包: c.抓包 || null, 交卷前扫了几片: c.交卷前扫了几片 == null ? null : c.交卷前扫了几片,
                    手里要的号: String(job.url || ''),
                    kind: wantVideo ? 'video' : 'image' };
                }
                if (!wantVideo) {
                  /* 先按**真像素**过一遍：页面上那些已经解码完、却够不上成果那一档的（对话封面 320×320 那种）
                     在这里就剔掉，别把它当"这一单出好了"交回去。抓包那条来的没有宽高（w/h=0 = 不知道），不剔，
                     交给下面 grab 下载完再验一次真像素。 */
                  var big = picked.filter(function (one) {
                    return !(one.w > 0 && one.h > 0) || Math.max(one.w, one.h) >= 最小边();
                  });
                  if (big.length) picked = big;
                  /* 只挑"有证据是结果"的那几张：地址在豆包自己的接口返回里出现过，
                     或者地址落在豆包的生成产物命名空间里（rc_gen_image）。
                     刚粘进输入框的参考图发出去后也会作为消息里的图片挂出来，两条都不满足 ——
                     不筛就会把用户自己那张图当成果写回节点。 */
                  var sure = picked.filter(function (one) {
                    return (one.api && one.api.length) || one.gen;
                  });
                  if (sure.length) picked = sure;
                  else {
                    /* 一张都不像产物（2026-10-21 那次就是靠这条兜底把图标存进卡片的）：候选清单原样落盘。
                       留着它是因为"宁可失败也不存错图"要看清到底是哪一条判据没认上，猜是猜不出来的。
                       ⚠ 这一段只能用**这一层**有的变量：`lastCap` 住在 waitRot 那层闭包里，在这儿提它是 ReferenceError
                         —— 整条回传的 then 链当场炸掉，面板只能报「生成失败：未知错误」（自测四条当场红，就是这么来的）。 */
                    AC.dumpDiag('豆包回传挑址现场.json', {
                      at: new Date().toISOString(), 提示词: String(prompt || '').slice(0, 60),
                      对话: job.url || '', 接口看到过几条: apiSeen, 面板要几张: want,
                      页内地址几张: (c.stats && c.stats.页内地址) || 0,
                      候选: picked.slice(0, 12).map(function (one) {
                        return { url: String(one.url || '').slice(0, 150), w: one.w || 0, h: one.h || 0,
                          gen: !!one.gen, 接口来的: (one.api || []).length, ready: !!one.ready, why: one.why || '' };
                      })
                    });
                    /* ⚠ 这里**不能**再把那几张存进卡片（旧写法存了，所以他 2026-10-22 20:59 那份
                       节点上多出来的是**刚发出去的参考图**，不是豆包生成的那一张）：
                       认不出产物就照实说，并留下候选清单 —— 空着比错着好（#213-2 那一整类都是"存了不该存的"）。 */
                    return { error: '豆包这一页上没认出哪张是这一单的产物：挂着 ' + picked.length +
                        ' 张新图，地址都不像豆包的生成产物（那种"页内地址"的图 ' + ((c.stats && c.stats.页内地址) || 0) +
                        ' 张，通常就是你刚发出去的参考图）。这一单我没往卡片里存 —— 把「豆包回传挑址现场.json」发我看一眼就能定判据。',
                      stage: 'pick', seen: c, 候选: picked.slice(0, 4).map(function (o) { return String(o.url || '').slice(0, 90); }),
                      mode: mode, settings: sett, 抓包: null, 对话: job.url || '', pasted: pasted, chat: chat };
                  }
                  /* ⚠ 刚发出去的那张**参考图**也在候选里，而且 DOM 顺序排在产物**前面**
                     （他 2026-10-22 21:29 那两份：面板要 1 张，取走的是 1079×892 那张参考图，
                     2048×2048 的产物反倒成了"多出来的一张"被丢掉）。两道一起上：
                     ① 尺寸跟刚粘出去的参考图对得上的先剔掉（主进程粘图那一步量到过它的真像素）；
                     ② 剩下的把"地址落在豆包产物命名空间（rc_gen_image）"的排到前面 —— 页面顺序不可信。
                     两道都不许把候选剔空：剔空了就照原样留着，宁可退回老行为也别变成"没回传"。 */
                  var refWH = {};
                  ((pasted && pasted.尺寸) || []).forEach(function (k) { if (k) refWH[k] = 1; });
                  var noRef = picked.filter(function (one) { return !refWH[(one.w || 0) + 'x' + (one.h || 0)]; });
                  if (noRef.length) picked = noRef;
                  picked = picked.slice().sort(function (a, b) { return (b.gen ? 1 : 0) - (a.gen ? 1 : 0); });
                }
                /* ⚠ 这句名字里以前只印**候选条数**，害我把 75.9 秒读成"下载了三张"（其实面板只要 1 张、
                   只下了 1 张）：现在把"真要下几张 / 手里有几版候选"都写出来。 */
                step('取回 ' + (wantVideo ? picked.length : Math.min(want, picked.length)) + ' 个' + kindWord +
                  '（候选 ' + picked.length + ' 版）');
                /* 每一版下载那本账是谁留下的（同上：全局共用一份，编组时会串到别张卡身上） */
                AC.webGen.lastGrabFor = (g && g.nodeName) || '';
                /* ④（#493）：同一份再按卡名存一份。全局那一本照旧写（谁后收工盖谁的规矩没动），
                   落现场的那一步先查这张卡自己这一份，查不到才退回 `AC.账署名` 那句"那是别张卡的账"。
                   这里存的是**同一个数组引用**：后面每一版下载都往里 push，这一份跟着长，
                   所以这张卡交卷时看见的就是它自己下的那几版。 */
                记本单账('每版下载', (g && g.nodeName) || '', AC.webGen.lastGrab);
                /* 靠兜底判据才交回来的（像素一直读不到）就把现场静默写盘：
                   图能回来但慢，说明我"出好了"的判据在真机上不成立，只有这份数据能告诉我为啥 */
                if (!wantVideo && c.hit === 'slow') {
                  AC.dumpDiag('豆包图片回传慢现场.json', {
                    at: new Date().toISOString(), hit: c.hit, waited: c.waited, firstMs: c.firstMs,
                    '面板要几张': want, '页面挂出来几张': (c.imgs || []).length,
                    imgs: (c.imgs || []).slice(0, 12).map(function (one) {
                      return { url: String(one.url || '').slice(0, 160), ready: !!one.ready,
                        gen: !!one.gen, why: one.why || '', w: one.w, h: one.h };
                    })
                  });
                }
                if (wantVideo) {
                  /* 只排序、只挑服务端已经给我的地址，一个参数都不动 */
                  picked.forEach(function (one) {
                    var sel = pickVideoUrl([one.url, one.shown].concat(one.alts || []));
                    one.url = sel.url || one.url;
                    one.clean = sel.hasClean;
                    one.wmUnknown = !sel.urls.length;
                  });
                  picked.sort(function (a, b) { return (b.clean ? 1 : 0) - (a.clean ? 1 : 0); });
                  AC.webGen.lastWm = {
                    at: new Date().toISOString(), 属于: (g && g.nodeName) || '', videos: picked.length,
                    clean: picked.filter(function (o) { return o.clean; }).length,
                    unknown: picked.filter(function (o) { return o.wmUnknown; }).length,
                    tags: picked.map(function (o) { return wmInfo(o.url).lr || '（无 lr 参数）'; })
                  };
                  /* ④（#493）按卡名也存一份（同一对象引用，后面那句 `hint` 跟着一起看得见） */
                  记本单账('水印体检', (g && g.nodeName) || '', AC.webGen.lastWm);
                  /* 发不发达干净档由豆包那个合规开关决定，不是我们抓不到 —— 直接说清 */
                  if (!AC.webGen.lastWm.clean) {
                    AC.webGen.lastWm.hint = '豆包当前是「有水印」档位：在豆包 设置 → AI 生成水印管理 → 生成的图片、视频 里选「无水印」，重新生成一次即可拿到不带标的地址';
                  }
                } else {
                  /* 图片也做一次水印体检。为什么要写这一份：他关掉了豆包的水印设置，但**已经生成好的那一张**
                     服务端给的可能还是带标识那一版 —— 我们只在豆包给的几版里挑，绝不改地址上那串签名参数。
                     全是带标档时把这句话留在现场里，别让他以为是我们把水印弄上去的。 */
                  AC.webGen.lastWm = {
                    at: new Date().toISOString(), kind: 'image', 属于: (g && g.nodeName) || '', images: picked.length,
                    clean: picked.filter(function (o) { return wmInfo(o.url).clean; }).length,
                    tags: picked.map(function (o) { return wmInfo(o.url).lr || '（无 lr 参数）'; })
                  };
                  /* ④（#493）按卡名也存一份（同一对象引用，后面那句 `hint` 跟着一起看得见） */
                  记本单账('水印体检', (g && g.nodeName) || '', AC.webGen.lastWm);
                  if (picked.length && !AC.webGen.lastWm.clean) {
                    AC.webGen.lastWm.hint = '豆包这条只给了带标识那一版：在豆包 设置 → AI 生成水印管理 里选「无水印」之后**重新生成一次**才有不带标的地址（已经出好的那一张改不了，我们不动它的签名参数）';
                  }
                }
                function saveOne(one) {
                  /* 交卷前 `量一档` 已经把这张量过尺寸闸、顺手存进媒体库了 —— **直接用那一份，别再下一遍**
                    （他 2026-11-04 那份里"取回 3 个图片"那一段 75.9 秒就是一次 5.6 MB 的下载，重下一遍等于翻倍） */
                  if (one.已存) return Promise.resolve({ src: one.已存, temp: !!one.temp, video: false,
                    w: one.w || 0, h: one.h || 0, size: one.size || 0, gen: !!one.gen });
                  var isVid = one.media === 'video' || /\.(mp4|mov|webm|m3u8)(\?|$)/i.test(one.url);
                  /* 图片到这儿一定带着能下载的地址：`blob:` / `data:` 那种页内地址在扫描那一步就不算候选
                     （见 pollFn 里"blob: 绝不当产物"那条 —— 他 2026-10-22 20:59 那份被写进卡片的参考图就是它） */
                  if (!isVid) return grab([one.url, one.shown].concat(one.alts || [])).then(function (r) {
                    /* "这条地址在产物命名空间里"的标记必须活过下载 —— 落卡那道尺寸闸只认它
                       （11-12 616：真产物跟参考图同尺寸，gen 在这一步丢了 → 被当回显误杀，卡空着） */
                    if (r) r.gen = !!one.gen;
                    return r;
                  });
                  if (one.blob || /^blob:/i.test(one.url)) {
                    return call(code(pullFn, one.shown)).then(function (r) {
                      if (r && r.src) return { src: r.src, temp: false, video: true };
                      return { error: (r && r.error) || '视频读不回来', stage: 'fetch' };
                    });
                  }
                  return saveVideo(one.nwUrl || one.url);
                }
                function saveList(list) { return Promise.all(list.map(saveOne)); }
                var okSrcs = function (all) { return all.filter(function (r) { return r && r.src; }); };
                function collect(all, skipped) {
                  var srcs = okSrcs(all);
                  if (!srcs.length) {
                    var bad = all.filter(function (r) { return r && r.error; })[0];
                    return { error: (bad && bad.error) || (kindWord + '抓回来是空的'), stage: 'fetch', seen: c, mode: mode, settings: sett };
                  }
                  /* 正常那一趟按面板要的张数从头取；手工回传那一趟：
                     那句提示词在这页上**定位到了**（锚顶>0）→ 上面那一张都不算这一单的，从头取 want 张；
                     定位不到（豆包把早先的消息卸载了）→ 只能按"排在最后面的最新"取一张，取多了就是把上一轮的写进这张卡 */
                  var anchored = recMode && !!(c.stats && c.stats.锚顶 > 0);
                  var keep = (recMode && !anchored) ? srcs.slice(-1) : srcs.slice(0, want);
                  var extra = srcs.length - keep.length + skipped;
                  /* 每一张到底存成了什么（本地 acmedia / 还是没存下来的临时外链 / 存的时候报了什么错）
                     —— 节点是空的还是图是坏的，只有这份能分清 */
                  var saved = all.map(function (r) {
                    return { src: String((r && r.src) || '').slice(0, 150), temp: !!(r && r.temp),
                      video: !!(r && r.video), size: (r && r.size) || 0, type: (r && r.type) || '',
                      /* 落进卡片那张的**真像素**：以后他再报"回传的不是生成的图"，这份一眼就能看出
                         存进去的是不是一张图标（他 2026-10-21 那份现场里只有地址，像素全靠我猜） */
                      w: (r && r.w) || 0, h: (r && r.h) || 0,
                      error: (r && r.error) || '' };
                  });
                  AC.webGen.last = { at: new Date().toISOString(), 新对话: chat, typed: a2.text, how: b.how, kind: wantVideo ? 'video' : 'image', imgs: items, got: keep.length, dropped: extra, 存回来的: saved,
                    /* ⚠ 这几张是**从哪一条对话**取回来的，一份现场里必须看得见（用户 2026-10-30 报"回传的不是这条对话的图"，
                       旧现场里只有卡片记的号，没有"取那一眼页面实际停在哪"，所以我永远只能猜）。
                       两者不一样 = 这一单中途挪过页，那这批东西就不是这一单的。 */
                    取回时页面: String((c && c.url) || ''), 取回时门牌: chatCid((c && c.url) || ''),
                    手里门牌: chatCid(job.url), 号对上了: !chatCid(job.url) || chatCid(job.url) === chatCid((c && c.url) || '') };
                  /* 这一单交卷了 = 这条对话**已经回传完**：记进名单，往后别的卡在轮这一页时，
                     照标题点 / 照链接换 / 一条条点开那几手都不许再进去重看它（他 2026-11-04：
                     「已经成功回传的，不用再次滚动到对话页面进行识别回传」）。
                     ⚠ 但只记**门牌与交卷那一刻页面上的号相等**的那一个（`可记号`）：
                     手里是临时号时页面可能开着别的那条，把它的号记进名单 = 那条对话真正的主人以后永远被挡在门外
                     （02:29 那份 20 张全没回传里就有这一形状：`跳开了 40 条已回传` + 我们要那条挂在 `侧栏里有` 上）。 */
                  var u记 = 可记号(job.url, (c && c.url) || '');
                  if (u记) 记已回(u记);
                  return {
                    ok: true, srcs: keep, extra: extra, apiSeen: apiSeen, saved: saved,
                    countWant: want, settings: sett, pasted: pasted, chat: chat, confirm: confirmed,
                    轮跳: rot,
                    /* ⚠ 这一层是**新拼的对象**，不是 `c` 本身：waitRot 交卷时挂上的那两栏（抓包这一路的账、
                       交卷前扫了几片）不抄过来就当场丢掉 —— 自测 02:19 那份红就是这么露出来的
                       （`扫了几片=undefined`），而这两栏正是"这 60 秒是没挂上抓包还是没认领上"唯一的答案 */
                    抓包: (c && c.抓包) || null,
                    交卷前扫了几片: (c && c.交卷前扫了几片) == null ? null : c.交卷前扫了几片,
                    kind: wantVideo ? 'video' : 'image', waited: c.waited, firstMs: c.firstMs, hit: c.hit,
                    usage: { generated_images: keep.length },
                    urls: srcs.map(function (s) { return s.src; }), how: b.how, typed: a2.text
                  };
                }
                function saveAll() {
                  /* 图片只下载面板要的那几张：Promise.all 等的是最慢的一张，
                     多抓几张候选就等于把回传时间拖长几张。头几张抓失败了再补抓剩下的。 */
                  var need = wantVideo ? picked : picked.slice(0, want);
                  var rest = wantVideo ? [] : picked.slice(need.length);
                  return saveList(need).then(function (all) {
                    if (rest.length && okSrcs(all).length < want) {
                      return saveList(rest).then(function (more) { return collect(all.concat(more), 0); });
                    }
                    return collect(all, rest.length);
                  });
                }
                /* 只有服务端清一色给了带标档，才补这一枪走豆包自己的无水印出口 */
                if (wantVideo && AC.webGen.lastWm && !AC.webGen.lastWm.clean) {
                  step('向豆包要无水印版本');
                  /* 这一段要在页面里点几下心钮（还会跳去水印管理那一页）：是**会动页面**的动作，
                     所以重新领一片窗口，不能一边切着别的单一边点（别的单会被它跳到没影的页面上）。 */
                  return turn(subQ, job, function () { return tryNoWatermark(picked, reqs, call); }).then(function (r) {
                    if (r && r.cleanCount) {
                      picked.forEach(function (o) { if (o.nwUrl) o.clean = true; });
                      AC.webGen.lastWm.clean = picked.filter(function (o) { return !!o.nwUrl; }).length;
                      AC.webGen.lastWm.source = '豆包 get_without_watermark';
                    }
                    return saveAll();
                  });
                }
                return saveAll();
              });
            });
            });   /* 等真号 那一层：读到真号（或探完那三眼 0/0.5/1.5 秒）才往下面走 */
          });
        });
      }).then(finish, finish);
    }
  };
})(window.AC = window.AC || {});
