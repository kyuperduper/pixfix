/**
 * Project / photo collection logic: settings copy → paste → apply-to-all.
 * Pure functions, unit tested; the UI store wraps these.
 */
import { normalizeParams, paramsEqual } from './adjustments.js';

/** Create a photo record. */
export function createPhoto({
  id, name, width = 0, height = 0, params = {}, faces = [], hasFace = null,
}) {
  return {
    id,
    name,
    width,
    height,
    params: normalizeParams(params),
    faces,
    faceCount: faces.length,
    hasFace: hasFace === null ? faces.length > 0 : !!hasFace,
  };
}

/** Snapshot the current parameters for the clipboard. */
export function copySettings(photo) {
  if (!photo) return null;
  return {
    params: normalizeParams(photo.params),
    fromId: photo.id,
    fromName: photo.name || '사진',
    at: Date.now(),
  };
}

/** Paste clipboard settings into a photo (returns a new photo object). */
export function pasteSettings(photo, clipboard) {
  if (!photo || !clipboard || !clipboard.params) return photo;
  return { ...photo, params: normalizeParams(clipboard.params) };
}

/**
 * Apply one parameter set to every photo (or every photo except `exceptId`).
 * Returns { photos, changed } where changed counts photos actually modified.
 */
export function applyToAll(photos, params, { exceptId = null, skipSame = true } = {}) {
  const target = normalizeParams(params);
  let changed = 0;
  const next = photos.map((photo) => {
    if (exceptId !== null && photo.id === exceptId) return photo;
    if (skipSame && paramsEqual(photo.params, target)) return photo;
    changed += 1;
    return { ...photo, params: { ...target } };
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
