/**
 * Reference math for the retouch shaders (blemish / wrinkle / shadow).
 * The GLSL in gl/shaders.js mirrors these formulas; keeping them here makes the
 * behaviour unit-testable in node without a GPU.
 */

export const LUMA_R = 0.2126;
export const LUMA_G = 0.7152;
export const LUMA_B = 0.0722;

export function clamp01(v) {
  return Math.min(1, Math.max(0, v));
}

export function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function luma(r, g, b) {
  return LUMA_R * r + LUMA_G * g + LUMA_B * b;
}

/** Red excess used to spot reddish blemishes (same as the shader). */
export function redExcess(r, g, b) {
  return Math.max(0, r - 0.5 * (g + b));
}

/**
 * How strongly a pixel is treated as a blemish.
 * @param {{hfLuma:number, redExcess:number, amount:number}} o
 *   hfLuma  high-frequency luminance (pixel − local mean); negative = darker spot
 *   redExcess red−green/blue excess of the pixel
 *   amount   slider 0..1
 * @returns {number} 0..1 correction weight
 */
export function blemishResponse({ hfLuma = 0, redExcess: red = 0, amount = 0 } = {}) {
  const darkSpot = smoothstep(0, 0.055, -hfLuma);
  const redSpot = smoothstep(0.02, 0.12, red);
  return clamp01(darkSpot + 0.7 * redSpot) * clamp01(amount);
}

/**
 * How much a pixel's dark wrinkle line is lifted toward the local tone.
 * Bright texture (positive hf) is left untouched so skin detail survives.
 */
export function wrinkleLift({ hfLuma = 0, amount = 0 } = {}) {
  const shadowLine = smoothstep(0, 0.025, -hfLuma);
  return shadowLine * clamp01(amount) * 0.85;
}

/** Soft lift of the shadow under the jaw for the double-chin treatment. */
export function chinShadowLift({ luma: pixelLuma = 0.5, mask = 0, amount = 0 } = {}) {
  const shadow = 1 - smoothstep(0.0, 0.55, pixelLuma);
  return clamp01(mask) * clamp01(amount) * shadow * 0.20;
}
