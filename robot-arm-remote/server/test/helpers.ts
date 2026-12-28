import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { HOME, type Position } from '../src/limits.ts';
import { Machine, type ControllerLink } from '../src/machine.ts';
import type { AppRequest, FromController, Mode, Reply, ToController } from '../src/protocol.ts';
import { Store } from '../src/store.ts';
import type { Action } from '../src/task.ts';

const { claw: _, ...pose } = HOME;
export const move = (name: string, change: Partial<typeof pose> = {}): Action =>
  ({ type: 'move', name, position: { ...pose, ...change } });

export const transfer: Action[] = [
  move('start'), move('pickup', { base: 1300 }), { type: 'claw', op: 'close', width: 1900 },
  move('target', { base: 1700 }), { type: 'claw', op: 'open' }, move('start'),
];

type Body<T> = T extends { requestId: string } ? Omit<T, 'requestId'> & { requestId?: string } : T;

export class FakeLink implements ControllerLink {
  sent: ToController[] = [];
  closed = false;
  send(message: ToController) { this.sent.push(message); }
  close() { this.closed = true; }
  of<T extends ToController['type']>(type: T) {
    return this.sent.filter((m): m is Extract<ToController, { type: T }> => m.type === type);
  }
  // Anything that could make the arm move.
  motions() { return this.sent.filter((m) => ['enable', 'execute', 'jog'].includes(m.type)); }
}

// A machine on a fake clock, with the test playing the controller.
export class Harness {
  readonly store = new Store(':memory:');
  readonly machine: Machine;
  link = new FakeLink();
  position: Position = { ...HOME };
  actionId: string | null = null;
  private answered = 0;
  private requests = 0;
  private readonly t: TestContext;

  constructor(t: TestContext) {
    this.t = t;
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 });
    this.machine = new Machine({ store: this.store, onChange: () => {} });
    t.after(() => { this.machine.close(); this.store.close(); });
  }

  get snap() { return this.machine.snapshot(); }

  ask(username: string, body: Body<AppRequest>): Reply {
    const request = { requestId: `r${++this.requests}`, ...body } as AppRequest;
    return this.machine.request(username, request);
  }

  ok(username: string, body: Body<AppRequest>): Reply {
    const reply = this.ask(username, body);
    assert.ok(reply.ok, `${body.type}: ${reply.code} ${reply.detail ?? ''}`);
    return reply;
  }

  from(message: FromController) { this.machine.controllerMessage(message); }

  hello(bootId = 'boot-1', positionKnown = true) {
    this.link = new FakeLink();
    this.answered = 0;
    this.actionId = null;
    this.machine.controllerConnected(this.link, { bootId, positionKnown });
    this.report();
  }

  report() { this.from({ type: 'state', position: this.position, actionId: this.actionId }); }

  silent(ms: number) { this.t.mock.timers.tick(ms); }

  // Time passes while the controller keeps answering heartbeats and reporting state.
  alive(ms: number) {
    for (let left = ms; left > 0; left -= 100) {
      this.silent(Math.min(100, left));
      const heartbeats = this.link.of('heartbeat');
      for (const { seq } of heartbeats.slice(this.answered)) this.from({ type: 'pong', seq });
      this.answered = heartbeats.length;
      this.report();
    }
  }

  toIdle(username: string, mode: Mode = 'MANUAL') {
    this.machine.operatorConnected(username);
    this.hello();
    this.ok(username, { type: 'takeControl' });
    this.confirm(username);
    this.from({ type: 'ready' });
    if (mode === 'TASK') this.ok(username, { type: 'setMode', mode });
    assert.equal(this.snap.state, 'IDLE');
  }

  confirm(username: string) { this.ok(username, { type: 'confirm', confirmId: this.snap.confirmId! }); }

  addTask(actions: Action[] = transfer): number {
    return this.store.createTask('transfer', actions).id;
  }

  // The most recent action the server asked for.
  get last() { return this.link.of('execute').at(-1)!; }
  accept() { this.actionId = this.last.actionId; this.from({ type: 'accepted', actionId: this.actionId }); }
  done() { const actionId = this.last.actionId; this.actionId = null; this.from({ type: 'done', actionId }); }
  confirmStop() { this.actionId = null; this.from({ type: 'stopped', stopId: this.link.of('stop').at(-1)!.stopId }); }
  events(type: string) { return this.store.listEvents({ type, limit: 500 }); }
}
