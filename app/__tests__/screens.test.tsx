import { act, fireEvent, render, screen } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import App from '../App';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native-safe-area-context', () =>
  require('react-native-safe-area-context/jest/mock').default,
);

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

const STATE = { type: 'state', base: 90, shoulder: 93, elbow: 82, claw: 62, estop: false };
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
  await fireEvent(button('ימינה'), 'pressIn');
  await advance(200);
  await fireEvent(button('ימינה'), 'pressOut');
  await advance(500);
  const base = JOG('base', 1);
  expect(commands(last())).toEqual([base, base, base, STOP]);
});

test('center button switches between shoulder and elbow', async () => {
  await connected();
  expect(screen.getByText('כתף')).toBeTruthy();
  await fireEvent(button('למעלה'), 'pressIn');
  await fireEvent(button('למעלה'), 'pressOut');
  await fireEvent.press(button('החלפת מפרק'));
  expect(screen.getByText('מרפק')).toBeTruthy();
  await fireEvent(button('למטה'), 'pressIn');
  await fireEvent(button('למטה'), 'pressOut');
  expect(commands(last())).toEqual([JOG('shoulder', 1), STOP, JOG('elbow', -1), STOP]);
});

test('claw buttons', async () => {
  await connected();
  await fireEvent.press(button('פתח'));
  await fireEvent.press(button('סגור'));
  expect(commands(last())).toEqual(['{"cmd":"claw","value":"open"}', '{"cmd":"claw","value":"close"}']);
});

test('emergency stop disables movement until resumed', async () => {
  await connected();
  await fireEvent(button('ימינה'), 'pressIn');
  await fireEvent.press(button('עצירת חירום'));
  await receive({ ...STATE, estop: true });
  const sent = commands(last()).length;
  await advance(500);
  await receive({ ...STATE, estop: true });
  expect(commands(last())).toHaveLength(sent);
  for (const label of ['למעלה', 'למטה', 'ימינה', 'שמאלה', 'פתח', 'סגור']) {
    expect(button(label)).toBeDisabled();
  }
  await fireEvent.press(button('המשך'));
  expect(commands(last()).slice(-1)).toEqual(['{"cmd":"resume"}']);
});

test('a lost connection does not resume a held arrow', async () => {
  await connected();
  await fireEvent(button('ימינה'), 'pressIn');
  await advance(1000);
  expect(screen.getByText('מנותק')).toBeTruthy();
  expect(button('ימינה')).toBeDisabled();
  await advance(2000);
  await receive();
  await advance(500);
  expect(commands(last())).toEqual([]);
});

test('going to the background stops and disconnects, returning reconnects', async () => {
  await connected();
  const first = last();
  await fireEvent(button('ימינה'), 'pressIn');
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
