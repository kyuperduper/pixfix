/**
 * Document snapshots for undo/redo.
 *
 * A retouch document is more than the slider values: it also carries every
 * person's individual values, which person is selected, and the manual spot
 * healing list. History stores these snapshots so undo brings back all of it.
 */
import { normalizeParams } from './adjustments.js';
import { normalizeFaceParamsList } from './face_state.js';
import { normalizeSpots } from './heal.js';

export function snapshotDocument(photo) {
  const doc = {
    params: { ...(photo?.params || {}) },
    faceParams: (photo?.faceParams || []).map((f) => ({ ...f })),
    activeFace: photo?.activeFace || 0,
    spots: (photo?.spots || []).map((s) => ({ ...s })),
  };
  return doc;
}

export function normalizeDocument(doc = {}) {
  const faceParams = Array.isArray(doc.faceParams) && doc.faceParams.length
    ? doc.faceParams
    : [doc.params || {}];
  const normalized = normalizeFaceParamsList(faceParams, faceParams.length, doc.params || {});
  const count = normalized.length;
  const activeFace = Math.max(0, Math.min(count - 1, Math.floor(doc.activeFace) || 0));
  return {
    params: normalizeParams(doc.params),
    faceParams: normalized,
    activeFace,
    spots: normalizeSpots(doc.spots),
  };
}

export function documentsEqual(a, b) {
  if (!a || !b) return a === b;
  const ka = normalizeDocument(a);
  const kb = normalizeDocument(b);
  return JSON.stringify(ka) === JSON.stringify(kb);
}
