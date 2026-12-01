((AC) => {
  'use strict';

  const LIMIT = 120;

  /**
   * 全量快照式撤销栈。文档体量小（矢量 JSON），快照比命令对象可靠得多：
   * 任何一次手势在开始时 snapshot()，中途随便改，结束若无变化则 drop()。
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
      this.undoStack.push(mark);
      if (this.undoStack.length > LIMIT) this.undoStack.shift();
      this.redoStack.length = 0;
      this.app.onHistoryChange();
    }

    /** 不做比较，直接记一次（用于离散操作） */
    push() {
      const now = this.json();
      if (this.undoStack.length && this.undoStack[this.undoStack.length - 1] === now) return;
      this.undoStack.push(now);
      if (this.undoStack.length > LIMIT) this.undoStack.shift();
      this.redoStack.length = 0;
      this.app.onHistoryChange();
    }

    pushRaw(str) {
      this.undoStack.push(str);
      if (this.undoStack.length > LIMIT) this.undoStack.shift();
      this.redoStack.length = 0;
      this.app.onHistoryChange();
    }

    beginChange() {
      const now = this.json();
      if (this.undoStack.length && this.undoStack[this.undoStack.length - 1] !== now) {
        this.undoStack.push(now);
        if (this.undoStack.length > LIMIT) this.undoStack.shift();
      }
      this.redoStack.length = 0;
      this.app.onHistoryChange();
    }

    restore(str) {
      this.app.doc.applyJSON(JSON.parse(str), false);
      this.app.selection.clear();
      this.app.selectedEdges = [];
      this.app.hotEdges = {};         /* 撤销/重做之后没有"刚连好的线"这回事 */
      this.#mark = null;
      this.app.renderer.invalidate();
      this.app.storage.autosave();
      this.app.ui.refresh();
    }

    undo() {
      if (!this.undoStack.length) return false;
      const prev = this.undoStack.pop();
      this.redoStack.push(this.json());
      this.restore(prev);
      return true;
    }

    redo() {
      if (!this.redoStack.length) return false;
      const next = this.redoStack.pop();
      this.undoStack.push(this.json());
      this.restore(next);
      return true;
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
