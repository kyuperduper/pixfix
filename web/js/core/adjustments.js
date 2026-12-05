/**
 * Adjustment parameter schema + (de)serialization.
 * Pure module — imported by the UI and by node unit tests.
 */

export const SCHEMA_VERSION = 1;
export const SERIAL_PREFIX = 'PXF1:';

/** Slider metadata: drives the UI panel, clamping and defaults. */
export const SLIDER_GROUPS = [
  {
    id: 'shape',
    tab: 'face',
    title: '얼굴형',
    hint: '랜드마크 메시 워프로 형태만 조정합니다',
    sliders: [
      { key: 'jawline', label: '턱선 (V라인)', min: 0, max: 100, def: 0, warp: true },
      { key: 'faceWidth', label: '얼굴 폭·광대', min: 0, max: 100, def: 0, warp: true },
      { key: 'eyeSize', label: '눈 크기', min: 0, max: 100, def: 0, warp: true },
      { key: 'noseWidth', label: '코 폭', min: 0, max: 100, def: 0, warp: true },
      { key: 'smile', label: '입꼬리 미소', min: 0, max: 100, def: 0, warp: true },
      { key: 'forehead', label: '이마 비율', min: -100, max: 100, def: 0, warp: true },
      { key: 'doubleChin', label: '이중턱 정리', min: 0, max: 100, def: 0, warp: true },
    ],
  },
  {
    id: 'skin',
    tab: 'face',
    title: '피부',
    hint: '자동 피부 마스크 안에서만 적용됩니다',
    sliders: [
      { key: 'skinSmooth', label: '피부 매끈함', min: 0, max: 100, def: 0 },
      { key: 'skinTexture', label: '질감 유지', min: 0, max: 100, def: 55 },
      { key: 'skinTone', label: '피부 톤 균일화', min: 0, max: 100, def: 0 },
      { key: 'redness', label: '홍조 완화', min: 0, max: 100, def: 0 },
      { key: 'darkCircles', label: '다크서클 완화', min: 0, max: 100, def: 0 },
      { key: 'blemishRemove', label: '잡티·스팟 제거', min: 0, max: 100, def: 0 },
    ],
  },
  {
    id: 'wrinkle',
    tab: 'face',
    title: '주름',
    hint: '랜드마크 영역의 깊은 주름 선만 완화하고 피부 결은 남깁니다',
    sliders: [
      { key: 'nasolabial', label: '팔자주름', min: 0, max: 100, def: 0 },
      { key: 'eyeWrinkles', label: '눈가·미간 주름', min: 0, max: 100, def: 0 },
      { key: 'neckWrinkles', label: '목주름', min: 0, max: 100, def: 0 },
    ],
  },
  {
    id: 'detail',
    tab: 'face',
    title: '눈·입',
    hint: '눈동자와 치아는 자동 마스크로 인식됩니다',
    sliders: [
      { key: 'eyeBrighten', label: '눈동자 밝기', min: 0, max: 100, def: 0 },
      { key: 'eyeClarity', label: '눈 선명도', min: 0, max: 100, def: 0 },
      { key: 'teethWhite', label: '치아 미백', min: 0, max: 100, def: 0 },
    ],
  },
  {
    id: 'light',
    tab: 'grade',
    title: '빛',
    hint: '전역 톤 커브',
    sliders: [
      { key: 'exposure', label: '노출', min: -100, max: 100, def: 0 },
      { key: 'contrast', label: '대비', min: -100, max: 100, def: 0 },
      { key: 'highlights', label: '하이라이트', min: -100, max: 100, def: 0 },
      { key: 'shadows', label: '섀도우', min: -100, max: 100, def: 0 },
    ],
  },
  {
    id: 'color',
    tab: 'grade',
    title: '색',
    hint: '화이트밸런스와 채도',
    sliders: [
      { key: 'temperature', label: '색온도', min: -100, max: 100, def: 0 },
      { key: 'tint', label: '틴트', min: -100, max: 100, def: 0 },
      { key: 'saturation', label: '채도', min: -100, max: 100, def: 0 },
    ],
  },
  {
    id: 'effects',
    tab: 'grade',
    title: '디테일 · 효과',
    hint: '선명도, 비네팅, 필름 그레인',
    sliders: [
      { key: 'clarity', label: '선명도', min: -100, max: 100, def: 0 },
      { key: 'vignette', label: '비네팅', min: 0, max: 100, def: 0 },
      { key: 'grain', label: '필름 그레인', min: 0, max: 100, def: 0 },
    ],
  },
];

export const ALL_SLIDERS = SLIDER_GROUPS.flatMap((g) => g.sliders.map((s) => ({ ...s, group: g.id, tab: g.tab })));

export const PARAM_KEYS = ALL_SLIDERS.map((s) => s.key);

export const PARAM_META = Object.fromEntries(ALL_SLIDERS.map((s) => [s.key, s]));

export const GRADE_KEYS = ['exposure', 'contrast', 'highlights', 'shadows', 'temperature',
  'tint', 'saturation', 'clarity', 'vignette', 'grain'];

export const FACE_KEYS = PARAM_KEYS.filter((k) => !GRADE_KEYS.includes(k));

export const DEFAULT_PARAMS = Object.freeze(
  Object.fromEntries(ALL_SLIDERS.map((s) => [s.key, s.def])),
);

export function defaultParams() {
  return { ...DEFAULT_PARAMS };
}

export function clampValue(key, value) {
  const meta = PARAM_META[key];
  const num = Number(value);
  if (!meta || !Number.isFinite(num)) return DEFAULT_PARAMS[key] ?? 0;
  return Math.min(meta.max, Math.max(meta.min, num));
}

/** Merge a partial patch into defaults, clamping every value. */
export function normalizeParams(patch = {}) {
  const out = defaultParams();
  for (const key of PARAM_KEYS) {
    if (patch[key] !== undefined) out[key] = clampValue(key, patch[key]);
  }
  return out;
}

/** Face-only subset of a parameter set (per-person retouching values). */
export function pickFaceParams(params = {}) {
  const out = {};
  for (const key of FACE_KEYS) out[key] = clampValue(key, params[key] ?? DEFAULT_PARAMS[key]);
  return out;
}

/** Global (grade) subset of a parameter set — shared by every person in the photo. */
export function pickGradeParams(params = {}) {
  const out = {};
  for (const key of GRADE_KEYS) out[key] = clampValue(key, params[key] ?? DEFAULT_PARAMS[key]);
  return out;
}

/** Merge global grade values with one person's face values into a full set. */
export function mergeFaceParams(base = {}, face = {}) {
  const out = normalizeParams(base);
  for (const key of FACE_KEYS) {
    if (face[key] !== undefined) out[key] = clampValue(key, face[key]);
  }
  return out;
}

export function isDefault(params, key) {
  return (params?.[key] ?? DEFAULT_PARAMS[key]) === DEFAULT_PARAMS[key];
}

export function isNeutral(params) {
  return PARAM_KEYS.every((k) => (params?.[k] ?? DEFAULT_PARAMS[k]) === DEFAULT_PARAMS[k]);
}

export function paramsEqual(a, b) {
  return PARAM_KEYS.every((k) => (a?.[k] ?? DEFAULT_PARAMS[k]) === (b?.[k] ?? DEFAULT_PARAMS[k]));
}

/** Count of sliders moved away from their default (used for badges / tests). */
export function changedCount(params) {
  return PARAM_KEYS.filter((k) => (params?.[k] ?? DEFAULT_PARAMS[k]) !== DEFAULT_PARAMS[k]).length;
}

/**
 * Serialize only the non-default values, sorted by key, rounded to 0.1.
 * Used for presets, "copy settings" and localStorage.
 */
export function serializeParams(params) {
  const diff = {};
  for (const key of [...PARAM_KEYS].sort()) {
    const value = clampValue(key, params?.[key] ?? DEFAULT_PARAMS[key]);
    if (value !== DEFAULT_PARAMS[key]) diff[key] = Math.round(value * 10) / 10;
  }
  return SERIAL_PREFIX + JSON.stringify(diff);
}

export function deserializeParams(text) {
  if (typeof text !== 'string' || !text.startsWith(SERIAL_PREFIX)) return defaultParams();
  let parsed;
  try {
    parsed = JSON.parse(text.slice(SERIAL_PREFIX.length));
  } catch {
    return defaultParams();
  }
  if (!parsed || typeof parsed !== 'object') return defaultParams();
  return normalizeParams(parsed);
}

/** Human readable one-liner for a parameter set (used in the report UI / tests). */
export function describeParams(params) {
  const changed = PARAM_KEYS
    .filter((k) => (params?.[k] ?? DEFAULT_PARAMS[k]) !== DEFAULT_PARAMS[k])
    .map((k) => `${PARAM_META[k].label} ${params[k] > DEFAULT_PARAMS[k] ? '+' : ''}${params[k]}`);
  return changed.length ? changed.join(', ') : '변경 없음';
}
