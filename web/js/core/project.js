/**
 * Project / photo collection logic: settings copy → paste → apply-to-all.
 * Pure functions, unit tested; the UI store wraps these.
 */
import { normalizeParams, paramsEqual, pickFaceParams } from './adjustments.js';
import { faceSlots, createFaceParamsList } from './face_state.js';

/** Create a photo record. */
export function createPhoto({
  id, name, width = 0, height = 0, params = {}, faces = [], hasFace = null,
  faceParams = null, activeFace = 0, spots = [],
}) {
  const baseParams = normalizeParams(params);
  const slots = faceSlots(faces.length);
  return {
    id,
    name,
    width,
    height,
    params: baseParams,
    faceParams: faceParams ? faceParams.map((f) => ({ ...f })) : createFaceParamsList(slots, baseParams),
    activeFace: Math.max(0, Math.min(slots - 1, Math.floor(activeFace) || 0)),
    spots: Array.isArray(spots) ? spots.map((s) => ({ ...s })) : [],
    faces,
    faceCount: faces.length,
    hasFace: hasFace === null ? faces.length > 0 : !!hasFace,
  };
}

/** Snapshot the current parameters for the clipboard (grade + one person). */
export function copySettings(photo) {
  if (!photo) return null;
  return {
    params: normalizeParams(photo.params),
    face: pickFaceParams(photo.params),
    faces: (photo.faceParams || []).map((f) => ({ ...f })),
    faceCount: photo.faceCount || 0,
    fromId: photo.id,
    fromName: photo.name || '사진',
    at: Date.now(),
  };
}

/**
 * Paste clipboard settings into a photo (returns a new photo object).
 * The global look is restored and every detected person receives the copied
 * face retouch values, so a batch keeps each photo's own people consistent.
 */
export function pasteSettings(photo, clipboard) {
  if (!photo || !clipboard || !clipboard.params) return photo;
  const params = normalizeParams(clipboard.params);
  const slots = Math.max(1, (photo.faceParams || []).length || faceSlots(photo.faceCount || 0));
  const face = clipboard.face || pickFaceParams(params);
  return {
    ...photo,
    params,
    faceParams: Array.from({ length: slots }, () => ({ ...face })),
    activeFace: photo.activeFace || 0,
  };
}

/**
 * Apply one parameter set to every photo (or every photo except `exceptId`).
 * Returns { photos, changed } where changed counts photos actually modified.
 */
export function applyToAll(photos, params, { exceptId = null, skipSame = true, face = null } = {}) {
  const target = normalizeParams(params);
  const targetFace = face || pickFaceParams(target);
  let changed = 0;
  const next = photos.map((photo) => {
    if (exceptId !== null && photo.id === exceptId) return photo;
    if (skipSame && paramsEqual(photo.params, target)) return photo;
    changed += 1;
    const slots = Math.max(1, (photo.faceParams || []).length || faceSlots(photo.faceCount || 0));
    return {
      ...photo,
      params: { ...target },
      faceParams: Array.from({ length: slots }, () => ({ ...targetFace })),
    };
  });
  return { photos: next, changed };
}

/** Photos that differ from the active one's settings (for bulk hints). */
export function differingPhotos(photos, params) {
  return photos.filter((p) => !paramsEqual(p.params, params));
}

export function findPhoto(photos, id) {
  return photos.find((p) => p.id === id) || null;
}

export function nextPhotoId(photos, fromId, step = 1) {
  if (!photos.length) return null;
  const idx = photos.findIndex((p) => p.id === fromId);
  if (idx < 0) return photos[0].id;
  const next = (idx + step + photos.length) % photos.length;
  return photos[next].id;
}

/** Aggregate stats for the status bar. */
export function projectSummary(photos) {
  const faces = photos.reduce((n, p) => n + (p.faceCount || 0), 0);
  const retouched = photos.filter((p) => {
    const params = p.params || {};
    return Object.keys(params).some((k) => k !== 'skinTexture' && params[k] !== 0);
  }).length;
  return { count: photos.length, faces, retouched };
}
