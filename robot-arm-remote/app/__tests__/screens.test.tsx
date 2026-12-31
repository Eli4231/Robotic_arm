import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import App from '../App';
import {
  advance, answer, appStateChanged, button, commands, enter, FakeSocket, last, MACHINE, machine, open, press, receive, sent, setUpApp,
  typeLogin,
} from '../test-utils/app';

type Finger = { identifier: number; pageX: number; pageY: number };
const SPOTS = { up: [145, 40], left: [45, 140], right: [245, 140], down: [145, 240], rollLeft: [45, 340], rollRight: [245, 340], clawOpen: [45, 440], clawClose: [245, 440], nowhere: [600, 600], stop: [145, 640] };
const finger = (identifier: number, spot: keyof typeof SPOTS): Finger =>
  ({ identifier, pageX: SPOTS[spot][0], pageY: SPOTS[spot][1] });

// The events React Native sends to the view that owns the touches.
const touch = (event: string, touches: Finger[], changedTouches: Finger[]) =>
  fireEvent(screen.getByTestId('pad'), event, { nativeEvent: { touches, changedTouches } });
async function down(added: Finger, ...held: Finger[]) {
  if (held.length === 0) await touch('responderGrant', [added], [added]);
  await touch('responderStart', [...held, added], [added]);
}
const move = (...touches: Finger[]) => touch('responderMove', touches, touches);
async function up(lifted: Finger, ...held: Finger[]) {
  // Android still lists the lifted finger in touches.
  await touch('responderEnd', [...held, lifted], [lifted]);
  if (held.length === 0) await touch('responderRelease', [], [lifted]);
}

const JOG = (joint: string, dir: number) => ({ type: 'jog', joint, dir });
const STOP = { type: 'jogStop' };
// The joint shown on the button between the arrows (its name also appears on a gauge).
const selected = (name: string) => within(button('החלפת מפרק')).getByText(name);

beforeEach(setUpApp);
afterEach(() => jest.useRealTimers());

test('rejects a bad address without connecting', async () => {
  await typeLogin('abc');
  expect(screen.getByText('כתובת לא תקינה')).toBeTruthy();
  expect(FakeSocket.all).toHaveLength(0);
});

test('logs in and remembers the address and the name, never the password', async () => {
  await open();
  expect(last().url).toBe('ws://192.168.1.5:8080/app');
  expect(last().sent[0]).toMatchObject({ type: 'login', username: 'dana', password: 'secret123' });
  expect(button('החלפת מפרק')).toBeTruthy();
  expect(await AsyncStorage.getItem('serverAddress')).toBe('192.168.1.5');
  expect(await AsyncStorage.getItem('username')).toBe('dana');
  const keys = await AsyncStorage.getAllKeys();
  for (const key of keys) expect(await AsyncStorage.getItem(key)).not.toContain('secret123');
});

test('fills in the saved address and name', async () => {
  await AsyncStorage.setItem('serverAddress', '10.0.0.7');
  await AsyncStorage.setItem('username', 'noam');
  await render(<App />);
  await advance(0);
  expect(button('כתובת השרת').props.value).toBe('10.0.0.7');
  expect(button('שם משתמש').props.value).toBe('noam');
});

test('shows why the login failed', async () => {
  await typeLogin();
  await advance(5000);
  expect(screen.getByText('אין קשר לשרת')).toBeTruthy();
  await advance(2000);
  await act(async () => { last().onopen(); });
  await answer('login', { ok: false, code: 'UNAUTHORIZED' });
  expect(screen.getByText('שם המשתמש או הסיסמה שגויים')).toBeTruthy();
});

test('being replaced by another device returns to the login with an explanation', async () => {
  await open();
  await act(async () => { last().onclose({ code: 4001 }); });
  expect(screen.getByText('החשבון התחבר ממכשיר אחר')).toBeTruthy();
  expect(button('כניסה')).toBeTruthy();
});

test('the status shows the connections, the state, the mode and who is in control', async () => {
  await open();
  const status = within(screen.getByTestId('status'));
  for (const text of ['השרת מחובר', 'הבקר מחובר', 'פנויה', 'מצב ידני', 'בשליטה: dana']) {
    expect(status.getByText(text)).toBeTruthy();
  }
  await machine({ state: 'OFFLINE', controllerAgeMs: null, controlledBy: null, mode: 'TASK' });
  for (const text of ['הבקר מנותק', 'מצב משימות', 'אין מי ששולט']) expect(status.getByText(text)).toBeTruthy();
});

test('old data is marked as old', async () => {
  await open();
  expect(screen.queryByText('המידע לא עדכני')).toBeNull();
  await advance(2000);
  expect(within(screen.getByTestId('status')).getByText('המידע לא עדכני')).toBeTruthy();
  expect(within(screen.getByTestId('status')).getByText('אין קשר לשרת')).toBeTruthy();
});

test('control must be taken before moving', async () => {
  await open({ controlledBy: null });
  expect(button('ימינה')).toBeDisabled();
  await press('לקיחת שליטה');
  await answer('takeControl');
  await machine();
  expect(button('ימינה')).toBeEnabled();
  await press('שחרור שליטה');
  expect(sent('releaseControl')).toHaveLength(1);
});

test('a refusal is explained in Hebrew', async () => {
  await open({ controlledBy: null });
  await press('לקיחת שליטה');
  await answer('takeControl', { ok: false, code: 'CONTROL_TAKEN', detail: 'noam' });
  expect(screen.getByText('מפעיל אחר שולט בזרוע')).toBeTruthy();
});

test('confirming needs a look at the text, and warns about a sudden move', async () => {
  await open({ state: 'NEEDS_CONFIRM', confirmId: 'c1', positionKnown: false });
  await press('בדיקה ואישור');
  expect(sent('confirm')).toHaveLength(0);
  expect(screen.getByText('האזור פנוי, אין ידיים ליד הזרוע, ומצב הזרוע נבדק')).toBeTruthy();
  expect(screen.getByText(/תנועה מהירה/)).toBeTruthy();
  // The controller restarted meanwhile: what was read no longer holds.
  await machine({ state: 'NEEDS_CONFIRM', confirmId: 'c2' });
  expect(screen.queryByLabelText('אישור והפעלה')).toBeNull();
  await press('בדיקה ואישור');
  expect(screen.queryByText(/תנועה מהירה/)).toBeNull();
  await press('אישור והפעלה');
  expect(commands()).toEqual([{ type: 'confirm', confirmId: 'c2' }]);
});

test('stop is sent at once and the arm needs a check afterwards', async () => {
  await open();
  await down(finger(1, 'right'));
  await press('עצירה');
  await machine({ state: 'STOPPING' });
  await advance(500);
  expect(commands()).toEqual([JOG('base', -1), { type: 'stop' }]);
  await machine({ state: 'STOPPED' });
  for (const label of ['למעלה', 'למטה', 'ימינה', 'שמאלה', 'סיבוב ימינה', 'סיבוב שמאלה', 'פתח', 'סגור']) {
    expect(button(label)).toBeDisabled();
  }
  await press('הזרוע נבדקה');
  expect(commands().slice(-1)).toEqual([{ type: 'acknowledge' }]);
});

test('anyone connected may stop, also while another request is waiting', async () => {
  await open({ controlledBy: 'noam', state: 'RUNNING', mode: 'TASK' });
  await press('עצירה');
  await press('עצירה');
  expect(sent('stop')).toHaveLength(2);
});

test('an unanswered stop sends the operator to the physical stop', async () => {
  await open({ state: 'RUNNING', mode: 'TASK' });
  await press('עצירה');
  for (let i = 0; i < 5; i++) { await advance(1000); await machine({ state: 'RUNNING', mode: 'TASK' }); }
  expect(screen.getByText(/לא התקבל אישור לעצירה.*ספק הכוח/)).toBeTruthy();
});

test('stop is unavailable, and says so, when the controller is away', async () => {
  await open({ state: 'OFFLINE', controllerAgeMs: null });
  expect(button('עצירה')).toBeDisabled();
  expect(screen.getByText(/אי אפשר לעצור מכאן.*ספק הכוח/)).toBeTruthy();
});

test('a refused jog stops until the finger is lifted', async () => {
  await open();
  await down(finger(1, 'right'));
  await receive({ type: 'reply', requestId: null, ok: false, code: 'LINK_SLOW' });
  await advance(500);
  await move(finger(1, 'right'));
  expect(sent('jog')).toHaveLength(1);
  expect(screen.getByText(/התקשורת איטית/)).toBeTruthy();
  await up(finger(1, 'right'));
  await down(finger(2, 'left'));
  expect(sent('jog')).toHaveLength(2);
});

test('holding an arrow jogs and releasing stops', async () => {
  await open();
  const f = finger(1, 'right');
  await down(f);
  await advance(200);
  await up(f);
  await advance(500);
  const base = JOG('base', -1);
  expect(commands()).toEqual([base, base, base, STOP]);
});

test('center button cycles shoulder, elbow, wrist pitch', async () => {
  await open();
  expect(selected('כתף')).toBeTruthy();
  await down(finger(1, 'up'));
  await up(finger(1, 'up'));
  await fireEvent.press(button('החלפת מפרק'));
  expect(selected('מרפק')).toBeTruthy();
  await down(finger(2, 'down'));
  await up(finger(2, 'down'));
  await fireEvent.press(button('החלפת מפרק'));
  expect(selected('הטיה')).toBeTruthy();
  await down(finger(3, 'up'));
  await up(finger(3, 'up'));
  await fireEvent.press(button('החלפת מפרק'));
  expect(selected('כתף')).toBeTruthy();
  expect(commands()).toEqual([JOG('shoulder', -1), STOP, JOG('elbow', 1), STOP, JOG('wristPitch', 1), STOP]);
});

test('tapping a gauge selects the joint for up and down', async () => {
  await open();
  await down(finger(1, 'up'));
  await fireEvent.press(button('בחירת מרפק'));
  // The finger that was already down must not start moving the new joint.
  await move(finger(1, 'up'));
  await advance(500);
  await up(finger(1, 'up'));
  await down(finger(2, 'up'));
  await up(finger(2, 'up'));
  expect(selected('מרפק')).toBeTruthy();
  expect(commands()).toEqual([JOG('shoulder', -1), STOP, JOG('elbow', -1), STOP]);
});

test('gauges show where each joint is in its range', async () => {
  await open();
  expect(screen.getByTestId('marker-base')).toHaveStyle({ left: '50%' });
  expect(screen.getByTestId('marker-shoulder')).toHaveStyle({ left: `${(1 - 330 / 1330) * 100}%` });
  // Turning right lowers the base pulse, and the marker moves right with it.
  await machine({ position: { ...MACHINE.position!, base: 600, wristRoll: 2500 } });
  expect(screen.getByTestId('marker-base')).toHaveStyle({ left: '100%' });
  // The right roll arrow raises the pulse, so this gauge is not mirrored.
  expect(screen.getByTestId('marker-wristRoll')).toHaveStyle({ left: '100%' });
});

test('roll arrows turn the wrist', async () => {
  await open();
  await down(finger(1, 'rollRight'));
  await up(finger(1, 'rollRight'));
  await down(finger(2, 'rollLeft'));
  await up(finger(2, 'rollLeft'));
  expect(commands()).toEqual([JOG('wristRoll', 1), STOP, JOG('wristRoll', -1), STOP]);
});

test('the claw moves only while its button is held', async () => {
  await open();
  await down(finger(1, 'clawClose'));
  await advance(100);
  await up(finger(1, 'clawClose'));
  await advance(500);
  await down(finger(2, 'clawOpen'));
  await up(finger(2, 'clawOpen'));
  await advance(500);
  expect(commands()).toEqual([JOG('claw', 1), JOG('claw', 1), STOP, JOG('claw', -1), STOP]);
});

test('a lost connection does not resume a held arrow', async () => {
  await open();
  await down(finger(1, 'right'));
  await advance(2000);
  expect(button('ימינה')).toBeDisabled();
  await advance(2000);
  await enter();
  // The same finger is still down and moves: it must not start the arm again.
  await move(finger(1, 'right'));
  await advance(500);
  expect(commands()).toEqual([]);
  await up(finger(1, 'right'));
  await down(finger(2, 'left'));
  expect(commands()).toEqual([JOG('base', 1)]);
});

test('going to the background stops and disconnects, returning reconnects', async () => {
  await open();
  const first = last();
  await down(finger(1, 'right'));
  await act(async () => appStateChanged('background'));
  expect(commands().slice(-1)).toEqual([STOP]);
  expect(first.closed).toBe(true);
  await advance(5000);
  expect(FakeSocket.all).toHaveLength(1);
  await act(async () => appStateChanged('active'));
  expect(FakeSocket.all).toHaveLength(2);
});

test('logging out disconnects and returns to the login', async () => {
  await open();
  await fireEvent.press(button('יציאה'));
  expect(last().closed).toBe(true);
  expect(button('כניסה')).toBeTruthy();
  await act(async () => appStateChanged('active'));
  await advance(5000);
  expect(FakeSocket.all).toHaveLength(1);
});

test('a second arrow takes over, and releasing the first keeps it moving', async () => {
  await open();
  const first = finger(1, 'right');
  const second = finger(2, 'up');
  await down(first);
  await down(second, first);
  await up(first, second);
  await advance(100);
  await up(second);
  await advance(500);
  const upJog = JOG('shoulder', -1);
  expect(commands()).toEqual([JOG('base', -1), upJog, upJog, STOP]);
});

test('releasing the second arrow returns to the first one still held', async () => {
  await open();
  const first = finger(1, 'right');
  const second = finger(2, 'left');
  await down(first);
  await down(second, first);
  await up(second, first);
  expect(commands()).toEqual([JOG('base', -1), JOG('base', 1), JOG('base', -1)]);
});

test('releasing an arrow stops even while a thumb rests elsewhere', async () => {
  await open();
  const thumb = finger(1, 'nowhere');
  const arrow = finger(2, 'right');
  await down(thumb);
  await down(arrow, thumb);
  await up(arrow, thumb);
  await advance(500);
  expect(commands()).toEqual([JOG('base', -1), STOP]);
});

test('sliding off an arrow stops', async () => {
  await open();
  await down(finger(1, 'right'));
  await move(finger(1, 'nowhere'));
  await advance(500);
  expect(commands()).toEqual([JOG('base', -1), STOP]);
});

test('losing the touches to the system stops', async () => {
  await open();
  await down(finger(1, 'right'));
  await touch('responderTerminate', [], [finger(1, 'right')]);
  await advance(500);
  expect(commands()).toEqual([JOG('base', -1), STOP]);
});

test('a second finger on stop works while an arrow is held', async () => {
  await open();
  const arrow = finger(1, 'right');
  const stopper = finger(2, 'stop');
  await down(arrow);
  await down(stopper, arrow);
  await move(arrow, stopper);
  await advance(500);
  expect(commands()).toEqual([JOG('base', -1), { type: 'stop' }]);
});

test('a held arrow stops when the controller goes quiet or control is lost', async () => {
  await open();
  for (const blocked of [{ controllerAgeMs: 2500 }, { controlledBy: null }]) {
    const before = sent('jog').length;
    await down(finger(1, 'right'));
    await machine({ state: 'JOGGING', ...blocked });
    await advance(500);
    expect(sent('jog')).toHaveLength(before + 1);
    // Unblocked first: the test library delivers no touches to a blocked pad.
    await machine();
    await up(finger(1, 'right'));
  }
});

test('an unknown position is not drawn as if it were known', async () => {
  await open({ state: 'NEEDS_CONFIRM', confirmId: 'c1', positionKnown: false });
  expect(screen.queryByTestId('marker-base')).toBeNull();
  await machine();
  expect(screen.getByTestId('marker-base')).toBeTruthy();
});
