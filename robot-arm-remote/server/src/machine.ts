import { randomUUID } from 'node:crypto';
import { Control } from './control.ts';
import { HOME, type Position } from './limits.ts';
import type {
  AppRequest, Code, FaultReason, FromController, MachineState, Mode, Reply, Snapshot, ToController,
} from './protocol.ts';
import { ActiveRun } from './run.ts';
import type { EventInput, RunResult, Store } from './store.ts';
import { checkActions } from './task.ts';

export const TIMINGS = {
  acceptMs: 3000, // execute -> accepted, before one resend and again before a fault
  doneGraceMs: 3000, // on top of the expected duration
  stopAckMs: 3000,
  enableMs: 10_000,
  controllerSilenceMs: 3000,
  heartbeatMs: 1000,
  jogExpiryMs: 450,
  linkSlowMs: 1000,
  controlReleaseMs: 10_000,
  snapshotMs: 500,
};
export type Timings = typeof TIMINGS;

export type ControllerLink = { send(message: ToController): void; close(): void };

type Answer = Omit<Reply, 'type' | 'requestId' | 'duplicate'>;

const REJECTION_LOG_MS = 5000;
const REMEMBERED_REPLIES = 1000;
const DEFAULT_LIMIT = 100;
// Requests that must not take effect twice. `stop` is left out so that repeating it always works.
const ONCE = new Set<AppRequest['type']>([
  'takeControl', 'releaseControl', 'acknowledge', 'confirm', 'setMode', 'startTask', 'saveTask', 'deleteTask',
]);

const OK: Answer = { ok: true };
const refuse = (code: Code, detail?: string): Answer => ({ ok: false, code, detail });

// All rules of the machine. Everything here is synchronous, so two requests can never interleave,
// and nothing here knows about the network.
export class Machine {
  private state: MachineState = 'OFFLINE';
  private mode: Mode = 'MANUAL';
  private fault: FaultReason | null = null;
  private position: Position | null = null;
  private positionKnown = false;
  private confirmId: string | null = null;
  private link: ControllerLink | null = null;
  private bootId: string | null = null;
  private lastSeen = 0;
  private stopId: string | null = null; // a stop the controller has not confirmed yet
  private active: { run: ActiveRun; id: number; taskId: number; taskName: string; actionCount: number } | null = null;
  private lastRun: Snapshot['lastRun'] = null;

  private readonly control: Control;
  private readonly operators = new Set<string>();
  private readonly replies = new Map<string, Reply>();
  private readonly rejectionLoggedAt = new Map<string, number>();

  private stateTimer: NodeJS.Timeout | undefined; // belongs to the current state, cleared when it changes
  private silenceTimer: NodeJS.Timeout | undefined;
  private heartbeatTimer: NodeJS.Timeout | undefined;
  private heartbeats: { seq: number; at: number }[] = []; // not answered yet
  private seq = 0;
  private roundTripMs = 0;

  private readonly store: Store;
  private readonly timings: Timings;
  private readonly onChange: (snapshot: Snapshot) => void;

  constructor(options: { store: Store; timings?: Partial<Timings>; onChange: (snapshot: Snapshot) => void }) {
    this.store = options.store;
    this.timings = { ...TIMINGS, ...options.timings };
    this.onChange = options.onChange;
    this.control = new Control(this.timings.controlReleaseMs, (username) => {
      this.log({ type: 'CONTROL_RELEASED', username, details: { afterDisconnect: true } });
      this.changed();
    });
  }

  // ---- Operators ----

  request(username: string, request: AppRequest): Reply {
    const requestId = 'requestId' in request ? request.requestId : null;
    const key = ONCE.has(request.type) ? JSON.stringify([username, requestId]) : null;
    const previous = key === null ? undefined : this.replies.get(key);
    if (previous) {
      this.log({ type: 'DUPLICATE', severity: 'warn', username, details: { request: request.type } });
      return { ...previous, duplicate: true };
    }

    let answer: Answer;
    try {
      answer = this.handle(username, request);
    } catch (error) {
      console.error('Request failed:', request.type, error);
      answer = refuse('LOG_UNAVAILABLE');
    }
    if (!answer.ok) this.rejected(username, request.type, answer);

    const reply: Reply = { type: 'reply', requestId, ...answer };
    if (key !== null) {
      this.replies.set(key, reply);
      if (this.replies.size > REMEMBERED_REPLIES) this.replies.delete(this.replies.keys().next().value!);
    }
    return reply;
  }

  // Also used for requests that were refused before they reached the machine.
  rejected(username: string | undefined, request: string, answer: Pick<Answer, 'code' | 'detail' | 'actionIndex'>): void {
    // A held button repeats every 100 ms, a broken client may repeat anything, and strangers must not fill the disk.
    if (request === 'jog' || answer.code === 'BAD_REQUEST' || username === undefined) {
      const key = JSON.stringify([username, request, answer.code]);
      const loggedAt = this.rejectionLoggedAt.get(key);
      if (loggedAt !== undefined && Date.now() - loggedAt < REJECTION_LOG_MS) return;
      this.rejectionLoggedAt.set(key, Date.now());
    }
    const { code, detail, actionIndex } = answer;
    this.log({ type: 'REJECTED', severity: 'warn', username, code, details: { request, detail, actionIndex } });
  }

  operatorConnected(username: string): void {
    this.operators.add(username);
    if (this.control.holder === username) this.control.cancelRelease();
    this.log({ type: 'OPERATOR_CONNECTED', username });
    this.changed();
  }

  operatorDisconnected(username: string): void {
    this.operators.delete(username);
    this.log({ type: 'OPERATOR_DISCONNECTED', severity: 'warn', username });
    if (this.control.holder === username && this.state === 'JOGGING') this.endJog();
    this.releaseIfAway();
    this.changed();
  }

  private handle(username: string, request: AppRequest): Answer {
    switch (request.type) {
      case 'takeControl': {
        if (this.control.holder === username) return OK;
        if (!this.control.take(username)) return refuse('CONTROL_TAKEN', this.control.holder!);
        this.log({ type: 'CONTROL_TAKEN', username });
        this.changed();
        return OK;
      }
      case 'releaseControl': {
        if (this.control.holder !== username) return refuse('NOT_IN_CONTROL');
        if (['RUNNING', 'STOPPING', 'JOGGING', 'ENABLING'].includes(this.state)) return refuse('BUSY');
        this.control.release();
        this.log({ type: 'CONTROL_RELEASED', username });
        this.changed();
        return OK;
      }
      case 'acknowledge': return this.acknowledge(username);
      case 'confirm': return this.confirm(username, request.confirmId);
      case 'setMode': return this.setMode(username, request.mode);
      case 'stop': return this.requestStop(username);
      case 'jog': return this.jog(username, request);
      case 'jogStop': {
        if (this.state === 'JOGGING' && this.control.holder === username) this.endJog();
        return OK;
      }
      case 'startTask': return this.startTask(username, request.taskId);
      case 'saveTask': return this.saveTask(username, request);
      case 'deleteTask': {
        if (this.active?.taskId === request.taskId) return refuse('BUSY');
        if (!this.store.deleteTask(request.taskId)) return refuse('NOT_FOUND');
        this.log({ type: 'TASK_DELETED', username, details: { taskId: request.taskId } });
        return OK;
      }
      case 'listTasks': return { ok: true, data: this.store.listTasks() };
      case 'listRuns': return { ok: true, data: this.store.listRuns(request.limit ?? DEFAULT_LIMIT, request.beforeId) };
      case 'getRun': {
        const run = this.store.getRun(request.runId);
        return run ? { ok: true, data: run } : refuse('NOT_FOUND');
      }
      case 'listEvents': {
        const { eventType, runId, beforeId, limit = DEFAULT_LIMIT } = request;
        return { ok: true, data: this.store.listEvents({ type: eventType, runId, beforeId, limit }) };
      }
    }
  }

  private acknowledge(username: string): Answer {
    if (this.control.holder !== username) return refuse('NOT_IN_CONTROL');
    if (this.state !== 'STOPPED' && this.state !== 'FAULT') return refuse('BAD_REQUEST', 'nothing to acknowledge');
    // Without the controller's confirmation the arm may still be moving.
    if (this.stopId !== null) return refuse('STOP_UNCONFIRMED');
    this.setState('NEEDS_CONFIRM', { type: 'ACKNOWLEDGED', username });
    return OK;
  }

  private confirm(username: string, confirmId: string): Answer {
    if (this.control.holder !== username) return refuse('NOT_IN_CONTROL');
    if (this.state === 'IDLE') return refuse('BAD_REQUEST', 'already confirmed');
    if (this.state !== 'NEEDS_CONFIRM') return refuse(this.notIdleCode());
    // The controller may have restarted since, and then enabling it could be a sudden move.
    if (confirmId !== this.confirmId) return refuse('CONFIRM_OUTDATED');
    this.setState('ENABLING', { type: 'CONFIRMED', username, details: { positionKnown: this.positionKnown } });
    this.stateTimer = setTimeout(() => this.fail('ENABLE_TIMEOUT'), this.timings.enableMs);
    this.send({ type: 'enable' });
    return OK;
  }

  private setMode(username: string, mode: Mode): Answer {
    if (this.control.holder !== username) return refuse('NOT_IN_CONTROL');
    if (this.state !== 'IDLE') return refuse('NOT_IDLE');
    if (this.mode === mode) return OK;
    this.mode = mode;
    this.log({ type: 'MODE_CHANGED', username, details: { mode } });
    this.changed();
    return OK;
  }

  private requestStop(username: string): Answer {
    if (this.state === 'OFFLINE') return refuse('OFFLINE');
    if (this.state === 'STOPPING' || this.state === 'STOPPED') return OK;
    this.active?.run.cancel();
    this.sendStop();
    const event = { type: 'STOP_REQUESTED', severity: 'warn', username, ...this.runInfo() } as const;
    if (this.state === 'FAULT') {
      this.log(event);
      return OK;
    }
    this.setState('STOPPING', event);
    this.stateTimer = setTimeout(() => this.fail('NO_STOP_ACK'), this.timings.stopAckMs);
    return OK;
  }

  private jog(username: string, { joint, dir }: Extract<AppRequest, { type: 'jog' }>): Answer {
    if (this.control.holder !== username) return refuse('NOT_IN_CONTROL');
    if (this.state !== 'IDLE' && this.state !== 'JOGGING') return refuse(this.notIdleCode());
    if (this.mode !== 'MANUAL') return refuse('WRONG_MODE');
    if (this.linkSlow()) return refuse('LINK_SLOW');
    if (this.state === 'IDLE') this.setState('JOGGING', { type: 'JOG_STARTED', username, details: { joint, dir } });
    clearTimeout(this.stateTimer);
    this.stateTimer = setTimeout(() => this.endJog(), this.timings.jogExpiryMs);
    this.send({ type: 'jog', joint, dir });
    return OK;
  }

  private endJog(): void {
    this.send({ type: 'jogStop' });
    this.setState('IDLE', { type: 'JOG_ENDED', username: this.control.holder ?? undefined });
  }

  private startTask(username: string, taskId: number): Answer {
    if (this.control.holder !== username) return refuse('NOT_IN_CONTROL');
    if (this.mode !== 'TASK') return refuse('WRONG_MODE');
    if (this.state !== 'IDLE') return refuse(this.notIdleCode());
    const task = this.store.getTask(taskId);
    if (!task) return refuse('NOT_FOUND');
    const check = checkActions(task.actions);
    if (!check.ok) return { ...refuse('INVALID_TASK', check.detail), actionIndex: check.actionIndex };
    const { actions } = check;

    // Throws when the log cannot be written, before anything was sent.
    const runId = this.store.startRun({ id: task.id, name: task.name, actions }, username);
    const run = new ActiveRun({
      runId,
      actions,
      timings: this.timings,
      position: () => this.position ?? HOME,
      send: (message) => this.send(message),
      onEvent: (event) => { this.log(event); this.changed(); },
      onFinished: () => {
        this.endRun('SUCCEEDED', null);
        this.setState('IDLE', { type: 'RUN_SUCCEEDED', runId });
        this.releaseIfAway();
      },
      onFault: (reason) => this.fail(reason),
    });
    this.active = { run, id: runId, taskId: task.id, taskName: task.name, actionCount: actions.length };
    this.setState('RUNNING');
    run.start();
    return { ok: true, data: { runId } };
  }

  private saveTask(username: string, request: Extract<AppRequest, { type: 'saveTask' }>): Answer {
    if (request.id !== undefined && this.active?.taskId === request.id) return refuse('BUSY');
    const check = checkActions(request.actions);
    if (!check.ok) return { ...refuse('INVALID_TASK', check.detail), actionIndex: check.actionIndex };
    if (request.id !== undefined && request.version === undefined) return refuse('BAD_REQUEST', 'version is missing');
    const task = request.id === undefined
      ? this.store.createTask(request.name, check.actions)
      : this.store.updateTask(request.id, request.version!, request.name, check.actions);
    if (typeof task === 'string') return refuse(task);
    this.log({ type: 'TASK_SAVED', username, details: { taskId: task.id, name: task.name, version: task.version } });
    return { ok: true, data: task };
  }

  // The refusal for a request that needs IDLE.
  private notIdleCode(): Code {
    if (this.state === 'OFFLINE') return 'OFFLINE';
    return ['NEEDS_CONFIRM', 'STOPPED', 'FAULT'].includes(this.state) ? 'NEEDS_CONFIRM' : 'BUSY';
  }

  // ---- Controller ----

  controllerConnected(link: ControllerLink, hello: { bootId: string; positionKnown: boolean }): void {
    this.controllerDisconnected(); // a new connection replaces one that died unnoticed
    this.link = link;
    this.position = null;
    this.positionKnown = hello.positionKnown;
    this.stopId = null; // a controller halts by itself when it loses the connection
    this.heard();
    const rebooted = this.bootId !== null && this.bootId !== hello.bootId;
    this.bootId = hello.bootId;
    this.setState('NEEDS_CONFIRM', {
      type: 'CONTROLLER_CONNECTED', details: { bootId: hello.bootId, rebooted, positionKnown: hello.positionKnown },
    });
    this.heartbeat();
    this.heartbeatTimer = setInterval(() => this.heartbeat(), this.timings.heartbeatMs);
  }

  controllerDisconnected(): void {
    if (!this.link) return;
    const { link } = this;
    const info = this.runInfo();
    this.link = null;
    this.heartbeats = [];
    this.roundTripMs = 0;
    clearTimeout(this.silenceTimer);
    clearInterval(this.heartbeatTimer);
    this.endRun('FAILED', 'CONTROLLER_LOST');
    this.setState('OFFLINE', { type: 'CONTROLLER_LOST', severity: 'error', code: 'CONTROLLER_LOST', ...info });
    this.releaseIfAway();
    link.close();
  }

  controllerMessage(message: FromController): void {
    if (!this.link) return;
    this.heard();
    switch (message.type) {
      case 'pong': {
        const sent = this.heartbeats.find(({ seq }) => seq === message.seq);
        if (sent) this.roundTripMs = Date.now() - sent.at;
        this.heartbeats = this.heartbeats.filter(({ seq }) => seq > message.seq);
        return;
      }
      case 'ready':
        if (this.state !== 'ENABLING') return;
        this.positionKnown = true;
        this.setState('IDLE', { type: 'READY' });
        return;
      case 'state':
        this.position = message.position;
        this.checkAction(message.actionId);
        this.changed();
        return;
      case 'stopped':
        if (message.stopId === this.stopId) this.stopConfirmed();
        return;
      case 'accepted':
      case 'done':
      case 'rejected':
        this.active?.run.handle(message);
        return;
      case 'hello': // only valid as the first message, which the server handles
        return;
    }
  }

  private stopConfirmed(): void {
    this.stopId = null;
    if (this.state !== 'STOPPING') {
      this.log({ type: 'STOP_CONFIRMED' });
      this.changed();
      return;
    }
    const info = this.runInfo();
    this.endRun('STOPPED', 'OPERATOR_STOP');
    this.setState('STOPPED', { type: 'STOPPED', ...info });
    this.releaseIfAway();
  }

  // The controller must only ever perform the action this server is waiting for.
  private checkAction(actionId: string | null): void {
    if (actionId === null || actionId === this.active?.run.actionId) return;
    if (this.state === 'FAULT' && this.stopId !== null) return; // it was already told to stop
    this.fail('STATE_MISMATCH', actionId);
  }

  private heartbeat(): void {
    this.seq++;
    this.heartbeats.push({ seq: this.seq, at: Date.now() });
    this.send({ type: 'heartbeat', seq: this.seq });
  }

  private linkSlow(): boolean {
    const oldest = this.heartbeats[0];
    return Math.max(this.roundTripMs, oldest ? Date.now() - oldest.at : 0) > this.timings.linkSlowMs;
  }

  private heard(): void {
    this.lastSeen = Date.now();
    clearTimeout(this.silenceTimer);
    this.silenceTimer = setTimeout(() => this.controllerDisconnected(), this.timings.controllerSilenceMs);
  }

  private send(message: ToController): void {
    this.link?.send(message);
  }

  private sendStop(): void {
    this.stopId = randomUUID();
    this.send({ type: 'stop', stopId: this.stopId });
  }

  // ---- State ----

  // Stops everything and waits for a person.
  private fail(reason: FaultReason, unknownActionId?: string): void {
    const info = this.runInfo();
    this.active?.run.cancel();
    this.sendStop();
    this.endRun('FAILED', reason);
    this.fault = reason;
    this.setState('FAULT', {
      type: 'FAULT', severity: 'error', code: reason, ...info,
      details: { ...info.details, unknownActionId },
    });
    this.releaseIfAway();
  }

  private endRun(result: Exclude<RunResult, 'RUNNING'>, reason: string | null): void {
    if (!this.active) return;
    const { run, id, taskName } = this.active;
    this.active = null;
    run.cancel();
    this.lastRun = { id, taskName, result, reason };
    try {
      this.store.finishRun(id, result, reason, run.actionNumber);
    } catch (error) {
      console.error('Could not record the end of run', id, error); // closed at the next start of the server
    }
  }

  private runInfo(): Pick<EventInput, 'runId' | 'actionId' | 'details'> {
    if (!this.active) return {};
    const { run, id } = this.active;
    return { runId: id, actionId: run.actionId, details: { actionNumber: run.actionNumber } };
  }

  private setState(next: MachineState, event?: EventInput): void {
    clearTimeout(this.stateTimer);
    this.state = next;
    if (next !== 'FAULT') this.fault = null;
    this.confirmId = next === 'NEEDS_CONFIRM' ? randomUUID() : null;
    if (event) this.log(event);
    this.changed();
  }

  private log(event: EventInput): void {
    try {
      this.store.addEvent(event);
    } catch (error) {
      console.error('Could not write to the log:', event.type, error);
      if (this.state === 'RUNNING' && this.active) this.fail('LOG_UNAVAILABLE');
    }
  }

  private releaseIfAway(): void {
    const { holder } = this.control;
    if (holder !== null && !this.operators.has(holder) && !this.active) this.control.scheduleRelease();
  }

  private changed(): void {
    this.onChange(this.snapshot());
  }

  snapshot(): Snapshot {
    const { active } = this;
    return {
      type: 'snapshot',
      serverTime: new Date().toISOString(),
      state: this.state,
      mode: this.mode,
      controlledBy: this.control.holder,
      controllerAgeMs: this.link ? Date.now() - this.lastSeen : null,
      linkSlow: this.linkSlow(),
      positionKnown: this.positionKnown,
      position: this.position,
      fault: this.fault,
      confirmId: this.confirmId,
      run: active && {
        id: active.id, taskId: active.taskId, taskName: active.taskName,
        actionNumber: active.run.actionNumber, actionCount: active.actionCount, action: active.run.action,
      },
      lastRun: this.lastRun,
    };
  }

  close(): void {
    this.active?.run.cancel();
    this.control.cancelRelease();
    clearTimeout(this.stateTimer);
    clearTimeout(this.silenceTimer);
    clearInterval(this.heartbeatTimer);
  }
}
