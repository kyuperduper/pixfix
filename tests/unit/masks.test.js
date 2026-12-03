import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMaskShapes, buildMaskShapesForFaces, convexHull, expandPolygon, polygonArea,
  polygonCentroid, rasterizeMasks, maskCoverage,
} from '../../web/js/core/mask_shapes.js';
import { realFace } from '../helpers/face.js';

const SIZE = 192;

test('convex hull wraps all points and drops interior ones', () => {
  const pts = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }, { x: 0.5, y: 0.5 }];
  const hull = convexHull(pts);
  assert.equal(hull.length, 4);
  assert.ok(polygonArea(hull) > 0.9);
  assert.ok(!hull.some((p) => p.x === 0.5 && p.y === 0.5));
});

test('expandPolygon scales around the centroid', () => {
  const poly = [{ x: 0.4, y: 0.4 }, { x: 0.6, y: 0.4 }, { x: 0.5, y: 0.6 }];
  const c = polygonCentroid(poly);
  const bigger = expandPolygon(poly, 1.5);
  assert.ok(Math.abs(polygonArea(bigger) - polygonArea(poly) * 2.25) < 1e-6);
  for (let i = 0; i < poly.length; i++) {
    assert.ok(Math.abs((bigger[i].x - c.x) - (poly[i].x - c.x) * 1.5) < 1e-9);
  }
});

test('mask shapes for a real portrait cover the face and exclude features', () => {
  const lm = realFace();
  const shapes = buildMaskShapes(lm);
  assert.ok(shapes.skin.length === 36);
  assert.equal(shapes.holes.length, 5, 'both eyes, both brows and the lips');
  assert.equal(shapes.eyes.length, 2);
  assert.equal(shapes.underEye.length, 2);
  assert.equal(shapes.teeth.length, 0, 'mouth is closed in the fixture → no teeth mask');

  const skinArea = polygonArea(shapes.skin);
  assert.ok(skinArea > 0.05, `skin polygon area ${skinArea}`);
  for (const hole of shapes.holes) {
    assert.ok(polygonArea(hole) < skinArea, 'hole must be smaller than the face');
  }
});

test('rasterized masks: skin covers the cheeks, eyes and lips are cut out', () => {
  const lm = realFace();
  const shapes = buildMaskShapes(lm);
  const data = rasterizeMasks(shapes, SIZE);
  const at = (x, y) => {
    const px = Math.round(x * SIZE);
    const py = Math.round(y * SIZE);
    const i = (py * SIZE + px) * 4;
    return { skin: data[i], eye: data[i + 1], teeth: data[i + 2], under: data[i + 3] };
  };
  // cheek (between eye and jaw on the left side of the face)
  const cheek = { x: 0.4, y: 0.47 };
  assert.ok(at(cheek.x, cheek.y).skin > 200, 'cheek should be skin');
  // left eye centre → not skin, is eye
  const eye = lm[468] || { x: 0.43, y: 0.4 };
  assert.equal(at(eye.x, eye.y).skin, 0, 'eye centre must not be skin');
  assert.ok(at(eye.x, eye.y).eye > 200, 'eye centre must be eye mask');
  // lips centre → not skin
  const lips = lm[13];
  assert.equal(at(lips.x, lips.y).skin, 0, 'lips must not be skin');
  // background corner → nothing
  assert.equal(at(0.02, 0.02).skin, 0);
  assert.equal(at(0.98, 0.98).eye, 0);
});

test('mask coverage is plausible for an auto portrait mask', () => {
  const cov = maskCoverage(buildMaskShapes(realFace()), 128);
  assert.ok(cov.skin > 0.05 && cov.skin < 0.25, `skin coverage ${cov.skin}`);
  assert.ok(cov.eye > 0 && cov.eye < cov.skin, `eye coverage ${cov.eye}`);
  assert.ok(cov.underEye > 0 && cov.underEye < cov.skin, `under coverage ${cov.underEye}`);
});

test('group photos union the masks of every face', () => {
  const face = realFace();
  const shifted = face.map((p) => ({ x: p.x + 0.3, y: p.y }));
  const single = buildMaskShapesForFaces([face]);
  const double = buildMaskShapesForFaces([face, shifted]);
  assert.equal(double.skin.length, 2);
  assert.equal(double.eyes.length, 4);
  assert.equal(double.holes.length, single.holes.length * 2);
  const covSingle = maskCoverage(single, 128);
  const covDouble = maskCoverage(double, 128);
  assert.ok(covDouble.skin > covSingle.skin * 1.5, 'two faces cover more skin');
});

test('no faces → empty shapes that rasterize to nothing', () => {
  const shapes = buildMaskShapesForFaces([]);
  assert.equal(shapes.skin.length, 0);
  const data = rasterizeMasks(shapes, 32);
  assert.ok(data.every((v) => v === 0));
});

test('rasterization is deterministic', () => {
  const shapes = buildMaskShapes(realFace());
  const a = rasterizeMasks(shapes, 64);
  const b = rasterizeMasks(shapes, 64);
  assert.deepEqual(Array.from(a), Array.from(b));
});
