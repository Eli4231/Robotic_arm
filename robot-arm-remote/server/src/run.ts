import { randomUUID } from 'node:crypto';
import type { Position } from './limits.ts';
import type { FaultReason, FromController, ToController } from './protocol.ts';
import type { EventInput } from './store.ts';
import { expectedMs, type Action } from './task.ts';

type Options = {
  runId: number;
  actions: Action[];
  timings: { acceptMs: number; doneGraceMs: number };
  position: () => Position;
  send: (message: ToController) => void;
  onEvent: (event: EventInput) => void;
  onFinished: () => void;
  onFault: (reason: FaultReason) => void;
};

// Sends the actions of one run to the controller, one at a time.
// `accepted` means the controller started the action, `done` that it finished commanding it.
export class ActiveRun {
  // Random rather than counted: the controller remembers old ids, and a new database would repeat them.
  actionId = randomUUID() as string;
  private index = 0;
  private accepted = false;
  private cancelled = false;
  private timer: NodeJS.Timeout | undefined;
  private readonly options: Options;

  constructor(options: Options) {
    this.options = options;
  }

  get action(): Action { return this.options.actions[this.index]; }
  get actionNumber(): number { return this.index + 1; }

  start(): void {
    this.execute();
    this.wait(this.options.timings.acceptMs, () => {
      this.event('ACTION_RESENT', { severity: 'warn' });
      if (this.cancelled) return;
      this.execute();
      this.wait(this.options.timings.acceptMs, () => this.options.onFault('NO_ACCEPT'));
    });
  }

  handle(message: FromController): void {
    if (this.cancelled || !('actionId' in message) || message.actionId !== this.actionId) return;
    if (message.type === 'accepted') this.accept();
    if (message.type === 'done') this.finishAction();
    if (message.type === 'rejected') {
      this.event('ACTION_REJECTED', { severity: 'error', details: { reason: message.reason } });
      if (!this.cancelled) this.options.onFault('CONTROLLER_REJECTED');
    }
  }

  // After this nothing more is sent and no callback fires.
  cancel(): void {
    this.cancelled = true;
    clearTimeout(this.timer);
  }

  private execute(): void {
    this.options.send({ type: 'execute', actionId: this.actionId, action: this.action });
  }

  private accept(): void {
    if (this.accepted) return;
    this.accepted = true;
    const { timings, position } = this.options;
    this.wait(expectedMs(this.action, position()) + timings.doneGraceMs, () => this.options.onFault('NO_DONE'));
    this.event('ACTION_ACCEPTED');
  }

  private finishAction(): void {
    this.accept(); // the accepted message itself may have been lost
    if (this.cancelled) return;
    clearTimeout(this.timer);
    this.event('ACTION_DONE');
    if (this.cancelled) return;
    if (this.index === this.options.actions.length - 1) {
      this.options.onFinished();
      return;
    }
    this.index++;
    this.actionId = randomUUID();
    this.accepted = false;
    this.start();
  }

  private wait(ms: number, onTimeout: () => void): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(onTimeout, ms);
  }

  // Recording can fail, and the machine then cancels this run: check `cancelled` afterwards.
  private event(type: string, extra: Partial<EventInput> = {}): void {
    this.options.onEvent({
      type, runId: this.options.runId, actionId: this.actionId, ...extra,
      details: { actionNumber: this.actionNumber, action: this.action.type, ...extra.details },
    });
  }
}
