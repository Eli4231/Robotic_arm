import { screen, within } from '@testing-library/react-native';
import { advance, answer, button, commands, enter, machine, openTasks, press, sent, setUpApp, TASK } from '../test-utils/app';

beforeEach(setUpApp);
afterEach(() => jest.useRealTimers());

const RUN = {
  id: 12, taskId: 7, taskName: 'איסוף בקבוק', actionNumber: 2, actionCount: 3,
  action: { type: 'claw' as const, op: 'close' as const, width: 1900 },
};
const progress = () => within(screen.getByTestId('progress'));

test('choosing a task shows its actions, and starting sends it once', async () => {
  await openTasks();
  await press('איסוף בקבוק');
  for (const line of ['1. תנועה אל התחלה', '2. סגירת הצבת', '3. המתנה 1.5 שניות']) {
    expect(screen.getByText(line)).toBeTruthy();
  }
  await press('הפעלה');
  await press('הפעלה');
  expect(sent('startTask')).toHaveLength(1);
  expect(sent('startTask')[0]).toMatchObject({ taskId: 7 });
});

test('a task cannot be started before the machine is ready', async () => {
  await openTasks({ mode: 'MANUAL' });
  await press('איסוף בקבוק');
  expect(button('הפעלה')).toBeDisabled();
  await press('מעבר למצב משימות');
  expect(commands().slice(-1)).toEqual([{ type: 'setMode', mode: 'TASK' }]);
  await answer('setMode');
  await machine({ mode: 'TASK' });
  expect(button('הפעלה')).toBeEnabled();
  await machine({ mode: 'TASK', controlledBy: 'noam' });
  expect(button('הפעלה')).toBeDisabled();
});

test('a running task shows its progress and cannot be edited, deleted or started again', async () => {
  await openTasks();
  await press('איסוף בקבוק');
  await machine({ mode: 'TASK', state: 'RUNNING', run: RUN });
  expect(progress().getByText('איסוף בקבוק')).toBeTruthy();
  expect(progress().getByText('פעולה 2 מתוך 3')).toBeTruthy();
  expect(progress().getByText('סגירת הצבת')).toBeTruthy();
  // One of three actions is finished.
  expect(screen.getByTestId('progress-bar')).toHaveStyle({ width: `${(1 / 3) * 100}%` });
  for (const label of ['הפעלה', 'עריכה', 'מחיקה']) expect(button(label)).toBeDisabled();
  await press('עצירה');
  expect(sent('stop')).toHaveLength(1);
});

test('the result says what happened and why', async () => {
  await openTasks({ lastRun: { id: 12, taskName: 'איסוף בקבוק', result: 'SUCCEEDED', reason: null } });
  expect(progress().getByText('ההרצה האחרונה הסתיימה')).toBeTruthy();
  // There is no sensor, so the result itself must be checked by a person.
  expect(progress().getByText(/אין חיישן/)).toBeTruthy();
  await machine({ lastRun: { id: 13, taskName: 'איסוף בקבוק', result: 'STOPPED', reason: 'OPERATOR_STOP' } });
  expect(progress().getByText('ההרצה האחרונה נעצרה')).toBeTruthy();
  await machine({ lastRun: { id: 14, taskName: 'איסוף בקבוק', result: 'FAILED', reason: 'NO_DONE' } });
  expect(progress().getByText('ההרצה האחרונה נכשלה')).toBeTruthy();
  expect(progress().getByText(/הפעולה לא הסתיימה בזמן/)).toBeTruthy();
});

test('old progress is not shown as current', async () => {
  await openTasks({ state: 'RUNNING', run: RUN });
  await advance(2000);
  expect(progress().getByText('המידע לא עדכני')).toBeTruthy();
  expect(screen.getAllByText('אין קשר לשרת').length).toBeGreaterThan(0);
  // After reconnecting the list is read again.
  await advance(2000);
  await enter({ mode: 'TASK' });
  await answer('listTasks', { ok: true, data: [{ ...TASK, name: 'שם חדש' }] });
  expect(button('שם חדש')).toBeTruthy();
});

test('deleting asks first', async () => {
  await openTasks();
  await press('איסוף בקבוק');
  await press('מחיקה');
  expect(sent('deleteTask')).toHaveLength(0);
  await press('ביטול');
  await press('מחיקה');
  await press('למחוק את המשימה');
  expect(sent('deleteTask')[0]).toMatchObject({ taskId: 7 });
  await answer('deleteTask');
  await answer('listTasks', { ok: true, data: [] });
  expect(screen.getByText('עוד אין משימות')).toBeTruthy();
});

test('an unreadable list says so and can be read again', async () => {
  await openTasks({}, []);
  await press('רענון');
  await answer('listTasks', { ok: false, code: 'LOG_UNAVAILABLE' });
  expect(screen.getByText('השרת לא מצליח לכתוב ליומן')).toBeTruthy();
  await press('רענון');
  await answer('listTasks', { ok: true, data: [{ ...TASK, actions: null }] });
  await press('איסוף בקבוק');
  expect(screen.getByText('המשימה פגומה ואי אפשר להפעיל אותה')).toBeTruthy();
  expect(button('הפעלה')).toBeDisabled();
});

test('a single action is counted in the singular', async () => {
  await openTasks({}, [{ ...TASK, actions: TASK.actions.slice(0, 1) }]);
  expect(screen.getByText('פעולה אחת')).toBeTruthy();
});
