// The phone app's own client against the real server: they are separate programs with separate types,
// and this is what keeps them in step.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { ServerClient } from '../../app/src/server/client.ts';
import type { Machine, Request } from '../../app/src/server/protocol.ts';
import { startMockController } from '../mock/controller.ts';
import type { AppRequest, Snapshot } from '../src/protocol.ts';
import { startServer } from '../src/server.ts';
import { Store } from '../src/store.ts';
import { addUsers, KEY, PASSWORD, until } from './client.ts';
import { transfer } from './helpers.ts';

// Checked by `npm run typecheck`: what the server sends is what the app expects, and the other way around.
export const snapshotFits = (snapshot: Snapshot): Machine => snapshot;
export const requestFits = (request: Request): AppRequest => ({ ...request, requestId: 'x' });

async function setup(t: TestContext) {
  const store = new Store(':memory:');
  addUsers(store, 'dana', 'noa');
  const server = await startServer({ host: '127.0.0.1', port: 0, controllerKey: KEY, store });
  const mock = await startMockController({ url: `ws://127.0.0.1:${server.port}`, key: KEY, reconnectMs: 100, speedUsPerSec: 20_000 });
  const clients: ServerClient[] = [];
  t.after(async () => {
    for (const client of clients) client.disconnect();
    await mock.close();
    await server.close();
    store.close();
  });
  const login = (username: string, password = PASSWORD) => {
    const client = new ServerClient();
    clients.push(client);
    client.connect({ url: `ws://127.0.0.1:${server.port}/app`, username, password });
    return client;
  };
  return { store, login };
}

const state = (client: ServerClient, wanted: Machine['state']) =>
  until(wanted, () => client.getSnapshot().machine?.state === wanted && client.getSnapshot().machine);

test('the app logs in, confirms, teaches, saves, runs a task and reads its history', async (t) => {
  const { login } = await setup(t);
  const app = login('dana');
  const waiting = await state(app, 'NEEDS_CONFIRM');
  const ok = async (request: Request) => {
    const reply = await app.request(request);
    assert.ok(reply.ok, `${request.type}: ${reply.code} ${reply.detail}`);
    return reply.data;
  };
  await ok({ type: 'takeControl' });
  await ok({ type: 'confirm', confirmId: waiting.confirmId! });
  await state(app, 'IDLE');

  app.jog({ type: 'jog', joint: 'base', dir: 1 });
  await state(app, 'JOGGING');
  app.jog({ type: 'jogStop' });
  await state(app, 'IDLE');

  const saved = await ok({ type: 'saveTask', name: 'transfer', actions: transfer });
  assert.deepEqual(await ok({ type: 'listTasks' }), [saved]);
  const refusals: string[] = [];
  app.onJogRefused = (code) => refusals.push(code);
  await ok({ type: 'setMode', mode: 'TASK' });
  app.jog({ type: 'jog', joint: 'base', dir: 1 });
  await until('refused jog', () => refusals[0] === 'WRONG_MODE');

  const { runId } = await ok({ type: 'startTask', taskId: saved.id });
  await until('result', () => app.getSnapshot().machine?.lastRun?.result === 'SUCCEEDED');
  assert.equal((await ok({ type: 'listRuns' }))[0].id, runId);
  assert.deepEqual((await ok({ type: 'getRun', runId })).actions, transfer);
  const events = await ok({ type: 'listEvents', runId, limit: 500 });
  assert.equal(events.at(-1).type, 'RUN_STARTED');
  await ok({ type: 'stop' });
  await state(app, 'STOPPED');
  await ok({ type: 'acknowledge' });
  await ok({ type: 'releaseControl' });
  await ok({ type: 'deleteTask', taskId: saved.id });
});

test('a repeated save with the same id creates one task', async (t) => {
  const { login, store } = await setup(t);
  const app = login('dana');
  await until('connected', () => app.getSnapshot().status === 'connected');
  const request: Request = { type: 'saveTask', name: 'once', actions: transfer };
  const first = await app.request(request, 'same-id');
  const again = await app.request(request, 'same-id');
  assert.equal(again.duplicate, true);
  assert.deepEqual(again.data, first.data);
  assert.equal(store.listTasks().length, 1);
});

test('a wrong password and a second login end the session without a retry', async (t) => {
  const { login } = await setup(t);
  const wrong = login('noa', 'not the password');
  await until('refusal', () => wrong.getSnapshot().problem === 'UNAUTHORIZED');
  const first = login('dana');
  await until('connected', () => first.getSnapshot().status === 'connected');
  const second = login('dana');
  await until('replaced', () => first.getSnapshot().problem === 'SESSION_REPLACED');
  await until('connected', () => second.getSnapshot().status === 'connected');
});
