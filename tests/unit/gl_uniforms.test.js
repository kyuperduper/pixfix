import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFaceUniforms, buildUniforms, MAX_FACES } from '../../web/js/gl/renderer.js';
import {
  LIP_COLORS, BLUSH_TONES, STUDIO_DIRECTIONS, lipColor, blushTone, paletteFloat32,
} from '../../web/js/core/palette.js';
import { normalizeParams } from '../../web/js/core/adjustments.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

test('palettes are complete and self-describing', () => {
  assert.equal(LIP_COLORS.length, 6);
  assert.equal(BLUSH_TONES.length, 4);
  assert.deepEqual([...STUDIO_DIRECTIONS], ['정면', '좌측', '우측']);
  for (const c of [...LIP_COLORS, ...BLUSH_TONES]) {
    assert.match(c.hex, /^#[0-9a-f]{6}$/i);
    assert.equal(c.rgb.length, 3);
    for (const v of c.rgb) assert.ok(v >= 0 && v <= 1);
  }
  assert.equal(lipColor(99).name, LIP_COLORS[LIP_COLORS.length - 1].name);
  assert.equal(blushTone(-3).name, BLUSH_TONES[0].name);
  const flat = paletteFloat32(LIP_COLORS);
  assert.equal(flat.length, LIP_COLORS.length * 3);
  assert.ok(near(flat[0], LIP_COLORS[0].rgb[0]));
});

test('per-person makeup uniforms pack colour index, amount and tones', () => {
  const params = normalizeParams({
    lipColor: 3, lipMakeup: 64, blush: 42, blushTone: 2,
    eyeMakeup: 30, lashLine: 55, strayHair: 65, glassesGlare: 75,
  });
  const u = buildFaceUniforms([params]);
  assert.equal(u.e[0], 3);
  assert.ok(near(u.e[1], 0.64, 1e-5));
  assert.ok(near(u.e[2], 0.42, 1e-5));
  assert.equal(u.e[3], 2);
  assert.ok(near(u.f[0], 0.30, 1e-5));
  assert.ok(near(u.f[1], 0.55, 1e-5));
  assert.ok(near(u.f[2], 0.65, 1e-5));
  assert.ok(near(u.f[3], 0.75, 1e-5));
  // unused slots stay neutral
  assert.equal(u.e[4], 0);
  assert.equal(u.f[4 * 3 + 0], 0);
  assert.equal(u.a.length, MAX_FACES * 4);
});

test('colour indices clamp to the palette range', () => {
  const u = buildFaceUniforms([{ lipColor: 99, blushTone: -4 }]);
  assert.equal(u.e[0], LIP_COLORS.length - 1);
  assert.equal(u.e[3], 0);
});

test('photo-wide uniforms carry background, studio light and clothes', () => {
  const u = buildUniforms({
    bgBlur: 100, bgDim: 40, bgClean: 55, studioLight: 70, studioDir: 2, clothesSmooth: 25,
  });
  assert.ok(near(u.bgBlur, 1));
  assert.ok(near(u.bgDim, 0.4));
  assert.ok(near(u.bgClean, 0.55));
  assert.ok(near(u.studioLight, 0.7));
  assert.equal(u.studioDir, 2);
  assert.ok(near(u.clothesSmooth, 0.25));
  const clamped = buildUniforms({ studioDir: 9 });
  assert.equal(clamped.studioDir, 2);
  assert.equal(buildUniforms({ studioDir: -3 }).studioDir, 0);
});
