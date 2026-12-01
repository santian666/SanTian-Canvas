((AC) => {
  'use strict';

  /* =====================================================================
     配方（T5-B 第一步）：把“这一页上哪一格是什么、什么算这一单的答案”这些**知识**做成数据，
     服务器可以下发新版本；引擎（怎么点、怎么等、怎么下载）仍然在本机。
     目的只有两个：
       ① 豆包/Muse 改版时，改服务器上的配方就生效，不用让用户重装 272 MB 的包；
       ② 别人抄走的是引擎，抄不到**当前这版**的配方。
     ⚠ 拿不到服务器那份、或那份不合法 → 用内置，行为与今天完全一致（这条是硬要求）。
     ⚠ 只接受 known 的键和合法形状，**任何一处不合法就整版丢弃** —— 别让半版配方把链路搞成半坏。
     ===================================================================== */

  const 存键 = 'ac.recipe.v1';
  const 内置 = {
    版本: 1,
    doubao: {
      /* 输入框的候选选择器：按顺序试，第一个找到的就是它（豆包 2026-10-10 标定：div.tiptap.ProseMirror） */
      输入框: ['div.tiptap.ProseMirror', '.ProseMirror', '[contenteditable="true"]'],
      /* 成果判定（2026-11-07 标定）：地址里带这几个词的才算豆包生成产物（参考图/头像是另一条路径） */
      成果命名: ['rc_gen_image', 'gen_image', 'generated'],
      /* 下载回来再量的最后一道像素闸：最长边小于它就不是成果那一档（对话封面 320 方就是这么拦掉的） */
      成果最小边: 480
      /* 发送钮 / 上传钮 的候选选择器**内置留空**：豆包这两颗是"按位置/按内容打分"认出来的，
         配方里给空就等于维持现状；服务器想钉死某一颗时再填（见 发送钮 / 上传钮 的接线）。 */
    },
    /* Muse 那一页（2026-11-08 标定）：写词框 / 发送钮的名字 / 文件框 / 成图类名 / 成果最小边 /
       消息行 / 「正在回复」那句 / 我们和助手两条消息的标签前缀。
       ⚠ 缺省值必须与 museWeb.js 里原来的硬编码一字不差 —— 拿不到服务器那份时行为一点都不能变。 */
    muse: {
      写词框: ['textarea.text-text-primary'],
      发送名: ['发送', '提交', 'Send', 'Submit'],
      成图类名: ['outline-media-protection-border'],
      成果最小边: 300,
      消息行: ['[class*="group/msg"]'],
      回复中: ['正在回复'],
      我方标签: ['用户消息', '你'],
      助手标签: ['助手消息'],
      /* 门牌路径：对话号写在地址里的那一截（/thread/<号>）。只许以 / 开头。 */
      门牌路径: ['/thread/'],
      /* 侧栏那两颗钮的名字：顶栏「聊天」、新建对话那颗「新旁聊」、旁聊那一行的标题 */
      聊天钮名: ['打开聊天', '聊天'],
      新对话钮名: ['新旁聊', '新建对话'],
      旁聊行名: ['旁聊'],
      /* 页面自己那一枚文件框（参考图/参考视频交给它） */
      文件框: ['input[type=file]']
    }
  };

  const 深 = (o) => JSON.parse(JSON.stringify(o));
  let 当前 = 深(内置), 来源 = '内置', 取于 = 0;

  /** 只留认识的键；形状不对返回 null（整版丢弃）。
      选择器一律当 CSS 用，所以长度、类型、条数都要卡：一条坏选择器会让 querySelector 抛异常。 */
  function 洗(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const 版 = Math.floor(+raw.版本 || 0);
    if (!(版 > 0)) return null;
    const 出 = { 版本: 版 };
    const 洗串 = (x, max) => (typeof x === 'string' && x.length > 0 && x.length <= (max || 120));
    const 洗组 = (arr, max) => {
      if (!Array.isArray(arr) || !arr.length || arr.length > 8) return null;
      for (let i = 0; i < arr.length; i++) if (!洗串(arr[i], max)) return null;
      return arr.slice();
    };
    if (raw.doubao && typeof raw.doubao === 'object') {
      const d = {};
      /* 输入框：必须给（没有它等于这份配方不知道往哪儿写字） */
      if (raw.doubao.输入框 !== undefined) {
        const g = 洗组(raw.doubao.输入框);
        if (!g) return null;
        d.输入框 = g;
      }
      /* 发送钮 / 上传钮：可选；给了就用，没给/空着就走现有那套"按位置+按内容打分" */
      if (raw.doubao.发送钮 !== undefined) {
        const g = 洗组(raw.doubao.发送钮);
        if (!g) return null;
        d.发送钮 = g;
      }
      if (raw.doubao.上传钮 !== undefined) {
        const g = 洗组(raw.doubao.上传钮);
        if (!g) return null;
        d.上传钮 = g;
      }
      /* 成果命名：匹配串（不是正则），每条最多 60 字 —— 服务器改这一行就能跟上豆包换命名空间 */
      if (raw.doubao.成果命名 !== undefined) {
        const g = 洗组(raw.doubao.成果命名, 60);
        if (!g) return null;
        d.成果命名 = g;
      }
      /* 成果最小边：像素地板，64~4096；超出这个范围的选择器/整版一样直接丢弃 */
      if (raw.doubao.成果最小边 !== undefined) {
        const n = Math.floor(+raw.doubao.成果最小边);
        if (!(n >= 64 && n <= 4096)) return null;
        d.成果最小边 = n;
      }
      出.doubao = d;
    }
    /* Muse 那一套：组类键逐条卡形状，成果最小边是数字。与豆包同样的规矩 —— 一处不对整版丢弃。 */
    if (raw.muse && typeof raw.muse === 'object') {
      const m = {};
      const muse组 = { 写词框: 120, 发送名: 60, 成图类名: 60, 消息行: 120,
        回复中: 60, 我方标签: 60, 助手标签: 60,
        门牌路径: 60, 聊天钮名: 60, 新对话钮名: 60, 旁聊行名: 60, 文件框: 120 };
      for (const k of Object.keys(muse组)) {
        if (raw.muse[k] === undefined) continue;
        const g = 洗组(raw.muse[k], muse组[k]);
        if (!g) return null;
        m[k] = g;
      }
      if (raw.muse.成果最小边 !== undefined) {
        const n = Math.floor(+raw.muse.成果最小边);
        if (!(n >= 64 && n <= 4096)) return null;
        m.成果最小边 = n;
      }
      /* 门牌路径是要拼进正则和链接的：必须以 / 开头，否则整版丢弃（拼错一个字符等于整条链断） */
      if (m.门牌路径 && String(m.门牌路径[0]).charAt(0) !== '/') return null;
      if (Object.keys(m).length) 出.muse = m;
    }
    /* 一个认识的键都没有 = 这份配方对我们没用，别拿它顶掉内置（豆包、Muse 有一边就行） */
    const 有豆包 = !!(出.doubao && Object.keys(出.doubao).length);
    const 有Muse = !!(出.muse && Object.keys(出.muse).length);
    if (!有豆包 && !有Muse) return null;
    return 出;
  }

  function 合(进, 出) {
    const r = 深(进);
    Object.keys(出 || {}).forEach(function (k) {
      if (k === '版本') { r.版本 = 出.版本; return; }
      if (!r[k] || typeof r[k] !== 'object') r[k] = {};
      Object.keys(出[k] || {}).forEach(function (k2) { r[k][k2] = 出[k][k2]; });
    });
    return r;
  }

  function 存() {
    try { localStorage.setItem(存键, JSON.stringify({ 版本: 当前.版本, 数据: 当前, 取于: 取于 })); } catch (e) { void e; }
  }
  function 读存() {
    try {
      const j = JSON.parse(localStorage.getItem(存键) || 'null');
      if (!j || !j.数据) return;
      const 洗过 = 洗(j.数据);
      if (!洗过) return;
      当前 = 合(内置, 洗过); 来源 = '服务器（上次取的）'; 取于 = +j.取于 || 0;
    } catch (e) { void e; }
  }

  AC.Recipe = {
    /** 服务器发来一版：不合法整版丢弃；不比手上新也丢弃（防止旧包覆写新配置） */
    应用(raw, 谁) {
      const 洗过 = 洗(raw);
      if (!洗过) return { ok: false, 原因: '配方形状不对，整版丢弃' };
      if (来源 !== '内置' && 洗过.版本 <= 当前.版本) return { ok: false, 原因: '版本不比手上新（' + 洗过.版本 + ' ≤ ' + 当前.版本 + '）' };
      当前 = 合(内置, 洗过); 来源 = 谁 || '服务器'; 取于 = Date.now(); 存();
      return { ok: true, 版本: 当前.版本, 来源: 来源 };
    },
    /** 取一样配方；没有就给调用方自己的兜底（调用方必须永远带兜底） */
    选(路径, 兜底) {
      const 段 = String(路径 || '').split('.');
      let v = 当前;
      for (let i = 0; i < 段.length; i++) { if (!v || typeof v !== 'object') { v = null; break; } v = v[段[i]]; }
      return (Array.isArray(v) && v.length) ? v.slice() : (兜底 || []);
    },
    /** 取一个数字配方（比如成果最小边）；没给/不是有限数字就用调用方的兜底 */
    数(路径, 兜底) {
      const 段 = String(路径 || '').split('.');
      let v = 当前;
      for (let i = 0; i < 段.length; i++) { if (!v || typeof v !== 'object') { v = null; break; } v = v[段[i]]; }
      const n = +v;
      return (typeof v === 'number' && isFinite(n)) ? n : 兜底;
    },
    状态() { return { 版本: 当前.版本, 来源: 来源, 取于: 取于, 有服务器那份: 来源 !== '内置' }; },

    /** 启动时问一次主进程（它手里是上次服务器发来的那份）；拿不到就算了，绝不打断启动 */
    拉() {
      try {
        const d = window.desktop;
        if (!d || typeof d.recipe !== 'function') return Promise.resolve(null);
        return Promise.resolve(d.recipe()).then(function (回) {
          if (!回 || !回.数据) return null;
          return AC.Recipe.应用(回.数据, '服务器');
        }, function () { return null; });
      } catch (e) { return Promise.resolve(null); }
    }
  };

  读存();
  AC.Recipe.拉();
})(window.AC = window.AC || {});
