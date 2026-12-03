/**
 * Auto face-part masks: pure geometry in normalized image coordinates.
 * The rasterizer (face/masks.js) turns these shapes into an RGBA mask texture:
 *   R = skin, G = eyes, B = teeth, A = under-eye
 */
import { LM, avg, dist } from './warp.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Convex hull (Andrew monotone chain). */
export function convexHull(points) {
  const pts = points.filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y))
    .map((p) => [p.x, p.y])
    .sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  if (pts.length < 3) return pts.map(([x, y]) => ({ x, y }));
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper].map(([x, y]) => ({ x, y }));
}

export function polygonCentroid(poly) {
  let x = 0, y = 0;
  for (const p of poly) { x += p.x; y += p.y; }
  return { x: x / Math.max(1, poly.length), y: y / Math.max(1, poly.length) };
}

/** Scale a polygon around its centroid. */
export function expandPolygon(poly, factor = 1) {
  const c = polygonCentroid(poly);
  return poly.map((p) => ({ x: c.x + (p.x - c.x) * factor, y: c.y + (p.y - c.y) * factor }));
}

export function polygonArea(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) / 2;
}

function points(lm, indices) {
  return indices.map((i) => lm[i]).filter(Boolean).map((p) => ({ x: p.x, y: p.y }));
}

/** Accept either a single polygon or a list of polygons. */
function normalizePolygons(value) {
  if (!Array.isArray(value) || !value.length) return [];
  return typeof value[0]?.x === 'number' ? [value] : value;
}

/**
 * Build the mask shapes for one face.
 * @param {Array<{x:number,y:number}>} lm 468/478 landmarks, normalized
 */
export function buildMaskShapes(lm) {
  const oval = points(lm, LM.FACE_OVAL);
  const eyeL = points(lm, LM.LEFT_EYE);
  const eyeR = points(lm, LM.RIGHT_EYE);
  const browL = points(lm, LM.LEFT_BROW);
  const browR = points(lm, LM.RIGHT_BROW);
  const lips = points(lm, LM.LIPS_OUTER);
  const lipsInner = points(lm, LM.LIPS_INNER);
  const faceW = Math.max(0.02, dist(lm[234] || { x: 0.35, y: 0.5 }, lm[454] || { x: 0.65, y: 0.5 }));

  const eyeLC = avg(lm, LM.LEFT_EYE);
  const eyeRC = avg(lm, LM.RIGHT_EYE);
  const eyeW = Math.max(0.01, dist(lm[33] || eyeLC, lm[133] || eyeLC));

  // mouth openness gates the teeth mask
  const innerH = dist(lm[13] || { x: 0, y: 0 }, lm[14] || { x: 0, y: 0 });
  const innerW = Math.max(0.01, dist(lm[78] || { x: 0, y: 0 }, lm[308] || { x: 0, y: 0 }));
  const mouthOpen = innerH / innerW > 0.14;

  const shapes = {
    skin: expandPolygon(oval, 1.04),
    holes: [
      expandPolygon(eyeL, 1.35),
      expandPolygon(eyeR, 1.35),
      expandPolygon(convexHull(browL), 1.55),
      expandPolygon(convexHull(browR), 1.55),
      expandPolygon(lips, 1.08),
    ].filter((p) => p.length >= 3),
    eyes: [expandPolygon(eyeL, 1.12), expandPolygon(eyeR, 1.12)].filter((p) => p.length >= 3),
    teeth: mouthOpen ? expandPolygon(lipsInner, 0.92) : [],
    underEye: [
      { x: eyeLC.x, y: eyeLC.y + eyeW * 0.62, rx: eyeW * 0.46, ry: eyeW * 0.26 },
      { x: eyeRC.x, y: eyeRC.y + eyeW * 0.62, rx: eyeW * 0.46, ry: eyeW * 0.26 },
    ],
    cheeks: [
      { x: eyeLC.x - faceW * 0.16, y: eyeLC.y + eyeW * 1.1, r: eyeW * 0.55 },
      { x: eyeRC.x + faceW * 0.16, y: eyeRC.y + eyeW * 1.1, r: eyeW * 0.55 },
    ],
    landmarks: { eyeLC, eyeRC, eyeW, mouthOpen, innerH, innerW },
  };
  return shapes;
}

/** Union shapes of several faces (group photos). */
export function buildMaskShapesForFaces(faces) {
  const all = { skin: [], holes: [], eyes: [], teeth: [], underEye: [], cheeks: [] };
  for (const lm of faces || []) {
    if (!Array.isArray(lm) || lm.length < 400) continue;
    const s = buildMaskShapes(lm);
    all.skin.push(s.skin);
    all.holes.push(...s.holes);
    all.eyes.push(...s.eyes);
    if (s.teeth.length) all.teeth.push(s.teeth);
    all.underEye.push(...s.underEye);
    all.cheeks.push(...s.cheeks);
  }
  return all;
}

/**
 * Rasterize shapes into an RGBA Uint8ClampedArray of size².
 * R skin, G eyes, B teeth, A under-eye. Pure (no canvas needed) — used by tests
 * to verify that masks cover the face and exclude the eyes/lips.
 */
export function rasterizeMasks(shapes, size = 256) {
  const data = new Uint8ClampedArray(size * size * 4);
  const px = (poly) => poly.map((p) => ({ x: p.x * size, y: p.y * size }));

  const inPoly = (x, y, poly) => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i];
      const b = poly[j];
      if (((a.y > y) !== (b.y > y)) && (x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x)) {
        inside = !inside;
      }
    }
    return inside;
  };

  const skins = normalizePolygons(shapes.skin).map(px);
  const holes = normalizePolygons(shapes.holes).map(px);
  const eyes = normalizePolygons(shapes.eyes).map(px);
  const teeth = normalizePolygons(shapes.teeth).map(px);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cx = x + 0.5;
      const cy = y + 0.5;
      const i = (y * size + x) * 4;
      let skin = 0;
      for (const poly of skins) if (inPoly(cx, cy, poly)) { skin = 1; break; }
      if (skin) {
        for (const poly of holes) if (inPoly(cx, cy, poly)) { skin = 0; break; }
      }
      let eye = 0;
      for (const poly of eyes) if (inPoly(cx, cy, poly)) { eye = 1; break; }
      let tooth = 0;
      for (const poly of teeth) if (inPoly(cx, cy, poly)) { tooth = 1; break; }
      let under = 0;
      for (const e of shapes.underEye || []) {
        const nx = (cx / size - e.x) / e.rx;
        const ny = (cy / size - e.y) / e.ry;
        if (nx * nx + ny * ny <= 1) { under = 1; break; }
      }
      data[i] = skin ? 255 : 0;
      data[i + 1] = eye ? 255 : 0;
      data[i + 2] = tooth ? 255 : 0;
      data[i + 3] = under ? 255 : 0;
    }
  }
  return data;
}

export function maskCoverage(shapes, size = 128) {
  const data = rasterizeMasks(shapes, size);
  let skin = 0, eye = 0, teeth = 0, under = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] > 127) skin++;
    if (data[i + 1] > 127) eye++;
    if (data[i + 2] > 127) teeth++;
    if (data[i + 3] > 127) under++;
  }
  const total = size * size;
  return {
    skin: skin / total, eye: eye / total, teeth: teeth / total, underEye: under / total,
  };
}

export { clamp };
