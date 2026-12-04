import { RobotClient, SocketLike } from '../src/robotClient';

class FakeSocket {
  sent: string[] = [];
  closed = false;
  readyState = 0;
  onopen: any = null;
  onmessage: any = null;
  onclose: any = null;
  onerror: any = null;
  send(data: string) { this.sent.push(data); }
  close() { this.closed = true; }
  receive(message: object) { this.onmessage?.({ data: JSON.stringify(message) }); }
}

const STATE = { type: 'state', base: 1500, shoulder: 1500, elbow: 1500, wristPitch: 700, wristRoll: 1500, claw: 1870, estop: false };
const URL = 'ws://192.168.1.5:81';

function setup() {
  const sockets: FakeSocket[] = [];
  const client = new RobotClient(() => {
    const socket = new FakeSocket();
    sockets.push(socket);
    return socket as unknown as SocketLike;
  });
  client.connect(URL);
  const status = () => client.getSnapshot().status;
  return { client, sockets, status };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

// Keeps the connection fresh for the given time, as the robot does.
function receiveStates(socket: FakeSocket, ms: number) {
  for (let t = 0; t < ms; t += 200) {
    jest.advanceTimersByTime(200);
    socket.receive(STATE);
  }
}

test('connected after first state', () => {
  const { client, sockets, status } = setup();
  expect(status()).toBe('connecting');
  expect(client.send({ cmd: 'stop' })).toBe(false);
  sockets[0].receive(STATE);
  expect(status()).toBe('connected');
  expect(client.getSnapshot().state).toEqual(STATE);
  expect(client.send({ cmd: 'stop' })).toBe(true);
  expect(sockets[0].sent).toEqual(['{"cmd":"stop"}']);
});

test('snapshot and listeners change only when something changes', () => {
  const { client, sockets } = setup();
  const listener = jest.fn();
  const unsubscribe = client.subscribe(listener);
  sockets[0].receive(STATE);
  const snapshot = client.getSnapshot();
  sockets[0].receive(STATE);
  expect(client.getSnapshot()).toBe(snapshot);
  expect(listener).toHaveBeenCalledTimes(1);
  sockets[0].receive({ ...STATE, base: 1510 });
  expect(listener).toHaveBeenCalledTimes(2);
  unsubscribe();
  sockets[0].receive({ ...STATE, base: 1520 });
  expect(listener).toHaveBeenCalledTimes(2);
});

test('pings every second', () => {
  const { sockets } = setup();
  sockets[0].receive(STATE);
  receiveStates(sockets[0], 2000);
  expect(sockets[0].sent.filter((m) => m === '{"cmd":"ping"}')).toHaveLength(2);
});

test('stale state disconnects and retries', () => {
  const { client, sockets, status } = setup();
  sockets[0].receive(STATE);
  jest.advanceTimersByTime(999);
  expect(status()).toBe('connected');
  jest.advanceTimersByTime(1);
  expect(status()).toBe('disconnected');
  expect(client.getSnapshot().state).toBeNull();
  expect(sockets[0].closed).toBe(true);
  jest.advanceTimersByTime(2000);
  expect(sockets).toHaveLength(2);
  expect(status()).toBe('connecting');
});

test('connect attempt times out', () => {
  const { sockets, status } = setup();
  jest.advanceTimersByTime(3000);
  expect(status()).toBe('disconnected');
  expect(sockets[0].closed).toBe(true);
  jest.advanceTimersByTime(2000);
  expect(sockets).toHaveLength(2);
});

test('socket close disconnects and retries once', () => {
  const { sockets, status } = setup();
  sockets[0].receive(STATE);
  const { onclose, onerror } = sockets[0];
  onerror();
  onclose();
  expect(status()).toBe('disconnected');
  jest.advanceTimersByTime(2000);
  expect(sockets).toHaveLength(2);
});

test('busy is shown and retried', () => {
  const { sockets, status } = setup();
  sockets[0].receive({ type: 'busy' });
  sockets[0].onclose?.();
  expect(status()).toBe('busy');
  jest.advanceTimersByTime(2000);
  expect(sockets).toHaveLength(2);
  expect(status()).toBe('busy');
  sockets[1].receive(STATE);
  expect(status()).toBe('connected');
});

test('busy is replaced by another failure', () => {
  const { sockets, status } = setup();
  sockets[0].receive({ type: 'busy' });
  sockets[0].onclose?.();
  jest.advanceTimersByTime(2000);
  sockets[1].onclose();
  expect(status()).toBe('disconnected');
});

test('disconnect cancels retries', () => {
  const { client, sockets, status } = setup();
  sockets[0].onclose();
  client.disconnect();
  jest.advanceTimersByTime(10000);
  expect(sockets).toHaveLength(1);
  expect(status()).toBe('disconnected');
});

test('old socket events are ignored', () => {
  const { client, sockets, status } = setup();
  const { onmessage, onclose } = sockets[0];
  client.connect(URL);
  onmessage({ data: JSON.stringify(STATE) });
  expect(status()).toBe('connecting');
  sockets[1].receive(STATE);
  onclose();
  expect(status()).toBe('connected');
});
