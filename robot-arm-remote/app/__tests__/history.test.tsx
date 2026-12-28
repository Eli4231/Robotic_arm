/// <reference types="node" />
import { screen } from '@testing-library/react-native';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { saveJson } from '../src/saveJson';
import { EVENTS, eventText } from '../src/server/text';
import { answer, button, open, press, receive, sent, setUpApp, TASK } from '../test-utils/app';

jest.mock('../src/saveJson', () => ({ saveJson: jest.fn(async () => {}) }));

beforeEach(async () => {
  jest.mocked(saveJson).mockClear();
  await setUpApp();
});
afterEach(() => jest.useRealTimers());

const RUN = {
  id: 12, taskId: 7, taskName: 'איסוף בקבוק', username: 'dana', startedAt: '2026-12-28T10:00:00.000Z',
  endedAt: '2026-12-28T10:00:09.000Z', result: 'FAILED', reason: 'CONTROLLER_LOST', lastAction: 2,
};
const event = (id: number, type: string, more: object = {}) =>
  ({ id, at: '2026-12-28T10:00:01.000Z', type, severity: 'info', ...more });

async function openHistory(runs: object[] = [RUN]) {
  await open();
  await press('היסטוריה');
  await answer('listRuns', { ok: true, data: runs });
}
async function openRun() {
  await openHistory();
  await press(/הרצה 12/);
  await answer('getRun', { ok: true, data: { ...RUN, actions: TASK.actions } });
  await answer('listEvents', {
    ok: true,
    data: [
      event(33, 'CONTROLLER_LOST', { severity: 'error', runId: 12, code: 'CONTROLLER_LOST' }),
      event(32, 'ACTION_ACCEPTED', { runId: 12, actionId: 'a2', details: { actionNumber: 2, action: 'claw' } }),
      event(31, 'RUN_STARTED', { runId: 12, username: 'dana', details: { taskName: 'איסוף בקבוק' } }),
    ],
  });
}

test('every event type the server records has a Hebrew name', () => {
  const dir = join(__dirname, '../../server/src');
  const source = readdirSync(dir).map((name) => readFileSync(join(dir, name), 'utf8')).join('\n');
  const types = [...source.matchAll(/(?:\btype: |\bevent\()'([A-Z][A-Z_]+)'/g)].map((match) => match[1]);
  expect(types.length).toBeGreaterThan(20);
  expect([...new Set(types)].filter((type) => !(type in EVENTS))).toEqual([]);
});

test('an event is described with its action, reason and operator', () => {
  expect(eventText(event(1, 'ACTION_DONE', { details: { actionNumber: 2, action: 'claw' } }) as any)).toBe('פעולה הסתיימה: פעולה 2');
  expect(eventText(event(1, 'REJECTED', { username: 'noam', code: 'BUSY', details: { request: 'startTask' } }) as any))
    .toBe('בקשה נדחתה: הזרוע עסוקה, noam');
});

test('runs are listed with their result and reason', async () => {
  await openHistory([RUN, { ...RUN, id: 11, result: 'SUCCEEDED', reason: null }]);
  expect(button(/הרצה 12.*נכשלה/)).toBeTruthy();
  expect(button(/הרצה 11.*הסתיימה/)).toBeTruthy();
  expect(screen.getByText('הבקר התנתק')).toBeTruthy();
});

test('opening a run shows the task as it was and its events in the order they happened', async () => {
  await openRun();
  expect(sent('getRun')[0]).toMatchObject({ runId: 12 });
  expect(sent('listEvents')[0]).toMatchObject({ runId: 12 });
  expect(screen.getByText('1. תנועה אל התחלה')).toBeTruthy();
  expect(screen.getByText('הפעולה האחרונה: 2 מתוך 3')).toBeTruthy();
  const lines = screen.getAllByTestId('event').map((line) => line.props.accessibilityLabel);
  expect(lines[0]).toContain('הרצה התחילה');
  expect(lines[2]).toContain('הבקר התנתק');
  await press('חזרה לרשימה');
  expect(button(/הרצה 12/)).toBeTruthy();
});

test('events are filtered by type and continue from the oldest one shown', async () => {
  await openHistory();
  await press('אירועים');
  const page = Array.from({ length: 100 }, (_, i) => event(200 - i, 'FAULT', { code: 'NO_DONE' }));
  await answer('listEvents', { ok: true, data: page });
  await press('סינון: הכול');
  await press('תקלה');
  expect(sent('listEvents').pop()).toMatchObject({ eventType: 'FAULT' });
  await answer('listEvents', { ok: true, data: page });
  await press('עוד');
  expect(sent('listEvents').pop()).toMatchObject({ eventType: 'FAULT', beforeId: 101 });
  await answer('listEvents', { ok: true, data: [event(100, 'FAULT')] });
  expect(screen.getAllByTestId('event')).toHaveLength(101);
  // A short page is the last one.
  expect(screen.queryByLabelText('עוד')).toBeNull();
});

test('a late answer for the previous filter is ignored', async () => {
  await openHistory();
  await press('אירועים');
  const old = sent('listEvents').pop();
  await press('סינון: הכול');
  await press('תקלה');
  await answer('listEvents', { ok: true, data: [event(5, 'FAULT')] });
  await receive({ type: 'reply', requestId: old.requestId, ok: true, data: [event(9, 'READY'), event(8, 'READY')] });
  expect(screen.getAllByTestId('event')).toHaveLength(1);
});

test('one run is exported with all its events', async () => {
  await openRun();
  await press('ייצוא JSON');
  await answer('getRun', { ok: true, data: { ...RUN, actions: TASK.actions } });
  await answer('listEvents', { ok: true, data: [event(32, 'ACTION_ACCEPTED'), event(31, 'RUN_STARTED')] });
  expect(saveJson).toHaveBeenCalledWith('run-12.json', { run: { ...RUN, actions: TASK.actions }, events: [event(31, 'RUN_STARTED'), event(32, 'ACTION_ACCEPTED')] });
});

test('everything is exported page by page, oldest first', async () => {
  await openHistory();
  await press('ייצוא JSON');
  await answer('listRuns', { ok: true, data: [RUN] });
  const page = Array.from({ length: 500 }, (_, i) => event(700 - i, 'READY'));
  await answer('listEvents', { ok: true, data: page });
  expect(sent('listEvents').pop()).toMatchObject({ beforeId: 201, limit: 500 });
  await answer('listEvents', { ok: true, data: [event(200, 'SERVER_STARTED')] });
  const [name, data] = jest.mocked(saveJson).mock.calls[0] as [string, any];
  expect(name).toBe('history.json');
  expect(data.runs).toEqual([RUN]);
  expect(data.events).toHaveLength(501);
  expect(data.events[0].id).toBe(200);
});

test('a failed export says so and saves nothing', async () => {
  await openHistory();
  await press('ייצוא JSON');
  await answer('listRuns', { ok: false, code: 'NO_ANSWER' });
  expect(saveJson).not.toHaveBeenCalled();
  expect(screen.getByText(/הייצוא לא הושלם/)).toBeTruthy();
});
