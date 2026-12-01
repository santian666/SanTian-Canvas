((AC) => {
  'use strict';

  const KEY = 'ac.canvas.v1';

  /** 塞不下时改存"结构快照"：图片字节丢掉，但节点和文字还在，不至于整份工程失保 */
  function liteDoc(doc) {
    const o = { schema: doc.schema, title: doc.title, camera: doc.toJSON(true).camera || null, nodes: [], edges: doc.edges, lite: true };
    for (const n of doc.nodes) {
      const m = { ...n };
      if (/^(data:|blob:)/i.test(String(m.src || ''))) m.src = '';
      o.nodes.push(m);
    }
    return o;
  }

  function fileBridge() {
    if (AC.forceWeb) return null;
    const d = AC.desktopApi && AC.desktopApi();
    return (d && d.storeReadSync && d.storeWrite) ? d : null;
  }

  class Storage {
    constructor(app) {
      this.app = app;
      this.timer = null;
      this.enabled = true;
      this.last = null;            // 已落盘的那一份（去重基线），只有 writeNow 成功后才会更新
      this.pending = null;         // 已排队、尚未执行的 idle 写任务 {key, json}
      this._blockWrites = false;   // 文档损坏且无法备份时锁写，避免覆盖原件
      this.quotaWarned = false;
      /* 自测跑在独立键上，绝不会碰用户真实文档（和 AC.Accounts.key 同一个套路）：
         之前有人在自测跑到一半时刷新页面，测试节点和假图就被自动保存写进了真文档 */
      this.key = KEY;
    }

    autosave() {
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => this.flush(), 600);
    }

    /** 把一份快照立刻写进指定键；桌面版优先异步原子落盘，无桌面桥回退 localStorage。 */
    writeNow(key, json, sync) {
      const app = this.app;
      const fb = fileBridge();
      if (fb) {
        const markOk = () => {
          this.last = json;
          this._badDoc = '';
          try { app.ui.setSavedState('已自动保存'); } catch (e) { void e; }
          try { AC.Projects.touchCurrent(app.doc, key); } catch (e) {}
        };
        const markFail = (why) => {
          try { app.ui.setSavedState('保存失败'); } catch (e) { void e; }
          this.warnOnce('自动保存失败：' + why + '，请用「导出工程」备份');
        };
        if (sync && fb.storeWriteSync) {
          try {
            const r = fb.storeWriteSync(key, json);
            if (r && r.ok) { markOk(); return true; }
            markFail((r && r.error) || '写文件失败');
            return false;
          } catch (err) {
            markFail(String((err && err.message) || err));
            return false;
          }
        }
        Promise.resolve(fb.storeWrite(key, json)).then((r) => {
          if (r && r.ok) markOk();
          else markFail((r && r.error) || '写文件失败');
        }, (err) => {
          markFail(String((err && err.message) || err));
        });
        return true;
      }
      try {
        localStorage.setItem(key, json);
        this.last = json;
        this._badDoc = '';
        try { app.ui.setSavedState('已自动保存'); } catch (e) { void e; }
        try { AC.Projects.touchCurrent(app.doc, key); } catch (e) {}
        try { localStorage.setItem(key + '.bak', json); } catch (e) {}
        return true;
      } catch (err) {
        try {
          const lite = JSON.stringify(liteDoc(app.doc));
          localStorage.setItem(key, lite);
          this.last = lite;
          try { app.ui.setSavedState('已保存（图片未存）'); } catch (e) {}
          try { AC.Projects.touchCurrent(app.doc, key); } catch (e) {}
          return true;
        } catch (e2) {
          this.enabled = false;
          try { app.ui.setSavedState('保存失败'); } catch (e) { void e; }
          this.warnOnce('自动保存失败：' + ((err && err.name) || err) + '，请用「导出工程」备份');
          return false;
        }
      }
    }

    /** 同一句话 8 秒内只响一次（自动保存是每次都跑的，不挡住会把人淹死） */
    warnOnce(msg) {
      const t = Date.now();
      if (this._warnMsg === msg && t - (this._warnAt || 0) < 8000) return;
      this._warnMsg = msg; this._warnAt = t;
      try { this.app.ui.toast(msg, 1); } catch (e) { void e; }
    }

    flush(sync) {
      const app = this.app;
      if (!this.enabled || this._blockWrites) return;
      let json;
      try { json = JSON.stringify(app.doc.toJSON(true)); }
      catch (e) {
        this._badDoc = String((e && e.message) || e);
        try { app.ui.setSavedState('没能保存：文档读不出来'); } catch (e2) { void e2; }
        this.warnOnce('这份文档存不下去：' + this._badDoc + ' —— 先点「导出工程」备份一份');
        return;
      }
      if (json === this.last) {
        if (sync && this.pending && this.pending.key === this.key) {
          const p = this.pending; this.pending = null;
          this.writeNow(p.key, p.json, true);
        } else {
          this.pending = null;
        }
        return;
      }
      const key = this.key;
      const slot = { key: key, json: json };
      this.pending = slot;
      const perform = () => {
        if (this.pending !== slot) return;
        this.pending = null;
        this.writeNow(key, json, !!sync);
      };
      if (sync || !window.requestIdleCallback) perform();
      else window.requestIdleCallback(perform, { timeout: 800 });
    }

    load() {
      const fb = fileBridge();
      if (fb) {
        try {
          const r = fb.storeReadSync(this.key);
          if (r && r.ok && r.value != null) {
            if (r.fromBak) this._usedBak = true;
            return JSON.parse(r.value);
          }
          if (r && r.corrupt && r.raw != null) return { __corrupt: true, raw: r.raw };
        } catch (e) { void e; }
        // 兼容迁移：文件库还没有时从旧 localStorage 读出并异步落到文件库
        let legacyRaw = null;
        try { legacyRaw = localStorage.getItem(this.key); } catch (e) { legacyRaw = null; }
        if (legacyRaw != null) {
          try {
            const parsed = JSON.parse(legacyRaw);
            Promise.resolve(fb.storeWrite(this.key, legacyRaw)).catch(() => {});
            return parsed;
          } catch (e) { void e; }
        }
      }
      let raw = null;
      try { raw = localStorage.getItem(this.key); } catch (e) { raw = null; }
      if (raw == null) return null;
      try { return JSON.parse(raw); }
      catch (e) {
        let bak = null;
        try { bak = localStorage.getItem(this.key + '.bak'); } catch (e2) {}
        if (bak != null) {
          try { const b = JSON.parse(bak); if (b && b.nodes) { this._usedBak = true; return b; } } catch (e2) {}
        }
        return { __corrupt: true, raw: raw };
      }
    }

    fileName() {
      return (this.app.doc.title || '画布').replace(/[\\/:*?"<>|]/g, '_');
    }

    exportJSON() {
      const o = this.app.doc.toJSON(true);
      /* 审计①：那一闸挡下来的写入（哪一处、算出什么坏数、几回）跟着导出的工程一起出去。
         只加在「导出工程」这一份，不放进自动保存 —— 里面有时间戳，会让"这份和刚存的那份一模一样"
         那个比较永远判成有改动（见 flush 里 json === this.last 那一句），白写盘。 */
      o.坏几何 = AC.geomLedger();
      const json = JSON.stringify(o, null, 2);
      AC.download(this.fileName() + '.canvas.json', new Blob([json], { type: 'application/json' }));
      this.app.ui.toast('已导出工程文件');
    }

    async importJSON(file) {
      const app = this.app;
      let o;
      try { o = JSON.parse(await AC.readFileAsText(file)); } catch (e) { app.ui.toast('文件不是合法的 JSON', 1); return; }
      if (!o || !o.nodes) { app.ui.toast('文件里没有画布数据', 1); return; }
      app.history.push();
      /* ⚠ #7（C1 同一条病）：这一句以前不兜异常 —— 半途抛了（某张卡少字段）既不说一句话，
         又留下"画布已经换了一半"的状态，而下面那句 `flush(true)` 会把这半份写进**他当前这个工程**的键里。
         现在：抛了就当场点名、绝不落盘，上面那一格撤销还能把他刚才的画面拉回来。 */
      try { app.doc.applyJSON(o, true); }
      catch (e) {
        app.ui.toast('这份文件我读不下去，没打开它（按 Ctrl+Z 能回到刚才的画面）：' +
          String((e && e.message) || e).slice(0, 60), 1);
        return;
      }
      /* 导进来的工程可能带着整条 dataURL：一样迁进媒体库，节点只留引用 */
      AC.Media.migrate(app.doc);
      app.selection.clear();
      app.selectedEdges = [];
      app.hotEdges = {};              /* 换/开一份文档：刚连好的线不带到新工程上 */
      app.editor.close();
      this.flush(true);
      app.renderer.invalidate();
      app.ui.refresh();
      app.ui.toast('已打开：' + (o.title || file.name));
    }

    pickAndImport() {
      this.pickFile('.json,application/json', (f) => this.importJSON(f));
    }

    /** 把内容渲染成 PNG 位图 */
    exportPNG(scale, transparent) {
      const app = this.app;
      const bb = app.doc.contentBounds();
      if (!bb) { app.ui.toast('画布是空的', 1); return; }
      const s = scale || 2;
      const pad = 48;
      const w = Math.ceil((bb.w + pad * 2) * s);
      const h = Math.ceil((bb.h + pad * 2) * s);
      if (w > 12000 || h > 12000) { app.ui.toast('导出尺寸过大，请缩小范围或降低倍率', 1); return; }

      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const cam = new AC.Camera(bb.x - pad, bb.y - pad, s);
      cam.viewport(w / s, h / s);
      AC.drawScene(cv.getContext('2d'), app.doc, cam, {
        dpr: s, width: w / s, height: h / s,
        forExport: true, background: transparent ? null : '#131316'
      });
      cv.toBlob((blob) => {
        if (!blob) { app.ui.toast('导出失败', 1); return; }
        AC.download(app.fileName() + '.png', blob);
        app.ui.toast(`已导出 PNG（${w}×${h}）`);
      }, 'image/png');
    }

    pickFile(accept, cb) {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = accept;
      input.onchange = () => { if (input.files[0]) cb(input.files[0]); };
      input.click();
    }

    /** 选一张本地图片，回 (dataURL, 文件名) —— 文件名用来给参考图节点命名 */
    pickAndImportImage(cb) {
      this.pickFile('image/*', async (f) => cb(await AC.readFileAsDataURL(f), f.name));
    }

    /** 按文件类型选一张本地媒体并回填到节点（= 用户导入的素材） */
    pickForNode(node) {
      const app = this.app;
      const accept = node.type === 'video' ? 'video/*' : 'image/*';
      this.pickFile(accept, async (f) => app.cmd.setMedia(node, await AC.readFileAsDataURL(f), 'file'));
    }

    mediaFileName(node) {
      const base = String(node.name || (node.type === 'video' ? '视频' : '图片'))
        .replace(/[\\/:*?"<>|]/g, '_').trim();
      /* 媒体库引用自己带扩展名（med://m…jpg）；不是引用才回落到按地址/类型猜 */
      return `${base || '素材'}.${AC.Media.extOf(node.src) || AC.extOf(node.src, node.type)}`;
    }

    /** 右键节点导出原始素材文件：桌面版弹系统保存框，网页版走浏览器下载 */
    async exportNodeMedia(node) {
      const app = this.app;
      if (!node || !node.src) { app.ui.toast('这个节点还没有内容', 1); return; }
      const name = this.mediaFileName(node);
      const d = AC.desktopApi();
      const viaBridge = !!(d && d.saveFile);
      try {
        /* 字节在媒体库里，先把引用换成真正能读的地址（可能还在异步读后端） */
        const src0 = await AC.Media.ensure(node.src);
        if (!src0) throw new Error('这张图的内容没找到（媒体库里可能已被清理）');
        if (viaBridge) {
          app.ui.toast('正在导出…');
          /* blob: 地址只活在当前页面，主进程读不到，先在渲染进程转成 dataURL */
          let src = src0;
          if (/^blob:/i.test(src)) src = await AC.readFileAsDataURL(await (await fetch(src)).blob());
          const r = await d.saveFile(name, src);
          if (!r || r.canceled) return;
          if (r.error) throw new Error(r.error);
          app.ui.toast('已导出到 ' + r.path, 1);
          return;
        }
        const res = await fetch(src0);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        AC.download(name, await res.blob());
        app.ui.toast('已开始下载 ' + name, 1);
      } catch (err) {
        app.ui.toast('导出失败：' + ((err && err.message) || err) +
          (viaBridge ? '' : '。远端地址有跨域限制，请用桌面版'), 1);
      }
    }

    /** 批量下载（资产管理里勾多条那一颗）：桌面版**先弹一个"选文件夹"的框**（跟单条「下载」一样由他
        指定地方，但只弹这一次），选完把勾中的都写进那个文件夹（同名自动加 (2)）；
        取消 = 什么都没做（回 canceled，调用别说"失败"）。网页版选不了文件夹，只能一个文件一次下载。
        返回 {ok, dir, errs, total, canceled} —— 一次把话说完，别一条一个 toast。 */
    async exportAssets(items) {
      const list = items || [];
      const d = AC.desktopApi();
      const viaBridge = !!(d && d.saveMediaToDownloads);
      let ok = 0, dir = '';
      if (viaBridge && d.pickDir) {
        const pick = await d.pickDir('选一个文件夹存放这些文件');
        if (!pick || pick.canceled || !pick.dir) {
          return { ok: 0, dir: '', errs: [], total: list.length, canceled: true };
        }
        dir = pick.dir;
      }
      const errs = [];
      for (const it of list) {
        const name = this.mediaFileName(it);
        try {
          const src0 = await AC.Media.ensure(it.src);
          if (!src0) throw new Error('内容没找到（媒体库里可能已被清理）');
          let src = src0;
          if (viaBridge) {
            /* blob: 地址只活在当前页面，主进程读不到，先在渲染进程转成 dataURL */
            if (/^blob:/i.test(src)) src = await AC.readFileAsDataURL(await (await fetch(src)).blob());
            const r = await d.saveMediaToDownloads(name, src, dir);
            if (!r || !r.ok) throw new Error((r && r.error) || '没写进去');
            dir = r.dir || dir;
          } else {
            const res = await fetch(src);
            if (!res.ok) throw new Error('HTTP ' + res.status);
            AC.download(name, await res.blob());
          }
          ok++;
        } catch (err) {
          errs.push(name + '：' + ((err && err.message) || err));
        }
      }
      return { ok, dir, errs, total: list.length };
    }
  }

  AC.Storage = Storage;
})(window.AC = window.AC || {});
