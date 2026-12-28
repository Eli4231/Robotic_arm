import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Harness } from './helpers.ts';

const jog = { type: 'jog', joint: 'base', dir: 1 } as const;

test('hello never causes motion', (t) => {
  const h = new Harness(t);
  assert.equal(h.snap.state, 'OFFLINE');
  h.hello('boot-1', false);
  h.alive(5000);
  assert.equal(h.snap.state, 'NEEDS_CONFIRM');
  assert.equal(h.snap.positionKnown, false);
  assert.deepEqual(h.link.motions(), []);
});

test('confirm then ready reaches IDLE', (t) => {
  const h = new Harness(t);
  h.machine.operatorConnected('dana');
  h.hello();
  assert.equal(h.ask('dana', { type: 'confirm', confirmId: h.snap.confirmId ?? 'none' }).code, 'NOT_IN_CONTROL');
  h.ok('dana', { type: 'takeControl' });
  h.confirm('dana');
  assert.equal(h.snap.state, 'ENABLING');
  assert.equal(h.link.of('enable').length, 1);
  h.from({ type: 'ready' });
  assert.equal(h.snap.state, 'IDLE');
});

test('enable without ready faults', (t) => {
  const h = new Harness(t);
  h.machine.operatorConnected('dana');
  h.hello();
  h.ok('dana', { type: 'takeControl' });
  h.confirm('dana');
  h.alive(9999);
  assert.equal(h.snap.state, 'ENABLING');
  h.silent(1);
  assert.equal(h.snap.state, 'FAULT');
  assert.equal(h.snap.fault, 'ENABLE_TIMEOUT');
});

test('only one operator controls', (t) => {
  const h = new Harness(t);
  h.toIdle('dana');
  h.machine.operatorConnected('noa');
  assert.equal(h.ask('noa', { type: 'takeControl' }).code, 'CONTROL_TAKEN');
  assert.equal(h.ask('noa', jog).code, 'NOT_IN_CONTROL');
  assert.deepEqual(h.link.of('jog'), []);
  h.ok('dana', { type: 'releaseControl' });
  h.ok('noa', { type: 'takeControl' });
  assert.equal(h.snap.controlledBy, 'noa');
});

test('mode changes only when idle', (t) => {
  const h = new Harness(t);
  h.toIdle('dana');
  h.ok('dana', jog);
  assert.equal(h.ask('dana', { type: 'setMode', mode: 'TASK' }).code, 'NOT_IDLE');
  h.ok('dana', { type: 'jogStop' });
  h.ok('dana', { type: 'setMode', mode: 'TASK' });
  assert.equal(h.snap.mode, 'TASK');
});

test('jog in task mode is rejected', (t) => {
  const h = new Harness(t);
  h.toIdle('dana', 'TASK');
  assert.equal(h.ask('dana', jog).code, 'WRONG_MODE');
  assert.deepEqual(h.link.of('jog'), []);
});

test('jog expires', (t) => {
  const h = new Harness(t);
  h.toIdle('dana');
  h.ok('dana', jog);
  h.silent(400);
  h.ok('dana', jog);
  h.silent(449);
  assert.equal(h.snap.state, 'JOGGING');
  h.silent(1);
  assert.equal(h.snap.state, 'IDLE');
  assert.equal(h.link.sent.at(-1)?.type, 'jogStop');
});

test('operator disconnect stops jog, frees control after 10s', (t) => {
  const h = new Harness(t);
  h.toIdle('dana');
  h.ok('dana', jog);
  h.machine.operatorDisconnected('dana');
  assert.equal(h.link.of('jogStop').length, 1);
  assert.equal(h.snap.state, 'IDLE');
  h.alive(9999);
  assert.equal(h.snap.controlledBy, 'dana');
  h.silent(1);
  assert.equal(h.snap.controlledBy, null);
});

test('reconnect within 10s keeps control', (t) => {
  const h = new Harness(t);
  h.toIdle('dana');
  h.machine.operatorDisconnected('dana');
  h.alive(5000);
  h.machine.operatorConnected('dana');
  h.alive(20000);
  assert.equal(h.snap.controlledBy, 'dana');
});

test('any operator can stop', (t) => {
  const h = new Harness(t);
  h.toIdle('dana');
  h.machine.operatorConnected('noa');
  h.ok('noa', { type: 'stop' });
  assert.equal(h.snap.state, 'STOPPING');
  h.from({ type: 'stopped', stopId: 'old' });
  assert.equal(h.snap.state, 'STOPPING');
  h.confirmStop();
  assert.equal(h.snap.state, 'STOPPED');
  assert.equal(h.events('STOP_REQUESTED')[0].username, 'noa');
  assert.equal(h.ask('dana', { type: 'confirm', confirmId: h.snap.confirmId ?? 'none' }).code, 'NEEDS_CONFIRM');
  h.ok('dana', { type: 'acknowledge' });
  assert.equal(h.snap.state, 'NEEDS_CONFIRM');
});

test('stop is impossible while offline', (t) => {
  const h = new Harness(t);
  h.machine.operatorConnected('dana');
  assert.equal(h.ask('dana', { type: 'stop' }).code, 'OFFLINE');
});

test('missing stop ack faults and blocks acknowledge', (t) => {
  const h = new Harness(t);
  h.toIdle('dana');
  h.ok('dana', { type: 'stop' });
  h.alive(2999);
  assert.equal(h.snap.state, 'STOPPING');
  h.silent(1);
  assert.equal(h.snap.fault, 'NO_STOP_ACK');
  assert.equal(h.ask('dana', { type: 'acknowledge' }).code, 'STOP_UNCONFIRMED');
  h.ok('dana', { type: 'stop' });
  assert.equal(h.snap.state, 'FAULT');
  h.confirmStop();
  h.ok('dana', { type: 'acknowledge' });
  assert.equal(h.snap.state, 'NEEDS_CONFIRM');
  assert.equal(h.snap.fault, null);
});

test('silent controller goes offline', (t) => {
  const h = new Harness(t);
  h.toIdle('dana');
  h.silent(2999);
  assert.equal(h.snap.state, 'IDLE');
  assert.equal(h.snap.controllerAgeMs, 2999);
  h.silent(1);
  assert.equal(h.snap.state, 'OFFLINE');
  assert.ok(h.link.closed);
  h.report();
  assert.equal(h.snap.state, 'OFFLINE');
});

test('slow link blocks jog', (t) => {
  const h = new Harness(t);
  h.toIdle('dana');
  h.alive(1000);
  assert.equal(h.snap.linkSlow, false);
  h.silent(1000);
  const first = h.link.of('heartbeat').at(-1)!;
  h.silent(1001);
  assert.equal(h.ask('dana', jog).code, 'LINK_SLOW');
  h.from({ type: 'pong', seq: first.seq });
  assert.equal(h.ask('dana', jog).code, 'LINK_SLOW');
  h.from({ type: 'pong', seq: h.link.of('heartbeat').at(-1)!.seq });
  h.ok('dana', jog);
});

test('unknown action in state faults', (t) => {
  const h = new Harness(t);
  h.toIdle('dana');
  h.actionId = 'x';
  h.report();
  assert.equal(h.snap.fault, 'STATE_MISMATCH');
  assert.equal(h.link.of('stop').length, 1);
  h.report();
  assert.equal(h.link.of('stop').length, 1);
});

test('rejected jogs are logged once per 5s', (t) => {
  const h = new Harness(t);
  h.toIdle('dana', 'TASK');
  for (let i = 0; i < 50; i++) {
    h.ask('dana', jog);
    h.alive(100);
  }
  assert.equal(h.events('REJECTED').length, 1);
  h.ask('dana', jog);
  assert.equal(h.events('REJECTED').length, 2);
});

test('controller restart is recognised by its bootId', (t) => {
  const h = new Harness(t);
  h.hello('boot-1');
  h.machine.controllerDisconnected();
  h.hello('boot-1');
  h.machine.controllerDisconnected();
  h.hello('boot-2');
  assert.deepEqual(h.events('CONTROLLER_CONNECTED').map((e) => e.details?.rebooted), [true, false, false]);
});

test('confirm is refused when the situation changed since it was shown', (t) => {
  const h = new Harness(t);
  h.machine.operatorConnected('dana');
  h.hello('boot-1', true);
  h.ok('dana', { type: 'takeControl' });
  const shown = h.snap.confirmId!;
  h.hello('boot-2', false); // now confirming may cause a sudden move
  assert.equal(h.ask('dana', { type: 'confirm', confirmId: shown }).code, 'CONFIRM_OUTDATED');
  assert.deepEqual(h.link.motions(), []);
  h.confirm('dana');
  assert.equal(h.snap.state, 'ENABLING');
  assert.equal(h.snap.confirmId, null);
});

test('position is known once the arm was enabled', (t) => {
  const h = new Harness(t);
  h.machine.operatorConnected('dana');
  h.hello('boot-1', false);
  h.ok('dana', { type: 'takeControl' });
  h.confirm('dana');
  assert.equal(h.snap.positionKnown, false);
  h.from({ type: 'ready' });
  assert.equal(h.snap.positionKnown, true);
});
