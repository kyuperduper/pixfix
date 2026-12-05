import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PARAMS, PARAM_KEYS, ALL_SLIDERS, SLIDER_GROUPS, GRADE_KEYS, FACE_KEYS, PARAM_META,
  defaultParams, normalizeParams, clampValue, serializeParams, deserializeParams,
  paramsEqual, changedCount, isNeutral, describeParams, SERIAL_PREFIX,
  pickFaceParams, pickGradeParams, pickGlobalParams, mergeFaceParams, GLOBAL_KEYS,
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

test('stage-1 retouch sliders exist with neutral defaults', () => {
  const stage1 = ['blemishRemove', 'nasolabial', 'eyeWrinkles', 'neckWrinkles', 'doubleChin'];
  for (const key of stage1) {
    assert.ok(PARAM_KEYS.includes(key), `missing ${key}`);
    assert.ok(FACE_KEYS.includes(key), `${key} must be a per-person face key`);
    assert.equal(DEFAULT_PARAMS[key], 0, `${key} should default to 0`);
    assert.equal(PARAM_META[key].max, 100);
    assert.equal(PARAM_META[key].min, 0);
  }
  const wrinkle = SLIDER_GROUPS.find((g) => g.id === 'wrinkle');
  assert.ok(wrinkle, 'wrinkle group exists');
  assert.deepEqual(wrinkle.sliders.map((s) => s.key), ['nasolabial', 'eyeWrinkles', 'neckWrinkles']);
  assert.ok(SLIDER_GROUPS.find((g) => g.id === 'shape').sliders.some((s) => s.key === 'doubleChin'));
  assert.ok(SLIDER_GROUPS.find((g) => g.id === 'skin').sliders.some((s) => s.key === 'blemishRemove'));
  assert.equal(GRADE_KEYS.length, 10, 'grade keys are unchanged');
});

test('face and grade subsets split a parameter set without loss', () => {
  const params = normalizeParams({ exposure: 22, temperature: -8, skinSmooth: 60, nasolabial: 35, doubleChin: 12 });
  const face = pickFaceParams(params);
  const grade = pickGradeParams(params);
  assert.equal(face.skinSmooth, 60);
  assert.equal(face.nasolabial, 35);
  assert.equal(face.exposure, undefined);
  assert.equal(grade.exposure, 22);
  assert.equal(grade.temperature, -8);
  assert.equal(grade.skinSmooth, undefined);
  assert.deepEqual(Object.keys(face).sort(), FACE_KEYS.slice().sort());
  assert.deepEqual(Object.keys(grade).sort(), GRADE_KEYS.slice().sort());

  const merged = mergeFaceParams(params, { skinSmooth: 5, neckWrinkles: 44 });
  assert.equal(merged.exposure, 22, 'grade survives a person switch');
  assert.equal(merged.skinSmooth, 5);
  assert.equal(merged.neckWrinkles, 44);
  assert.equal(merged.nasolabial, 35, 'values not in the person set keep the base');
});

test('slider groups cover face, background, body and grade tabs exactly once', () => {
  const keys = SLIDER_GROUPS.flatMap((g) => g.sliders.map((s) => s.key));
  assert.equal(new Set(keys).size, keys.length, 'duplicate slider key');
  assert.deepEqual(keys.sort(), PARAM_KEYS.slice().sort());
  for (const g of SLIDER_GROUPS) assert.ok(['face', 'bg', 'body', 'grade'].includes(g.tab), g.id);
  assert.deepEqual([...new Set(SLIDER_GROUPS.map((g) => g.tab))].sort(), ['bg', 'body', 'face', 'grade']);
});

test('stage-2 tools exist with the right scope, defaults and capabilities', () => {
  const faceTools = ['lipColor', 'lipMakeup', 'blush', 'blushTone', 'eyeMakeup', 'lashLine',
    'strayHair', 'glassesGlare'];
  for (const key of faceTools) {
    assert.ok(FACE_KEYS.includes(key), `${key} must be per person`);
    assert.equal(DEFAULT_PARAMS[key], 0, `${key} default`);
    assert.ok(PARAM_META[key].needs, `${key} needs a capability`);
  }
  const photoTools = ['bgBlur', 'bgDim', 'bgClean', 'studioLight', 'studioDir',
    'headSize', 'shoulderLine', 'waistSlim', 'limbSlim', 'clothesSmooth'];
  for (const key of photoTools) {
    assert.ok(!FACE_KEYS.includes(key), `${key} must be photo wide`);
    assert.ok(GLOBAL_KEYS.includes(key), `${key} must be in GLOBAL_KEYS`);
    assert.ok(PARAM_META[key].needs, `${key} needs a capability`);
  }
  assert.equal(PARAM_META.headSize.min, -50);
  assert.equal(PARAM_META.headSize.max, 50);
  assert.equal(PARAM_META.lipColor.kind, 'choice');
  assert.equal(PARAM_META.lipColor.max, 5);
  assert.equal(PARAM_META.blushTone.max, 3);
  assert.equal(PARAM_META.studioDir.max, 2);
  assert.equal(clampValue('lipColor', 9), 5, 'choice values clamp to the palette');
  assert.equal(clampValue('lipColor', 2.4), 2, 'choice values snap to an index');
  // a face merge never leaks photo-wide tools into a person slot
  const merged = mergeFaceParams(normalizeParams({ bgBlur: 60, headSize: 20 }), { lipMakeup: 30 });
  assert.equal(merged.bgBlur, 60);
  assert.equal(merged.headSize, 20);
  assert.equal(merged.lipMakeup, 30);
  assert.equal(pickFaceParams(merged).bgBlur, undefined);
  assert.equal(pickGlobalParams(merged).bgBlur, 60);
});
