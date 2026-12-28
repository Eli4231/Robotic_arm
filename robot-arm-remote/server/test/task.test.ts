import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkActions, expectedMs } from '../src/task.ts';

const pose = { base: 1500, shoulder: 1500, elbow: 1500, wristPitch: 700, wristRoll: 1500 };
const move = (name: string, change = {}) => ({ type: 'move', name, position: { ...pose, ...change } });
const wait = (ms: number) => ({ type: 'wait', ms });

const transfer = [
  move('התחלה'), move('איסוף', { base: 700 }), { type: 'claw', op: 'close', width: 1900 },
  move('יעד', { base: 2300 }), { type: 'claw', op: 'open' }, move('התחלה'),
];

test('accepts the six-step transfer task', () => {
  assert.deepEqual(checkActions(transfer), { ok: true, actions: transfer });
});

test('names the illegal action', () => {
  const result = checkActions([move('a'), move('b'), move('c', { base: 2401 }), move('d')]);
  assert.ok(!result.ok);
  assert.equal(result.actionIndex, 3);
  assert.match(result.detail, /base/);
});

test('accepts exact limits', () => {
  assert.ok(checkActions([move('a', { base: 600 }), move('b', { base: 2400 })]).ok);
});

test('rejects empty and 51 actions', () => {
  for (const actions of [[], Array(51).fill(wait(500)), null, 'x']) {
    const result = checkActions(actions);
    assert.ok(!result.ok);
    assert.equal(result.actionIndex, null);
  }
  assert.ok(checkActions(Array(50).fill(wait(500))).ok);
});

test('rejects NaN, fractions, missing joints and unknown types', () => {
  const { base: _, ...withoutBase } = pose;
  const bad = [
    move('a', { base: NaN }), move('a', { base: 1500.5 }), move('a', { base: '1500' }), move(''),
    { type: 'move', name: 'a', position: withoutBase }, { type: 'fly' }, null,
    { type: 'claw', op: 'close' }, { type: 'claw', op: 'close', width: 2221 },
  ];
  for (const action of bad) {
    const result = checkActions([action]);
    assert.ok(!result.ok, JSON.stringify(action));
    assert.equal(result.actionIndex, 1);
  }
});

test('wait bounds', () => {
  assert.ok(checkActions([wait(100), wait(60000)]).ok);
  assert.ok(!checkActions([wait(99)]).ok);
  assert.ok(!checkActions([wait(60001)]).ok);
});

test('expected time follows the longest joint', () => {
  const from = { ...pose, base: 600, claw: 1900 };
  assert.equal(expectedMs({ type: 'move', name: 'a', position: { ...pose, base: 2400, shoulder: 1600 } }, from), 9000);
  assert.equal(expectedMs({ type: 'wait', ms: 500 }, from), 500);
  assert.equal(expectedMs({ type: 'claw', op: 'close', width: 2000 }, from), 500);
  assert.equal(expectedMs({ type: 'claw', op: 'open' }, from), 2350);
});
