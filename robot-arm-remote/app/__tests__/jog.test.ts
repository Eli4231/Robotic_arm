import { JogController } from '../src/jog';
import { arrowToJog } from '../src/mapping';
import { JogMessage } from '../src/server/protocol';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

function setup() {
  const sent: JogMessage[] = [];
  return { sent, jog: new JogController((c) => sent.push(c)) };
}

const BASE = { type: 'jog', joint: 'base', dir: 1 };
const ELBOW = { type: 'jog', joint: 'elbow', dir: -1 };

test('press repeats every 100ms', () => {
  const { sent, jog } = setup();
  jog.press('base', 1);
  expect(sent).toEqual([BASE]);
  jest.advanceTimersByTime(300);
  expect(sent).toEqual([BASE, BASE, BASE, BASE]);
});

test('release stops', () => {
  const { sent, jog } = setup();
  jog.press('base', 1);
  jog.release('base', 1);
  jest.advanceTimersByTime(500);
  expect(sent).toEqual([BASE, { type: 'jogStop' }]);
});

test('second press wins', () => {
  const { sent, jog } = setup();
  jog.press('base', 1);
  jog.press('elbow', -1);
  jog.release('base', 1);
  jest.advanceTimersByTime(200);
  expect(sent).toEqual([BASE, ELBOW, ELBOW, ELBOW]);
});

test('silent cancel does not resume', () => {
  const { sent, jog } = setup();
  jog.press('base', 1);
  jog.cancel({ silent: true });
  jest.advanceTimersByTime(5000);
  jog.release('base', 1);
  expect(sent).toEqual([BASE]);
});

test('cancel without a press sends nothing', () => {
  const { sent, jog } = setup();
  jog.cancel();
  expect(sent).toEqual([]);
});

test('arrow mapping', () => {
  for (const vertical of ['shoulder', 'elbow', 'wristPitch'] as const) {
    expect(arrowToJog('right', vertical)).toEqual({ joint: 'base', dir: -1 });
    expect(arrowToJog('left', vertical)).toEqual({ joint: 'base', dir: 1 });
    expect(arrowToJog('rollRight', vertical)).toEqual({ joint: 'wristRoll', dir: 1 });
    expect(arrowToJog('rollLeft', vertical)).toEqual({ joint: 'wristRoll', dir: -1 });
    // Measured: the shoulder and the elbow go down with a larger pulse, so ▲ sends -1 for them.
    const up = vertical === 'wristPitch' ? 1 : -1;
    expect(arrowToJog('up', vertical)).toEqual({ joint: vertical, dir: up });
    expect(arrowToJog('down', vertical)).toEqual({ joint: vertical, dir: -up });
  }
});
