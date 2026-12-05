import test from 'node:test';
import assert from 'node:assert/strict';
import {
  luma, redExcess, blemishResponse, wrinkleLift, chinShadowLift, smoothstep, clamp01,
} from '../../web/js/core/retouch.js';

test('smoothstep and clamp01 behave like the shader builtins', () => {
  assert.equal(smoothstep(0, 1, -1), 0);
  assert.equal(smoothstep(0, 1, 2), 1);
  assert.ok(Math.abs(smoothstep(0, 1, 0.5) - 0.5) < 1e-9);
  assert.equal(clamp01(-2), 0);
  assert.equal(clamp01(3), 1);
});

test('luma / redExcess match the shader constants', () => {
  assert.ok(Math.abs(luma(1, 0, 0) - 0.2126) < 1e-9);
  assert.ok(Math.abs(luma(0, 1, 0) - 0.7152) < 1e-9);
  assert.ok(Math.abs(redExcess(0.6, 0.4, 0.4) - 0.2) < 1e-9);
  assert.equal(redExcess(0.3, 0.5, 0.5), 0);
});

test('blemish response grows with a darker spot and its amount', () => {
  const none = blemishResponse({ hfLuma: 0, redExcess: 0, amount: 1 });
  const light = blemishResponse({ hfLuma: -0.01, redExcess: 0, amount: 1 });
  const dark = blemishResponse({ hfLuma: -0.06, redExcess: 0, amount: 1 });
  assert.equal(none, 0, 'flat skin is untouched');
  assert.ok(light > 0 && light < dark, `${light} < ${dark}`);
  assert.equal(dark, 1);
  const half = blemishResponse({ hfLuma: -0.06, redExcess: 0, amount: 0.5 });
  assert.ok(Math.abs(half - 0.5) < 1e-9);
  assert.equal(blemishResponse({ hfLuma: -0.06, amount: 0 }), 0);
});

test('bright texture (positive high frequency) is never treated as a blemish', () => {
  assert.equal(blemishResponse({ hfLuma: 0.05, redExcess: 0.2, amount: 1 }), 0.7);
  // red speckles still register, but pure bright grain does not
  assert.equal(blemishResponse({ hfLuma: 0.05, redExcess: 0, amount: 1 }), 0);
});

test('wrinkle lift only lifts dark creases and keeps texture', () => {
  assert.equal(wrinkleLift({ hfLuma: 0.02, amount: 1 }), 0);
  assert.equal(wrinkleLift({ hfLuma: 0, amount: 1 }), 0);
  const crease = wrinkleLift({ hfLuma: -0.05, amount: 1 });
  assert.ok(Math.abs(crease - 0.85) < 1e-6, String(crease));
  assert.ok(wrinkleLift({ hfLuma: -0.02, amount: 1 }) < crease);
  assert.equal(wrinkleLift({ hfLuma: -0.05, amount: 0 }), 0);
});

test('chin shadow lift is strongest in shadow and scales with the slider', () => {
  const shadow = chinShadowLift({ luma: 0.15, mask: 1, amount: 1 });
  const lit = chinShadowLift({ luma: 0.8, mask: 1, amount: 1 });
  assert.ok(shadow > lit);
  assert.ok(shadow > 0.15 && shadow <= 0.2, String(shadow));
  assert.equal(lit, 0);
  assert.equal(chinShadowLift({ luma: 0, mask: 0, amount: 1 }), 0);
  assert.equal(chinShadowLift({ luma: 0.1, mask: 1, amount: 0 }), 0);
});
