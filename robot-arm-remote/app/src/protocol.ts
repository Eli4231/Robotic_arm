// Messages exchanged with the robot. See docs/superpowers/specs.
export type JogJoint = 'base' | 'shoulder' | 'elbow' | 'wristPitch' | 'wristRoll';
export type Dir = 1 | -1;
export type Command =
  | { cmd: 'jog'; joint: JogJoint; dir: Dir }
  | { cmd: 'claw'; value: 'open' | 'close' }
  | { cmd: 'stop' | 'estop' | 'resume' | 'ping' };

export type RobotState = {
  type: 'state';
  base: number;
  shoulder: number;
  elbow: number;
  wristPitch: number;
  wristRoll: number;
  claw: number;
  estop: boolean;
};

export function parseServerMessage(raw: string): RobotState | { type: 'busy' } | null {
  let message: any;
  try {
    message = JSON.parse(raw);
  } catch {
    return null;
  }
  if (message?.type === 'busy') return { type: 'busy' };
  if (message?.type !== 'state' || typeof message.estop !== 'boolean') return null;
  const { base, shoulder, elbow, wristPitch, wristRoll, claw, estop } = message;
  const positions = [base, shoulder, elbow, wristPitch, wristRoll, claw];
  if (positions.some((position) => typeof position !== 'number')) return null;
  return { type: 'state', base, shoulder, elbow, wristPitch, wristRoll, claw, estop };
}

// Turns what the user typed into the robot's WebSocket address, or null if it isn't an IPv4 address.
export function toRobotUrl(input: string): string | null {
  const host = input.trim().replace(/^ws:\/\//i, '').replace(/\/$/, '').replace(/:81$/, '');
  const parts = host.split('.');
  const valid = parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255);
  return valid ? `ws://${host}:81` : null;
}
