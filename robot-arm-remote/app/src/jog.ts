import { Command, Dir, JogJoint } from './protocol';

// Repeats the jog command while an arrow is held; the robot stops if the repeats stop arriving.
export class JogController {
  private active: { joint: JogJoint; dir: Dir } | null = null;
  private timer?: ReturnType<typeof setInterval>;

  constructor(private send: (command: Command) => void, private intervalMs = 100) {}

  press(joint: JogJoint, dir: Dir): void {
    clearInterval(this.timer);
    this.active = { joint, dir };
    const repeat = () => this.send({ cmd: 'jog', joint, dir });
    repeat();
    this.timer = setInterval(repeat, this.intervalMs);
  }

  // Ignored unless it is the arrow that is currently active.
  release(joint: JogJoint, dir: Dir): void {
    if (this.active?.joint === joint && this.active.dir === dir) this.cancel();
  }

  cancel(options?: { silent?: boolean }): void {
    if (!this.active) return;
    clearInterval(this.timer);
    this.active = null;
    if (!options?.silent) this.send({ cmd: 'stop' });
  }
}
