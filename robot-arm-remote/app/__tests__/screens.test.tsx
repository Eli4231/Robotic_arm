import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import App from '../App';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native-safe-area-context', () =>
  require('react-native-safe-area-context/jest/mock').default,
);

// Where each arrow is on the screen; jsdom-like test renderers can't measure views.
jest.mock('../src/measure', () => ({
  measureInPage: (view: any, done: (rect: object) => void) => {
    const positions: Record<string, [number, number]> = {
      'arrow-up': [100, 0], 'arrow-left': [0, 100], 'arrow-right': [200, 100], 'arrow-down': [100, 200], 'arrow-rollLeft': [0, 300], 'arrow-rollRight': [200, 300], 'arrow-clawOpen': [0, 400], 'arrow-clawClose': [200, 400], estop: [100, 600],
    };
    const [x, y] = positions[view.props.testID];
    done({ x, y, width: 90, height: 80 });
  },
}));

type Finger = { identifier: number; pageX: number; pageY: number };
const SPOTS = { up: [145, 40], left: [45, 140], right: [245, 140], down: [145, 240], rollLeft: [45, 340], rollRight: [245, 340], clawOpen: [45, 440], clawClose: [245, 440], nowhere: [600, 600], estop: [145, 640] };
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

class FakeSocket {
  static all: FakeSocket[] = [];
  sent: string[] = [];
  closed = false;
  onmessage: any = null;
  onclose: any = null;
  onerror: any = null;
  constructor(public url: string) { FakeSocket.all.push(this); }
  send(data: string) { this.sent.push(data); }
  close() { this.closed = true; }
}

const STATE = { type: 'state', base: 1500, shoulder: 1500, elbow: 1500, wristPitch: 700, wristRoll: 1500, claw: 1870, estop: false };
const JOG = (joint: string, dir: number) => JSON.stringify({ cmd: 'jog', joint, dir });
const STOP = '{"cmd":"stop"}';

let appStateListener: (state: string) => void;

beforeEach(async () => {
  jest.useFakeTimers();
  FakeSocket.all = [];
  (globalThis as any).WebSocket = FakeSocket;
  await AsyncStorage.clear();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener: any) => {
    appStateListener = listener;
    return { remove: () => {} } as any;
  });
});
afterEach(() => jest.useRealTimers());

const last = () => FakeSocket.all[FakeSocket.all.length - 1];
const receive = (message: object = STATE) =>
  act(async () => { last().onmessage?.({ data: JSON.stringify(message) }); });
const advance = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
const commands = (socket: FakeSocket) => socket.sent.filter((m) => !m.includes('ping'));
const button = (label: string) => screen.getByLabelText(label);
// The joint shown on the button between the arrows (its name also appears on a gauge).
const selected = (name: string) => within(button('החלפת מפרק')).getByText(name);

async function connectTo(address: string) {
  await render(<App />);
  await fireEvent.changeText(screen.getByLabelText('כתובת IP'), address);
  await fireEvent.press(button('התחבר'));
}

async function connected() {
  await connectTo('192.168.1.5');
  await receive();
}

test('rejects a bad address without connecting', async () => {
  await connectTo('abc');
  expect(screen.getByText('כתובת לא תקינה')).toBeTruthy();
  expect(FakeSocket.all).toHaveLength(0);
});

test('saves the address and opens the control screen on the first state', async () => {
  await connected();
  expect(FakeSocket.all[0].url).toBe('ws://192.168.1.5:81');
  expect(screen.getByText('שליטה ידנית')).toBeTruthy();
  expect(screen.getByText('מחובר')).toBeTruthy();
  expect(await AsyncStorage.getItem('robotHost')).toBe('192.168.1.5');
});

test('fills in the saved address', async () => {
  await AsyncStorage.setItem('robotHost', '10.0.0.7');
  await render(<App />);
  await advance(0);
  expect(screen.getByLabelText('כתובת IP').props.value).toBe('10.0.0.7');
});

test('shows that the robot is unreachable', async () => {
  await connectTo('192.168.1.5');
  await advance(3000);
  expect(screen.getByText('אין חיבור לרובוט')).toBeTruthy();
});

test('shows that the robot is busy', async () => {
  await connectTo('192.168.1.5');
  await receive({ type: 'busy' });
  expect(screen.getByText('הרובוט תפוס')).toBeTruthy();
});

test('holding an arrow jogs and releasing stops', async () => {
  await connected();
  const f = finger(1, 'right');
  await down(f);
  await advance(200);
  await up(f);
  await advance(500);
  const base = JOG('base', -1);
  expect(commands(last())).toEqual([base, base, base, STOP]);
});

test('center button cycles shoulder, elbow, wrist pitch', async () => {
  await connected();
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
  expect(commands(last())).toEqual([JOG('shoulder', 1), STOP, JOG('elbow', -1), STOP, JOG('wristPitch', 1), STOP]);
});

test('tapping a gauge selects the joint for up and down', async () => {
  await connected();
  await down(finger(1, 'up'));
  await fireEvent.press(button('בחירת מרפק'));
  // The finger that was already down must not start moving the new joint.
  await move(finger(1, 'up'));
  await advance(500);
  await up(finger(1, 'up'));
  await down(finger(2, 'up'));
  await up(finger(2, 'up'));
  expect(selected('מרפק')).toBeTruthy();
  expect(commands(last())).toEqual([JOG('shoulder', 1), STOP, JOG('elbow', 1), STOP]);
});

test('gauges show where each joint is in its range', async () => {
  await connected();
  expect(screen.getByTestId('marker-base')).toHaveStyle({ left: '50%' });
  expect(screen.getByTestId('marker-shoulder')).toHaveStyle({ left: `${(330 / 1330) * 100}%` });
  // Turning right lowers the base pulse, and the marker moves right with it.
  await receive({ ...STATE, base: 600, wristRoll: 2500 });
  expect(screen.getByTestId('marker-base')).toHaveStyle({ left: '100%' });
  // The right roll arrow raises the pulse, so this gauge is not mirrored.
  expect(screen.getByTestId('marker-wristRoll')).toHaveStyle({ left: '100%' });
});

test('roll arrows turn the wrist', async () => {
  await connected();
  await down(finger(1, 'rollRight'));
  await up(finger(1, 'rollRight'));
  await down(finger(2, 'rollLeft'));
  await up(finger(2, 'rollLeft'));
  expect(commands(last())).toEqual([JOG('wristRoll', 1), STOP, JOG('wristRoll', -1), STOP]);
});

test('the claw moves only while its button is held', async () => {
  await connected();
  await down(finger(1, 'clawClose'));
  await advance(100);
  await up(finger(1, 'clawClose'));
  await advance(500);
  await down(finger(2, 'clawOpen'));
  await up(finger(2, 'clawOpen'));
  await advance(500);
  expect(commands(last())).toEqual([JOG('claw', 1), JOG('claw', 1), STOP, JOG('claw', -1), STOP]);
});

test('emergency stop disables movement until resumed', async () => {
  await connected();
  await down(finger(1, 'right'));
  await fireEvent.press(button('עצירת חירום'));
  await receive({ ...STATE, estop: true });
  const sent = commands(last()).length;
  await advance(500);
  await receive({ ...STATE, estop: true });
  expect(commands(last())).toHaveLength(sent);
  for (const label of ['למעלה', 'למטה', 'ימינה', 'שמאלה', 'סיבוב ימינה', 'סיבוב שמאלה', 'פתח', 'סגור']) {
    expect(button(label)).toBeDisabled();
  }
  await fireEvent.press(button('המשך'));
  expect(commands(last()).slice(-1)).toEqual(['{"cmd":"resume"}']);
});

test('a lost connection does not resume a held arrow', async () => {
  await connected();
  await down(finger(1, 'right'));
  await advance(1000);
  expect(screen.getByText('מנותק')).toBeTruthy();
  expect(button('ימינה')).toBeDisabled();
  await advance(2000);
  await receive();
  // The same finger is still down and moves: it must not start the arm again.
  await move(finger(1, 'right'));
  await advance(500);
  expect(commands(last())).toEqual([]);
  await up(finger(1, 'right'));
  await down(finger(2, 'left'));
  expect(commands(last())).toEqual([JOG('base', 1)]);
});

test('going to the background stops and disconnects, returning reconnects', async () => {
  await connected();
  const first = last();
  await down(finger(1, 'right'));
  await act(async () => appStateListener('background'));
  expect(commands(first).slice(-1)).toEqual([STOP]);
  expect(first.closed).toBe(true);
  await advance(5000);
  expect(FakeSocket.all).toHaveLength(1);
  await act(async () => appStateListener('active'));
  expect(FakeSocket.all).toHaveLength(2);
});

test('back button disconnects and returns to the connect screen', async () => {
  await connected();
  await fireEvent.press(button('חזרה'));
  expect(last().closed).toBe(true);
  expect(button('התחבר')).toBeTruthy();
  await act(async () => appStateListener('active'));
  await advance(5000);
  expect(FakeSocket.all).toHaveLength(1);
});

test('a second arrow takes over, and releasing the first keeps it moving', async () => {
  await connected();
  const first = finger(1, 'right');
  const second = finger(2, 'up');
  await down(first);
  await down(second, first);
  await up(first, second);
  await advance(100);
  await up(second);
  await advance(500);
  const upJog = JOG('shoulder', 1);
  expect(commands(last())).toEqual([JOG('base', -1), upJog, upJog, STOP]);
});

test('releasing the second arrow returns to the first one still held', async () => {
  await connected();
  const first = finger(1, 'right');
  const second = finger(2, 'left');
  await down(first);
  await down(second, first);
  await up(second, first);
  expect(commands(last())).toEqual([JOG('base', -1), JOG('base', 1), JOG('base', -1)]);
});

test('releasing an arrow stops even while a thumb rests elsewhere', async () => {
  await connected();
  const thumb = finger(1, 'nowhere');
  const arrow = finger(2, 'right');
  await down(thumb);
  await down(arrow, thumb);
  await up(arrow, thumb);
  await advance(500);
  expect(commands(last())).toEqual([JOG('base', -1), STOP]);
});

test('sliding off an arrow stops', async () => {
  await connected();
  await down(finger(1, 'right'));
  await move(finger(1, 'nowhere'));
  await advance(500);
  expect(commands(last())).toEqual([JOG('base', -1), STOP]);
});

test('losing the touches to the system stops', async () => {
  await connected();
  await down(finger(1, 'right'));
  await touch('responderTerminate', [], [finger(1, 'right')]);
  await advance(500);
  expect(commands(last())).toEqual([JOG('base', -1), STOP]);
});

test('a second finger on emergency stop works while an arrow is held', async () => {
  await connected();
  const arrow = finger(1, 'right');
  const stopper = finger(2, 'estop');
  await down(arrow);
  await down(stopper, arrow);
  await move(arrow, stopper);
  await advance(500);
  expect(commands(last())).toEqual([JOG('base', -1), '{"cmd":"estop"}']);
});

test('the example address cannot be mistaken for a typed one', async () => {
  await render(<App />);
  const field = screen.getByLabelText('כתובת IP');
  expect(field.props.placeholder).toBe('לדוגמה: 192.168.1.5');
  expect(field.props.placeholderTextColor).toBe('#9ca3af');
});
