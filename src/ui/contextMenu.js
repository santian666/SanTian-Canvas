(function (AC) {
  'use strict';

  var TEXT_COLORS = ['#fafafa', '#4d6dff', '#f2c94c', '#6fcf97', '#eb6f92', '#a1a1a1'];
  var NOTE_FG = ['#1b1b1f', '#ffffff', '#5b3a00', '#0b3d2e', '#0b2a38', '#3d0b1e'];

  /** 参考截图：文本 / 图片 / 视频 三种节点，图标在左，文字在右。
      「一键识别」排在视频节点下面，但**只在画布空白处右键那一份里出现**（用户 2026-10-19 点的就是这一处）：
      卡片左右那颗 + 号长出来的是"连一条线到它身上"的新节点，而识别卡不吃连进来的线 ——
      摆在那份清单里就是一颗点了什么也不会发生的选项。 */
  function addNodeItems(app, wx, wy, connect) {
    function make(type) {
      return function () {
        if (connect) app.cmd.addConnected(connect.node, type, connect.side, connect.at, connect.many);
        else app.cmd.addNode(type, wx, wy);
      };
    }
    var items = [
      { icon: 'text', label: '添加文本节点', action: make('text') },
      { icon: 'image', label: '添加图片节点', action: make('image') },
      { icon: 'video', label: '添加视频节点', action: make('video') }
    ];
    if (!connect) {
      items.push({
        icon: 'scan', label: '添加一键识别节点',
        action: function () { app.cmd.addRecog(wx, wy); }
      });
    }
    return items;
  }

  function Menu(app) {
    this.app = app;
    this.el = document.createElement('div');
    this.el.id = 'menu';
    document.getElementById('chrome').appendChild(this.el);
    this.open = false;
    var self = this;
    window.addEventListener('pointerdown', function (e) {
      if (self.open && !self.el.contains(e.target)) self.close();
    }, true);
    window.addEventListener('resize', function () { self.close(); });
  }

  Menu.prototype.close = function () {
    this.el.style.display = 'none';
    this.open = false;
  };

  Menu.prototype.show = function (x, y, items, opts) {
    var el = this.el, self = this;
    el.innerHTML = '';
    items.forEach(function (it) {
      if (it.sep) {
        var s = document.createElement('div');
        s.className = 'sep';
        el.appendChild(s);
        return;
      }
      if (it.swatches) {
        var row = document.createElement('div');
        row.className = 'swatches';
        it.swatches.colors.forEach(function (c) {
          var b = document.createElement('button');
          b.className = 'sw' + (String(it.swatches.current).toLowerCase() === c ? ' on' : '');
          b.style.background = c;
          b.type = 'button';
          b.title = c;
          b.onclick = function () { self.close(); it.swatches.pick(c); };
          row.appendChild(b);
        });
        el.appendChild(row);
        return;
      }
      var d = document.createElement('div');
      d.className = 'mi' + (it.danger ? ' danger' : '');
      d.innerHTML = (it.icon ? '<span class="mi-ic">' + AC.iconSvg(it.icon) + '</span>' : '<span class="mi-ic blank"></span>') +
        '<span class="mi-tx">' + it.label + '</span>' +
        (it.checked ? '<span class="k">✓</span>' : '') +
        (it.key ? '<span class="k">' + it.key + '</span>' : '');
      d.onclick = function () { self.close(); if (it.action) it.action(); };
      el.appendChild(d);
    });
    el.style.display = 'block';
    var w = el.offsetWidth, h = el.offsetHeight;
    /* opts.right = 给一个"右边界"：弹窗**右边贴住它、往左长**。顶栏右半那几颗（工程切换）的下拉要这样 ——
       名字长的工程会把这一列撑宽，往右长就顶出窗口，往左长才贴着那颗钮（用户 2026-10-21 黄框圈的）。 */
    var ox = (opts && opts.right != null) ? Math.max(8, opts.right - w) : x;
    el.style.left = Math.min(ox, window.innerWidth - w - 8) + 'px';
    el.style.top = Math.min(y, window.innerHeight - h - 8) + 'px';
    this.open = true;
  };

  /** 点节点左右两侧的 + 按钮：在旁边长出一个连线的新节点。
      `at` = 新卡片落在**这个屏幕点**上（从输出端把线拉到空白处松手），不是摆在卡片旁边。 */
  Menu.prototype.addConnectedAt = function (sp, node, side, at, many) {
    var w = at ? this.app.camera.toWorld(sp.x, sp.y) : { x: 0, y: 0 };
    this.show(sp.x, sp.y, addNodeItems(this.app, w.x, w.y,
      { node: node, side: side, at: at ? w : null, many: many || null }));
  };

  /* ---------------- 各场景的菜单项 ---------------- */

  Menu.prototype.nodeItems = function (ids) {
    var app = this.app;
    var n = app.doc.byId(ids[0]);
    if (!n) return [];
    /* 编组框不是卡片：没有上传/文字/颜色那一堆，只留打散和删框
       （删框不等于删内容 —— 成员会留在原地） */
    if (n.type === 'frame') {
      return [
        { label: '打散编组', key: 'Ctrl+Shift+G', action: function () { app.cmd.ungroup(); } },
        { sep: true },
        { label: '删除编组框', key: 'Del', danger: true, action: function () { app.cmd.deleteSelection(); } }
      ];
    }
    var items = [];

    if (AC.isMedia(n)) {
      items.push({
        icon: n.type === 'video' ? 'video' : 'image',
        label: n.src ? (n.type === 'video' ? '替换视频' : '替换图片') : (n.uploadText || '上传'),
        action: function () { app.storage.pickForNode(n); }
      });
      if (n.type === 'video' && n.src) {
        items.push({ icon: 'video', label: n.playing ? '暂停' : '播放', action: function () { app.cmd.togglePlay(n); } });
        /* 卡片底部那条控制器的动作这里也留一份（条只在悬停/选中时出现，右键是常驻入口） */
        items.push({ label: '截取当前帧', action: function () { app.cmd.snapshot(n, 'cur'); } });
        items.push({ label: '截取首帧', action: function () { app.cmd.snapshot(n, 'first'); } });
        items.push({ label: '截取尾帧', action: function () { app.cmd.snapshot(n, 'last'); } });
        items.push({ label: '全屏播放', action: function () { app.cmd.fullScreen(n); } });
      }
      items.push({ label: n.src ? '用剪贴板的图替换' : '从剪贴板取图填入', action: function () { app.cmd.pullClipboard(n); } });
      if (n.src) {
        /* 「显示方式：完整留边 / 裁切铺满」那颗按用户 2026-10-16 的要求去掉了 —— 节点上那个 fit 字段照旧
           生效（老工程里已经改成留边的还是留边），只是这一屏不再给切换入口 */
        items.push({ sep: true });
        /* 图片节点右键直接看原图（用户 2026-10-24 #309 点名）：借面板那层 #gp-view，
           跟缩略卡右键同一个手势同一层浮层；字节没回来它自己点名一句，不静默 */
        if (n.type === 'image') {
          items.push({ label: '查看原图', action: function () { app.genPanel.viewOriginal(n); } });
        }
        items.push({ label: n.type === 'video' ? '导出视频' : '导出图片', action: function () { app.storage.exportNodeMedia(n); } });
      }
      /* 豆包那条对话明明出好了、卡片还空着（回传那一趟断了 / 看门狗放手了 / 他自己在页面上点的确认）：
         右键直接去把它取回来 —— 不点新对话、不重写、不重发（用户 2026-10-21 点名要这颗） */
      if ((n.type === 'image' || n.type === 'video') && String(n.prompt || '').trim()) {
        items.push({ sep: true });
        items.push({
          label: n.type === 'video' ? '回传视频（去这条对话取）' : '回传图片（去这条对话取）',
          action: function () { app.genPanel.recover(n); }
        });
      }
    } else {
      items.push({ label: '编辑文字', key: 'Enter', action: function () { app.editor.begin(ids[0]); } });
      items.push({ label: '改名', action: function () { app.renamer.begin(n); } });
    }

    if (n.type === 'note') {
      items.push({
        swatches: {
          colors: AC.NOTE_COLORS, current: n.background,
          pick: function (c) {
            app.cmd.setProp(ids, 'background', c);
            var auto = AC.readableOn(c);
            if (n.color === AC.readableOn(n.background) || !n.color) app.cmd.setProp(ids, 'color', auto);
          }
        }
      });
    }
    if (n.type === 'note' || n.type === 'text') {
      items.push({
        swatches: {
          colors: n.type === 'note' ? NOTE_FG : TEXT_COLORS, current: n.color,
          pick: function (c) { app.cmd.setProp(ids, 'color', c); }
        }
      });
      items.push({ label: '字号增大', key: 'Ctrl+Shift+=', action: function () { app.cmd.bumpFont(ids, 1.25); } });
      items.push({ label: '字号减小', key: 'Ctrl+Shift+-', action: function () { app.cmd.bumpFont(ids, 0.8); } });
      items.push({ label: '文字左对齐', action: function () { app.cmd.setProp(ids, 'align', 'left'); } });
      items.push({ label: '文字居中', action: function () { app.cmd.setProp(ids, 'align', 'center'); } });
      items.push({ label: '文字右对齐', action: function () { app.cmd.setProp(ids, 'align', 'right'); } });
    }

    items.push({ sep: true });
    items.push({ label: '复制', key: 'Ctrl+D', action: function () { app.cmd.duplicate(ids); } });
    items.push({ label: n.locked ? '解锁' : '锁定', action: function () { app.cmd.toggleLock(ids); } });
    items.push({ sep: true });
    items.push({ label: '删除', key: 'Del', danger: true, action: function () { app.cmd.deleteSelection(); } });
    return items;
  };

  Menu.prototype.multiItems = function (ids) {
    var app = this.app;
    function al(mode) { return function () { app.cmd.align(mode); }; }
    return [
      { label: '左对齐', action: al('left') },
      { label: '水平居中', action: al('cx') },
      { label: '右对齐', action: al('right') },
      { label: '顶对齐', action: al('top') },
      { label: '垂直居中', action: al('cy') },
      { label: '底对齐', action: al('bottom') },
      { sep: true },
      { label: '横向等距分布', action: function () { app.cmd.distribute('x'); } },
      { label: '纵向等距分布', action: function () { app.cmd.distribute('y'); } },
      { sep: true },
      /* 排列三档 + 统一尺寸三档（用户 2026-10-19 点名要加在这份菜单里）：
         排列跟编组框上那颗「整理」同一套算法，只是不在组里也能用 */
      { label: '宫格排列', action: function () { app.cmd.tidySelection('grid'); } },
      { label: '水平排列', action: function () { app.cmd.tidySelection('h'); } },
      { label: '垂直排列', action: function () { app.cmd.tidySelection('v'); } },
      { sep: true },
      { label: '统一到大尺寸', action: function () { app.cmd.unifySize(ids, 'big'); } },
      { label: '统一到小尺寸', action: function () { app.cmd.unifySize(ids, 'small'); } },
      { label: '恢复默认尺寸', action: function () { app.cmd.unifySize(ids, 'default'); } },
      { sep: true },
      { label: '编组', key: 'Ctrl+G', action: function () { app.cmd.group(); } },
      { label: '打散编组', key: 'Ctrl+Shift+G', action: function () { app.cmd.ungroup(); } },
      { sep: true },
      { label: '聚焦选中', key: 'Ctrl+3', action: function () { app.cmd.focusSelection(ids); } },
      { sep: true },
      { label: '复制', key: 'Ctrl+D', action: function () { app.cmd.duplicate(ids); } },
      { label: '删除', key: 'Del', danger: true, action: function () { app.cmd.deleteSelection(); } }
    ];
  };

  Menu.prototype.blankItems = function (sp, w) {
    var app = this.app;
    return addNodeItems(app, w.x, w.y).concat([
      { sep: true },
      { label: '粘贴', key: 'Ctrl+V', action: function () { app.ui.toast('请直接按 Ctrl+V 粘贴剪贴板内容', 1); } },
      { sep: true },
      { label: '全选', key: 'Ctrl+A', action: function () { app.cmd.selectAll(); } },
      { label: '适应画布', key: 'Ctrl+2', action: function () { app.cmd.fitView(); } },
      /* 「把当前视图设为默认 100%」「默认缩放设回 1 倍」两项按用户 2026-10-15 的要求删了：
         默认档只在 camera.js 里定（100% = AC.zoomBase() 倍），界面上不再提供改它的入口 */
      { label: '拖动时对齐吸附', checked: app.snap, action: function () { app.snap = !app.snap; } }
      /* 2026-10-21 用户红框圈掉下面这五颗：操作提示气泡（气泡改成默认关、界面上不再给开关，见 UI.toast）、
         我的项目、打开工程 JSON…、导出工程 JSON、导出 PNG。
         前三项不是孤儿：回首页有顶栏「返回」/「项目主页」和工程切换里的「更多工程…」，
         打开 / 导出工程 JSON 有 Ctrl+O / Ctrl+S 和「设置 · 数据目录」那两颗钮；
         「导出 PNG」（整幅画布）原来只有这一个入口，已搬进「设置 · 数据目录」跟那两颗并排。 */
    ]);
  };

  Menu.prototype.edgeItems = function (hit) {
    var app = this.app;
    var edgeAction = function (fn) {
      return function () {
        var e = app.doc.edgeById(hit.id);
        if (!e) return;
        app.history.push();
        fn(e);
        app.renderer.invalidate();
        app.storage.autosave();
      };
    };
    return [
      { label: '反转方向', action: edgeAction(function (e) { var t = e.from; e.from = e.to; e.to = t; }) },
      { label: '虚线', action: edgeAction(function (e) { e.dashed = !e.dashed; }) },
      { sep: true },
      { label: '剪断连线', key: '双击线', danger: true, action: function () { app.cmd.cutEdge(hit.id); } }
    ];
  };

  /** 根据命中结果生成菜单项 */
  Menu.prototype.openFor = function (sp) {
    var app = this.app;
    var hit = app.hit.resolve(sp);
    var items;
    if (hit.kind === 'node') {
      if (!app.selection.has(hit.id)) app.cmd.selectOnly(hit.id);
      var ids = app.selection.ids.slice();
      items = ids.length > 1 ? this.multiItems(ids) : this.nodeItems(ids);
    } else if (hit.kind === 'frame-bg' && app.selection.has(hit.id) && app.selection.size > 1) {
      /* 编组框里面那一大片归"框选"用（#203 编组是一个整体），所以右键落在这儿以前只给空白菜单 ——
         他 2026-10-22 要的是：框选几个编组框之后，把鼠标放在**任意一框的空白处**右键，就该出
         「左对齐 / 宫格排列 / 统一尺寸」那一套。选中集里就是这几扇框（applyMarquee 扫到框只选这一组，
         组里的卡片不进来），所以直接拿选中集出多选菜单，一个字的选中改动都不做。
         只有一框被选中（或这一框压根不在选中集里）→ 照旧给空白菜单，不打断框选起手。 */
      items = this.multiItems(app.selection.ids.slice());
    } else if (hit.kind === 'edge') {
      items = this.edgeItems(hit);
    } else {
      items = this.blankItems(sp, app.camera.toWorld(sp.x, sp.y));
    }
    this.show(sp.x, sp.y, items);
  };

  AC.Menu = Menu;
})(window.AC = window.AC || {});
