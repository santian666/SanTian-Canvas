(function (AC) {
  'use strict';

  /* 选中编组框时浮在框上方那一排（用户 2026-10-19：「选中编组框，上面只有两个操作：整理和一键生成」）。
     跟生成面板同一档做法：DOM 浮层、屏幕尺寸固定（不跟画布缩放走），每帧跟着框在屏幕上的位置挪。
     挂进 #chrome —— 它自己已经让开了顶栏和左右两栏，浮层挂在这儿才不会糊到栏子上。 */
  function GroupBar(app, parent) {
    this.app = app;
    this.gid = null;
    this.el = document.createElement('div');
    this.el.id = 'grpbar';
    this.el.style.display = 'none';
    this.el.innerHTML =
      '<button class="gb-btn" data-act="tidy" title="把框里的卡片排成整齐的网格">' +
        AC.iconSvg('grid') + '<span>整理</span></button>' +
      /* 这颗只对**装着视频卡**的框露出来（用户 2026-10-20：视频编组那一排 = 整理 / 一键匹配 / 一键生成）：
         点一下 = 替框里每张视频卡把它面板上那颗「匹配素材」点亮，见 update() 里那句 hasVid */
      '<button class="gb-btn" data-act="match" title="框里每张视频卡按提示词里的 @名字，把画布上同名的图片节点连过来当参考图">' +
        AC.iconSvg('connect') + '<span>一键匹配</span></button>' +
      '<button class="gb-btn" data-act="gen" title="框里每张写了提示词的卡片依次发一单">' +
        AC.iconSvg('bolt') + '<span>一键生成</span></button>';
    parent.appendChild(this.el);
    var self = this;
    /* 这一排是屏幕上的控件，不是画布：按下别漏给画布，否则点它等于点了一下画布空白（选中被清掉） */
    this.el.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    this.el.addEventListener('dblclick', function (e) { e.stopPropagation(); });
    this.el.addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]');
      if (!b || !self.gid) return;
      e.stopPropagation();
      var gid = self.gid;
      if (b.getAttribute('data-act') === 'gen') { app.cmd.generateGroup(gid); return; }
      if (b.getAttribute('data-act') === 'match') { app.cmd.matchGroup(gid); return; }
      /* 整理分三种排法（用户 2026-10-19）：点它先给一排选，不直接排 */
      var cr = document.getElementById('chrome').getBoundingClientRect();
      var r = b.getBoundingClientRect();
      app.menu.show(r.left - cr.left, r.bottom - cr.top + 4, [
        { label: '宫格排列', action: function () { app.cmd.tidyGroup(gid, 'grid'); } },
        { label: '水平排列', action: function () { app.cmd.tidyGroup(gid, 'h'); } },
        { label: '垂直排列', action: function () { app.cmd.tidyGroup(gid, 'v'); } }
      ]);
    });
  }

  /** 每帧调用：只选中一个编组框时出现，钉在框顶边上方、水平居中（截图 2 那个位置） */
  GroupBar.prototype.update = function () {
    var app = this.app, cam = app.camera, gid = null;
    if (app.selection.size === 1) {
      var n = app.doc.byId(app.selection.first);
      if (n && n.type === 'frame' && !n.hidden) gid = n.id;
    }
    if (!gid) {
      if (this.gid !== null) { this.gid = null; this.el.style.display = 'none'; }
      return;
    }
    var f = app.doc.byId(gid);
    /* 「一键匹配」只对**装着视频卡**的框露出来（用户 2026-10-20：视频编组那一排 = 整理 / 一键匹配 / 一键生成，
       图片、文本那种框还是原来两颗）。判据跟 matchGroup 一致：没锁没隐藏的 video 成员才算。
       这一排每帧都挪一次位置，所以这里用不带分配的循环 + 找到一个就 break（doc.members 每次要新建一个数组）。 */
    var ns = app.doc.nodes, hasVid = false;
    for (var i = 0; i < ns.length; i++) {
      var m = ns[i];
      if (m.groupId === gid && m.type === 'video' && !m.locked && !m.hidden) { hasVid = true; break; }
    }
    if (this._vid !== hasVid) {
      this._vid = hasVid;
      this.el.querySelector('[data-act="match"]').style.display = hasVid ? '' : 'none';
      this._sz = null;                    /* 少一颗钮整排就变窄，那份尺寸得重新量一次 */
    }
    var wasOn = this.gid === gid;
    this.gid = gid;
    this.el.style.display = 'flex';
    /* 只在刚露出来（或刚多/少一颗钮）的那一帧量一次自身尺寸：offsetWidth 每帧读会强制重排（面板那边踩过） */
    if (!wasOn || !this._sz) this._sz = { w: this.el.offsetWidth, h: this.el.offsetHeight };
    var tl = cam.toScreen(f.x, f.y), br = cam.toScreen(f.x + f.w, f.y);
    var w = this._sz.w, h = this._sz.h;
    var left = AC.clamp((tl.x + br.x) / 2 - w / 2, 8, Math.max(8, app.canvas.clientWidth - w - 8));
    var top = AC.clamp(tl.y - h - 12, 8, Math.max(8, app.canvas.clientHeight - h - 8));
    this.el.style.left = Math.round(left) + 'px';
    this.el.style.top = Math.round(top) + 'px';
  };

  AC.GroupBar = GroupBar;
})(window.AC = window.AC || {});
