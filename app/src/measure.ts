import { ComponentRef } from 'react';
import { View } from 'react-native';
import { Rect } from './padTouch';

// Position of a view in the same coordinates as a touch's pageX / pageY.
export function measureInPage(view: ComponentRef<typeof View>, done: (rect: Rect) => void): void {
  view.measure((_x, _y, width, height, x, y) => done({ x, y, width, height }));
}
