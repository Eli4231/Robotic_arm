import { Dir, JointName } from './server/protocol';

export type Vertical = 'shoulder' | 'elbow' | 'wristPitch';
export type Arrow = 'up' | 'down' | 'left' | 'right' | 'rollLeft' | 'rollRight' | 'clawOpen' | 'clawClose';

// If the arm moves opposite to an arrow, change the direction here.
export function arrowToJog(arrow: Arrow, vertical: Vertical): { joint: JointName; dir: Dir } {
  switch (arrow) {
    // Measured on the arm: a smaller pulse turns the base right, seen from behind.
    case 'right':
      return { joint: 'base', dir: -1 };
    case 'left':
      return { joint: 'base', dir: 1 };
    case 'rollRight':
      return { joint: 'wristRoll', dir: 1 };
    case 'rollLeft':
      return { joint: 'wristRoll', dir: -1 };
    // A larger pulse closes the claw (measured).
    case 'clawClose':
      return { joint: 'claw', dir: 1 };
    case 'clawOpen':
      return { joint: 'claw', dir: -1 };
    case 'up':
      return { joint: vertical, dir: 1 };
    case 'down':
      return { joint: vertical, dir: -1 };
  }
}
