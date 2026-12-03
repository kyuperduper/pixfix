/** Test helpers: real + synthetic face landmark sets. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** 478-point MediaPipe face mesh captured from a real portrait (fixture). */
export function realFace() {
  const file = path.join(__dirname, '..', 'fixtures', 'landmarks_portrait.json');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  return raw.map((p) => ({ x: p.x, y: p.y, z: 0 }));
}

/** Mirror pairs used by the jaw deformer. */
export const JAW_PAIRS = [
  [58, 288], [132, 361], [93, 323], [234, 454], [127, 356], [162, 389], [172, 397],
  [136, 365], [150, 379], [149, 378], [176, 400], [148, 377],
];

/** Minimal symmetric face (only the landmarks the jaw deformer needs). */
export function syntheticJawFace() {
  const face = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  face[234] = { x: 0.35, y: 0.5 };
  face[454] = { x: 0.65, y: 0.5 };
  face[10] = { x: 0.5, y: 0.2 };
  face[152] = { x: 0.5, y: 0.78 };
  const coords = {
    58: [0.16, 0.62], 132: [0.15, 0.55], 93: [0.155, 0.58], 127: [0.14, 0.52],
    162: [0.13, 0.48], 172: [0.09, 0.66], 136: [0.11, 0.64], 150: [0.07, 0.70],
    149: [0.08, 0.72], 176: [0.05, 0.74], 148: [0.03, 0.76],
  };
  for (const [left, right] of JAW_PAIRS) {
    const c = coords[left];
    if (!c) continue;
    face[left] = { x: 0.5 - c[0], y: c[1] };
    face[right] = { x: 0.5 + c[0], y: c[1] };
  }
  return face;
}

/** A landscape photo has no face: empty list. */
export const NO_FACE = [];
