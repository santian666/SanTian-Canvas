((AC) => {
  'use strict';

  /* 视频卡片底部的播放控制条 + 两个悬停弹出的面板（音量、截图），样式照用户两张截图：
       条：播放/暂停 · 当前时间 · 进度条 · 总时长 · 喇叭 · 截图
       悬停喇叭 → 头顶飘出一块竖音量条，顶上写着百分比（默认 80%）；点喇叭 = 静音/取消静音
       悬停截图 → 头顶飘出三行菜单：截取当前帧 / 截取首帧 / 截取尾帧
       全屏不放条上，单独在卡片右上角；点它先把这张卡的视频暂停，再进全屏播

     两条规矩：
     ① 排版一律用**基准像素**（卡片在它原始大小时占多少屏幕像素），最后统一乘 k 换回世界坐标。
        k = 卡片倍数 / max(画布缩放, 默认档) × fit —— 画布放大到 100% 以上，条在屏幕上的大小不变；
        画布缩到 100% 以下，整排跟卡片一起缩小，而不是把某几颗藏掉（用户 2026-10-15 两条要求合起来就是这条）；
        fit 是"窄卡也不许藏东西"那一条（用户 2026-10-19：20%~300% 六颗 + 进度条左右两个时间都要看得见）：
        卡片折算回基准尺寸放不下整排时，整排（连内缩、字号、图标）一起按比例缩，**不再有"收掉两个时间"这一档，
        也不再"整条不画"**。
     ② 位置只算一份：渲染器画的、命中测试点的、拖动用的都调这里，
        否则会出现"看到的钮点不着 / 没看到的钮能被点着"。 */

  const BAR_H = 38;        // 条高（屏幕像素）
  const PAD = 32;          // 左右内缩（用户 2026-10-14 给的准数）
  const ROW_LIFT = 37;     // 这一排的中线离卡片底边（32 又抬了 5，用户 2026-10-15）
  const FS_INSET = 20;     // 右上角全屏那颗方块：离右边、离顶边各这么多（跟条上的 32 不是一回事）
  /* 每一步的间距各自一个数（2026-10-15 整条参考图量的，比例尺 = 内缩 32 ↔ 截图里 67 像素）：
       播放↔时间 26 · 时间↔进度条 8 · 进度条↔时间 13 · 时间↔喇叭 21 · 喇叭↔截图 28
     之前是一路 8 通铺 + 两颗图标空 34，所以整排挤在中间、时间几乎贴着播放钮。 */
  const GAP_PLAY_TEXT = 26;
  const GAP_TEXT_TRACK = 8;
  const GAP_TRACK_TEXT = 13;
  const GAP_TEXT_ICON = 21;
  const ICON_GAP = 28;
  const PLAY_D = 22;       // 播放/暂停那颗
  const ICON_D = 22;       // 喇叭 / 截图：整颗图形的方（截图量出来 41 和 45 → 19.6 和 21.5）
  const CHIP = 30;         // 右上角全屏那颗：方块的边
  const CHIP_R = 9;        // 它的圆角
  const HOVER_PAD = 7;     // 悬停时压在图标底下的那颗暗圆，比图标大出一圈（用户截图 2/3/4）
  /* 播放/暂停悬停那两刀截图量的比例（2026-10-14）：暗圆直径 ≈ 图形的 1.8~2 倍，
     暂停是两根分离得很开的粗竖条（条高 ≈ 0.57 圆径、条宽 ≈ 0.075、两条之间空 ≈ 0.18）。
     之前是"小图形 + 大圆"，图形只占圆的三分之一，所以看着不对。 */
  const HOVER_R_PLAY = 20;                 // 压在播放/暂停底下的那颗圆：半径
  const TRI = { half: 9.5, back: 5, fwd: 7 };  // 三角形：竖直半高 / 底边离中心往左 / 尖离中心往右（再描 3 像素圆角 → 高 ≈ 22）
  const PBR = { half: 11, w: 3.2, off: 5.2 }; // 暂停两根竖条：半高 / 条宽 / 中心各偏这么多
  const TRACK_H = 5;       // 进度条厚度（参考图量出来 10 截图像素 → 4.8）
  const KNOB_D = 14;       // 进度条上那颗钮（量出来 29 → 13.9，比原来 10 大一圈）
  const TIME_W = 35;       // "0:09" 这种：量出来整块宽 73 → 34.9
  const FONT = 18;         // 时间的字号（数字高量出来 27 → 12.9，按无衬线 0.72em 倒推字号 ≈ 18）
  const MIN_TRACK = 46;    // 进度条最低限度；卡片再窄就整排按比例收小，不藏任何一颗
  /* 整排（两个时间也在）最少要占的基准像素：
     内缩 32×2 + 播放 22 + 26 + 时间 35 + 8 + 进度条 46 + 13 + 时间 35 + 21 + 喇叭 22 + 28 + 截图 22 = 342。
     卡片折算回基准尺寸不够这么多时，不再"收掉两个时间"、也不再"整条不画"，
     而是整排（连内缩、字号、图标一起）乘一个 fit 缩到放得下 —— 用户 2026-10-19 点名：
     20%~300% 任何缩放下六颗 + 进度条左右那两个时间都要看得见（比如 9 秒的视频）。 */
  const NEED_FULL = PAD * 2 + PLAY_D + GAP_PLAY_TEXT + TIME_W + GAP_TEXT_TRACK + MIN_TRACK +
    GAP_TRACK_TEXT + TIME_W + GAP_TEXT_ICON + ICON_D + ICON_GAP + ICON_D;
  const VOL_W = 46;        // 音量面板
  const VOL_H = 132;
  const SHOT_W = 112;      // 截图菜单
  const ROW_H = 34;
  const POP_FONT = 14;
  const POP_GAP = 6;       // 面板底边离条顶
  const DEF_VOL = 0.8;     // 音量默认 80%

  function fmt(sec) {
    let s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    s -= m * 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }
  AC.fmtTime = fmt;
  AC.VBAR = { barH: BAR_H, trackH: TRACK_H, knob: KNOB_D, font: FONT, popFont: POP_FONT, rowH: ROW_H,
    defVol: DEF_VOL, playD: PLAY_D, iconD: ICON_D, chip: CHIP, chipR: CHIP_R, hoverPad: HOVER_PAD,
    pad: PAD, rowLift: ROW_LIFT, fsInset: FS_INSET, iconGap: ICON_GAP, hoverRPlay: HOVER_R_PLAY, tri: TRI, pbr: PBR,
    gapPlayText: GAP_PLAY_TEXT, gapTextTrack: GAP_TEXT_TRACK, gapTrackText: GAP_TRACK_TEXT, gapTextIcon: GAP_TEXT_ICON };
  AC.SHOT_ROWS = [{ which: 'cur', label: '截取当前帧' }, { which: 'first', label: '截取首帧' },
    { which: 'last', label: '截取尾帧' }];

  /** 该不该出现：有源，并且"用户正在看它"（悬停 / 选中 / 正在播 / 正拖着进度）。
      导出的图里不带 —— 那是给人操作的东西，不是画面内容。 */
  function shown(node, st) {
    if (!node || node.type !== 'video' || !node.src) return false;
    if (st && st.forExport) return false;
    return !!(st && (st.drag === node.id || st.hover === node.id || st.playing ||
      (st.isSel ? st.isSel(node.id) : (st.selection && st.selection.indexOf(node.id) >= 0))));
  }
  AC.vbarShown = shown;

  /** 卡片被拖大/拖小的倍数：条上所有东西按这个倍数一起缩放（用户 2026-10-15 定的规则）。
      缩放画布则分两段（用户 2026-10-15 又提了一条，两条合起来才是下面这套）：
        ① 100% 以上 → 屏幕上的大小不变，画布放大只是卡片变大，条不跟着变胖；
        ② 100% 以下 → **整排跟卡片一起缩小**，而不是把时间、音量、截图一颗颗藏掉 ——
          他要的是"缩到 100% 以下也看得见这六件套"，所以低于 1 的那半截只进 k（画出来的尺寸），
          不进布局（布局拿到的可用宽度永远是卡片的原始尺寸，档位不会因为我缩小画布就往退）。 */
  function barScale(node) {
    const b = node.baseW || node.w;
    return b ? node.w / b : 1;
  }
  AC.vbarScale = barScale;

  /* 六颗 + 进度条左右两个时间都在 —— 现在只有这一档（用户 2026-10-19 要的）。
     下面所有"像素"都是**基准像素**（卡片在它原始大小时占多少屏幕像素）。 */
  function place(node, sc) {
    const f = barScale(node);
    /* 分界 = 界面上的 100%（= 默认档，不一定是 1 倍）：那以上屏幕上恒定，那以下整排跟卡片一起缩 */
    const sm = Math.max(sc, AC.zoomBase());
    const w0 = node.w * sm / f, h0 = node.h * sm / f;  // 卡片折算回基准尺寸下的尺寸
    /* 放不下就整排乘 fit 一起缩（连内缩、字号、图标、全屏方块都跟着，位置才不会散）；
       基准宽按 1/fit 放大回虚拟尺寸，place 里的算式一行都不用改，进度条仍然 ≥ MIN_TRACK */
    const fit = Math.min(1, w0 / NEED_FULL);
    const k = f / sm * fit;                             // 基准像素 → 世界单位
    const w = w0 / fit, h = h0 / fit;
    const cy = h - ROW_LIFT;                // 这一排的竖直中线：离底边 37 基准像素
    const rowTop = cy - BAR_H / 2;
    const rect = (sx, sy, sw, sh) => ({ x: node.x + sx * k, y: node.y + sy * k, w: sw * k, h: sh * k });
    const circ = (sx, sy, r) => ({ x: node.x + sx * k, y: node.y + sy * k, r: r * k });
    let x = PAD;
    const play = circ(x + PLAY_D / 2, cy, PLAY_D / 2);
    x += PLAY_D;
    x += GAP_PLAY_TEXT;
    const cur = rect(x, cy - FONT / 2, TIME_W, FONT); x += TIME_W + GAP_TEXT_TRACK;
    /* 进度条右边到卡片内缩之间要留给：总时长 + 喇叭 + 截图（各段间距照上面那组准数） */
    const tail = GAP_TRACK_TEXT + TIME_W + GAP_TEXT_ICON + ICON_D + ICON_GAP + ICON_D;
    const trackW = Math.max(MIN_TRACK, (w - PAD) - x - tail);   // fit 已经保证放得下，这里只兜浮点零头
    const track = rect(x, cy - TRACK_H / 2, trackW, TRACK_H);
    x += trackW;
    x += GAP_TRACK_TEXT;
    const tot = rect(x, cy - FONT / 2, TIME_W, FONT); x += TIME_W + GAP_TEXT_ICON;
    const vol = circ(x + ICON_D / 2, cy, ICON_D / 2);
    x += ICON_D + ICON_GAP;
    const shot = circ(x + ICON_D / 2, cy, ICON_D / 2);
    /* 全屏：卡片右上角那颗方块（用户 2026-10-14 要求从条上挪走；10-15 又定了离边/离顶各 20，
       跟条上的内缩 32 不是一回事，所以单独一个 FS_INSET） */
    const fsBox = rect(w - FS_INSET - CHIP, FS_INSET, CHIP, CHIP);
    const fs = { x: node.x + (w - FS_INSET - CHIP / 2) * k, y: node.y + (FS_INSET + CHIP / 2) * k, r: CHIP / 2 * k };
    /* 两块悬停面板：从这一排的顶边往上飘 —— 全部先在屏幕像素里算，最后交给 rect() 一次换算
       （之前把世界坐标当屏幕像素用，面板会飘到错地方）；卡片矮到放不下就不出面板 */
    const popBottom = rowTop - POP_GAP;
    const px = (c) => (c.x - node.x) / k;
    const pop = (pw, ph, cxPx) => {
      if (popBottom < ph) return null;
      const sx = Math.max(PAD, Math.min(w - PAD - pw, cxPx - pw / 2));
      return rect(sx, popBottom - ph, pw, ph);
    };
    const volPop = pop(VOL_W, VOL_H, px(vol));
    const shotPop = pop(SHOT_W, AC.SHOT_ROWS.length * ROW_H + 16, px(shot));
    return {
      show: true, tier: 2, fit: fit, k: k, sc: sc, u: k * sc,
      bar: rect(PAD, rowTop, w - PAD * 2, BAR_H),
      play: play, cur: cur, track: track, tot: tot, vol: vol, shot: shot, fs: fs, fsBox: fsBox,
      line: { y: node.y + cy * k, x0: track.x, x1: track.x + track.w },
      volPop: volPop, shotPop: shotPop
    };
  }

  /** 排一遍控件：现在只有满配这一档 —— 六颗 + 进度条左右两个时间永远都在（用户 2026-10-19 点名，
      比如一个 9 秒的视频，画布在 20% 还是 300% 都要看得见那两个时间）。
      卡片折算回基准尺寸（= 卡片自己的原始宽度 × max(画布缩放, 默认档)）放不下 NEED_FULL 的时候，
      不再藏两颗时间、也不再整条不画，而是整排乘 fit 一起缩（place 里算）。
      以前那两条"窄卡退档 / 太小不画"是按 2026-10-15 的规矩写的，那一版把 220 当底线 ——
      默认档 2026-10-19 改成 0.8235 之后，480 宽以下的卡在 100% 就会掉进"藏时间"，正是他说的那件事。 */
  function layout(node, scale) {
    const sc = scale || 1;
    if (!node || !node.w || !node.h) return { show: false, tier: 0 };
    return place(node, sc);
  }
  AC.vbarLayout = layout;

  function inRect(r, p) {
    return !!r && p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
  }
  /** 面板底边往下多让一截，指针从图标走向面板的路上不会"掉出感应区" */
  function inPop(r, p, k) {
    return !!r && p.x >= r.x - 8 * k && p.x <= r.x + r.w + 8 * k &&
      p.y >= r.y - 8 * k && p.y <= r.y + r.h + 14 * k;
  }

  /** 现在该开着哪块面板：'vol' | 'shot' | null。
      prev = 上一次开的那块（由 input 在 pointermove 里记下来，渲染器和命中读同一份）。 */
  /** 面板靠"碰到那颗按钮"才开（用户 2026-10-15 点名）：
      ① 指针压在喇叭/截图上（感应圈 = 图标半径 + 悬停那圈暗底，看得见就点得着）→ 开对应那块；
      ② 已经开着的那块，只要指针还待在它里面就续命（从图标走向面板的路上不许闪断）；
      ③ 除此之外一律不算 —— 以前有一条"指针滑到面板那块空地上就开"，结果用户根本没碰按钮，
         弹窗也会自己冒出来，这就是他说的 bug。 */
  function popFor(L, p, force, prev) {
    if (!L.show) return null;
    if (force) return force === 'vol' && L.volPop ? 'vol' : (force === 'shot' && L.shotPop ? 'shot' : null);
    if (!p) return null;
    const k = L.k || 1 / (L.sc || 1);      // 基准像素 → 世界单位（卡片被拖大时这个数也变大）
    const onIcon = (c) => Math.hypot(p.x - c.x, p.y - c.y) <= c.r + HOVER_PAD * k;
    if (onIcon(L.vol)) return 'vol';
    if (onIcon(L.shot)) return 'shot';
    if (prev === 'vol' && L.volPop && inPop(L.volPop, p, k)) return 'vol';
    if (prev === 'shot' && L.shotPop && inPop(L.shotPop, p, k)) return 'shot';
    return null;
  }
  AC.vbarPop = popFor;

  /** 画布像素点 sp 落在哪个部件上 → {id, part, pop, frac?/which?}
      part: play|seek|mute|shot|fs|voltrack|shotrow|pop */
  function hitAt(node, cam, sp, force, prev) {
    const L = layout(node, cam.scale);
    if (!L.show) return null;
    const w = cam.toWorld(sp.x, sp.y);
    /* 感应圈 = 看得见的那圈（图标本身 + 悬停压着的暗底），所以"看得见压得上"就等于"点得着、弹窗会出"。
       这些像素一律乘 L.k（基准像素 → 世界），卡片拖大时感应圈跟着一起变大 */
    const k = L.k;
    const near = (c) => Math.hypot(w.x - c.x, w.y - c.y) <= c.r + HOVER_PAD * k;
    const pop = popFor(L, w, force, prev);
    const res = (r) => { r.pop = pop; return r; };
    /* 条上这几颗先量：面板虽然"开着"，指针压在图标上时用户要的是点那颗图标（静音），不是拖音量 */
    if (Math.hypot(w.x - L.play.x, w.y - L.play.y) <= HOVER_R_PLAY * k) return res({ id: node.id, part: 'play', L: L });
    if (near(L.vol)) return res({ id: node.id, part: 'mute', L: L });
    if (near(L.shot)) return res({ id: node.id, part: 'shot', L: L });
    if (inRect(L.fsBox, w)) return res({ id: node.id, part: 'fs', L: L });
    if (pop === 'vol' && L.volPop) {
      const t = volTrack(L);
      if (inRect({ x: t.x - 10 * k, y: t.y - 6 * k, w: t.w + 20 * k, h: t.h + 12 * k }, w)) {
        return res({ id: node.id, part: 'voltrack', L: L, frac: volFrac(t, w.y) });
      }
    }
    if (pop === 'shot' && L.shotPop) {
      const rows = shotRows(L);
      for (let i = 0; i < rows.length; i++) {
        if (inRect(rows[i], w)) return res({ id: node.id, part: 'shotrow', L: L, which: AC.SHOT_ROWS[i].which });
      }
    }
    /* 在开着的面板里但没压在东西上：算"条的一部分"（点下去不办事），面板才不会误关 */
    if (pop) return res({ id: node.id, part: 'pop', L: L });
    const onRow = Math.abs(w.y - L.line.y) <= 9 * k;
    if (onRow && w.x >= L.track.x - 4 * k && w.x <= L.track.x + L.track.w + 4 * k) {
      return res({ id: node.id, part: 'seek', L: L, frac: AC.vbarFrac(L.track, w.x) });
    }
    return null;
  }
  AC.vbarHit = hitAt;

  /** 音量面板里的竖杆：上面留百分比数字的位置，下面留一点边距；越往上音量越大 */
  function volTrack(L) {
    const p = L.volPop, k = L.k;
    const x = p.x + p.w / 2 - 2 * k;
    const y = p.y + (POP_FONT + 16) * k;
    return { x: x, y: y, w: 4 * k, h: p.h - (POP_FONT + 16) * k - 14 * k };
  }
  function volFrac(t, wy) {
    return Math.max(0, Math.min(1, 1 - (wy - t.y) / t.h));
  }
  AC.vbarVolTrack = volTrack;
  AC.vbarVolFrac = volFrac;

  /** 截图面板里的三行 */
  function shotRows(L) {
    const p = L.shotPop, k = L.k;
    return AC.SHOT_ROWS.map((r, i) => ({
      x: p.x + 8 * k, y: p.y + 8 * k + i * ROW_H * k, w: p.w - 16 * k, h: ROW_H * k, label: r.label
    }));
  }
  AC.vbarShotRows = shotRows;

  /** 拖进度条 / 音量杆时按比例算值（跟命中用同一套矩形） */
  function fracIn(rect, wx) {
    return Math.max(0, Math.min(1, (wx - rect.x) / rect.w));
  }
  AC.vbarFrac = fracIn;
})(window.AC = window.AC || {});
