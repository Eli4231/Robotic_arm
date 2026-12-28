import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CLAW_OPEN, HOME, JOINTS, LIMITS } from '../src/limits.ts';

test('the firmware has the same limits and home pose as the server', () => {
  const header = readFileSync(new URL('../../firmware/include/arm_limits.h', import.meta.url), 'utf8');
  const numbers = (start: string) => {
    const from = header.indexOf('=', header.indexOf(start));
    return header.slice(from, header.indexOf(';', from)).match(/\d+/g)!.map(Number);
  };
  assert.deepEqual(numbers('ARM_LIMITS['), JOINTS.flatMap((joint) => LIMITS[joint]));
  assert.deepEqual(numbers('ARM_HOME['), JOINTS.map((joint) => HOME[joint]));
  assert.equal(Number(header.match(/(\d+) \/\* claw open/)![1]), CLAW_OPEN);
});
