import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PARAMS, PARAM_KEYS, ALL_SLIDERS, SLIDER_GROUPS, GRADE_KEYS, FACE_KEYS,
  defaultParams, normalizeParams, clampValue, serializeParams, deserializeParams,
  paramsEqual, changedCount, isNeutral, describeParams, SERIAL_PREFIX,
} from '../../web/js/core/adjustments.js';

test('every slider has valid metadata and a default inside its range', () => {
  assert.ok(ALL_SLIDERS.length >= 20);
  for (const s of ALL_SLIDERS) {
    assert.ok(s.label && s.label.length > 1, `label for ${s.key}`);
    assert.ok(s.min < s.max, s.key);
    assert.ok(s.def >= s.min && s.def <= s.max, `${s.key} default out of range`);
    assert.equal(DEFAULT_PARAMS[s.key], s.def);
  }
  assert.deepEqual(Object.keys(DEFAULT_PARAMS).sort(), PARAM_KEYS.slice().sort());
});

test('the brief sliders all exist', () => {
  const required = ['exposure', 'contrast', 'highlights', 'shadows', 'temperature', 'tint',
    'saturation', 'clarity', 'vignette', 'grain', 'jawline', 'faceWidth', 'eyeSize',
    'noseWidth', 'smile', 'forehead', 'skinSmooth', 'skinTone', 'redness', 'darkCircles',
    'eyeBrighten', 'eyeClarity', 'teethWhite'];
  for (const key of required) assert.ok(PARAM_KEYS.includes(key), `missing ${key}`);
  assert.equal(GRADE_KEYS.length, 10);
  assert.ok(FACE_KEYS.every((k) => !GRADE_KEYS.includes(k)));
});

test('clampValue keeps values inside the slider range and rejects garbage', () => {
  assert.equal(clampValue('exposure', 500), 100);
  assert.equal(clampValue('exposure', -500), -100);
  assert.equal(clampValue('jawline', -20), 0);
  assert.equal(clampValue('vignette', -20), 0);
  assert.equal(clampValue('grain', 12.6), 12.6);
  assert.equal(clampValue('exposure', 'abc'), 0);
  assert.equal(clampValue('nope', 5), 0);
});

test('normalizeParams fills defaults and clamps a partial patch', () => {
  const p = normalizeParams({ exposure: 300, skinSmooth: 40, unknown: 9 });
  assert.equal(p.exposure, 100);
  assert.equal(p.skinSmooth, 40);
  assert.equal(p.contrast, 0);
  assert.equal(p.skinTexture, 55);
  assert.equal('unknown' in p, false);
});

test('serialization round-trips non-default values only', () => {
  const params = normalizeParams({ exposure: 24, skinSmooth: 63, jawline: 12, grain: 7 });
  const text = serializeParams(params);
  assert.ok(text.startsWith(SERIAL_PREFIX));
  const json = JSON.parse(text.slice(SERIAL_PREFIX.length));
  assert.deepEqual(Object.keys(json), ['exposure', 'grain', 'jawline', 'skinSmooth']);
  assert.equal(json.exposure, 24);
  const back = deserializeParams(text);
  assert.ok(paramsEqual(back, params));
});

test('defaults serialize to an empty payload and restore to defaults', () => {
  const text = serializeParams(defaultParams());
  assert.equal(text, `${SERIAL_PREFIX}{}`);
  assert.ok(isNeutral(deserializeParams(text)));
});

test('deserialization is defensive', () => {
  assert.ok(isNeutral(deserializeParams('')));
  assert.ok(isNeutral(deserializeParams('garbage')));
  assert.ok(isNeutral(deserializeParams(SERIAL_PREFIX + '{oops')));
  assert.ok(isNeutral(deserializeParams(SERIAL_PREFIX + 'null')));
  const clamped = deserializeParams(`${SERIAL_PREFIX}{"exposure":999,"bogus":3}`);
  assert.equal(clamped.exposure, 100);
  assert.equal('bogus' in clamped, false);
});

test('values are rounded to one decimal on serialize', () => {
  const text = serializeParams({ exposure: 12.345 });
  assert.equal(JSON.parse(text.slice(SERIAL_PREFIX.length)).exposure, 12.3);
});

test('changedCount / paramsEqual / describeParams', () => {
  assert.equal(changedCount(defaultParams()), 0);
  const p = normalizeParams({ exposure: 10, grain: 5 });
  assert.equal(changedCount(p), 2);
  assert.equal(changedCount({ ...defaultParams(), skinTexture: 60 }), 1);
  assert.ok(paramsEqual(defaultParams(), { ...defaultParams() }));
  assert.ok(!paramsEqual(p, defaultParams()));
  assert.match(describeParams(p), /노출 \+10/);
  assert.equal(describeParams(defaultParams()), '변경 없음');
});

test('slider groups cover face and grade tabs exactly once', () => {
  const keys = SLIDER_GROUPS.flatMap((g) => g.sliders.map((s) => s.key));
  assert.equal(new Set(keys).size, keys.length, 'duplicate slider key');
  assert.deepEqual(keys.sort(), PARAM_KEYS.slice().sort());
  for (const g of SLIDER_GROUPS) assert.ok(['face', 'grade'].includes(g.tab));
});
