/**
 * Body / head shape deformation from pose landmarks (pure math, unit tested).
 *
 * `PoseLandmarker` returns 33 normalized landmarks per person. The functions
 * here turn them (plus the body parameters) into the same gaussian "splats" the
 * face warp uses, so the GPU mesh pass needs no extra work.
 *
 * Every helper is defensive: a missing person, a half-visible body or a photo
 * without a pose simply yields fewer (or zero) splats.
 */
import { LM, dist } from './warp.js';

/* MediaPipe Pose landmark indices used by the body tools. */
export const POSE = Object.freeze({
  NOSE: 0,
  LEFT_EAR: 7,
  RIGHT_EAR: 8,
  LEFT_SHOULDER: 11,
  RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13,
  RIGHT_ELBOW: 14,
  LEFT_WRIST: 15,
  RIGHT_WRIST: 16,
  LEFT_HIP: 23,
  RIGHT_HIP: 24,
  LEFT_KNEE: 25,
  RIGHT_KNEE: 26,
  LEFT_ANKLE: 27,
  RIGHT_ANKLE: 28,
});

const MIN_VISIBILITY = 0.35;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Landmark accessor that hides points the model is not confident about. */
export function visiblePoint(landmarks, index, minVisibility = MIN_VISIBILITY) {
  const p = landmarks?.[index];
  if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
  const v = p.visibility === undefined ? 1 : p.visibility;
  return v >= minVisibility ? p : null;
}

/** Landmark that is both confident and inside the photo frame. */
export function framePoint(landmarks, index, minVisibility = MIN_VISIBILITY) {
  const p = visiblePoint(landmarks, index, minVisibility);
  if (!p) return null;
  return (p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1) ? p : null;
}

/** How many of the body landmarks are usable (0 = no pose). */
export function visibleCount(landmarks) {
  if (!Array.isArray(landmarks)) return 0;
  let n = 0;
  for (let i = 0; i < landmarks.length; i++) if (visiblePoint(landmarks, i)) n += 1;
  return n;
}

/** A pose is usable when the upper body (shoulders + hips or knees) is visible. */
export function hasUsablePose(landmarks) {
  if (!Array.isArray(landmarks) || landmarks.length < 29) return false;
  const shoulders = visiblePoint(landmarks, POSE.LEFT_SHOULDER)
    && visiblePoint(landmarks, POSE.RIGHT_SHOULDER);
  const hips = visiblePoint(landmarks, POSE.LEFT_HIP) && visiblePoint(landmarks, POSE.RIGHT_HIP);
  const knees = visiblePoint(landmarks, POSE.LEFT_KNEE) || visiblePoint(landmarks, POSE.RIGHT_KNEE);
  return Boolean(shoulders || hips || knees);
}

function makeSplatter() {
  const out = [];
  return {
    out,
    push(x, y, rx, ry, dx, dy) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return;
      out.push({ x, y, rx: Math.max(0.006, rx), ry: Math.max(0.006, ry), dx, dy });
    },
  };
}

function amp(params, key, lo = 0, hi = 1) {
  return clamp((params?.[key] || 0) / 100, lo, hi);
}

/**
 * Head size: radial expansion / contraction of the head around the face centre.
 * Works with face landmarks alone, so it also runs when no pose was found.
 * @param faces landmark sets (normalized)
 * @param params photo parameters (headSize -50..50)
 * @param pose optional pose landmarks (adds the ears to the scale)
 */
export function buildHeadSplats(faces, params = {}, pose = null) {
  const amount = clamp((params?.headSize || 0) / 100, -0.5, 0.5);
  if (Math.abs(amount) < 0.005) return [];
  const { out } = makeSplatter();
  const k = amount * 0.17; // ±0.085 linear scale at full slider travel

  for (const lm of faces || []) {
    if (!Array.isArray(lm) || lm.length < 400) continue;
    const left = lm[234] || { x: 0.4, y: 0.5 };
    const right = lm[454] || { x: 0.6, y: 0.5 };
    const top = lm[10] || { x: 0.5, y: 0.25 };
    const chin = lm[152] || { x: 0.5, y: 0.75 };
    const cx = (left.x + right.x) / 2;
    const cy = (top.y + chin.y) / 2;
    const w = Math.max(0.04, dist(left, right));
    const h = Math.max(0.05, dist(top, chin));
    // one radial scale field over the whole head (hair included): no local
    // distortion of the features, the head simply gets bigger or smaller
    out.push({
      x: cx,
      y: cy,
      rx: w * 0.95,
      ry: h * 0.70,
      dx: 0,
      dy: 0,
      scale: k,
    });
    if (Array.isArray(pose) && pose.length >= 29) {
      const ears = [visiblePoint(pose, POSE.LEFT_EAR), visiblePoint(pose, POSE.RIGHT_EAR)]
        .filter(Boolean);
      if (ears.length) {
        const ex = ears.reduce((a, p) => a + p.x, 0) / ears.length;
        const ey = ears.reduce((a, p) => a + p.y, 0) / ears.length;
        const halfW = Math.max(0.04, Math.abs(ears[0].x - cx), ears.length > 1 ? Math.abs(ears[1].x - cx) : 0);
        out.push({
          x: (ex + cx) / 2,
          y: (ey + cy) / 2,
          rx: Math.max(w * 0.55, halfW * 1.1),
          ry: Math.max(h * 0.5, halfW * 0.9),
          dx: 0,
          dy: 0,
          scale: k * 0.5,
        });
      }
    }
  }
  return out;
}

/**
 * Shoulders / trapezius, waist and limb slimming from pose landmarks.
 * @returns {Array<{x:number,y:number,rx:number,ry:number,dx:number,dy:number}>}
 */
export function buildBodySplats(pose, params = {}) {
  if (!hasUsablePose(pose)) return [];
  const { out, push } = makeSplatter();
  const shoulderAmt = amp(params, 'shoulderLine');
  const waistAmt = amp(params, 'waistSlim');
  const limbAmt = amp(params, 'limbSlim');
  if (shoulderAmt < 0.005 && waistAmt < 0.005 && limbAmt < 0.005) return [];

  const ls = framePoint(pose, POSE.LEFT_SHOULDER);
  const rs = framePoint(pose, POSE.RIGHT_SHOULDER);
  const lh = framePoint(pose, POSE.LEFT_HIP);
  const rh = framePoint(pose, POSE.RIGHT_HIP);
  const nose = framePoint(pose, POSE.NOSE);

  const shoulderW = ls && rs ? Math.max(0.05, dist(ls, rs)) : 0.3;
  const cx = ls && rs ? (ls.x + rs.x) / 2 : nose?.x ?? 0.5;

  // --- shoulders / trapezius: flatten the slope, bring the corners in ---
  if (shoulderAmt > 0.005 && ls && rs) {
    const r = shoulderW * 0.30;
    const neckBase = nose
      ? { x: cx, y: nose.y + shoulderW * 0.22 }
      : { x: cx, y: Math.min(ls.y, rs.y) - shoulderW * 0.10 };
    for (const [shoulder, side] of [[ls, Math.sign(ls.x - cx) || -1], [rs, Math.sign(rs.x - cx) || 1]]) {
      push(shoulder.x, shoulder.y, r, shoulderW * 0.20,
        (cx - shoulder.x) * 0.16 * shoulderAmt,
        Math.max(0, neckBase.y - shoulder.y) * 0.05 * shoulderAmt);
      // trapezius slope: halfway between neck base and the shoulder tip
      const mid = { x: (neckBase.x + shoulder.x) / 2, y: (neckBase.y + shoulder.y) / 2 };
      push(mid.x, mid.y, shoulderW * 0.16, shoulderW * 0.14,
        -side * shoulderW * 0.045 * shoulderAmt,
        shoulderW * 0.02 * shoulderAmt);
    }
  }

  // --- waist: pinch the flanks between the ribs and the hips ---
  if (waistAmt > 0.005 && ls && rs && lh && rh) {
    const hipW = Math.max(0.05, dist(lh, rh));
    const wcx = (lh.x + rh.x) / 2;
    const flankL = {
      x: ls.x + (lh.x - ls.x) * 0.62,
      y: ls.y + (lh.y - ls.y) * 0.62,
    };
    const flankR = {
      x: rs.x + (rh.x - rs.x) * 0.62,
      y: rs.y + (rh.y - rs.y) * 0.62,
    };
    for (const flank of [flankL, flankR]) {
      push(flank.x, flank.y, hipW * 0.22, hipW * 0.26,
        (wcx - flank.x) * 0.17 * waistAmt, 0);
    }
  }

  // --- arms and legs: squeeze each limb towards its own centre line ---
  if (limbAmt > 0.005) {
    const segments = [
      [POSE.LEFT_SHOULDER, POSE.LEFT_ELBOW, 'arm'],
      [POSE.LEFT_ELBOW, POSE.LEFT_WRIST, 'arm'],
      [POSE.RIGHT_SHOULDER, POSE.RIGHT_ELBOW, 'arm'],
      [POSE.RIGHT_ELBOW, POSE.RIGHT_WRIST, 'arm'],
      [POSE.LEFT_HIP, POSE.LEFT_KNEE, 'leg'],
      [POSE.LEFT_KNEE, POSE.LEFT_ANKLE, 'leg'],
      [POSE.RIGHT_HIP, POSE.RIGHT_KNEE, 'leg'],
      [POSE.RIGHT_KNEE, POSE.RIGHT_ANKLE, 'leg'],
    ];
    for (const [aIdx, bIdx, kind] of segments) {
      const a = framePoint(pose, aIdx);
      const b = framePoint(pose, bIdx);
      if (!a || !b) continue;
      const len = dist(a, b);
      if (len < 0.02) continue;
      const tx = (b.x - a.x) / len;
      const ty = (b.y - a.y) / len;
      const nx = -ty;
      const ny = tx;
      const r = (kind === 'arm' ? 0.034 : 0.052) * Math.max(0.85, len / 0.25);
      const shift = r * 0.42 * limbAmt;
      for (const t of [0.3, 0.5, 0.7]) {
        const cxp = a.x + (b.x - a.x) * t;
        const cyp = a.y + (b.y - a.y) * t;
        push(cxp + nx * r, cyp + ny * r, r * 0.9, r * 0.9, -nx * shift, -ny * shift);
        push(cxp - nx * r, cyp - ny * r, r * 0.9, r * 0.9, nx * shift, ny * shift);
      }
    }
  }

  return out;
}

/** Combined body + head splats for one photo. */
export function buildBodyAndHeadSplats(faces, params = {}, pose = null) {
  return [...buildHeadSplats(faces, params, pose), ...buildBodySplats(pose, params)];
}
