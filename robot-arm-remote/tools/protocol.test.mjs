// Protocol tests. Without ROBOT_URL they run against the mock robot,
// with ROBOT_URL=ws://<ip>:81 against the real one (disconnect servo power first).
import { after, afterEach, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const { limits, stepUs, clawOpen: CLAW_OPEN, clawClosed: CLAW_CLOSED } =
  JSON.parse(readFileSync(new URL('./limits.json', import.meta.url)));
const JOINTS = ['base', 'shoulder', 'elbow', 'wristPitch', 'wristRoll', 'claw'];
const CLAW_TRAVEL_MS = Math.ceil((CLAW_CLOSED - CLAW_OPEN) / stepUs) * 50 + 600;

let url = process.env.ROBOT_URL;
let mock;
const clients = [];

before(async () => {
  if (url) return;
  const { startMockRobot } = await import('./mock-robot.mjs');
  mock = await startMockRobot({ port: 0 });
  url = `ws://127.0.0.1:${mock.port}`;
});
after(async () => { await mock?.close(); });
afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await sleep(200);
});

function connect({ ping = true } = {}) {
  const ws = new WebSocket(url);
  const messages = [];
  let timer;
  const closed = new Promise((resolve) => ws.addEventListener('close', () => {
    clearInterval(timer);
    resolve(Date.now());
  }));
  ws.addEventListener('message', (e) => messages.push(JSON.parse(e.data)));
  const client = {
    ws, messages, closed,
    send: (m) => ws.send(typeof m === 'string' ? m : JSON.stringify(m)),
    close: () => { clearInterval(timer); ws.close(); },
    states: () => messages.filter((m) => m.type === 'state'),
    // The first state that arrives after this call.
    async next() {
      const seen = client.states().length;
      const deadline = Date.now() + 2000;
      while (client.states().length === seen) {
        assert.ok(Date.now() < deadline, 'no state within 2s');
        await sleep(10);
      }
      return client.states().at(-1);
    },
  };
  clients.push(client);
  return new Promise((resolve, reject) => {
    ws.addEventListener('error', () => reject(new Error(`cannot connect to ${url}`)), { once: true });
    ws.addEventListener('open', () => {
      if (ping) timer = setInterval(() => client.send({ cmd: 'ping' }), 1000);
      resolve(client);
    }, { once: true });
  });
}

// Connected controlling client with estop cleared.
async function open() {
  const c = await connect();
  c.send({ cmd: 'resume' });
  await c.next();
  return c;
}

async function hold(c, joint, dir, ms) {
  const send = () => c.send({ cmd: 'jog', joint, dir });
  send();
  const timer = setInterval(send, 100);
  await sleep(ms);
  clearInterval(timer);
}

// The direction in which the joint has room to move.
const roomDir = (joint, angle) => (angle < (limits[joint][0] + limits[joint][1]) / 2 ? 1 : -1);
const angles = (s) => JOINTS.map((j) => s[j]);

async function clawTo(c, value) {
  c.send({ cmd: 'claw', value });
  await sleep(CLAW_TRAVEL_MS);
  return c.next();
}

test('state is sent every 200ms', async () => {
  const c = await open();
  const seen = c.states().length;
  await sleep(1000);
  const got = c.states().slice(seen);
  assert.ok(got.length >= 3 && got.length <= 7, `got ${got.length} states`);
  for (const s of got) {
    assert.equal(typeof s.estop, 'boolean');
    for (const j of JOINTS) {
      assert.ok(s[j] >= limits[j][0] && s[j] <= limits[j][1], `${j}=${s[j]} out of limits`);
    }
  }
});

test('jog moves and stop halts', async () => {
  const c = await open();
  const before = (await c.next()).base;
  const dir = roomDir('base', before);
  await hold(c, 'base', dir, 600);
  c.send({ cmd: 'stop' });
  await sleep(300);
  const a = (await c.next()).base;
  assert.ok((a - before) * dir > 0, `base ${before} -> ${a}, dir ${dir}`);
  await sleep(500);
  assert.equal((await c.next()).base, a);
});

test('deadman halts a single jog', async () => {
  const c = await open();
  const before = (await c.next()).base;
  c.send({ cmd: 'jog', joint: 'base', dir: roomDir('base', before) });
  await sleep(700);
  const a = (await c.next()).base;
  const moved = Math.abs(a - before);
  assert.ok(moved >= 4 * stepUs && moved <= 8 * stepUs, `moved ${moved}`);
  await sleep(500);
  assert.equal((await c.next()).base, a);
});

test('both wrist joints jog', async () => {
  const c = await open();
  for (const joint of ['wristPitch', 'wristRoll']) {
    const before = (await c.next())[joint];
    const dir = roomDir(joint, before);
    await hold(c, joint, dir, 400);
    c.send({ cmd: 'stop' });
    await sleep(300);
    assert.ok(((await c.next())[joint] - before) * dir > 0, `${joint} did not move`);
  }
});

test('claw moves only while held', async () => {
  const c = await open();
  const before = (await c.next()).claw;
  const dir = roomDir('claw', before);
  await hold(c, 'claw', dir, 400);
  c.send({ cmd: 'stop' });
  await sleep(300);
  const a = (await c.next()).claw;
  assert.ok((a - before) * dir > 0, `claw ${before} -> ${a}, dir ${dir}`);
  await sleep(500);
  assert.equal((await c.next()).claw, a);
});

test('limits are enforced', async () => {
  const c = await open();
  const [min, max] = limits.shoulder;
  const ms = Math.ceil((max - min) / stepUs) * 50 + 500;
  await hold(c, 'shoulder', 1, ms);
  assert.equal((await c.next()).shoulder, max);
  await hold(c, 'shoulder', -1, ms);
  assert.equal((await c.next()).shoulder, min);
  for (const s of c.states()) assert.ok(s.shoulder >= min && s.shoulder <= max);
});

test('claw reaches target despite stop', async () => {
  const c = await open();
  await clawTo(c, 'open');
  c.send({ cmd: 'claw', value: 'close' });
  c.send({ cmd: 'stop' });
  await sleep(CLAW_TRAVEL_MS);
  assert.equal((await c.next()).claw, CLAW_CLOSED);
  assert.equal((await clawTo(c, 'open')).claw, CLAW_OPEN);
});

test('estop halts and blocks', async () => {
  const c = await open();
  await clawTo(c, 'open');
  c.send({ cmd: 'claw', value: 'close' });
  await sleep(300);
  c.send({ cmd: 'estop' });
  await sleep(300);
  const a = await c.next();
  assert.equal(a.estop, true);
  assert.ok(a.claw > CLAW_OPEN && a.claw < CLAW_CLOSED, `claw=${a.claw}`);
  c.send({ cmd: 'jog', joint: 'base', dir: roomDir('base', a.base) });
  c.send({ cmd: 'claw', value: 'open' });
  await sleep(500);
  assert.deepEqual(angles(await c.next()), angles(a));
  c.send({ cmd: 'resume' });
});

test('estop survives reconnect', async () => {
  const first = await open();
  first.send({ cmd: 'estop' });
  await first.next();
  first.close();
  await sleep(300);
  const c = await connect();
  const s = await c.next();
  assert.equal(s.estop, true);
  c.send({ cmd: 'resume' });
  await hold(c, 'base', roomDir('base', s.base), 400);
  const after = await c.next();
  assert.equal(after.estop, false);
  assert.notEqual(after.base, s.base);
});

test('second client gets busy', async () => {
  const a = await open();
  const b = await connect();
  await b.closed;
  assert.deepEqual(b.messages, [{ type: 'busy' }]);
  const before = (await a.next()).base;
  await hold(a, 'base', roomDir('base', before), 400);
  assert.notEqual((await a.next()).base, before);
  // The rejected client's disconnect must not have released a's control.
  const third = await connect();
  await third.closed;
  assert.deepEqual(third.messages, [{ type: 'busy' }]);
});

test('invalid messages are ignored', async () => {
  const c = await open();
  const before = await c.next();
  const bad = [
    'garbage', '{}',
    { cmd: 'jog', joint: 'neck', dir: 1 },
    { cmd: 'jog', joint: 'base', dir: 5 },
    { cmd: 'jog', joint: 'base', dir: '1' },
    { cmd: 'claw', value: 'x' },
    { cmd: 'fly' },
  ];
  for (const m of bad) c.send(m);
  await sleep(500);
  assert.deepEqual(angles(await c.next()), angles(before));
  assert.equal(c.ws.readyState, WebSocket.OPEN);
});

test('silent client is dropped', { timeout: 10000 }, async () => {
  const start = Date.now();
  const c = await connect({ ping: false });
  const closedAt = await Promise.race([c.closed, sleep(6000, null)]);
  assert.ok(closedAt, 'still connected after 6s');
  const ms = closedAt - start;
  assert.ok(ms >= 2500 && ms <= 5000, `closed after ${ms}ms`);
});

test('disconnect halts the claw', async () => {
  const first = await open();
  await clawTo(first, 'open');
  first.send({ cmd: 'claw', value: 'close' });
  await sleep(300);
  first.close();
  await sleep(500);
  const c = await connect();
  const a = (await c.next()).claw;
  assert.ok(a > CLAW_OPEN && a < CLAW_CLOSED, `claw=${a}`);
  await sleep(500);
  assert.equal((await c.next()).claw, a);
});
