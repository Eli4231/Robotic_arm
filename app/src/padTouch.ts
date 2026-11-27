import { Arrow } from './mapping';

export type Touch = { identifier: number | string; pageX: number; pageY: number };
export type Rect = { x: number; y: number; width: number; height: number };
export type ArrowRects = Partial<Record<Arrow, Rect>>;

export function contains(r: Rect | null, { pageX, pageY }: Touch): boolean {
  return !!r && pageX >= r.x && pageX <= r.x + r.width && pageY >= r.y && pageY <= r.y + r.height;
}

function arrowAt(touch: Touch, rects: ArrowRects): Arrow | null {
  for (const [name, rect] of Object.entries(rects) as [Arrow, Rect][]) {
    if (contains(rect, touch)) return name;
  }
  return null;
}

// Decides which arrow the fingers on the pad are holding: the newest finger that is on an arrow.
// React Native's own Pressable can't do this - it keeps the first arrow "pressed" for as long as
// any finger stays on the screen.
export class PadTracker {
  private order: Touch['identifier'][] = []; // oldest first
  private blocked = new Set<Touch['identifier']>();

  // touches: every finger currently down.
  update(touches: Touch[], rects: ArrowRects): Arrow | null {
    const down = new Map(touches.map((t) => [t.identifier, t]));
    this.order = this.order.filter((id) => down.has(id));
    for (const id of this.blocked) if (!down.has(id)) this.blocked.delete(id);
    for (const id of down.keys()) if (!this.order.includes(id)) this.order.push(id);

    for (let i = this.order.length - 1; i >= 0; i--) {
      const id = this.order[i];
      const arrow = this.blocked.has(id) ? null : arrowAt(down.get(id)!, rects);
      if (arrow) return arrow;
    }
    return null;
  }

  // Fingers that are down now never move the arm again, until they are lifted.
  block(): void {
    for (const id of this.order) this.blocked.add(id);
  }
}
