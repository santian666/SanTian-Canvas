(function (AC) {
  'use strict';

  var FONT_STACK = '"PingFang SC","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif';
  var EDGE_FLASH_MS = 520;
  var EDGE_COLOR = '#a3a3a3';      // 参考截图量的：连线是中灰，不是蓝色
  var RING_COLOR = '#a8a8a8';      // 选中/悬停描边：截图实测 3px 亮灰 + 外圈一道更暗的分隔
  var DOT_ANIM_MS = 150;           // + 圆钮呼出/收回的时长
  var DOT_MAGNET_MULT = 6;         // 磁吸范围 = 圆钮直径的 6 倍
  var TOUCH_GLOW = 16;             // 拖线时离线头多近才算"碰到"目标节点框（屏幕像素）
  var TILT_RAD = 0.21;             // 鼠标压满一条边时，卡片转多少弧度（≈12°）
  var TILT_PULL = 0.02;            // 整张卡朝鼠标挪多少（按卡片最长边的比例）—— "磁吸"那一下
  var TILT_REF = 150;              // 距离归一化：鼠标离线那么远就"斜满"（世界像素）
  var TILT_TAU = 70;               // 倒下去 / 回正的缓动时间常数（毫秒）
  var TILT_CELL = 10, TILT_ROW = 7;  // 透视重绘切成几块（只有正被碰的那张卡走这条路）
  var TILT_PAD = 10;               // 离屏图四周留白：描边画在里面，切块切不到边
  var TILT_BUFPX = 1500;           // 离屏图最长边上限（超大卡片降采样，别把内存吃爆）
  AC.DOT_MAGNET_MULT = DOT_MAGNET_MULT;
  AC.TOUCH_GLOW = TOUCH_GLOW;
  AC.NODE_TILT_REF = TILT_REF;      // 下面两个只有画布自己用，app.js / 自测要读的是这两个
  AC.NODE_TILT_TAU = TILT_TAU;
  var FLOW_MS = 2600;              // 光带走完整条线的时间
  var FLOW_TAIL = 0.28;            // 光带尾巴占整条线的比例（截图里约 170/610）
  var CUT_MS = 380;                // 双击剪断的动画时长

  /* 连线粗细 = 「+ 号圆圈那一圈」的粗细 + 1 个屏幕像素，并且任何情况下都不小于 3 屏幕像素。
     这 1 像素原来是"选中"才加的，你说连好的线要跟选中时一样粗，所以并进基础线宽：
     虚线、实线、选中三种状态从此同一个粗细，选中只换颜色。
     默认 480 宽的节点在 1:1 下算出来正好是 3 像素（你说 5 像素太粗）；
     大节点的圆圈本来就粗，线跟着一起粗，不会像定死那样不配套；
     缩得很远的时候按比例算会细到快看不见，所以下面兜了「至少 3 屏幕像素」。 */
  function dotRingWidth(n) {
    return Math.max(0.8, AC.mediaLayout(n).dot * 0.055);
  }
  AC.edgeWidthFor = function (a, b, scale) {
    var w = (!b || a === b) ? dotRingWidth(a) : (dotRingWidth(a) + dotRingWidth(b)) / 2;
    var sc = scale || 1;
    /* 小节点上圆圈本身只有 1 像素左右，照抄过去几乎看不见 —— 兜一个 2 像素的下限 */
    return Math.max(Math.max(2, w) + 1 / sc, 3 / sc);
  };

  AC.EDGE_FLASH_MS = EDGE_FLASH_MS;
  AC.DOT_ANIM_MS = DOT_ANIM_MS;
  AC.EDGE_CUT_MS = CUT_MS;
  AC.EDGE_FLOW_MS = FLOW_MS;

  function fontString(node) {
    return node.fontSize + 'px ' + FONT_STACK;
  }

  /** 折行结果只跟「文字 + 可用宽度 + 字号」有关，但一帧里每个文字节点都要用一次。
      实测 120 个节点全可见时一帧 14ms，其中 10ms 是 9240 次 measureText —— 缓存掉就不卡了。
      返回的对象只读：任何改动 text/w/fontSize/lineHeight 的地方都会让 key 变化而重算。 */
  var LAYOUT = new Map();
  var LAYOUT_MAX = 900;

  AC.layoutNode = function (ctx, node) {
    var innerW = Math.max(8, node.w - node.padding * 2);
    var lh = node.fontSize * (node.lineHeight || 1.4);
    var text = String(node.text == null ? '' : node.text);
    var key = text + '\u0001' + innerW + '\u0001' + node.fontSize + '\u0001' + lh;
    /* 命中缓存也要设 font：measureCtx 是共享的，labelRect 之类会把别的字号留在上面，
       少这一行下次量文字就会用量错的字量（实测把 4 个几何用例带崩） */
    ctx.font = fontString(node);
    var hit = LAYOUT.get(key);
    if (hit) return hit;
    var lines = AC.wrapText(ctx, text, innerW);
    var widths = [];
    for (var i = 0; i < lines.length; i++) widths.push(ctx.measureText(lines[i]).width);
    var L = { lines: lines, widths: widths, lineHeight: lh, innerW: innerW, textHeight: lines.length * lh };
    if (LAYOUT.size >= LAYOUT_MAX) LAYOUT.clear();
    LAYOUT.set(key, L);
    return L;
  };

  /** 文本类节点的高度自适应 */
  AC.autoHeight = function (ctx, node) {
    if (AC.isMedia(node) || node.type === 'frame') return node.h;
    /* 识别卡那块的大小归 AC.fitRecog 管（#510 起固定 480×270，#512 起这两档就是**世界尺寸**、
       随画布等比缩放）—— 这里再按内容长高会跟它打架（字超出 270 由渲染裁行 + 画那条滚动条） */
    if (node.recog) return node.h;
    var L = AC.layoutNode(ctx, node);
    var TI = AC.textInner(node);
    var lh = node.fontSize * (node.lineHeight || 1.4);
    var need = Math.ceil(L.textHeight + TI.top + node.padding);
    var min = node.type === 'note' ? 60 : Math.ceil(lh);
    /* 文本卡片照用户 2026-10-17 的截图：新建就是一大块，字写多了往下长、删空了也不往回缩
       （以前那行 `node.h = Math.max(need, min)` 会把整块压回一行高，卡片跟着字忽大忽小）。
       但最多长到 18 行就停（同一天定的）—— 再多的字在卡片里滚，见下面画字那段的 textScroll。
       上边那一排是给右上角那颗 ⤢ 让出来的（AC.textInner），算高也得带上它。
       他自己把卡片拖得比 18 行还高时不缩回来（那是明确的手动尺寸）。 */
    var cap = node.type === 'text'
      ? Math.ceil(TI.top + node.padding + AC.TEXT_CARD_LINES * lh)
      : Infinity;
    /* 审计①：need/min 是坏数（字号、内缩被写坏，或量字量出 NaN）就不改高度。
       cap 允许是 Infinity（便签那一档没有封顶），所以只验 need/min 两个。 */
    if (!AC.numOk(need, min)) return node.h;
    node.h = Math.max(node.h, Math.min(need, cap), min);
    return node.h;
  };

  /* ---------------- 连线几何 ---------------- */

  var SIDE_NORMAL = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] };

  function anchor(n, side) {
    switch (side) {
      case 'left': return { x: n.x, y: n.y + n.h / 2 };
      case 'right': return { x: n.x + n.w, y: n.y + n.h / 2 };
      case 'top': return { x: n.x + n.w / 2, y: n.y };
      default: return { x: n.x + n.w / 2, y: n.y + n.h };
    }
  }

  /** 锚点只有左右两个（连线、拖线吸附、选中时画的那圈小锚点都从这一份走） */
  AC.nodePorts = function (n) {
    return { left: anchor(n, 'left'), right: anchor(n, 'right') };
  };

  /** 返回三次贝塞尔的 4 个控制点。默认就是"从 a 的右边出、进 b 的左边"（a=输出方、b=输入方）。
      forcedFrom 只给拖线时的预览用：从输入端（左）起拖时，预览线要从左边出来跟着手走。
      edge（可选）= 这条线自己那个对象：路径只由两头的位置/进出口决定，纯平移缩放画布时那些都不变，
      所以挂个 WeakMap 缓存复用 —— 5000 条线每帧重算一遍、还每条 new 四个点对象，
      框选之后一拖就一顿的账有一半在这儿（2026-10-20 用户定的极端规模那一档）。
      挪了卡片的签名自己就变了，缓存不写进工程、也不会有"线停在老位置"这种事。 */
  var EDGE_PATH = new WeakMap();
  AC.edgePath = function (a, b, forcedFrom, forcedTo, edge) {
    var sides = [forcedFrom || 'right', forcedTo || 'left'];
    if (edge) {
      var hit = EDGE_PATH.get(edge);
      if (hit && hit.sig === (a.x + ',' + a.y + ',' + a.w + ',' + a.h + ',' +
        b.x + ',' + b.y + ',' + b.w + ',' + b.h + ',' + sides[0] + ',' + sides[1])) return hit.p;
    }
    var p0 = anchor(a, sides[0]);
    var p3 = anchor(b, sides[1]);
    var d = Math.hypot(p3.x - p0.x, p3.y - p0.y);
    var k = AC.clamp(d * 0.45, 24, 220);
    var n0 = SIDE_NORMAL[sides[0]], n1 = SIDE_NORMAL[sides[1]];
    var L = {
      from: sides[0], to: sides[1],
      p0: p0,
      p1: { x: p0.x + n0[0] * k, y: p0.y + n0[1] * k },
      p2: { x: p3.x + n1[0] * k, y: p3.y + n1[1] * k },
      p3: p3
    };
    if (edge) EDGE_PATH.set(edge, { sig: (a.x + ',' + a.y + ',' + a.w + ',' + a.h + ',' +
      b.x + ',' + b.y + ',' + b.w + ',' + b.h + ',' + sides[0] + ',' + sides[1]), p: L });
    return L;
  };

  /** 这一帧哪些连线该露出来（用户 2026-10-18 定的）：画布平时不铺一张网，线只在跟"你手上这件事"有关时出现 ——
        · 选中节点 A → 只露 A 连出去/连进来的那几根（A→C 亮，B→C 不亮）；
        · 选中节点 C → C 是汇进来的那头，所以 A→C、B→C 都露；
        · 什么也没选 → 露这一阵子刚连好的那几根（hot），到鼠标左键点画布空白处一起收掉；
        · 中键拖动只搬视野、不动选中，所以刚连好的那根一直露着。
      连着画两根线两根都算"刚连好"（hot 是攒着的，不是只记最后一根）。
      渲染和命中测试都问这一个函数：看不见的线也不该点得中，否则一剪子剪在看不见的东西上。 */
  /* 这份清单跟着「选中那串 / 选中的线 / 刚连好的那批 / 文档改动记号」缓存：
     平移缩放画布时这四样一个都没变，5000 条线就不必每帧重拼一遍（框选之后那一屏的账，
     有一半是这种重复劳动 —— 2026-10-20 实测：光算清单+算路径，视野里只有 3 张卡也要 12 毫秒一帧） */
  var EVIS = { sel: null, selE: null, hot: null, rev: -1, stamp: -1, out: null };

  AC.edgeVis = function (doc, sel, selEdges, hot) {
    /* 返回「这一帧要画的线」那份清单（不再是 id 字典）：5000 条线时画的那遍和点的那遍
       都只跟着清单走，不用每帧再把全表扫一遍。重复的（两头都选中）只留一次。 */
    var c = EVIS;
    if (c.out && c.sel === sel && c.selE === selEdges && c.hot === hot &&
      c.rev === doc._rev && c.stamp === doc._edgeStamp) return c.out;
    var out = [], seen = {}, i, j;
    function take(e) {
      if (!e || seen[e.id]) return;
      seen[e.id] = 1; out.push(e);
    }
    for (i = 0; i < (selEdges || []).length; i++) take(doc.edgeById(selEdges[i]));
    if (sel && sel.length) {
      for (i = 0; i < sel.length; i++) {
        var list = doc.adj(sel[i]);
        for (j = 0; j < list.length; j++) take(list[j]);
      }
    } else {
      for (var k in hot) if (hot[k]) take(doc.edgeById(k));
    }
    EVIS = { sel: sel, selE: selEdges, hot: hot, rev: doc._rev, stamp: doc._edgeStamp, out: out };
    return out;
  };

  AC.pointOnBezier = function (p, t) {
    var mt = 1 - t;
    return {
      x: mt * mt * mt * p.p0.x + 3 * mt * mt * t * p.p1.x + 3 * mt * t * t * p.p2.x + t * t * t * p.p3.x,
      y: mt * mt * mt * p.p0.y + 3 * mt * mt * t * p.p1.y + 3 * mt * t * t * p.p2.y + t * t * t * p.p3.y
    };
  };

  /* ---------------- 媒体节点（图片 / 视频）---------------- */

  function imageGlyph(ctx, x, y, w, h) {
    var r = Math.min(w, h) * 0.16;
    AC.roundRectPath(ctx, x, y, w, h, r);
    ctx.stroke();
    var cr = Math.min(w, h) * 0.1;
    ctx.beginPath();
    ctx.arc(x + w * 0.28, y + h * 0.3, cr, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x + w * 0.12, y + h * 0.8);
    ctx.lineTo(x + w * 0.38, y + h * 0.5);
    ctx.lineTo(x + w * 0.58, y + h * 0.72);
    ctx.lineTo(x + w * 0.74, y + h * 0.58);
    ctx.lineTo(x + w * 0.9, y + h * 0.8);
    ctx.stroke();
  }

  function videoGlyph(ctx, x, y, w, h) {
    AC.roundRectPath(ctx, x, y, w, h, Math.min(w, h) * 0.16);
    ctx.stroke();
    var cx = x + w / 2, cy = y + h / 2, s = Math.min(w, h) * 0.26;
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.6, cy - s);
    ctx.lineTo(cx + s, cy);
    ctx.lineTo(cx - s * 0.6, cy + s);
    ctx.closePath();
    ctx.fill();
  }

  /* 文本节点那颗：一个「T」—— 顶上一道横、中间一根竖，跟图片/视频那两颗同粗同高 */
  function textGlyph(ctx, x, y, w, h) {
    ctx.beginPath();
    ctx.moveTo(x + w * 0.12, y + h * 0.12);
    ctx.lineTo(x + w * 0.88, y + h * 0.12);
    ctx.moveTo(x + w * 0.5, y + h * 0.12);
    ctx.lineTo(x + w * 0.5, y + h * 0.9);
    ctx.stroke();
  }

  /* 「一键识别」名字行那颗：四角一个扫描框 + 中间一道横线（跟右键菜单那颗同一个意思，
     线条粗细、占的大小都跟 T / 图 / 视频那三颗同一档，四颗排在一排才不打架） */
  function scanGlyph(ctx, x, y, w, h) {
    var c = Math.min(w, h) * 0.3;
    ctx.beginPath();
    ctx.moveTo(x, y + c); ctx.lineTo(x, y); ctx.lineTo(x + c, y);
    ctx.moveTo(x + w - c, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + c);
    ctx.moveTo(x + w, y + h - c); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w - c, y + h);
    ctx.moveTo(x + c, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x, y + h - c);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x + w * 0.18, y + h * 0.5); ctx.lineTo(x + w * 0.82, y + h * 0.5);
    ctx.stroke();
  }

  function typeGlyph(ctx, type, x, y, w, h) {
    if (type === 'video') videoGlyph(ctx, x, y, w, h);
    else if (type === 'recog') scanGlyph(ctx, x, y, w, h);
    else if (type === 'text') textGlyph(ctx, x, y, w, h);
    else imageGlyph(ctx, x, y, w, h);
  }

  function uploadGlyph(ctx, cx, cy, s) {
    ctx.beginPath();
    ctx.moveTo(cx, cy + s * 0.42);
    ctx.lineTo(cx, cy - s * 0.42);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.3, cy - s * 0.12);
    ctx.lineTo(cx, cy - s * 0.44);
    ctx.lineTo(cx + s * 0.3, cy - s * 0.12);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.45, cy + s * 0.5);
    ctx.lineTo(cx + s * 0.45, cy + s * 0.5);
    ctx.stroke();
  }

  function drawMediaEmpty(ctx, node, M) {
    var L = M.L;
    ctx.strokeStyle = '#5a5a5a';
    ctx.fillStyle = '#5a5a5a';
    ctx.lineWidth = Math.max(0.6, L.icon * 0.055);
    ctx.lineJoin = 'round';
    if (node.type === 'video') videoGlyph(ctx, M.icon.x, M.icon.y, M.icon.w, M.icon.h);
    else imageGlyph(ctx, M.icon.x, M.icon.y, M.icon.w, M.icon.h);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#737373';
    ctx.font = L.hintFont + 'px ' + FONT_STACK;
    ctx.fillText(node.hint || '', node.x + node.w / 2, M.hint.y + M.hint.h / 2);

    ctx.font = '600 ' + L.pillFont + 'px ' + FONT_STACK;
    var label = node.uploadText || '上传';
    var tw = ctx.measureText(label).width;
    var gs = L.pillFont * 1.1, gap = L.pillFont * 0.45;
    var total = gs + gap + tw;
    var sx = node.x + (node.w - total) / 2;
    var cy = M.pill.y + M.pill.h / 2;

    ctx.fillStyle = '#fafafa';
    AC.roundRectPath(ctx, M.pill.x, M.pill.y, M.pill.w, M.pill.h, M.pill.h / 2);
    ctx.fill();

    ctx.fillStyle = '#0a0a0a';
    ctx.strokeStyle = '#0a0a0a';
    ctx.lineWidth = Math.max(0.6, gs * 0.09);
    uploadGlyph(ctx, sx + gs / 2, cy, gs);
    ctx.textAlign = 'left';
    ctx.fillText(label, sx + gs + gap, cy);
  }

  /** 节点上方标题的文字块与铅笔按钮位置（世界坐标），绘制和命中都用它。
      铅笔按参考截图量：墨宽 = 名字字号的 0.62 倍、离名字 0.36 倍，形状是「一支斜铅笔 + 底下一道短线」 */
  AC.labelRect = function (ctx, node) {
    /* 编组框的抬头另算一份（多一个成员数方块），但形状跟卡片那一行对齐：
       命中测试和就地改名框都读这一份，所以两边不用各认各的 */
    if (node.type === 'frame') return AC.groupLabelRect(ctx, node, 0);
    var L = AC.mediaLayout(node);
    var f = L.labelFont;
    ctx.font = '600 ' + f + 'px ' + FONT_STACK;
    /* 一定要先把基线钉成 alphabetic：actualBoundingBox* 那四个墨量是从"当前基线"往上/下量的，
       而 measureCtx 是共享的 —— 画别的东西时留在那儿的是 'middle' / 'top'，
       照着它算出来的行中心会整排往下掉半排（第一张卡跟后面几张还各不一样） */
    ctx.textBaseline = 'alphabetic';
    var m = ctx.measureText(node.name || '');
    var tw = m.width;
    var iconW = AC.isCard(node) ? f * 0.95 + f * 0.3 : 0;
    var x = node.x + L.labelInset;
    var h = f * 1.15;
    var y = node.y - L.labelGap - L.labelRise;
    var w = iconW + tw;
    /* 图标 / 铅笔跟名字"视觉居中"要的那条中线：拿这几个字的真墨量算（大写顶到基线 + 基线到尾巴），
       不是字号乘个系数 —— 换字体、中英混排，乘出来的中心就偏，看着就是图标浮在上头 */
    var asc = m.actualBoundingBoxAscent || f * 0.7;
    var dsc = m.actualBoundingBoxDescent || f * 0.05;
    var mid = y + f - (asc - dsc) / 2;            // 基线画在 y + f
    var pb = f * 0.82;                        // 24 格 viewBox 的盒子（墨占其中 x 3..21、y 3.5..20）
    var bx = x + w + f * 0.36 - pb * 3 / 24;  // 让墨的左边缘正好离名字 0.36 倍字号
    return {
      x: x, y: y, w: w, h: h, font: f, iconW: iconW, mid: mid,
      /* 名字文字自己的方块（类型图标右边）：就地改名的输入框要正好盖在它上面 */
      text: { x: x + iconW, y: y, w: tw, h: h },
      /* 整行 = 图标 + 名字 + 铅笔：双击这一行改名（卡片身体上的双击另有其事，不抢） */
      row: { x: x, y: y, w: bx + pb * 21 / 24 - x, h: h },
      penBox: { x: bx, y: mid - pb / 2, s: pb },
      pencil: { x: bx - f * 0.08, y: y, w: pb + f * 0.16, h: h }
    };
  };

  /** 文本卡片右上角那颗「展开」的方框（世界坐标）：大小和内缩都照提示词框右上角那颗 ——
      30 见方的热区、里面 17 的图标、离边框 15（面板是 padding 14 + 1 圈边）。
      跟视频条同一套规矩（videoChrome.place）：界面上 100%（默认档）以上屏幕上恒定，
      以下整颗跟卡片一起缩；卡片被拖大拖小也按它自己的比例走。
      渲染和抓取判定（hit.expandAt）共用这一个算法 —— 画在哪儿就只能点在哪儿。 */
  AC.expandRect = function (n, scale) {
    /* 识别卡那张：#512 起它和普通卡片一样**随画布等比缩放**（`AC.recogK` 恒为 1），
       所以这颗 ⤢ 用的是**世界像素**（30/17/15），跟着卡片一起变大变小。
       普通文本卡那颗还是跟卡片自己的宽度走（#132 定的那档） */
    if (n.recog) {
      var kr = AC.recogK(scale);
      var brx = 30 * kr, bir = 17 * kr;
      var bx = n.x + n.w - 15 * kr - brx, by = n.y + 15 * kr;
      return { x: bx, y: by, w: brx, h: brx,
        gx: bx + (brx - bir) / 2, gy: by + (brx - bir) / 2, gs: bir, line: 1.6 * kr };
    }
    var sm = Math.max(scale || AC.zoomBase(), AC.zoomBase());
    var k = (n.w / AC.TEXT_CARD_W) / sm;              // 基准屏幕像素 → 世界单位
    var box = 30 * k, inset = 15 * k, ink = 17 * k;
    var x = n.x + n.w - inset - box, y = n.y + inset;
    return { x: x, y: y, w: box, h: box,
      gx: x + (box - ink) / 2, gy: y + (box - ink) / 2, gs: ink, line: 1.6 * k };
  };

  /** 识别卡**里面左上角**那颗「一键识别」（用户 2026-10-20：从卡片下面那块面板挪进卡片，面板整个删了）。
      长相 = 面板上「匹配素材」那一格**点亮**的那档（.gp-pill.on）：高 28、左右内缩 11、圆角 = 半高、
      底 #fafafa、字 #111114 / 12.5 / 600、描边同色 #fafafa、悬停底变纯白，只有字不带图标。
      宽度按量出来的字宽现算（那颗本来就是"包着字"的胶囊，写死会露白或裁字）。
      那颗「一键识别」的世界尺寸按定稿像素算（`AC.recogK` —— #512 起恒为 1，所以这颗跟着卡片一起缩放）；
      内缩照右上角 ⤢ 的 15 —— 两颗在同一水平线上。渲染和抓取（hit.recogRunAt）共用这一个算法。 */
  AC.recogRunRect = function (n, scale, ctx) {
    var P = AC.RECOG.pill;
    var k = AC.recogK(scale);                         // #512：恒为 1 → 这几档就是世界像素，跟卡片一起缩放
    var h = P.h * k, pad = P.pad * k, fs = P.font * k, inset = 15 * k;
    var tw = 50 * k;                                  // 量不到 ctx 时的兜底（四个 12.5 的汉字）
    if (ctx) {
      ctx.font = P.weight + ' ' + fs + 'px ' + FONT_STACK;
      tw = ctx.measureText('一键识别').width || tw;
    }
    var x = n.x + inset, y = n.y + inset, w = pad * 2 + tw;
    return { x: x, y: y, w: w, h: h, r: h / 2, tx: x + pad, ty: y + h / 2, fs: fs, k: k, ring: 1 * k };
  };

  /** 「等待确认生成视频中」那句下面那颗「取消等待」（用户 2026-10-21 点名：这颗要长在卡片上，
      就是那句字底下，不是生成面板里那一颗）。跟那句字同一个基准钉在屏幕上（AC.genFontPx），
      长相照识别卡那颗胶囊的规矩：包着字、圆角 = 半高。渲染和抓取（hit.cancelWaitAt）共用这一个算法。
      用户 2026-10-23 #293 又要这一颗在「正在生成中」也长出来（那时叫「取消生成」）—— 字不一样宽，
      所以那颗的大小由**传进来的字**量出来，画和点仍旧共用这一个算法。 */
  AC.WAIT_CONFIRM = '等待确认生成视频中';
  /* #491 ④ 那一档要**跟"正常在等"分开写**：开着「自动发送」却没能把那句确认递上去（打字/提交那一手失败了），
     卡片上一句「等待确认生成视频中」分不出"在等他动手"还是"我们没办成"，他只能盯着一秒一秒过。
     底下那颗还是「取消等待」（两档都是"这一单还没开始出片"，停法一样）。 */
  AC.ASK_FAIL = '自动确认没递上去，豆包还在等';
  /* 豆包回一句「今日视频生成免费次数用完了」那一类：卡片就停在这句上（他 2026-10-23 点名要的原话），
     底下那颗「取消加载」由他自己点掉 —— 不许写成"正在生成中"骗他还在出片。 */
  AC.QUOTA_OUT = '账号免费额度次数已用完';
  /* C（#504）：豆包自己回了一句「视频生成失败，生成额度未扣除」—— 这一单不会再有结果，而且**没扣额度**。
     跟额度那一档分开写：那档是"今天不给你出了"，这档是"这一条它没做出来"，下一步要做的事不一样
     （换号 / 直接重发这一单）。底下那颗跟额度那一档同一个停法（这一单早没有结果可丢了）。 */
  AC.FAILED_OUT = '豆包说这一单生成失败';
  /* ③（#493）：等结果那一段里，**手里那枚门牌在抓包里一条返回都没带来过**、而这期间明明有返回被"返回体写着
     另一枚号"那道闸挡下（串号拦下）—— 这一单认错了门牌。这一档要把这件事当场写在卡片上，不许让他干等到
     预算用完只看一句红字：那条 2.4 秒的气泡他看不见（他说过"没注意看"），卡片那行字又必须跟"正常在等"分得开。
     ⚠ 只是**多告知一次**：等待预算 / 看门狗 / 该放手 一个字都不动，成果回来了照样收进这张卡。
     底下那颗照旧是「取消等待」（这一档也是"这一单我们不等了"，跟 WAIT_CONFIRM/ASK_FAIL 同一停法）。 */
  AC.NO_CHAT = '没找到这一单自己那条对话';
  AC.cancelWaitRect = function (n, scale, ctx, label) {
    var k = 1 / (scale || AC.zoomBase());        // 屏幕像素 → 世界单位（同那句字的 inv 换算）
    var fs = AC.genFontPx() * k, h = fs * 1.7, pad = fs * 0.8;
    var tw = fs * 4;                             // 量不到 ctx 时的兜底（四个汉字）
    if (ctx) {
      ctx.font = fs + 'px ' + FONT_STACK;
      tw = ctx.measureText(label || '取消等待').width || tw;
    }
    var w = pad * 2 + tw, x = n.x + n.w / 2 - w / 2;
    var y = n.y + n.h / 2 + fs * 1.15;           // 那句字下面一排（那句也是居中的，两颗在一条竖线上）
    return { x: x, y: y, w: w, h: h, r: h / 2, fs: fs, k: k };
  };

  /** 「取消等待」那一颗**到底画不画得下**（卡片小到塞不下两句就不长这颗）。
      渲染和抓取（hit.cancelWaitAt）共用这一份判据，否则就是"点得到看不见的东西"。
      返回那颗胶囊的世界方块；画不下返回 null。 */
  AC.waitConfirmUI = function (n, scale, ctx, words, label) {
    var sc = scale || AC.zoomBase(), inv = 1 / sc;
    if (!n || n.hidden || n.w * sc < AC.LOD_PX.label) return null;
    var fs = AC.genFontPx() * inv;
    ctx.font = fs + 'px ' + FONT_STACK;
    if (ctx.measureText(words || AC.WAIT_CONFIRM).width > n.w - 16 * inv) return null;
    if (n.h < fs * 1.6) return null;
    var R = AC.cancelWaitRect(n, sc, ctx, label);
    if (R.y + R.h > n.y + n.h - 4 * inv) return null;
    if (R.x < n.x + 4 * inv || R.x + R.w > n.x + n.w - 4 * inv) return null;
    return R;
  };

  /** 生成中卡片框内那句状态字（渲染和抓取那颗「取消」用的是**同一份**，别两处各写各的）：
      排队那一档写"前面还有 N 单"，豆包还在等确认那一档写「等待确认生成视频中」。
      文本卡这一档叫「正在反推中」（用户 2026-10-24 点名：反推的过程也要有个像图片那样的提示）。 */
  AC.genWords = function (node, ahead, note) {
    var words = node.type === 'video' ? '视频正在生成中' : node.type === 'text' ? '正在反推中' : '图片正在生成中';
    if (ahead > 0) words = '排队中：前面还有 ' + ahead + ' 单';
    if (note) words = note;
    return words;
  };
  /** 那颗的名字跟着那句状态走：还在等他回确认 = 「取消等待」；豆包已经在出片 = 「取消生成」；
      豆包说额度用完了、卡片停在那句上 = 「取消加载」（点掉才回到能重新发的样子）；
      文本卡那句是「正在反推中」，这颗就叫「取消反推」—— 一个字一个意思，别一处说反推一处说生成。
      ③（#493）那一档「没找到这一单自己那条对话」也走「取消等待」：停的是同一件事 —— 这一单我们不等了。 */
  AC.cancelLabel = function (note, kind) {
    if (note === AC.WAIT_CONFIRM || note === AC.ASK_FAIL || note === AC.NO_CHAT) return '取消等待';
    if (note === AC.QUOTA_OUT || note === AC.FAILED_OUT) return '取消加载';
    return kind === 'text' ? '取消反推' : '取消生成';
  };

  /** ⤢ 那颗：照 ICONS.expand（提示词框右上角同一颗）的四条路径画 ——
      左上、右下两个折角 + 沿对角线朝外的两小段。换算自 24 格 viewBox 的 4..20。 */
  function expandGlyph(ctx, x, y, s) {
    var a = 0.167, b = 0.375, c = 0.417;
    ctx.beginPath();
    ctx.moveTo(x + s * b, y + s * a); ctx.lineTo(x + s * a, y + s * a); ctx.lineTo(x + s * a, y + s * b);
    ctx.moveTo(x + s * (1 - b), y + s * (1 - a)); ctx.lineTo(x + s * (1 - a), y + s * (1 - a)); ctx.lineTo(x + s * (1 - a), y + s * (1 - b));
    ctx.moveTo(x + s * a, y + s * a); ctx.lineTo(x + s * c, y + s * c);
    ctx.moveTo(x + s * (1 - a), y + s * (1 - a)); ctx.lineTo(x + s * (1 - c), y + s * (1 - c));
    ctx.stroke();
  }

  /** 卡片里那条滚动条的"槽"（世界坐标）：粗细**钉死在屏幕上**（9 屏幕像素，画布怎么缩放都不变，
      用户 2026-10-21 #223 点名 —— DOM 里那条自带的本来就是 9 CSS 像素、永远不变；
      以前这张画的是"100% 以上恒定、以下跟卡片一起缩"，一缩小两条就不一样了，看着像同一根条子忽然变细。
      名字那一行（#217）也是这个口径）。
      位置（用户 2026-10-24 #308 拿红线点的）：**右沿跟右上角那颗 ⤢ 的右沿对齐**。
      以前贴在"能写字那块的右沿"，那一沿比 ⤢ 的右沿更靠右，两条看着一高一低错位。 */
  AC.textBarRect = function (n, scale) {
    var sc = scale || AC.zoomBase();
    var TI = AC.textInner(n);
    var k = 1 / sc;
    var slot = 9 * k, edge = 2 * k;
    /* 用户 2026-10-24 拿红线点的位置：这条槽的**右沿**跟右上角那颗 ⤢ 的右沿对齐，
       不再是"能写字那块的右沿"（那个比 ⤢ 的右沿更靠右，两条看着错位） */
    var ex = AC.expandRect(n, sc);
    var sx = ex.x + ex.w - slot;
    return { x: sx, y: TI.y, w: slot, h: TI.h, thumbX: sx + edge, thumbW: slot - edge * 2 };
  };

  /** 只画滑块：CSS 那条的轨道本来就是透明的，画出来反而多一层底 */
  function drawTextBar(ctx, node, textH, innerH, sc) {
    var B = AC.textBarRect(node, ctx.__scale || 1);
    var th = Math.max(B.h * 0.16, B.h * innerH / textH);
    var ty = B.y + (B.h - th) * (sc / Math.max(1, textH - innerH));
    ctx.fillStyle = '#3a3a45';
    AC.roundRectPath(ctx, B.thumbX, ty, B.thumbW, th, B.thumbW / 2);
    ctx.fill();
  }

  var MODEL_BADGE_THEME = {
    doubao: { label: '豆包', bg: 'rgba(59,130,246,.16)', border: 'rgba(96,165,250,.36)', fg: '#93c5fd' },
    muse:   { label: 'Muse', bg: 'rgba(168,85,247,.16)', border: 'rgba(192,132,252,.36)', fg: '#d8b4fe' },
    api:    { label: 'API',  bg: 'rgba(16,185,129,.16)', border: 'rgba(52,211,153,.36)', fg: '#6ee7b7' },
    dola:   { label: 'DOLA', bg: 'rgba(255,255,255,.09)', border: 'rgba(255,255,255,.20)', fg: '#d4d4d8' },
    gpt:    { label: 'GPT',  bg: 'rgba(255,255,255,.09)', border: 'rgba(255,255,255,.20)', fg: '#d4d4d8' }
  };

  /** 已出结果的卡片右上角型号徽标数据（未出图/本地导入/一键识别卡不显示） */
  AC.nodeModelBadge = function (node) {
    if (!node || !AC.isCard(node) || node.recog) return null;
    if (AC.isMedia(node)) {
      if (!node.src || (!node.genBy && node.made !== 'gen')) return null;
    } else if (node.type === 'text') {
      if (!(node.text && node.genBy)) return null;
    } else {
      return null;
    }
    var gb = node.genBy || ((node.made === 'gen' && node.gen) ? { chan: node.gen.chan || 'doubao', model: node.gen.model || '' } : null);
    if (!gb) return null;
    var ch = String(gb.chan || 'doubao').toLowerCase();
    var th = MODEL_BADGE_THEME[ch] || { label: ch, bg: 'rgba(255,255,255,.09)', border: 'rgba(255,255,255,.20)', fg: '#d4d4d8' };
    var m = String(gb.model || '').trim();
    var text = th.label;
    if (ch === 'muse') {
      text = m ? ('Muse · ' + m) : 'Muse';
    } else if (ch === 'api') {
      text = m ? ('API · ' + m) : (gb.accName ? ('API · ' + gb.accName) : 'API');
    } else if (m) {
      text = th.label + ' · ' + m;
    }
    return { chan: ch, text: text, bg: th.bg, border: th.border, fg: th.fg };
  };

  function drawModelBadge(ctx, node, R) {
    var badge = AC.nodeModelBadge(node);
    if (!badge) return;
    var L = AC.mediaLayout(node);
    var rightEdge = node.x + node.w - L.labelInset;
    var minLeft = R.row.x + R.row.w + R.font * 0.6;
    var avail = rightEdge - minLeft;
    if (avail < R.font * 2.4) return;
    ctx.save();
    var bf = Math.max(9, R.font * 0.78);
    ctx.font = '600 ' + bf + 'px ' + FONT_STACK;
    var padX = bf * 0.62;
    var maxTextW = Math.max(0, avail - padX * 2);
    var label = badge.text;
    if (ctx.measureText(label).width > maxTextW) {
      while (label.length > 1 && ctx.measureText(label + '…').width > maxTextW) {
        label = label.slice(0, -1);
      }
      label = label + '…';
    }
    var tw = ctx.measureText(label).width;
    var bw = Math.min(avail, tw + padX * 2);
    var bh = R.font * 1.12;
    var bx = rightEdge - bw;
    var by = R.mid - bh / 2;
    ctx.fillStyle = badge.bg;
    AC.roundRectPath(ctx, bx, by, bw, bh, bh / 2);
    ctx.fill();
    ctx.strokeStyle = badge.border;
    ctx.lineWidth = Math.max(0.6, 1 / (ctx.__scale || 1));
    ctx.stroke();
    ctx.fillStyle = badge.fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, bx + bw / 2, R.mid);
    ctx.restore();
  }

  /** 名字那一行。平时灰 #a1a1a1，鼠标碰到 → 纯白 + 露出铅笔（两张参考截图对上）；
      正在就地改名时整行让给那个输入框（图标、铅笔都不画），否则字会重影一层 */
  function drawMediaLabel(ctx, node, opts) {
    if (!node.name) return;
    if (opts && opts.nameEditing === node.id) return;
    var hot = !!(opts && opts.hoverLabel === node.id);
    var sel = isSelId(opts, node.id);
    var R = AC.labelRect(ctx, node);
    var f = R.font;
    var col = hot ? '#ffffff' : '#a1a1a1';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    var tx = R.x;
    if (AC.isCard(node)) {
      var gs = f * 0.95;
      ctx.fillStyle = col;
      ctx.strokeStyle = col;
      ctx.lineWidth = Math.max(0.6, gs * 0.08);
      typeGlyph(ctx, node.recog ? 'recog' : node.type, tx, R.mid - gs * 0.82 / 2, gs, gs * 0.82);
      tx += gs + f * 0.3;
    }
    ctx.fillStyle = col;
    ctx.font = '600 ' + f + 'px ' + FONT_STACK;
    ctx.fillText(node.name, tx, R.y + f);

    if (sel || hot) drawPenGlyph(ctx, R.penBox, hot ? '#ffffff' : '#a1a1a1');
    drawModelBadge(ctx, node, R);
  }

  /** 名字右边那颗铅笔（选中或悬停才露）：斜铅笔 = 右上一个半圆头 → 笔身一路到左下 →
      三笔折出笔尖 → 闭合，底下那道短线是"笔划出来的痕"（参考截图上就有，别省）。
      卡片和编组框的抬头共用这一颗。 */
  function drawPenGlyph(ctx, p, col) {
    var k = p.s / 24, Q = Math.PI / 4;
    ctx.strokeStyle = col;
    ctx.lineWidth = Math.max(0.6, k * 2);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(p.x + 16.5 * k, p.y + 3.5 * k);
    ctx.arc(p.x + 18 * k, p.y + 5 * k, 2.1215 * k, -Q * 3, Q, false);
    ctx.lineTo(p.x + 7 * k, p.y + 19 * k);
    ctx.lineTo(p.x + 3 * k, p.y + 20 * k);
    ctx.lineTo(p.x + 4 * k, p.y + 16 * k);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(p.x + 12 * k, p.y + 20 * k);
    ctx.lineTo(p.x + 21 * k, p.y + 20 * k);
    ctx.stroke();
    ctx.lineCap = 'butt';
  }

  /* ---------------- 编组框的抬头：叠层图标 + 编组N + 铅笔 + 成员数小方块 ----------------
     字号跟卡片名字那一行同一档（AC.labelFontOf 钉死，把框拖大拖小都不改字号），画在框顶上面那条带里。
     平时 #737373（两张截图量的），鼠标碰到转纯白 + 露铅笔、双击改名 —— 跟图片节点那一行一模一样（用户 2026-10-19 点名）。 */
  AC.groupLabelRect = function (ctx, f, count) {
    var fs = AC.labelFontOf();
    ctx.font = '600 ' + fs + 'px ' + FONT_STACK;
    /* 跟 labelRect 同一个坑：measureCtx 是全app共享的，上一次绘制留在上面的 'middle'/'top'
       会把 actualBoundingBox* 那四个墨量整排搬下半格，先钉回 alphabetic */
    ctx.textBaseline = 'alphabetic';
    var name = String(f.name || '');
    var m = ctx.measureText(name);
    var tw = m.width;
    var asc = m.actualBoundingBoxAscent || fs * 0.7;
    var dsc = m.actualBoundingBoxDescent || fs * 0.05;
    var icon = fs * 0.95;
    var y = f.y - AC.GROUP_LABEL_GAP - fs * 1.15;
    var tx = f.x + icon + fs * 0.3;
    var mid = y + fs - (asc - dsc) / 2;    // 名字真墨的竖直中心：图标、铅笔、方块都照这条线摆
    /* 铅笔那一格跟 labelRect 同一个算法（0.82 的 24 格盒子、离名字 0.36 倍字号）——
       两边"悬停露出来的那颗"才会在同一档位置上 */
    var pb = fs * 0.82;
    var bx = tx + tw + fs * 0.36 - pb * 3 / 24;
    var penR = bx + pb * 21 / 24;
    ctx.font = (fs * 0.85) + 'px ' + FONT_STACK;
    var cw = ctx.measureText(String(count)).width;
    var bw = Math.max(fs * 1.15, cw + fs * 0.7), bh = fs * 1.35;
    return {
      font: fs, icon: icon, x: f.x, y: y, h: fs * 1.15, mid: mid,
      text: { x: tx, y: y, w: tw },
      /* 成员数那块排在铅笔后面；它不算进 row —— 双击改名只认「图标 + 名字 + 铅笔」那一段 */
      badge: { x: penR + fs * 0.55, y: mid - bh / 2, w: bw, h: bh, r: fs * 0.3 },
      row: { x: f.x, y: y, w: penR - f.x, h: fs * 1.15 },
      penBox: { x: bx, y: mid - pb / 2, s: pb },
      pencil: { x: bx - fs * 0.08, y: y, w: pb + fs * 0.16, h: fs * 1.15 }
    };
  };

  function drawGroupLabel(ctx, f, opts) {
    if (opts && opts.nameEditing === f.id) return;      // 正在改名：整行让给输入框，别再画一层字
    var count = (opts.groupCounts && opts.groupCounts[f.id]) || 0;
    var R = AC.groupLabelRect(ctx, f, count);
    var hot = !!(opts && opts.hoverLabel === f.id);
    var col = hot ? '#ffffff' : '#737373';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    /* 叠层图标：上面一个菱形 + 底下两道"层"的折线（截图左上那颗 ≋） */
    var s = R.icon, ix = f.x, iy = R.mid - s * 0.5;
    var cx = ix + s / 2, q = s * 0.28, step = s * 0.26;
    ctx.strokeStyle = col;
    ctx.lineWidth = Math.max(0.5, s * 0.06);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(cx, iy); ctx.lineTo(ix + s, iy + q); ctx.lineTo(cx, iy + q * 2); ctx.lineTo(ix, iy + q);
    ctx.closePath();
    ctx.stroke();
    for (var t = 1; t <= 2; t++) {
      ctx.beginPath();
      ctx.moveTo(ix, iy + q + step * t); ctx.lineTo(cx, iy + q * 2 + step * t); ctx.lineTo(ix + s, iy + q + step * t);
      ctx.stroke();
    }
    ctx.fillStyle = col;
    ctx.font = '600 ' + R.font + 'px ' + FONT_STACK;
    ctx.fillText(String(f.name || ''), R.text.x, R.y + R.font);
    if (hot) drawPenGlyph(ctx, R.penBox, col);
    /* 成员数：截图那块是 #262626 的圆角小方块 + 纯白数字 */
    var B = R.badge;
    ctx.fillStyle = '#262626';
    AC.roundRectPath(ctx, B.x, B.y, B.w, B.h, B.r);
    ctx.fill();
    ctx.fillStyle = '#fafafa';
    ctx.font = (R.font * 0.85) + 'px ' + FONT_STACK;
    ctx.textAlign = 'center';
    ctx.fillText(String(count), B.x + B.w / 2, B.y + B.h / 2 + R.font * 0.85 * 0.36);
    ctx.textAlign = 'left';
  }

  /** 编组框能拖的几条边：上下在边的中点，左右排在 1/4 和 3/4 处 ——
      左右那两条边的中点是框的输入/输出端（连线要落在那儿），两根白条不能让在同一格。
      渲染画这一份、命中测这一份，不会两边各算一套。 */
  AC.groupEdges = function (f) {
    return [
      { id: 'n', x: f.x + f.w / 2, y: f.y, dir: 'h' },
      { id: 's', x: f.x + f.w / 2, y: f.y + f.h, dir: 'h' },
      { id: 'w', x: f.x, y: f.y + f.h * 0.25, dir: 'v' },
      { id: 'w', x: f.x, y: f.y + f.h * 0.75, dir: 'v' },
      { id: 'e', x: f.x + f.w, y: f.y + f.h * 0.25, dir: 'v' },
      { id: 'e', x: f.x + f.w, y: f.y + f.h * 0.75, dir: 'v' }
    ];
  };

  /** 白条在屏幕上的长度和粗细（跟四角那段白弧同一档：不跟着画布缩放变粗细） */
  AC.GROUP_EDGE_LEN = 26;
  AC.GROUP_EDGE_T = 6;

  /** 选中编组框时四条边中点那根白条：拖它就能把框往那个方向延伸或收回来。
      画多大就能点多大（hit.groupEdgeAt 用的是同一份 AC.groupEdges + 这两个数） */
  function drawGroupEdges(ctx, f, inv) {
    var es = AC.groupEdges(f);
    var L = AC.GROUP_EDGE_LEN * inv, T = AC.GROUP_EDGE_T * inv;
    ctx.fillStyle = '#ffffff';
    for (var i = 0; i < es.length; i++) {
      var e = es[i], w = e.dir === 'h' ? L : T, h = e.dir === 'h' ? T : L;
      AC.roundRectPath(ctx, e.x - w / 2, e.y - h / 2, w, h, Math.min(w, h) / 2);
      ctx.fill();
    }
  }

  /** 每个编组框里有几张卡片。每帧算一次（一遍扫全部节点），别在画每个框时再各扫一遍 */
  AC.groupCounts = function (doc) {
    var out = {};
    for (var i = 0; i < doc.nodes.length; i++) {
      var g = doc.nodes[i].groupId;
      if (g) out[g] = (out[g] || 0) + 1;
    }
    return out;
  };

  /* ⊕ 那一颗本体（圆底 + 白描边 + 一横一竖）：卡片自己的左右两颗、多选共用那颗都画这一个 */
  function drawDotGlyph(ctx, x, y, r, p, mag) {
    var d = r * 2 * (0.55 + 0.45 * p) * (1 + 0.18 * mag);
    ctx.save();
    ctx.globalAlpha = p;
    ctx.beginPath();
    ctx.arc(x, y, d / 2, 0, Math.PI * 2);
    ctx.fillStyle = '#0a0a0a';
    ctx.fill();
    ctx.strokeStyle = '#fafafa';
    ctx.lineWidth = Math.max(0.8, r * 2 * 0.055) * (1 + 0.45 * mag);
    ctx.stroke();
    var arm = d * 0.23;
    ctx.beginPath();
    ctx.moveTo(x - arm, y); ctx.lineTo(x + arm, y);
    ctx.moveTo(x, y - arm); ctx.lineTo(x, y + arm);
    ctx.stroke();
    ctx.restore();
  }

  /* 多选共用的那两颗 ⊕：左 = 这几张的总输入端、右 = 总输出端（同一档大小、都在包围盒竖直正中） */
  function drawHubDot(ctx, hub, p) {
    drawDotGlyph(ctx, hub.in.x, hub.in.y, hub.r, p, 0);
    drawDotGlyph(ctx, hub.out.x, hub.out.y, hub.r, p, 0);
  }

  function drawAddDots(ctx, node, p, pointer, hub) {
    AC.dotSides(node).forEach(function (side) {
      /* 多选共用那两颗一出现，选中那几张卡**左右各自那颗都不画了**（画和点得到同一份判据，
         不然会出现"看不见的钮还点得着"）；要单独连某一张，只选那一张 */
      if (hub && hub.set[node.id]) return;
      /* 圆心 = 磁吸之后的位置（光标进到六颗按钮那么大内会往光标那边靠）；
         呼出时是"长出来"，所以直径再乘一档进度。a.r 是跟着卡片大小走的世界半径 */
      var a = AC.dotAnchor(node, side, pointer);
      drawDotGlyph(ctx, a.x, a.y, a.r, p, a.mag);
    });
  }

  /* 生成中的骨架微光（skeleton shimmer）：整张卡盖一层深灰底，再用一条**斜向**柔光亮带从左扫到右，
     1.6 秒一趟。两端透明、中间只有 13% 白，所以是"微光"而不是一块白斑在飘。
     盖住旧图/占位图是有意的 —— 正在重做的卡片还留着上一版的样子，用户分不清哪张是新的。
     框内正中写一句"图片/视频正在生成中"：光有微光看不出这一单是在做图还是在做片。
     顶部不再画进度条 —— 豆包不给百分比，那条只能自己编，看着反而像精确进度。 */
  /* 生成中框内那句话的字号：**屏幕上钉死 16 像素**（用户 2026-10-21 #206：加载画面的文字要永远读得清，
     不随画布缩放改变）—— 这一句跟卡片名字那一行**不是一套路**：名字那一行是世界尺寸，
     缩放画布时跟卡片一起放大缩小（#239），所以两句只在 100% 那一档一样大。
     基准取 labelFontBase()（= 16 ÷ 默认缩放 的世界字号）换算回屏幕像素 = 16；调用方再乘 inv 换到世界里画。 */
  AC.genFontPx = function () { return Math.round(AC.labelFontBase() * AC.zoomBase() * 10) / 10; };

  function drawGenSkeleton(ctx, node, inv, now, ahead, note) {
    var x = node.x, y = node.y, w = node.w, h = node.h;
    ctx.save();
    AC.roundRectPath(ctx, x, y, w, h, node.radius);
    ctx.clip();
    ctx.fillStyle = '#1d1d20';
    ctx.fillRect(x, y, w, h);
    var ph = (now % 1600) / 1600;                       // 0~1 一趟
    var bw = Math.max(60 * inv, w * 0.5);               // 亮带宽度
    var cx = x - bw + ph * (w + bw * 2);                // 从左外进、到右外出
    var g = ctx.createLinearGradient(cx - bw / 2, y, cx + bw / 2, y + h * 0.9);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(.5, 'rgba(255,255,255,.13)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    var words = AC.genWords(node, ahead, note);
    /* 字号按屏幕像素恒定（缩到很小也读得清这句），但放不下就整句不写，别把字裁成半个 */
    if (w * (ctx.__scale || 1) >= AC.LOD_PX.label) {
      var fs = AC.genFontPx() * inv;
      ctx.font = fs + 'px ' + FONT_STACK;
      if (ctx.measureText(words).width <= w - 16 * inv && h >= fs * 1.6) {
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(255,255,255,.72)';
        ctx.fillText(words, x + w / 2, y + h / 2);
        /* 那句字下面那颗「取消等待」/「取消生成」（用户 2026-10-23 #293：正在生成中也要有一颗能结束，
           别让他对着一直加载的卡片没办法）。豆包那边确实停不下来 —— 这颗停的是**我们这一单**：
           不再等结果、卡片退出加载态，晚到的成果不往这张卡上写（要捞回来右键「回传视频」）。
           画得下那句字才画这颗，判据跟抓取是同一份（AC.waitConfirmUI）。 */
        var cw = AC.waitConfirmUI(node, 1 / inv, ctx, words, AC.cancelLabel(note, node.type));
        if (cw) {
          ctx.fillStyle = '#fafafa';
          AC.roundRectPath(ctx, cw.x, cw.y, cw.w, cw.h, cw.r);
          ctx.fill();
          ctx.fillStyle = '#111114';
          ctx.font = '600 ' + cw.fs + 'px ' + FONT_STACK;
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(AC.cancelLabel(note, node.type), cw.x + cw.w / 2, cw.y + cw.h / 2);
        }
      }
    }
    ctx.restore();
  }

  /* 拉线时线头压在卡片里面（**任意区域**，不只是锚点附近）：整圈边框上一道白光从左扫到右 ——
     用户 2026-10-18 要的这个"流光"，做法是**拿移动渐变当描边色**：一圈 stroke 一次画完，
     亮带走到哪儿哪儿亮，两头透明，所以看得见的是"扫过去"而不是一圈死白边。
     一次画两遍：外面 9px 的柔光是"光"的那层，里面 3px 才是亮芯（只画细线看着像条边，不像光）。 */
  var SWEEP_MS = 1150;               // 一趟扫多久
  AC.SWEEP_MS = SWEEP_MS;

  /** 线头此刻压在谁家里（源卡片自己不算 —— 这个动效是告诉用户"要接到哪张"）。
      用真实鼠标位 rawX/rawY，不用吸附后的 x/y：线头一吸住就钉死了，卡片会一直亮着不走。
      只认**卡片**：线头压在编组框的空地上不亮框 —— 用户 2026-11-07 02:1x 说「连线触碰到编组框的
      流光效果也去掉」，11-07 凌晨补的那一支已撤（`topNodeAt` 本来就跳过 frame，所以这里不用再判）。 */
  AC.sweepTargetAt = function (doc, c) {
    if (!c) return null;
    var px = c.rawX === undefined ? c.x : c.rawX;
    var py = c.rawY === undefined ? c.y : c.rawY;
    var n = AC.topNodeAt(doc, { x: px, y: py });
    if (!n || !AC.isCard(n) || n.locked || n.id === c.fromId) return null;
    return n;
  };

  function drawTouchSweep(ctx, n, inv, now) {
    var ph = (now % SWEEP_MS) / SWEEP_MS;                 // 0~1 一趟
    var bw = Math.max(64 * inv, n.w * 0.42);              // 亮带宽度（跟着卡片宽走，远近同一口气）
    var cx = n.x - bw + ph * (n.w + bw * 2);              // 从左外进、到右外出
    var g = ctx.createLinearGradient(cx - bw, n.y, cx + bw, n.y);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(.42, 'rgba(255,255,255,.5)');
    g.addColorStop(.5, 'rgba(255,255,255,1)');
    g.addColorStop(.58, 'rgba(255,255,255,.5)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.save();
    ctx.strokeStyle = g;
    ctx.globalAlpha = .35;
    ctx.lineWidth = 9 * inv;
    AC.roundRectPath(ctx, n.x, n.y, n.w, n.h, n.radius);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.lineWidth = 3 * inv;
    AC.roundRectPath(ctx, n.x, n.y, n.w, n.h, n.radius);
    ctx.stroke();
    ctx.restore();
  }

  /* r 由 drawNode 算好传进来（世界尺寸），裁切和描边都用它，两处规则一处说了算 */
  /* 视频控制条：画面底部压一层暗渐变，上面排白色图形（样式照用户给的截图）。
     尺寸全按屏幕像素恒定，所以每个数都乘 inv（= 1/缩放）—— 卡片放大缩小，控件不该跟着变胖。
     位置由 AC.vbarLayout 一个人说了算，命中测试（hit.js）调的是同一个函数，
     这样"看到的钮"和"点得中的钮"永远是一个地方。 */
  function drawVideoBar(ctx, node, inv, media, opts) {
    var L = AC.vbarLayout(node, ctx.__scale || 1);
    if (!L.show) return false;
    /* 卡片被拖大/拖小时，条上所有东西按同一个倍数一起变；画布缩到 100% 以下时整排跟卡片一起缩小
       （而不是藏掉某几颗 —— 用户 2026-10-15 要"低于 100% 也还得有这六件套"）。
       L.u 就是这一排的"1 基准像素 = 多少世界单位 × 缩放"，乘进 inv 之后下面所有 * inv 自动跟着走；
       位置由 AC.vbarLayout 一个人说了算，这里只管画 */
    inv = inv * (L.u || 1);
    var x = node.x, y = node.y, w = node.w, h = node.h;
    var V = AC.VBAR;
    ctx.save();
    AC.roundRectPath(ctx, x, y, w, h, node.radius);
    ctx.clip();
    /* 压暗的那一层跟着这一排走：排抬高了，要是还照旧"到卡片底边才最黑"，
       白色图标就落在偏淡的一段上，亮画面会把它们吃掉。所以最黑处放在排的中线，往下保持。 */
    var rowC = L.line.y, bandTop = rowC - V.barH * 1.15 * inv;
    var gg = ctx.createLinearGradient(0, bandTop, 0, y + h);
    var mid = AC.clamp((rowC - bandTop) / (y + h - bandTop), 0.05, 0.95);
    gg.addColorStop(0, 'rgba(0,0,0,0)');
    gg.addColorStop(mid, 'rgba(0,0,0,.60)');
    gg.addColorStop(1, 'rgba(0,0,0,.66)');
    ctx.fillStyle = gg;
    ctx.fillRect(x, bandTop, w, y + h - bandTop);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5 * inv;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    /* 悬停反馈：鼠标压在哪颗按钮上，就在它底下垫一片暗底（用户截图 2/3/4）。
       平时（截图 1）这些图标就是纯白图形、没有底。尺寸同样按屏幕像素恒定。 */
    var hov = opts && opts.videoHover && opts.videoHover.id === node.id ? opts.videoHover.part : null;
    if (hov && hov !== 'fs') {
      var hc = hov === 'play' ? L.play : (hov === 'mute' ? L.vol : L.shot);
      ctx.beginPath();
      ctx.arc(hc.x, hc.y, (hov === 'play' ? V.hoverRPlay : V.iconD / 2 + V.hoverPad) * inv, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(12,12,14,.74)';
      ctx.fill();
    }

    /* 播放 / 暂停：尺寸照用户 2026-10-14 那两张悬停截图量出来的比例（暗圆直径 ≈ 图形的 1.8~2 倍，
       暂停是两根分得很开的圆头粗竖条）。之前图形只占圆的三分之一，所以"被鼠标碰到"的样子不对。
       更要紧的是：上面那颗悬停暗底把 fillStyle 留在了暗色上 —— 不换回白，图形就画在同色暗底上，
       一悬停播放/暂停就"消失"了（用户说的样式不对，根因是这一句）。 */
    var p = L.play, T = V.tri, B = V.pbr;
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#ffffff';
    if (node.playing) {
      for (var bi = 0; bi < 2; bi++) {
        AC.roundRectPath(ctx, p.x + (bi ? B.off : -B.off) * inv - B.w / 2 * inv,
          p.y - B.half * inv, B.w * inv, B.half * 2 * inv, B.w / 2 * inv);
        ctx.fill();
      }
    } else {
      /* 描一遍同色、圆角接头 = 三角形三个角是圆的（截图里就不是硬尖角） */
      ctx.beginPath();
      ctx.moveTo(p.x - T.back * inv, p.y - T.half * inv);
      ctx.lineTo(p.x + T.fwd * inv, p.y);
      ctx.lineTo(p.x - T.back * inv, p.y + T.half * inv);
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = 3 * inv;
      ctx.stroke();
      ctx.lineWidth = 1.5 * inv;
    }

    /* 时间：走过的 / 总长 */
    var dur = (media && media.duration) || 0, cur = (media && media.currentTime) || 0;
    ctx.font = (V.font * inv) + 'px ' + FONT_STACK;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255,255,255,.92)';
    if (L.cur) { ctx.textAlign = 'left'; ctx.fillText(AC.fmtTime(cur), L.cur.x, L.cur.y + L.cur.h / 2); }
    if (L.tot) { ctx.textAlign = 'right'; ctx.fillText(AC.fmtTime(dur), L.tot.x + L.tot.w, L.tot.y + L.tot.h / 2); }

    /* 进度条：底一道半透明、走过的一道白、上面一颗圆钮 */
    var t = L.track, frac = dur ? Math.max(0, Math.min(1, cur / dur)) : 0;
    ctx.fillStyle = 'rgba(255,255,255,.30)';
    AC.roundRectPath(ctx, t.x, t.y, t.w, t.h, t.h / 2); ctx.fill();
    if (frac > 0) {
      ctx.fillStyle = '#ffffff';
      AC.roundRectPath(ctx, t.x, t.y, Math.max(t.h, t.w * frac), t.h, t.h / 2); ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(t.x + t.w * frac, t.y + t.h / 2, V.knob / 2 * inv, 0, Math.PI * 2);
    ctx.fill();

    /* 音量：喇叭 + 一道声波（静音换成一道叉）。整颗图形宽高 ≈ 1:1、和播放那颗一样高 ——
       照用户 2026-10-14 那条整条参考图量的（播放 31×43、喇叭 48×47、截图 52×52、两颗之间空 67）。
       图形重心天生偏右（喇叭口在左、声波在右），所以整体往左挪一点才压在圆心上。 */
    var v = L.vol, vr = v.r, vx = v.x - vr * 0.175, mute = !media || media.muted || !media.volume;
    ctx.beginPath();
    ctx.moveTo(vx - vr * 0.75, v.y - vr * 0.32);
    ctx.lineTo(vx - vr * 0.25, v.y - vr * 0.32);
    ctx.lineTo(vx + vr * 0.35, v.y - vr * 0.9);
    ctx.lineTo(vx + vr * 0.35, v.y + vr * 0.9);
    ctx.lineTo(vx - vr * 0.25, v.y + vr * 0.32);
    ctx.lineTo(vx - vr * 0.75, v.y + vr * 0.32);
    ctx.closePath();
    ctx.fill();
    ctx.lineWidth = 2 * inv;
    if (mute) {
      ctx.beginPath();
      ctx.moveTo(vx + vr * 0.62, v.y - vr * 0.45); ctx.lineTo(vx + vr * 1.18, v.y + vr * 0.45);
      ctx.moveTo(vx + vr * 1.18, v.y - vr * 0.45); ctx.lineTo(vx + vr * 0.62, v.y + vr * 0.45);
      ctx.stroke();
    } else {
      ctx.beginPath(); ctx.arc(vx + vr * 0.35, v.y, vr * 0.75, -0.9, 0.9); ctx.stroke();
    }
    /* 截图：一颗**相机**，形状照他 2026-10-21 给的那张参考图量的（图里墨迹 44×36，笔画 4 格）：
       机身 44×31 竖直居中在这一行上、四角圆 4 格；机顶那颗凸起宽 12 格、高出机身 5 格、**居中**（我上一版画偏了）；
       镜头是个圆环，圆心就在机身正中、外径 16 格；参考图上**没有**闪光灯那颗点。
       机身和凸起是**一条连着的轮廓**（参考图里机身顶边在凸起底下是断开的，不是叠两条线）。
       整颗宽还是 2×cr，所以这一排的间距、六件套大小关系（#86/#87 定稿）一点没动。 */
    var c = L.shot, cr = c.r * 0.92, u = cr / 22;
    var bx = 22 * u, by = 15.5 * u, k = 4 * u;            // 机身：半宽 / 半高 / 圆角
    var wx = 6 * u, wy = 20.5 * u, wk = 1.6 * u;          // 机顶凸起：半宽 / 顶边高度 / 顶角圆
    ctx.lineWidth = 2.2 * inv;
    ctx.beginPath();
    ctx.moveTo(c.x - wx, c.y - wy + wk);
    ctx.arcTo(c.x - wx, c.y - wy, c.x - wx + wk, c.y - wy, wk);
    ctx.lineTo(c.x + wx - wk, c.y - wy);
    ctx.arcTo(c.x + wx, c.y - wy, c.x + wx, c.y - wy + wk, wk);
    ctx.lineTo(c.x + wx, c.y - by);
    ctx.lineTo(c.x + bx - k, c.y - by);
    ctx.arcTo(c.x + bx, c.y - by, c.x + bx, c.y - by + k, k);
    ctx.lineTo(c.x + bx, c.y + by - k);
    ctx.arcTo(c.x + bx, c.y + by, c.x + bx - k, c.y + by, k);
    ctx.lineTo(c.x - bx + k, c.y + by);
    ctx.arcTo(c.x - bx, c.y + by, c.x - bx, c.y + by - k, k);
    ctx.lineTo(c.x - bx, c.y - by + k);
    ctx.arcTo(c.x - bx, c.y - by, c.x - bx + k, c.y - by, k);
    ctx.lineTo(c.x - wx, c.y - by);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath(); ctx.arc(c.x, c.y, 5.8 * u, 0, Math.PI * 2); ctx.stroke();
    /* 全屏：卡片右上角那颗方块（比例照用户截图 5）。点它先把这张卡的视频暂停，再进全屏播 ——
       两处同时播会串音，也白占一份解码 */
    var fb = L.fsBox;
    ctx.fillStyle = hov === 'fs' ? 'rgba(12,12,14,.86)' : 'rgba(12,12,14,.52)';
    AC.roundRectPath(ctx, fb.x, fb.y, fb.w, fb.h, V.chipR * inv);
    ctx.fill();
    var f = L.fs, fr = fb.w * 0.27, arm = fr * 0.52;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.6 * inv;
    ctx.beginPath();
    ctx.moveTo(f.x - fr, f.y - fr + arm); ctx.lineTo(f.x - fr, f.y - fr); ctx.lineTo(f.x - fr + arm, f.y - fr);
    ctx.moveTo(f.x + fr - arm, f.y - fr); ctx.lineTo(f.x + fr, f.y - fr); ctx.lineTo(f.x + fr, f.y - fr + arm);
    ctx.moveTo(f.x + fr, f.y + fr - arm); ctx.lineTo(f.x + fr, f.y + fr); ctx.lineTo(f.x + fr - arm, f.y + fr);
    ctx.moveTo(f.x - fr + arm, f.y + fr); ctx.lineTo(f.x - fr, f.y + fr); ctx.lineTo(f.x - fr, f.y + fr - arm);
    ctx.stroke();

    /* 悬停飘出来的两块面板：音量（竖杆 + 百分比）/ 截图（三行菜单） */
    /* 面板开着哪一块由 input 在 pointermove 里定下（app.videoPop），这里只照着画；
       正拖着音量杆时（vdragPart）钉住音量面板，指针一瞬间滑出也不闪 */
    var pop = AC.vbarPop(L, opts && opts.pointer,
      opts && opts.vdrag === node.id && opts.vdragPart === 'voltrack' ? 'vol' : null,
      opts && opts.videoPop && opts.videoPop.id === node.id ? opts.videoPop.which : null);
    if (pop === 'vol' && L.volPop) {
      var vp = L.volPop, vt = AC.vbarVolTrack(L);
      /* 面板上写的是"音量本身"，静音不静音都写它 —— 静音是另一个开关，
         写着 0 的话用户就不知道自己之前调到哪儿、取消静音会听到多响 */
      var lv = media ? (media.volume == null ? 1 : media.volume) : 1;
      ctx.fillStyle = 'rgba(18,18,20,.95)';
      AC.roundRectPath(ctx, vp.x, vp.y, vp.w, vp.h, 10 * inv); ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = (V.popFont * inv) + 'px ' + FONT_STACK;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(Math.round(lv * 100)), vp.x + vp.w / 2, vp.y + (V.popFont * 0.7 + 6) * inv);
      ctx.fillStyle = 'rgba(255,255,255,.28)';
      AC.roundRectPath(ctx, vt.x, vt.y, vt.w, vt.h, vt.w / 2); ctx.fill();
      var fh = Math.max(vt.w, vt.h * lv);
      ctx.fillStyle = '#ffffff';
      AC.roundRectPath(ctx, vt.x, vt.y + vt.h - fh, vt.w, fh, vt.w / 2); ctx.fill();
      ctx.beginPath();
      ctx.arc(vt.x + vt.w / 2, vt.y + vt.h - fh + vt.w / 2, V.knob / 2 * inv, 0, Math.PI * 2);
      ctx.fill();
    }
    if (pop === 'shot' && L.shotPop) {
      var sp2 = L.shotPop, rows = AC.vbarShotRows(L);
      ctx.fillStyle = 'rgba(18,18,20,.95)';
      AC.roundRectPath(ctx, sp2.x, sp2.y, sp2.w, sp2.h, 10 * inv); ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = (V.popFont * inv) + 'px ' + FONT_STACK;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (var ri = 0; ri < rows.length; ri++) {
        ctx.fillText(rows[ri].label, rows[ri].x + rows[ri].w / 2, rows[ri].y + rows[ri].h / 2);
      }
    }
    ctx.restore();
    return true;
  }

  /** 卡片上明明有引用、后端却答"读不到"时那两行字：第一行说清是哪样东西没了（会自动再试，不是判决），
      第二行带主进程回来的原因。单独拎出来是为了让自测能钉住这句文案。 */
  AC.mediaMissingText = function (node) {
    var t = (node && node.type === 'video') || (node && node.type === 'image') ? node.type : 'image';
    return [(t === 'video' ? '这段视频' : '这张图') + '的内容没找到，会自动再试',
      AC.Media.readError(node && node.src)];
  };

  function drawMedia(ctx, node, inv, r, now, opts) {
    var x = node.x, y = node.y, w = node.w, h = node.h;
    var M = AC.mediaRects(node);
    /* src 可能是媒体库引用（med://…）：换成能画的地址再取元素，缓存 key 仍用引用（短字符串）。
       卡片在屏幕上不到 512 像素宽时用的小图档 —— 整张 2K 原图解一次码就是 15MB 位图，
       几十张一起解就是"连上一根线要等好几秒"那种卡。放大到看得出细节了才换回原图档。 */
    var small = node.type === 'image' && node.w * (ctx.__scale || 1) <= AC.THUMB_MAX_EDGE && !AC.thumbFailed(node.src);
    var u = small ? null : AC.Media.url(node.src);
    /* 视频：不是"近看 / 在播 / 被指着"的那几张，这一帧就不去要元素（见 AC.videoLive）。
       远景几十段视频每帧重建解码器，就是框选之后一帧 147 毫秒的大头。 */
    var live = node.type !== 'video' || opts.forExport || AC.videoLive(node, ctx.__scale || 1,
      node.id === (opts && opts.hover) || isSelId(opts, node.id));
    var media = node.type === 'image'
      ? (small ? AC.thumb(node.src) : AC.getImage(u, null, node.src))
      /* 远景那几张不去要 <video>（解码器太贵），但也别只剩一块底色 —— 改画**首帧小图档**：
         没有的话 AC.thumb 会顺手发起一次取帧（一次性的，不占这一池元素），做好了 mediaReady 补一帧。
         以前这里直接给 null，卡片就是一块 #262626 的空底，跟"还在加载"长得一模一样
         （用户 2026-10-23 22:4x 截图那张什么都没有的画面6 就是它）。 */
        : (live ? AC.getVideo(u, null, node.src) : AC.thumb(node.src));
    var iw = media && (media.videoWidth || media.naturalWidth) || 0;
    var ih = media && (media.videoHeight || media.naturalHeight) || 0;

    ctx.save();
    AC.roundRectPath(ctx, x, y, w, h, r);
    ctx.clip();
    ctx.fillStyle = node.background || '#262626';
    ctx.fillRect(x, y, w, h);
    if (media && iw && ih) {
      /* 远程视频可能被判跨域污染，drawImage 会抛错 —— 不能让它把整个画布拖崩 */
      try {
        if (node.fit === 'contain') {
          var s = Math.min(w / iw, h / ih);
          ctx.drawImage(media, x + (w - iw * s) / 2, y + (h - ih * s) / 2, iw * s, ih * s);
        } else {
          var s2 = Math.max(w / iw, h / ih);
          ctx.drawImage(media, x - (iw * s2 - w) / 2, y - (ih * s2 - h) / 2, iw * s2, ih * s2);
        }
      } catch (err) {
        ctx.fillStyle = 'rgba(255,255,255,.35)';
        ctx.font = (13 * inv) + 'px sans-serif';
        ctx.fillText('这个地址不能直接显示，双击在浏览器里打开', x + 12 * inv, y + h / 2);
      }
    } else if (!node.src) {
      drawMediaEmpty(ctx, node, M);
    } else if (AC.Media.missing(node.src)) {
      /* 有引用、可后端答"读不到"（磁盘上那个文件没了 / 外接盘掉了一下）：
         以前这里只画一块底色，跟"还在加载"长得一模一样，看不出该等还是该管（审计 B5）。
         这句话不是判决：媒体库按 6 秒起退避自己去重读，字节一回来它自己就没了。 */
      var miss = AC.mediaMissingText(node);
      ctx.fillStyle = 'rgba(255,255,255,.55)';
      ctx.font = (13 * inv) + 'px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(miss[0], x + w / 2, y + h / 2 - (miss[1] ? 9 * inv : 0));
      if (miss[1]) {
        ctx.fillStyle = 'rgba(255,255,255,.32)';
        ctx.font = (11 * inv) + 'px sans-serif';
        ctx.fillText(miss[1], x + w / 2, y + h / 2 + 9 * inv);
      }
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    }
    ctx.restore();

    AC.roundRectPath(ctx, x, y, w, h, r);
    ctx.strokeStyle = 'rgba(255,255,255,.10)';
    ctx.lineWidth = 1 * inv;
    ctx.stroke();

    /* 生成中：整张卡盖成骨架（微光横扫 + 框内一句"正在生成中"）。导出不带 —— 那是给用户看的状态，不是内容 */
    var gen = opts && opts.generating;
    /* 只看"这一张卡"在不在生成：busyAt 是个对象，只要跑过一次生成就永久留着（条目删空了壳还在），
       拿它整个当真假用，等于那一单做完之后所有视频卡的控制器都不再画（和 hit.js 的判据也不一致） */
    var genThis = !!(gen && gen[node.id]);
    if (node.type === 'video' && node.src && media) {
      /* 正在看它（悬停 / 选中 / 在播 / 正拖进度）就出底部那条控制器；
         否则还是那颗居中的播放钮 —— 平时不挡画面，要用时伸手就是。
         生成中的卡片不算：那一层骨架把条盖住了，留着命中就等于让人摸黑点看不见的东西。 */
      var barOn = !genThis && AC.vbarShown(node, {
        hover: opts && opts.hover, selection: opts && opts.selection,
        /* 审计⑦（C6）：这份是 drawScene 每帧备好的"问一句选中没"（背后那份 Set），
           控制器该不该露脸每张视频卡每帧问一次，别再拿 indexOf 去扫整串选中 id */
        isSel: opts && opts.isSel,
        playing: !!node.playing, drag: opts && opts.vdrag, forExport: opts && opts.forExport
      }) && drawVideoBar(ctx, node, inv, media, opts);
      if (!barOn && !node.playing) {
        var d = Math.min(w, h) * 0.2;
        ctx.beginPath();
        ctx.arc(x + w / 2, y + h / 2, d / 2, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(10,10,10,.55)';
        ctx.fill();
        ctx.strokeStyle = '#fafafa';
        ctx.lineWidth = 1.5 * inv;
        ctx.stroke();
        ctx.fillStyle = '#fafafa';
        var s3 = d * 0.24;
        ctx.beginPath();
        ctx.moveTo(x + w / 2 - s3 * 0.55, y + h / 2 - s3);
        ctx.lineTo(x + w / 2 + s3 * 1.05, y + h / 2);
        ctx.lineTo(x + w / 2 - s3 * 0.55, y + h / 2 + s3);
        ctx.closePath();
        ctx.fill();
      }
    }

    /* 生成中：整张卡盖成骨架（微光横扫 + 框内一句"正在生成中"）。导出不带 —— 那是给用户看的状态，不是内容 */
    if (gen && gen[node.id] && !opts.forExport) {
      drawGenSkeleton(ctx, node, inv, now, opts.genAhead && opts.genAhead[node.id],
        opts.genNote && opts.genNote[node.id]);
    }
  }

  /* ---------------- 绘制 ---------------- */

  /* 远景分档：卡片在屏幕上只剩几十像素时，画的东西按档往下减。
     千张同屏实测一帧 47ms 全花在这儿（圆角路径 + clip + 标题折行描字），
     收到色块档后同样的画面掉到个位数 —— 缩小看全局时就该只看"哪里有东西"，
     放大一档图和小标题自动回来（你要的"丝滑"和"看得清"之间就靠这一档切换） */
  var LOD_BLOCK = 24;      // 屏幕像素：比这还小只画一块圆角色块
  var LOD_LABEL = 80;      // 屏幕像素：比这还窄就不写卡片**里面**那两句（提示语 / 「上传图片」那颗）
  /* 名字那一行的下限：**只有整张卡退化成色块那一档才不写**。
     以前这里跟 LOD_LABEL 共用 80：480 宽的默认卡缩到 20% 正好 79 屏幕像素，整行名字当场消失（#237）。
     注意这一行的**大小**是世界尺寸 —— 缩放画布时它跟卡片一起等比放大缩小（#239），20% 那档它就是很小。 */
  var LOD_NAME = LOD_BLOCK;
  AC.LOD_PX = { block: LOD_BLOCK, label: LOD_LABEL, name: LOD_NAME };

  function blockColor(node) {
    var bg = node.background;
    if (bg && bg !== 'transparent') return bg;
    return AC.isMedia(node) ? '#262626' : '#2b2b2b';
  }

  function drawNode(ctx, node, now, skipText, opts) {
    if (node.hidden) return;
    var x = node.x, y = node.y, w = node.w, h = node.h;
    var inv = 1 / (ctx.__scale || 1);
    /* 圆角是卡片自己的一部分：按世界尺寸定，不按屏幕像素。
       这样 20% 和 300% 之间缩放只是整张卡等比放大缩小，角的形状不会变 ——
       之前按屏幕像素恒定，结果一放大角相对卡片几乎变成直角、一缩小又圆得过分（你这次要的）。
       卡片小到只剩几像素时 roundRectPath 会把半径夹到不超过短边一半，不会画出畸形。 */
    var r = node.radius;

    /* 色块档：整张卡小到看不出内容时，路径、裁切、图片、文字全省了（导出拍照不降档） */
    if (!opts || !opts.forExport) {
      var sc0 = ctx.__scale || 1;
      if (Math.min(w * sc0, h * sc0) < LOD_BLOCK) {
        ctx.fillStyle = blockColor(node);
        AC.roundRectPath(ctx, x, y, w, h, r);
        ctx.fill();
        return;
      }
    }
    /* 名字那一行：只要这张卡还没退化成色块就写（20% 那一档以前会整行消失，见 LOD_NAME 那条） */
    var noLabel = (!opts || !opts.forExport) && w * (ctx.__scale || 1) < AC.LOD_PX.name;

    /* + 圆钮不在这里画了 —— 它要在最上层，改由 drawScene 最后单独一遍画
       （否则会被相邻卡片、连线、选中框盖住） */
    if (AC.isMedia(node)) {
      drawMedia(ctx, node, inv, r, now, opts);
      if (!noLabel) drawMediaLabel(ctx, node, opts);
      return;
    }
    if (node.type === 'text' && !noLabel) drawMediaLabel(ctx, node, opts);

    if (node.background && node.background !== 'transparent') {
      if (node.type === 'note') {
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,.28)';
        ctx.shadowBlur = 18 / (ctx.__scale || 1);
        ctx.shadowOffsetY = 6 / (ctx.__scale || 1);
        ctx.fillStyle = node.background;
        AC.roundRectPath(ctx, x, y, w, h, r);
        ctx.fill();
        ctx.restore();
      } else {
        ctx.fillStyle = node.background;
        AC.roundRectPath(ctx, x, y, w, h, r);
        ctx.fill();
      }
      /* 识别卡那块照生成面板：面板本来就有一圈 1px 的 rgba(255,255,255,.07)，卡上也描一圈
         （选中那圈白环是另一回事，由选中态画；这圈是"长相"，不随选中变） */
      if (node.recog) {
        ctx.strokeStyle = AC.RECOG.border;
        ctx.lineWidth = 1 * inv;
        AC.roundRectPath(ctx, x, y, w, h, r);
        ctx.stroke();
      }
    }

    if (node.type === 'frame') {
      /* 编组框：没选中就是光一块半透明底（截图 1），选中才多一圈边框（截图 2 量的 #848484、约 2 屏幕像素）。
         那圈线在截图里就是"选中的意思"，所以导出的时候也不该把它印进去。 */
      if (opts && opts.forExport) return;
      var gsel = isSelId(opts, node.id);
      if (gsel) {
        ctx.strokeStyle = AC.GROUP_RING;
        ctx.lineWidth = 2 * inv;
        AC.roundRectPath(ctx, x, y, w, h, r);
        ctx.stroke();
      }
      if (!noLabel) drawGroupLabel(ctx, node, opts);
    }

    if (node.text && !skipText) {
      var L = AC.layoutNode(ctx, node);
      var TI = AC.textInner(node);
      var innerH = TI.h;
      var over = node.type === 'text' ? Math.max(0, L.textHeight - innerH) : 0;
      var scMap = opts && opts.textScroll;
      var sc = Math.min(Math.max(0, (scMap && scMap[node.id]) || 0), over);
      /* 内容变短（删字、拖高）之后偏移要收回来，否则下次又长回去是从中间开始看的 */
      if (scMap && (scMap[node.id] || 0) !== sc) scMap[node.id] = sc;
      ctx.fillStyle = node.color;
      ctx.textBaseline = 'top';
      ctx.font = fontString(node);
      var ty = TI.y;
      if (over > 0) {
        /* 超过 18 行：框不再长高，字在框里滚 —— 裁到那块能写字的区域，不会糊到边框上 */
        ctx.save();
        ctx.beginPath();
        ctx.rect(TI.x, TI.y, TI.w, TI.h);
        ctx.clip();
      }
      for (var i = 0; i < L.lines.length; i++) {
        var lw = L.widths[i];
        var lx;
        if (node.align === 'center') lx = TI.x + (L.innerW - lw) / 2;
        else if (node.align === 'right') lx = TI.x + TI.w - lw;
        else lx = TI.x;
        var ly = ty + i * L.lineHeight - sc;
        if (ly + L.lineHeight < y || ly > y + h) continue;      // 整行都在框外，不必画
        ctx.fillText(L.lines[i], lx, ly);
      }
      if (over > 0) {
        ctx.restore();
        drawTextBar(ctx, node, L.textHeight, innerH, sc);
      }
    }

    /* 空着的文本卡片给一句淡淡的提示（用户 2026-10-17 的截图：卡片里「双击编辑文本…」）。
       正在就地编辑时不画 —— 那时叠在上面的是真输入框；导出拍照也不画，那是 UI 不是内容。 */
    if (node.type === 'text' && !node.text && !skipText && !(opts && opts.forExport)) {
      var PT = AC.textInner(node);
      /* 识别卡那句占位照面板（#genpanel .gp-input::placeholder 就是 #737373） */
      ctx.fillStyle = node.recog ? AC.RECOG.hintColor : '#7a7a80';
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.font = fontString(node);
      /* 空卡上的占位句：识别卡照生成面板那句「描述你想生成的画面…」，别的文本卡还是"双击编辑文本…" */
      ctx.fillText(node.recog ? AC.RECOG.hint : '双击编辑文本…', PT.x, PT.y);
    }

    if (node.locked) {
      ctx.strokeStyle = 'rgba(255,255,255,.25)';
      ctx.lineWidth = 1.5 / (ctx.__scale || 1);
      ctx.setLineDash([4 / (ctx.__scale || 1), 3 / (ctx.__scale || 1)]);
      AC.roundRectPath(ctx, x, y, w, h, r);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    /* 生成中：文本卡也要有那层骨架 + 那句「正在反推中」+ 底下那颗「取消反推」。
       上面那句 `if (AC.isMedia(node)) { … return; }` 把图/视频卡挡走了（它们的骨架画在 drawMedia 里），
       文本卡走到这里 —— 2026-10-24 他报"反推时也没有加载提示状态显示"就是这个：忙态一直挂着、
       画布上却什么都没画，那颗"点得着"的胶囊也从没出现过（画和点不一致 = 让人摸黑点）。 */
    var genN = opts && opts.generating;
    if (genN && genN[node.id] && !opts.forExport) {
      drawGenSkeleton(ctx, node, inv, now, opts.genAhead && opts.genAhead[node.id],
        opts.genNote && opts.genNote[node.id]);
    }
    void now;
  }

  /** 沿曲线画到 upto（0~1）；画满时直接用贝塞尔，省掉采样 */
  /** 把一段贝塞尔「接进当前路径」：不开新路径、不描边。
      同样粗细、同样虚实的一堆线合成一条路径、一次 stroke —— 逐条 stroke 是每条一次光栅化，
      用户那 5000 条线一框选全露出来，一帧就描不完了（2026-10-20 定下的极端规模那一档） */
  function curvePath(ctx, p) {
    ctx.moveTo(p.p0.x, p.p0.y);
    ctx.bezierCurveTo(p.p1.x, p.p1.y, p.p2.x, p.p2.y, p.p3.x, p.p3.y);
  }

  function strokeCurve(ctx, p, upto) {
    if (upto >= 1) {
      ctx.beginPath();
      ctx.moveTo(p.p0.x, p.p0.y);
      ctx.bezierCurveTo(p.p1.x, p.p1.y, p.p2.x, p.p2.y, p.p3.x, p.p3.y);
      ctx.stroke();
      return;
    }    var n = Math.max(2, Math.round(28 * upto));
    ctx.beginPath();
    for (var i = 0; i <= n; i++) {
      var q = AC.pointOnBezier(p, (i / n) * upto);
      if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y);
    }
    ctx.stroke();
  }

  /** 每条线的相位错开，不然多条线会整齐地一起亮，看着像闪烁不像流动 */
  function flowPhase(id) {
    var s = 0;
    id = String(id);
    for (var i = 0; i < id.length; i++) s = (s * 31 + id.charCodeAt(i)) % 9973;
    return s / 9973 * FLOW_MS;
  }

  /** 高光头部位置：从 -尾巴 走到 1，走完歇一下再来，避免在两端出现"瞬移" */
  function flowHead(edge, now) {
    var t = ((now + flowPhase(edge.id)) % FLOW_MS) / FLOW_MS;
    return -FLOW_TAIL + t * (1 + FLOW_TAIL);
  }

  /** 沿曲线画一段白色光带：尾巴透明、头部最亮，宽度不变（截图里线宽是恒定的）。
      一次 stroke 画完（拿渐变当描边色），不像以前一段一个 stroke ——
      每条线每帧十几次 beginPath/stroke，线一多整个画布就跟着掉帧 */
  function drawFlow(ctx, p, head, w) {
    var from = head - FLOW_TAIL;
    if (from < 0) from = 0;
    var to = head > 1 ? 1 : head;
    if (to - from < 0.01) return;
    var S = 6;
    var a = AC.pointOnBezier(p, from);
    var b = AC.pointOnBezier(p, to);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    for (var i = 1; i < S; i++) {
      var q = AC.pointOnBezier(p, from + (to - from) * (i / S));
      ctx.lineTo(q.x, q.y);
    }
    ctx.lineTo(b.x, b.y);
    var g = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
    g.addColorStop(0, 'rgba(255,255,255,.08)');
    g.addColorStop(1, 'rgba(255,255,255,1)');
    ctx.lineWidth = w;
    ctx.strokeStyle = g;
    ctx.stroke();
  }

  /** 一根线要不要流动、以及同一帧最多让多少根一起流：
      几百根实线逐条流光会把每帧预算吃光，而且画布从此闲不下来（常驻 60fps 重画）。
      超过阈值就只让「选中的那根」和「刚连上的那根」流，其它保持静止。 */
  AC.FLOW_MAX_EDGES = 160;

  /** 补画一段流动高光（几何跟 drawEdge 同一套：同样从输出端走向输入端、同样粗细） */
  function flowEdge(ctx, doc, edge, opts) {
    var a = doc.byId(edge.from), b = doc.byId(edge.to);
    if (!a || !b) return;
    drawFlow(ctx, AC.edgePath(a, b, null, null, edge), flowHead(edge, opts.now),
      AC.edgeWidthFor(a, b, ctx.__scale || 1));
  }

  /** 剪断：两半各自缩回自己那一头 + 断口一点白光，像皮筋断开 */
  function drawCut(ctx, cut, now) {
    var k = (now - cut.t0) / CUT_MS;
    if (k < 0) k = 0;
    if (k > 1) k = 1;
    var e = 1 - Math.pow(1 - k, 2);
    var pts = cut.pts, n = pts.length, m = (n - 1) / 2;
    /* 粗细跟两端 + 圆圈那一圈一致（剪断快照里存的就是它断开那一刻的粗细） */
    ctx.strokeStyle = EDGE_COLOR;
    ctx.lineWidth = cut.w;
    ctx.globalAlpha = 1 - k;
    strokeRange(ctx, pts, 0, m * (1 - e));
    strokeRange(ctx, pts, n - 1 - (n - 1 - m) * (1 - e), n - 1);
    if (k < 0.4) {
      ctx.globalAlpha = 1 - k / 0.4;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(cut.mid.x, cut.mid.y, 3 + 11 * (k / 0.4), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function strokeRange(ctx, pts, i0, i1) {
    if (i1 - i0 < 0.05) return;
    var a = lerpPt(pts, i0), b = lerpPt(pts, i1);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    var s = Math.ceil(i0), t2 = Math.floor(i1);
    for (var i = s; i <= t2; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }

  function lerpPt(pts, idx) {
    var i = Math.max(0, Math.min(pts.length - 1, idx));
    var a = Math.floor(i), b = Math.min(pts.length - 1, a + 1), f = i - a;
    return { x: pts[a].x + (pts[b].x - pts[a].x) * f, y: pts[a].y + (pts[b].y - pts[a].y) * f };
  }

  /** 一根线的几何 + 「这一帧画不画它」。
      视野裁剪：贝塞尔一定落在四个控制点的凸包里，那个外框跟视野不相交就整条跳过。
      两端都在画面外、线从画面中间穿过去的那种不会被误裁。opts.view 不传就全画
      （导出整档图片走的就是这条） */
  function edgeGeom(ctx, doc, edge, opts) {
    var a = doc.byId(edge.from), b = doc.byId(edge.to);
    if (!a || !b || a.hidden || b.hidden) return null;
    var v = opts.view;
    /* 粗裁：先拿两张卡片的外框挡一道（控制点最多往外鼓 220，所以各放 240）。
       框选之后 5000 条线露着、屏幕上其实几十条 —— 不能为了裁它们先把 5000 条的路径都算一遍 */
    if (v) {
      var gx0 = (a.x < b.x ? a.x : b.x) - 240;
      var gy0 = (a.y < b.y ? a.y : b.y) - 240;
      var gx1 = (a.x + a.w > b.x + b.w ? a.x + a.w : b.x + b.w) + 240;
      var gy1 = (a.y + a.h > b.y + b.h ? a.y + a.h : b.y + b.h) + 240;
      if (gx1 < v[0] || gx0 > v[2] || gy1 < v[1] || gy0 > v[3]) return null;
    }
    var p = AC.edgePath(a, b, null, null, edge);
    if (v) {
      var mx = Math.min(p.p0.x, p.p1.x, p.p2.x, p.p3.x);
      var mx2 = Math.max(p.p0.x, p.p1.x, p.p2.x, p.p3.x);
      var my = Math.min(p.p0.y, p.p1.y, p.p2.y, p.p3.y);
      var my2 = Math.max(p.p0.y, p.p1.y, p.p2.y, p.p3.y);
      if (mx2 < v[0] || mx > v[2] || my2 < v[1] || my > v[3]) return null;
    }
    return { edge: edge, p: p, a: a, b: b, w: AC.edgeWidthFor(a, b, ctx.__scale || 1) };
  }

  /** 虚线图案按「屏幕上 8 实 / 5 空」定，不是照抄线宽比例：线一粗，两端的圆头各占掉半个线宽，
      原来的 6/5 会被圆头糊成一条实线（自测就是这么抓出来的） */
  function edgeDash(ew, sc) { return [Math.max(1, 8 - ew * sc) / sc, (5 + ew * sc) / sc]; }

  /* 不再按屏幕左右翻线：连线上"生长"和流动高光的方向就是数据方向 ——
     从输出端（右）长进输入端（左）。目标卡在左边时线会往回长，那正是它在说
     "这张卡的输出喂给了左边那张"（以前为了永远从左往右长而翻线，会把方向说反）。 */
  /** 单独描一根线：只有「选中的那根（要变白）」和「刚连上正在演的那根（要生长 + 脉冲）」走这里，
      其余的都在 drawScene 里按粗细/虚实归堆、一次 stroke 画完 */
  function drawEdge(ctx, doc, edge, opts) {
    var g = edgeGeom(ctx, doc, edge, opts);
    if (!g) return false;
    var p = g.p, ew = g.w, sc = ctx.__scale || 1;
    var f = opts.flash && opts.flash.id === edge.id ? opts.flash : null;
    var k = f ? Math.max(0, Math.min(1, ((opts.now || AC.now()) - f.t0) / EDGE_FLASH_MS)) : 1;
    var prog = k < 1 ? 1 - Math.pow(1 - k, 3) : 1;

    ctx.strokeStyle = opts.selected === edge.id ? '#ffffff' : EDGE_COLOR;
    ctx.lineWidth = ew;
    ctx.setLineDash(edge.dashed ? edgeDash(ew, sc) : []);
    strokeCurve(ctx, p, prog);
    ctx.setLineDash([]);
    /* 白色流动高光不在这里画 —— 由 drawScene 收完这一帧的实线之后统一补一遍，
       好按"场上有多少根实线"决定要不要让它们流光（几百根逐条流会把每帧预算吃光） */

    if (k < 1) {
      /* 只在目标端放一圈脉冲，告诉用户"接上了"。线头不再画大白点——那正是显粗的原因 */
      ctx.save();
      ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = ew;
      ctx.beginPath();
      ctx.arc(p.p3.x, p.p3.y, 9 + 26 * k, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    /* 告诉主循环：这条实线有流动高光，下一帧还得画（刚连上正在演"画出来"的那条不算 ——
       演的时候不叠高光，否者白花花一段压在生长动画上；虚线和导出拍照也不算） */
    return !edge.dashed && !f && !opts.forExport;
  }

  /** + 圆钮的磁吸落点：以圆心算，光标进到「六颗按钮那么大」（直径 × 6）以内，
      圆钮就往光标那边靠，越近贴得越紧，但绝不越过光标；出了这个范围回原位。
      这颗钮的大小跟着卡片走（mediaLayout 那个 k）：卡片拖大它就大，画布拉远它就小 ——
      2026-10-19 试过"屏幕上定死 35 像素"那一版，当天他又要回这一版。
      渲染和抓取判定（hit.dotAt）共用这一个算法，免得"看见钮在那儿、点下去没反应" */
  AC.dotAnchor = function (n, side, ptr) {
    var M = AC.mediaRects(n), d0 = M.L.dot;
    var rc = side === 'left' ? M.dotL : M.dotR;
    var cx = rc.x + d0 / 2, cy = rc.y + d0 / 2;
    /* 光标进了卡片里面 = 吸附断掉，钮回原位（+ 照样因为悬停而呼出，只是不再跟着走）。
       不这么做的话，在图里拖动画动一下，两颗钮会跟着钻进卡片里飘在图上 */
    if (ptr && AC.pointInRect(ptr.x, ptr.y, n)) ptr = null;
    /* 只有"朝向来处"的那一颗才探出来：另一侧的 + 不该绕过卡片去吸对面的光标/线头 */
    if (ptr && (side === 'left' ? ptr.x > n.x + n.w / 2 : ptr.x < n.x + n.w / 2)) ptr = null;
    if (!ptr) return { x: cx, y: cy, r: d0 / 2, mag: 0 };
    var R = d0 * (AC.DOT_MAGNET_MULT || 6);
    var dd = Math.hypot(ptr.x - cx, ptr.y - cy);
    if (dd >= R) return { x: cx, y: cy, r: d0 / 2, mag: 0 };
    var mag = 1 - dd / R;
    var ux = dd > 0.001 ? (ptr.x - cx) / dd : 0, uy = dd > 0.001 ? (ptr.y - cy) / dd : 0;
    /* 跟随量：越近跟得越紧 —— 刚进范围时几乎不动（mag→0，不会"啪"地跳出去），
       到一半就已经挪过去大半，再近就直接粘在光标上（最多到 90%，永远不越过光标）。
       之前限死"最多挪 0.75 个按钮"，结果 6 倍范围里远处几乎不动，看着就是卡顿 */
    var pull = Math.min(mag * dd * 1.6, dd * 0.9);
    return { x: cx + ux * pull, y: cy + uy * pull, r: d0 / 2, mag: mag };
  };

  /** 光标（世界坐标）是否落在某节点 + 的磁吸范围内（卡片左右各一颗、编组框只有右边那颗）。
      不要求选中/悬停 —— 你要的就是"没选中，滑过去 + 也会跟着吸" */
  AC.dotNear = function (n, ptr) {
    if ((!AC.isCard(n) && n.type !== 'frame') || n.locked || n.hidden || !ptr) return false;
    return AC.dotSides(n).some(function (side) { return AC.dotAnchor(n, side, ptr).mag > 0; });
  };

  /** 编组里的卡片：+ 只在它自己被选中时出来（用户 2026-10-19 定的 —— 不选中就别老弹出来）。
      编组框自己不在此列（它没有 groupId），正在拉线那一趟也不在此列：线头要落在那颗 + 上，
      不许它露出来就接不上组里的卡。三处判断（画 / 每帧动效 / 点得到）都问这一个。 */
  AC.dotNeedsSel = function (n) { return !!n.groupId; };

  /** 光标（世界坐标）底下最上面那张卡片（画板是容器，不算）。每帧只量一次，
      别在按节点循环里反复调 —— 1000 个节点时那是 O(N²)。 */
  AC.topNodeAt = function (doc, ptr) {
    if (!ptr) return null;
    var ns = doc.nodes, best = null;
    for (var i = 0; i < ns.length; i++) {
      var n = ns[i];
      if (n.hidden || n.type === 'frame') continue;
      if (AC.pointInRect(ptr.x, ptr.y, n) && (!best || n.z > best.z)) best = n;
    }
    return best;
  };

  /** 光标底下压着一张画在这个节点上面的卡片时，这个节点的 + 不该呼出来。
      + 是最上面单独一遍画的，会浮在压着它的卡片上 —— 所以 a 盖住 b、光标在 a 里一晃，
      b 的 + 看着像 a 的、还跟着粘过来（你截图圈出来的就是这个）。
      top 传每帧量好的"最上面那张"，不传就自己量一次。画板（frame）是容器，不算。 */
  AC.dotBlocked = function (doc, node, ptr, top) {
    if (!ptr) return false;
    var t = top === undefined ? AC.topNodeAt(doc, ptr) : top;
    return !!t && t.id !== node.id;
  };

  /** 这张卡选中了吗。opts.isSel 是 drawScene 每帧备好的那份 Set：
      框选 3000 张卡时，"每看一眼一张卡就问一次选中没"用 indexOf 就是 3000×卡片数 次比较，
      一帧的预算全花在这儿（用户 2026-10-20 定的极端规模那一档）。
      子流程自己拼的 opts（比如倾斜那张的离屏画法）没这一句就退回数组找，不许判错。 */
  function isSelId(opts, id) {
    if (!opts) return false;
    if (opts.isSel) return !!opts.isSel(id);
    return !!(opts.selection && opts.selection.indexOf(id) >= 0);
  }

  /** 这颗节点的磁吸源是谁：正在拉线时 = 线头（不是鼠标），所以被靠近的那头 + 会朝线头探出来；
      拉线起点自己不参与（它就是线的起点），其余时候用光标 */
  function dotMagnetFor(node, opts) {
    var c = opts && opts.connecting;
    if (c && c.fromId !== node.id) return { x: c.x, y: c.y };
    return opts ? opts.pointer : null;
  }
  AC.dotMagnetFor = dotMagnetFor;   // 每帧的呼出状态机（app.js）用同一条规则，别两套逻辑

  /** 这颗节点的 + 该不该显示：选中、悬停、或磁吸源（光标 / 线头）进到吸附范围。
      选中/悬停的不看遮挡（那是用户正在操作的那张），只有"靠距离呼出"的才要被压住。
      tops = 每帧量好的 {p: 光标处最上面的卡片, c: 线头处最上面的卡片}，不传就自己量（慢路径） */
  function dotsWanted(doc, node, opts, tops) {
    if ((!AC.isCard(node) && node.type !== 'frame') || node.locked || node.hidden) return false;
    if (isSelId(opts, node.id)) return true;
    var c = opts && opts.connecting;
    var byLine = !!(c && c.fromId !== node.id);
    /* 编组里的卡片：没选中就一律不露（悬停、光标晃过去都不算），只有正在拉线那趟例外 */
    if (AC.dotNeedsSel(node) && !byLine) return false;
    if (opts && opts.hover === node.id) return true;
    var mag = byLine ? { x: c.x, y: c.y } : (opts ? opts.pointer : null);
    if (!AC.dotNear(node, mag)) return false;
    var top = tops ? (byLine ? tops.c : tops.p) : AC.topNodeAt(doc, mag);
    return !AC.dotBlocked(doc, node, mag, top);
  }

  /** + 的呼出进度（0~1）：优先用 app 每帧维护的 dotAnim，没有就按"该不该显示"直接给 0/1 */
  function dotProgress(doc, node, opts, now, tops) {
    var da = opts && opts.dotAnim ? opts.dotAnim[node.id] : null;
    var p;
    if (da) {
      var dt = (now - da.t0) / DOT_ANIM_MS;
      p = da.on ? Math.min(1, dt) : Math.max(0, 1 - dt);
    } else p = dotsWanted(doc, node, opts, tops) ? 1 : 0;
    return 1 - Math.pow(1 - p, 3);
  }

  /** 选中 / 悬停描边：参考截图贴着卡片圆角，是一圈 3px 亮灰，外面再压一道更暗的分隔。
      少了那道暗边，浅灰线落在深色画布上会糊成一片（截图里亮环外确实有 1px 更暗的值） */
  function drawRing(ctx, n, inv, color, w) {
    /* 圆角跟卡片同一套换算（drawNode 里按世界尺寸定），否则环跟角对不上 */
    AC.roundRectPath(ctx, n.x, n.y, n.w, n.h, n.radius);
    ctx.strokeStyle = 'rgba(0,0,0,.6)';
    ctx.lineWidth = (w + 2.5) * inv;
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = w * inv;
    ctx.stroke();
  }

  /* ---------- 指针跟随的 3D 倾斜（Magnetic Tilt）----------
     画布 2D 的 transform 只有 affine，做不了透视除法。所以正被碰的那张卡先渲染进一张离屏图，
     再按网格切成几十块，每块用它自己那三个角的真实投影点做一次仿射贴合 ——
     拼起来就是近边高、远边低的梯形（平行四边形剪切做不到这个）。
     ux/uy = 鼠标相对卡片中心的归一化偏移（-1~1），由 app.js 每帧缓动好后传进来。 */
  var tiltBuf = null;
  function tiltBuffer(w, h) {
    if (!tiltBuf) tiltBuf = document.createElement('canvas');
    if (tiltBuf.width !== w || tiltBuf.height !== h) { tiltBuf.width = w; tiltBuf.height = h; }
    if (!tiltBuf.__g) tiltBuf.__g = tiltBuf.getContext('2d');
    return tiltBuf;
  }

  /* 卡片贴在 z=0 那片平面上：先绕 X 轴转 a（鼠标在上下），再绕 Y 轴转 b（鼠标在左右），
     然后用相机距离 D 做透视除法。u/v = 相对卡片中心的世界坐标。
     D 按卡片大小取，不然 1600 宽的图和 480 的歪得不一样多 */
  function tiltProj(n, T, u, v) {
    var a = T.uy * TILT_RAD, b = -T.ux * TILT_RAD;
    var sa = Math.sin(a), ca = Math.cos(a), sb = Math.sin(b), cb = Math.cos(b);
    var hw = Math.max(n.w, n.h);
    var D = hw * 1.6;
    var z = -u * sb + v * sa * cb;
    var s = D / (D - z);
    var pull = hw * TILT_PULL;
    return { x: (u * cb + v * sa * sb) * s + T.ux * pull, y: v * ca * s + T.uy * pull, s: s };
  }

  function tiltActive(T) {
    return !!T && (Math.abs(T.ux) > 0.012 || Math.abs(T.uy) > 0.012);
  }

  /** 这张卡此刻该带的描边（碰到时的白环 / 选中那圈灰环）—— 倾斜时必须烘进离屏图里，
      不然卡片歪了环还是方的，或者同一圈画两遍 */
  function tiltRings(n, opts) {
    var out = [], sel = opts.selection || [];
    if (sel.length === 1 && sel[0] === n.id) out.push({ c: n.locked ? '#8a8a96' : RING_COLOR, w: 3 });
    var c = opts.connecting;
    if (c && c.snap && c.snap.id === n.id && c.snap.d <= TOUCH_GLOW) out.push({ c: '#ffffff', w: 3 });
    /* 线头压在这张卡里面：边框流光也得烘进离屏图里，跟着卡片一起歪（drawTiltCard 认这条） */
    if (opts.sweepId === n.id) out.push({ sweep: 1 });
    return out;
  }

  function tiltQuad(ctx, n, T) {
    var hw = n.w / 2 + 1.5, hh = n.h / 2 + 1.5;
    var cx = n.x + n.w / 2, cy = n.y + n.h / 2;
    var p = [tiltProj(n, T, -hw, -hh), tiltProj(n, T, hw, -hh),
      tiltProj(n, T, hw, hh), tiltProj(n, T, -hw, hh)];
    ctx.beginPath();
    ctx.moveTo(cx + p[0].x, cy + p[0].y);
    for (var i = 1; i < 4; i++) ctx.lineTo(cx + p[i].x, cy + p[i].y);
    ctx.closePath();
  }

  /** 跟随鼠标的高光：靠鼠标那半边提亮、对面压暗，剪在投影出来的梯形里 */
  function drawTiltGlare(ctx, n, T) {
    var m = Math.max(Math.abs(T.ux), Math.abs(T.uy));
    if (m < 0.03) return;
    var cx = n.x + n.w / 2, cy = n.y + n.h / 2;
    ctx.save();
    tiltQuad(ctx, n, T);
    ctx.clip();
    var g = ctx.createLinearGradient(cx + T.ux * n.w / 2, cy + T.uy * n.h / 2,
      cx - T.ux * n.w / 2, cy - T.uy * n.h / 2);
    g.addColorStop(0, 'rgba(255,255,255,' + (0.13 * m).toFixed(3) + ')');
    g.addColorStop(0.45, 'rgba(255,255,255,0)');
    g.addColorStop(1, 'rgba(0,0,0,' + (0.2 * m).toFixed(3) + ')');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.restore();
  }

  /** 把这张卡（连它该带的描边、上方的标题）渲染进离屏图，再按网格透视贴回画布。
      返回 true = 这张卡画完了，调用方不要再 drawNode 它；返回 false = 太小/不划算，走普通画法 */
  function drawTiltCard(ctx, n, T, opts, now, rings) {
    var bs = (ctx.__scale || 1) * (opts.dpr || 1);      // 世界像素 → 离屏像素
    if (!(bs > 0)) return false;
    var L = AC.mediaLayout(n);
    /* 留白必须跟着卡片尺寸走：近边被透视放大出来的那几像素要是落在缓冲外面就会被切掉，
       大卡片（宽 1600）放大 7% 就是 30 像素，定死 10 像素的边距会露出缺口 */
    var padX = Math.max(TILT_PAD, n.w * 0.06), padY = Math.max(TILT_PAD, n.h * 0.06);
    var top = padY + L.labelRise + L.labelFont * 0.3 + L.labelGap;    // 上方标题那一行也一起歪（留的白跟 labelRect 那一行同一个数）
    var sw = n.w + padX * 2, sh = n.h + padY + top;
    var bw = Math.round(sw * bs), bh = Math.round(sh * bs);
    if (Math.max(bw, bh) > TILT_BUFPX) {
      bs *= TILT_BUFPX / Math.max(bw, bh);
      bw = Math.round(sw * bs); bh = Math.round(sh * bs);
    }
    /* 屏幕上一个方向连 3 像素一格都摊不到就别切了：透视在这个尺寸根本看不出来。
       ⚠ 这里必须写成"不满足就 return"，不能写成 `bw < 3`：卡片尺寸被写成 NaN 时 `NaN < 3` 是 false，
       旧写法就放行了 → 离屏画布被撑成 0 宽 → 后面那枚 drawImage 当场抛 IndexSizeError，
       而这条异常在渲染循环里，**一帧的异常能把整条 rAF 链带走**（画布从此不再重绘 = "点什么都没反应"）。 */
    if (!(bw >= TILT_CELL * 3) || !(bh >= TILT_ROW * 3)) return false;
    var buf = tiltBuffer(bw, bh), g2 = buf.__g;
    g2.setTransform(1, 0, 0, 1, 0, 0);
    g2.clearRect(0, 0, bw, bh);
    /* __scale 一律用主画布的缩放，不是离屏图的像素比 bs：drawNode 靠它把"几像素"换算成世界单位，
       用 bs 的话 dpr=1.5 时这张歪着的卡会比正常的卡角更尖、边线更细 */
    g2.__scale = ctx.__scale || 1;
    g2.setTransform(bs, 0, 0, bs, -(n.x - padX) * bs, -(n.y - top) * bs);
    drawNode(g2, n, now, false, opts);
    var invW = 1 / (ctx.__scale || 1);                   // 描边宽度还是按屏幕像素算
    for (var r = 0; r < rings.length; r++) {
      if (rings[r].sweep) drawTouchSweep(g2, n, invW, now);
      else drawRing(g2, n, invW, rings[r].c, rings[r].w);
    }

    var cx = n.x + n.w / 2, cy = n.y + n.h / 2;
    var dw = sw / TILT_CELL, dh = sh / TILT_ROW;
    var e = 0.6;                                        // 每块外扩一点点，块与块之间不留缝
    for (var i = 0; i < TILT_CELL; i++) {
      for (var j = 0; j < TILT_ROW; j++) {
        var u0 = -n.w / 2 - padX + i * dw, v0 = -n.h / 2 - top + j * dh;
        var pA = tiltProj(n, T, u0, v0), pB = tiltProj(n, T, u0 + dw, v0), pC = tiltProj(n, T, u0, v0 + dh);
        ctx.save();
        ctx.transform((pB.x - pA.x) / dw, (pB.y - pA.y) / dw,
          (pC.x - pA.x) / dh, (pC.y - pA.y) / dh, cx + pA.x, cy + pA.y);
        ctx.drawImage(buf, (u0 + n.w / 2 + padX) * bs, (v0 + n.h / 2 + top) * bs,
          dw * bs, dh * bs, -e, -e, dw + e * 2, dh + e * 2);
        ctx.restore();
      }
    }
    drawTiltGlare(ctx, n, T);
    return true;
  }

  /** 这颗节点此刻斜了多少（没斜返回 false，不用压变换） */
  function tiltOf(opts, id) {
    return opts.tilt && opts.tilt[id] ? opts.tilt[id] : null;
  }

  /** 只要视野里还有实线，光带就得一帧帧往前推；没连线、全是虚线时画布照样静止 */
  AC.flowNeeded = function (doc, cam, W, H) {
    if (!doc.edges.length) return false;
    var vw = (W || cam.vw) / cam.scale, vh = (H || cam.vh) / cam.scale;
    var m = 240 / cam.scale;
    var x0 = cam.x - m, y0 = cam.y - m, x1 = cam.x + vw + m, y1 = cam.y + vh + m;
    function on(n) { return !(n.x > x1 || n.x + n.w < x0 || n.y > y1 || n.y + n.h < y0); }
    for (var i = 0; i < doc.edges.length; i++) {
      var e = doc.edges[i];
      if (e.dashed) continue;
      var a = doc.byId(e.from), b = doc.byId(e.to);
      if (a && b && !a.hidden && !b.hidden && on(a) && on(b)) return true;
    }
    return false;
  };

  /** 主绘制入口：自己负责设置世界变换 */
  AC.drawScene = function (ctx, doc, cam, opts) {
    opts = opts || {};
    var dpr = opts.dpr || 1;
    var W = opts.width || cam.vw, H = opts.height || cam.vh;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (opts.background) { ctx.fillStyle = opts.background; ctx.fillRect(0, 0, W, H); }

    ctx.setTransform(cam.scale * dpr, 0, 0, cam.scale * dpr, -cam.x * cam.scale * dpr, -cam.y * cam.scale * dpr);
    ctx.__scale = cam.scale;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    var view = { x: cam.x, y: cam.y, w: W / cam.scale, h: H / cam.scale };
    var margin = 240 / cam.scale;
    function visible(n) {
      return !(n.x > view.x + view.w + margin || n.x + n.w < view.x - margin ||
        n.y > view.y + view.h + margin || n.y + n.h < view.y - margin);
    }

    /* opts.now：自测要按死的时钟（流动高光的位置、动效进度都从它推），
       平时主循环不传，就走真实时钟 */
    var now = opts.now || AC.now();
    /* 选中那一串 id 每帧包一份 Set：卡片每一眼都要问一次"你选中了吗"（见 isSelId）。
       外面传进来的是 Selection 对象（自带 has）就直接用，省掉每帧重建。 */
    var selArr = opts.selection || [];
    var selSet = selArr.has ? selArr : (opts.selSet || new Set(selArr));
    opts.isSel = function (id) { return selSet.has(id); };
    var nodes = doc.sorted();
    /* 编组框抬头那颗成员数：每帧扫一遍节点数出来，别在画每个框时各扫一遍全表 */
    if (!opts.groupCounts) opts.groupCounts = AC.groupCounts(doc);

    /* 世界原点那颗十字标按要求去掉了（#247）：新工程的正中和空画布那三行引导重叠，
       看着像引导的一部分。「回到原点」那颗按钮还在，只是画布上不再画这个标记。 */
    function skipText(n) { return opts.editing && n.id === opts.editing; }

    // 层级：frame 容器 → 连线 → 卡片 → 选中框/描边 → + 圆钮（最上面）
    for (var i = 0; i < nodes.length; i++) if (nodes[i].type === 'frame' && visible(nodes[i])) drawNode(ctx, nodes[i], now, skipText(nodes[i]), opts);

    /* 连线画在卡片之前 = 最下面一层：伸进节点框里的那一截会被卡片盖住，
       看起来就是"线连到边框为止"，不会再有线压在图片上。
       视野外的线在 drawEdge 里按贝塞尔四个控制点的外框直接跳过 —— 之前几百根线
       每帧全算全画，拖一根线、点一次匹配素材要等好几帧才画上，看着就是"连上卡断了"。
       顺便记下这一帧有没有画实线，主循环拿它决定要不要接着刷（省掉单独再扫一遍全部线）。 */
    var vx0 = view.x - margin, vy0 = view.y - margin;
    var vx1 = view.x + view.w + margin, vy1 = view.y + view.h + margin;
    var eopts = {
      selected: (opts.selectedEdges || [])[0], now: now,
      flash: opts.flash, forExport: opts.forExport, view: [vx0, vy0, vx1, vy1]
    };
    /* 导出要的是"这张图长什么样"，所以整张图的线全画；屏幕上才按选中关系收着画。
       屏幕上还只跟着「这一帧该画的那些」走 —— 5000 条线时不再每帧把全表扫一遍。 */
    var eList = opts.forExport ? doc.edges : AC.edgeVis(doc, opts.selection, opts.selectedEdges, opts.edgeHot);
    var solid = null, special = null, batch = Object.create(null);
    var sc0 = ctx.__scale || 1;
    for (i = 0; i < eList.length; i++) {
      var eg = eList[i];
      /* 选中的那根要变白、刚连上的那根要演"长出来" + 脉冲：样式跟别人不一样，只能单独描 */
      if (eopts.selected === eg.id || (opts.flash && opts.flash.id === eg.id)) {
        (special || (special = [])).push(eg);
        continue;
      }
      var g = edgeGeom(ctx, doc, eg, eopts);
      if (!g) continue;
      if (!eg.dashed && !opts.forExport) (solid || (solid = [])).push(eg);
      /* 归堆的键 = 虚/实 + 线宽（按 0.25 像素分档，看起来一样就并到同一条路径里） */
      var bkey = (eg.dashed ? 'd' : 's') + Math.round(g.w * 4);
      var b0 = batch[bkey] || (batch[bkey] = { w: g.w, dashed: eg.dashed, list: [] });
      b0.list.push(g.p);
    }
    for (var bk in batch) {
      var b = batch[bk];
      ctx.strokeStyle = EDGE_COLOR;
      ctx.lineWidth = b.w;
      ctx.setLineDash(b.dashed ? edgeDash(b.w, sc0) : []);
      ctx.beginPath();
      for (i = 0; i < b.list.length; i++) curvePath(ctx, b.list[i]);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    for (i = 0; i < (special || []).length; i++) {
      if (drawEdge(ctx, doc, special[i], eopts)) (solid || (solid = [])).push(special[i]);
    }
    /* 第二遍只补流动高光：条数在预算内就逐条流；超了就只流选中的那根，
       一根都不流时如实回报 sawFlow = false，画布才真能闲下来 */
    opts.sawFlow = false;
    if (solid) {
      var freeFlow = solid.length <= AC.FLOW_MAX_EDGES, selE = eopts.selected;
      for (i = 0; i < solid.length; i++) {
        if (!freeFlow && solid[i].id !== selE) continue;
        flowEdge(ctx, doc, solid[i], eopts);
        opts.sawFlow = true;
      }
    }
    if (!opts.forExport && opts.cuts) {
      for (i = 0; i < opts.cuts.length; i++) drawCut(ctx, opts.cuts[i], now);
    }

    /* 线头正压在谁家里 → 那张卡边框流光。每帧只量一次，普通画法和 3D 那张共用这一个结论 */
    var sweepN = opts.forExport ? null : AC.sweepTargetAt(doc, opts.connecting);
    opts.sweepId = sweepN ? sweepN.id : null;

    /* 卡片这一遍：线头正压在框上的那张走 3D 透视（只有媒体节点会斜，见 app.js layoutTilt）。
       它的描边已经烘进离屏图里了，所以后面那两遍画环的要跳过它（drawnTilt） */
    var drawnTilt = {};
    var selVisible = null;
    for (i = 0; i < nodes.length; i++) {
      var tn2 = nodes[i];
      if (tn2.type === 'frame' || !visible(tn2)) continue;
      /* 顺手记下"这一帧真在屏幕上的那几张选中卡"：选中那一圈描边、⤢、一键识别全都只画看得见的。
         框选 3000 张时按选中名单画就是每帧 3000 圈描边（其中两千九百圈在屏幕外），
         一帧 30 毫秒全花在那儿 —— 用户 2026-10-20 要的那档极端规模正是要过这一关。 */
      if (isSelId(opts, tn2.id)) (selVisible || (selVisible = [])).push(tn2);
      var T2 = tiltOf(opts, tn2.id);
      if (tiltActive(T2) && !opts.forExport &&
        drawTiltCard(ctx, tn2, T2, opts, now, tiltRings(tn2, opts))) {
        drawnTilt[tn2.id] = 1;
        continue;
      }
      drawNode(ctx, tn2, now, skipText(tn2), opts);
    }

    if (opts.forExport) return;

    var inv = 1 / cam.scale;
    var sel = opts.selection || [];
    /* 多选共用的那两颗 ⊕（#292 右边那颗 + 2026-11-07 左边那颗）：每帧只算一次，画 / 点得到 / 拖线起点都问这一份 */
    var hub = sel.length > 1 ? AC.hubDots(doc, sel) : null;

    // 单选：外框 + 四角手柄 + 四边端口
    if (sel.length === 1) {
      var n = doc.byId(sel[0]);
      var isFrame = !!(n && n.type === 'frame');
      if (isFrame) {
        /* 编组框不给四角白方块、不给灰色外框：选中信号就是框自己那一圈 #848484 边（截图 2），
           再加四条边上的白条（拖它们上下左右延伸）。右边那颗是 + 圆钮（#161），左边那颗仍是
           端口小圆点（它的输入端）—— 所以这一支要把端口画出来，drawPorts 里自己跳过右边那一颗 */
        drawGroupEdges(ctx, n, inv);
        drawPorts(ctx, n, inv);
      } else if (n) {
        if (!drawnTilt[n.id]) drawRing(ctx, n, inv, n.locked ? '#8a8a96' : RING_COLOR, 3);
        /* 图片 / 视频 / 文本节点不画四角方块（选中后只留描边，跟参考截图一致；文本 2026-10-17 也照这套）。
           注意：热区还在 —— hit.handleAt 不看这里画没画，所以四角照样能拖、拖角时白弧照旧亮起 */
        if (!n.locked && !AC.isCard(n)) {
          var hs = 9 * inv;
          var pts = AC.handlePoints(n);
          ctx.fillStyle = '#ffffff';
          for (var k = 0; k < pts.length; k++) {
            ctx.beginPath();
            ctx.rect(pts[k].x - hs / 2, pts[k].y - hs / 2, hs, hs);
            ctx.fill();
            ctx.strokeStyle = 'rgba(0,0,0,.55)';
            ctx.lineWidth = 1.5 * inv;
            ctx.stroke();
          }
        }
        // 端口（连线锚点）。图片/视频/文本节点左右两端都有 + 圆钮，不再另画一圈小锚点
        // （2026-10-17 用户要文本也照图片那样有输入端、输出端 → 这一档从 isMedia 换成 isCard）
        if (!AC.isCard(n)) drawPorts(ctx, n, inv);
      }
    } else if (sel.length > 1) {
      var sv = selVisible || [];
      for (i = 0; i < sv.length; i++) {
        if (drawnTilt[sv[i].id]) continue;
        drawRing(ctx, sv[i], inv, RING_COLOR, 2);
      }
      var bb = doc.boundsOf(selSet);
      /* ↑ 交的是这一帧已经备好的那份选中 Set（selSet），不再把 sel 那串 id 重新包一份 ——
         多选那一眼每帧都要量包围盒，3000 张框选时那就是第二份 3000 成员的集合（审计⑦ C6） */
      /* 多选之后那圈虚线包围盒也一起改白（用户 2026-10-19 补的：「框选多个节点的框选线是白色的」——
         拖那一下的框 #158 已经白了，留在屏幕上这一圈还是蓝的，说的就是它） */
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1 * inv;
      ctx.setLineDash([6 * inv, 4 * inv]);
      ctx.strokeRect(bb.x - 6 * inv, bb.y - 6 * inv, bb.w + 12 * inv, bb.h + 12 * inv);
      ctx.setLineDash([]);
    }
    /* 文本卡片右上角那颗「展开」：选中或悬停才出现（跟 + 同一套规矩 —— 看不见就不许点得着）。
       点它开一个居中的大编辑窗，收起时写回卡片（抓取判定在 hit.expandAt，同一个 AC.expandRect）。 */
    if (!opts.forExport) {
      /* 候选只从"屏幕上真在的那几张选中卡"里取（selVisible），不再拿整份选中名单去量 */
      var exNodes = (selVisible || []).slice();
      if (opts.hover) {
        var hovN = doc.byId(opts.hover);
        if (hovN && !hovN.hidden && visible(hovN) && exNodes.indexOf(hovN) < 0) exNodes.push(hovN);
      }
      for (i = 0; i < exNodes.length; i++) {
        var exN = exNodes[i];
        if (exN.type !== 'text' || exN.locked) continue;
        if (exN.w * cam.scale < LOD_LABEL) continue;      // 窄到名字都放不下时，这颗更小，不画
        var exR = AC.expandRect(exN, cam.scale);
        /* 触碰效果照提示词框那颗 .gp-exp:hover：一圈 #1f1f1f 的圆角底（8/30 那一档圆角）+ 图标提亮 */
        var exHot = opts.hoverExpand === exN.id;
        if (exHot) {
          ctx.fillStyle = '#1f1f1f';
          AC.roundRectPath(ctx, exR.x, exR.y, exR.w, exR.h, exR.w * (8 / 30));
          ctx.fill();
        }
        ctx.strokeStyle = exHot ? '#d4d4d4' : '#a1a1a1';
        ctx.lineWidth = exR.line;
        expandGlyph(ctx, exR.gx, exR.gy, exR.gs);
      }
      /* 识别卡里面左上角那颗「一键识别」（用户 2026-10-20 从卡片下面那块面板挪进来的，长相照「匹配素材」那一格）：
         候选跟 ⤢ 同一批（选中或悬停的那一两张 —— 画不出来的东西也不许点得着），导出拍照也不画。 */
      for (i = 0; i < exNodes.length; i++) {
        var rn = exNodes[i];
        if (!rn.recog || rn.locked) continue;
        if (rn.w * cam.scale < LOD_LABEL) continue;
        var RR = AC.recogRunRect(rn, cam.scale, ctx);
        var RP = AC.RECOG.pill;
        ctx.save();
        AC.roundRectPath(ctx, RR.x, RR.y, RR.w, RR.h, RR.r);
        ctx.fillStyle = opts.hoverRun === rn.id ? RP.hover : RP.bg;
        ctx.fill();
        ctx.strokeStyle = RP.ring;
        ctx.lineWidth = RR.ring;
        ctx.stroke();
        ctx.fillStyle = RP.fg;
        ctx.font = RP.weight + ' ' + RR.fs + 'px ' + FONT_STACK;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('一键识别', RR.tx, RR.ty);
        ctx.restore();
      }
    }

    /* 悬停高亮：便签/文本沿用选中那套描边，只是更细一点。
       图像/视频节点不亮边框 —— 鼠标滑上去只呼出左右 +，卡片自己不该跟着发亮 */
    if (opts.hover && sel.indexOf(opts.hover) < 0) {
      var hn = doc.byId(opts.hover);
      if (hn && hn.type !== 'frame' && !AC.isMedia(hn)) drawRing(ctx, hn, inv, RING_COLOR, 2);
    }

    /* 四角的白弧：光标晃到哪个角，那个角的圆角外面就亮起这段弧（参考截图的样式），
       意思是"按住这儿拖就能缩放"，不用先把卡片点选中 */
    if (opts.hoverHandle) {
      var hhn = doc.byId(opts.hoverHandle.id);
      if (hhn && !hhn.hidden) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 3.5 * inv;
        ctx.lineCap = 'round';
        var hhs = AC.cornerArcs(hhn);
        for (var hhi = 0; hhi < hhs.length; hhi++) {
          if (hhs[hhi].id !== opts.hoverHandle.handle) continue;
          ctx.beginPath();
          ctx.arc(hhs[hhi].cx, hhs[hhi].cy, hhs[hhi].R, hhs[hhi].a0, hhs[hhi].a1);
          ctx.stroke();
        }
        ctx.lineCap = 'butt';
      }
    }

    // 框选（用户 2026-10-19：这个框要白色的）
    if (opts.marquee) {
      var rq = opts.marquee;
      ctx.fillStyle = 'rgba(255,255,255,.14)';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1 * inv;
      ctx.fillRect(rq.x, rq.y, rq.w, rq.h);
      ctx.strokeRect(rq.x, rq.y, rq.w, rq.h);
    }

    // 对齐辅助线
    if (opts.guides && opts.guides.length) {
      /* 样式（用户 2026-10-21 晚拿两张截图钉死）：**白色短虚线**，而且**只画在对上那两张卡的范围内**。
         颜色这一条覆盖 #214-2 那次的「跟选中豆包账号同色的高亮蓝」—— 他这次给的截图是白的，以图为准；
         长度他确认了就是「到那两张卡为止」：整屏都是线的时候，看不出是跟谁对齐上的。
         线段两端由 snapMove 算好（from/to = 对上那两张卡的并集）。 */
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,.86)';
      ctx.lineWidth = 1 * inv;
      ctx.setLineDash([6 * inv, 4 * inv]);
      for (var gi = 0; gi < opts.guides.length; gi++) {
        var g = opts.guides[gi];
        ctx.beginPath();
        if (g.axis === 'v') { ctx.moveTo(g.pos, g.from); ctx.lineTo(g.pos, g.to); }
        else { ctx.moveTo(g.from, g.pos); ctx.lineTo(g.to, g.pos); }
        ctx.stroke();
      }
      ctx.restore();
    }

    // 正在拉出的连线
    if (opts.connecting) {
      /* 从多选共用那两颗 ⊕ 拖出去（#292 + 左边那颗）：线的起点就是被拖那一颗的圆心 ——
         拿一个零尺寸的小矩形喂给 anchor()，它算出来的那一头锚点正好就是这个点，不用另写一套曲线 */
      var cn = opts.connecting.hub
        ? (function () { var hp = opts.connecting.side === 'left' ? opts.connecting.hub.in : opts.connecting.hub.out;
            return { x: hp.x, y: hp.y, w: 0, h: 0 }; })()
        : doc.byId(opts.connecting.fromId);
      if (cn) {
        var ghost = { x: opts.connecting.x - 1, y: opts.connecting.y - 1, w: 2, h: 2 };
        var cp = AC.edgePath(cn, ghost, opts.connecting.side, null);
        /* 拉出来的预览线：白色虚线（你指定的），连上之后才变成那条灰色实线 */
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = AC.edgeWidthFor(cn, cn, cam.scale);
        /* 跟连好那条线同一个粗、同一套虚线图案（屏幕上 8 实 / 5 空，圆头糊不住） */
        var gpx = ctx.lineWidth * cam.scale;
        ctx.setLineDash([Math.max(1, 8 - gpx) * inv, (5 + gpx) * inv]);
        ctx.beginPath();
        ctx.moveTo(cp.p0.x, cp.p0.y);
        ctx.bezierCurveTo(cp.p1.x, cp.p1.y, cp.p2.x, cp.p2.y, cp.p3.x, cp.p3.y);
        ctx.stroke();
        ctx.setLineDash([]);
        /* 吸住了：目标锚点亮一圈白环 + 一个蓝点，明确告诉用户"松手就连上"。
           预览线本身仍然保持虚线 —— 没连上之前都是虚线，这是你定的规则 */
        var sn = opts.connecting.snap;
        /* 线头碰到别的节点框：那个节点整圈描边亮起白色 —— 录屏里就是这一下告诉你"能接上" */
        if (sn && sn.d <= TOUCH_GLOW) {
          var tn = doc.byId(sn.id);
          /* 那张卡正在 3D 倒下去时，白环已经烘在离屏图里跟着它一起歪了，这里不能再画一遍 */
          if (tn && !drawnTilt[tn.id]) drawRing(ctx, tn, inv, '#ffffff', 3);
        }
        /* 线头自己：白芯 + 一圈蓝辉光（跟录屏那条发光的线头一致） */
        ctx.save();
        ctx.fillStyle = 'rgba(120,170,255,.32)';
        ctx.beginPath();
        ctx.arc(opts.connecting.x, opts.connecting.y, 9 * inv, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(opts.connecting.x, opts.connecting.y, 3.2 * inv, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    /* 线头压在卡片里面（任意区域，不只在锚点附近）：那张卡整圈边框一道白光从左往右扫过去。
       摆在这里而不是摆在预览线那一块里：它是"目标卡片"的反馈，跟源卡片在不在没关系。
       正在 3D 倒下去的那张已经烘进离屏图了，不再画第二遍 */
    if (sweepN && !drawnTilt[sweepN.id]) drawTouchSweep(ctx, sweepN, inv, now);

    /* + 圆钮最后一遍画 = 永远在最上面：卡片、连线、选中框、拖拽预览线都盖不住它 */
    if (!opts.forExport) {
      var tops = { p: AC.topNodeAt(doc, opts.pointer), c: AC.topNodeAt(doc, opts.connecting) };
      for (i = 0; i < nodes.length; i++) {
        var dotN = nodes[i];
        if ((!AC.isCard(dotN) && dotN.type !== 'frame') || dotN.hidden || dotN.locked || !visible(dotN)) continue;
        var dotP = dotProgress(doc, dotN, opts, now, tops);
        if (dotP > 0.01) drawAddDots(ctx, dotN, dotP, dotMagnetFor(dotN, opts), hub);
      }
      /* 多选共用的那两颗 ⊕（#292 + 2026-11-07 左边那颗）：跟卡片自己那两颗同一遍画（永远在最上面），
         它们一出现，选中那几张卡**左右各自那颗都不画了** —— 左边那颗是这几张的总输入端，
         右边那颗是总输出端，两头各管一张一张地连没意义（要单连某一张就只选那一张）。 */
      if (hub && !opts.forExport) drawHubDot(ctx, hub, 1);
    }
  };

  /** 选中那一颗左右的连线端口（白芯 + 蓝圈）：便签那一类两头都用得上；卡片两头都是 + 圆钮、
      编组框只有右边那颗是 + 圆钮（那颗自己就能拖出连线、原地松手长一张连过来的），那两侧不另画小圆点 */
  function drawPorts(ctx, n, inv) {
    var pr = 5 * inv;
    var ports = AC.nodePorts(n);
    for (var s in ports) {
      if (n.type === 'frame' && s === 'right') continue;
      ctx.beginPath();
      ctx.arc(ports[s].x, ports[s].y, pr, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff'; ctx.fill();
      ctx.strokeStyle = '#4d6dff'; ctx.lineWidth = 2 * inv; ctx.stroke();
    }
  }

  /** 只给四角手柄：四边中点留给连线端口，避免两者抢同一个点 */
  AC.handlePoints = function (n) {
    return [
      { id: 'nw', x: n.x, y: n.y },
      { id: 'ne', x: n.x + n.w, y: n.y },
      { id: 'sw', x: n.x, y: n.y + n.h },
      { id: 'se', x: n.x + n.w, y: n.y + n.h }
    ];
  };

  /** 四角那段"这里能拖着缩放"的白弧：圆心 = 卡片圆角的圆心，半径 = 圆角 × 1.3（量的参考截图），
      所以弧正好套在圆角外面一点。画弧和点弧都读这一份，才不会"看得见却抓不着" */
  AC.cornerArcs = function (n) {
    const r = Math.max(0, Math.min(n.radius || 0, n.w / 2, n.h / 2));
    const R = Math.max(r, 6) * 1.3, Q = Math.PI / 2;
    return [
      { id: 'nw', x: n.x, y: n.y, cx: n.x + r, cy: n.y + r, sx: -1, sy: -1, a0: Q * 2, a1: Q * 3, R: R },
      { id: 'ne', x: n.x + n.w, y: n.y, cx: n.x + n.w - r, cy: n.y + r, sx: 1, sy: -1, a0: -Q, a1: 0, R: R },
      { id: 'sw', x: n.x, y: n.y + n.h, cx: n.x + r, cy: n.y + n.h - r, sx: -1, sy: 1, a0: Q, a1: Q * 2, R: R },
      { id: 'se', x: n.x + n.w, y: n.y + n.h, cx: n.x + n.w - r, cy: n.y + n.h - r, sx: 1, sy: 1, a0: 0, a1: Q, R: R }
    ];
  };

  AC.FONT_STACK = FONT_STACK;
})(window.AC = window.AC || {});
