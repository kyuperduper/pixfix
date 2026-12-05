import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeSpot, normalizeSpots, clampSpotRadius, spotPixelRadius,
  pickDonorPatch, healSpotInData, applySpotsToData, DEFAULT_SPOT_RADIUS,
} from '../../web/js/core/heal.js';

function makeBuffer(width, height, fill = [200, 160, 140, 255]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = fill[0];
    data[i + 1] = fill[1];
    data[i + 2] = fill[2];
    data[i + 3] = fill[3];
  }
  return data;
}

function addTexture(data, width, height, seed = 1) {
  let s = seed;
  const rnd = () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const n = (rnd() - 0.5) * 24;
      data[i] = Math.max(0, Math.min(255, data[i] + n));
      data[i + 1] = Math.max(0, Math.min(255, data[i + 1] + n));
      data[i + 2] = Math.max(0, Math.min(255, data[i + 2] + n));
    }
  }
}

function addSpot(data, width, height, cx, cy, r, color = [150, 40, 45]) {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d > r) continue;
      const i = (y * width + x) * 4;
      const k = 1 - (d / r) * 0.4;
      data[i] = data[i] * (1 - k) + color[0] * k;
      data[i + 1] = data[i + 1] * (1 - k) + color[1] * k;
      data[i + 2] = data[i + 2] * (1 - k) + color[2] * k;
    }
  }
}

const meanOf = (data, width, height, cx, cy, r) => {
  let n = 0;
  let sum = [0, 0, 0];
  for (let y = Math.max(0, cy - r); y <= Math.min(height - 1, cy + r); y++) {
    for (let x = Math.max(0, cx - r); x <= Math.min(width - 1, cx + r); x++) {
      if (Math.hypot(x - cx, y - cy) > r) continue;
      const i = (y * width + x) * 4;
      sum[0] += data[i];
      sum[1] += data[i + 1];
      sum[2] += data[i + 2];
      n += 1;
    }
  }
  return sum.map((v) => v / n);
};

test('spot records are clamped and sanitized', () => {
  const spot = normalizeSpot({ x: 0.5, y: 0.4, r: 0.02 });
  assert.deepEqual(spot, { x: 0.5, y: 0.4, r: 0.02 });
  assert.equal(normalizeSpot({ x: 'nope', y: 0.2 }), null);
  assert.equal(normalizeSpot(null), null);
  assert.equal(normalizeSpot({ x: 4, y: 0.2 }), null);
  assert.equal(normalizeSpot({ x: 0.5, y: 0.5 }).r, DEFAULT_SPOT_RADIUS);
  assert.equal(clampSpotRadius(0), DEFAULT_SPOT_RADIUS);
  assert.equal(clampSpotRadius(10), 0.08);
  assert.deepEqual(normalizeSpots([null, { x: 0.1, y: 0.1, r: 0.01 }]).length, 1);
  assert.equal(spotPixelRadius({ r: 0.01 }, 1000, 500), 10);
});

test('the donor patch is chosen from surrounding skin, not from a bright corner', () => {
  const w = 80;
  const h = 80;
  const data = makeBuffer(w, h, [190, 150, 130, 255]);
  // bright region on the left, spot in the darker right half
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < 30; x++) {
      const i = (y * w + x) * 4;
      data[i] = 250; data[i + 1] = 245; data[i + 2] = 240;
    }
  }
  addTexture(data, w, h, 7);
  addSpot(data, w, h, 55, 40, 6);
  const donor = pickDonorPatch(data, w, h, 55, 40, 6);
  assert.ok(donor);
  assert.ok(donor.dx > -20, `donor should not come from the bright left strip (dx=${donor.dx})`);
  assert.ok(donor.mean[0] < 220, `donor tone ${donor.mean[0]} should match the dark skin`);
});

test('healSpotInData removes the blemish while leaving the rest of the pixels untouched', () => {
  const w = 72;
  const h = 72;
  const data = makeBuffer(w, h, [200, 160, 140, 255]);
  addTexture(data, w, h, 3);
  addSpot(data, w, h, 36, 36, 6);
  const beforeCorner = Array.from(data.slice(0, 4));
  const beforeSpot = meanOf(data, w, h, 36, 36, 4);
  assert.ok(beforeSpot[1] < 120, 'spot is clearly darker/greener than skin');

  const res = healSpotInData(data, w, h, { x: 36, y: 36, r: 6 });
  assert.ok(res.pixels > 80, `${res.pixels} pixels healed`);
  const afterSpot = meanOf(data, w, h, 36, 36, 4);
  const skin = meanOf(data, w, h, 36, 52, 3);
  assert.ok(afterSpot[1] > beforeSpot[1] + 25, `green ${beforeSpot[1]} → ${afterSpot[1]}`);
  for (let k = 0; k < 3; k++) {
    assert.ok(Math.abs(afterSpot[k] - skin[k]) < 30, `healed tone ${afterSpot} vs skin ${skin}`);
  }
  assert.deepEqual(Array.from(data.slice(0, 4)), beforeCorner, 'pixels far from the spot are untouched');
});

test('healing is deterministic and keeps the original spot list untouched', () => {
  const build = () => {
    const data = makeBuffer(60, 60, [210, 170, 150, 255]);
    addTexture(data, 60, 60, 11);
    addSpot(data, 60, 60, 30, 30, 5);
    return data;
  };
  const a = build();
  const b = build();
  healSpotInData(a, 60, 60, { x: 30, y: 30, r: 5 });
  healSpotInData(b, 60, 60, { x: 30, y: 30, r: 5 });
  assert.deepEqual(Array.from(a), Array.from(b));

  const spots = [{ x: 0.5, y: 0.5, r: 0.03 }];
  const snapshot = JSON.stringify(spots);
  applySpotsToData(build(), 60, 60, spots);
  assert.equal(JSON.stringify(spots), snapshot);
});

test('applySpotsToData applies every spot and ignores invalid ones', () => {
  const data = makeBuffer(64, 64, [205, 165, 145, 255]);
  addTexture(data, 64, 64, 5);
  addSpot(data, 64, 64, 20, 20, 5);
  addSpot(data, 64, 64, 44, 44, 5);
  const { spots, pixels } = applySpotsToData(data, 64, 64, [
    { x: 20 / 64, y: 20 / 64, r: 5 / 64 },
    { x: 44 / 64, y: 44 / 64, r: 5 / 64 },
    { x: -1, y: 0, r: 0.01 },
  ]);
  assert.equal(spots, 2);
  assert.ok(pixels > 100);
  const a = meanOf(data, 64, 64, 20, 20, 3);
  const b = meanOf(data, 64, 64, 44, 44, 3);
  assert.ok(a[1] > 130 && b[1] > 130, `${a} ${b}`);
});

test('a spot on the image border still heals (flat fill fallback)', () => {
  const w = 48;
  const h = 48;
  const data = makeBuffer(w, h, [198, 158, 138, 255]);
  addTexture(data, w, h, 9);
  addSpot(data, w, h, 2, 2, 5);
  const before = meanOf(data, w, h, 2, 2, 3);
  healSpotInData(data, w, h, { x: 2, y: 2, r: 5 });
  const after = meanOf(data, w, h, 4, 4, 3);
  assert.ok(after[1] > before[1], `${before} → ${after}`);
});
