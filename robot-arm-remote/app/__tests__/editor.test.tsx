import { act, fireEvent, screen } from '@testing-library/react-native';
import { Machine } from '../src/server/protocol';
import { advance, answer, button, commands, enter, last, MACHINE, machine, openTasks, press, sent, setUpApp, TASK } from '../test-utils/app';

beforeEach(async () => {
  clock = 0;
  await setUpApp();
});
afterEach(() => jest.useRealTimers());

const ARM = { base: 1500, shoulder: 1500, elbow: 1500, wristPitch: 700, wristRoll: 1500 };
// Two more snapshots, 600 ms of server time apart.
let clock = 0;
async function settle(changes: Partial<Machine> = {}) {
  for (let i = 0; i < 2; i++) {
    clock += 600;
    await machine({ ...changes, serverTime: new Date(Date.parse(MACHINE.serverTime) + clock).toISOString() });
  }
}

async function edit() {
  await openTasks();
  await press('איסוף בקבוק');
  await press('עריכה');
}

test('a task is taught by moving the arm and saved without typing positions', async () => {
  await openTasks({}, []);
  await press('משימה חדשה');
  await fireEvent.changeText(button('שם המשימה'), 'מיון');
  await press('הוספה מהזרוע');
  await machine();
  // The arm is still settling: its last reported position may be old.
  expect(button('שמור נקודה')).toBeDisabled();
  await settle();
  await press('שמור נקודה');
  await press('שמור סגירת צבת');
  await press('חזרה לעריכה');
  await press('פתיחת צבת');
  await press('המתנה');
  await press('שמירה');
  expect(commands().slice(-1)).toEqual([{
    type: 'saveTask', name: 'מיון',
    actions: [
      { type: 'move', name: 'נקודה 1', position: ARM }, { type: 'claw', op: 'close', width: 1870 },
      { type: 'claw', op: 'open' }, { type: 'wait', ms: 1000 },
    ],
  }]);
  await answer('saveTask', { ok: true, data: TASK });
  await answer('listTasks', { ok: true, data: [TASK] });
  expect(button('איסוף בקבוק')).toBeTruthy();
});

test('nothing is taught while the arm moves or the position is unknown', async () => {
  await openTasks({}, []);
  await press('משימה חדשה');
  await press('הוספה מהזרוע');
  await settle();
  expect(button('שמור נקודה')).toBeEnabled();
  await machine({ state: 'JOGGING' });
  expect(button('שמור נקודה')).toBeDisabled();
  await machine({ position: { ...MACHINE.position!, base: 1510 } });
  expect(button('שמור נקודה')).toBeDisabled();
  // The controller has gone quiet: the position is the last one it reported, not the real one.
  await settle({ controllerAgeMs: 900 });
  expect(button('שמור נקודה')).toBeDisabled();
  await machine({ state: 'OFFLINE', controllerAgeMs: null });
  expect(button('שמור נקודה')).toBeDisabled();
});

test('editing keeps the id and the version, and changes order, names and waits', async () => {
  await edit();
  await press('הזזת פעולה 2 למעלה');
  await fireEvent.changeText(button('שם הנקודה בפעולה 2'), 'מעל הבקבוק');
  await fireEvent.changeText(button('שניות המתנה בפעולה 3'), '0.5');
  await press('שמירה');
  expect(commands().slice(-1)).toEqual([{
    type: 'saveTask', id: 7, version: 2, name: 'איסוף בקבוק',
    actions: [TASK.actions[1], { ...TASK.actions[0], name: 'מעל הבקבוק' }, { type: 'wait', ms: 500 }],
  }]);
});

test('a point can be taught again', async () => {
  await edit();
  await press('עדכון פעולה 1 מהזרוע');
  await settle({ position: { ...MACHINE.position!, base: 1800 } });
  await press('עדכון המיקום של התחלה');
  // Back in the editor by itself.
  await press('שמירה');
  expect(sent('saveTask')[0].actions[0]).toEqual({ type: 'move', name: 'התחלה', position: { ...ARM, base: 1800 } });
});

test('a mistake is shown before anything is sent', async () => {
  await edit();
  await fireEvent.changeText(button('שניות המתנה בפעולה 3'), 'abc');
  await press('שמירה');
  expect(screen.getByText('פעולה 3: המתנה צריכה להיות בין 0.1 ל-60 שניות')).toBeTruthy();
  expect(sent('saveTask')).toHaveLength(0);
});

test('a change by another operator is not overwritten, and the work is not lost', async () => {
  await edit();
  await press('שמירה');
  await answer('saveTask', { ok: false, code: 'VERSION_CONFLICT' });
  expect(screen.getByText('המשימה השתנתה בינתיים אצל מפעיל אחר')).toBeTruthy();
  await press('שמירה כמשימה חדשה');
  const copy = sent('saveTask').pop();
  expect(copy).toMatchObject({ name: 'איסוף בקבוק (עותק)', actions: TASK.actions });
  expect(copy.id).toBeUndefined();
  expect(copy.version).toBeUndefined();
});

test('a save without an answer is repeated with the same id, so it cannot create two tasks', async () => {
  await openTasks({}, []);
  await press('משימה חדשה');
  await fireEvent.changeText(button('שם המשימה'), 'מיון');
  await press('פתיחת צבת');
  await press('שמירה');
  const first = sent('saveTask')[0].requestId;
  await advance(2000);
  await advance(2000);
  await enter();
  await press('שמירה');
  expect(sent('saveTask')[0].requestId).toBe(first);
  await answer('saveTask', { ok: false, code: 'NO_ANSWER' });
  // A changed draft is a different request.
  await press('פתיחת צבת');
  await press('שמירה');
  expect(sent('saveTask').pop().requestId).not.toBe(first);
});

test('leaving asks before dropping changes, and a lost session keeps them', async () => {
  await edit();
  await press('מחיקת פעולה 3');
  await press('ביטול עריכה');
  await press('המשך עריכה');
  await act(async () => { last().onclose({ code: 4001 }); });
  await advance(0);
  await fireEvent.changeText(button('סיסמה'), 'secret123');
  await press('כניסה');
  await enter();
  await press('משימות');
  expect(screen.queryByLabelText('מחיקת פעולה 3')).toBeNull();
  expect(button('מחיקת פעולה 2')).toBeTruthy();
  await press('ביטול עריכה');
  await press('לצאת בלי לשמור');
  expect(button('משימה חדשה')).toBeTruthy();
});

test('on a short phone the gauges make room for the arrows while teaching', async () => {
  const size = jest.spyOn(require('react-native'), 'useWindowDimensions');
  size.mockReturnValue({ width: 360, height: 640, scale: 2, fontScale: 1 });
  await openTasks({}, []);
  await press('ידני');
  expect(screen.getByTestId('gauge-base')).toBeTruthy();
  await press('משימות');
  await press('משימה חדשה');
  await press('הוספה מהזרוע');
  expect(screen.queryByTestId('gauge-base')).toBeNull();
  size.mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 1 });
  await machine();
  expect(screen.getByTestId('gauge-base')).toBeTruthy();
  size.mockRestore();
});
