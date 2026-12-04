import { parseServerMessage, toRobotUrl } from '../src/protocol';

test('toRobotUrl accepts variants', () => {
  for (const input of [' 192.168.1.5 ', 'ws://192.168.1.5:81', '192.168.1.5:81']) {
    expect(toRobotUrl(input)).toBe('ws://192.168.1.5:81');
  }
});

test('toRobotUrl rejects bad input', () => {
  for (const input of ['', 'abc', '192.168.1', '300.1.1.1']) {
    expect(toRobotUrl(input)).toBeNull();
  }
});

test('parseServerMessage', () => {
  const state = { type: 'state', base: 1500, shoulder: 1500, elbow: 1500, wristPitch: 700, wristRoll: 1500, claw: 1870, estop: false };
  expect(parseServerMessage(JSON.stringify(state))).toEqual(state);
  expect(parseServerMessage('{"type":"busy"}')).toEqual({ type: 'busy' });
  expect(parseServerMessage('garbage')).toBeNull();
  expect(parseServerMessage('null')).toBeNull();
  expect(parseServerMessage(JSON.stringify({ ...state, wristRoll: undefined }))).toBeNull();
  expect(parseServerMessage(JSON.stringify({ ...state, estop: 'no' }))).toBeNull();
});
