import test from 'node:test';
import assert from 'node:assert/strict';
import { History } from '../../web/js/core/history.js';
import { defaultParams } from '../../web/js/core/adjustments.js';

test('starts with one snapshot and nothing to undo', () => {
  const h = new History({});
  assert.equal(h.size, 1);
  assert.equal(h.canUndo, false);
  assert.equal(h.canRedo, false);
  assert.equal(h.undo(), null);
  assert.equal(h.redo(), null);
});

test('push, undo and redo walk the stack', () => {
  const h = new History({});
  h.push({ exposure: 10 });
  h.push({ exposure: 20 });
  assert.equal(h.canUndo, true);
  assert.equal(h.current.exposure, 20);
  assert.equal(h.undo().exposure, 10);
  assert.equal(h.undo().exposure, 0);
  assert.equal(h.undo(), null);
  assert.equal(h.redo().exposure, 10);
  assert.equal(h.redo().exposure, 20);
  assert.equal(h.redo(), null);
});

test('identical snapshots are ignored (no duplicate undo steps)', () => {
  const h = new History({});
  assert.equal(h.push({}), false);
  assert.equal(h.size, 1);
  assert.equal(h.push({ exposure: 5 }), true);
  assert.equal(h.push({ exposure: 5 }), false);
  assert.equal(h.size, 2);
  const h2 = new History({ exposure: 5 });
  assert.equal(h2.push({ exposure: 5 }), false);
});

test('pushing after undo truncates the redo branch', () => {
  const h = new History({});
  h.push({ exposure: 10 });
  h.push({ exposure: 20 });
  h.undo();
  assert.equal(h.canRedo, true);
  h.push({ exposure: 30 });
  assert.equal(h.canRedo, false);
  assert.equal(h.current.exposure, 30);
});

test('history is bounded', () => {
  const h = new History({}, 5);
  for (let i = 1; i <= 20; i++) h.push({ exposure: i });
  assert.equal(h.size, 5);
  assert.equal(h.current.exposure, 20);
  assert.equal(h.undo().exposure, 19);
});

test('reset clears the stack', () => {
  const h = new History({});
  h.push({ grain: 5 });
  h.reset(defaultParams());
  assert.equal(h.size, 1);
  assert.equal(h.canUndo, false);
  assert.equal(h.current.grain, 0);
});

test('snapshots are normalized copies', () => {
  const source = { exposure: 999, bogus: 1 };
  const h = new History(source);
  assert.equal(h.current.exposure, 100);
  source.exposure = 0;
  assert.equal(h.current.exposure, 100);
});
