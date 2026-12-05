/** Undo/redo stack for adjustment parameter snapshots (pure). */
import { normalizeParams, paramsEqual } from './adjustments.js';
import { normalizeDocument, documentsEqual } from './doc_state.js';

export class History {
  /**
   * @param {object} initial first snapshot
   * @param {number} limit max snapshots kept
   * @param {{normalize?:Function, equals?:Function}} [options]
   *   Defaults keep parameter-only snapshots; the app passes document
   *   normalizers so per-person values and spot healing are undoable too.
   */
  constructor(initial = {}, limit = 80, options = {}) {
    this.limit = Math.max(2, limit);
    this.normalize = options.normalize || normalizeParams;
    this.equals = options.equals || paramsEqual;
    this.stack = [this.normalize(initial)];
    this.index = 0;
  }

  get current() {
    return this.stack[this.index];
  }

  get canUndo() {
    return this.index > 0;
  }

  get canRedo() {
    return this.index < this.stack.length - 1;
  }

  get size() {
    return this.stack.length;
  }

  /** Commit a new snapshot. Identical states are ignored. */
  push(state) {
    const next = this.normalize(state);
    if (this.equals(next, this.current)) return false;
    this.stack = this.stack.slice(0, this.index + 1);
    this.stack.push(next);
    if (this.stack.length > this.limit) this.stack.shift();
    this.index = this.stack.length - 1;
    return true;
  }

  undo() {
    if (!this.canUndo) return null;
    this.index -= 1;
    return this.current;
  }

  redo() {
    if (!this.canRedo) return null;
    this.index += 1;
    return this.current;
  }

  reset(state = {}) {
    this.stack = [this.normalize(state)];
    this.index = 0;
    return this.current;
  }
}

/** History configured for full retouch documents (params + people + spots). */
export function createDocumentHistory(initial, limit = 80) {
  return new History(initial, limit, { normalize: normalizeDocument, equals: documentsEqual });
}
