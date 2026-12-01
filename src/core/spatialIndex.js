((AC) => {
  'use strict';

  const CELL = 512;
  const THRESHOLD = 120;

  function geomSig(doc) {
    let sum = 0;
    const nodes = doc.nodes || [];
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      sum += (n.x || 0) * 1.1 + (n.y || 0) * 1.3 + (n.w || 0) * 1.7 + (n.h || 0) * 1.9 + (n.z || 0) * 0.3;
    }
    return `${doc._ver || 0}|${doc._rev || 0}|${nodes.length}|${Math.round(sum * 100)}`;
  }

  function cellKey(cx, cy) {
    return cx + ',' + cy;
  }

  class SpatialIndex {
    constructor() {
      this._sig = '';
      this._grid = new Map();
      this._order = [];
    }

    ensure(doc) {
      const order = doc.hitOrder();
      if (order.length < THRESHOLD) {
        this._order = order;
        return false;
      }
      const sig = geomSig(doc);
      if (sig === this._sig && this._order === order) return true;
      this._sig = sig;
      this._order = order;
      const grid = new Map();
      for (let i = 0; i < order.length; i++) {
        const n = order[i];
        const x0 = Math.floor(n.x / CELL);
        const x1 = Math.floor((n.x + n.w) / CELL);
        const y0 = Math.floor(n.y / CELL);
        const y1 = Math.floor((n.y + n.h) / CELL);
        const entry = { idx: i, node: n };
        for (let cx = x0; cx <= x1; cx++) {
          for (let cy = y0; cy <= y1; cy++) {
            const k = cellKey(cx, cy);
            let bucket = grid.get(k);
            if (!bucket) { bucket = []; grid.set(k, bucket); }
            bucket.push(entry);
          }
        }
      }
      this._grid = grid;
      return true;
    }

    queryRect(doc, rect) {
      if (!this.ensure(doc)) return doc.hitOrder();
      const x0 = Math.floor(rect.x / CELL);
      const x1 = Math.floor((rect.x + rect.w) / CELL);
      const y0 = Math.floor(rect.y / CELL);
      const y1 = Math.floor((rect.y + rect.h) / CELL);
      const seen = new Set();
      const hits = [];
      for (let cx = x0; cx <= x1; cx++) {
        for (let cy = y0; cy <= y1; cy++) {
          const bucket = this._grid.get(cellKey(cx, cy));
          if (!bucket) continue;
          for (let i = 0; i < bucket.length; i++) {
            const item = bucket[i];
            if (seen.has(item.idx)) continue;
            seen.add(item.idx);
            hits.push(item);
          }
        }
      }
      hits.sort((a, b) => a.idx - b.idx);
      return hits.map((h) => h.node);
    }

    queryPoint(doc, x, y, pad) {
      const p = pad || 0;
      return this.queryRect(doc, { x: x - p, y: y - p, w: p * 2, h: p * 2 });
    }
  }

  const shared = new WeakMap();
  AC.SpatialIndex = {
    THRESHOLD,
    CELL,
    forDoc(doc) {
      let idx = shared.get(doc);
      if (!idx) { idx = new SpatialIndex(); shared.set(doc, idx); }
      return idx;
    },
    queryPoint(doc, x, y, pad) {
      return this.forDoc(doc).queryPoint(doc, x, y, pad);
    },
    queryRect(doc, rect) {
      return this.forDoc(doc).queryRect(doc, rect);
    }
  };
})(window.AC = window.AC || {});
