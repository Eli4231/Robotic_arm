import { Dir, JogJoint } from './protocol';

export type Vertical = 'shoulder' | 'elbow';
export type Arrow = 'up' | 'down' | 'left' | 'right';

// If the arm moves opposite to an arrow, change the direction here.
export function arrowToJog(arrow: Arrow, vertical: Vertical): { joint: JogJoint; dir: Dir } {
  switch (arrow) {
    case 'right':
      return { joint: 'base', dir: 1 };
    case 'left':
      return { joint: 'base', dir: -1 };
    case 'up':
      return { joint: vertical, dir: 1 };
    case 'down':
      return { joint: vertical, dir: -1 };
  }
}
