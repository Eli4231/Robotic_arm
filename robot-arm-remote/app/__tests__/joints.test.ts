import tools from '../../tools/limits.json';
import { fraction, JOINT_LIMITS } from '../src/joints';

test('gauge ranges match the limits used by the tools', () => {
  expect(JOINT_LIMITS).toEqual(tools.limits);
});

test('fraction places a position inside the range', () => {
  expect(fraction('base', 600)).toBe(0);
  expect(fraction('base', 1500)).toBe(0.5);
  expect(fraction('base', 2400)).toBe(1);
  expect(fraction('base', 3000)).toBe(1);
});
