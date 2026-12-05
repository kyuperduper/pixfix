/**
 * XynxPix presets — six Evoto-style looks plus one-click auto.
 * Pure module (unit tested).
 */
import { normalizeParams, DEFAULT_PARAMS, PARAM_KEYS } from './adjustments.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Face retouch baseline shared by the portrait presets. */
const PORTRAIT_BASE = {
  skinSmooth: 30,
  skinTexture: 62,
  skinTone: 24,
  redness: 16,
  darkCircles: 14,
  blemishRemove: 14,
  eyeBrighten: 10,
  eyeClarity: 16,
  teethWhite: 12,
  jawline: 7,
  faceWidth: 5,
  eyeSize: 4,
  noseWidth: 3,
  smile: 3,
};

export const PRESETS = [
  {
    id: 'natural',
    name: '내추럴 인물',
    desc: '피부결을 살린 기본 인물 보정',
    swatch: ['#e8c9b4', '#8d6b58'],
    params: {
      ...PORTRAIT_BASE,
      exposure: 4,
      contrast: 6,
      highlights: -8,
      shadows: 10,
      saturation: 4,
      clarity: 6,
    },
  },
  {
    id: 'studio_clean',
    name: '스튜디오 클린',
    desc: '잡지 화보용 깨끗한 피부와 또렷한 눈',
    swatch: ['#f2f4f7', '#484f5c'],
    params: {
      ...PORTRAIT_BASE,
      contrast: 14,
      highlights: -14,
      shadows: 14,
      temperature: 2,
      saturation: -4,
      clarity: 14,
      skinSmooth: 48,
      skinTexture: 44,
      skinTone: 46,
      redness: 28,
      darkCircles: 24,
      blemishRemove: 26,
      nasolabial: 12,
      eyeWrinkles: 10,
      neckWrinkles: 8,
      eyeBrighten: 18,
      eyeClarity: 28,
      teethWhite: 30,
      faceWidth: 8,
      jawline: 12,
      eyeSize: 7,
    },
  },
  {
    id: 'wedding_soft',
    name: '웨딩 소프트',
    desc: '부드러운 하이라이트와 화사한 피부',
    swatch: ['#ffe9dd', '#c9a08a'],
    params: {
      ...PORTRAIT_BASE,
      exposure: 7,
      contrast: -6,
      highlights: -18,
      shadows: 22,
      temperature: 9,
      tint: 3,
      saturation: -6,
      clarity: -4,
      vignette: 12,
      grain: 8,
      skinSmooth: 54,
      skinTexture: 34,
      skinTone: 52,
      redness: 32,
      darkCircles: 28,
      blemishRemove: 20,
      nasolabial: 14,
      eyeWrinkles: 12,
      eyeBrighten: 12,
      eyeClarity: 14,
      teethWhite: 24,
      smile: 9,
    },
  },
  {
    id: 'film_mood',
    name: '필름 무드',
    desc: '따뜻한 필름 색과 은은한 그레인',
    swatch: ['#d8b98f', '#5a4632'],
    params: {
      contrast: -8,
      highlights: -10,
      shadows: 16,
      temperature: 12,
      tint: -5,
      saturation: -16,
      clarity: 8,
      vignette: 26,
      grain: 36,
      skinSmooth: 22,
      skinTexture: 68,
      skinTone: 18,
      redness: 14,
      darkCircles: 10,
    },
  },
  {
    id: 'bw_portrait',
    name: '흑백 포트레이트',
    desc: '대비 강한 모노크롬 인물',
    swatch: ['#d9d9d9', '#1a1a1a'],
    params: {
      contrast: 20,
      highlights: -6,
      shadows: 8,
      saturation: -100,
      clarity: 16,
      vignette: 24,
      grain: 28,
      skinSmooth: 42,
      skinTexture: 52,
      skinTone: 40,
      redness: 0,
      darkCircles: 22,
      eyeBrighten: 8,
      eyeClarity: 26,
      jawline: 8,
      faceWidth: 6,
    },
  },
  {
    id: 'auto',
    name: '원클릭 자동',
    desc: '사진 밝기·색을 분석해 자동 보정',
    swatch: ['#63e6be', '#0b3b33'],
    auto: true,
    params: {},
  },
];

export const PRESET_IDS = PRESETS.map((p) => p.id);

export function getPreset(id) {
  return PRESETS.find((p) => p.id === id) || null;
}

/**
 * Auto preset: derives adjustments from image statistics.
 * @param {{meanLuma:number,p05:number,p95:number,clipHigh:number,clipLow:number,saturation:number}} stats
 * @param {boolean} hasFace
 */
export function autoParams(stats = {}, hasFace = true) {
  const mean = clamp(Number(stats.meanLuma ?? 0.5), 0, 1);
  const p05 = clamp(Number(stats.p05 ?? 0.05), 0, 1);
  const p95 = clamp(Number(stats.p95 ?? 0.95), 0, 1);
  const clipHigh = clamp(Number(stats.clipHigh ?? 0), 0, 1);
  const clipLow = clamp(Number(stats.clipLow ?? 0), 0, 1);
  const range = Math.max(0.05, p95 - p05);

  const params = {
    exposure: Math.round(clamp((0.52 - mean) * 120, -30, 34)),
    contrast: Math.round(clamp((0.62 - range) * 55, -14, 24)),
    highlights: Math.round(clamp(-clipHigh * 260, -32, 8)),
    shadows: Math.round(clamp((0.06 - clipLow) * 160 + 8, -10, 32)),
    temperature: 3,
    tint: 0,
    saturation: Math.round(clamp((0.16 - Number(stats.saturation ?? 0.16)) * 120, -12, 14)),
    clarity: 8,
    vignette: 6,
    grain: 0,
  };
  if (hasFace) {
    Object.assign(params, PORTRAIT_BASE, { skinSmooth: 34, skinTone: 30 });
  }
  return normalizeParams(params);
}

/** Resolve any preset into a full parameter set. */
export function resolvePreset(presetOrId, { stats = {}, hasFace = true } = {}) {
  const preset = typeof presetOrId === 'string' ? getPreset(presetOrId) : presetOrId;
  if (!preset) return normalizeParams({});
  if (preset.auto) return autoParams(stats, hasFace);
  const out = { ...DEFAULT_PARAMS, ...preset.params };
  if (!hasFace) {
    for (const key of Object.keys(out)) {
      if (!['exposure', 'contrast', 'highlights', 'shadows', 'temperature', 'tint',
        'saturation', 'clarity', 'vignette', 'grain'].includes(key)) {
        out[key] = DEFAULT_PARAMS[key];
      }
    }
  }
  return normalizeParams(out);
}

/** Presets that are meaningful for a photo without a detected face. */
export function presetsFor(hasFace) {
  if (hasFace) return PRESETS.slice();
  return PRESETS.filter((p) => ['film_mood', 'bw_portrait', 'auto'].includes(p.id));
}

export function presetKeys(preset) {
  return PARAM_KEYS.filter((k) => (preset.params?.[k] ?? DEFAULT_PARAMS[k]) !== DEFAULT_PARAMS[k]);
}
