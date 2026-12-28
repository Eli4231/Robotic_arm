import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Harness, move, transfer } from './helpers.ts';

function running(t: TestContext) {
  const h = new Harness(t);
  h.toIdle('dana', 'TASK');
  const taskId = h.addTask();
  const runId = (h.ok('dana', { type: 'startTask', taskId }).data as { runId: number }).runId;
  return { h, taskId, runId };
}

function breakLog(h: Harness, t: TestContext, method: 'addEvent' | 'startRun') {
  t.mock.method(console, 'error', () => {});
  t.mock.method(h.store, method, () => { throw new Error('disk full'); });
}

test('runs six actions in order', (t) => {
  const { h, runId } = running(t);
  for (let i = 1; i <= 6; i++) {
    assert.equal(h.link.of('execute').length, i);
    assert.deepEqual(h.last.action, transfer[i - 1]);
    h.accept();
    h.alive(300);
    assert.equal(h.link.of('execute').length, i);
    h.done();
  }
  assert.equal(h.snap.state, 'IDLE');
  assert.equal(h.snap.run, null);
  assert.equal(h.snap.lastRun?.result, 'SUCCEEDED');
  const run = h.store.getRun(runId)!;
  assert.equal(run.result, 'SUCCEEDED');
  assert.equal(run.lastAction, 6);
  assert.ok(run.endedAt);
  assert.equal(h.events('ACTION_ACCEPTED').length, 6);
  assert.equal(h.events('ACTION_DONE').length, 6);
  assert.equal(new Set(h.link.of('execute').map((m) => m.actionId)).size, 6);
});

test('progress is visible', (t) => {
  const { h } = running(t);
  for (let i = 0; i < 2; i++) { h.accept(); h.done(); }
  assert.equal(h.snap.state, 'RUNNING');
  assert.equal(h.snap.run?.actionNumber, 3);
  assert.equal(h.snap.run?.actionCount, 6);
  assert.equal(h.snap.run?.taskName, 'transfer');
  assert.equal(h.snap.run?.action.type, 'claw');
});

test('second start is rejected', (t) => {
  const { h, taskId } = running(t);
  assert.equal(h.ask('dana', { type: 'startTask', taskId }).code, 'BUSY');
  assert.equal(h.store.listRuns(10).length, 1);
  assert.equal(h.events('REJECTED')[0].code, 'BUSY');
});

test('same requestId runs once', (t) => {
  const h = new Harness(t);
  h.toIdle('dana', 'TASK');
  const request = { type: 'startTask', requestId: 'same', taskId: h.addTask() } as const;
  const first = h.ask('dana', request);
  const second = h.ask('dana', request);
  assert.ok(first.ok);
  assert.deepEqual(second, { ...first, duplicate: true });
  assert.equal(h.link.of('execute').length, 1);
  assert.equal(h.events('DUPLICATE').length, 1);
});

test('starting needs task mode and an existing task', (t) => {
  const h = new Harness(t);
  h.toIdle('dana');
  const taskId = h.addTask();
  assert.equal(h.ask('dana', { type: 'startTask', taskId }).code, 'WRONG_MODE');
  h.ok('dana', { type: 'setMode', mode: 'TASK' });
  assert.equal(h.ask('dana', { type: 'startTask', taskId: 99 }).code, 'NOT_FOUND');
  assert.deepEqual(h.link.of('execute'), []);
});

test('jog during a run is BUSY', (t) => {
  const { h } = running(t);
  h.accept();
  assert.equal(h.ask('dana', { type: 'jog', joint: 'base', dir: 1 }).code, 'BUSY');
  assert.deepEqual(h.link.of('jog'), []);
  h.done();
  assert.equal(h.link.of('execute').length, 2);
});

test('tampered task does not move', (t) => {
  const h = new Harness(t);
  h.toIdle('dana', 'TASK');
  const taskId = h.addTask([move('a'), move('b', { base: 9999 })]);
  const reply = h.ask('dana', { type: 'startTask', taskId });
  assert.equal(reply.code, 'INVALID_TASK');
  assert.equal(reply.actionIndex, 2);
  assert.deepEqual(h.link.of('execute'), []);
  assert.equal(h.snap.state, 'IDLE');
});

test('no log, no motion', (t) => {
  const h = new Harness(t);
  h.toIdle('dana', 'TASK');
  const taskId = h.addTask();
  breakLog(h, t, 'startRun');
  assert.equal(h.ask('dana', { type: 'startTask', taskId }).code, 'LOG_UNAVAILABLE');
  assert.deepEqual(h.link.of('execute'), []);
  assert.equal(h.snap.state, 'IDLE');
});

test('log failure mid-run stops', (t) => {
  const { h } = running(t);
  breakLog(h, t, 'addEvent');
  h.accept();
  assert.equal(h.snap.state, 'FAULT');
  assert.equal(h.snap.fault, 'LOG_UNAVAILABLE');
  assert.equal(h.link.of('stop').length, 1);
  h.alive(60000);
  assert.equal(h.link.of('execute').length, 1);
  assert.equal(h.link.of('stop').length, 1);
});

test('resends once with the same id', (t) => {
  const { h, runId } = running(t);
  h.alive(2999);
  assert.equal(h.link.of('execute').length, 1);
  h.silent(1);
  const [first, second] = h.link.of('execute');
  assert.deepEqual(second, first);
  h.alive(2999);
  assert.equal(h.snap.state, 'RUNNING');
  h.silent(1);
  assert.equal(h.snap.fault, 'NO_ACCEPT');
  assert.equal(h.link.of('execute').length, 2);
  assert.equal(h.link.of('stop').length, 1);
  assert.equal(h.store.getRun(runId)?.reason, 'NO_ACCEPT');
});

test('a repeated accepted changes nothing', (t) => {
  const { h } = running(t);
  h.accept();
  h.accept();
  assert.equal(h.events('ACTION_ACCEPTED').length, 1);
});

test('missing done faults', (t) => {
  const h = new Harness(t);
  h.toIdle('dana', 'TASK');
  h.ok('dana', { type: 'startTask', taskId: h.addTask([move('far', { base: 1700 })]) });
  h.accept();
  h.alive(3999); // 200us at 200us/s is 1000ms, plus 3000ms grace
  assert.equal(h.snap.state, 'RUNNING');
  h.silent(1);
  assert.equal(h.snap.fault, 'NO_DONE');
  assert.equal(h.link.of('stop').length, 1);
});

test('controller rejection faults', (t) => {
  const { h } = running(t);
  h.from({ type: 'rejected', actionId: h.last.actionId, reason: 'limit' });
  assert.equal(h.snap.fault, 'CONTROLLER_REJECTED');
  assert.equal(h.events('ACTION_REJECTED')[0].details?.reason, 'limit');
});

test('stop cancels the rest', (t) => {
  const { h, runId } = running(t);
  h.machine.operatorConnected('noa');
  h.accept(); h.done(); h.accept();
  h.ok('noa', { type: 'stop' });
  h.confirmStop();
  h.alive(60000);
  assert.equal(h.snap.state, 'STOPPED');
  assert.equal(h.link.of('execute').length, 2);
  const run = h.store.getRun(runId)!;
  assert.equal(run.result, 'STOPPED');
  assert.equal(run.lastAction, 2);
  assert.equal(h.events('STOP_REQUESTED')[0].username, 'noa');
  assert.equal(h.events('STOP_REQUESTED')[0].runId, runId);
});

test('late done after stop is ignored', (t) => {
  const { h, runId } = running(t);
  h.accept();
  h.ok('dana', { type: 'stop' });
  h.done();
  assert.equal(h.snap.state, 'STOPPING');
  assert.equal(h.link.of('execute').length, 1);
  h.confirmStop();
  assert.equal(h.store.getRun(runId)?.result, 'STOPPED');
});

test('controller loss fails the run for good', (t) => {
  const { h, runId } = running(t);
  h.accept();
  h.silent(3000);
  assert.equal(h.snap.state, 'OFFLINE');
  const run = h.store.getRun(runId)!;
  assert.equal(run.result, 'FAILED');
  assert.equal(run.reason, 'CONTROLLER_LOST');
  h.hello('boot-2');
  assert.deepEqual(h.link.motions(), []);
  h.confirm('dana');
  h.from({ type: 'ready' });
  h.alive(5000);
  assert.equal(h.snap.state, 'IDLE');
  assert.deepEqual(h.link.of('execute'), []);
});

test('operator disconnect does not stop the run', (t) => {
  const { h, runId } = running(t);
  h.machine.operatorDisconnected('dana');
  for (let i = 0; i < 6; i++) { h.accept(); h.alive(2500); h.done(); }
  assert.equal(h.store.getRun(runId)?.result, 'SUCCEEDED');
  assert.equal(h.snap.controlledBy, 'dana');
  h.alive(9999);
  assert.equal(h.snap.controlledBy, 'dana');
  h.silent(1);
  assert.equal(h.snap.controlledBy, null);
});

test('running task cannot be edited or deleted', (t) => {
  const { h, taskId } = running(t);
  const other = h.addTask();
  const edit = (id: number) => ({ type: 'saveTask', id, version: 1, name: 'new', actions: transfer }) as const;
  assert.equal(h.ask('dana', edit(taskId)).code, 'BUSY');
  assert.equal(h.ask('dana', { type: 'deleteTask', taskId }).code, 'BUSY');
  h.ok('dana', edit(other));
  assert.equal(h.ask('dana', edit(other)).code, 'VERSION_CONFLICT');
  h.ok('dana', { type: 'deleteTask', taskId: other });
});

test('saving checks the task and history can be read back', (t) => {
  const { h, runId } = running(t);
  const bad = h.ask('dana', { type: 'saveTask', name: 'x', actions: [move('a', { base: 1 })] });
  assert.equal(bad.code, 'INVALID_TASK');
  assert.equal(bad.actionIndex, 1);
  const saved = h.ok('dana', { type: 'saveTask', name: 'x', actions: transfer }).data as { id: number };
  const tasks = h.ok('dana', { type: 'listTasks' }).data as { id: number }[];
  assert.ok(tasks.some((task) => task.id === saved.id));
  assert.equal((h.ok('dana', { type: 'getRun', runId }).data as { id: number }).id, runId);
  assert.equal(h.ask('dana', { type: 'getRun', runId: 99 }).code, 'NOT_FOUND');
  const runs = h.ok('dana', { type: 'listRuns' }).data as object[];
  assert.equal(runs.length, 1);
  assert.ok(!('actions' in runs[0])); // up to 500 full copies would not fit a slow phone link
  assert.deepEqual(h.ok('dana', { type: 'listRuns', beforeId: runId }).data, []);
  const events = h.ok('dana', { type: 'listEvents', eventType: 'RUN_STARTED' }).data as { type: string }[];
  assert.deepEqual(events.map((e) => e.type), ['RUN_STARTED']);
});
