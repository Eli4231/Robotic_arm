// Which operator may move the arm. Released a while after they disconnect.
export class Control {
  holder: string | null = null;
  private timer: NodeJS.Timeout | undefined;
  private readonly releaseMs: number;
  private readonly onRelease: (username: string) => void;

  constructor(releaseMs: number, onRelease: (username: string) => void) {
    this.releaseMs = releaseMs;
    this.onRelease = onRelease;
  }

  take(username: string): boolean {
    if (this.holder !== null && this.holder !== username) return false;
    this.holder = username;
    return true;
  }

  release(): void {
    this.cancelRelease();
    this.holder = null;
  }

  scheduleRelease(): void {
    this.timer ??= setTimeout(() => {
      const username = this.holder;
      this.release();
      if (username !== null) this.onRelease(username);
    }, this.releaseMs);
  }

  cancelRelease(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}
