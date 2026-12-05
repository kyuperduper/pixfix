import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMaskShapes, buildMaskShapesForFaces, buildMakeupShapes, buildDetailShapes,
  ringPolygon, signedArea, polygonArea, polygonCentroid,
  rasterizeMakeup, rasterizeDetail, makeupCoverage, detailCoverage, expandPolygon,
} from '../../web/js/core/mask_shapes.js';
import { faceMetrics, avg, LM } from '../../web/js/core/warp.js';
import { realFace } from '../helpers/face.js';

const SIZE = 192;

test('lip and blush shapes sit on the face', () => {
  const lm = realFace();
  const shapes = buildMaskShapes(lm);
  const m = faceMetrics(lm);
  assert.ok(shapes.lips.length >= 3, 'lip polygon');
  assert.ok(polygonArea(shapes.lips) > 0.0005, `lip area ${polygonArea(shapes.lips)}`);
  const lipsCenter = polygonCentroid(shapes.lips);
  const mouth = avg(lm, LM.MOUTH_CORNERS);
  assert.ok(Math.hypot(lipsCenter.x - mouth.x, lipsCenter.y - mouth.y) < m.w * 0.1, 'lips on the mouth');
  assert.ok(Math.abs(polygonArea(shapes.lips) - polygonArea(expandPolygon(
    LM.LIPS_OUTER.map((i) => lm[i]).filter(Boolean), 1.03))) < 1e-9);

  assert.equal(shapes.blush.length, 2);
  for (const e of shapes.blush) assert.ok(Number.isFinite(e.rx) && e.rx > 0.002);
  const cx = (lm[234].x + lm[454].x) / 2;
  assert.ok(shapes.blush[0].x < cx && shapes.blush[1].x > cx, 'one blush per cheek');
  assert.ok(Math.abs(shapes.blush[0].rx - shapes.blush[1].rx) < 1e-9, 'same size on both cheeks');
  assert.ok(shapes.blush[0].y > avg(lm, LM.LEFT_EYE).y, 'blush sits below the eyes');
  const faceW = Math.abs(lm[454].x - lm[234].x);
  assert.ok(Math.abs(shapes.blush[0].x - cx) < faceW * 0.32, 'blush stays on the face');
});

test('eyelid shadow and lash line follow the upper lids', () => {
  const lm = realFace();
  const shapes = buildMaskShapes(lm);
  assert.equal(shapes.eyelid.length, 2);
  assert.equal(shapes.lash.length, 2);
  const eyeL = avg(lm, LM.LEFT_EYE);
  const eyeR = avg(lm, LM.RIGHT_EYE);
  for (const [i, eye] of [[0, eyeL], [1, eyeR]]) {
    const c = polygonCentroid(shapes.eyelid[i]);
    assert.ok(c.y < eye.y, `eyelid band is above the eye (${c.y} < ${eye.y})`);
    assert.ok(polygonArea(shapes.eyelid[i]) > polygonArea(shapes.lash[i]), 'lash line is thinner');
  }
});

test('stray-hair ring is a hole around the face, not a filled oval', () => {
  const lm = realFace();
  const shapes = buildMaskShapes(lm);
  assert.ok(Array.isArray(shapes.strayRing) && shapes.strayRing.length === 36 * 2, 'outer + inner ring');
  const m = faceMetrics(lm);
  const cov = detailCoverage(shapes, SIZE);
  assert.ok(cov.strayRing > 0.01 && cov.strayRing < 0.45, `ring coverage ${cov.strayRing}`);
  const data = rasterizeDetail(shapes, SIZE);
  const at = (x, y) => data[((Math.round(y * SIZE) * SIZE) + Math.round(x * SIZE)) * 4];
  assert.equal(at(m.cx, m.cy), 0, 'face centre is not stray hair');
  // just outside the oval on the left is inside the ring
  const ringPt = { x: lm[234].x - m.w * 0.10, y: m.cy };
  assert.equal(at(ringPt.x, ringPt.y), 255, 'outside the oval is part of the ring');
});

test('ringPolygon keeps the hole when the inner ring is wound the same way', () => {
  const outer = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
  const inner = [{ x: 0.3, y: 0.3 }, { x: 0.7, y: 0.3 }, { x: 0.7, y: 0.7 }, { x: 0.3, y: 0.7 }];
  const ring = ringPolygon(outer, inner);
  assert.equal(ring.length, 8);
  assert.ok(signedArea(outer) * signedArea(inner) > 0, 'inputs share an orientation');
  const innerOut = ring.slice(4);
  assert.ok(signedArea(innerOut) * signedArea(outer) < 0, 'inner ring is reversed in the ring polygon');
  assert.ok(polygonArea(ring) < polygonArea(outer));
});

test('glasses region covers both eyes and the bridge', () => {
  const lm = realFace();
  const shapes = buildMaskShapes(lm);
  assert.equal(shapes.glasses.length, 2);
  assert.ok(shapes.glassesBridge.length >= 6);
  const eyeL = avg(lm, LM.LEFT_EYE);
  for (const e of shapes.glasses) {
    assert.ok(e.rx > 0.01 && e.ry > 0.005);
  }
  assert.ok(Math.abs(shapes.glasses[0].x - eyeL.x) < 0.02, 'lens centred on the eye');
  const cov = detailCoverage(shapes, SIZE);
  assert.ok(cov.glasses > 0.001 && cov.glasses < 0.3, `glasses coverage ${cov.glasses}`);
});

test('makeup raster channels: lips tinted, cheeks blushed, lids shaded', () => {
  const lm = realFace();
  const shapes = buildMaskShapes(lm);
  const cov = makeupCoverage(shapes, SIZE);
  for (const key of ['lips', 'blush', 'eyelid', 'lash']) {
    assert.ok(cov[key] > 0.0002, `${key} coverage ${cov[key]}`);
  }
  assert.ok(cov.blush > cov.lips, 'both cheeks cover more than the lips');
  const data = rasterizeMakeup(shapes, SIZE);
  const px = (x, y) => {
    const i = ((Math.round(y * SIZE) * SIZE) + Math.round(x * SIZE)) * 4;
    return [data[i], data[i + 1], data[i + 2], data[i + 3]];
  };
  const lips = polygonCentroid(shapes.lips);
  assert.equal(px(lips.x, lips.y)[0], 255, 'lip channel at the mouth');
  const m = faceMetrics(lm);
  assert.equal(px(m.cx, m.cy - m.h * 0.28)[0], 0, 'forehead is not lip colour');
  assert.equal(px(shapes.blush[0].x, shapes.blush[0].y)[1], 255, 'blush channel on the cheek');
});

test('group photos get makeup/detail shapes for every person', () => {
  const a = realFace();
  const b = realFace().map((p) => ({ x: p.x + 0.3, y: p.y }));
  const all = buildMaskShapesForFaces([a, b]);
  assert.equal(all.lips.length, 2);
  assert.equal(all.eyelid.length, 4);
  assert.equal(all.strayRing.length, 2);
  assert.equal(all.glasses.length, 4);
  assert.ok(makeupCoverage(all, 128).lips > makeupCoverage(buildMaskShapesForFaces([a]), 128).lips * 1.5);
});

test('no faces → empty makeup and detail shapes', () => {
  const shapes = buildMaskShapesForFaces([]);
  assert.deepEqual(shapes.lips, []);
  assert.deepEqual(shapes.strayRing, []);
  const data = rasterizeDetail(shapes, 32);
  assert.ok(data.every((v) => v === 0));
  assert.deepEqual(buildMakeupShapes([]).lips, []);
  assert.deepEqual(buildDetailShapes([]).strayRing, []);
});
