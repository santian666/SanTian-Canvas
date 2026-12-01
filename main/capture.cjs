'use strict';

const CAP_IDLE_MS = 25 * 60000;
const MAX_WS_FRAMES = 120;

function createCaptureService({ guards, getGuestService }) {
  const caps = new Map();

  function capSlot(key, cal) {
    const k = String(key || '');
    let c = caps.get(k);
    if (!c) {
      c = {
        key: k, cal: false, wc: null, reqs: new Map(), onMsg: null, onDead: null, idle: null,
        switched: '', error: '', wantId: '', switches: 0, offBy: '', whyOff: ''
      };
      caps.set(k, c);
    }
    if (cal !== undefined) c.cal = !!cal;
    return c;
  }

  function capHolding(wc) {
    let hit = null;
    caps.forEach((c) => { if (c.wc === wc) hit = c; });
    return hit;
  }

  function endCapture(c) {
    c.offBy = String((new Error()).stack || '').split('\n').slice(1, 4)
      .map((s) => String(s).trim()).join(' ← ');
    if (c.idle) { clearTimeout(c.idle); c.idle = null; }
    if (c.wc && c.onMsg) {
      try { c.wc.debugger.removeListener('message', c.onMsg); } catch (e) { void e; }
      try { if (c.wc.debugger.isAttached()) c.wc.debugger.detach(); } catch (e) { void e; }
    }
    if (c.wc && c.onDead) { try { c.wc.removeListener('destroyed', c.onDead); } catch (e) { void e; } }
    c.wc = null;
    c.onMsg = null;
    c.onDead = null;
    c.reqs = new Map();
  }

  function touchCapture(c) {
    if (c.idle) clearTimeout(c.idle);
    c.idle = setTimeout(() => {
      c.whyOff = '没人来看，自动松开（' + Math.round(CAP_IDLE_MS / 60000) + ' 分钟）';
      endCapture(c);
    }, CAP_IDLE_MS);
  }

  async function startCapture(c, wc) {
    if (!wc) return null;
    try {
      wc.debugger.attach('1.3');
    } catch (err) {
      c.error = '接管调试协议失败：' + ((err && err.message) || err);
      return null;
    }
    c.error = '';
    c.whyOff = '';
    c.offBy = '';
    c.wc = wc;
    c.reqs = new Map();
    let wsSeq = 0;
    const wsKeys = [];
    c.onMsg = function (event, method, params) {
      if (method === 'Network.requestWillBeSent') {
        const r = params.request;
        if (r.method === 'GET') {
          if (/\.(?:js|css|png|jpe?g|webp|gif|svg|woff2?|ttf|ico)(\?|$)/i.test(r.url)) return;
          if (!/upload|signed|im\/chain|im\/message|im\/conversation|samantha|completion|video|play|task|poll|result|alice/i.test(r.url)) return;
        }
        touchCapture(c);
        c.reqs.set(params.requestId, {
          id: params.requestId, url: r.url, method: r.method, type: params.type,
          t: Date.now(),
          headers: r.headers, postData: r.postData ? String(r.postData).slice(0, 12000) : ''
        });
      } else if (method === 'Network.responseReceived') {
        const rec = c.reqs.get(params.requestId);
        if (rec) { rec.status = params.response.status; rec.mimeType = params.response.mimeType; }
      } else if (method === 'Network.webSocketFrameReceived') {
        const resp = params && params.response;
        if (!resp || typeof resp.payloadData !== 'string') return;
        let text = '';
        try {
          if (resp.opcode === 2) {
            text = Buffer.from(resp.payloadData, 'base64').toString('utf8');
          } else {
            text = resp.payloadData;
          }
        } catch (e) {
          text = '';
        }
        if (!text || !/https?:\/\/|你的视频生成好了|视频已生成|视频生成完成|conversation_?id|mime_type=video|play_url|video_url/i.test(text)) return;
        touchCapture(c);
        const id = 'ws-' + (++wsSeq);
        wsKeys.push(id);
        while (wsKeys.length > MAX_WS_FRAMES) {
          const oldKey = wsKeys.shift();
          c.reqs.delete(oldKey);
        }
        c.reqs.set(id, {
          id, url: 'ws://push', method: 'WS', type: 'WebSocket',
          t: Date.now(), postData: '', body: text.slice(0, 120000)
        });
      }
    };
    wc.debugger.on('message', c.onMsg);
    c.onDead = function () {
      if (!c.cal || c.switches >= 3) { endCapture(c); return; }
      const 已抓 = c.reqs;
      c.switches++;
      endCapture(c);
      c.reqs = 已抓;
      const gs = getGuestService();
      const nw = gs.accountGuest(c.key);
      if (!nw) { c.offBy = '那一扇页被销毁了，且这一家没有别的活页可换（第 ' + c.switches + ' 次）'; return; }
      startCapture(c, nw).then((ok) => {
        if (ok) c.switched = '第 ' + c.switches + ' 次换扇';
      });
    };
    wc.once('destroyed', c.onDead);
    try {
      await wc.debugger.sendCommand('Network.enable', { maxTotalBufferSize: 20000000 });
    } catch (err) {
      c.error = '打开 Network 事件失败：' + ((err && err.message) || err);
      endCapture(c);
      return null;
    }
    touchCapture(c);
    return wc;
  }

  async function ensureCapture(c) {
    const gs = getGuestService();
    const wc = c.cal ? gs.accountGuest(c.key) : gs.webGuest();
    c.wantId = c.cal ? c.key : '';
    if (!wc) { if (c.wc) endCapture(c); return null; }
    if (c.wc === wc && !c.wc.isDestroyed()) { touchCapture(c); return c.wc; }
    const old = c.wc ? (c.wc.getURL && c.wc.getURL()) || '' : '';
    endCapture(c);
    const ok = await startCapture(c, wc);
    if (ok) c.switched = old ? '从 ' + String(old).slice(0, 60) + ' 换到这一扇' : '';
    return ok;
  }

  async function grabBodies(wc, list) {
    for (const rec of list) {
      if (rec.body !== undefined) continue;
      if (!/json|text|event-stream/i.test(rec.mimeType || '')) continue;
      try {
        const r = await wc.debugger.sendCommand('Network.getResponseBody', { requestId: rec.id });
        const raw = r.base64Encoded
          ? (() => {
              try { return Buffer.from(String(r.body || ''), 'base64').toString('utf8'); }
              catch (e) { return String(r.body || ''); }
            })()
          : String(r.body || '');
        rec.body = raw.slice(0, 200000);
        rec.bodyTruncated = raw.length >= 200000;
      } catch (e) { void e; }
    }
  }

  guards.handleMain('desktop:captureStart', async (event, id, cal) => {
    const gs = getGuestService();
    const c = capSlot(id, cal);
    c.switches = 0;
    const wc = await ensureCapture(c);
    if (!wc) {
      return {
        error: c.error || (c.cal
          ? '这一张卡的页面还没挂出来（' + gs.accountGuestDiag(c.key) + '）：先点一下这张卡等页面出来（那颗写着「收纳」就是还没挂）'
          : gs.NO_GUEST)
      };
    }
    let 停在 = ''; try { 停在 = wc.getURL() || ''; } catch (e) { void e; }
    return { ok: true, 换页: c.switched || '', 停在, 有扇: true, 一格: c.key || '（钉着的那一扇）' };
  });

  guards.handleMain('desktop:capturePeek', async (event, id) => {
    const c = capSlot(id);
    const wc = await ensureCapture(c);
    if (!wc) return { error: '没在抓取' + (c.error ? '：' + c.error : '') };
    const list = Array.from(c.reqs.values());
    await grabBodies(wc, list);
    const sw = c.switched; c.switched = '';
    return { requests: list, 换页: sw || '', 一格: c.key || '（钉着的那一扇）' };
  });

  guards.handleMain('desktop:captureStop', async (event, id) => {
    const c = capSlot(id);
    const list = Array.from(c.reqs.values());
    const wc = c.wc;
    let 停在 = '';
    try { 停在 = (wc && !wc.isDestroyed() && wc.getURL()) || ''; } catch (e) { void e; }
    if (wc && !wc.isDestroyed()) await grabBodies(wc, list);
    const 诊断 = {
      有这一扇: !!(wc && !wc.isDestroyed()),
      停在,
      记了几条: list.length,
      中途放掉的调用处: String(c.offBy || ''),
      换扇次数: c.switches || 0,
      怎么断的: c.whyOff || (wc ? (wc.isDestroyed() ? '那一扇页被销毁了（页面换了/重新挂了）' : '还活着')
        : (c.offBy ? '挂上过，但中途被放掉了（看「中途放掉的调用处」那一栏）' : '压根没挂上'))
    };
    endCapture(c);
    return {
      requests: list,
      有扇: 诊断.有这一扇,
      停在: 诊断.停在,
      断因: 诊断.怎么断的,
      中途放掉的调用处: 诊断.中途放掉的调用处,
      换扇次数: 诊断.换扇次数,
      一格: c.key || '（钉着的那一扇）'
    };
  });

  return { capHolding };
}

module.exports = { createCaptureService };
