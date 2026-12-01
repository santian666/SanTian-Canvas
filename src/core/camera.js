((AC) => {
  'use strict';

  /* 缩放范围按你定的：最小 20%、最大 300% —— 但这两个数是「显示百分比」，要除以默认档才是真实倍率。 */
  const MIN_PCT = 0.2, MAX_PCT = 3;

  /* 默认档：界面上写着 100% 时，实际是多少倍。
     这一档用户改过两口：2026-10-15「以现在画布的 135% 作为默认画布的 100%」→ 1.35，
     2026-10-19「把当前画布的 61% 作为之后画布的 100%」→ 1.35 × .61 = 0.8235。
     这是全局偏好，存在 localStorage（ac.view.zoomBase），不写进工程文件。
     跟着它换算的东西：百分比读数、点「回到 100%」、20%~300% 上下限、适应画布的上限、
     以及视频控制条那颗 ⤢ 那套规则里"100% 以上屏幕上恒定、以下跟卡片一起缩"的分界。 */
  const BASE_KEY = 'ac.view.zoomBase', BASE_DEF = 0.8235, BASE_OLD = 1.35, BASE_MIN = 0.25, BASE_MAX = 4;

  function readBase() {
    let v = BASE_DEF;
    try {
      const raw = localStorage.getItem(BASE_KEY);
      if (raw !== null) { const p = parseFloat(raw); if (isFinite(p) && p > 0) v = p; }
    } catch (e) { void e; }
    /* 存着的就是**上一版默认档**：界面早就没有改它的入口（用户 2026-10-15 要求删的），
       所以这条只可能是当年写进去的那个默认值，跟着搬到新档，不然改了默认档永远不生效。 */
    if (Math.abs(v - BASE_OLD) < 1e-9) v = BASE_DEF;
    return AC.clamp(v, BASE_MIN, BASE_MAX);
  }
  let base = readBase();

  AC.zoomBase = () => base;
  AC.minScale = () => MIN_PCT * base;
  AC.maxScale = () => MAX_PCT * base;
  /* 名字那一行（还有卡片上其它几处）走的是**世界尺寸**：缩放画布时跟卡片一起放大缩小（#239），
     所以这里不再登记"当前相机"给字号反算用 —— 那套 labelZoomK 是 #217"屏幕上钉死"的产物，已被推翻。 */
  AC.pctOf = (scale) => Math.round(scale / base * 100);      // 真实倍率 → 界面显示的百分比
  AC.scaleOf = (pct) => pct / 100 * base;                     // 界面百分比 → 真实倍率
  AC.setZoomBase = function (v) {
    base = AC.clamp(parseFloat(v) || BASE_DEF, BASE_MIN, BASE_MAX);
    try { localStorage.setItem(BASE_KEY, String(base)); } catch (e) { void e; }
    return base;
  };
  /** 老文件搬档：默认档改了之后，"没有 zoomBase 记号 + 视图正好 1 倍"的那份就是当年点过一次 100% 的视图，
      把它搬到新档上，并按视口中心重新对位（只换 scale 会让内容往一角偏出去）。
      返回 true = 搬过了。新存的文件都带记号，所以这条只作用于升级前那一批，不会把用户故意停在别的百分比上的视图改掉。 */
  AC.rebaseLegacyCamera = function (cam, saved) {
    if (!saved || saved.zoomBase || Math.abs((saved.scale || 1) - 1) > 1e-9) return false;
    if (!(cam.scale > 0) || !(cam.vw > 80) || !(cam.vh > 80)) return false;
    const cxw = cam.x + cam.vw / 2 / cam.scale, cyw = cam.y + cam.vh / 2 / cam.scale;
    cam.scale = base;
    cam.x = cxw - cam.vw / 2 / cam.scale;
    cam.y = cyw - cam.vh / 2 / cam.scale;
    return true;
  };
  /* 老代码（开档夹视图、自测）读的是这两个名字，改成跟着默认档走 */
  Object.defineProperty(AC, 'MIN_SCALE', { get: () => MIN_PCT * base });
  Object.defineProperty(AC, 'MAX_SCALE', { get: () => MAX_PCT * base });

  /**
   * 视口相机。约定：x / y 是「屏幕左上角对应的世界坐标」，scale 是缩放倍率。
   * 世界 -> 屏幕：sx = (wx - x) * scale
   */
  class Camera {
    constructor(x, y, scale) {
      /* 三个数一律按"有限数"收（审计①）：`Infinity || 0` 这种写法会漏，而相机一旦坏了，
         整张画布的每个点都是坏的。 */
      this.x = (typeof x === 'number' && isFinite(x)) ? x : 0;
      this.y = (typeof y === 'number' && isFinite(y)) ? y : 0;
      /* `Infinity || base` 会漏过 NaN/0 那档判断，所以这里按"正有限数"验（审计①） */
      this.scale = (typeof scale === 'number' && isFinite(scale) && scale > 0) ? scale : base;
      this.vw = 1;
      this.vh = 1;
    }

    toScreen(wx, wy) {
      this.heal();
      return { x: (wx - this.x) * this.scale, y: (wy - this.y) * this.scale };
    }

    toWorld(sx, sy) {
      this.heal();
      return { x: sx / this.scale + this.x, y: sy / this.scale + this.y };
    }

    /** 审计①：相机上这三个数是**全局几何的源头** —— scale 成了 0/NaN，`toWorld` 除法出 NaN，
     *  一次拖动就能把每张卡的坐标写坏，卡片从此画不出来也点不着；x/y 坏了则整张画布空白。
     *  所以每次换算前自我修正一遍（NaN/0/负数 → 回到默认档、位置回 0）：
     *  坏值只会来自某一次写入（开坏文件、被 NaN 尺寸带歪），当场纠一次比让它留着便宜得多。 */
    heal() {
      if (!(typeof this.scale === 'number' && isFinite(this.scale)) || !(this.scale > 0)) this.scale = base;
      if (!(typeof this.x === 'number' && isFinite(this.x))) this.x = 0;
      if (!(typeof this.y === 'number' && isFinite(this.y))) this.y = 0;
    }

    viewport(w, h) {
      if (typeof w === 'number' && isFinite(w) && w > 0) this.vw = w;
      if (typeof h === 'number' && isFinite(h) && h > 0) this.vh = h;
    }

    /** 以屏幕某点为锚缩放，该点下方的世界坐标保持不动 */
    zoomAt(sx, sy, factor) {
      if (!(typeof factor === 'number' && isFinite(factor)) || !(factor > 0)) return false;
      this.heal();
      const before = this.toWorld(sx, sy);
      const next = AC.clamp(this.scale * factor, AC.minScale(), AC.maxScale());
      if (next === this.scale) return false;
      this.scale = next;
      this.x = before.x - sx / this.scale;
      this.y = before.y - sy / this.scale;
      return true;
    }

    setScale(target, anchorScreenX, anchorScreenY) {
      if (!(typeof target === 'number' && isFinite(target) && target > 0)) return false;
      return this.zoomAt(anchorScreenX === undefined ? this.vw / 2 : anchorScreenX,
        anchorScreenY === undefined ? this.vh / 2 : anchorScreenY,
        AC.clamp(target, AC.minScale(), AC.maxScale()) / this.scale);
    }

    panByScreen(dx, dy) {
      this.heal();
      if (!(typeof dx === 'number' && isFinite(dx))) dx = 0;
      if (!(typeof dy === 'number' && isFinite(dy))) dy = 0;
      this.x -= dx / this.scale;
      this.y -= dy / this.scale;
    }

    /** 把世界矩形放进视口正中并缩放到合适比例 */
    fit(r, padScreenPx) {
      if (!r || !AC.numOk(r.x, r.y, r.w, r.h)) return;      // 审计①：坏包围盒不许把相机带坏
      if (!(this.vw > 80) || !(this.vh > 80)) return;   // 布局还没稳定，等下一帧再 fit
      this.heal();
      const pad = Math.min(padScreenPx === undefined ? 90 : padScreenPx, this.vw / 5, this.vh / 5);
      const availW = Math.max(16, this.vw - pad * 2);
      const availH = Math.max(16, this.vh - pad * 2);
      const s = Math.min(availW / Math.max(r.w, 1), availH / Math.max(r.h, 1));
      /* 顶到 160%（显示百分比）就停：内容太少时别把一两张卡撑满整个屏幕 */
      this.scale = AC.clamp(Math.min(s, base * 1.6), AC.minScale(), AC.maxScale());
      this.x = r.x + r.w / 2 - this.vw / this.scale / 2;
      this.y = r.y + r.h / 2 - this.vh / this.scale / 2;
    }

    /** 点阵网格的屏幕间距：随缩放倍增，保持在 12~120px 之间 */
    gridStep() {
      let step = 32;
      let s = step * this.scale;
      while (s < 12) { s *= 2; step *= 2; }
      while (s > 120) { s /= 2; step /= 2; }
      return step;
    }
  }
  AC.Camera = Camera;
})(window.AC = window.AC || {});
