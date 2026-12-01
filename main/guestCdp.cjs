'use strict';

const fs = require('fs');
const path = require('path');
const cookieVaultMod = require('./cookieVault.cjs');

const WEB_GUEST_HOSTS = [/doubao\./i, /dola\./i, /chatgpt\./i, /oai\.singapore/i];
const NO_GUEST = '没找到网页窗口：先在左边「账号管理器」点开一张卡（豆包 / DOLA / GPT / Muse），等页面加载出来';

function bounded(p, ms, what) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(what + '：超过 ' + Math.round(ms / 1000) + ' 秒没回话')), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

function createGuestCdpService({
  app, BrowserWindow, session, webContents, clipboard, nativeImage,
  config, security, cookieVault, mediaMgr, nodeMediaBytes, capHolding, guards
}) {
  let mountedGuestId = 0;
  let mountedPart = '';
  let mountedReported = false;

  function onWebHost(wc) {
    if (!wc || wc.isDestroyed()) return false;
    let u = '';
    try { u = wc.getURL(); } catch (err) { return false; }
    return /^https:\/\//i.test(u) && WEB_GUEST_HOSTS.some((re) => re.test(u));
  }

  function partOf(wc) {
    try { return session.fromWebContents(wc).partition || ''; } catch (err) { return ''; }
  }

  function webGuest() {
    const pinned = mountedGuestId ? webContents.fromId(mountedGuestId) : null;
    const live = pinned && !pinned.isDestroyed() ? pinned : null;
    if (live && onWebHost(live)) return live;
    if (mountedPart) {
      const same = webContents.getAllWebContents().find((wc) => onWebHost(wc) && partOf(wc) === mountedPart) || null;
      if (same) mountedGuestId = same.id;
      return same;
    }
    if (mountedReported) { mountedGuestId = 0; return null; }
    if (!live) mountedGuestId = 0;
    return webContents.getAllWebContents().find(onWebHost) || null;
  }

  function accountGuest(id) {
    const want = security.accountPartition(id);
    let wc = (mountedPart === want && mountedGuestId) ? webContents.fromId(mountedGuestId) : null;
    if (wc && wc.isDestroyed()) wc = null;
    if (!wc) {
      wc = webContents.getAllWebContents().find(
        (w) => !w.isDestroyed() && partOf(w) === want && /^https?:/i.test(w.getURL() || '')
      ) || null;
    }
    return wc;
  }

  function accountGuestDiag(id) {
    return '要的是分区 ' + security.accountPartition(id) + '；钉着的是 ' + (mountedPart || '没报号') +
      '；活页 ' + webContents.getAllWebContents().filter((w) => !w.isDestroyed()).length + ' 扇';
  }

  guards.handleMain('desktop:reportGuest', (e, id, part) => {
    mountedGuestId = +id || 0;
    mountedPart = String(part || '');
    mountedReported = true;
    return 1;
  });

  guards.handleMain('desktop:accountLoggedIn', async (event, id, provider) => {
    const ses = session.fromPartition(security.accountPartition(id));
    const cs = await ses.cookies.get({});
    return cookieVaultMod.checkAuthCookies(cs, provider || 'doubao');
  });

  guards.handleMain('desktop:runInAccount', async (event, id, script, navUrl, hardMs) => {
    const k = (hardMs && +hardMs > 0) ? Math.min(1, Math.max(0.01, (+hardMs) / 45000)) : 1;
    const lim = (p, ms, what) => bounded(p, Math.max(250, Math.round(ms * k)), what);
    const win = new BrowserWindow({
      show: false, width: 1280, height: 900, skipTaskbar: true,
      webPreferences: { partition: security.accountPartition(id), sandbox: true, offscreen: true }
    });
    try {
      await lim(win.loadURL(String(navUrl || config.DOUBAO_HOST + '/chat/')), 20000, '无头窗打不开那一页');
      await lim(new Promise((r) => setTimeout(r, 3000)), 8000, '无头窗等页面渲染');
      const result = await lim(win.webContents.executeJavaScript(String(script), true), 45000, '无头窗里那段脚本');
      return { result };
    } catch (err) {
      return { error: String((err && err.message) || err) };
    } finally {
      try { if (!win.isDestroyed()) win.destroy(); }
      catch (e) { config.boot('RUN-IN-ACCOUNT 拆窗失败 ' + String((e && e.message) || e)); }
    }
  });

  guards.handleMain('desktop:accountCookies', async (event, id, provider) => {
    const ses = session.fromPartition(security.accountPartition(id));
    const res = cookieVault
      ? await cookieVault.exportAccountCookies(ses, provider || 'doubao')
      : { cookies: cookieVaultMod.serializeCookies(await ses.cookies.get({})), cookieHeader: '', count: 0 };
    return {
      partition: security.accountPartition(id),
      provider: provider || 'doubao',
      cookies: res.cookies,
      cookieHeader: res.cookieHeader,
      count: res.count || res.cookies.length
    };
  });

  guards.handleMain('desktop:setAccountCookies', async (event, id, cookies, defaultUrl, provider) => {
    const ses = session.fromPartition(security.accountPartition(id));
    if (!cookieVault) return { ok: false, applied: 0, skipped: 0, total: 0 };
    return cookieVault.importAccountCookies(ses, cookies, defaultUrl, provider, id);
  });

  guards.handleMain('desktop:flushAccountCookies', async (event, id, provider) => {
    const ses = session.fromPartition(security.accountPartition(id));
    if (!cookieVault) return { ok: false, count: 0 };
    return cookieVault.flushAndSnapshot(ses, id, provider);
  });

  guards.handleMain('desktop:restoreAccountCookies', async (event, id, provider) => {
    const ses = session.fromPartition(security.accountPartition(id));
    if (!cookieVault) return { restored: false, count: 0 };
    return cookieVault.restoreSnapshotIfEmpty(ses, id, provider);
  });

  guards.handleMain('desktop:clearAccountCookies', async (event, id) => {
    const ses = session.fromPartition(security.accountPartition(id));
    if (typeof ses.clearStorageData === 'function') await ses.clearStorageData();
    if (typeof ses.clearCache === 'function') await ses.clearCache();
    if (cookieVault && typeof cookieVault.deleteSnapshot === 'function') cookieVault.deleteSnapshot(id);
    return true;
  });

  guards.handleMain('desktop:evalInAccountPage', async (event, id, code) => {
    const wc = accountGuest(id);
    if (!wc) {
      return {
        error: '这一张卡的页面还没挂出来（' + accountGuestDiag(id) + '）：' +
          '先点一下这张卡（那颗写着「收纳」就是还没挂）、等页面出来再点这一颗'
      };
    }
    try {
      return { ok: true, result: await wc.executeJavaScript(String(code), true), 停在: wc.getURL() };
    } catch (err) {
      return { error: String((err && err.message) || err) };
    }
  });

  guards.handleMain('desktop:partitionFor', (event, id) => security.accountPartition(id));

  guards.handleMain('desktop:evalInDoubao', async (event, code) => {
    const wc = webGuest();
    if (!wc) return { error: NO_GUEST };
    try {
      return { ok: true, result: await wc.executeJavaScript(code, true) };
    } catch (err) {
      return { error: String((err && err.message) || err) };
    }
  });

  guards.handleMain('desktop:pasteImageToDoubao', async (event, src) => {
    const wc = webGuest();
    if (!wc) return { ok: false, error: NO_GUEST };
    try {
      const buf = await nodeMediaBytes(src);
      const img = nativeImage.createFromBuffer(buf);
      if (img.isEmpty()) return { ok: false, error: '这张图解不开（' + buf.length + ' 字节）' };
      const sz = img.getSize();
      let back = null, tries = 0;
      for (let i = 0; i < 3; i++) {
        tries = i + 1;
        clipboard.writeImage(img);
        back = clipboard.readImage();
        if (back && !back.isEmpty()) break;
        if (i < 2) await new Promise((r) => setTimeout(r, 60));
      }
      if (!back || back.isEmpty()) {
        return {
          ok: false,
          error: '剪贴板没写进去（这张图 ' + buf.length + ' 字节，写完回读是空的 —— 多半有别的东西正占着剪贴板）',
          剪贴板: { 写了: buf.length, 回读: '空', 重试: tries }
        };
      }
      const bs = back.getSize();
      try { wc.focus(); } catch (e) { void e; }
      wc.paste();
      return {
        ok: true, bytes: buf.length, w: sz.width, h: sz.height,
        剪贴板: {
          写了: buf.length,
          回读: bs.width + 'x' + bs.height,
          重试: tries,
          比得上: bs.width === sz.width && bs.height === sz.height
        }
      };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });

  guards.handleMain('desktop:pasteImageToAccount', async (event, id, src) => {
    const wc = accountGuest(id);
    if (!wc) return { ok: false, error: '这一张卡的页面还没挂出来（' + accountGuestDiag(id) + '）：先点一下这张卡（那颗写着「收纳」就是还没挂）' };
    try {
      const buf = await nodeMediaBytes(src);
      const img = nativeImage.createFromBuffer(buf);
      if (img.isEmpty()) return { ok: false, error: '这张图解不开（' + buf.length + ' 字节）' };
      try { wc.focus(); } catch (e) { void e; }
      clipboard.writeImage(img);
      wc.paste();
      const sz = img.getSize();
      return { ok: true, bytes: buf.length, w: sz.width, h: sz.height };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });

  guards.handleMain('desktop:fileToAccountPage', async (event, id, src, 选) => {
    const wc = accountGuest(id);
    if (!wc) return { ok: false, error: '这一张卡的页面还没挂出来（' + accountGuestDiag(id) + '）：先点一下这张卡（那颗写着「收纳」就是还没挂）' };
    const list = (Array.isArray(src) ? src : [src]).map((x) => String(x || '')).filter(Boolean);
    if (!list.length) return { ok: false, error: '没有要交的文件' };
    const files = [], 备 = [], 临时 = [];
    const 清临时 = function (迟ms) {
      const 删 = function () { for (const p of 临时) { try { fs.unlinkSync(p); } catch (e) { void e; } } };
      if (迟ms) setTimeout(删, 迟ms); else 删();
    };
    try {
      for (const s of list) {
        if (/^acmedia:\/\//i.test(s)) {
          const f = mediaMgr.localMediaFile(s);
          if (!f) { 清临时(); return { ok: false, error: '本地媒体文件名不合法，交不了文件' }; }
          let size = 0;
          try { size = fs.statSync(f).size; } catch (e) { 清临时(); return { ok: false, error: '盘上那份文件读不到（' + path.basename(f) + '）' }; }
          files.push(f); 备.push({ bytes: size, 名: path.basename(f) });
          continue;
        }
        const buf = await nodeMediaBytes(s);
        if (!buf || !buf.length) { 清临时(); return { ok: false, error: '这一件取不到字节（' + s.slice(0, 24) + '）' }; }
        const mt = /^data:([a-z]+)\/([a-z0-9.+-]+)/i.exec(s);
        const ext = mt ? (mt[2] === 'jpeg' ? 'jpg' : mt[2].toLowerCase()) : 'png';
        const p = path.join(app.getPath('temp'), 'ac-ref-' + Date.now() + '-' + files.length + '.' + ext);
        fs.writeFileSync(p, buf);
        临时.push(p);
        files.push(p); 备.push({ bytes: buf.length, 名: path.basename(p) });
      }
    } catch (err) {
      清临时();
      return { ok: false, error: '这一件取不到字节：' + String((err && err.message) || err) };
    }
    const 借 = !!(capHolding && capHolding(wc)) && wc.debugger.isAttached();
    if (!借) {
      try { wc.debugger.attach('1.3'); } catch (err) {
        清临时();
        return { ok: false, error: '接管调试协议失败：' + String((err && err.message) || err) };
      }
    }
    const 收 = function () {
      if (借) return;
      try { if (wc.debugger.isAttached()) wc.debugger.detach(); } catch (e) { void e; }
    };
    try {
      await wc.debugger.sendCommand('DOM.enable');
      const doc = await wc.debugger.sendCommand('DOM.getDocument', { depth: -1 });
      const 找 = async function (selector) {
        const r = await wc.debugger.sendCommand('DOM.querySelectorAll', { nodeId: doc.root.nodeId, selector });
        return (r && r.nodeIds) || [];
      };
      const 选框 = (Array.isArray(选) ? 选 : []).map((x) => String(x || '')).filter((x) => x && x.length <= 120).slice(0, 8);
      let ids = [], 交的哪枚 = '页上第一枚（没有探头标记）';
      for (const sel of 选框) {
        try { ids = await 找(sel); } catch (e) { ids = []; }
        if (ids.length) { 交的哪枚 = '配方给的文件框（' + sel + '）'; break; }
      }
      if (!ids.length) {
        ids = await 找('input[type=file][data-ac-p="1"]');
        交的哪枚 = '探头点出来的那一枚（data-ac-p）';
      }
      if (!ids.length) {
        ids = await 找('input[type=file]');
        交的哪枚 = '页上第一枚（没有探头标记）';
      }
      if (!ids.length) { 清临时(); return { ok: false, error: '那一页上没有文件框（input[type=file] 一枚都没找到）', 几枚: 0 }; }
      let 挑 = null;
      for (const nid of ids) {
        try { await wc.debugger.sendCommand('DOM.getBoxModel', { nodeId: nid }); 挑 = nid; break; }
        catch (e) { void e; }
      }
      if (挑 == null) 挑 = ids[0];
      try {
        await wc.debugger.sendCommand('DOM.setFileInputFiles', { files, nodeId: 挑 });
      } catch (err) {
        if (files.length > 1) {
          for (const f of files) await wc.debugger.sendCommand('DOM.setFileInputFiles', { files: [f], nodeId: 挑 });
        } else {
          throw err;
        }
      }
      收();
      清临时(60000);
      return {
        ok: true,
        bytes: 备.reduce((n, x) => n + x.bytes, 0),
        几件: files.length,
        几枚: ids.length,
        交的哪枚,
        每件: 备,
        名: 备.map((x) => x.名)
      };
    } catch (err) {
      收();
      清临时(60000);
      return { ok: false, error: '把文件交给那一页那一步没成：' + String((err && err.message) || err) };
    }
  });

  guards.handleMain('desktop:reloadAccountPage', async (event, id) => {
    const wc = accountGuest(id);
    if (!wc) return { ok: false, error: '这一张卡的页面还没挂出来（' + accountGuestDiag(id) + '）：先点一下这张卡（那颗写着「收纳」就是还没挂）' };
    let 停在 = ''; try { 停在 = wc.getURL() || ''; } catch (e) { void e; }
    try { wc.reload(); } catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
    return { ok: true, 从: String(停在).slice(0, 70) };
  });

  guards.handleMain('desktop:doubaoTrusted', async (event, opt) => {
    const wc = webGuest();
    if (!wc) return { ok: false, error: NO_GUEST };
    const text = String((opt && opt.text) || '');
    const did = [];
    try {
      try { wc.focus(); } catch (e) { void e; }
      if (text) {
        clipboard.writeText(text);
        wc.paste();
        did.push('粘贴' + text.length + '字');
        await new Promise((r) => setTimeout(r, 140));
      }
      if (!opt || opt.enter !== false) {
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
        did.push('真回车');
      }
      return { ok: true, did: did.join('+') || '什么都没做' };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err), did: did.join('+') };
    }
  });

  return {
    NO_GUEST,
    webGuest,
    accountGuest,
    accountGuestDiag
  };
}

module.exports = { createGuestCdpService };
