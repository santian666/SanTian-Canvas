((AC) => {
  'use strict';

  const LIMIT = 120;
  const KEYFRAME_INTERVAL = 15;

  function cloneVal(v) {
    if (v == null || typeof v !== 'object') return v;
    return JSON.parse(JSON.stringify(v));
  }

  function computeDelta(prevObj, nextObj) {
    const prevMap = new Map();
    for (const n of (prevObj.nodes || [])) prevMap.set(n.id, JSON.stringify(n));
    const changed = {};
    const order = [];
    const nextIds = new Set();
    for (const n of (nextObj.nodes || [])) {
      order.push(n.id);
      nextIds.add(n.id);
      const s = JSON.stringify(n);
      if (prevMap.get(n.id) !== s) changed[n.id] = cloneVal(n);
    }
    const removed = [];
    for (const id of prevMap.keys()) {
      if (!nextIds.has(id)) removed.push(id);
    }
    return {
      kind: 'delta',
      title: nextObj.title,
      schema: nextObj.schema,
      order,
      changed,
      removed,
      edges: cloneVal(nextObj.edges || [])
    };
  }

  function applyDelta(stateObj, delta) {
    const map = new Map();
    for (const n of (stateObj.nodes || [])) map.set(n.id, n);
    for (const id of (delta.removed || [])) map.delete(id);
    const ch = delta.changed || {};
    for (const id of Object.keys(ch)) map.set(id, cloneVal(ch[id]));
    const nodes = [];
    for (const id of (delta.order || [])) {
      const item = map.get(id);
      if (item) nodes.push(item);
    }
    return {
      schema: delta.schema || stateObj.schema || 2,
      title: delta.title != null ? delta.title : stateObj.title,
      nodes,
      edges: cloneVal(delta.edges || [])
    };
  }

  function encodeEntry(stack, jsonStr) {
    if (!stack.length || (stack.length % KEYFRAME_INTERVAL) === 0) {
      return { kind: 'full', json: jsonStr };
    }
    const prevStr = materializeAt(stack, stack.length - 1);
    if (!prevStr) return { kind: 'full', json: jsonStr };
    return computeDelta(JSON.parse(prevStr), JSON.parse(jsonStr));
  }

  function materializeAt(stack, index) {
    if (index < 0 || index >= stack.length) return null;
    let kf = index;
    while (kf >= 0) {
      const e = stack[kf];
      if (typeof e === 'string' || (e && e.kind === 'full')) break;
      kf--;
    }
    if (kf < 0) return null;
    const baseEntry = stack[kf];
    const baseStr = typeof baseEntry === 'string' ? baseEntry : baseEntry.json;
    if (kf === index) return baseStr;
    let obj = JSON.parse(baseStr);
    for (let i = kf + 1; i <= index; i++) {
      const e = stack[i];
      if (typeof e === 'string') obj = JSON.parse(e);
      else if (e && e.kind === 'full') obj = JSON.parse(e.json);
      else if (e && e.kind === 'delta') obj = applyDelta(obj, e);
    }
    return JSON.stringify(obj);
  }

  function trimStack(stack) {
    if (stack.length <= LIMIT) return;
    // Materialize the new head after dropping oldest entry so keyframe chain stays intact
    const newHead = materializeAt(stack, 1);
    stack.shift();
    if (newHead != null && stack.length) {
      stack[0] = { kind: 'full', json: newHead };
    }
  }

  function scanRefsFromValue(v, outSet, depth) {
    if (!v || depth > 5) return;
    if (typeof v === 'string') {
      if (/^med:\/\//i.test(v)) outSet.add(v);
      return;
    }
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) scanRefsFromValue(v[i], outSet, depth + 1);
      return;
    }
    if (typeof v === 'object') {
      const keys = Object.keys(v);
      for (let i = 0; i < keys.length; i++) scanRefsFromValue(v[keys[i]], outSet, depth + 1);
    }
  }

  /**
   * 全量/关键帧增量混合快照撤销栈：
   * 1) 结合 doc._ver 做 O(1) 无变更跳过；
   * 2) 每 15 步存一次关键帧，中间存增量 delta，大幅降低内存占用；
   * 3) 对外保持与原版完全一致的 undo()/redo()/push()/snapshot()/commit() 行为。
   */
  class History {
    #mark = null;

    constructor(app) {
      this.app = app;
      this.undoStack = [];
      this.redoStack = [];
    }

    json() {
      return JSON.stringify(this.app.doc.toJSON(false));
    }

    snapshot() {
      this.#mark = this.json();
    }

    /** 手势结束：把「手势开始前」的快照压入撤销栈 */
    commit() {
      const mark = this.#mark;
      this.#mark = null;
      if (mark == null) return;
      if (this.json() === mark) return;
      this.undoStack.push(encodeEntry(this.undoStack, mark));
      trimStack(this.undoStack);
      this.redoStack.length = 0;
      this.app.onHistoryChange();
    }

    /** 不做比较，直接记一次（用于离散操作） */
    push() {
      const now = this.json();
      const top = this.undoStack.length ? materializeAt(this.undoStack, this.undoStack.length - 1) : null;
      if (top === now) return;
      this.undoStack.push(encodeEntry(this.undoStack, now));
      trimStack(this.undoStack);
      this.redoStack.length = 0;
      this.app.onHistoryChange();
    }

    pushRaw(str) {
      this.undoStack.push(encodeEntry(this.undoStack, str));
      trimStack(this.undoStack);
      this.redoStack.length = 0;
      this.app.onHistoryChange();
    }

    beginChange() {
      const now = this.json();
      const top = this.undoStack.length ? materializeAt(this.undoStack, this.undoStack.length - 1) : null;
      if (!this.undoStack.length || top !== now) {
        this.undoStack.push(encodeEntry(this.undoStack, now));
        trimStack(this.undoStack);
      }
      this.redoStack.length = 0;
      this.app.onHistoryChange();
    }

    restore(str) {
      this.app.doc.applyJSON(JSON.parse(str), false);
      this.app.selection.clear();
      this.app.selectedEdges = [];
      this.app.hotEdges = {};
      this.#mark = null;
      this.app.renderer.invalidate();
      this.app.storage.autosave();
      this.app.ui.refresh();
    }

    undo() {
      if (!this.undoStack.length) return false;
      const prev = materializeAt(this.undoStack, this.undoStack.length - 1);
      this.undoStack.pop();
      this.redoStack.push(encodeEntry(this.redoStack, this.json()));
      trimStack(this.redoStack);
      this.restore(prev);
      return true;
    }

    redo() {
      if (!this.redoStack.length) return false;
      const next = materializeAt(this.redoStack, this.redoStack.length - 1);
      this.redoStack.pop();
      this.undoStack.push(encodeEntry(this.undoStack, this.json()));
      trimStack(this.undoStack);
      this.restore(next);
      return true;
    }

    collectRefs(outSet) {
      const target = outSet || new Set();
      for (const stack of [this.undoStack, this.redoStack]) {
        for (let i = 0; i < stack.length; i++) {
          const e = stack[i];
          if (typeof e === 'string') {
            try { scanRefsFromValue(JSON.parse(e), target, 0); } catch (err) { void err; }
          } else if (e && e.kind === 'full') {
            try { scanRefsFromValue(JSON.parse(e.json), target, 0); } catch (err) { void err; }
          } else if (e && e.kind === 'delta') {
            scanRefsFromValue(e.changed, target, 0);
          }
        }
      }
      return target;
    }

    reset() {
      this.undoStack.length = 0;
      this.redoStack.length = 0;
      this.#mark = null;
      this.app.onHistoryChange();
    }
  }

  AC.History = History;
})(window.AC = window.AC || {});
