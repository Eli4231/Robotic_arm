import { readFileSync } from 'node:fs';

// Servo pulse widths in microseconds. tools/limits.json is the shared source for every component.
const config = JSON.parse(readFileSync(new URL('../../tools/limits.json', import.meta.url), 'utf8'));

export const JOINTS = ['base', 'shoulder', 'elbow', 'wristPitch', 'wristRoll', 'claw'] as const;
export type Joint = (typeof JOINTS)[number];
export type ArmJoint = Exclude<Joint, 'claw'>;
export type Position = Record<Joint, number>;

export const LIMITS: Record<Joint, readonly [number, number]> = config.limits;
export const CLAW_OPEN: number = config.clawOpen;
export const HOME: Position = config.home;
