/** Undo/redo stack for adjustment parameter snapshots (pure). */
import { normalizeParams, paramsEqual } from './adjustments.js';

export class History {
  constructor(initial = {}, limit = 80) {
    this.limit = Math.max(2, limit);
    this.stack = [normalizeParams(initial)];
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
  push(params) {
    const next = normalizeParams(params);
    if (paramsEqual(next, this.current)) return false;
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

  reset(params = {}) {
    this.stack = [normalizeParams(params)];
    this.index = 0;
    return this.current;
  }
}
