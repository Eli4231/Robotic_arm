// Calibrated range of every joint in microseconds, for the position gauges.
// Must match firmware/include/arm_limits.h and tools/limits.json (the latter is checked by
// __tests__/joints.test.ts).
export const JOINT_LIMITS = {
  base: [600, 2400],
  shoulder: [1170, 2500],
  elbow: [600, 1820],
  wristPitch: [500, 1800],
  wristRoll: [600, 2500],
  claw: [1430, 2220],
} as const;

export type Joint = keyof typeof JOINT_LIMITS;

export const JOINT_NAMES: Record<Joint, string> = {
  base: 'בסיס',
  shoulder: 'כתף',
  elbow: 'מרפק',
  wristPitch: 'הטיה',
  wristRoll: 'סיבוב',
  claw: 'צבת',
};

// Where a position sits inside the joint's range, 0..1.
export function fraction(joint: Joint, position: number): number {
  const [min, max] = JOINT_LIMITS[joint];
  return Math.min(1, Math.max(0, (position - min) / (max - min)));
}
