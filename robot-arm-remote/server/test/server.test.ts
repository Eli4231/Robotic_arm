import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { hashPassword, LoginLimiter, sameSecret, verifyPassword } from '../src/auth.ts';
import { HOME } from '../src/limits.ts';
import { startServer } from '../src/server.ts';
import { Store } from '../src/store.ts';
import { addUsers, Client, KEY, PASSWORD, until } from './client.ts';
import { transfer } from './helpers.ts';

async function setup(t: TestContext) {
  const store = new Store(':memory:');
  addUsers(store, 'dana', 'noa');
  const server = await startServer({ host: '127.0.0.1', port: 0, controllerKey: KEY, store });
  t.after(async () => { await server.close(); store.close(); });
  return { store, port: server.port };
}

const hello = (bootId: string, key = KEY) => ({ type: 'hello', key, bootId, positionKnown: true }) as const;

test('passwords and secrets', async () => {
  const hash = await hashPassword(PASSWORD);
  assert.ok(!hash.includes(PASSWORD));
  assert.notEqual(hash, await hashPassword(PASSWORD));
  assert.equal(await verifyPassword(PASSWORD, hash), true);
  assert.equal(await verifyPassword('wrong', hash), false);
  assert.equal(await verifyPassword(PASSWORD, null), false);
  assert.equal(sameSecret('abc', 'abc'), true);
  assert.equal(sameSecret('abc', 'abcd'), false);
});

test('login limiter blocks one address for a minute', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const limiter = new LoginLimiter();
  for (let i = 0; i < 5; i++) { assert.ok(limiter.allowed('a')); limiter.failed('a'); }
  assert.equal(limiter.allowed('a'), false);
  assert.equal(limiter.allowed('b'), true);
  t.mock.timers.tick(60_000);
  assert.equal(limiter.allowed('a'), true);
  for (let i = 0; i < 4; i++) limiter.failed('a');
  limiter.succeeded('a');
  limiter.failed('a');
  assert.equal(limiter.allowed('a'), true);
});

test('login then snapshot', async (t) => {
  const { port } = await setup(t);
  const client = await Client.login(port, 'dana');
  await until('snapshot', () => client.snapshots.length);
  assert.equal(client.messages[0].type, 'reply');
  assert.equal(client.snapshots[0].state, 'OFFLINE');
});

test('nothing works before login', async (t) => {
  const { port } = await setup(t);
  const client = await Client.open(port);
  assert.equal((await client.ask({ type: 'takeControl' })).code, 'UNAUTHORIZED');
  await client.closed();
  assert.equal(client.snapshots.length, 0);
});

test('wrong user and wrong password look the same', async (t) => {
  const { port } = await setup(t);
  const answers = [];
  for (const [user, password] of [['dana', 'wrong'], ['nobody', PASSWORD]]) {
    const client = await Client.open(port);
    const { requestId: _, ...answer } = await client.tryLogin(user, password);
    answers.push(answer);
    await client.closed();
  }
  assert.equal(answers[0].code, 'UNAUTHORIZED');
  assert.deepEqual(answers[0], answers[1]);
});

test('sixth attempt is limited, even when tried in parallel', async (t) => {
  const { port } = await setup(t);
  const clients = await Promise.all(Array.from({ length: 8 }, () => Client.open(port)));
  const codes = (await Promise.all(clients.map((c) => c.tryLogin('dana', 'wrong')))).map((r) => r.code);
  assert.equal(codes.filter((code) => code === 'UNAUTHORIZED').length, 5);
  assert.equal(codes.filter((code) => code === 'RATE_LIMITED').length, 3);
  const late = await Client.open(port);
  assert.equal((await late.tryLogin('dana', PASSWORD)).code, 'RATE_LIMITED');
});

test('wrong controller key is refused', async (t) => {
  const { port, store } = await setup(t);
  const operator = await Client.login(port, 'dana');
  const controller = await Client.open(port, '/controller');
  controller.tell(hello('b1', 'stolen-looking-key'));
  await controller.closed();
  await sleep(50);
  assert.equal(operator.snapshots.at(-1)?.state, 'OFFLINE');
  const log = JSON.stringify(store.listEvents({ limit: 100 }));
  assert.match(log, /UNAUTHORIZED/);
  assert.doesNotMatch(log, /stolen-looking-key/);
});

test('new controller connection replaces the old', async (t) => {
  const { port, store } = await setup(t);
  const operator = await Client.login(port, 'dana');
  const old = await Client.open(port, '/controller');
  old.tell(hello('b1'));
  old.tell({ type: 'state', position: HOME, actionId: null });
  await operator.see('NEEDS_CONFIRM', (s) => s.state === 'NEEDS_CONFIRM');
  await operator.ok({ type: 'takeControl' });
  await operator.confirm();
  old.tell({ type: 'ready' });
  await operator.see('IDLE', (s) => s.state === 'IDLE');
  await operator.ok({ type: 'setMode', mode: 'TASK' });
  const { id } = await operator.ok({ type: 'saveTask', name: 'x', actions: transfer });
  const { runId } = await operator.ok({ type: 'startTask', taskId: id });
  await until('execute', () => old.commands.find((m) => m.type === 'execute'));

  const next = await Client.open(port, '/controller');
  next.tell(hello('b1'));
  await operator.see('NEEDS_CONFIRM', (s) => s.state === 'NEEDS_CONFIRM');
  assert.equal(store.getRun(runId)?.reason, 'CONTROLLER_LOST');
  await old.closed();
  next.tell({ type: 'state', position: HOME, actionId: null });
  await sleep(100);
  assert.equal(operator.snapshots.at(-1)?.state, 'NEEDS_CONFIRM');
  assert.ok(!next.commands.some((m) => m.type === 'execute'));
});

test('second login of a user replaces the first', async (t) => {
  const { port } = await setup(t);
  const first = await Client.login(port, 'dana');
  await first.ok({ type: 'takeControl' });
  const second = await Client.login(port, 'dana');
  await first.closed();
  assert.equal(first.closeCode, 4001);
  await sleep(50);
  assert.equal((await second.see('control', (s) => s.controlledBy === 'dana')).controlledBy, 'dana');
  await second.ok({ type: 'releaseControl' });
});

test('bad messages do not crash', async (t) => {
  const { port } = await setup(t);
  const other = await Client.login(port, 'noa');
  const client = await Client.login(port, 'dana');
  for (const bad of ['garbage', '{}', 'null', '[]', '{"type":"fly","requestId":"z"}', '{"type":"jog","joint":"neck","dir":1}',
    '{"type":"jog","joint":"base","dir":5}', '{"type":"startTask","requestId":"y","taskId":"1; DROP TABLE runs"}']) {
    const seen = client.messages.length;
    client.raw(bad);
    const reply = await until(`answer to ${bad}`, () => client.messages.slice(seen).find((m) => m.type === 'reply'));
    assert.equal(reply.code, 'BAD_REQUEST');
  }
  client.raw('x'.repeat(70_000));
  await client.closed();
  const controller = await Client.open(port, '/controller');
  controller.raw('garbage');
  await controller.closed();
  const seen = other.snapshots.length;
  await until('snapshots continue', () => other.snapshots.length > seen);
});

test('refused jog is answered, accepted jog is not', async (t) => {
  const { port } = await setup(t);
  const client = await Client.login(port, 'dana');
  client.raw({ type: 'jog', joint: 'base', dir: 1 });
  const reply = await until('refusal', () => client.messages.find((m) => m.type === 'reply' && m.code));
  assert.equal(reply.code, 'NOT_IN_CONTROL');
  assert.equal(reply.requestId, null);
});

test('snapshots arrive at least every 500ms', async (t) => {
  const { port } = await setup(t);
  const client = await Client.login(port, 'dana');
  await sleep(100);
  const seen = client.snapshots.length;
  await sleep(2000);
  const count = client.snapshots.length - seen;
  assert.ok(count >= 3 && count <= 5, `${count} snapshots`);
});

test('strangers cannot flood the log', async (t) => {
  const { port, store } = await setup(t);
  for (let i = 0; i < 20; i++) {
    const app = await Client.open(port);
    app.raw({ type: 'takeControl', requestId: 'x' });
    const controller = await Client.open(port, '/controller');
    controller.tell(hello('b', 'wrong'));
    await Promise.all([app.closed(), controller.closed()]);
  }
  assert.equal(store.listEvents({ type: 'REJECTED', limit: 100 }).length, 2);
});

test('a second server started by mistake leaves the history alone', async (t) => {
  const { port, store } = await setup(t);
  const runId = store.startRun({ id: 1, name: 'x', actions: transfer }, 'dana');
  const events = store.listEvents({ limit: 100 });
  await assert.rejects(startServer({ host: '127.0.0.1', port, controllerKey: KEY, store }), /EADDRINUSE/);
  assert.equal(store.getRun(runId)?.result, 'RUNNING');
  assert.deepEqual(store.listEvents({ limit: 100 }), events);
});
