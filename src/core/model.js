((AC) => {
  'use strict';

  const NOTE_COLORS = ['#f2c94c', '#f2994a', '#eb6f92', '#6fcf97', '#56ccf2', '#bb87fc', '#d6d9e0'];

  /* 文本卡片的宽度 = 图片节点那一档（480），高度按原来那块（618×362）等比例跟着缩 → 281
     （用户 2026-10-17 最后定的：「等比例缩小到图片节点框的宽度一样」）。
     中间走过两块：先照截图量成 560×724，再"缩一半"成 280×362，又按提示词框那 42 字宽定成 618×362。 */
  const TEXT_CARD_W = 480;
  const TEXT_CARD_H = 281;
  /* 卡片里最多露 18 行（用户 2026-10-17）：再多不涨框，改成框内滚动。
     18 行 = 上内缩 44 + 18 × 13px × 1.4 + 下内缩 18 ≈ 390，比默认那块（281）高，
     所以新建是 281，字越写越长，最长到 390 就开始在框里滚。 */
  const TEXT_CARD_LINES = 18;

  /* 下列尺寸按参考截图换算：参考节点 813×461，本处默认 480 宽，比例 0.59 */
  const DEFAULTS = {
    note: { w: 260, h: 180, background: NOTE_COLORS[0], color: '#1b1b1f', fontSize: 20, padding: 18, radius: 12, lineHeight: 1.5, align: 'left', text: '' },
    /* 宽 = 图片节点那一档（480），高 = 那块 618×362 等比例缩过来（281）。
       字写多了往下长（最长到 18 行那一档）、写少了不往回缩（见 renderer.autoHeight）。 */
    text: { w: TEXT_CARD_W, h: TEXT_CARD_H, background: '#262626', color: '#fafafa', fontSize: 13, padding: 18, radius: 14, lineHeight: 1.4, align: 'left', text: '' },
    image: { w: 480, h: 270, background: '#262626', color: '#fafafa', fontSize: 15, padding: 0, radius: 14, lineHeight: 1.4, align: 'center', text: '', src: '', fit: 'cover', hint: '尝试上传或生成图片', uploadText: '上传图片' },
    video: { w: 480, h: 270, background: '#262626', color: '#fafafa', fontSize: 15, padding: 0, radius: 14, lineHeight: 1.4, align: 'center', text: '', src: '', fit: 'contain', hint: '尝试上传或生成视频', uploadText: '上传视频' },
    /* 编组框：圆角是卡片那一档的两倍多（截图量的 ≈26 屏幕像素，按世界像素存所以整张框跟着缩放）。
       底色照用户 2026-10-19 点名的（66,66,66）= #424242。还是写成半透明白而不是实色：
       画布那层点阵格要透过框照样看得见。α 是**量出来的**不是算出来的：8 位合成会吃掉零头，
       .23 落在 #0a0a0a 上取样子正好读出 66（.229 差一档出 65、.234 就成 67 了）。
       这一档他今天连着改（.27=77 → .196=58 → 现在 .23=66），改过的旧值都列在下面还愿。 */
    frame: { w: 900, h: 620, background: 'rgba(255,255,255,.23)', color: '#737373', fontSize: 12, padding: 0, radius: 20, lineHeight: 1.4, align: 'left', text: '' }
  };

  const TYPE_NAMES = { note: '便签', text: '文本', image: '图片', video: '视频', frame: '编组' };

  /** 编组框底色改过的几档旧默认。框的颜色没有任何界面能调，所以停在老值上的（老工程、老备份）
      开进来一律归到当前这一档 —— 这一换盖不掉他亲手选过的东西，因为根本没有"亲手选"这条路。 */
  const FRAME_FILLS_OLD = ['rgba(255,255,255,.27)', 'rgba(255,255,255,.196)'];

  /* 编组框四周让出来的空档：新建 / 排列之后都按成员包围盒外扩这些，四边一律 40
     （用户 2026-10-20：卡片和卡片之间 40、卡片和边框之间也要 40，三种排法都一样）。
     以前上边多让一排（60）是因为成员卡片自己的名字行浮在卡片顶边上面，贴着框顶会戳到框外 ——
     现在按他说的统一 40，代价是顶那排卡片的名字会压在框顶那一圈上。 */
  AC.GROUP_PAD = { x: 40, top: 40, bottom: 40 };
  /** 选中编组框时那圈边框（截图 2 量的 #848484，约 2 屏幕像素） */
  AC.GROUP_RING = '#848484';
  /** 框抬头那一行（叠层图标 + 编组N + 数量小方块）离框顶多远 */
  AC.GROUP_LABEL_GAP = 14;

  AC.NOTE_COLORS = NOTE_COLORS;
  AC.TEXT_CARD_W = TEXT_CARD_W;
  AC.TEXT_CARD_H = TEXT_CARD_H;
  AC.TEXT_CARD_LINES = TEXT_CARD_LINES;
  AC.TYPE_NAMES = TYPE_NAMES;
  AC.DEFAULTS = DEFAULTS;
  /** 媒体节点（有上传/生成空状态、左右 + 按钮） */
  AC.isMedia = (n) => n.type === 'image' || n.type === 'video';
  /** "卡片长相"那一档：媒体节点 + 文本节点（用户 2026-10-17 要文本照图片节点做）。
      只管外观和交互（名字行的类型图标、选中后不画四角白方块），
      凡牵扯素材本身的事（src / 上传 / 显示方式 / 进媒体库）仍然只认 isMedia。 */
  AC.isCard = (n) => AC.isMedia(n) || n.type === 'text';

  /** 根据节点输出类型与连入的上游节点自动判定当前任务模式：
      仅分 3 种输出节点（文本 / 图片 / 视频），连入什么上游就自动切换为对应的生成任务。 */
  AC.nodeTaskInfo = function (node, refs) {
    if (!node || !AC.isCard(node) || node.recog) return null;
    var list = Array.isArray(refs) ? refs : [];
    var imgN = 0, vidN = 0, txtN = 0;
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      var t = r && r.type;
      if (t === 'image') imgN++;
      else if (t === 'video') vidN++;
      else if (t === 'text') txtN++;
    }
    if (node.type === 'text') {
      if (vidN > 0) {
        return {
          mode: 'video2text', label: '视频反推',
          running: '正在反推视频提示词', cancel: '取消生成',
          placeholder: '描述你想从参考视频中提取或反推的内容...',
          isReverse: true
        };
      }
      if (imgN > 0) {
        return {
          mode: 'img2text', label: '图生文 · 反推',
          running: '正在反推提示词', cancel: '取消生成',
          placeholder: '描述你想从参考图中提取、分析或反推的内容...',
          isReverse: true
        };
      }
      if (txtN > 0) {
        return {
          mode: 'text2text', label: '文本改写',
          running: '文本正在生成中', cancel: '取消生成',
          placeholder: '输入对上游文本的改写、扩写、拆镜或翻译要求...',
          isReverse: false
        };
      }
      return {
        mode: 'text2text', label: '文生文',
        running: '文本正在生成中', cancel: '取消生成',
        placeholder: '输入想让模型生成的文案、脚本或分镜提示词...',
        isReverse: false
      };
    }
    if (node.type === 'image') {
      if (imgN >= 2) {
        return {
          mode: 'refs2img', label: '多图参考生图',
          running: '图片正在生成中', cancel: '取消生成',
          placeholder: '描述如何结合多张参考图生成新画面（支持 @引用）...',
          isReverse: false
        };
      }
      if (imgN === 1) {
        return {
          mode: 'img2img', label: '图生图',
          running: '图片正在生成中', cancel: '取消生成',
          placeholder: '描述如何基于参考图生成新画面（支持 @引用）...',
          isReverse: false
        };
      }
      if (vidN > 0) {
        return {
          mode: 'vid2img', label: '视频参考生图',
          running: '图片正在生成中', cancel: '取消生成',
          placeholder: '描述如何基于参考视频画面生成新图片...',
          isReverse: false
        };
      }
      return {
        mode: 'text2img', label: '文生图',
        running: '图片正在生成中', cancel: '取消生成',
        placeholder: '描述你想生成的图片画面...',
        isReverse: false
      };
    }
    if (node.type === 'video') {
      if (vidN > 0) {
        return {
          mode: 'vid2vid', label: '视频参考生视频',
          running: '视频正在生成中', cancel: '取消生成',
          placeholder: '描述如何基于参考视频生成新视频（支持 @引用）...',
          isReverse: false
        };
      }
      if (imgN === 1) {
        return {
          mode: 'img2vid', label: '图生视频 · 首帧',
          running: '视频正在生成中', cancel: '取消生成',
          placeholder: '描述基于首帧画面的动态动作与运镜...',
          isReverse: false
        };
      }
      if (imgN === 2) {
        return {
          mode: 'frame2vid', label: '首尾帧生视频',
          running: '视频正在生成中', cancel: '取消生成',
          placeholder: '描述从首帧到尾帧之间的过渡动作与运镜...',
          isReverse: false
        };
      }
      if (imgN >= 3) {
        return {
          mode: 'refs2vid', label: '多图参考生视频',
          running: '视频正在生成中', cancel: '取消生成',
          placeholder: '描述结合多张参考图生成的视频画面（支持 @引用）...',
          isReverse: false
        };
      }
      return {
        mode: 'text2vid', label: '文生视频',
        running: '视频正在生成中', cancel: '取消生成',
        placeholder: '描述你想生成的视频画面、动作与运镜...',
        isReverse: false
      };
    }
    return null;
  };
  /** 「一键识别」那张：底子还是文本卡片（卡上显示那整段字、双击就地改、右上角 ⤢ 展开成大编辑窗、
      能拖能删能存进工程），只多一个记号 `recog`。长相和大小都照图片节点下面那块生成面板（用户 2026-10-20 拿截图定的）：
      底 #141414 + 圆角 20 + 内缩 14 + 外面一圈 rgba(255,255,255,.07)，左上角一颗**点亮**的「一键识别」
      （= 面板上 .gp-pill.on 那档：白底黑字加粗），右上角 ⤢，正文从 52 起（14 + 那颗 28 + 两排之间 10）；
      面板上红框那一排（字数 / 参考图 / 下拉 / 发送）它没有。
      **大小 = 固定 480 × 270**（#510，用户 2026-11-16 点名「甲，高 270 固定，宽 480 固定」——
      照图片节点那一档；原来是宽 42→54 字、高 5→15 行按字数伸缩，那张卡会随贴进来的字数变成一条板）。
      字放不下就在卡里滚（渲染按 innerH 裁行 + 画那条滚动条），看全文走右上角 ⤢ 那扇。
      这两档是**世界尺寸**（#512 起不再"屏幕上钉死"）：画布放大它跟着变大、缩小跟着变小，
      跟图片节点一模一样。字号 / 行距照面板输入框那档（14 / 1.6，也是世界值，所以字也跟着缩放）。
      还是**不吃拖角缩放**（大小是定稿的，见 hit.handleAt 那句 recog）—— 拖角不给，但缩放给。
      左右不给 + 号（见 dotSides）。整段文字按 ---* 一段一段切，@[名字] 那段建图片节点、
      行首「001-15秒」那段建视频节点 —— 切法和建卡在 commands.js 的 recognize。 */
  AC.RECOG = {
    background: '#141414', radius: 20, border: 'rgba(255,255,255,.07)', padding: 14,
    hint: '双击这里，把整段文字贴进来（段与段之间用---*分开）', hintColor: '#737373',
    /* 那颗钮要"点亮"那一档 = 面板上 .gp-pill.on（匹配成功时的白底黑字） */
    pill: { h: 28, pad: 11, gap: 10, font: 12.5, weight: '600', bg: '#fafafa', fg: '#111114', ring: '#fafafa', hover: '#ffffff' },
    /* #510（用户 2026-11-16 点名「甲，高 270 固定，宽 480 固定」）：大小**照图片节点那一档固定 480×270**，
       不再按字数/行数伸缩（原来是宽 42 字基础 → 54 字封顶、高 5 行基础 → 15 行封顶）。
       字放不下就在卡里滚（渲染那侧本来就按 innerH 裁行 + 画那条滚动条），看全文仍旧用右上角 ⤢ 那扇。
       字号 / 行距仍旧 14 / 1.6（跟面板输入框同一档）。 */
    box: { w: 480, h: 270 },
    text: { font: 14, lh: 1.6 },
    textTop: 14 + 28 + 10
  };
  /** #512（用户 2026-11-16 选定「①跟图片节点一样随画布缩放」）：**"屏幕上钉死"这一套作废**。
      识别卡现在和普通卡片完全一样：身上存的是**世界尺寸**（480×270 定稿值直接就是世界值），
      画布放大它跟着变大、缩小跟着变小 —— 他给的两张参照截图里，图片节点 100%→200% 正好翻倍，
      这张卡现在也走同一条路。
      这个系数因此恒为 1：`fitRecog`（卡本身）、`expandRect`（右上角 ⤢）、`recogRunRect`（里面左上角那颗
      「一键识别」）**三处共用这一个函数**，所以画在哪儿和点得到哪儿永远一致（改一处就三处一起变）。
      ⚠ 留着这个函数而不是删掉，是因为上面那三处都拿它算"定稿像素 → 世界单位"这一跳；
        以后要再改回去（重新钉死），只动这一行。 */
  AC.recogK = (scale) => 1;
  /** 每帧调一次（先比一眼卡上现值，已经对就不动手）：把识别卡的 w/h/fontSize/padding/radius/recogTop
      刷成 AC.RECOG 里那几份定稿值（#512 起 `AC.recogK` 恒为 1，所以这些就是**世界值**，
      卡跟着画布等比缩放，和图片节点一样）。幂等 —— 全部从常量重算、不从上一份 w 推。
      ⚠ #512 顺手把"记签名"那套（`app._recogSig`：缩放 + 卡 id + 字数）换成**直接比卡上那几格现值**：
        尺寸既然和缩放、和字数都无关了，签名只剩"哪几张卡存在"，会漏两种情况 ——
        ① 缩放每动一格就白重刷一遍（旧代码必须这样，现在不用）；
        ② 重开同一个工程（id 一模一样）时，老工程里"÷缩放"那阵存下的 1572×806 就再也归不回来。
        现值比对没这两个洞，也比字符串便宜。 */
  AC.fitRecog = function (app) {
    var doc = app.doc, R = AC.RECOG, T = R.text;
    var f = AC.recogK(1);
    /* 审计①：下面这一串直接把 w/h/字号写死在卡上，系数 f 一旦不是个正数（相机缩放被弄坏），
       这张识别卡会缩成 0 或变成 NaN —— 宁可不重刷，留着上一版能看见的大小 */
    if (!(f > 0) || !AC.numOk(R.box.w, R.box.h, T.font, R.padding, R.radius, R.textTop, f)) return false;
    /* #510：大小**固定 480×270**（图片节点那一档），不再量字数/行数 ——
       所以这里既不需要 measureText 那两份缓存，也不需要 layoutNode 先排一遍字。
       字超出 270 那一档由渲染那侧裁行 + 画那条滚动条（`drawTextBar`），看全文走右上角 ⤢ 那扇。
       外面那一圈 1px 的边算进宽（面板那侧 padding + border 一起量，见 genPanel.baseWidth）——
       固定值里已经含了这两条边，所以直接就是 480×270，不再另加 padding。 */
    var W = Math.round(R.box.w * f), H = Math.round(R.box.h * f), FS = T.font * f,
      PD = R.padding * f, RD = R.radius * f, TT = R.textTop * f;
    var any = false, cut = false;
    for (var i = 0; i < doc.nodes.length; i++) {
      var n = doc.nodes[i];
      if (!n.recog) continue;
      any = true;
      if (n.w === W && n.h === H && n.fontSize === FS && n.lineHeight === T.lh &&
        n.padding === PD && n.radius === RD && n.recogTop === TT && n.baseW === W && n.baseH === H) continue;
      n.fontSize = FS;
      n.lineHeight = T.lh;
      n.padding = PD;
      n.radius = RD;
      n.recogTop = TT;
      n.w = W;
      n.h = H;
      n.baseW = W; n.baseH = H;      // 别让"最多缩到原框 30%"那档跟着缩放漂（识别卡本来也不吃拖角）
      cut = true;
    }
    if (!cut) return false;
    app.layoutDirty = true;
    return any;
  };
  /** 名字那一行的前缀：类型给的；「一键识别」用的是文本卡片的底子，前缀单独给它，别混进「文本N」里数 */
  AC.namePrefix = (n) => (n.recog ? '识别' : TYPE_NAMES[n.type] || '节点');
  /** 会占一个类型编号、头顶有一行名字的节点：图片 / 视频 / 文本卡片 + 编组框（便签不算） */
  AC.isNamed = (n) => AC.isCard(n) || n.type === 'frame';
  /** 哪几边挂 + 圆钮：卡片**左右都有一颗**；编组框**只有右边那颗**（#161 给的那颗输出端）——
      他 2026-11-07 02:1x 说「编组框的左侧+号去掉」，11-06 补的那颗已撤，框左边回到那颗连线端口小圆点
      （`renderer.drawPorts` / `hit.portAt` 同一份判据，画没画和点得到是一回事）。「一键识别」那张**左右都不给**
      （2026-10-19 说的）：它不出图、也不吃连进来的参考图，两颗钮点下去只会长出一张没意义的卡。 */
  AC.dotSides = (n) => (n.recog ? [] : n.type === 'frame' ? ['right'] : ['left', 'right']);

  /** 多选共用的那**两**颗 ⊕（用户 2026-10-23 #292 要右边那颗、2026-11-07 又要左边那颗「跟红色的一样」）：
      框选两张以上"能连线"的卡片时，在它们包围盒的**左右正中各画一颗** ——
      右边那颗 = 这几张的**总输出端**（拖出去 = 每张选中卡各自连一根到落点），
      左边那颗 = 这几张的**总输入端**（拖出去 = 落点那一张各连一根进每张选中卡）。
      这两颗一出现，选中那几张卡自己的左右两颗各自就不画也不点（同一份判据，见 drawAddDots / dotAt），
      要单独连某一张就只选那一张。每帧只算一次（画、点得到、拖线起点三处共用这一份）。
      位置/大小跟卡片自己那两颗钮同一档（`mediaRects` 的 dotL/dotR 圆心），所以看起来就是"那颗钮被几张卡共用了"。 */
  AC.hubDots = function (doc, selIds) {
    if (!doc || !selIds || selIds.length < 2) return null;
    var ids = [], set = {}, x0 = 0, y0 = 0, x1 = 0, y1 = 0, big = null;
    for (var i = 0; i < selIds.length; i++) {
      var n = doc.byId(selIds[i]);
      if (!n || n.locked || n.hidden) continue;
      if (AC.dotSides(n).indexOf('right') < 0) continue;   // 「一键识别」那张左右都不给 → 不参与
      if (!ids.length) { x0 = n.x; y0 = n.y; x1 = n.x + n.w; y1 = n.y + n.h; }
      else {
        x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y);
        x1 = Math.max(x1, n.x + n.w); y1 = Math.max(y1, n.y + n.h);
      }
      if (!big || Math.max(n.w, n.h) > Math.max(big.w, big.h)) big = n;
      ids.push(n.id); set[n.id] = 1;
    }
    if (ids.length < 2) return null;
    var L = AC.mediaLayout(big), cy = (y0 + y1) / 2;
    return { ids: ids, set: set, r: L.dot / 2,
      out: { x: x1 + L.dotGap + L.dot / 2, y: cy },
      in: { x: x0 - L.dotGap - L.dot / 2, y: cy } };
  };

  /** 这一帧要不要真去要一个 <video> 元素来画这张卡。
      300 段视频的工程里，中景一屏就几十段，而能同时留着的元素只有二十几个 —— 于是每帧都在
      "建新元素、拆旧元素"，一帧的预算全花在解码器进出上（2026-10-20 压测实测：一帧建 140 个，
      132 张卡那一屏要 15 毫秒，框选之后 147 毫秒）。
      规矩：屏幕上有 200 像素宽（看得出画面了）、正在播的那几张、鼠标指着/选中的那几张才要。
      远景那些本来也是糊的一小块，不画画面比"每帧重建解码器"诚实得多。 */
  AC.VCARD_LIVE_W = 200;
  AC.videoLive = function (node, scale, closeup) {
    return !!(node && (node.playing || closeup || node.w * (scale || 1) >= AC.VCARD_LIVE_W));
  };

  /** 名字行按哪一档定大小：图片节点的默认宽（480）。当年是专为文本卡定的（用户 2026-10-17："跟图片节点一样大"），
      2026-10-18 起三样卡片都用它 —— 卡片拖角改大小不再改字号（用户："节点卡片的名称的大小是固定的，
      不会因为缩放变大变小"，当面对过：他指的是**拖角改卡片大小**，画布缩放照旧跟着缩）。 */
  const LABEL_REF_W = 480;
  const LABEL_REF = LABEL_REF_W / 813;            // 字号 / 行距的共同基数
  /** 名字那一行的行顶比卡片顶边再高多少（× 名字字号）：用户 2026-10-18 要"名称跟图标再往上移动一点"，
      从 1.05 提到 1.35。labelRect（画这一行 + 命中）和 drawTiltCard（透视卡上面那块缓冲）都读这一个数，
      别两处各写各的。 */
  const LABEL_RISE = 1.35;
  /** 卡片顶边到第一行字的距离（用户 2026-10-17 的黄框）：比左右内缩多让出一排，给右上角那颗 ⤢。 */
  const TEXT_CARD_TOP = 44;

  /** 空状态内部布局，全部按节点宽度等比缩放（参考图 813 宽换算） */
  AC.mediaLayout = (n) => {
    const k = (n.type === 'frame' ? TEXT_CARD_W : n.w) / 813;
    /* + 圆钮那一档按卡片**长的那一边**算（kd）。导入时是按"最长边 520"定卡片大小的
       （commands.js addImageAt / addVideoAt / setMedia），所以一张 9:16 的素材进来是 293 宽 × 520 高：
       照宽度算这颗钮只有 15.9 像素、横过来的同一张是 28.1 —— 用户 2026-10-19 报的"竖图 + 号变小"就是它。
       横卡片 max(w,h) 就是宽，一切照旧；编组框照旧按默认卡片那一档（下面那句）。 */
    const kd = (n.type === 'frame' ? TEXT_CARD_W : Math.max(n.w, n.h)) / 813;
    /* 编组框没有"空状态"那一套，但它的 + 圆钮要跟图片节点同一档：按默认卡片那一档（480 宽）算，
       不然框拖到多大 + 就多大（看着不像那颗钮，磁吸圈也会胀满半屏） */
    return {
      k,
      icon: 40 * k,
      hintFont: 26 * k,
      gapIconHint: 52 * k,
      gapHintPill: 31 * k,
      pillW: 186 * k,
      pillH: 62 * k,
      pillFont: 26 * k,
      /* 名字那一行四项全走**世界常量**（只跟"100% 那一档 = 屏幕 16 像素"这个基准挂钩）：
         拖角把卡片拖大拖小 → 一个都不动（他 2026-10-18 #148 定的），画布缩放 → 四项跟卡片一起等比放大缩小
         （他 2026-10-21 #239 说死的口径："跟图片节点保持一致的比例关系，缩放画布跟着卡片一样放大缩小；
         缩放节点卡片时一直保持 16px"）。所以这里**不乘任何缩放系数**。 */
      labelFont: AC.labelFontOf(),
      labelGap: AC.labelFontBase() * (9 / 32),
      /* 行距、抬升都从**同一个字号基准**换算（以前写死 32 × LABEL_REF，那是"字号 = 18.89 世界像素"那一版）：
         基准变了这两项得按同倍数走 —— 否则"行顶 = 1.35 倍字号"那条口径量出来是 1.31（自测当场红），
         而且字放大、间距不放大，整行会挤在一起。 */
      labelRise: AC.labelFontBase() * LABEL_RISE,    // 行顶比卡片顶高这么多（再加 labelGap）
      /* 左边那格内缩也一样是世界常量：以前跟卡片自己的宽（11 × n.w/813）走，把卡拖大拖小整行会往右滑，
         看着就像"那一行变了大小"（用户 2026-10-21 #230 指着黄框那一行要"固定大小"）。 */
      labelInset: 11 * LABEL_REF,
      /* + 圆钮的直径 / 离卡片边的距离：跟着卡片大小走（他 2026-10-19 先要过屏幕上定死，当天又退回这一版），
         但看的是长边（kd）—— 不然竖图那颗会缩成一小点。
         连线粗细（renderer.dotRingWidth）问的也是这两个数 —— 卡片大 → 线粗那条是他 2026-10-15 定的。 */
      dot: 44 * kd,
      dotGap: 15 * kd
    };
  };

  /** 标题字号：mediaLayout 里那一项的单取版。命中测试每帧要问上千个节点，
      不能为了拿这一个数先分配一整个布局对象（跟当年 measureText 缓存同一类账）。
      **用户 2026-10-21 #239 把这条口径说死了**（他指着卡片上面那一行黄框说的两句话）：
        ① 「跟图片节点保持一致的比例关系，我缩放画布时，它跟着节点卡片一样放大缩小」
           → 名字那一行是**卡片世界里的东西**：世界尺寸固定，屏幕上 = 世界 × 当前缩放，
             100% 那一档正好 16 像素，放大到 300% 就是 48 像素（跟卡片一起长大）。
        ② 「我缩放节点卡片时，它一直保持 16px」
           → 拖角把卡片拖大拖小，这一行**一个数都不许动**（#148 那条定的还是有效的）。
      所以这里给的是**世界常量**，既不乘缩放系数、也不看节点自己的宽。
      （#217 那版把整行钉在屏幕上是**我读错了他的意思**，当天就被这条推翻 —— 别再往那个方向改回去。）
      「正在生成中」那句是另一条口径（#206：屏幕上钉死、永远读得清），走 AC.genFontPx()，不跟着放大。 */
  AC.LABEL_PX = 16;
  /** 「100% 那一档屏幕上 16 像素」换算成世界字号：16 ÷ 默认缩放。名字行四项（字号/行距/抬升/内缩）全从它换算。 */
  AC.labelFontBase = () => AC.LABEL_PX / AC.zoomBase();
  /* 量化到 0.1 世界像素：mediaLayout 每帧要被问上千次，顺手让文字排版缓存不至于每换一档就全 miss。 */
  AC.labelFontOf = () => Math.round(AC.labelFontBase() * 10) / 10;

  /** 文本卡片里"能写字的那块"（用户 2026-10-17 的黄框）：左右按内缩，上边多让出一排给那颗 ⤢，
      下边按内缩。渲染、排版算高、就地编辑那个输入框都从这一份走，免得三处各算各的。 */
  AC.textInner = (n) => {
    /* 识别卡那块照生成面板：正文从「内缩 14 + 那颗胶囊 28 + 两排之间 10」下面起（左上角那颗是操作件，不是正文）。
       这里用节点上现算好的 recogTop（`AC.fitRecog` 每帧从常量刷，#512 起就是世界值 52），不拿常量 ——
       老工程里那一批还是"÷缩放"时期存下的数，开进来得靠这一句跟着新档走。 */
    const top = n.recog ? (n.recogTop || AC.RECOG.textTop)
      : n.type === 'text' ? Math.max(n.padding, TEXT_CARD_TOP) : n.padding;
    return {
      x: n.x + n.padding, y: n.y + top,
      w: Math.max(0, n.w - n.padding * 2),
      h: Math.max(0, n.h - top - n.padding),
      top
    };
  };
  AC.TEXT_CARD_TOP = TEXT_CARD_TOP;

  AC.makeNode = (type, x, y, extra) => {
    const d = DEFAULTS[type] || DEFAULTS.note;
    const n = {
      id: AC.uid(type[0]),
      type,
      name: '',
      x, y,
      w: d.w, h: d.h,
      z: 0,
      text: d.text,
      color: d.color,
      background: d.background,
      fontSize: d.fontSize,
      padding: d.padding,
      radius: d.radius,
      lineHeight: d.lineHeight,
      align: d.align,
      src: d.src || '',
      /* 这份素材是怎么来的：'file' = 用户从文件导入 / 拖进来 / 粘贴进来，'gen' = 在画布里生成的。
         资产管理那一栏按它分「导入的」「生成的」两组；老工程里没这个字段（空串），由界面按名字兜底猜。 */
      made: '',
      /* 这份素材什么时候进画布的（毫秒）：资产管理那一栏按它排"最新的在最上面"（用户 2026-10-21 #232）。
         从文件读进来的 = 那一刻；在画布里生成的 = 图落回卡片那一刻（genPanel 会改写它）。
         老工程里没这个字段 → 0，界面退回"按画布上的先后顺序"排，不瞎猜时间。 */
      at: d.at || Date.now(),
      fit: d.fit || 'cover',
      hint: d.hint || '',
      uploadText: d.uploadText || '上传',
      poster: '',
      playing: false,
      prompt: '',
      ref: '',
      gen: null,
      nw: 0, nh: 0,
      groupId: null,
      locked: false,
      hidden: false
    };
    if (extra) Object.assign(n, extra);
    /* 审计①：新建和"开一份工程"（applyJSON 每张卡都过这里）都从这一道归位一次 ——
       位置/尺寸只要不是有限数（工程文件被写坏、某处换算漏了 NaN），当场收回来：
       x/y 回 0、w/h 回这一类的默认尺寸。留一个坏数在卡上，它后面会传染包围盒、
       夹取、对齐，最后表现成"卡片凭空少了一组"（#213-1）。 */
    if (!AC.numOk(n.x, n.y)) { n.x = 0; n.y = 0; }
    if (!AC.numOk(n.w, n.h) || !(n.w > 0) || !(n.h > 0)) { n.w = d.w; n.h = d.h; }
    /* 文本节点照图片节点做（用户 2026-10-17）：深灰圆角卡片 + 里面一圈内缩。
       老工程里存的还是"透明底、直角、零内缩"，开进来一并归成卡片 —— 只在"没显式设过样式"时补，
       不覆盖用户自己调过的值。卡片高度按"一行字 + 上下内缩"兜个底，否则文字会溢出到框外。 */
    if (n.type === 'text' && (!n.background || n.background === 'transparent')) {
      n.background = '#262626';
      if (!n.radius) n.radius = 14;
      if (!n.padding) n.padding = 18;
      n.h = Math.max(n.h, Math.max(n.padding, TEXT_CARD_TOP) + n.padding + n.fontSize * (n.lineHeight || 1.4));
    }
    /* 编组框的底子今天改过几档（.27 → .196 → .229）：还停在旧值上的开进来归到当前这一档。 */
    if (n.type === 'frame' && FRAME_FILLS_OLD.indexOf(n.background) >= 0) n.background = DEFAULTS.frame.background;
    /* 文本卡片的默认块今天换过四代（560×724 → 280×362 → 618×362 → 现在「跟图片节点同宽」480×281）：
       还正好停在旧默认那一对上的，开进来归到当前默认；他自己拖过角、改过字号的（尺寸不是那几对）不抢。
       必须排在 baseW/baseH 那一段之前 —— 那两句拿的就是"建成时的边框"，拖角下限按它算。 */
    if (n.type === 'text') {
      const old = [[560, 724], [280, 362], [618, 362]].filter((p) => n.w === p[0] && n.h === p[1])[0];
      if (old) {
        n.w = TEXT_CARD_W; n.h = TEXT_CARD_H;
        if (n.fontSize === 32) n.fontSize = 13;
        if (n.baseW === old[0] && n.baseH === old[1]) { n.baseW = TEXT_CARD_W; n.baseH = TEXT_CARD_H; }
      }
    }
    /* 建成时的尺寸就是这个节点的"原边框"：拖角缩小不许低于它的 30%（你定的下限）。
       换素材时会由 setMedia 重刷这两个数，所以"原"指的是这张素材刚落地时的框。
       开老工程时 extra 里已经带着 baseW/baseH，不会被覆盖掉。 */
    if (!n.baseW || !n.baseH) { n.baseW = n.w; n.baseH = n.h; }
    return n;
  };

  /* ------------------------------------------------------------------ */

  const NO_EDGES = [];   // 邻接表里没这张卡的线时返回它：省掉每帧一次的空调用数组

  class Doc {
    constructor(title) {
      this.schema = 2;
      this.title = title || '未命名画布';
      this.nodes = [];
      this.edges = [];
      /* id → 节点的索引。byId 每帧被连线那一遍、命中测试、参考图列表反复调用，
         拿 Array.find 扫全表就是 节点数 × 连线数 的量级：几百根线一开始掉帧，
         拖一根线、点一次匹配素材都要等好几秒才反应过来。索引只在增删时更新。 */
      this._by = new Map();
      this._eb = new Map();
      /* 文档内容变了就 +1：后台小图档队列拿它判断"该重新看一遍有哪些图"，
         不用每帧扫全表。层级数组和邻接索引也跟着它缓存（见 sorted / hitOrder / adj）。 */
      this._rev = 1;
      this._ver = 0;
      this._ord = null; this._ordRev = -1;
      this._hord = null; this._hordRev = -1;
      this._adj = new Map(); this._adjRev = -1;
      /* 连线清单的"变过没有"记号：增删线就 +1，画布拿它决定「这一帧该露的线」那份清单能不能复用
         （纯平移缩放时选中没变、线没变 → 那份 5000 条的清单不必每帧重拼）。
         邻接索引只在删线时整表重建，加线是增量塞进去的。 */
      this._edgeStamp = 1;
      this._adjDirty = true;
      this.camera = new AC.Camera(0, 0, 1);
      this.nameSeq = {};
      this._z = 1;
    }

    nextZ() { return this._z++; }

    bump() { this._ver++; }

    /** 媒体/文本节点在画布上方显示类型编号，如「图片19」；编组框同理「编组2」
        编号按**前缀**各数各的（不是按 type）：「一键识别」那张底子是文本卡片，
        跟真文本节点共用 type，混在一起数就会出现「文本1、识别2、文本3」。 */
    nameFor(n) {
      if (!n.name) {
        const p = AC.namePrefix(n);
        this.nameSeq[p] = (this.nameSeq[p] || 0) + 1;
        n.name = p + this.nameSeq[p];
      }
      return n.name;
    }

    reconcileNames() {
      const named = (n) => AC.isNamed(n);
      for (const n of this.nodes) {
        if (!n.name || !named(n)) continue;
        const m = /(\d+)$/.exec(n.name);
        const p = AC.namePrefix(n);
        if (m) this.nameSeq[p] = Math.max(this.nameSeq[p] || 0, parseInt(m[1], 10));
      }
      for (const n of this.nodes) if (named(n) && !n.name) this.nameFor(n);
    }

    byId(id) { return this._by.get(id) || null; }

    /** 增删节点后重建索引（只有这一处维护它，别在别处直接改 nodes 数组） */
    reindex() {
      this._by = new Map();
      for (const n of this.nodes) this._by.set(n.id, n);
      this._eb = new Map();
      for (const e of this.edges) this._eb.set(e.id, e);
      this._rev++;
      this._ver++;
      this._adjDirty = true;
      this._edgeStamp++;
      return this;
    }

    clearAll() {
      this.nodes = [];
      this.edges = [];
      /* 编号也要一起归零：新建/切到空白工程走的就是这里，不清的话上一份工程建到「图片5」，
         新画布第一张图就叫「图片6」（用户 2026-10-18：新建的节点从 1 开始）。
         开一份有内容的工程走 applyJSON，那边本来就会重算。 */
      this.nameSeq = {};
      return this.reindex();
    }

    sorted() {
      /* 每帧 slice+sort 一次，800 张卡就是白扔几毫秒（用户 2026-10-20 定的极端规模那一档）。
         跟着 _rev 缓存：增删、换工程都会 bump _rev；只改 z 的那一处自己喊 invalidateOrder。 */
      if (this._ord && this._ordRev === this._rev) return this._ord;
      this._ord = this.nodes.slice().sort((a, b) => a.z - b.z);
      this._ordRev = this._rev;
      return this._ord;
    }

    /** 只返回参与命中测试的顶层节点（frame 之下的普通节点） */
    hitOrder() {
      if (this._hord && this._hordRev === this._rev) return this._hord;
      this._hord = this.nodes.slice().sort((a, b) => b.z - a.z);
      this._hordRev = this._rev;
      return this._hord;
    }

    /** 没动增删、只重排了层级（raiseToTop）：叫这一句让上面两个缓存作废 */
    invalidateOrder() { this._ordRev = -1; this._hordRev = -1; }

    /** 某张卡连出去的线（两头都算）。5000 条线时"选中的卡要露哪几根"不能再把全表扫一遍，
        命中测试点线、拖卡时带着哪几根一起走也问它。删线时整表重建，加线增量塞。 */
    adj(id) {
      if (this._adjDirty) { this._adjDirty = false; this.rebuildAdj(); }
      return this._adj.get(id) || NO_EDGES;
    }

    rebuildAdj() {
      const map = new Map();
      for (const e of this.edges) {
        let l = map.get(e.from);
        if (!l) { l = []; map.set(e.from, l); }
        l.push(e);
        l = map.get(e.to);
        if (!l) { l = []; map.set(e.to, l); }
        l.push(e);
      }
      this._adj = map;
      return this;
    }

    add(node) {
      if (!node.z) node.z = this.nextZ();
      else {
        node.z = Math.max(this._z, node.z + 1);
        this._z = node.z;
      }
      if (AC.isNamed(node)) this.nameFor(node);
      this.nodes.push(node);
      this._by.set(node.id, node);
      this._rev++;
      this._ver++;
      return node;
    }

    removeNodes(ids) {
      const set = new Set(ids);
      this.nodes = this.nodes.filter((n) => {
        if (!set.has(n.id)) return true;
        this._by.delete(n.id);
        return false;
      });
      this.edges = this.edges.filter((e) => {
        if (!set.has(e.from) && !set.has(e.to)) return true;
        this._eb.delete(e.id);
        return false;
      });
      this._adjDirty = true;      // 邻接索引里不能留着指向死卡片的线
      this._edgeStamp++;
      /* ⚠ 增删一定要 bump _rev：sorted()/hitOrder() 那两份缓存是照 _rev 认新旧的（每帧重排 800 张卡太贵）。
         以前这里只动了 _edgeStamp，于是线立刻没了、**删掉的卡片却还在原帧上画着、也还能点中**，
         要等下一次别的动作（加卡、换工程、抬层级）把 _rev 推动才消失 —— 用户 2026-10-21 报的
         「选中节点删除，要等很久才在画布里消失」不是算得慢，是缓存没作废。 */
      this._rev++;
      this._ver++;
      /* 参考图列表里不能留死 id：面板只在换节点时才重画，留着就会挂一张坏图、序号也会错位 */
      this.nodes.forEach((n) => {
        if (n.refs && n.refs.length) n.refs = n.refs.filter((r) => !set.has(r));
      });
      /* 删掉的是编组框：成员不该跟着一起没，也不该留着一个指向死框的 groupId ——
         那会让它们永远被"只能在框内"那条夹着，却再也找不到框 */
      for (const n of this.nodes) if (n.groupId && set.has(n.groupId)) n.groupId = null;
    }

    /** 某个编组框里的成员（gid 就是那个框节点自己的 id） */    members(gid) {
      if (!gid) return [];
      return this.nodes.filter((n) => n.groupId === gid);
    }

    boundsOf(ids) {
      /* 交进来的是备好的 Set（渲染器每帧那份选中名单）就直接问，不再重包一份；数组照旧。 */
      const set = (ids && ids.has) ? ids : new Set(ids);
      return AC.aabb(this.nodes.filter((n) => set.has(n.id))) || { x: 0, y: 0, w: 0, h: 0 };
    }

    contentBounds() {
      const list = this.nodes.filter((n) => n.type !== 'frame');
      return AC.aabb(list.length ? list : this.nodes);
    }

    edgeById(id) { return this._eb.get(id) || null; }

    addEdge(edge) {
      if (edge.from === edge.to) return null;
      /* 同端点去重（方向无关）只在这张卡的邻接表里找：以前每加一条要扫全表，
         5000 条线时「一键匹配」那种批量连线要几百万次比较，画布当场定住 */
      const list = this.adj(edge.from);
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if ((e.from === edge.from && e.to === edge.to) || (e.from === edge.to && e.to === edge.from)) return e;
      }
      this.edges.push(edge);
      this._eb.set(edge.id, edge);
      this.pushAdj(edge.from, edge);
      this.pushAdj(edge.to, edge);
      this._edgeStamp++;
      this._ver++;
      return edge;
    }

    pushAdj(id, e) {
      if (this._adjDirty) return;           // 索引是旧的：下次问的时候整表重建，会带上这条
      let l = this._adj.get(id);
      if (!l) { l = []; this._adj.set(id, l); }
      l.push(e);
    }

    removeEdges(ids) {
      const set = new Set(ids);
      this.edges = this.edges.filter((e) => {
        if (!set.has(e.id)) return true;
        this._eb.delete(e.id);
        return false;
      });
      this._adjDirty = true;                // 邻接表里不能留着已删的线
      this._edgeStamp++;
      this._ver++;
    }

    makeEdge(from, to, extra) {
      const e = { id: AC.uid('e'), from, to, dashed: false, label: '' };
      if (extra) Object.assign(e, extra);
      return e;
    }

    /** 文件用：含相机。历史用：不含相机（撤销不该把视口弹走） */
    toJSON(withCamera) {
      const o = { schema: this.schema, title: this.title, nodes: this.nodes, edges: this.edges };
      /* 相机里带上当时的默认档：开旧文件时认得出"那份 1 倍是老口径的 100%"，好搬到新档上 */
      if (withCamera) o.camera = { x: this.camera.x, y: this.camera.y, scale: this.camera.scale, zoomBase: AC.zoomBase() };
      return o;
    }

    applyJSON(o, withCamera) {
      this.schema = o.schema || 1;
      this.title = o.title || '未命名画布';
      this.nodes = (o.nodes || []).map((n) => AC.makeNode(n.type, n.x, n.y, n));
      this.edges = (o.edges || []).slice();
      let maxZ = 0;
      for (const n of this.nodes) maxZ = Math.max(maxZ, n.z || 0);
      this._z = maxZ + 1;
      this.nameSeq = {};
      this.reindex();
      this.reconcileNames();
      if (withCamera && o.camera) {
        /* 审计①：相机是"全局那一个坏数源头"——x/y 一旦是 NaN，toWorld/toScreen 出来的每个点都是坏的，
           整张画布什么都画不出来、也点不着，而他只会看到"画布白了/卡住了"。开文件时先验一遍再收。 */
        if (AC.numOk(o.camera.x, o.camera.y)) { this.camera.x = o.camera.x; this.camera.y = o.camera.y; }
        /* 存的永远是真实倍率；没存过视图就落在默认档（界面上的 100%） */
        this.camera.scale = AC.clamp(o.camera.scale || AC.zoomBase(), AC.MIN_SCALE, AC.MAX_SCALE);
      }
      return this;
    }
  }

  AC.Doc = Doc;

  /* ------------------------------------------------------------------ */

  class Selection {
    constructor() { this.ids = []; this.sel = new Set(); this.notify = null; }

    /* ids 是"按选中的先后排的那串 id"（多处要按顺序遍历），has 走一份 Set：
       框选 3000 张卡时，每帧对每张卡问一次"你选中了吗"，用 includes 就是 3000×800 次比较，
       光这一句就把一帧 16 毫秒的预算吃光（用户 2026-10-20 定的极端规模那一档） */
    has(id) { return this.sel.has(id); }
    clear() { this.ids = []; this.sel = new Set(); this.ping(); }
    set(ids) { this.ids = ids.slice(); this.sel = new Set(this.ids); this.ping(); }
    toggle(id) {
      if (this.sel.has(id)) { this.sel.delete(id); this.ids = this.ids.filter(function (x) { return x !== id; }); }
      else { this.sel.add(id); this.ids = this.ids.concat([id]); }
      this.ping();
    }
    only(id) { this.ids = id ? [id] : []; this.sel = new Set(this.ids); this.ping(); }
    get size() { return this.ids.length; }
    get first() { return this.ids[0]; }

    /* 选中换了人 → 外面那圈"刚连好的线"跟着让位（app.js 挂的钩子把 selectedEdges 清掉）。
       没这一句：连完线再点别的卡片，那条线会一直白着留在选中里，Delete 还会把一条看不见的线一起删掉 */
    ping() { if (this.notify) this.notify(); }
  }

  AC.Selection = Selection;
})(window.AC = window.AC || {});
