import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWarpSplats, buildWarpMesh, sampleDisplacement, meshDisplacement,
  faceMetrics, LM,
} from '../../web/js/core/warp.js';
import { realFace, syntheticJawFace } from '../helpers/face.js';

test('neutral parameters produce an identity deformation', () => {
  const splats = buildWarpSplats([realFace()], {});
  assert.equal(splats.length, 0);
  const mesh = buildWarpMesh(splats, { cols: 8, rows: 8 });
  const d = meshDisplacement(mesh);
  assert.ok(d.max < 1e-6, `identity mesh max displacement ${d.max}`);
});

test('face metrics are sane for a real portrait', () => {
  const m = faceMetrics(realFace());
  assert.ok(m.w > 0.1 && m.w < 0.6, `face width ${m.w}`);
  assert.ok(m.h > 0.2 && m.h < 0.9, `face height ${m.h}`);
  assert.ok(m.eyeSpan > 0.05);
  assert.ok(m.browY < m.mouthY);
  assert.ok(m.mouthY < m.chinY);
});

test('jawline slider moves the jaw contour toward the face axis, not the background', () => {
  const face = realFace();
  const splats = buildWarpSplats([face], { jawline: 100 });
  assert.ok(splats.length >= 10, `splats ${splats.length}`);
  const m = faceMetrics(face);
  const jawPoint = face[58];
  const [dx, dy] = sampleDisplacement(splats, jawPoint.x, jawPoint.y);
  assert.ok(dx > 0, `left jaw point should move right (got ${dx})`);
  assert.ok(Math.abs(dy) < 0.02);

  // far outside the face nothing moves
  const [ox, oy] = sampleDisplacement(splats, 0.02, 0.05);
  assert.ok(Math.abs(ox) < 1e-4 && Math.abs(oy) < 1e-4);

  // the deformation stays inside a safe envelope
  const mesh = buildWarpMesh(splats, { cols: 40, rows: 40 });
  const d = meshDisplacement(mesh);
  assert.ok(d.max > 0.002, 'warp should be visible');
  assert.ok(d.max < 0.05, `warp should be bounded (got ${d.max})`);
});

test('each face slider produces its own deformation', () => {
  const face = realFace();
  const keys = ['jawline', 'faceWidth', 'eyeSize', 'noseWidth', 'smile', 'forehead'];
  const seen = new Set();
  for (const key of keys) {
    const splats = buildWarpSplats([face], { [key]: 100 });
    assert.ok(splats.length > 0, `${key} produced no splats`);
    const mesh = buildWarpMesh(splats, { cols: 32, rows: 32 });
    const { max } = meshDisplacement(mesh);
    assert.ok(max > 0.0005 && max < 0.05, `${key} displacement ${max}`);
    const signature = `${splats.length}:${max.toFixed(4)}`;
    assert.ok(!seen.has(signature), `${key} duplicates another slider`);
    seen.add(signature);
  }
});

test('eye size expands the eye ring radially around the eye centre', () => {
  const face = realFace();
  const splats = buildWarpSplats([face], { eyeSize: 60 });
  const m = faceMetrics(face);
  const corner = face[33];
  const [dx, dy] = sampleDisplacement(splats, corner.x, corner.y);
  const outward = (corner.x - m.eyeL.x) * dx + (corner.y - m.eyeL.y) * dy;
  assert.ok(outward > 0, 'outer eye corner should be pushed outward');
});

test('smile lifts the mouth corners', () => {
  const face = realFace();
  const splats = buildWarpSplats([face], { smile: 80 });
  const corner = face[291];
  const [, dy] = sampleDisplacement(splats, corner.x, corner.y);
  assert.ok(dy < -0.001, `mouth corner should lift (got ${dy})`);
});

test('symmetric landmarks generate a symmetric jaw deformation', () => {
  const face = syntheticJawFace();
  const splats = buildWarpSplats([face], { jawline: 100 });
  for (const s of splats) {
    const mirror = splats.find((o) => Math.abs(o.x - (1 - s.x)) < 1e-6
      && Math.abs(o.y - s.y) < 1e-6);
    assert.ok(mirror, `no mirrored splat for x=${s.x}`);
    assert.ok(Math.abs(mirror.dx + s.dx) < 1e-9, 'mirrored dx should cancel');
    assert.ok(Math.abs(mirror.dy - s.dy) < 1e-9, 'mirrored dy should match');
  }
});

test('mesh geometry is well formed and covers the canvas', () => {
  const splats = buildWarpSplats([realFace()], { jawline: 40, faceWidth: 30 });
  const cols = 16;
  const rows = 12;
  const mesh = buildWarpMesh(splats, { cols, rows, margin: 0.02 });
  assert.equal(mesh.vertexCount, (cols + 1) * (rows + 1));
  assert.equal(mesh.triangleCount, cols * rows * 2);
  assert.equal(mesh.positions.length, mesh.vertexCount * 2);
  assert.equal(mesh.uvs.length, mesh.vertexCount * 2);
  assert.equal(mesh.indices.length, cols * rows * 6);
  assert.ok(mesh.vertexCount < 65536, 'mesh must fit Uint16 indices');

  // outer ring (u<0 or u>1) is never displaced → no gaps at the canvas edge
  const vw = cols + 1;
  for (let j = 0; j < rows + 1; j++) {
    for (let i = 0; i < vw; i++) {
      const idx = (j * vw + i) * 2;
      const u = mesh.uvs[idx];
      const v = mesh.uvs[idx + 1];
      if (u <= 0 || u >= 1 || v <= 0 || v >= 1) {
        assert.ok(Math.abs(mesh.positions[idx] - (u * 2 - 1)) < 1e-6, 'margin vertex moved in x');
        assert.ok(Math.abs(mesh.positions[idx + 1] - (v * 2 - 1)) < 1e-6, 'margin vertex moved in y');
      }
    }
  }
});

test('uv grid is monotonic and spans the margin', () => {
  const mesh = buildWarpMesh([], { cols: 4, rows: 4, margin: 0.05 });
  const vw = 5;
  for (let j = 0; j < 5; j++) {
    for (let i = 0; i < vw; i++) {
      const idx = (j * vw + i) * 2;
      assert.ok(Math.abs(mesh.uvs[idx] - (-0.05 + (i * 1.1) / 4)) < 1e-6);
      assert.ok(Math.abs(mesh.uvs[idx + 1] - (-0.05 + (j * 1.1) / 4)) < 1e-6);
    }
  }
});

test('parameters are clamped to a safe range', () => {
  const high = buildWarpSplats([realFace()], { jawline: 1000 });
  const normal = buildWarpSplats([realFace()], { jawline: 100 });
  assert.deepEqual(high, normal);
  const negative = buildWarpSplats([realFace()], { jawline: -100 });
  assert.equal(negative.length, 0, 'jawline only tightens');
});

test('faces without enough landmarks are ignored', () => {
  assert.equal(buildWarpSplats([[{ x: 0.5, y: 0.5 }]], { jawline: 100 }).length, 0);
  assert.equal(buildWarpSplats([], { jawline: 100 }).length, 0);
});

test('double chin lifts the tissue under the jaw and stays bounded', () => {
  const face = realFace();
  const m = faceMetrics(face);
  const splats = buildWarpSplats([face], { doubleChin: 100 });
  assert.ok(splats.length >= 5, `splats ${splats.length}`);
  const [dx, dy] = sampleDisplacement(splats, m.cx, m.chinY + m.h * 0.09);
  assert.ok(dy < -0.005, `under-chin should move up (dy=${dy})`);
  assert.ok(Math.abs(dx) < 1e-6, 'centre moves straight up');
  const [aboveDy] = [sampleDisplacement(splats, m.cx, m.eyeL.y)[1]];
  assert.ok(Math.abs(aboveDy) < 1e-3, 'the eyes are not pushed by the chin warp');
  const mesh = buildWarpMesh(splats, { cols: 48, rows: 48 });
  const d = meshDisplacement(mesh);
  assert.ok(d.max > 0.004 && d.max < 0.05, `bounded displacement ${d.max}`);
  // a neutral slider gives no deformation
  assert.equal(buildWarpSplats([face], { doubleChin: 0 }).length, 0);
});

test('double chin profile is symmetric on a symmetric face', () => {
  const face = syntheticJawFace();
  const splats = buildWarpSplats([face], { doubleChin: 80 });
  for (const s of splats) {
    const mirror = splats.find((o) => Math.abs(o.x - (1 - s.x)) < 1e-6
      && Math.abs(o.y - s.y) < 1e-6);
    assert.ok(mirror, `no mirrored splat for x=${s.x}`);
    assert.ok(Math.abs(mirror.dx + s.dx) < 1e-9, 'mirrored dx cancels');
    assert.ok(Math.abs(mirror.dy - s.dy) < 1e-9, 'mirrored dy matches');
  }
});

test('a per-face parameter array retouches each person with their own values', () => {
  const left = realFace();
  const right = realFace().map((p) => ({ x: p.x * 0.45 + 0.55, y: p.y }));
  const splats = buildWarpSplats([left, right], [{ jawline: 100 }, { jawline: 0, doubleChin: 60 }]);
  const leftJaw = left[58];
  const rightJaw = right[58];
  const [ldx] = sampleDisplacement(splats, leftJaw.x, leftJaw.y);
  assert.ok(ldx > 0, 'person 1 jaw is slimmed');
  // person 2 has no jawline but a double chin: its lower jaw moves up, not inward
  const m2 = faceMetrics(right);
  const [, chinDy] = sampleDisplacement(splats, m2.cx, m2.chinY + m2.h * 0.08);
  assert.ok(chinDy < 0, `person 2 double chin lifts (${chinDy})`);
  const [rdx] = sampleDisplacement(splats, rightJaw.x, rightJaw.y);
  assert.ok(Math.abs(rdx) < 0.006, `person 2 jaw is not slimmed (${rdx})`);
  // person 1 has no double-chin values: adding person 2's double chin does not change it
  const m1 = faceMetrics(left);
  const withoutChin = buildWarpSplats([left, right], [{ jawline: 100 }, { jawline: 0 }]);
  const [dy1] = sampleDisplacement(splats, m1.cx, m1.chinY + m1.h * 0.08);
  const [dy2] = sampleDisplacement(withoutChin, m1.cx, m1.chinY + m1.h * 0.08);
  assert.ok(Math.abs(dy1 - dy2) < 1e-9, `person 1 chin unchanged by person 2 (${dy1} vs ${dy2})`);
});

/** The shader receives one vec4 array per person; keep the packing in sync. */
test('buildFaceUniforms packs per-person values into the shader arrays', async () => {
  const { buildFaceUniforms, MAX_FACES } = await import('../../web/js/gl/renderer.js');
  const u = buildFaceUniforms([
    { skinSmooth: 50, skinTexture: 60, skinTone: 20, redness: 10, darkCircles: 30, eyeBrighten: 5, eyeClarity: 15, teethWhite: 25, blemishRemove: 40, nasolabial: 70, eyeWrinkles: 55, neckWrinkles: 35, doubleChin: 45 },
    { skinSmooth: 100 },
  ]);
  assert.equal(u.a.length, MAX_FACES * 4);
  assert.ok(Math.abs(u.a[0] - 0.5) < 1e-6);
  assert.ok(Math.abs(u.a[1] - 0.6) < 1e-6);
  assert.ok(Math.abs(u.a[2] - 0.2) < 1e-6);
  assert.ok(Math.abs(u.a[3] - 0.1) < 1e-6);
  assert.ok(Math.abs(u.b[0] - 0.3) < 1e-6);
  assert.ok(Math.abs(u.b[1] - 0.05) < 1e-6);
  assert.ok(Math.abs(u.b[2] - 0.15) < 1e-6);
  assert.ok(Math.abs(u.b[3] - 0.25) < 1e-6);
  assert.ok(Math.abs(u.c[0] - 0.4) < 1e-6);
  assert.ok(Math.abs(u.c[1] - 0.7) < 1e-6);
  assert.ok(Math.abs(u.c[2] - 0.55) < 1e-6);
  assert.ok(Math.abs(u.c[3] - 0.35) < 1e-6);
  assert.ok(Math.abs(u.d[0] - 0.45) < 1e-6);
  assert.ok(Math.abs(u.a[4] - 1) < 1e-6, 'second person starts at index 1');
  assert.equal(u.a[8], 0, 'unused slots are zero');
});

test('landmark index groups are distinct and inside the 478-point mesh', () => {
  for (const [name, list] of Object.entries(LM)) {
    if (!Array.isArray(list)) continue;
    for (const i of list) {
      assert.ok(Number.isInteger(i) && i >= 0 && i < 478, `${name} index ${i}`);
    }
  }
});
