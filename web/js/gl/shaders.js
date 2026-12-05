/**
 * GLSL ES 3.0 shader sources for the XynxPix WebGL2 pipeline.
 *
 * Pass 1  mesh.vert/frag   — GPU grid mesh warp of the source image (landmark driven)
 * Pass 2  blur.frag        — separable gaussian at 1/4 resolution (skin low-frequency)
 * Pass 3  composite.frag   — masks, makeup, hair/glare, clothes, skin frequency
 *                            separation, eyes/teeth, grade, background + studio
 *                            light, vignette/grain, before/after split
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

uniform sampler2D uWarp;    // warped image (full res)
uniform sampler2D uBlur;    // low frequency of warped image
uniform sampler2D uBlurWide; // much wider low frequency (broad fold shadows / bokeh)
uniform sampler2D uMask;    // R skin, G eyes, B teeth
uniform sampler2D uUnder;   // R under-eye, G under-chin shadow
uniform sampler2D uWrinkle; // R nasolabial, G eye wrinkles, B neck wrinkles
uniform sampler2D uMakeup;  // R lips, G blush, B eyelid shadow
uniform sampler2D uDetail;  // R stray-hair ring, G glasses lens, B lash line
uniform sampler2D uScene;   // R person matte, G hair, B clothes
uniform sampler2D uFaceIdx; // R per-person index code ((i+1)/16)
uniform sampler2D uSrc;     // original, untouched (for before/after)

uniform vec2  uTexel;      // 1 / target size
uniform vec2  uSize;       // target size in px
uniform float uSplit;      // x of the compare divider (0 = off)
uniform float uShowOrig;   // 1 = show original everywhere
uniform float uSeed;

// grade (global, shared by every person)
uniform float uExposure, uContrast, uHighlights, uShadows;
uniform float uTemp, uTint, uSat, uClarity, uVignette, uGrain;

// background / studio light / clothes (photo wide)
uniform float uBgBlur, uBgDim, uBgClean;
uniform float uStudioLight, uStudioDir;
uniform float uClothesSmooth;

// per person (6 faces max)
//   A = smooth, texture, tone, redness
//   B = dark circles, eye brightness, eye clarity, teeth
//   C = blemish, nasolabial, eye wrinkles, neck wrinkles
//   D = double chin, spare x3
//   E = lip colour index, lip makeup, blush, blush tone index
//   F = eye shadow, lash line, stray hair, glasses glare
uniform vec4 uFaceA[6];
uniform vec4 uFaceB[6];
uniform vec4 uFaceC[6];
uniform vec4 uFaceD[6];
uniform vec4 uFaceE[6];
uniform vec4 uFaceF[6];
uniform vec3 uLipPalette[6];
uniform vec3 uBlushPalette[4];

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

float hash21(vec2 p){
  p = fract(p * vec2(123.34, 345.45));
  p += dot(p, p + 34.345);
  return fract(p.x * p.y);
}

float lumaOf(vec3 c){ return dot(c, LUMA); }

/** Match a tint's luminance to the pixel luma so texture survives the blend. */
vec3 tinted(vec3 tint, float l){
  float tl = max(lumaOf(tint), 0.06);
  return tint * (max(l, 0.015) / tl);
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

  // ---- which person owns this pixel ----
  float code = texture(uFaceIdx, uv).r;
  float hasFace = step(0.001, code);
  int fi = int(clamp(code * 16.0 + 0.5, 1.0, 6.0)) - 1;
  vec4 A = vec4(0.0), Bp = vec4(0.0), Cp = vec4(0.0), Dp = vec4(0.0);
  vec4 Ep = vec4(0.0), Fp = vec4(0.0);
  for (int i = 0; i < 6; i++) {
    if (i == fi) {
      A = uFaceA[i];
      Bp = uFaceB[i];
      Cp = uFaceC[i];
      Dp = uFaceD[i];
      Ep = uFaceE[i];
      Fp = uFaceF[i];
    }
  }
  A *= hasFace; Bp *= hasFace; Cp *= hasFace; Dp *= hasFace;
  Ep *= hasFace; Fp *= hasFace;

  // ---- blemish / spot removal: keep the grain, drop the dark/red spot ----
  vec3 d0 = c - lo;
  float hfL = dot(d0, LUMA);
  float redX = max(0.0, c.r - 0.5 * (c.g + c.b));
  float darkSpot = smoothstep(0.0, 0.055, -hfL);
  float redSpot = smoothstep(0.02, 0.12, redX);
  float spotW = clamp(darkSpot + 0.7 * redSpot, 0.0, 1.0) * clamp(Cp.x, 0.0, 1.0);
  vec3 res = c - d0 * spotW * 0.9 * skin;
  res = mix(res, lo, spotW * 0.35 * skin);

  // ---- skin: frequency separation (low freq stays, high freq attenuated) ----
  vec3 hf  = res - lo;
  res = res - hf * (A.x * (1.0 - A.y * 0.82) * skin);
  res = mix(res, lo, A.z * 0.22 * skin);

  // ---- redness / blotch reduction inside skin ----
  float red = max(0.0, res.r - 0.5 * (res.g + res.b));
  res.r -= red * (A.w * 0.85) * skin;
  res.g += red * (A.w * 0.10) * skin;

  // ---- wrinkles: lift only the dark crease line, keep the skin texture ----
  vec3 wr = texture(uWrinkle, uv).rgb;
  float wAmt = clamp(wr.r * Cp.y + wr.g * Cp.z + wr.b * Cp.w, 0.0, 1.0);
  vec3 wide = texture(uBlurWide, uv).rgb;
  float crease = smoothstep(0.0, 0.02, dot(wide - res, LUMA));
  res = mix(res, wide, crease * wAmt * 0.85);
  res += crease * wAmt * 0.015;

  // ---- makeup: lip tint, blush, eyelid shadow and lash line ----
  vec3 mk = texture(uMakeup, uv).rgb;
  vec3 dt = texture(uDetail, uv).rgb;
  vec3 lipC = vec3(0.7);
  vec3 blushC = vec3(0.8, 0.55, 0.5);
  int li = int(clamp(Ep.x + 0.5, 0.0, 5.0));
  int bi = int(clamp(Ep.w + 0.5, 0.0, 3.0));
  for (int i = 0; i < 6; i++) if (i == li) lipC = uLipPalette[i];
  for (int i = 0; i < 4; i++) if (i == bi) blushC = uBlushPalette[i];

  float lipAmt = clamp(Ep.y, 0.0, 1.0) * clamp(mk.r, 0.0, 1.0);
  if (lipAmt > 0.001) {
    vec3 lc = tinted(lipC, lumaOf(res));
    res = mix(res, lc, lipAmt * 0.68);
    res += (lc - vec3(lumaOf(res))) * lipAmt * 0.12;
  }

  float blushAmt = clamp(Ep.z, 0.0, 1.0) * clamp(mk.g, 0.0, 1.0);
  if (blushAmt > 0.001) {
    vec3 bc = tinted(blushC, lumaOf(res));
    res = mix(res, bc, blushAmt * 0.24);
    res += (bc - vec3(lumaOf(res))) * blushAmt * 0.05;
  }

  float eyeShadow = clamp(Fp.x, 0.0, 1.0) * clamp(mk.b, 0.0, 1.0);
  if (eyeShadow > 0.001) {
    vec3 shade = res * 0.80 + vec3(0.012, 0.006, 0.010);
    res = mix(res, shade, eyeShadow * 0.55);
  }

  float lashAmt = clamp(Fp.y, 0.0, 1.0) * clamp(dt.b, 0.0, 1.0);
  if (lashAmt > 0.001) {
    res *= 1.0 - 0.30 * lashAmt;
    res.g -= 0.006 * lashAmt;
  }

  // ---- glasses glare: restore lens highlights from the surrounding tone ----
  float glare = clamp(Fp.w, 0.0, 1.0) * clamp(dt.g, 0.0, 1.0);
  if (glare > 0.001) {
    float lum = lumaOf(res);
    float sat = max(res.r, max(res.g, res.b)) - min(res.r, min(res.g, res.b));
    float white = smoothstep(0.62, 0.88, lum) * (1.0 - smoothstep(0.05, 0.18, sat));
    vec3 restore = mix(wide, vec3(lumaOf(wide)) * 1.01, 0.35);
    res = mix(res, restore, glare * white * 0.90);
    // a lens reflection is pure light: roll the remaining peak down instead of
    // leaving a flat white patch behind
    res *= 1.0 - clamp(0.34 * glare * white, 0.0, 0.34);
  }

  // ---- stray hair: soften thin high-frequency strands in the hairline ring ----
  float stray = clamp(Fp.z, 0.0, 1.0) * clamp(dt.r, 0.0, 1.0);
  if (stray > 0.001) {
    float strand = smoothstep(0.012, 0.07, length(res - lo));
    res = mix(res, lo, stray * strand * 0.55);
  }

  // ---- clothes: relax fold shadows on the fabric only ----
  vec3 sc = texture(uScene, uv).rgb;
  float personMask = clamp(sc.r, 0.0, 1.0);
  float clothes = clamp(sc.b, 0.0, 1.0) * clamp(uClothesSmooth, 0.0, 1.0);
  if (clothes > 0.001) {
    vec3 smoothC = mix(res, wide, 0.55);
    smoothC += (res - lo) * 0.32; // keep the weave / knit texture
    res = mix(res, smoothC, clothes);
  }

  // ---- under-eye shadows ----
  float lum0 = dot(res, LUMA);
  float ue = clamp(texture(uUnder, uv).r, 0.0, 1.0) * Bp.x;
  res += (1.0 - smoothstep(0.0, 0.5, lum0)) * ue * 0.22;
  res.b -= ue * 0.03;

  // ---- under-chin shadow (relaxed with the double-chin warp) ----
  vec4 und = texture(uUnder, uv);
  float chinMask = clamp(und.g, 0.0, 1.0) * Dp.x;
  float chinShadow = (1.0 - smoothstep(0.0, 0.55, lum0)) * chinMask;
  res += chinShadow * 0.20;
  res.r += chinShadow * 0.012;

  // ---- eyes: clarity + iris brightness ----
  vec2 tx = uTexel * 1.6;
  vec3 n4 = 0.25 * (
      texture(uWarp, uv + vec2(tx.x, 0.0)).rgb +
      texture(uWarp, uv - vec2(tx.x, 0.0)).rgb +
      texture(uWarp, uv + vec2(0.0, tx.y)).rgb +
      texture(uWarp, uv - vec2(0.0, tx.y)).rgb);
  vec3 eyeC = res + (res - n4) * (Bp.z * 2.2);
  eyeC += (1.0 - smoothstep(0.1, 0.75, lum0)) * Bp.y * 0.10;
  float eyeAmt = clamp(m.g * max(Bp.y, Bp.z) * 1.25, 0.0, 1.0);
  res = mix(res, eyeC, eyeAmt);

  // ---- teeth whitening (desaturate yellow, lift) ----
  float tl = dot(res, LUMA);
  vec3 tc = mix(res, vec3(tl) * 1.04 + 0.015, 0.55);
  tc += 0.045 * smoothstep(0.10, 0.60, tl);
  res = mix(res, tc, clamp(m.b * Bp.w, 0.0, 1.0));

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

  // ---- background: bokeh blur, dim and tone clean-up outside the matte ----
  float hairMask = clamp(sc.g, 0.0, 1.0);
  // protect hair at soft matte edges so a bright background does not halo it
  float personW = smoothstep(0.30, 0.62, max(personMask, hairMask * 0.92));
  if (uBgBlur + uBgDim + uBgClean > 0.001) {
    vec3 bg = mix(col, wide, clamp(uBgBlur, 0.0, 1.0) * 0.92);
    bg += smoothstep(0.55, 0.95, lumaOf(wide)) * uBgBlur * 0.30; // bokeh bloom
    bg *= 1.0 - clamp(uBgDim, 0.0, 1.0) * 0.55;
    vec3 neutral = vec3(lumaOf(bg)) * 0.95 + 0.015;
    bg = mix(bg, neutral, clamp(uBgClean, 0.0, 1.0) * 0.75);
    col = mix(bg, col, personW);
  }

  // ---- studio light: soft key + rim inside the person matte ----
  if (uStudioLight > 0.001) {
    float g;
    if (uStudioDir < 0.5) {
      g = 1.0 - clamp(length((uv - vec2(0.5, 0.42)) * vec2(1.25, 1.0)) * 1.45, 0.0, 1.0);
    } else if (uStudioDir < 1.5) {
      g = clamp(1.0 - uv.x, 0.0, 1.0);
    } else {
      g = clamp(uv.x, 0.0, 1.0);
    }
    float key = smoothstep(0.0, 1.0, g) * clamp(uStudioLight, 0.0, 1.0) * personW;
    col = col * (1.0 + key * 0.20) + key * (0.045 + 0.05 * (1.0 - clamp(lg2, 0.0, 1.0)));

    float pR = texture(uScene, uv + vec2(uTexel.x * 3.0, 0.0)).r;
    float pU = texture(uScene, uv + vec2(0.0, uTexel.y * 3.0)).r;
    float edge = clamp(abs(personMask - pR) + abs(personMask - pU), 0.0, 1.0);
    float rimSide = uStudioDir < 1.5 ? g : (uStudioDir < 2.5 ? clamp(uv.x, 0.0, 1.0) : clamp(1.0 - uv.x, 0.0, 1.0));
    float rim = smoothstep(0.03, 0.32, edge) * clamp(uStudioLight, 0.0, 1.0) * personW;
    col += rim * 0.065 * vec3(1.0, 0.985, 0.96) * (0.35 + 0.65 * rimSide);
  }

  // ---- vignette ----
  vec2 d = (uv - vec2(0.5)) * vec2(uSize.x / max(uSize.y, 1.0), 1.0);
  float vig = smoothstep(0.35, 1.05, length(d) * 1.55);
  col *= 1.0 - uVignette * vig * 0.85;

  // ---- film grain ----
  float g2 = hash21(uv * uSize + uSeed) - 0.5;
  float mid = 1.0 - abs(clamp(lg2, 0.0, 1.0) - 0.5) * 1.6;
  col += g2 * uGrain * 0.10 * (0.35 + 0.65 * max(mid, 0.0));

  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;
