/**
 * XynxPix — app shell: photo pipeline, render loop, UI wiring, export.
 */
import { XynxPixRenderer, buildUniforms } from './gl/renderer.js';
import { buildWarpSplats, buildWarpMesh } from './core/warp.js';
import {
  normalizeParams, defaultParams, DEFAULT_PARAMS, PARAM_META, SLIDER_GROUPS,
  changedCount,
} from './core/adjustments.js';
import { History } from './core/history.js';
import {
  createPhoto, copySettings, pasteSettings, applyToAll, nextPhotoId,
} from './core/project.js';
import { resolvePreset, getPreset } from './core/presets.js';
import { FaceDetector, sortFacesByArea } from './face/detector.js';
import { renderMaskCanvas, blankMaskCanvas } from './face/masks.js';
import { Controls } from './ui/controls.js';

const $ = (id) => document.getElementById(id);

const WARP_KEYS = ['jawline', 'faceWidth', 'eyeSize', 'noseWidth', 'smile', 'forehead'];

const state = {
  photos: [],
  activeId: null,
  clipboard: null,
  compareOn: false,
  split: 0.5,
  showOriginal: false,
  detector: new FaceDetector(),
  detectorState: 'idle',
  detectorError: null,
  busy: 0,
  exportFormat: 'jpeg',
  exportQuality: 95,
};

let renderer = null;
let controls = [];
let rafHandle = 0;
let seq = 0;
const view = { cssW: 0, cssH: 0, bufW: 0, bufH: 0 };

/* ------------------------------------------------------------------ utils */
function toast(message, ms = 2200) {
  const el = $('toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), ms);
}

function activePhoto() {
  return state.photos.find((p) => p.id === state.activeId) || null;
}

function makeThumb(bitmap, size = 160) {
  const c = document.createElement('canvas');
  const scale = Math.min(size / bitmap.width, size / bitmap.height, 1);
  c.width = Math.max(1, Math.round(bitmap.width * scale));
  c.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.82);
}

function warpSignature(photo) {
  if (!photo) return '';
  return WARP_KEYS.map((k) => Math.round(photo.params[k] || 0)).join(',') + `|${photo.faces.length}|${photo.warpEpoch || 0}`;
}

/** Down-scaled histogram statistics used by the one-click auto preset. */
function analyzeImage(bitmap) {
  const size = 96;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0, size, size);
  const data = ctx.getImageData(0, 0, size, size).data;
  const lums = new Float32Array(size * size);
  let sat = 0;
  let clipHigh = 0;
  let clipLow = 0;
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const r = data[i] / 255;
    const g = data[i + 1] / 255;
    const b = data[i + 2] / 255;
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    lums[p] = l;
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    sat += mx > 0 ? (mx - mn) / mx : 0;
    if (l > 0.95) clipHigh++;
    if (l < 0.06) clipLow++;
  }
  const sorted = Array.from(lums).sort((a, b) => a - b);
  const n = sorted.length;
  return {
    meanLuma: lums.reduce((a, b) => a + b, 0) / n,
    p05: sorted[Math.floor(n * 0.05)],
    p95: sorted[Math.floor(n * 0.95)],
    clipHigh: clipHigh / n,
    clipLow: clipLow / n,
    saturation: sat / n,
  };
}

/* --------------------------------------------------------------- images */
function maxUploadTextureSide() {
  try {
    const gl = renderer?.gl;
    if (gl) {
      const limit = gl.getParameter(gl.MAX_TEXTURE_SIZE);
      if (Number.isFinite(limit) && limit >= 512) return Math.min(4096, limit);
    }
  } catch { /* ignore */ }
  return 4096;
}

function normalizeToCanvas(source, srcW, srcH) {
  const maxSide = maxUploadTextureSide();
  const scale = Math.min(1, maxSide / Math.max(srcW, srcH));
  const w = Math.max(1, Math.round(srcW * scale));
  const h = Math.max(1, Math.round(srcH * scale));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, w, h);
  return c;
}

async function loadImageBitmap(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file);
      try {
        return normalizeToCanvas(bmp, bmp.width, bmp.height);
      } finally {
        bmp.close?.();
      }
    } catch (err) {
      // fall through to <img> decoding (e.g. SVG / older browsers)
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return normalizeToCanvas(img, img.naturalWidth, img.naturalHeight);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
}

async function addFiles(files) {
  const list = Array.from(files || []).filter((f) => f && f.type && f.type.startsWith('image/'));
  if (!list.length) {
    toast('이미지 파일만 열 수 있습니다');
    return [];
  }
  const added = [];
  for (const file of list) {
    try {
      const bitmap = await loadImageBitmap(file);
      const id = `p${++seq}`;
      const photo = createPhoto({
        id,
        name: file.name || `photo-${seq}`,
        width: bitmap.width,
        height: bitmap.height,
        params: defaultParams(),
        faces: [],
        hasFace: false,
      });
      photo.bitmap = bitmap;
      photo.thumb = makeThumb(bitmap);
      photo.stats = analyzeImage(bitmap);
      photo.maskCanvas = blankMaskCanvas();
      photo.history = new History(photo.params);
      photo.detecting = true;
      photo.warpEpoch = 0;
      state.photos.push(photo);
      added.push(photo);
    } catch (err) {
      console.error('image load failed', file && file.name, err);
      toast(`열 수 없는 파일: ${file.name || '알 수 없음'}`);
    }
  }
  if (added.length) {
    renderFilmstrip();
    setActive(added[0].id);
    for (const p of added) queueDetection(p);
  }
  return added;
}

async function loadSample() {
  try {
    const res = await fetch('./samples/portrait.jpg');
    if (!res.ok) throw new Error('sample missing');
    const blob = await res.blob();
    const file = new File([blob], 'xynxpix-sample.jpg', { type: blob.type || 'image/jpeg' });
    await addFiles([file]);
  } catch (err) {
    toast('샘플을 불러오지 못했습니다. 사진을 직접 열어 주세요.');
  }
}

function uploadMask(photo) {
  if (!renderer || !photo) return;
  const mask = photo.maskCanvas || blankMaskCanvas();
  renderer.setMaskTexture(mask, mask.__under || mask);
}

/* ------------------------------------------------------------ detection */
async function queueDetection(photo) {
  photo.detecting = true;
  updateBadge();
  renderFilmstrip();
  try {
    state.detectorState = 'loading';
    updateBadge();
    await state.detector.init();
    state.detectorState = 'ready';
    const { faces } = await state.detector.detect(photo.bitmap);
    const sorted = sortFacesByArea(faces);
    photo.faces = sorted;
    photo.faceCount = sorted.length;
    photo.hasFace = sorted.length > 0;
    photo.detectorDelegate = state.detector.delegate;
    photo.detectMs = state.detector.lastDetectMs;
    photo.maskCanvas = sorted.length ? renderMaskCanvas(sorted) : blankMaskCanvas();
    photo.warpEpoch++;
    photo.detecting = false;
    photo.params = normalizeParams(photo.params);
    photo.history.reset(photo.params);
  } catch (err) {
    console.error('face detection failed', err);
    state.detectorState = 'failed';
    state.detectorError = err instanceof Error ? err.message : String(err);
    photo.faces = [];
    photo.faceCount = 0;
    photo.hasFace = false;
    photo.detecting = false;
    photo.maskCanvas = blankMaskCanvas();
  }
  if (state.activeId === photo.id) {
    uploadMask(photo);
    invalidateWarp();
    updateBadge();
    updateMeta();
    syncControls();
    scheduleRender();
  }
  renderFilmstrip();
}

/* --------------------------------------------------------------- render */
function meshFor(photo, cols) {
  const sig = warpSignature(photo);
  const key = `${sig}|${cols}`;
  if (photo._meshKey === key && photo._mesh) return photo._mesh;
  const splats = buildWarpSplats(photo.faces, photo.params);
  const mesh = buildWarpMesh(splats, { cols, rows: cols, margin: 0.02 });
  photo._meshKey = key;
  photo._mesh = mesh;
  photo._splatCount = splats.length;
  return mesh;
}

function invalidateWarp() {
  const photo = activePhoto();
  if (photo) photo._meshKey = '';
}

function fitCanvas() {
  const canvas = $('canvas');
  const photo = activePhoto();
  if (!photo) {
    canvas.classList.add('hidden');
    return false;
  }
  const holder = $('canvasHolder');
  const cs = getComputedStyle(holder);
  const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  const availW = Math.max(40, holder.clientWidth - padX);
  const availH = Math.max(40, holder.clientHeight - padY);
  const scale = Math.min(availW / photo.width, availH / photo.height, 1);
  view.cssW = Math.max(32, Math.round(photo.width * scale));
  view.cssH = Math.max(18, Math.round(photo.height * scale));
  canvas.style.aspectRatio = `${photo.width} / ${photo.height}`;
  canvas.style.width = `${view.cssW}px`;
  canvas.style.height = `${view.cssH}px`;
  canvas.classList.remove('hidden');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const bufScale = Math.min(photo.width / view.cssW, dpr, photo.width / 64);
  view.bufW = Math.max(64, Math.round(view.cssW * bufScale));
  view.bufH = Math.max(36, Math.round(view.cssH * bufScale));
  return true;
}

function scheduleRender() {
  if (rafHandle) return;
  rafHandle = requestAnimationFrame(() => {
    rafHandle = 0;
    renderNow();
  });
}

function renderNow() {
  const photo = activePhoto();
  if (!photo || !renderer?.ok) return;
  if (!fitCanvas()) return;
  if (!renderer.hasSource || renderer.sourceId !== photo.id) {
    renderer.setSource(photo.bitmap);
    uploadMask(photo);
    renderer.sourceId = photo.id;
  }
  const mesh = meshFor(photo, 72);
  renderer.setWarpMesh(mesh);
  const uniforms = buildUniforms(photo.params);
  renderer.render({
    width: view.bufW,
    height: view.bufH,
    uniforms,
    split: state.compareOn ? state.split : 0,
    showOriginal: state.showOriginal,
    seed: 11,
  });
  updateCompareDom();
}

/* ------------------------------------------------------------------- UI */
function setActive(id) {
  const photo = state.photos.find((p) => p.id === id);
  if (!photo) return;
  state.activeId = id;
  if (renderer) {
    renderer.sourceId = null;
    renderer.setSource(photo.bitmap);
    uploadMask(photo);
    renderer.sourceId = photo.id;
  }
  invalidateWarp();
  renderFilmstrip();
  updateBadge();
  updateEmpty();
  updateMeta();
  syncControls();
  scheduleRender();
}

function renderFilmstrip() {
  const strip = $('filmstrip');
  strip.innerHTML = '';
  state.photos.forEach((photo, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'film-item' + (photo.id === state.activeId ? ' active' : '');
    b.dataset.photoId = photo.id;
    b.title = photo.name;
    b.setAttribute('aria-label', photo.name);
    const img = document.createElement('img');
    img.src = photo.thumb;
    img.alt = '';
    b.appendChild(img);
    const idx = document.createElement('span');
    idx.className = 'idx';
    idx.textContent = String(i + 1);
    b.appendChild(idx);
    if (!photo.detecting && photo.faceCount > 0) {
      const dot = document.createElement('span');
      dot.className = 'dot';
      b.appendChild(dot);
    }
    if (photo.detecting) {
      const spin = document.createElement('span');
      spin.className = 'spin';
      spin.textContent = 'AI…';
      b.appendChild(spin);
    } else if (!photo.faceCount) {
      const dot = document.createElement('span');
      dot.className = 'dot noface';
      b.appendChild(dot);
    }
    b.addEventListener('click', () => setActive(photo.id));
    strip.appendChild(b);
  });
  if (state.photos.length) {
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'film-add';
    add.textContent = '＋';
    add.title = '사진 추가';
    add.setAttribute('aria-label', '사진 추가');
    add.addEventListener('click', () => $('fileInput').click());
    strip.appendChild(add);
  }
}

function updateBadge() {
  const badge = $('faceBadge');
  const photo = activePhoto();
  if (!photo) {
    badge.hidden = true;
    badge.dataset.state = 'loading';
    badge.textContent = 'AI 얼굴 인식 준비 중';
    return;
  }
  badge.hidden = false;
  if (photo.detecting) {
    badge.dataset.state = 'loading';
    badge.textContent = state.detectorState === 'loading' && !state.detector.ready
      ? 'AI 모델 불러오는 중…'
      : '얼굴 랜드마크 인식 중…';
    return;
  }
  if (photo.faceCount > 0) {
    badge.dataset.state = 'face';
    const mask = photo.maskCanvas && photo.maskCanvas.width ? '피부·눈·치아 마스크 적용' : '';
    badge.textContent = `얼굴 ${photo.faceCount}명 인식 · ${mask}`;
  } else {
    badge.dataset.state = 'noface';
    badge.textContent = state.detectorState === 'failed'
      ? 'AI 모델을 불러오지 못함 · 색감·톤만 적용'
      : '얼굴 미검출 · 색감·톤 보정만 적용';
  }
}

function updateEmpty() {
  const empty = $('emptyState');
  const has = state.photos.length > 0;
  empty.hidden = has;
  $('btnExport').disabled = !has;
  $('btnCompare').disabled = !has;
  $('btnOriginal').disabled = !has;
  $('btnUndo').disabled = !has;
  $('btnRedo').disabled = !has;
  for (const id of ['btnCopy', 'btnApplyAll', 'btnReset', 'btnSheetCopy', 'btnSheetAll', 'btnSheetReset']) {
    const el = $(id);
    if (el) el.disabled = !has;
  }
  updateClipboardButtons();
}

function updateMeta() {
  const photo = activePhoto();
  const meta = $('topMeta');
  const info = $('viewerInfo');
  if (!photo) {
    meta.textContent = '';
    info.textContent = '사진을 불러오면 정보가 표시됩니다';
    return;
  }
  const changed = changedCount(photo.params);
  meta.textContent = `${photo.name} · ${state.photos.length}장 · ${changed ? `${changed}개 보정 적용` : '원본'}`;
  info.textContent = `${photo.width} × ${photo.height}px · ${photo.faceCount ? `얼굴 ${photo.faceCount}명` : '얼굴 없음'} · ${changed ? `보정 ${changed}개` : '보정 없음'}`;
  $('viewerHint').textContent = state.compareOn
    ? '핸들을 드래그해 원본과 비교 · 길게 누르면 전체 원본'
    : '캔버스를 길게 누르면 원본 · B 키로 비포/애프터';
}

function syncControls() {
  const photo = activePhoto();
  for (const c of controls) {
    c.setPhoto(photo, { warpEnabled: !!photo?.hasFace });
    if (photo) c.syncValues(photo.params);
  }
  updateHistoryButtons();
}

function updateHistoryButtons() {
  const photo = activePhoto();
  $('btnUndo').disabled = !photo?.history?.canUndo;
  $('btnRedo').disabled = !photo?.history?.canRedo;
}

function updateCompareDom() {
  const wrap = $('compare');
  wrap.hidden = !state.compareOn;
  if (!state.compareOn) return;
  const canvas = $('canvas');
  const holder = $('canvasHolder');
  const cr = canvas.getBoundingClientRect();
  const hr = holder.getBoundingClientRect();
  if (cr.width > 0 && cr.height > 0) {
    wrap.style.left = `${cr.left - hr.left}px`;
    wrap.style.top = `${cr.top - hr.top}px`;
    wrap.style.width = `${cr.width}px`;
    wrap.style.height = `${cr.height}px`;
  }
  const pct = `${(state.split * 100).toFixed(2)}%`;
  $('compareLine').style.left = pct;
  $('compareHandle').style.left = pct;
}

/* ------------------------------------------------------------- actions */
function applyParams(patch, { commit = true, presetId = null } = {}) {
  const photo = activePhoto();
  if (!photo) return;
  photo.params = normalizeParams({ ...photo.params, ...patch });
  photo.activePreset = presetId;
  if (commit) photo.history.push(photo.params);
  for (const c of controls) c.syncValues(photo.params);
  updateMeta();
  updateBadge();
  updateHistoryButtons();
  scheduleRender();
}

function onSliderInput(key, value) {
  const photo = activePhoto();
  if (!photo) return;
  photo.params = normalizeParams({ ...photo.params, [key]: value });
  photo.activePreset = null;
  if (WARP_KEYS.includes(key)) invalidateWarp();
  updateMeta();
  scheduleRender();
}

function onSliderCommit(key, value) {
  const photo = activePhoto();
  if (!photo) return;
  photo.params = normalizeParams({ ...photo.params, [key]: value });
  photo.history.push(photo.params);
  updateHistoryButtons();
  updateMeta();
  for (const c of controls) c.updateCounts(photo.params);
}

function onSliderReset(key) {
  const meta = PARAM_META[key];
  onSliderInput(key, meta.def);
  onSliderCommit(key, meta.def);
  for (const c of controls) c.syncValues(activePhoto().params);
}

function undo() {
  const photo = activePhoto();
  const prev = photo?.history?.undo();
  if (!prev) return;
  photo.params = normalizeParams(prev);
  photo.activePreset = null;
  invalidateWarp();
  for (const c of controls) c.syncValues(photo.params);
  updateMeta();
  updateHistoryButtons();
  scheduleRender();
}

function redo() {
  const photo = activePhoto();
  const next = photo?.history?.redo();
  if (!next) return;
  photo.params = normalizeParams(next);
  invalidateWarp();
  for (const c of controls) c.syncValues(photo.params);
  updateMeta();
  updateHistoryButtons();
  scheduleRender();
}

function resetPhoto() {
  const photo = activePhoto();
  if (!photo) return;
  photo.params = defaultParams();
  photo.activePreset = null;
  photo.history.push(photo.params);
  invalidateWarp();
  for (const c of controls) c.syncValues(photo.params);
  updateMeta();
  updateHistoryButtons();
  scheduleRender();
  toast('이 사진의 보정을 초기화했습니다');
}

function resetGroup(groupId) {
  const group = SLIDER_GROUPS.find((g) => g.id === groupId);
  const photo = activePhoto();
  if (!group || !photo) return;
  const patch = {};
  for (const s of group.sliders) patch[s.key] = s.def;
  applyParams(patch);
}

function copyCurrent() {
  const photo = activePhoto();
  if (!photo) return;
  state.clipboard = copySettings(photo);
  const n = changedCount(photo.params);
  toast(n ? `보정값 ${n}개를 복사했습니다 · 다른 사진에서 붙여넣기` : '기본 보정값을 복사했습니다');
  updateClipboardButtons();
}

function pasteCurrent() {
  const photo = activePhoto();
  if (!photo || !state.clipboard) return;
  photo.params = pasteSettings(photo, state.clipboard).params;
  photo.activePreset = null;
  photo.history.push(photo.params);
  invalidateWarp();
  for (const c of controls) c.syncValues(photo.params);
  updateMeta();
  updateHistoryButtons();
  scheduleRender();
  toast(`${state.clipboard.fromName}의 보정값을 붙여넣었습니다`);
}

function applyAll() {
  const photo = activePhoto();
  if (!photo) return;
  if (state.photos.length < 2) {
    toast('사진이 한 장뿐입니다 · 다른 사진을 추가해 보세요');
    return;
  }
  const { photos, changed } = applyToAll(state.photos, photo.params, { exceptId: photo.id });
  for (const p of photos) {
    if (p !== photo) p.history?.push(p.params);
  }
  state.photos = photos;
  renderFilmstrip();
  toast(changed ? `${changed}장에 같은 보정을 일괄 적용했습니다` : '이미 모든 사진에 같은 보정이 적용되어 있습니다');
}

function updateClipboardButtons() {
  const enabled = !!state.clipboard && state.photos.length > 0;
  for (const b of ['btnPaste', 'btnSheetPaste']) {
    const el = $(b);
    if (el) el.disabled = !enabled;
  }
}

function applyPreset(id) {
  const photo = activePhoto();
  if (!photo) return;
  const preset = getPreset(id);
  if (!preset) return;
  const params = resolvePreset(preset, { stats: photo.stats || {}, hasFace: photo.hasFace });
  photo.params = params;
  photo.activePreset = id;
  photo.history.push(params);
  invalidateWarp();
  for (const c of controls) {
    c.syncValues(params);
    c.markPreset(id);
    c.updateCounts(params);
  }
  updateMeta();
  updateHistoryButtons();
  scheduleRender();
  toast(`‘${preset.name}’ 프리셋을 적용했습니다`);
}

/* ------------------------------------------------------------- compare */
function setCompare(on) {
  state.compareOn = on;
  $('btnCompare').setAttribute('aria-pressed', String(on));
  updateCompareDom();
  updateMeta();
  scheduleRender();
}

function setSplit(fraction) {
  state.split = Math.min(0.98, Math.max(0.02, fraction));
  updateCompareDom();
  scheduleRender();
}

/* -------------------------------------------------------------- export */
function openExport() {
  const photo = activePhoto();
  if (!photo) return;
  $('exportSize').textContent = `${photo.width} × ${photo.height}px (원본)`;
  $('exportModal').hidden = false;
  $('btnExportRun').disabled = false;
}

function closeExport() {
  $('exportModal').hidden = true;
}

async function runExport() {
  const photo = activePhoto();
  if (!photo || !renderer) return;
  const btn = $('btnExportRun');
  btn.disabled = true;
  btn.textContent = '렌더링…';
  try {
    const maxSide = 6000;
    const scale = Math.min(1, maxSide / Math.max(photo.width, photo.height));
    const outW = Math.round(photo.width * scale);
    const outH = Math.round(photo.height * scale);
    const mesh = meshFor(photo, 96);
    renderer.setWarpMesh(mesh);
    const uniforms = buildUniforms(photo.params);
    const imageData = renderer.readPixels(outW, outH, {
      uniforms, split: 0, showOriginal: false, seed: 11,
    });
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    canvas.getContext('2d').putImageData(imageData, 0, 0);
    const mime = state.exportFormat === 'png' ? 'image/png' : 'image/jpeg';
    const quality = state.exportQuality / 100;
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, quality));
    if (!blob) throw new Error('encode failed');
    const base = (photo.name || 'xynxpix').replace(/\.[^.]+$/, '') || 'xynxpix';
    const ext = state.exportFormat === 'png' ? 'png' : 'jpg';
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `xynxpix_${base}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    state.lastExport = { name: a.download, size: blob.size, type: mime, width: outW, height: outH };
    toast(`내보냈습니다 · ${outW}×${outH} ${ext.toUpperCase()} ${(blob.size / 1024).toFixed(0)}KB`);
    closeExport();
  } catch (err) {
    console.error('export failed', err);
    toast('내보내기에 실패했습니다');
  } finally {
    btn.disabled = false;
    btn.textContent = '내보내기';
    invalidateWarp();
    renderer.sourceId = photo.id;
    scheduleRender();
  }
}

/* --------------------------------------------------------------- events */
function bindEvents() {
  $('btnAdd').addEventListener('click', () => $('fileInput').click());
  $('btnEmptyOpen').addEventListener('click', () => $('fileInput').click());
  $('btnEmptySample').addEventListener('click', loadSample);
  $('fileInput').addEventListener('change', async (e) => {
    await addFiles(e.target.files);
    e.target.value = '';
  });

  $('btnUndo').addEventListener('click', undo);
  $('btnRedo').addEventListener('click', redo);
  $('btnCopy').addEventListener('click', copyCurrent);
  $('btnPaste').addEventListener('click', pasteCurrent);
  $('btnApplyAll').addEventListener('click', applyAll);
  $('btnReset').addEventListener('click', resetPhoto);
  $('btnSheetCopy').addEventListener('click', copyCurrent);
  $('btnSheetPaste').addEventListener('click', pasteCurrent);
  $('btnSheetAll').addEventListener('click', applyAll);
  $('btnSheetReset').addEventListener('click', resetPhoto);
  $('btnCompare').addEventListener('click', () => setCompare(!state.compareOn));
  $('btnExport').addEventListener('click', openExport);
  $('btnCloseExport').addEventListener('click', closeExport);
  $('btnExportCancel').addEventListener('click', closeExport);
  $('btnExportRun').addEventListener('click', runExport);
  $('exportModal').addEventListener('click', (e) => {
    if (e.target === $('exportModal')) closeExport();
  });
  $('exportFormat').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-format]');
    if (!btn) return;
    state.exportFormat = btn.dataset.format;
    [...$('exportFormat').children].forEach((b) => b.classList.toggle('active', b === btn));
    $('qualityRow').style.display = state.exportFormat === 'png' ? 'none' : '';
  });
  $('exportQuality').addEventListener('input', (e) => {
    state.exportQuality = Number(e.target.value);
    $('qualityValue').textContent = String(state.exportQuality);
  });

  // original (long press / hold)
  const btnOriginal = $('btnOriginal');
  btnOriginal.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    state.showOriginal = true;
    btnOriginal.setAttribute('aria-pressed', 'true');
    scheduleRender();
  });
  const endOriginal = () => {
    if (!state.showOriginal) return;
    state.showOriginal = false;
    btnOriginal.setAttribute('aria-pressed', 'false');
    scheduleRender();
  };
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => btnOriginal.addEventListener(ev, endOriginal));

  // canvas: long press for original + compare drag
  const holder = $('canvasHolder');
  let longPressTimer = null;
  let dragging = false;

  const startCompareDrag = (clientX) => {
    const rect = $('canvas').getBoundingClientRect();
    if (!rect.width) return;
    setSplit((clientX - rect.left) / rect.width);
  };

  holder.addEventListener('pointerdown', (e) => {
    const photo = activePhoto();
    if (!photo) return;
    const onHandle = e.target.closest('#compareHandle');
    if (state.compareOn && (onHandle || e.target === $('canvas'))) {
      dragging = true;
      holder.setPointerCapture?.(e.pointerId);
      startCompareDrag(e.clientX);
      return;
    }
    if (e.target === $('canvas')) {
      longPressTimer = setTimeout(() => {
        longPressTimer = null;
        state.showOriginal = true;
        scheduleRender();
      }, 320);
    }
  });
  holder.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
    startCompareDrag(e.clientX);
  });
  const endPointer = () => {
    if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
    dragging = false;
    if (state.showOriginal) {
      state.showOriginal = false;
      scheduleRender();
    }
  };
  holder.addEventListener('pointerup', endPointer);
  holder.addEventListener('pointercancel', endPointer);
  holder.addEventListener('pointerleave', () => { if (!dragging) endPointer(); });
  holder.addEventListener('contextmenu', (e) => e.preventDefault());

  // drag & drop
  const overlay = $('dropOverlay');
  let dragDepth = 0;
  ['dragenter', 'dragover'].forEach((ev) => holder.addEventListener(ev, (e) => {
    e.preventDefault();
    if (ev === 'dragenter') dragDepth++;
    overlay.hidden = false;
  }));
  ['dragleave', 'dragend'].forEach((ev) => holder.addEventListener(ev, () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) overlay.hidden = true;
  }));
  holder.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragDepth = 0;
    overlay.hidden = true;
    if (e.dataTransfer?.files?.length) await addFiles(e.dataTransfer.files);
  });

  // keyboard
  window.addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
    } else if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
    } else if (e.key === 'b' || e.key === 'B') {
      if (document.activeElement?.tagName === 'INPUT') return;
      setCompare(!state.compareOn);
    } else if (e.key === 'e' || e.key === 'E') {
      if (document.activeElement?.tagName === 'INPUT') return;
      openExport();
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      if (document.activeElement?.tagName === 'INPUT') return;
      const photo = activePhoto();
      if (!photo) return;
      const id = nextPhotoId(state.photos, photo.id, e.key === 'ArrowRight' ? 1 : -1);
      if (id) setActive(id);
    }
  });

  window.addEventListener('resize', () => scheduleRender());
  if (window.ResizeObserver) {
    new ResizeObserver(() => scheduleRender()).observe($('canvasHolder'));
  }
}

/* ------------------------------------------------------------------ boot */
function boot() {
  renderer = new XynxPixRenderer($('canvas'));
  if (!renderer.ok) {
    toast('이 브라우저는 WebGL2를 지원하지 않습니다. 최신 Chrome/Edge/Safari를 사용해 주세요.', 6000);
    return;
  }

  const deskActions = {
    onSliderInput,
    onSliderCommit,
    onSliderReset,
    onPreset: applyPreset,
    onResetGroup: resetGroup,
  };
  controls = [
    new Controls({ tabsEl: $('panelTabs'), bodyEl: $('panelBody'), actions: deskActions }),
    new Controls({ tabsEl: $('sheetTabs'), bodyEl: $('sheetBody'), actions: deskActions, compact: true }),
  ];

  bindEvents();
  updateEmpty();
  updateClipboardButtons();
  syncControls();
  updateBadge();
  updateMeta();

  // warm up the local AI model in the background (no user photo needed)
  state.detectorState = 'loading';
  state.detector.init().then(() => {
    state.detectorState = 'ready';
    updateBadge();
  }).catch((err) => {
    state.detectorState = 'failed';
    state.detectorError = String(err && err.message || err);
    console.warn('AI model unavailable', state.detectorError);
    updateBadge();
  });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch((err) => {
        console.warn('service worker registration failed', err);
      });
    });
  }

  document.body.dataset.ready = '1';
  window.__xynxpix = { state, renderer, view, applyPreset, setCompare, setSplit, addFiles, runExport };
}

boot();
