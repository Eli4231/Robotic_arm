import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import App from '../App';
import { Machine } from '../src/server/protocol';

// Ready for manual control, with dana in control.
export const MACHINE: Machine = {
  type: 'snapshot', serverTime: '2026-12-28T10:00:00.000Z', state: 'IDLE', mode: 'MANUAL', controlledBy: 'dana',
  controllerAgeMs: 50, linkSlow: false, positionKnown: true,
  position: { base: 1500, shoulder: 1500, elbow: 1500, wristPitch: 700, wristRoll: 1500, claw: 1870 },
  fault: null, confirmId: null, run: null, lastRun: null,
};

export class FakeSocket {
  static all: FakeSocket[] = [];
  sent: any[] = [];
  closed = false;
  onopen: any = null;
  onmessage: any = null;
  onclose: any = null;
  onerror: any = null;
  constructor(public url: string) { FakeSocket.all.push(this); }
  send(data: string) { this.sent.push(JSON.parse(data)); }
  close() { this.closed = true; }
}

export let appStateChanged: (state: string) => void;

export async function setUpApp() {
  jest.useFakeTimers();
  FakeSocket.all = [];
  (globalThis as any).WebSocket = FakeSocket;
  await AsyncStorage.clear();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener: any) => {
    appStateChanged = listener;
    return { remove: () => {} } as any;
  });
}

export const last = () => FakeSocket.all[FakeSocket.all.length - 1];
export const receive = (message: object) =>
  act(async () => { last().onmessage?.({ data: JSON.stringify(message) }); });
export const machine = (changes: Partial<Machine> = {}) => receive({ ...MACHINE, ...changes });
export const advance = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
export const button = (label: string | RegExp) => screen.getByLabelText(label);
export const press = (label: string | RegExp) => fireEvent.press(button(label));
export const sent = (...types: string[]) => last().sent.filter((m) => types.includes(m.type));
// Everything except the login, without the ids.
export const commands = () => last().sent.slice(1).map(({ requestId, ...message }) => message);
// Answers the newest request of this type.
export async function answer(type: string, reply: object = { ok: true }) {
  const request = sent(type).pop();
  if (!request) throw new Error(`no ${type} was sent`);
  await receive({ type: 'reply', requestId: request.requestId, ...reply });
}

export async function typeLogin(address = '192.168.1.5') {
  await render(<App />);
  await fireEvent.changeText(button('כתובת השרת'), address);
  await fireEvent.changeText(button('שם משתמש'), 'dana');
  await fireEvent.changeText(button('סיסמה'), 'secret123');
  await press('כניסה');
}
export async function enter(changes: Partial<Machine> = {}) {
  await act(async () => { last().onopen(); });
  await answer('login');
  await machine(changes);
}
export async function open(changes: Partial<Machine> = {}) {
  await typeLogin();
  await enter(changes);
}

export const TASK = {
  id: 7, name: 'איסוף בקבוק', version: 2, updatedAt: '2026-12-28T09:00:00.000Z',
  actions: [
    { type: 'move', name: 'התחלה', position: { base: 1500, shoulder: 1500, elbow: 1500, wristPitch: 700, wristRoll: 1500 } },
    { type: 'claw', op: 'close', width: 1900 },
    { type: 'wait', ms: 1500 },
  ],
};
export async function openTasks(changes: Partial<Machine> = {}, tasks: object[] = [TASK]) {
  await open({ mode: 'TASK', ...changes });
  await press('משימות');
  await answer('listTasks', { ok: true, data: tasks });
}
