(function (AC) {
  'use strict';

  var MENTION_STOP = '\\s\\]【@，。、；：！？》」』】）】"\'()（）\\[';
  var MENTION_RE = new RegExp('(^|[^\\w.@])@\\[?([^' + MENTION_STOP + ']+)', 'g');
  var NAME_RE = /@\[([^\]\n]*)\]/g;
  var SHOT_RE = /(\d+)\s*[-–—]\s*\d+(?:\.\d+)?\s*(?:秒|[sS])/;
  var REF_WORD = { image: '参考图', video: '参考视频', text: '参考文本' };
  var MARK_RE = /【参考(?:图|视频|文本)\d+】/g;
  var MENTION_MAX = 60;
  var MENTION_CATS = [
    { k: 'image', label: '图片', icon: 'image', one: '图片' },
    { k: 'video', label: '视频', icon: 'video', one: '视频' },
    { k: 'text', label: '文本', icon: 'note', one: '写过字的文本' }
  ];
  var MENTION_END = /[\s\]，。、；：！？》」』】）】"'()（）[]/;

  var _refCardsFn = null;

  function setRefCards(fn) {
    _refCardsFn = fn;
  }

  function eachMention(text, fn) {
    var s = String(text || ''), m;
    MENTION_RE.lastIndex = 0;
    while ((m = MENTION_RE.exec(s))) {
      fn(m[2], m);
      MENTION_RE.lastIndex = m.index + Math.max(1, m[0].length - 1);
    }
  }

  function matchMentions(app, text, exceptId) {
    var names = [], seen = Object.create(null);
    eachMention(text, function (nm) { if (!seen[nm]) { seen[nm] = 1; names.push(nm); } });
    var hit = [], miss = [];
    names.forEach(function (nm) {
      var n = app.doc.nodes.filter(function (x) {
        return x.type === 'image' && x.name === nm && x.src && !x.hidden && !x.locked && x.id !== exceptId;
      })[0];
      if (n) hit.push(n.id); else miss.push(nm);
    });
    return { hit: hit, miss: miss, names: names };
  }

  function nameFromPrompt(text, skip) {
    var s = String(text || '');
    NAME_RE.lastIndex = 0;
    var m;
    while ((m = NAME_RE.exec(s))) {
      var v = m[1].trim();
      if (v && !(skip && skip[v])) return v;
    }
    return '';
  }

  function bracketNames(text) {
    var s = String(text || ''), out = [], m, seen = {};
    NAME_RE.lastIndex = 0;
    while ((m = NAME_RE.exec(s))) {
      var v = m[1].trim();
      if (v && !seen[v]) { seen[v] = 1; out.push(v); }
    }
    return out;
  }

  function shotNameFromPrompt(text) {
    var m = SHOT_RE.exec(String(text || ''));
    if (!m) return '';
    var n = parseInt(m[1], 10);
    return n > 0 ? '画面' + n : '';
  }

  function refMarkMap(app, node, refCardsFn) {
    var getter = refCardsFn || _refCardsFn;
    var cards = getter ? getter(app, node) : [];
    var nums = { image: 0, video: 0, text: 0 }, out = Object.create(null);
    cards.forEach(function (rec) {
      var n = app.doc.byId(rec.id);
      if (!n) return;
      nums[n.type] = (nums[n.type] || 0) + 1;
      out[n.name] = {
        id: n.id, name: n.name, type: n.type, edge: rec.edge || '', via: rec.via || '',
        num: nums[n.type], text: '【' + (REF_WORD[n.type] || REF_WORD.image) + nums[n.type] + '】'
      };
    });
    return out;
  }

  function stripMention(text, name) {
    var s = String(text || ''), nm = String(name == null ? '' : name);
    if (!nm) return s;
    var esc = nm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return s.replace(new RegExp('@(?:\\[' + esc + '\\]|' + esc + '(?=[' + MENTION_STOP + ']|$))' +
      '(?:【参考(?:图|视频|文本)\\d+】)?', 'g'), '');
  }

  function renumberMarks(text, marks) {
    var s = String(text || '').replace(MARK_RE, '');
    var out = '', last = 0, m, marked = Object.create(null);
    MENTION_RE.lastIndex = 0;
    while ((m = MENTION_RE.exec(s))) {
      MENTION_RE.lastIndex = m.index + Math.max(1, m[0].length - 1);
      var mk = marks[m[2]];
      if (!mk || !mk.text || marked[m[2]]) continue;
      marked[m[2]] = 1;
      var at = m.index + m[0].length;
      if (s.charAt(at) === ']') at++;
      out += s.slice(last, at) + mk.text;
      last = at;
    }
    return out + s.slice(last);
  }

  function matchEnable(app, node, text, apply, refCardsFn) {
    var r = matchMentions(app, text, node.id);
    node.matchOn = !!r.hit.length;
    var wired = 0;
    r.hit.forEach(function (id) {
      var linked = app.doc.edges.some(function (ed) {
        return (ed.from === id && ed.to === node.id) || (ed.from === node.id && ed.to === id);
      });
      if (linked) return;
      app.doc.addEdge(app.doc.makeEdge(id, node.id, { via: 'match' }));
      wired++;
    });
    node.refs = [];
    if (node.matchOn) apply(renumberMarks(text, refMarkMap(app, node, refCardsFn)));
    return { hit: r.hit, miss: r.miss, names: r.names, wired: wired };
  }

  function mapPos(old, t, pos) {
    var n = Math.min(old.length, t.length), p = 0;
    while (p < n && old.charAt(p) === t.charAt(p)) p++;
    if (pos <= p) return pos;
    var s = 0;
    while (s < n - p && old.charAt(old.length - 1 - s) === t.charAt(t.length - 1 - s)) s++;
    if (pos >= old.length - s) return pos + (t.length - old.length);
    return p;
  }

  function mentionHit(n, q) {
    if (!q) return true;
    var hay = String(n.name || '') + (n.type === 'text' ? String(n.text || '') : '');
    return hay.replace(/\s+/g, '').indexOf(q) >= 0;
  }

  function attach(GenPanel, deps) {
    var refAddr = deps.refAddr;
    var app_touch = deps.app_touch;

    GenPanel.prototype.canMention = function () {
      var n = this.node();
      return !!(n && (n.type === 'image' || n.type === 'video'));
    };

    GenPanel.prototype.mentionSources = function () {
      var node = this.node(), out = { image: [], video: [], text: [] };
      if (!node) return out;
      this.app.doc.nodes.forEach(function (n) {
        if (n.id === node.id || n.hidden || n.locked) return;
        if (n.type === 'image' && n.src) out.image.push(n);
        else if (n.type === 'video' && n.src) out.video.push(n);
        else if (n.type === 'text' && String(n.text || '').trim()) out.text.push(n);
      });
      return out;
    };

    GenPanel.prototype.caretPoint = function (pos) {
      var ta = this.input, cs = getComputedStyle(ta);
      var d = document.createElement('div');
      d.style.cssText = 'position:fixed;left:-9999px;top:0;visibility:hidden;white-space:pre-wrap;' +
        'word-break:break-word;width:' + ta.clientWidth + 'px;font-family:' + cs.fontFamily +
        ';font-size:' + cs.fontSize + ';line-height:' + cs.lineHeight +
        ';letter-spacing:' + cs.letterSpacing + ';font-weight:' + cs.fontWeight;
      d.textContent = ta.value.slice(0, pos);
      var s = document.createElement('span');
      s.textContent = '\u200b';
      d.appendChild(s);
      document.body.appendChild(d);
      var dr = d.getBoundingClientRect(), r = s.getBoundingClientRect();
      var lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.6;
      d.remove();
      return {
        x: r.left - dr.left,
        top: r.top - dr.top - ta.scrollTop,
        bottom: r.top - dr.top - ta.scrollTop + (r.height || lh)
      };
    };

    GenPanel.prototype.openMention = function (at) {
      var self = this, ta = this.input;
      if (!this.canMention() || at < 0 || String(ta.value).charAt(at) !== '@') return;
      this.closeMention();
      if (this.pop) { this.pop.remove(); this.pop = null; }
      var pop = document.createElement('div');
      pop.className = 'gp-mpop';
      var box = document.createElement('div');
      box.className = 'mp-search';
      box.innerHTML = AC.iconSvg('search');
      var sIn = document.createElement('input');
      sIn.type = 'text';
      sIn.placeholder = '搜索当前画布素材';
      sIn.addEventListener('input', function () { self.paintMentionSub(); });
      sIn.addEventListener('keydown', function (e) {
        e.stopPropagation();
        if (e.key === 'Escape') { self.closeMention(); ta.focus(); }
      });
      box.appendChild(sIn);
      pop.appendChild(box);
      var cap = document.createElement('div');
      cap.className = 'mp-cap';
      cap.textContent = '素材引用';
      pop.appendChild(cap);
      var cats = MENTION_CATS.map(function (c) {
        var r = document.createElement('div');
        r.className = 'mp-cat';
        r.innerHTML = AC.iconSvg(c.icon) + '<span class="lb">' + c.label + '</span><em></em>';
        r.addEventListener('mouseenter', function () { self.mentionCat(c.k); });
        r.addEventListener('click', function () { self.mentionCat(c.k); });
        pop.appendChild(r);
        return { k: c.k, el: r, one: c.one };
      });
      var sub = document.createElement('div');
      sub.className = 'mp-sub';
      pop.appendChild(sub);
      this._mt = { at: at, typed: '', cat: '', cats: cats, pop: pop, sub: sub, search: sIn };
      this.el.parentNode.appendChild(pop);
      this.pop = pop;
      this.placeMention();
      this.mentionCat('image');
      this.armClose(pop);
    };

    GenPanel.prototype.placeMention = function () {
      var m = this._mt;
      if (!m) return;
      var ta = this.input, pop = m.pop, host = this.el.parentNode;
      var pt = this.caretPoint(m.at);
      var tr = ta.getBoundingClientRect(), hr = host.getBoundingClientRect();
      var pw = pop.offsetWidth || 250, ph = pop.offsetHeight || 250, sw = 262, gap = 8;
      var W = window.innerWidth, H = window.innerHeight;
      var x = tr.left + pt.x;
      if (x + pw + gap + sw > W - 8) x = W - 8 - pw - gap - sw;
      if (x < 8) {
        x = Math.min(Math.max(x, 8), W - 8 - pw);
        m.sub.classList.add('flip');
        x = Math.max(x, 8 + gap + sw);
      } else m.sub.classList.remove('flip');
      pop.style.left = Math.round(x - hr.left) + 'px';
      var y = tr.top + pt.bottom + 6;
      if (y + ph > H - 8) y = Math.max(8, tr.top + pt.top - ph - 6);
      pop.style.top = Math.round(y - hr.top) + 'px';
    };

    GenPanel.prototype.mentionCat = function (kind) {
      var m = this._mt;
      if (!m) return;
      m.cat = kind;
      m.cats.forEach(function (c) { c.el.classList.toggle('on', c.k === kind); });
      this.paintMentionSub();
    };

    GenPanel.prototype.paintMentionSub = function () {
      var m = this._mt, self = this;
      if (!m) return;
      var q = String(m.search.value || '').replace(/\s+/g, '');
      var all = this.mentionSources(), hit = {};
      MENTION_CATS.forEach(function (c) {
        hit[c.k] = (all[c.k] || []).filter(function (n) { return mentionHit(n, q); });
      });
      m.cats.forEach(function (c) { c.el.classList.toggle('dis', !hit[c.k].length); });
      var list = hit[m.cat] || [];
      m.sub.innerHTML = '';
      if (!list.length) {
        var none = document.createElement('div');
        none.className = 'mp-none';
        var one = (m.cats.filter(function (c) { return c.k === m.cat; })[0] || { one: '素材' }).one;
        none.textContent = (q ? '没有名字带「' + m.search.value + '」的' : '画布上还没有') + one;
        m.sub.appendChild(none);
        return;
      }
      list.slice(0, MENTION_MAX).forEach(function (n) { m.sub.appendChild(self.mentionItem(n)); });
      if (list.length > MENTION_MAX) {
        var more = document.createElement('div');
        more.className = 'mp-none';
        more.textContent = '这里先列 ' + MENTION_MAX + ' 张，还有 ' + (list.length - MENTION_MAX) +
          ' 张：输入名字筛一下';
        m.sub.appendChild(more);
      }
    };

    GenPanel.prototype.mentionItem = function (n) {
      var self = this;
      var row = document.createElement('div');
      row.className = 'mp-it';
      var th = document.createElement('div');
      th.className = 'mp-th';
      if (n.type === 'text') {
        th.innerHTML = AC.iconSvg('txref');
        th.title = String(n.text || '').trim();
      } else {
        var isVid = n.type === 'video';
        var el = document.createElement(isVid ? 'video' : 'img');
        if (isVid) {
          el.muted = true; el.playsInline = true; el.preload = 'metadata';
          el.addEventListener('loadedmetadata', function () {
            try { el.currentTime = 0.1; } catch (e) { void e; }
          });
        } else el.alt = '';
        var addr = refAddr(n);
        if (addr) el.src = addr;
        th.appendChild(el);
      }
      var nm = document.createElement('span');
      nm.className = 'mp-nm';
      nm.textContent = n.name;
      nm.title = n.name;
      row.appendChild(th);
      row.appendChild(nm);
      row.addEventListener('click', function () { self.pickMention(n); });
      return row;
    };

    GenPanel.prototype.pickMention = function (n) {
      var app = this.app, m = this._mt, ta = this.input;
      var node = this.node();
      if (!node || !m) return;
      var v = ta.value, span = '@' + m.typed;
      var from = v.slice(m.at, m.at + span.length) === span ? m.at : ta.selectionStart;
      var to = from === m.at ? m.at + span.length : from;
      var ins = '@[' + n.name + ']';
      app.history.push();
      ta.setRangeText(ins, from, to, 'end');
      if (!node.refMentions) node.refMentions = [];
      if (node.refMentions.indexOf(n.name) < 0) node.refMentions.push(n.name);
      var ed = app.doc.edges.filter(function (e2) { return e2.from === n.id && e2.to === node.id; })[0];
      if (!ed) app.doc.addEdge(app.doc.makeEdge(n.id, node.id, { via: 'at' }));
      else if (ed.via !== 'at') ed.via = 'at';
      this.paintCount();
      this.syncPrompt();
      this.renumberMarks();
      var cp = ta.value.indexOf(ins, from);
      cp = cp < 0 ? ta.selectionStart : cp + ins.length;
      var mk = /^【参考(?:图|视频|文本)\d+】/.exec(ta.value.slice(cp));
      ta.setSelectionRange(cp + (mk ? mk[0].length : 0), cp + (mk ? mk[0].length : 0));
      this.paintRefs();
      this.paintHeight();
      app.renderer.invalidate();
      app_touch(app);
      this.closeMention();
      ta.focus();
      if (matchMentions(app, ta.value, node.id).hit.indexOf(n.id) < 0) {
        app.ui.toast('「' + n.name + '」已经连过来当参考图了，但这个名字里有 @ 认不出的符号' +
          '（空格、括号、中文标点），提示词里标不出【参考图N】：把名字改短一点再 @ 一次', 1);
      }
    };

    GenPanel.prototype.trackMention = function () {
      var m = this._mt, ta = this.input;
      if (!m) return;
      var caret = ta.selectionStart, typed = ta.value.slice(m.at + 1, caret);
      if (!this.pop || caret < m.at || ta.value.charAt(m.at) !== '@' || MENTION_END.test(typed)) {
        this.closeMention();
        return;
      }
      m.typed = typed;
      m.search.value = typed;
      this.paintMentionSub();
    };

    GenPanel.prototype.closeMention = function () {
      var m = this._mt;
      if (!m) return;
      this._mt = null;
      this._mtArm = false;
      if (m.pop && m.pop.parentNode) m.pop.remove();
      if (this.pop === m.pop) this.pop = null;
    };
  }

  AC.GenMention = {
    MENTION_STOP: MENTION_STOP,
    MENTION_RE: MENTION_RE,
    NAME_RE: NAME_RE,
    SHOT_RE: SHOT_RE,
    REF_WORD: REF_WORD,
    MARK_RE: MARK_RE,
    MENTION_MAX: MENTION_MAX,
    MENTION_CATS: MENTION_CATS,
    MENTION_END: MENTION_END,
    setRefCards: setRefCards,
    eachMention: eachMention,
    matchMentions: matchMentions,
    nameFromPrompt: nameFromPrompt,
    bracketNames: bracketNames,
    shotNameFromPrompt: shotNameFromPrompt,
    refMarkMap: refMarkMap,
    stripMention: stripMention,
    matchEnable: matchEnable,
    renumberMarks: renumberMarks,
    mapPos: mapPos,
    mentionHit: mentionHit,
    attach: attach
  };
})(window.AC = window.AC || {});
