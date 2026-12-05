/**
 * Canvas rasterizer for the auto face-part masks.
 * Produces a size×size RGBA canvas where
 *   R = skin (eyes/brows/lips removed, neck included), G = eyes, B = teeth, A = 255
 * and companion canvases:
 *   __under   R = under-eye, G = under-chin shadow
 *   __wrinkle R = nasolabial, G = eye wrinkles, B = neck wrinkles, A = 255
 *   __index   R = per-person index code (0 = none, (i+1)/16), G/B = 0, A = 255
 */
import { buildMaskShapes, buildMaskShapesForFaces, expandPolygon } from '../core/mask_shapes.js';

export const MASK_SIZE = 512;
export const FACE_INDEX_STEPS = 16;

function canvas(size) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  return c;
}

function tracePolygon(ctx, polygon, size) {
  if (!polygon || polygon.length < 3) return false;
  ctx.beginPath();
  ctx.moveTo(polygon[0].x * size, polygon[0].y * size);
  for (let i = 1; i < polygon.length; i++) ctx.lineTo(polygon[i].x * size, polygon[i].y * size);
  ctx.closePath();
  return true;
}

function fillEllipses(ctx, ellipses, size) {
  for (const e of ellipses || []) {
    if (!e || !Number.isFinite(e.rx)) continue;
    ctx.beginPath();
    ctx.ellipse(e.x * size, e.y * size, e.rx * size, e.ry * size, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** Rasterize one binary channel with a soft edge. */
function channel(size, draw, blur) {
  const tmp = canvas(size);
  const tctx = tmp.getContext('2d', { willReadFrequently: true });
  tctx.fillStyle = '#000';
  tctx.fillRect(0, 0, size, size);
  tctx.fillStyle = '#fff';
  draw(tctx, size);
  if (!blur) return tmp;
  const out = canvas(size);
  const octx = out.getContext('2d', { willReadFrequently: true });
  octx.fillStyle = '#000';
  octx.fillRect(0, 0, size, size);
  octx.filter = `blur(${blur}px)`;
  octx.drawImage(tmp, 0, 0);
  octx.filter = 'none';
  return out;
}

function readChannel(cnv) {
  return cnv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cnv.width, cnv.height).data;
}

/** Pack 1..4 grayscale channels into an RGBA canvas (alpha kept at 255). */
function packChannels(size, channels) {
  const out = canvas(size);
  const octx = out.getContext('2d', { willReadFrequently: true });
  const img = octx.createImageData(size, size);
  const sources = channels.map((c) => (c ? readChannel(c) : null));
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = sources[0] ? sources[0][i] : 0;
    img.data[i + 1] = sources[1] ? sources[1][i] : 0;
    img.data[i + 2] = sources[2] ? sources[2][i] : 0;
    img.data[i + 3] = 255;
  }
  octx.putImageData(img, 0, 0);
  return out;
}

/**
 * @param {Array<Array<{x:number,y:number}>>} faces landmark sets (normalized)
 * @returns {HTMLCanvasElement} RGBA mask canvas (or a blank one when no face)
 */
export function renderMaskCanvas(faces, size = MASK_SIZE) {
  const list = (faces || []).filter((f) => Array.isArray(f) && f.length >= 400);
  const shapes = buildMaskShapesForFaces(list);
  const perFace = list.map((lm) => {
    const s = buildMaskShapes(lm);
    return {
      skinExpanded: expandPolygon(s.skin, 1.12),
      neck: s.neck && s.neck.length ? [s.neck] : [],
    };
  });

  const skinC = channel(size, (ctx, s) => {
    for (const poly of shapes.skin) {
      if (tracePolygon(ctx, poly, s)) ctx.fill();
    }
    for (const poly of shapes.neck || []) {
      if (tracePolygon(ctx, poly, s)) ctx.fill();
    }
    ctx.globalCompositeOperation = 'destination-out';
    for (const poly of shapes.holes) {
      if (tracePolygon(ctx, poly, s)) ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  }, size * 0.012);

  const eyeC = channel(size, (ctx, s) => {
    for (const poly of shapes.eyes) {
      if (tracePolygon(ctx, poly, s)) ctx.fill();
    }
  }, size * 0.004);

  const teethC = channel(size, (ctx, s) => {
    for (const poly of shapes.teeth) {
      if (tracePolygon(ctx, poly, s)) ctx.fill();
    }
  }, size * 0.003);

  const underC = channel(size, (ctx, s) => {
    fillEllipses(ctx, shapes.underEye, s);
  }, size * 0.012);

  const chinShadowC = channel(size, (ctx, s) => {
    fillEllipses(ctx, shapes.chinShadow, s);
  }, size * 0.010);

  const out = packChannels(size, [skinC, eyeC, teethC]);
  out.__shapes = shapes;

  // under-eye (R) + under-chin shadow (G)
  out.__under = packChannels(size, [underC, chinShadowC]);

  const nasoC = channel(size, (ctx, s) => {
    for (const poly of shapes.nasolabial || []) {
      if (tracePolygon(ctx, poly, s)) ctx.fill();
    }
  }, size * 0.0025);
  const eyeWrinkleC = channel(size, (ctx, s) => {
    fillEllipses(ctx, shapes.eyeWrinkles, s);
  });
  const neckWrinkleC = channel(size, (ctx, s) => {
    fillEllipses(ctx, shapes.neckWrinkles, s);
  }, size * 0.006);
  out.__wrinkle = packChannels(size, [nasoC, eyeWrinkleC, neckWrinkleC]);

  // per-person index (one flat gray value per face region, includes neck + features)
  const indexCanvas = canvas(size);
  const ictx = indexCanvas.getContext('2d', { willReadFrequently: true });
  ictx.fillStyle = '#000';
  ictx.fillRect(0, 0, size, size);
  list.forEach((lm, i) => {
    const s = perFace[i];
    const value = Math.min(255, (i + 1) * FACE_INDEX_STEPS);
    ictx.fillStyle = `rgb(${value},${value},${value})`;
    for (const poly of [s.skinExpanded, ...s.neck]) {
      if (tracePolygon(ictx, poly, size)) ictx.fill();
    }
  });
  out.__index = packChannels(size, [indexCanvas]);

  return out;
}

/** Blank mask (no face detected) — all channels zero. */
export function blankMaskCanvas(size = MASK_SIZE) {
  const c = canvas(size);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  c.__under = c;
  c.__wrinkle = c;
  c.__index = c;
  return c;
}
