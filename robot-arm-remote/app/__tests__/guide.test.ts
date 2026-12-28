import { inControl, isFresh, nextStep } from '../src/server/guide';
import { Machine } from '../src/server/protocol';
import { View } from '../src/server/client';
import { MACHINE } from '../test-utils/app';

const view = (changes: Partial<Machine> = {}, rest: Partial<View> = {}): View =>
  ({ status: 'connected', problem: null, machine: { ...MACHINE, ...changes }, ...rest });
const step = (changes: Partial<Machine> = {}, wanted: 'MANUAL' | 'TASK' = 'MANUAL') =>
  nextStep(view(changes), 'dana', wanted);

test('nothing is needed when the arm is ready', () => {
  expect(step()).toBeNull();
  expect(step({ state: 'JOGGING' })).toBeNull();
  expect(step({ mode: 'TASK' }, 'TASK')).toBeNull();
});

test('data is fresh only with a live server and a live controller', () => {
  expect(isFresh(view())).toBe(true);
  expect(isFresh(view({}, { status: 'disconnected' }))).toBe(false);
  expect(isFresh(view({ controllerAgeMs: 2001 }))).toBe(false);
  expect(isFresh(view({ controllerAgeMs: null }))).toBe(false);
  expect(isFresh(view({}, { machine: null }))).toBe(false);
});

test('control belongs to one user', () => {
  expect(inControl(view(), 'dana')).toBe(true);
  expect(inControl(view({ controlledBy: 'noam' }), 'dana')).toBe(false);
  expect(inControl(view({ controlledBy: null }), 'dana')).toBe(false);
});

test('without a connection the operator is sent to the physical stop', () => {
  const offline = nextStep(view({}, { status: 'disconnected' }), 'dana', 'MANUAL')!;
  expect(offline.title).toBe('אין קשר לשרת');
  expect(offline.text).toContain('ספק הכוח');
  expect(step({ state: 'OFFLINE', controllerAgeMs: null })).toMatchObject({ title: 'הבקר מנותק' });
  expect(step({ state: 'OFFLINE', controllerAgeMs: null })!.text).toContain('ספק הכוח');
  expect(step({ state: 'FAULT', fault: 'NO_STOP_ACK' })!.text).toContain('ספק הכוח');
  expect(step({ controllerAgeMs: 2500 })).toMatchObject({ title: 'המידע לא עדכני' });
});

test('each blocked state offers the one action that moves it forward', () => {
  const request = (changes: Partial<Machine>, wanted?: 'MANUAL' | 'TASK') => step(changes, wanted)?.button?.request;
  expect(request({ controlledBy: null })).toEqual({ type: 'takeControl' });
  expect(request({ controlledBy: 'noam' })).toBeUndefined();
  expect(step({ controlledBy: 'noam' })!.title).toContain('noam');
  expect(request({ state: 'STOPPED' })).toEqual({ type: 'acknowledge' });
  expect(request({ state: 'FAULT', fault: 'NO_DONE' })).toEqual({ type: 'acknowledge' });
  expect(request({ state: 'STOPPED', controlledBy: null })).toEqual({ type: 'takeControl' });
  expect(request({ state: 'NEEDS_CONFIRM', confirmId: 'c1' })).toEqual({ type: 'confirm', confirmId: 'c1' });
  expect(request({ state: 'NEEDS_CONFIRM', confirmId: 'c1', controlledBy: 'noam' })).toBeUndefined();
  expect(request({ mode: 'TASK' })).toEqual({ type: 'setMode', mode: 'MANUAL' });
  expect(request({}, 'TASK')).toEqual({ type: 'setMode', mode: 'TASK' });
});

test('states that pass by themselves only explain', () => {
  for (const state of ['ENABLING', 'STOPPING', 'RUNNING'] as const) {
    const current = step({ state, mode: 'TASK' })!;
    expect(current.title).toBeTruthy();
    expect(current.button).toBeUndefined();
  }
  // The task screen shows the progress instead.
  expect(step({ state: 'RUNNING', mode: 'TASK' }, 'TASK')).toBeNull();
});

test('a fault says what happened', () => {
  expect(step({ state: 'FAULT', fault: 'NO_DONE' })!.text).toContain('הפעולה לא הסתיימה בזמן');
  expect(step({ state: 'FAULT', fault: 'NO_ACCEPT' })!.text).toContain('הבקר לא אישר את הפעולה');
  expect(step({ state: 'FAULT', fault: 'STATE_MISMATCH' })!.text).toContain('אי-התאמה בין הבקר לשרת');
});

test('a slow link blocks only manual movement', () => {
  expect(step({ linkSlow: true })).not.toBeNull();
  expect(step({ linkSlow: true, mode: 'TASK' }, 'TASK')).toBeNull();
});
