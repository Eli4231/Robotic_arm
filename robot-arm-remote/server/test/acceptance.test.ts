// The acceptance tests of section 11 in the design, over real connections and against the mock controller,
// or against the real arm logic when FIRMWARE_SIM is the path of firmware/sim/build/robot-sim (npm run test:firmware).
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { startMockController } from '../mock/controller.ts';
import { startFirmwareController } from '../mock/firmware.ts';
import { startServer } from '../src/server.ts';
import { Store, type EventRow, type Run } from '../src/store.ts';
import type { Action } from '../src/task.ts';
import { addUsers, Client, KEY, until } from './client.ts';
import { move, transfer } from './helpers.ts';

const { FIRMWARE_SIM } = process.env;
const startController = FIRMWARE_SIM ? startFirmwareController(FIRMWARE_SIM) : startMockController;
const FAST = 20_000;
const farMove: Action[] = [move('far', { base: 2300 }), { type: 'claw', op: 'open' }]; // 4 s at the real speed

async function setup(t: TestContext, options: { speedUsPerSec?: number; positionKnown?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'robot-acceptance-'));
  const dbPath = join(dir, 'robot.db');
  const open = async (port: number) => {
    const store = new Store(dbPath);
    addUsers(store, 'dana', 'noa');
    const server = await startServer({ host: '127.0.0.1', port, controllerKey: KEY, store });
    return { store, port: server.port, stop: async () => { await server.close(); store.close(); } };
  };
  const system = { ...await open(0), dbPath, restart: async () => {} };
  const mock = await startController({
    url: `ws://127.0.0.1:${system.port}`, key: KEY, reconnectMs: 100, ...options,
  });
  system.restart = async () => {
    await system.stop();
    Object.assign(system, await open(system.port));
  };
  t.after(async () => {
    await mock.close();
    await system.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  return { system, mock };
}

// Brings the machine to IDLE the way an operator does.
async function ready(port: number, mode: 'MANUAL' | 'TASK' = 'TASK'): Promise<Client> {
  const dana = await Client.login(port, 'dana');
  await dana.see('NEEDS_CONFIRM', (s) => s.state === 'NEEDS_CONFIRM');
  await dana.ok({ type: 'takeControl' });
  await dana.confirm();
  await dana.see('IDLE', (s) => s.state === 'IDLE');
  if (mode === 'TASK') await dana.ok({ type: 'setMode', mode });
  return dana;
}

async function save(client: Client, actions: Action[]): Promise<number> {
  return (await client.ok({ type: 'saveTask', name: 'task', actions })).id;
}

async function start(client: Client, actions: Action[]): Promise<number> {
  return (await client.ok({ type: 'startTask', taskId: await save(client, actions) })).runId;
}

const getRun = (client: Client, runId: number): Promise<Run> => client.ok({ type: 'getRun', runId });
const runEvents = async (client: Client, runId: number): Promise<EventRow[]> =>
  (await client.ok({ type: 'listEvents', runId })).reverse();

test('AT01 a full task runs from start to end', async (t) => {
  const { system, mock } = await setup(t, { speedUsPerSec: FAST });
  const dana = await ready(system.port);
  const runId = await start(dana, transfer);
  const last = await dana.see('success', (s) => s.lastRun?.result === 'SUCCEEDED');
  assert.equal(last.state, 'IDLE');
  assert.equal(new Set(mock.executed).size, 6);
  const steps = (await runEvents(dana, runId)).filter((e) => e.type.startsWith('ACTION_'));
  assert.deepEqual(steps.map((e) => `${e.type} ${e.details?.actionNumber}`),
    [1, 2, 3, 4, 5, 6].flatMap((n) => [`ACTION_ACCEPTED ${n}`, `ACTION_DONE ${n}`]));
  assert.equal(mock.position().claw, 1430);
  assert.equal(mock.position().base, 1500);
});

test('AT02 a new task is taught without code', async (t) => {
  const { system, mock } = await setup(t, { speedUsPerSec: 1000 });
  const dana = await ready(system.port, 'MANUAL');
  for (let i = 0; i < 4; i++) { dana.raw({ type: 'jog', joint: 'base', dir: 1 }); await sleep(100); }
  dana.raw({ type: 'jogStop' });
  await dana.see('IDLE', (s) => s.state === 'IDLE' && s.position!.base > 1500 && s.position!.base === mock.position().base);
  const { claw: _, ...taught } = dana.snapshots.at(-1)!.position!;
  await dana.ok({ type: 'setMode', mode: 'TASK' });
  await start(dana, [move('home'), { type: 'move', name: 'taught', position: taught }]);
  await dana.see('success', (s) => s.lastRun?.result === 'SUCCEEDED');
  assert.equal(mock.position().base, taught.base);
});

test('AT03 only one of two simultaneous tasks runs', async (t) => {
  const { system, mock } = await setup(t, { speedUsPerSec: FAST });
  const dana = await ready(system.port);
  const noa = await Client.login(system.port, 'noa');
  const [first, second] = [await save(dana, transfer), await save(dana, transfer)];
  const replies = await Promise.all([
    dana.ask({ type: 'startTask', taskId: first }), noa.ask({ type: 'startTask', taskId: second }),
    dana.ask({ type: 'startTask', taskId: second }),
  ]);
  assert.equal(replies.filter((r) => r.ok).length, 1);
  assert.equal(replies[1].code, 'NOT_IN_CONTROL');
  await dana.see('success', (s) => s.lastRun?.result === 'SUCCEEDED');
  assert.equal(mock.executed.length, 6);
  assert.equal((await dana.ok({ type: 'listRuns' })).length, 1);
  const rejected: EventRow[] = await dana.ok({ type: 'listEvents', eventType: 'REJECTED' });
  assert.deepEqual(rejected.map((e) => e.code).sort(), ['BUSY', 'NOT_IN_CONTROL']);
});

test('AT04 manual control is refused during a task', async (t) => {
  const { system, mock } = await setup(t);
  const dana = await ready(system.port);
  await start(dana, [{ type: 'wait', ms: 1000 }]);
  await until('execution', () => mock.executed.length);
  const before = mock.position();
  dana.raw({ type: 'jog', joint: 'base', dir: 1 });
  const reply = await until('refusal', () => dana.messages.find((m) => m.type === 'reply' && m.requestId === null));
  assert.equal(reply.code, 'BUSY');
  await dana.see('success', (s) => s.lastRun?.result === 'SUCCEEDED');
  assert.deepEqual(mock.position(), before);
});

test('AT05 a repeated start request runs once', async (t) => {
  const { system, mock } = await setup(t, { speedUsPerSec: FAST });
  const dana = await ready(system.port);
  const request = { type: 'startTask', requestId: 'same', taskId: await save(dana, transfer) } as const;
  const first = await dana.ask(request);
  const second = await dana.ask(request);
  await dana.see('success', (s) => s.lastRun?.result === 'SUCCEEDED');
  const third = await dana.ask(request);
  assert.equal(second.duplicate, true);
  assert.deepEqual([second.data, third.data], [first.data, first.data]);
  await sleep(200);
  assert.equal(mock.executed.length, 6);
});

test('AT06 the app disconnects and returns during a task', async (t) => {
  const { system, mock } = await setup(t, { speedUsPerSec: FAST });
  const dana = await ready(system.port);
  await start(dana, [{ type: 'wait', ms: 400 }, { type: 'wait', ms: 1500 }, { type: 'wait', ms: 100 }]);
  await until('first action', () => mock.executed.length === 1);
  dana.close();
  await until('second action', () => mock.executed.length === 2);
  const again = await Client.login(system.port, 'dana');
  const seen = await until('snapshot', () => again.snapshots[0]);
  assert.equal(seen.run?.actionNumber, 2);
  assert.equal(seen.run?.actionCount, 3);
  assert.equal(seen.controlledBy, 'dana');
  await again.see('success', (s) => s.lastRun?.result === 'SUCCEEDED');
});

test('AT07 stop in the middle of a move', async (t) => {
  const { system, mock } = await setup(t);
  const dana = await ready(system.port);
  const runId = await start(dana, farMove);
  await until('motion', () => mock.position().base > 1550);
  await dana.ok({ type: 'stop' });
  await dana.see('STOPPED', (s) => s.state === 'STOPPED');
  const held = mock.position();
  assert.ok(held.base < 2300);
  await sleep(500);
  assert.deepEqual(mock.position(), held);
  assert.equal(mock.executed.length, 1);
  assert.equal((await getRun(dana, runId)).result, 'STOPPED');
});

test('AT08 an illegal action never reaches the arm', async (t) => {
  const { system, mock } = await setup(t);
  const dana = await ready(system.port);
  const illegal = [move('ok'), move('bad', { shoulder: 1100 })];
  const refused = await dana.ask({ type: 'saveTask', name: 'x', actions: illegal });
  assert.equal(refused.code, 'INVALID_TASK');
  assert.equal(refused.actionIndex, 2);
  const taskId = await save(dana, transfer);
  const db = new DatabaseSync(system.dbPath);
  db.prepare('UPDATE tasks SET actions = ? WHERE id = ?').run(JSON.stringify(illegal), taskId);
  db.close();
  const started = await dana.ask({ type: 'startTask', taskId });
  assert.equal(started.code, 'INVALID_TASK');
  assert.equal(started.actionIndex, 2);
  await sleep(100);
  assert.deepEqual(mock.executed, []);
});

test('AT09 and AT10 the controller falls silent, and the log explains it', async (t) => {
  const { system, mock } = await setup(t);
  const dana = await ready(system.port);
  const runId = await start(dana, farMove);
  await until('motion', () => mock.position().base > 1550);
  const silentAt = Date.now();
  mock.faults.silent = true;
  await dana.see('OFFLINE', (s) => s.state === 'OFFLINE');
  assert.ok(Date.now() - silentAt <= 3300, `${Date.now() - silentAt}ms`);
  mock.faults.silent = false;
  await dana.see('NEEDS_CONFIRM', (s) => s.state === 'NEEDS_CONFIRM');
  const held = mock.position();
  await sleep(500);
  assert.deepEqual(mock.position(), held);
  assert.equal(mock.executed.length, 1);

  // AT10: only what the history gives.
  const run = await getRun(dana, runId);
  assert.equal(run.result, 'FAILED');
  assert.equal(run.reason, 'CONTROLLER_LOST');
  assert.equal(run.lastAction, 1);
  assert.ok(Date.parse(run.endedAt!) >= silentAt);
  const types = (await runEvents(dana, runId)).map((e) => e.type);
  assert.deepEqual(types, ['RUN_STARTED', 'ACTION_ACCEPTED', 'CONTROLLER_LOST']);
});

test('AT11 an action that never finishes', async (t) => {
  const { system, mock } = await setup(t, { speedUsPerSec: FAST });
  const dana = await ready(system.port);
  mock.faults.ignoreDone = true;
  const runId = await start(dana, [{ type: 'wait', ms: 100 }, { type: 'claw', op: 'open' }]);
  const snapshot = await dana.see('FAULT', (s) => s.state === 'FAULT');
  assert.equal(snapshot.fault, 'NO_DONE');
  assert.equal(mock.executed.length, 1);
  assert.equal((await getRun(dana, runId)).reason, 'NO_DONE');
});

test('AT12 a restarted controller waits for a person', async (t) => {
  const { system, mock } = await setup(t, { positionKnown: false });
  const dana = await Client.login(system.port, 'dana');
  const first = await dana.see('NEEDS_CONFIRM', (s) => s.state === 'NEEDS_CONFIRM');
  assert.equal(first.positionKnown, false);
  await dana.ok({ type: 'takeControl' });
  await dana.confirm();
  await dana.see('IDLE', (s) => s.state === 'IDLE');
  await dana.ok({ type: 'setMode', mode: 'TASK' });
  await start(dana, farMove);
  await until('motion', () => mock.position().base > 1550);
  mock.reboot();
  await dana.see('NEEDS_CONFIRM', (s) => s.state === 'NEEDS_CONFIRM');
  const held = mock.position();
  await sleep(1000);
  assert.deepEqual(mock.position(), held);
  const events: EventRow[] = await dana.ok({ type: 'listEvents', eventType: 'CONTROLLER_CONNECTED' });
  assert.equal(events[0].details?.rebooted, true);
});

test('AT13 a repeated action is performed once', async (t) => {
  const { system, mock } = await setup(t, { speedUsPerSec: FAST });
  const dana = await ready(system.port);
  mock.faults.dropAccepted = 1;
  mock.faults.ignoreDone = true;
  const runId = await start(dana, [{ type: 'wait', ms: 100 }]);
  await until('resend', () => mock.received.filter((m) => m.type === 'execute').length === 2);
  mock.faults.ignoreDone = false;
  await dana.see('end', (s) => s.lastRun !== null);
  assert.equal(mock.executed.length, 1);
  assert.ok((await runEvents(dana, runId)).some((e) => e.type === 'ACTION_RESENT'));
});

test('AT14 the server restarts during a task', async (t) => {
  const { system, mock } = await setup(t);
  const runId = await start(await ready(system.port), farMove);
  await until('motion', () => mock.position().base > 1550);
  await system.restart();
  const dana = await Client.login(system.port, 'dana');
  await dana.see('NEEDS_CONFIRM', (s) => s.state === 'NEEDS_CONFIRM');
  const run = await getRun(dana, runId);
  assert.equal(run.result, 'FAILED');
  assert.equal(run.reason, 'SERVER_RESTART');
  const held = mock.position();
  await sleep(500);
  assert.deepEqual(mock.position(), held);
  assert.equal(mock.executed.length, 1);
});

test('AT15 an observer can stop', async (t) => {
  const { system } = await setup(t);
  const dana = await ready(system.port);
  const noa = await Client.login(system.port, 'noa');
  const runId = await start(dana, farMove);
  await noa.ok({ type: 'stop' });
  await noa.see('STOPPED', (s) => s.state === 'STOPPED');
  const stop = (await runEvents(noa, runId)).find((e) => e.type === 'STOP_REQUESTED');
  assert.equal(stop?.username, 'noa');
});
