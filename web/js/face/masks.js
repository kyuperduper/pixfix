/**
 * Canvas rasterizer for the auto face-part masks.
 * Produces a size×size RGBA canvas where
 *   R = skin (eyes/brows/lips removed), G = eyes, B = teeth, A = under-eye.
 */
import { buildMaskShapesForFaces } from '../core/mask_shapes.js';

export const MASK_SIZE = 512;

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

/**
 * @param {Array<Array<{x:number,y:number}>>} faces landmark sets (normalized)
 * @returns {HTMLCanvasElement} RGBA mask canvas (or a blank one when no face)
 */
export function renderMaskCanvas(faces, size = MASK_SIZE) {
  const shapes = buildMaskShapesForFaces(faces || []);

  const skinC = channel(size, (ctx, s) => {
    for (const poly of shapes.skin) {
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
    for (const e of shapes.underEye) {
      ctx.beginPath();
      ctx.ellipse(e.x * s, e.y * s, e.rx * s, e.ry * s, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }, size * 0.012);

  const out = canvas(size);
  const octx = out.getContext('2d', { willReadFrequently: true });
  const img = octx.createImageData(size, size);
  const sData = readChannel(skinC);
  const eData = readChannel(eyeC);
  const tData = readChannel(teethC);
  const uData = readChannel(underC);
  // NOTE: alpha must stay 255 — with alpha 0 the canvas backing store is
  // premultiplied and the R/G/B mask values would be lost on upload.
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = sData[i];
    img.data[i + 1] = eData[i];
    img.data[i + 2] = tData[i];
    img.data[i + 3] = 255;
  }
  octx.putImageData(img, 0, 0);

  // under-eye lives in its own single channel texture
  const underTex = canvas(size);
  const uctx = underTex.getContext('2d', { willReadFrequently: true });
  const uImg = uctx.createImageData(size, size);
  for (let i = 0; i < uImg.data.length; i += 4) {
    uImg.data[i] = uData[i];
    uImg.data[i + 1] = uData[i];
    uImg.data[i + 2] = uData[i];
    uImg.data[i + 3] = 255;
  }
  uctx.putImageData(uImg, 0, 0);

  out.__shapes = shapes;
  out.__under = underTex;
  return out;
}

/** Blank mask (no face detected) — all channels zero. */
export function blankMaskCanvas(size = MASK_SIZE) {
  const c = canvas(size);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  c.__under = c;
  return c;
}
