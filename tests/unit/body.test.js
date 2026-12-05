import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBodySplats, buildHeadSplats, buildBodyAndHeadSplats,
  hasUsablePose, visibleCount, visiblePoint, framePoint, POSE,
} from '../../web/js/core/body.js';
import { sampleDisplacement, faceMetrics, dist } from '../../web/js/core/warp.js';
import { realFace } from '../helpers/face.js';
import { syntheticPose, bustPose } from '../helpers/pose.js';

test('pose helpers are defensive for missing or partial data', () => {
  assert.equal(hasUsablePose(null), false);
  assert.equal(hasUsablePose([]), false);
  assert.equal(hasUsablePose(syntheticPose()), true);
  assert.equal(visibleCount(null), 0);
  assert.equal(visiblePoint(null, 11), null);
  assert.equal(visiblePoint([{ x: 0.2, y: 0.2, visibility: 0.1 }], 0), null);
  assert.equal(framePoint([{ x: 1.4, y: 0.2, visibility: 1 }], 0), null);
  assert.ok(framePoint([{ x: 0.4, y: 0.2, visibility: 1 }], 0));
  assert.deepEqual(buildBodySplats(null, { shoulderLine: 100 }), []);
  assert.deepEqual(buildBodySplats([], { waistSlim: 100 }), []);
});

test('neutral body parameters produce no splats', () => {
  const pose = syntheticPose();
  assert.equal(buildBodySplats(pose, {}).length, 0);
  assert.equal(buildBodySplats(pose, { shoulderLine: 0, waistSlim: 0, limbSlim: 0 }).length, 0);
  assert.equal(buildHeadSplats([realFace()], {}).length, 0);
});

test('head size is a radial scale around the head centre', () => {
  const face = realFace();
  const m = faceMetrics(face);
  const cheek = { x: m.cx - m.w * 0.35, y: m.cy + m.h * 0.1 };
  const bigger = buildHeadSplats([face], { headSize: 50 }, syntheticPose());
  const smaller = buildHeadSplats([face], { headSize: -50 }, syntheticPose());
  assert.ok(bigger.length >= 1 && smaller.length >= 1);
  const [bx] = sampleDisplacement(bigger, cheek.x, cheek.y);
  const [sx] = sampleDisplacement(smaller, cheek.x, cheek.y);
  assert.ok(bx < -0.001, `left cheek should move further left when the head grows (${bx})`);
  assert.ok(sx > 0.001, `left cheek should move right when the head shrinks (${sx})`);
  // the centre of the head barely moves
  const [cx] = sampleDisplacement(bigger, m.cx, m.cy);
  assert.ok(Math.abs(cx) < 0.002, `head centre must stay put (${cx})`);
  // the top of the forehead moves up when the head grows
  const top = face[10];
  const [, ty] = sampleDisplacement(smaller, top.x, top.y);
  assert.ok(ty > 0, `forehead top moves down when the head shrinks (${ty})`);
});

test('head size works without a pose (face fallback)', () => {
  const splats = buildHeadSplats([realFace()], { headSize: 40 }, null);
  assert.ok(splats.length >= 1);
  assert.equal(splats.filter((s) => s.scale).length, 1);
  assert.deepEqual(buildHeadSplats([], { headSize: 40 }), []);
});

test('shoulder line pulls the shoulder corners toward the spine', () => {
  const pose = syntheticPose();
  const splats = buildBodySplats(pose, { shoulderLine: 100 });
  assert.ok(splats.length >= 4, `${splats.length} splats`);
  const ls = pose[POSE.LEFT_SHOULDER];
  const rs = pose[POSE.RIGHT_SHOULDER];
  const cx = (ls.x + rs.x) / 2;
  const [ldx] = sampleDisplacement(splats, ls.x, ls.y);
  const [rdx] = sampleDisplacement(splats, rs.x, rs.y);
  assert.ok(ldx > 0.002, `left shoulder moves right (${ldx})`);
  assert.ok(rdx < -0.002, `right shoulder moves left (${rdx})`);
  assert.ok(Math.abs(ldx) < dist(ls, rs) * 0.25, 'shoulders never cross the spine');
  assert.ok(cx > ls.x && cx < rs.x);
});

test('waist slim pinches both flanks toward the body centre', () => {
  const pose = syntheticPose();
  const splats = buildBodySplats(pose, { waistSlim: 100 });
  assert.ok(splats.length >= 2);
  const ls = pose[POSE.LEFT_SHOULDER];
  const lh = pose[POSE.LEFT_HIP];
  const flank = { x: ls.x + (lh.x - ls.x) * 0.62, y: ls.y + (lh.y - ls.y) * 0.62 };
  const [dx] = sampleDisplacement(splats, flank.x, flank.y);
  assert.ok(dx > 0.001, `left flank moves toward the spine (${dx})`);
});

test('limb slim squeezes both sides of an arm toward its axis', () => {
  const pose = syntheticPose();
  const splats = buildBodySplats(pose, { limbSlim: 100 });
  assert.ok(splats.length >= 8, `${splats.length} splats`);
  const a = pose[POSE.LEFT_SHOULDER];
  const b = pose[POSE.LEFT_ELBOW];
  const len = dist(a, b);
  const tx = (b.x - a.x) / len;
  const ty = (b.y - a.y) / len;
  const nx = -ty;
  const ny = tx;
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const r = 0.034 * Math.max(0.85, len / 0.25);
  const [ox, oy] = sampleDisplacement(splats, mid.x + nx * r * 2, mid.y + ny * r * 2);
  const [ix, iy] = sampleDisplacement(splats, mid.x - nx * r * 2, mid.y - ny * r * 2);
  const outerDot = ox * nx + oy * ny;
  const innerDot = ix * nx + iy * ny;
  assert.ok(outerDot < -0.0004, `outer arm edge moves inward (${outerDot})`);
  assert.ok(innerDot > 0.0004, `inner arm edge moves outward (${innerDot})`);
});

test('landmarks outside the frame do not warp the photo', () => {
  const pose = bustPose();
  assert.equal(hasUsablePose(pose), true, 'shoulders alone are enough');
  const splats = buildBodySplats(pose, { waistSlim: 100 });
  assert.equal(splats.length, 0, 'no hips inside the frame → no waist warp');
  const shoulders = buildBodySplats(pose, { shoulderLine: 100 });
  assert.ok(shoulders.length >= 4);
});

test('one splat set covers head, shoulders and limbs together', () => {
  const face = realFace();
  const splats = buildBodyAndHeadSplats([face], {
    headSize: 20, shoulderLine: 50, waistSlim: 50, limbSlim: 50,
  }, syntheticPose());
  const headOnly = buildHeadSplats([face], { headSize: 20 }, syntheticPose());
  assert.ok(splats.length > headOnly.length + 5, `${splats.length} vs ${headOnly.length}`);
  assert.equal(splats.filter((s) => s.scale).length, headOnly.filter((s) => s.scale).length);
});

test('every splat has finite, usable geometry', () => {
  const splats = buildBodyAndHeadSplats([realFace()], {
    headSize: -30, shoulderLine: 100, waistSlim: 100, limbSlim: 100,
  }, syntheticPose());
  for (const s of splats) {
    for (const k of ['x', 'y', 'rx', 'ry', 'dx', 'dy']) assert.ok(Number.isFinite(s[k]), `${k} ${s[k]}`);
    assert.ok(s.rx >= 0.006 && s.ry >= 0.006);
  }
});
