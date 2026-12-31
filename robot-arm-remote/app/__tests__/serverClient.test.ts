import { toServerUrl } from '../src/server/address';
import { ServerClient, SocketLike } from '../src/server/client';
import { Machine } from '../src/server/protocol';

export const MACHINE: Machine = {
  type: 'snapshot', serverTime: '2026-12-28T10:00:00.000Z', state: 'IDLE', mode: 'MANUAL', controlledBy: 'dana',
  controllerAgeMs: 50, linkSlow: false, positionKnown: true,
  position: { base: 1500, shoulder: 1500, elbow: 1500, wristPitch: 700, wristRoll: 1500, claw: 1870 },
  fault: null, confirmId: null, run: null, lastRun: null,
};

class FakeSocket {
  sent: any[] = [];
  closed = false;
  onopen: any = null;
  onmessage: any = null;
  onclose: any = null;
  onerror: any = null;
  send(data: string) { this.sent.push(JSON.parse(data)); }
  close() { this.closed = true; }
  receive(message: object) { this.onmessage?.({ data: JSON.stringify(message) }); }
}

const LOGIN = { url: 'ws://10.0.0.5:8080/app', username: 'dana', password: 'secret123' };

function setup() {
  const sockets: FakeSocket[] = [];
  const client = new ServerClient(() => {
    const socket = new FakeSocket();
    sockets.push(socket);
    return socket as unknown as SocketLike;
  });
  client.connect(LOGIN);
  const last = () => sockets[sockets.length - 1];
  const answerLogin = (reply: object = { ok: true }) =>
    last().receive({ type: 'reply', requestId: last().sent[0].requestId, ...reply });
  const enter = () => { last().onopen(); answerLogin(); last().receive(MACHINE); };
  return { client, sockets, last, answerLogin, enter, view: () => client.getSnapshot() };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test('server addresses', () => {
  expect(toServerUrl(' 192.168.1.10 ')).toBe('ws://192.168.1.10:8080/app');
  expect(toServerUrl('ws://192.168.1.10:9000/')).toBe('ws://192.168.1.10:9000/app');
  expect(toServerUrl('localhost')).toBe('ws://localhost:8080/app');
  // Anything with a name is on the internet, and the password must not travel unencrypted.
  expect(toServerUrl('robot.duckdns.org')).toBe('wss://robot.duckdns.org/app');
  expect(toServerUrl('http://robot.duckdns.org/')).toBe('wss://robot.duckdns.org/app');
  // 10.x, 172.16-31.x, 192.168.x, 127.x and 169.254.x are local; a public address would send the password in the clear.
  expect(toServerUrl('10.236.166.174')).toBe('ws://10.236.166.174:8080/app');
  expect(toServerUrl('172.20.1.5')).toBe('ws://172.20.1.5:8080/app');
  for (const bad of ['8.8.8.8', '172.32.0.1', '192.169.1.1', '', 'abc', '1.2.3', '1.2.3.999', 'a b.com', '10.0.0.5:99999', 'robot..org']) {
    expect(toServerUrl(bad)).toBeNull();
  }
});

test('logs in, then becomes connected with the first snapshot', () => {
  const { last, answerLogin, view } = setup();
  expect(last().sent).toEqual([]);
  last().onopen();
  expect(last().sent[0]).toMatchObject({ type: 'login', username: 'dana', password: 'secret123' });
  answerLogin();
  expect(view().status).toBe('connecting');
  last().receive(MACHINE);
  expect(view()).toEqual({ status: 'connected', machine: MACHINE, problem: null });
});

test('a refused login is not retried', () => {
  for (const code of ['UNAUTHORIZED', 'RATE_LIMITED']) {
    const { sockets, last, answerLogin, view } = setup();
    last().onopen();
    answerLogin({ ok: false, code });
    last().onclose?.({ code: 1005 });
    jest.advanceTimersByTime(20000);
    expect(sockets).toHaveLength(1);
    expect(view()).toMatchObject({ status: 'disconnected', problem: code });
  }
});

test('being replaced by another device is not fought over', () => {
  const { sockets, last, enter, view } = setup();
  enter();
  last().onclose({ code: 4001 });
  jest.advanceTimersByTime(20000);
  expect(sockets).toHaveLength(1);
  expect(view()).toMatchObject({ status: 'disconnected', problem: 'SESSION_REPLACED' });
});

test('silence for 2 seconds disconnects, keeps the old data and retries', () => {
  const { sockets, last, enter, view } = setup();
  enter();
  jest.advanceTimersByTime(1999);
  expect(view().status).toBe('connected');
  jest.advanceTimersByTime(1);
  expect(view()).toEqual({ status: 'disconnected', machine: MACHINE, problem: null });
  expect(sockets[0].closed).toBe(true);
  jest.advanceTimersByTime(2000);
  expect(sockets).toHaveLength(2);
  last().onopen();
  expect(last().sent[0].type).toBe('login');
  enter();
  expect(view().status).toBe('connected');
});

test('an unreachable server is retried', () => {
  const { sockets, view } = setup();
  jest.advanceTimersByTime(5000);
  expect(view().status).toBe('disconnected');
  jest.advanceTimersByTime(2000);
  expect(sockets).toHaveLength(2);
});

test('requests are matched to their replies', async () => {
  const { client, last, enter } = setup();
  enter();
  const first = client.request({ type: 'takeControl' });
  const second = client.request({ type: 'listTasks' });
  const [a, b] = last().sent.slice(1);
  expect(a.requestId).not.toBe(b.requestId);
  last().receive({ type: 'reply', requestId: b.requestId, ok: true, data: [1] });
  last().receive({ type: 'reply', requestId: a.requestId, ok: false, code: 'CONTROL_TAKEN' });
  expect(await first).toMatchObject({ ok: false, code: 'CONTROL_TAKEN' });
  expect(await second).toMatchObject({ ok: true, data: [1] });
});

test('a request without an answer ends as NO_ANSWER and is never sent again', async () => {
  const { client, last, enter, sockets } = setup();
  expect(await client.request({ type: 'stop' })).toEqual({ ok: false, code: 'NO_ANSWER' });
  enter();
  const start = client.request({ type: 'startTask', taskId: 1 });
  jest.advanceTimersByTime(2000);
  expect(await start).toEqual({ ok: false, code: 'NO_ANSWER' });
  jest.advanceTimersByTime(2000);
  enter();
  expect(sockets).toHaveLength(2);
  expect(last().sent.map((m) => m.type)).toEqual(['login']);
  const slow = client.request({ type: 'listTasks' });
  for (let i = 0; i < 10; i++) { last().receive(MACHINE); jest.advanceTimersByTime(1000); }
  expect(await slow).toEqual({ ok: false, code: 'NO_ANSWER' });
});

test('jog is sent only while connected, and its refusal is reported', () => {
  const { client, last, enter } = setup();
  const refused = jest.fn();
  client.onJogRefused = refused;
  client.jog({ type: 'jog', joint: 'base', dir: 1 });
  enter();
  client.jog({ type: 'jog', joint: 'base', dir: 1 });
  expect(last().sent.slice(1)).toEqual([{ type: 'jog', joint: 'base', dir: 1 }]);
  last().receive({ type: 'reply', requestId: null, ok: false, code: 'BUSY' });
  expect(refused).toHaveBeenCalledWith('BUSY');
});

test('disconnect forgets everything and ignores late events', () => {
  const { client, sockets, enter, view } = setup();
  enter();
  const { onmessage } = sockets[0];
  client.disconnect();
  onmessage({ data: JSON.stringify(MACHINE) });
  jest.advanceTimersByTime(20000);
  expect(sockets).toHaveLength(1);
  expect(view()).toEqual({ status: 'disconnected', machine: null, problem: null });
});

test('broken messages are ignored', () => {
  const { last, enter, view } = setup();
  enter();
  last().onmessage({ data: 'garbage' });
  last().onmessage({ data: 'null' });
  expect(view().status).toBe('connected');
});
