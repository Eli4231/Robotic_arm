import { Dir, JogMessage, JointName } from './server/protocol';

// Repeats the jog message while an arrow is held; the arm stops if the repeats stop arriving.
export class JogController {
  private active: { joint: JointName; dir: Dir } | null = null;
  private timer?: ReturnType<typeof setInterval>;

  constructor(private send: (message: JogMessage) => void, private intervalMs = 100) {}

  press(joint: JointName, dir: Dir): void {
    clearInterval(this.timer);
    this.active = { joint, dir };
    const repeat = () => this.send({ type: 'jog', joint, dir });
    repeat();
    this.timer = setInterval(repeat, this.intervalMs);
  }

  // Ignored unless it is the arrow that is currently active.
  release(joint: JointName, dir: Dir): void {
    if (this.active?.joint === joint && this.active.dir === dir) this.cancel();
  }

  cancel(options?: { silent?: boolean }): void {
    if (!this.active) return;
    clearInterval(this.timer);
    this.active = null;
    if (!options?.silent) this.send({ type: 'jogStop' });
  }
}
