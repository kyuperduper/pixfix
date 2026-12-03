/**
 * GLSL ES 3.0 shader sources for the XynxPix WebGL2 pipeline.
 *
 * Pass 1  mesh.vert/frag   — GPU grid mesh warp of the source image (landmark driven)
 * Pass 2  blur.frag        — separable gaussian at 1/4 resolution (skin low-frequency)
 * Pass 3  composite.frag   — masks, frequency-separation skin, eyes/teeth, grade,
 *                            vignette/grain, before/after split
 */

export const FULLSCREEN_VERT = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main(){
  vUv = aPos * 0.5 + 0.5;
  vUv.y = 1.0 - vUv.y;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

export const MESH_VERT = `#version 300 es
in vec2 aPos;   // clip space (-1..1)
in vec2 aUv;    // image uv (0..1, top-left origin)
out vec2 vUv;
void main(){
  vUv = aUv;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

export const MESH_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
out vec4 fragColor;
void main(){
  fragColor = vec4(texture(uTex, vUv).rgb, 1.0);
}`;

export const BLUR_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uStep;   // texel step * direction
out vec4 fragColor;
void main(){
  // 9-tap gaussian (sigma ~ 2.2 texels at quarter resolution)
  vec3 c = texture(uTex, vUv).rgb * 0.2270;
  c += (texture(uTex, vUv + uStep * 1.0).rgb + texture(uTex, vUv - uStep * 1.0).rgb) * 0.1945;
  c += (texture(uTex, vUv + uStep * 2.0).rgb + texture(uTex, vUv - uStep * 2.0).rgb) * 0.1216;
  c += (texture(uTex, vUv + uStep * 3.0).rgb + texture(uTex, vUv - uStep * 3.0).rgb) * 0.0540;
  c += (texture(uTex, vUv + uStep * 4.0).rgb + texture(uTex, vUv - uStep * 4.0).rgb) * 0.0162;
  fragColor = vec4(c, 1.0);
}`;

export const COMPOSITE_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uWarp;   // warped image (full res)
uniform sampler2D uBlur;   // low frequency of warped image
uniform sampler2D uMask;   // R skin, G eyes, B teeth
uniform sampler2D uUnder;  // under-eye shadow mask
uniform sampler2D uSrc;    // original, untouched (for before/after)

uniform vec2  uTexel;      // 1 / target size
uniform vec2  uSize;       // target size in px
uniform float uSplit;      // x of the compare divider (0 = off)
uniform float uShowOrig;   // 1 = show original everywhere
uniform float uSeed;

// grade
uniform float uExposure, uContrast, uHighlights, uShadows;
uniform float uTemp, uTint, uSat, uClarity, uVignette, uGrain;
// face
uniform float uSmooth, uTexture, uTone, uRedness, uDark;
uniform float uEyeBright, uEyeClarity, uTeeth;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

float hash21(vec2 p){
  p = fract(p * vec2(123.34, 345.45));
  p += dot(p, p + 34.345);
  return fract(p.x * p.y);
}

void main(){
  vec2 uv = vUv;

  if (uShowOrig > 0.5 || uv.x < uSplit) {
    fragColor = vec4(texture(uSrc, uv).rgb, 1.0);
    return;
  }

  vec3 c  = texture(uWarp, uv).rgb;
  vec3 lo = texture(uBlur, uv).rgb;
  vec4 m  = texture(uMask, uv);

  float skin = clamp(m.r, 0.0, 1.0);

  // ---- skin: frequency separation (low freq stays, high freq attenuated) ----
  vec3 hf  = c - lo;
  vec3 res = c - hf * (uSmooth * (1.0 - uTexture * 0.82) * skin);
  res = mix(res, lo, uTone * 0.22 * skin);

  // ---- redness / blotch reduction inside skin ----
  float red = max(0.0, res.r - 0.5 * (res.g + res.b));
  res.r -= red * (uRedness * 0.85) * skin;
  res.g += red * (uRedness * 0.10) * skin;

  // ---- under-eye shadows ----
  float lum0 = dot(res, LUMA);
  float ue = clamp(texture(uUnder, uv).r, 0.0, 1.0) * uDark;
  res += (1.0 - smoothstep(0.0, 0.5, lum0)) * ue * 0.22;
  res.b -= ue * 0.03;

  // ---- eyes: clarity + iris brightness ----
  vec2 tx = uTexel * 1.6;
  vec3 n4 = 0.25 * (
      texture(uWarp, uv + vec2(tx.x, 0.0)).rgb +
      texture(uWarp, uv - vec2(tx.x, 0.0)).rgb +
      texture(uWarp, uv + vec2(0.0, tx.y)).rgb +
      texture(uWarp, uv - vec2(0.0, tx.y)).rgb);
  vec3 eyeC = res + (res - n4) * (uEyeClarity * 2.2);
  eyeC += (1.0 - smoothstep(0.1, 0.75, lum0)) * uEyeBright * 0.10;
  float eyeAmt = clamp(m.g * max(uEyeBright, uEyeClarity) * 1.25, 0.0, 1.0);
  res = mix(res, eyeC, eyeAmt);

  // ---- teeth whitening (desaturate yellow, lift) ----
  float tl = dot(res, LUMA);
  vec3 tc = mix(res, vec3(tl) * 1.04 + 0.015, 0.55);
  tc += 0.045 * smoothstep(0.10, 0.60, tl);
  res = mix(res, tc, clamp(m.b * uTeeth, 0.0, 1.0));

  vec3 col = res;

  // ---- white balance ----
  col.r += uTemp * 0.16;
  col.b -= uTemp * 0.16;
  col.g += uTint * 0.10;
  col.r -= uTint * 0.05;
  col.b -= uTint * 0.05;

  // ---- exposure ----
  col *= exp2(uExposure);

  // ---- saturation ----
  float lg = dot(col, LUMA);
  col = mix(vec3(lg), col, clamp(1.0 + uSat, 0.0, 2.0));

  // ---- contrast (pivot around mid-shadow) ----
  col = (col - 0.42) * (1.0 + uContrast * 0.65) + 0.42;

  // ---- highlights / shadows recovery ----
  float lg2 = dot(col, LUMA);
  col += uHighlights * smoothstep(0.5, 1.0, lg2) * 0.28;
  col += uShadows * (1.0 - smoothstep(0.0, 0.5, lg2)) * 0.22;

  // ---- clarity (local contrast, softened over skin) ----
  col += (col - lo) * uClarity * 0.9 * (1.0 - 0.55 * skin);

  // ---- vignette ----
  vec2 d = (uv - 0.5) * vec2(uSize.x / max(uSize.y, 1.0), 1.0);
  float vig = smoothstep(0.35, 1.05, length(d) * 1.55);
  col *= 1.0 - uVignette * vig * 0.85;

  // ---- film grain ----
  float g = hash21(uv * uSize + uSeed) - 0.5;
  float mid = 1.0 - abs(clamp(lg2, 0.0, 1.0) - 0.5) * 1.6;
  col += g * uGrain * 0.10 * (0.35 + 0.65 * max(mid, 0.0));

  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;
