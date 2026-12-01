((AC) => {
  'use strict';

  const HANDLE_HIT = 8;   // 屏幕像素
  /* 四角那段白弧最多探出卡片边这么远（世界像素，= cornerArcs 的 R − 圆角半径）。
     免选中拖角时先按这个范围找卡片，才够得着画在卡片外面的弧 */
  const ARC_REACH = 8;
  const PORT_HIT = 9;
  const EDGE_HIT = 10;    // 离线多远算点中/剪断到它（你要的 10 像素）
  const FRAME_GRAB = 14;  // 屏幕像素：压在编组框这条边内侧这一圈 = 拖着整组走；再往里 = 让给框选
  const CONNECT_SNAP = 30;  // 拖连线时离锚点多近会被吸上去（你定的 30 像素）

  /* 只有四角：卡片中点是连线端口的位置，等比缩放也只拖角（handlePoints 只发这四个） */
  const CURSORS = {
    nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize'
  };

  /** 点到线段的距离（屏幕像素） */
  function segDist(pt, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
    if (!len2) return Math.hypot(pt.x - a.x, pt.y - a.y);
    let t = ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / len2;
    t = t < 0 ? 0 : (t > 1 ? 1 : t);
    return Math.hypot(pt.x - (a.x + t * dx), pt.y - (a.y + t * dy));
  }

  class Hit {
    constructor(app) { this.app = app; }

    nodeAt(sp, opts) {
      const { doc, camera: cam } = this.app;
      const w = cam.toWorld(sp.x, sp.y);
      /* pad 用屏幕像素给，换算到世界；节点边框上的端口要留容差 */
      const p = (opts && opts.pad ? opts.pad / cam.scale : 0) + 1e-6;
      /* 那个 1e-6 不是凑数的：正好压在边框上的点，屏幕↔世界来回一趟会带出浮点零头，
         差多少取决于当前缩放和视口宽 —— 于是"角点算不算在卡片里"会随窗口大小翻面
         （右栏从 276 改到 320 就把自测里那条角上判据翻红了）。边框本来就该算在卡片内。 */
      const order = AC.SpatialIndex ? AC.SpatialIndex.queryPoint(doc, w.x, w.y, p) : doc.hitOrder();
      const allowFrame = opts && opts.allowFrame;
      for (const n of order) {
        if (n.hidden) continue;
        if (n.type === 'frame' && !allowFrame) continue;
        if (w.x >= n.x - p && w.x <= n.x + n.w + p && w.y >= n.y - p && w.y <= n.y + n.h + p) return n;
      }
      if (allowFrame) return null;
      for (const f of order) {
        if (f.type === 'frame' && !f.hidden && AC.pointInRect(w.x, w.y, f)) return f;
      }
      return null;
    }

    nodesInRect(rect) {
      const doc = this.app.doc;
      const cand = AC.SpatialIndex ? AC.SpatialIndex.queryRect(doc, rect) : doc.nodes;
      const out = [];
      for (let i = 0; i < cand.length; i++) {
        const n = cand[i];
        if (!n.hidden && AC.rectsOverlap(n, rect)) out.push(n);
      }
      return out;
    }

    /** 热区 = 角点上原来那个 8px 方框 + 看得见的那段白弧（画出来就必须点得着）。
        方框只管"贴着角"，弧那一条管"弧扫到哪儿都能抓"，两条都算最近的那个角：
        缩到百分之十几时整个节点在屏幕上只有几像素，四个角全挤在容差里，按顺序返回会把
        「右下角」认成「右上角」，一拖就把节点顶部拽飞 */
    handleAt(node, sp) {
      /* 识别卡不吃拖角缩放（用户 2026-10-20 定的：大小不由拖角定；#512 起大小是**定稿的 480×270 世界值**，
         随画布等比缩放，但仍旧不给拖）——
         四角那段白弧也就不画：画了抓不到 = "看得见的按钮点不着"，反过来才是要的 */
      if (node.recog) return null;
      const cam = this.app.camera, arcs = AC.cornerArcs(node);
      let best = null, bestD = Infinity;
      for (const a of arcs) {
        const c = cam.toScreen(a.x, a.y);
        let on = Math.abs(sp.x - c.x) <= HANDLE_HIT && Math.abs(sp.y - c.y) <= HANDLE_HIT;
        if (!on) {
          const cc = cam.toScreen(a.cx, a.cy);
          /* 朝卡片外为正：只有落在角外面那 1/4 圈、且离弧线 8px 以内才算 */
          const ex = (sp.x - cc.x) * a.sx, ey = (sp.y - cc.y) * a.sy;
          on = ex >= 0 && ey >= 0 && Math.abs(Math.hypot(ex, ey) - a.R * cam.scale) <= HANDLE_HIT;
        }
        if (!on) continue;
        const d = Math.hypot(sp.x - c.x, sp.y - c.y);
        if (d < bestD) { best = a.id; bestD = d; }
      }
      return best;
    }

    portAt(node, sp) {
      const cam = this.app.camera;
      const ports = AC.nodePorts(node);
      for (const side in ports) {
        /* 卡片左右两端都是 + 圆钮、编组框只有右边那颗，那两侧不另画端口小圆点，也就别点着；
           框**左边**那颗小圆点是它的输入端锚点（2026-11-07 02:1x 撤掉框左边的 + 之后又回来了）
           （见 renderer 的 drawPorts，两边同一份判据 AC.dotSides） */
        if (AC.isCard(node) && (side === 'left' || side === 'right')) continue;
        if (node.type === 'frame' && side === 'right') continue;
        const s = cam.toScreen(ports[side].x, ports[side].y);
        if (Math.hypot(s.x - sp.x, s.y - sp.y) <= PORT_HIT) return side;
      }
      return null;
    }

    /** 媒体节点左右两侧的 + 圆钮（在节点外面，nodeAt 抓不到，必须单独测）。
        抓的位置 = 磁吸之后的位置，跟画出来的一致，不然"点看到的钮"会抓空 */
    dotAt(node, sp, hub) {
      const cam = this.app.camera;
      const r = AC.mediaLayout(node).dot / 2;      // 抓取圈 = 这颗钮本身的大小（跟着卡片走）
      const ptr = cam.toWorld(sp.x, sp.y);
      for (const side of AC.dotSides(node)) {
        /* 多选共用那两颗 ⊕ 一出现，选中那几张卡自己左右两颗都不算数了（跟 renderer 同一份判据：
           没画出来就不许点着） */
        if (hub && hub.set[node.id]) continue;
        const a = AC.dotAnchor(node, side, ptr);
        const c = cam.toScreen(a.x, a.y);
        if (Math.hypot(c.x - sp.x, c.y - sp.y) <= r * cam.scale + 4) return side;
      }
      return null;
    }

    /** 屏幕上画出来的 + 都能点：被选中、被悬停，或光标进了它的吸附范围。
        抓取半径比吸附范围小，所以"点得到"的钮一定已经画出来了，不会出现点到看不见的东西。
        靠距离呼出的那颗，光标压在别的（画在它上面的）卡片里时不算 —— 跟 renderer 同一套规则。
        编组里的卡片（用户 2026-10-19 定的）：**没选中就既不露也点不到**，跟 renderer 的 dotsWanted 同步 */
    dotVisible(node, ptr, top) {
      const app = this.app;
      if (app.selection.has(node.id)) return true;
      if (AC.dotNeedsSel(node)) return false;
      if (app.hoverId === node.id) return true;
      return AC.dotNear(node, ptr) && !AC.dotBlocked(app.doc, node, ptr, top);
    }

    /** 全画布找最近的 +：不用先选中，光标晃到哪个节点的吸附范围，那个节点的钮就能点。
        多个钮都够得着时取圆心最近的那个 */
    dotHit(sp) {
      const cam = this.app.camera;
      const ptr = cam.toWorld(sp.x, sp.y);
      const order = this.app.doc.hitOrder();
      /* 遮挡判断只看"光标底下最上面那张"，一次量好给所有候选用（否则又是 O(N²)） */
      const top = AC.topNodeAt(this.app.doc, ptr);
      let best = null, bestD = Infinity;
      /* 多选共用的那两颗 ⊕（#292 右边那颗 + 2026-11-07 他按截图补的左边那颗）先量：它们一出现就把
         选中那几张卡自己左右两颗都顶掉了（同一份判据），画在最上面，所以也最优先 ——
         命中右边那颗 = 这一趟给**每张**选中卡各连一根出去；命中左边那颗 = 各连一根进来。
         两颗都够得着时取圆心最近的那个（同一档半径，正常差着一整个包围盒宽） */
      const hub = AC.hubDots(this.app.doc, this.app.selection.ids);
      if (hub) {
        let 哪颗 = null, 那颗d = Infinity;
        [['right', hub.out], ['left', hub.in]].forEach(function (p) {
          const hc = cam.toScreen(p[1].x, p[1].y);
          const d = Math.hypot(hc.x - sp.x, hc.y - sp.y);
          if (d <= hub.r * cam.scale + 4 && d < 那颗d) { 哪颗 = p[0]; 那颗d = d; }
        });
        if (哪颗)
          return { kind: 'dot', id: hub.ids[0], side: 哪颗, node: this.app.doc.byId(hub.ids[0]), hub: hub };
      }
      for (let i = 0; i < order.length; i++) {
        const n = order[i];
        if ((!AC.isCard(n) && n.type !== 'frame') || n.locked || n.hidden) continue;
        if (!this.dotVisible(n, ptr, top)) continue;
        const side = this.dotAt(n, sp, hub);
        if (!side) continue;
        const a = AC.dotAnchor(n, side, ptr);
        const c = cam.toScreen(a.x, a.y);
        const d = Math.hypot(c.x - sp.x, c.y - sp.y);
        if (d < bestD) { best = { kind: 'dot', id: n.id, side: side, node: n }; bestD = d; }
      }
      return best;
    }

    /** 拖连线时的磁吸：屏幕 30px 内有可连的锚点就吸上去，返回 {id, side, x, y, d} 或 null。
        媒体节点左右是 + 圆钮：量的是圆心，落点也是圆心 —— 线头 latch 在那颗 + 上，
        松手前看到的就是"吸在钮上"，连好之后线仍然画到卡片边上的端口。
        每个候选节点只考虑"朝向起点那一侧"的那一个锚点：便签比高更宽，
        如果四个方向都参加，指针落在节点中间会吸到上下边，线从头顶进来 —— 那不是用户想要的 */
    snapAt(sp, from) {
      const cam = this.app.camera, doc = this.app.doc;
      if (!from) return null;
      let best = null, bestD = CONNECT_SNAP + 1;
      for (const n of doc.hitOrder()) {
        if (n.id === from.id || n.locked || n.hidden) continue;
        /* 只认「对面那一端」（左=输入、右=输出）：
           从输出端起拖 → 只能落到对方的输入端（左）；
           从输入端起拖 → 落点是对方的输出端（右），松手时连线方向反过来接。
           两端同一侧（右连右、左连左）在这一步就选不出来，所以连不上。 */
        const fromSide = (this.app.connecting && this.app.connecting.side) === 'left' ? 'left' : 'right';
        const side = fromSide === 'left' ? 'right' : 'left';
        const w = AC.nodePorts(n)[side];
        let aim = cam.toScreen(w.x, w.y), land = { x: w.x, y: w.y };
        if (AC.isCard(n) && (side === 'left' || side === 'right')) {
          /* 判定必须用 + 的"老家"圆心，不能用它磁吸之后的位置：拖线时钮正追着线头走，
             拿追过来的位置当目标，30 像素的圈会被撑成几百像素，离得老远就"自己连上了" */
          const M = AC.mediaRects(n);
          const rc = side === 'left' ? M.dotL : M.dotR;
          land = { x: rc.x + rc.w / 2, y: rc.y + rc.h / 2 };
          aim = cam.toScreen(land.x, land.y);
        }
        const d = Math.hypot(aim.x - sp.x, aim.y - sp.y);
        if (d < bestD) { bestD = d; best = { id: n.id, side: side, x: land.x, y: land.y, d: Math.round(d) }; }
      }
      return best;
    }

    /** 「那一两张热点文本卡」：选中 + 悬停 —— 右上角 ⤢ 和识别卡左上角那颗「一键识别」都只画在这几张上，
        抓取范围跟渲染器必须是同一份候选，否则就是"点得到看不见的东西" */
    hotTextIds() {
      const app = this.app;
      const ids = app.selection.ids.slice();
      /* 审计⑦（C6）：`has` 走 Selection 那份 Set —— 框选 3000 张时 `ids.indexOf(悬停那张)`
         是最坏 3000 次比较，而这一句在每次光标移动的判断里都要跑。 */
      if (app.hoverId && !app.selection.has(app.hoverId)) ids.push(app.hoverId);
      return ids;
    }

    /** 文本卡片右上角那颗「展开」。只在它真的画出来的时候算：选中或悬停的那一两张文本卡
        （候选就这两张，不扫全表 —— 抓取范围跟 renderer 画的必须是同一套，否则"点得到看不见的水印"） */
    expandAt(sp) {
      const app = this.app, cam = app.camera;
      const cand = this.hotTextIds();
      for (let i = 0; i < cand.length; i++) {
        const n = app.doc.byId(cand[i]);
        if (!n || n.type !== 'text' || n.locked || n.hidden) continue;
        const R = AC.expandRect(n, app.camera.scale);
        const a = cam.toScreen(R.x, R.y), b = cam.toScreen(R.x + R.w, R.y + R.h);
        if (sp.x >= a.x && sp.x <= b.x && sp.y >= a.y && sp.y <= b.y) return { kind: 'expand', id: n.id, node: n };
      }
      return null;
    }

    /** 卡片那句状态字下面那颗「取消等待」/「取消生成」（用户 2026-10-21 要这颗长在卡片上，
        2026-10-23 #293 又要它连「正在生成中」也长出来）。
        候选就取"此刻真在忙的那几张"（busyAt 那张表就是渲染器盖骨架用的同一份），
        状态字和那颗的名字都问渲染器那两个助手 —— 画出来的和点得到的永远是同一个。 */
    cancelWaitAt(sp) {
      const app = this.app, cam = app.camera;
      const notes = (app.genPanel && app.genPanel.busyNote) || {};
      const at = (app.genPanel && app.genPanel.busyAt) || null;
      const ahead = (app.genPanel && app.genPanel.busyAhead) || {};
      if (!at) return null;
      const ids = Object.keys(at);
      for (let i = 0; i < ids.length; i++) {
        const n = app.doc.byId(ids[i]);
        if (!n || n.hidden) continue;
        const note = notes[ids[i]] || '';
        const R = AC.waitConfirmUI(n, cam.scale, app.measureCtx,
          AC.genWords(n, ahead[ids[i]] || 0, note), AC.cancelLabel(note, n.type));
        if (!R) continue;                     // 卡片小到画不下这两句 = 这颗不存在（不点看不见的东西）
        const a = cam.toScreen(R.x, R.y), b = cam.toScreen(R.x + R.w, R.y + R.h);
        if (sp.x >= a.x && sp.x <= b.x && sp.y >= a.y && sp.y <= b.y) return { kind: 'cancel-wait', id: n.id, node: n };
      }
      return null;
    }

    /** 识别卡里面左上角那颗「一键识别」：同一个 AC.recogRunRect（量字宽用 measureCtx，跟画那颗的字体一致），
        同一条 LOD 门槛（窄到画不出来也就不许点着） */
    recogRunAt(sp) {
      const app = this.app, cam = app.camera;
      const cand = this.hotTextIds();
      for (let i = 0; i < cand.length; i++) {
        const n = app.doc.byId(cand[i]);
        if (!n || !n.recog || n.locked || n.hidden) continue;
        if (n.w * cam.scale < AC.LOD_PX.label) continue;
        const R = AC.recogRunRect(n, cam.scale, app.measureCtx);
        const a = cam.toScreen(R.x, R.y), b = cam.toScreen(R.x + R.w, R.y + R.h);
        if (sp.x >= a.x && sp.x <= b.x && sp.y >= a.y && sp.y <= b.y) return { kind: 'recog-run', id: n.id, node: n };
      }
      return null;
    }

    /** 光标底下这张文本卡里的字是否已经超出框高（超出才让滚轮滚字，而不是平移画布）。
        框高 = 卡片高 - 上下内缩；排版高度现算（layoutNode 自己有缓存）。 */
    textOverflowAt(sp) {
      const app = this.app;
      const n = this.nodeAt(sp);
      if (!n || n.type !== 'text' || !n.text) return null;
      const L = AC.layoutNode(app.measureCtx, n);
      return L.textHeight > AC.textInner(n).h ? n : null;
    }

    /** 空状态节点正中间的「上传图片」胶囊 */
    uploadAt(node, sp) {
      if (node.src) return false;
      const cam = this.app.camera;
      const p = AC.mediaRects(node).pill;
      const a = cam.toScreen(p.x, p.y), b = cam.toScreen(p.x + p.w, p.y + p.h);
      return sp.x >= a.x && sp.x <= b.x && sp.y >= a.y && sp.y <= b.y;
    }

    /** 视频卡底部那条控制器：只有画出来的时候才点得中（可见性判断和渲染器共用 AC.vbarShown，
        两边各写一套就会出"看到的钮点不着 / 没看到的钮能被点着"）。
        返回 {kind:'vctrl', part:'play'|'seek'|'mute'|'vol'|'shot'|'fs', frac} */
    videoBarAt(node, sp) {
      const app = this.app;
      /* 生成中的卡片不画这条（骨架把它整张盖住了），命中跟着一起关 ——
         不然就是"看不见的东西被点着"，和渲染器必须同一套判据 */
      if (app.genPanel && app.genPanel.busyAt && app.genPanel.busyAt[node.id]) return null;
      if (!AC.vbarShown(node, {
        hover: app.hoverId, selection: app.selection.ids,
        playing: !!node.playing, drag: app.videoDrag
      })) return null;
      /* 正拖着音量杆：面板要钉着，指针一瞬间滑出面板也不许它闪（和渲染器同一个判据） */
      const inp = app.input;
      const force = inp && inp.vctrlId === node.id && inp.vctrlPart === 'voltrack' ? 'vol' : null;
      const prev = app.videoPop && app.videoPop.id === node.id ? app.videoPop.which : null;
      const hit = AC.vbarHit(node, app.camera, sp, force, prev);
      if (!hit) return null;
      hit.kind = 'vctrl';
      hit.node = node;
      return hit;
    }

    /** 压在编组框那条边内侧 FRAME_GRAB 屏幕像素这一圈上吗？
        是 = 这一拖"搬整组"（老规矩，#159）；再往里那一大片空地让给框选（用户 2026-10-20：
        编组之后框选只能选中编组框，组里的卡片选不着）。
        这一圈一定是空的：成员卡片离边框本来就有 GROUP_PAD.x(40) / top(60) 那一截。 */
    onFrameBand(f, sp) {
      const cam = this.app.camera;
      const a = cam.toScreen(f.x, f.y), b = cam.toScreen(f.x + f.w, f.y + f.h);
      return sp.x <= a.x + FRAME_GRAB || sp.y <= a.y + FRAME_GRAB ||
        sp.x >= b.x - FRAME_GRAB || sp.y >= b.y - FRAME_GRAB;
    }

    /** 选中编组框时那四根白条：按住拖就能把框往上下左右延伸。
        只认画出来的那四根（没选中就没有白条，也就没有这一档命中），
        容差比画出来的宽一点（白条 26×6 屏幕像素，抓 38×18），细的东西不能要求点得准。 */
    groupEdgeAt(sp) {
      const app = this.app, cam = app.camera, sel = app.selection.ids;
      if (sel.length !== 1) return null;
      const f = app.doc.byId(sel[0]);
      if (!f || f.type !== 'frame' || f.locked) return null;
      const hl = AC.GROUP_EDGE_LEN / 2 + 6, ht = AC.GROUP_EDGE_T / 2 + 6;
      const es = AC.groupEdges(f);
      for (let i = 0; i < es.length; i++) {
        const c = cam.toScreen(es[i].x, es[i].y);
        const hw = es[i].dir === 'h' ? hl : ht, hh = es[i].dir === 'h' ? ht : hl;
        if (Math.abs(sp.x - c.x) <= hw && Math.abs(sp.y - c.y) <= hh) {
          return { kind: 'gedge', id: f.id, edge: es[i].id, node: f };
        }
      }
      return null;
    }

    edgeAt(sp) {
      const { doc, camera: cam } = this.app;
      /* 藏起来的线点不中（跟渲染器同一套判据，见 AC.edgeVis）：
         不然会出现在看不见的地方一剪子把线剪断、或者莫名选中一条没有的线。
         它现在给的是「这一帧要画的那些」那份清单，不是全表 —— 5000 条线时鼠标一动就扫一遍全表 */
      const vis = AC.edgeVis(doc, this.app.selection.ids, this.app.selectedEdges, this.app.hotEdges);
      const w = cam.toWorld(sp.x, sp.y);
      const tol = EDGE_HIT / (cam.scale || 1) + 1e-6;    // 容差换算到世界，跟 nodeAt 同一口径
      for (let i = vis.length - 1; i >= 0; i--) {
        const e = vis[i];
        const a = doc.byId(e.from), b = doc.byId(e.to);
        if (!a || !b || a.hidden || b.hidden) continue;
        /* 粗裁（跟渲染器同一套）：两张卡的外框放 240 挡一道，鼠标离得远的先免算路径。
           框选之后 5000 条线露着，鼠标每动一次都把 5000 条算一遍就是"一动一顿" */
        if ((a.x < b.x ? a.x : b.x) - 240 - tol > w.x) continue;
        if ((a.x + a.w > b.x + b.w ? a.x + a.w : b.x + b.w) + 240 + tol < w.x) continue;
        if ((a.y < b.y ? a.y : b.y) - 240 - tol > w.y) continue;
        if ((a.y + a.h > b.y + b.h ? a.y + a.h : b.y + b.h) + 240 + tol < w.y) continue;
        const p = AC.edgePath(a, b, null, null, e);
        /* 先拿四个控制点的外框挡一道（贝塞尔一定在这个框里）：框都离得远就别去采那 25 个点。
           框选之后 3000 条线全露着，逐条采样就是 7 万多次求值，鼠标一动画布一顿 */
        if (Math.min(p.p0.x, p.p1.x, p.p2.x, p.p3.x) - tol > w.x) continue;
        if (Math.max(p.p0.x, p.p1.x, p.p2.x, p.p3.x) + tol < w.x) continue;
        if (Math.min(p.p0.y, p.p1.y, p.p2.y, p.p3.y) - tol > w.y) continue;
        if (Math.max(p.p0.y, p.p1.y, p.p2.y, p.p3.y) + tol < w.y) continue;
        /* 要量"到线段的距离"，不是"到采样点的距离"：24 个采样点在长线上两两能隔几十像素，
           正好落在中间的那一下就会点不中（离线条只有 1 个像素也白搭） */
        let prev = null;
        for (let t = 0; t <= 24; t++) {
          const q = AC.pointOnBezier(p, t / 24);
          const pt = cam.toScreen(q.x, q.y);
          if (prev && segDist(sp, prev, pt) <= EDGE_HIT) return e;
          prev = pt;
        }
      }
      return null;
    }

    /**
     * 名字那一行（类型图标 + 名字 + 铅笔）压着谁 —— 返回 { node, rect }，没有就 null。
     * rect 顺手带出去：调用方（resolve）紧接着就要拿铅笔的位置，别把同一行量两遍。
     * 它在卡片外面，`nodeAt` 永远找不到，所以只能单独量一次。
     * 远景档根本不画名字（`AC.LOD_PX.name`），不画就不许点着 —— 这一档跟渲染器共用同一个数。
     */
    labelAt(sp) {
      const app = this.app, doc = app.doc, cam = app.camera;
      if (!(cam.scale > 0)) return null;
      const w = cam.toWorld(sp.x, sp.y);
      let best = null, rect = null;
      for (const n of doc.nodes) {
        /* 卡片的名字行 + 编组框的抬头那一行：都靠 AC.labelRect 取数（frame 走 groupLabelRect 那一支） */
        if (!n.name || n.hidden || n.locked || !AC.isNamed(n)) continue;
        if (n.w * cam.scale < AC.LOD_PX.name) continue;
        /* 先按"名字行落在卡片顶边上面那一条带里"粗筛，再量文字宽度：
           measureText 是热路径上最贵的一类，不能拿整场节点都过一遍（字号也别现取布局对象，
           labelFontOf 是它的单取版，省掉每帧上千次对象分配） */
        const f = AC.labelFontOf(n);
        if (w.y < n.y - f * 1.9 || w.y > n.y - f * 0.2) continue;
        if (w.x < n.x - f) continue;
        const R = AC.labelRect(app.measureCtx, n);
        if (w.x < R.row.x || w.x > R.row.x + R.row.w) continue;
        if (w.y < R.row.y || w.y > R.row.y + R.row.h) continue;
        if (!best || (n.z || 0) > (best.z || 0)) { best = n; rect = R; }
      }
      return best ? { node: best, rect } : null;
    }

    /**
     * 完整命中解析：返回当前指针位置下的操作目标。
     * kind: handle | port | node | edge | blank
     */
    resolve(sp) {
      const app = this.app, doc = app.doc;
      const sel = app.selection.ids;

      /* 卡片上那颗「取消等待」排最前：它只在等确认那几张上出现，而且正压在卡片中央那句字下面 ——
         骨架那层把整张卡盖着，拖它等于拖卡，所以这颗必须先赢。 */
      const cw = this.cancelWaitAt(sp);
      if (cw) return cw;

      /* 文本卡片右上角那颗「展开」排最先：它本来就只画在选中/悬停那一张上，是个很小的靶子。
         它跟卡片右上角那段白弧挨着，排在拖角之前才能"看到的按钮就是点得着的按钮"。 */
      const ex = this.expandAt(sp);
      if (ex) return ex;

      /* 识别卡里面左上角那颗「一键识别」：同一档小靶子，排在拖角 / 卡片本体之前（压在卡上的字上面） */
      const rr = this.recogRunAt(sp);
      if (rr) return rr;

      /* 选中节点的那圈手柄/端口排在 + 之前：这是用户此刻正在操作的东西。
         磁吸之后 + 会飘到离光标很近的地方，抓取范围跟着变大，
         要是让它先赢，邻座节点选中后拖角就会被 + 抢走（实测踩过） */
      if (sel.length === 1) {
        const only = doc.byId(sel[0]);
        if (only && !only.locked) {
          if (only.type === 'frame') {
            /* 编组框：左右两端那颗 = 整组的输入/输出端（用户 2026-10-19 要"A、B 在组里，
               用框的输出端连到 C"）。端口先判 —— 它比白条小，而且左右那两条边的白条已经挪到
               1/4、3/4 处，不跟端口抢同一个点 */
            const fp = this.portAt(only, sp);
            if (fp) return { kind: 'port', id: only.id, side: fp, node: only };
            const ge = this.groupEdgeAt(sp);
            if (ge) return ge;
          } else {
            const h = this.handleAt(only, sp);
            if (h) return { kind: 'handle', id: only.id, handle: h, node: only };
            const p = this.portAt(only, sp);
            if (p) return { kind: 'port', id: only.id, side: p, node: only };
          }
        }
      }

      /* 不用先选中：光标晃到哪个卡片的角上（含外面那段白弧）就能拖着缩放。
         已经在这组选中里的不抢 —— 多选时压在角上仍然算"拖走这一组"，跟原来一致；
         单选那张的角在上头那段已经判过了。找候选时多让出 ARC_REACH，弧的最外沿也够得着 */
      const cn = this.nodeAt(sp, { pad: HANDLE_HIT + ARC_REACH * app.camera.scale });
      /* 审计⑦（C6）：成员判定走 Selection 那份 Set（`sel` 那串是按选中先后排的数组，别处还要按顺序遍历） */
      if (cn && !cn.locked && cn.type !== 'frame' && !app.selection.has(cn.id)) {
        const ch = this.handleAt(cn, sp);
        if (ch) return { kind: 'handle', id: cn.id, handle: ch, node: cn };
      }

      /* 名字那一行（图标 + 名字 + 铅笔）：压在铅笔上 = 单击直接改名，压在行的其余部分 =
         单击选中、双击才改名。它排在两段"拖角"之后 —— 那段白弧本来就画在卡片顶边上方，
         跟名字行是同一带地方，而"移到角上就能缩放"是更早许下的承诺，不能输给改名。 */
      const lab = this.labelAt(sp);
      if (lab) {
        const R = lab.rect, node = lab.node;
        const pa = app.camera.toScreen(R.pencil.x, R.pencil.y);
        const pb = app.camera.toScreen(R.pencil.x + R.pencil.w, R.pencil.y + R.pencil.h);
        if (sp.x >= pa.x - 4 && sp.x <= pb.x + 4 && sp.y >= pa.y - 4 && sp.y <= pb.y + 4) {
          return { kind: 'rename', id: node.id, node };
        }
        return { kind: 'label', id: node.id, node };
      }

      const n = this.nodeAt(sp);
      if (n) {
        /* 编组框是"容器"：抓它**边上那一圈**算拖着整组走；里面那一大片让给框选（见下面那句 frame-bg）。
           光标要是已经吸在组里某张卡片的 + 上，这一拖就是连线，不该把编组框搬走（用户 2026-10-19 定的）。
           别的卡片仍然排在 + 前面 —— 钮本来就画在卡片外面，抓到卡片就是抓卡片。 */
        if (n.type === 'frame') {
          const fdot = this.dotHit(sp);
          if (fdot && fdot.id !== n.id) return fdot;
          /* 编组框：边上那一圈 = 拖着整组走；里面那一大片 = 这一框没被选中时开始框选（frame-bg，见 input.down），
             已经是当前选中项时里面也能拖着整组走（用户 2026-10-21）。
             松手没拖出框算"点了一下这个框"，还是选中它 —— 里面不是点不着了。 */
          if (!this.onFrameBand(n, sp)) return { kind: 'frame-bg', id: n.id, node: n };
        }
        if (!n.locked) {
          /* 控制条压在画面上，排在"选中/拖动卡片"之前：点它就是操作播放，不该把卡片拖走 */
          if (n.type === 'video' && n.src) {
            const vb = this.videoBarAt(n, sp);
            if (vb) return vb;
          }
          if (AC.isMedia(n) && this.uploadAt(n, sp)) return { kind: 'upload', id: n.id, node: n };
          const pn = this.portAt(n, sp);
          if (pn) return { kind: 'port', id: n.id, side: pn, node: n };
        }
        return { kind: 'node', id: n.id, node: n };
      }

      /* 空地上的 +：卡片抓不到的地方才轮到它（钮本来就画在卡片外面，永远看得见 = 点得到） */
      const dot = this.dotHit(sp);
      if (dot) return dot;
      /* 端口画在边框上：正好落在框外几像素也要算端口，否则会退化成框选 */
      const near = this.nodeAt(sp, { pad: PORT_HIT });
      if (near && !near.locked) {
        const ps = this.portAt(near, sp);
        if (ps) return { kind: 'port', id: near.id, side: ps, node: near };
      }
      const e = this.edgeAt(sp);
      if (e) return { kind: 'edge', id: e.id, edge: e };
      return { kind: 'blank' };
    }

    cursorFor(hit) {
      switch (hit.kind) {
        case 'handle': return CURSORS[hit.handle];
        case 'gedge': return hit.edge === 'n' || hit.edge === 's' ? 'ns-resize' : 'ew-resize';
        case 'port': return 'crosshair';
        case 'dot': case 'upload': case 'expand': case 'recog-run': case 'cancel-wait': return 'pointer';
        case 'vctrl': return hit.part === 'seek' || hit.part === 'vol' ? 'ew-resize' : 'pointer';
        case 'rename': case 'label': return 'text';
        case 'node': return hit.node.locked ? 'not-allowed' : 'move';
        case 'edge': return 'pointer';
        default: return 'default';
      }
    }
  }

  AC.Hit = Hit;
})(window.AC = window.AC || {});
