import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMaskShapes, buildMaskShapesForFaces, convexHull, expandPolygon, polygonArea,
  polygonCentroid, rasterizeMasks, maskCoverage, rasterizeRegions, regionCoverage,
  neckPolygon, polylineBand, quadraticPoints, buildWrinkleShapes,
} from '../../web/js/core/mask_shapes.js';
import { faceMetrics } from '../../web/js/core/warp.js';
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

test('a real portrait gets neck, nasolabial and wrinkle regions', () => {
  const lm = realFace();
  const shapes = buildMaskShapes(lm);
  assert.ok(shapes.neck.length > 4, `neck polygon ${shapes.neck.length} points`);
  assert.equal(shapes.nasolabial.length, 2, 'one fold per side');
  assert.ok(shapes.eyeWrinkles.length >= 4, 'crows feet, under-eye lines and glabella');
  assert.equal(shapes.neckWrinkles.length, 3);
  assert.equal(shapes.chinShadow.length, 1);
  for (const poly of shapes.nasolabial) assert.ok(polygonArea(poly) > 1e-5 && polygonArea(poly) < 0.01);
});

test('neck skin is part of the skin mask and the wrinkle regions are inside it', () => {
  const lm = realFace();
  const shapes = buildMaskShapes(lm);
  const m = faceMetrics(lm);
  const data = rasterizeMasks(shapes, 256);
 const at = (x, y) => {
    const px = Math.round(x * 256);
    const py = Math.round(y * 256);
    const i = (py * 256 + px) * 4;
    return data[i];
  };
  const neck = { x: m.cx, y: m.chinY + m.h * 0.12 };
  assert.ok(at(neck.x, neck.y) > 200, `neck point must be skin (${at(neck.x, neck.y)})`);
  assert.ok(at(m.cx, m.chinY - m.h * 0.10) > 200, 'chin is still skin');

  const regions = rasterizeRegions(shapes, 256);
  const regionAt = (x, y) => regions[((Math.round(y * 256) * 256) + Math.round(x * 256)) * 4];
  const band = shapes.nasolabial[0];
  const n = band.length / 2;
  const mid = {
    x: (band[3].x + band[band.length - 1 - 3].x) / 2,
    y: (band[3].y + band[band.length - 1 - 3].y) / 2,
  };
  assert.ok(regionAt(mid.x, mid.y) > 200, `nasolabial band centre is in the fold mask (${mid})`);
  assert.ok(n >= 4);
  const cov = regionCoverage(shapes, 256);
  for (const key of ['nasolabial', 'eyeWrinkles', 'neckWrinkles', 'chinShadow']) {
    assert.ok(cov[key] > 0.0004, `${key} coverage ${cov[key]}`);
  }
  assert.ok(cov.neckWrinkles > cov.chinShadow, 'three neck creases cover more than the chin shadow');
});

test('group photos union the wrinkle regions of every face', () => {
  const left = realFace().map((p) => ({ x: p.x - 0.29, y: p.y }));
  const right = realFace().map((p) => ({ x: p.x + 0.26, y: p.y }));
  const single = buildMaskShapesForFaces([left]);
  const double = buildMaskShapesForFaces([left, right]);
  assert.equal(double.nasolabial.length, 4);
  assert.equal(double.neckWrinkles.length, 6);
  assert.equal(double.neck.length, 2);
  assert.ok(regionCoverage(double, 128).eyeWrinkles
    > regionCoverage(single, 128).eyeWrinkles * 1.5);
});

test('polyline bands and bezier helpers build closed fold polygons', () => {
  const a = { x: 0.4, y: 0.5 };
  const b = { x: 0.45, y: 0.6 };
  const ctrl = { x: 0.42, y: 0.55 };
  const path = quadraticPoints(a, ctrl, b, 6);
  assert.equal(path.length, 7);
  assert.deepEqual(path[0], a);
  assert.ok(Math.abs(path[6].x - b.x) < 1e-9 && Math.abs(path[6].y - b.y) < 1e-9);
  const band = polylineBand(path, 0.01);
  assert.equal(band.length, path.length * 2);
  assert.ok(polygonArea(band) > 0);
  assert.deepEqual(polylineBand([], 0.01), []);
});

test('neck polygon follows the lower jaw and stays inside the image', () => {
  const m = faceMetrics(realFace());
  const poly = neckPolygon(realFace(), m);
  assert.ok(poly.length >= 8);
  for (const p of poly) assert.ok(p.y <= 1 && p.x >= 0 && p.x <= 1);
  const maxY = Math.max(...poly.map((p) => p.y));
  assert.ok(maxY > m.chinY + 0.1, `neck should extend below the chin (${maxY})`);
});

test('wrinkle shapes scale with face metrics', () => {
  const lm = realFace();
  const m = faceMetrics(lm);
  const big = buildWrinkleShapes(lm, m);
  const small = buildWrinkleShapes(lm, { ...m, w: m.w * 0.5, h: m.h * 0.5 });
  assert.ok(polygonArea(big.nasolabial[0]) > polygonArea(small.nasolabial[0]));
  assert.ok(big.neckWrinkles[0].rx > small.neckWrinkles[0].rx);
});

test('rasterization is deterministic', () => {
  const shapes = buildMaskShapes(realFace());
  const a = rasterizeMasks(shapes, 64);
  const b = rasterizeMasks(shapes, 64);
  assert.deepEqual(Array.from(a), Array.from(b));
});
