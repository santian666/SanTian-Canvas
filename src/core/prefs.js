((AC) => {
  'use strict';

  /* ------------------------------------------------------------------
     跨工程的全局偏好：存在本机 localStorage，不写进工程文件（跟 ac.view.zoomBase 一个待遇）。
     用户 2026-10-19 在「设置」里要的两样（那一屏现在叫「默认设置」和「提示音」）：
       · 默认生成渠道 —— 新建节点卡片时，面板上那颗渠道下拉落在哪一边（默认豆包生成）。
       · 提示音 —— 图 / 视频回到卡片上响一声；音效是 WebAudio 现场合成的，软件里不带音频文件。
     渠道这颗只管"新建"的卡片：每张卡自己选过哪一边记在 node.gen.chan 上，回旧工程不会被这里改掉。
     ------------------------------------------------------------------ */

  const CHAN_KEY = 'ac.gen.chan', SOUND_KEY = 'ac.gen.sound', CONFIRM_KEY = 'ac.gen.confirm';
  const CHAN_LABEL = { doubao: '豆包生成', api: 'API生成', muse: 'Muse生成' };
  /* 提示音默认「无音效」（用户 2026-10-19 改的：软件整天开着，先不替我决定它会不会突然响） */
  const CHAN_DEF = 'doubao', SOUND_DEF = 'none';
  /* 豆包生成视频时那句「确认生成」（要消耗额度的那一颗）谁去点：
     默认手动（用户 2026-10-20：他要能自己拦一下这一下消耗），设置里那颗开关打开才自动点。 */
  const CONFIRM_DEF = false;

  /** 一行 = 一个音：[频率 Hz, 几秒后起, 响多久, 最响多少, 波形]
      频率挑的是 C5 / A4 / A3 / G4 这些整数音，几个音叠起来像"敲"而不像"蜂鸣"。
      峰值 = 满音量的比例，最高那颗定在 **0.30**（用户 2026-10-21：「把提示音默认音量调到满音量的 30%」，
      原先压在 0.14~0.20 那一档是他提上来的）。每一档里陪衬的那颗（泛音/低八度）按原来的比例跟着抬，
      所以五条音的"长相"没变，只是整体响了一截。再要改大小就动这一列的数，别在 tone() 里再乘一层。 */
  const SOUNDS = [
    { id: 'ding', label: '叮（清脆一声）', notes: [[1046.5, 0, 0.5, 0.26], [2093, 0, 0.3, 0.08]] },
    { id: 'duo', label: '双音（叮‑咚）', notes: [[880, 0, 0.22, 0.24], [587.33, 0.15, 0.42, 0.27]] },
    { id: 'up3', label: '三连上行（叮叮叮）', notes: [[523.25, 0, 0.16, 0.22], [659.25, 0.12, 0.16, 0.22], [783.99, 0.24, 0.36, 0.26]] },
    { id: 'dong', label: '咚（低沉一声）', notes: [[196, 0, 0.55, 0.30], [392, 0, 0.28, 0.08]] },
    { id: 'tap', label: '轻点（短促一下）', notes: [[660, 0, 0.09, 0.21, 'triangle']] },
    { id: 'none', label: '无音效', notes: [] }
  ];

  const soundOf = (id) => SOUNDS.filter((s) => s.id === id)[0] || null;

  function readStr(key, ok, def) {
    let v = def;
    try {
      const raw = localStorage.getItem(key);
      if (raw !== null && ok(raw)) v = raw;
    } catch (e) { void e; }
    return v;
  }
  const write = (key, v) => { try { localStorage.setItem(key, v); } catch (e) { void e; } };

  let chan = readStr(CHAN_KEY, (v) => !!CHAN_LABEL[v], CHAN_DEF);
  let soundId = readStr(SOUND_KEY, (v) => !!soundOf(v), SOUND_DEF);
  /* 只认 '1'：读不到 / 存的是别的东西一律按手动（默认那档） */
  let autoConfirm = (function () {
    try { return localStorage.getItem(CONFIRM_KEY) === '1'; } catch (e) { return CONFIRM_DEF; }
  })();

  /* ---------------- 音效 ---------------- */

  let ctx = null, played = 0, lastPlayed = '';

  /** 第一次用才建 AudioContext（浏览器不让没交互过的页面出声）。被 autoplay 挡成 suspended
      就先 resume()：这一趟用户必然点过发送，点过之后浏览器就认这套交互了。 */
  function audioCtx() {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    if (!ctx) { try { ctx = new Ctor(); } catch (e) { return null; } }
    if (ctx.state === 'suspended' && ctx.resume) { Promise.resolve(ctx.resume()).catch(() => {}); }
    if (ctx.state === 'closed') return null;
    return ctx;
  }

  /** 一个音 = 一个振荡器 + 一条包络：12 毫秒冲到峰值（起音快才像敲在金属上），再 exponential 掉到听不见。
      exponentialRamp 不能写 0，所以目标是 .0001。 */
  function tone(c, f, at, dur, peak, type) {
    const o = c.createOscillator(), g = c.createGain(), t0 = c.currentTime + at;
    o.type = type || 'sine';
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(c.destination);
    o.start(t0); o.stop(t0 + dur + 0.03);
  }

  /** 播一个音效。id 不给就用设置里选中的那条；「无音效」和认不出的 id 一律不出声、也不算播过 */
  function play(id) {
    const s = soundOf(id == null ? soundId : id);
    lastPlayed = '';
    if (!s || !s.notes.length) return false;
    const c = audioCtx();
    if (!c) return false;
    try { s.notes.forEach((n) => tone(c, n[0], n[1], n[2], n[3], n[4])); } catch (e) { return false; }
    played++; lastPlayed = s.id;
    return true;
  }

  /** 生成完成时各条链路喊一声（genPanel 的 done / 文本那条分支） */
  AC.chime = () => play(null);

  /* ---------------- 对外 ---------------- */

  const setChan = (v) => { chan = CHAN_LABEL[v] ? v : CHAN_DEF; write(CHAN_KEY, chan); return chan; };

  function channelForProvider(provider) {
    const p = String(provider || '').trim().toLowerCase();
    if (!p) return null;
    if (CHAN_LABEL[p]) return p;
    if (AC.Channels && typeof AC.Channels.list === 'function') {
      const list = AC.Channels.list();
      for (let i = 0; i < list.length; i++) {
        if (list[i] && list[i].provider === p && CHAN_LABEL[list[i].id]) return list[i].id;
      }
    }
    if ((AC.ai && AC.ai.PROVIDERS && AC.ai.PROVIDERS[p] && !AC.ai.PROVIDERS[p].web) || p === 'ark' || p === 'openai') {
      return 'api';
    }
    return null;
  }

  function syncChanFromAccount(acc) {
    if (!acc) return null;
    const next = channelForProvider(acc.provider);
    if (!next) return null;
    return setChan(next);
  }

  const hasSavedChan = () => {
    try { return localStorage.getItem(CHAN_KEY) !== null; } catch (e) { return false; }
  };

  AC.Prefs = {
    CHAN_LABEL, SOUNDS,

    chan: () => chan,
    chanLabel: () => CHAN_LABEL[chan],
    setChan,
    channelForProvider,
    syncChanFromAccount,
    hasSavedChan,

    sound: () => soundId,
    soundLabel: () => (soundOf(soundId) || SOUNDS[SOUNDS.length - 1]).label,
    /** 只认表里有的 id（下拉里读出什么就存什么，脏值退回默认那条） */
    setSound: (v) => { soundId = soundOf(v) ? v : SOUND_DEF; write(SOUND_KEY, soundId); return soundId; },

    /** 豆包生成视频时那句「确认生成」自动点不点（默认 false = 手动，他自己点） */
    autoConfirm: () => autoConfirm,
    confirmLabel: () => (autoConfirm ? '自动发送' : '手动发送'),
    setAutoConfirm: (v) => { autoConfirm = !!v; write(CONFIRM_KEY, autoConfirm ? '1' : '0'); return autoConfirm; },

    play,
    /** 自测用：响过几次 + 最后一次是哪个音效（没响时 lastPlayed 是空串） */
    debug: () => ({ chan, sound: soundId, played, lastPlayed, autoConfirm })
  };

})(window.AC = window.AC || {});
