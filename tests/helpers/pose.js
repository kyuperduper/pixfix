/**
 * Test helpers: synthetic MediaPipe pose landmark sets (33 points, normalized).
 */

const BASE = {
  0: [0.500, 0.28],   // nose
  7: [0.445, 0.295],  // left ear
  8: [0.555, 0.295],  // right ear
  11: [0.330, 0.395], // left shoulder
  12: [0.670, 0.395], // right shoulder
  13: [0.255, 0.560], // left elbow
  14: [0.745, 0.560], // right elbow
  15: [0.205, 0.700], // left wrist
  16: [0.795, 0.700], // right wrist
  23: [0.405, 0.640], // left hip
  24: [0.595, 0.640], // right hip
  25: [0.400, 0.820], // left knee
  26: [0.600, 0.820], // right knee
  27: [0.395, 0.965], // left ankle
  28: [0.605, 0.965], // right ankle
};

/** Full-body synthetic pose; other indices get a neutral guess. */
export function syntheticPose(overrides = {}) {
  const points = Array.from({ length: 33 }, (_, i) => ({
    x: 0.5, y: 0.5, z: 0, visibility: 1,
  }));
  for (const [index, [x, y]] of Object.entries({ ...BASE, ...overrides })) {
    points[Number(index)] = { x, y, z: 0, visibility: 1 };
  }
  return points;
}

/** Pose where only the upper body is inside the frame. */
export function bustPose(overrides = {}) {
  return syntheticPose({ 23: [0.40, 1.10], 24: [0.60, 1.10], 25: [0.40, 1.3], 26: [0.60, 1.3], ...overrides });
}
