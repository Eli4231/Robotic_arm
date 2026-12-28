import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { Store } from '../src/store.ts';
import type { Action } from '../src/task.ts';

const actions: Action[] = [{ type: 'wait', ms: 500 }, { type: 'claw', op: 'open' }];
const other: Action[] = [{ type: 'wait', ms: 900 }];

function memory(t: TestContext): Store {
  const store = new Store(':memory:');
  t.after(() => store.close());
  return store;
}

function tempFile(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'robot-store-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'robot.db');
}

test('task survives reopening the file', (t) => {
  const path = tempFile(t);
  const first = new Store(path);
  const saved = first.createTask('העברה', actions);
  first.close();
  const second = new Store(path);
  assert.deepEqual(second.getTask(saved.id), saved);
  assert.deepEqual(second.listTasks(), [saved]);
  assert.equal(saved.version, 1);
  second.close();
});

test('second editor gets a conflict', (t) => {
  const store = memory(t);
  const { id } = store.createTask('a', actions);
  const first = store.updateTask(id, 1, 'first', other);
  assert.ok(typeof first === 'object' && first.version === 2);
  assert.equal(store.updateTask(id, 1, 'second', actions), 'VERSION_CONFLICT');
  assert.equal(store.getTask(id)?.name, 'first');
  assert.equal(store.updateTask(999, 1, 'x', actions), 'NOT_FOUND');
});

test('run keeps the task as it was', (t) => {
  const store = memory(t);
  const task = store.createTask('a', actions);
  const runId = store.startRun({ id: task.id, name: 'a', actions }, 'dana');
  store.updateTask(task.id, 1, 'b', other);
  assert.equal(store.deleteTask(task.id), true);
  assert.equal(store.deleteTask(task.id), false);
  const run = store.getRun(runId);
  assert.deepEqual(run?.actions, actions);
  assert.equal(run?.taskName, 'a');
  assert.equal(run?.username, 'dana');
  assert.equal(run?.result, 'RUNNING');
  assert.equal(store.listEvents({ runId, limit: 10 })[0].type, 'RUN_STARTED');
});

test('closeOpenRuns fails unfinished runs', (t) => {
  const store = memory(t);
  const done = store.startRun({ id: 1, name: 'a', actions }, 'dana');
  store.finishRun(done, 'SUCCEEDED', null, 2);
  const finished = store.getRun(done);
  const open = store.startRun({ id: 1, name: 'a', actions }, 'dana');
  assert.equal(store.closeOpenRuns(), 1);
  const closed = store.getRun(open);
  assert.equal(closed?.result, 'FAILED');
  assert.equal(closed?.reason, 'SERVER_RESTART');
  assert.ok(closed?.endedAt);
  assert.deepEqual(store.getRun(done), finished);
  assert.equal(store.listEvents({ runId: open, limit: 1 })[0].code, 'SERVER_RESTART');
  assert.deepEqual(store.listRuns(10).map((run) => run.id), [open, done]);
});

test('events filter by type and run, newest first', (t) => {
  const store = memory(t);
  store.addEvent({ type: 'A', runId: 1 });
  store.addEvent({ type: 'B', runId: 1, severity: 'error', username: 'dana', actionId: 'x', code: 'BUSY', details: { n: 1 } });
  store.addEvent({ type: 'A', runId: 2 });
  const all = store.listEvents({ limit: 10 });
  assert.deepEqual(all.map((e) => e.type), ['A', 'B', 'A']);
  const { id: _, at, ...b } = all[1];
  assert.deepEqual(b, { type: 'B', runId: 1, severity: 'error', username: 'dana', actionId: 'x', code: 'BUSY', details: { n: 1 } });
  assert.ok(!Number.isNaN(Date.parse(at)));
  assert.deepEqual(store.listEvents({ type: 'A', runId: 1, limit: 10 }).map((e) => e.id), [all[2].id]);
  assert.deepEqual(store.listEvents({ beforeId: all[0].id, limit: 1 }).map((e) => e.id), [all[1].id]);
});

test('corrupt actions read as null', (t) => {
  const path = tempFile(t);
  const store = new Store(path);
  const { id } = store.createTask('a', actions);
  const raw = new DatabaseSync(path);
  raw.prepare('UPDATE tasks SET actions = ? WHERE id = ?').run('{broken', id);
  raw.close();
  assert.equal(store.getTask(id)?.actions, null);
  store.close();
});

test('users keep one password hash each', (t) => {
  const store = memory(t);
  store.addUser('dana', 'h1');
  store.addUser('dana', 'h2');
  assert.equal(store.passwordHash('dana'), 'h2');
  assert.equal(store.passwordHash('nobody'), null);
});

test('a short lock by another program does not fail a write', async (t) => {
  const path = tempFile(t);
  const store = new Store(path);
  const other = spawn(process.execPath, ['-e', `
    const db = new (require('node:sqlite').DatabaseSync)(${JSON.stringify(path)});
    db.exec('BEGIN IMMEDIATE');
    console.log('locked');
    setTimeout(() => { db.exec('COMMIT'); db.close(); }, 100);`]);
  await once(other.stdout, 'data');
  store.addEvent({ type: 'A' });
  assert.equal(store.listEvents({ limit: 10 }).length, 1);
  await once(other, 'exit');
  store.close();
});
