import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPhoto, copySettings, pasteSettings, applyToAll, differingPhotos,
  findPhoto, nextPhotoId, projectSummary,
} from '../../web/js/core/project.js';
import { defaultParams, normalizeParams, paramsEqual } from '../../web/js/core/adjustments.js';

const photo = (id, params = {}, faces = []) => createPhoto({
  id, name: `p${id}.jpg`, width: 100, height: 80, params, faces,
});

test('createPhoto normalizes parameters and face state', () => {
  const p = photo('a', { exposure: 400 }, [[{ x: 0, y: 0 }]]);
  assert.equal(p.params.exposure, 100);
  assert.equal(p.faceCount, 1);
  assert.equal(p.hasFace, true);
  const noFace = photo('b');
  assert.equal(noFace.hasFace, false);
  assert.equal(noFace.faceCount, 0);
});

test('copy → paste carries every adjustment to another photo', () => {
  const a = photo('a', { exposure: 22, skinSmooth: 55, jawline: 10, grain: 4 });
  const b = photo('b');
  const clip = copySettings(a);
  assert.ok(clip);
  assert.equal(clip.fromId, 'a');
  assert.equal(clip.fromName, 'pa.jpg');
  assert.deepEqual(clip.params, normalizeParams(a.params));
  const pasted = pasteSettings(b, clip);
  assert.ok(paramsEqual(pasted.params, a.params));
  assert.equal(pasted.id, 'b', 'paste keeps the target photo identity');
  assert.equal(b.params.exposure, 0, 'paste must not mutate the source object');
});

test('copy of nothing / paste of nothing is a no-op', () => {
  assert.equal(copySettings(null), null);
  const b = photo('b');
  assert.equal(pasteSettings(b, null), b);
  const original = defaultParams();
  assert.ok(paramsEqual(pasteSettings(b, { params: original }).params, original));
});

test('applyToAll updates every other photo and counts the changes', () => {
  const photos = [photo('a', { exposure: 30 }), photo('b'), photo('c', { exposure: 30 })];
  const { photos: next, changed } = applyToAll(photos, photos[0].params, { exceptId: 'a' });
  assert.equal(changed, 1, 'c already matched');
  assert.ok(paramsEqual(next[1].params, photos[0].params));
  assert.equal(next[0], photos[0], 'active photo untouched');
  assert.equal(next[2], photos[2], 'identical photo object preserved');
  assert.equal(photos[1].params.exposure, 0, 'input array not mutated');
});

test('applyToAll can include the active photo and report zero changes', () => {
  const photos = [photo('a', { grain: 9 }), photo('b', { grain: 9 })];
  const { changed } = applyToAll(photos, photos[0].params);
  assert.equal(changed, 0);
  const single = [photo('a', { grain: 9 })];
  assert.equal(applyToAll(single, single[0].params).changed, 0);
});

test('applyToAll produces independent parameter objects', () => {
  const photos = [photo('a', { exposure: 5 }), photo('b')];
  const { photos: next } = applyToAll(photos, photos[0].params);
  next[1].params.exposure = 99;
  assert.equal(next[0].params.exposure, 5, 'shared object would leak the edit');
  assert.equal(photos[0].params.exposure, 5);
});

test('differingPhotos only lists mismatches', () => {
  const photos = [photo('a', { exposure: 10 }), photo('b', { exposure: 10 }), photo('c')];
  assert.deepEqual(differingPhotos(photos, photos[0].params).map((p) => p.id), ['c']);
});

test('findPhoto / nextPhotoId wrap around', () => {
  const photos = [photo('a'), photo('b'), photo('c')];
  assert.equal(findPhoto(photos, 'b').id, 'b');
  assert.equal(findPhoto(photos, 'x'), null);
  assert.equal(nextPhotoId(photos, 'a'), 'b');
  assert.equal(nextPhotoId(photos, 'c'), 'a');
  assert.equal(nextPhotoId(photos, 'c', -1), 'b');
  assert.equal(nextPhotoId([], 'a'), null);
});

test('project summary counts faces and retouched photos', () => {
  const photos = [photo('a', { exposure: 4 }, [[{ x: 0, y: 0 }]]), photo('b'), photo('c', { grain: 3 })];
  const s = projectSummary(photos);
  assert.equal(s.count, 3);
  assert.equal(s.faces, 1);
  assert.equal(s.retouched, 2);
});
