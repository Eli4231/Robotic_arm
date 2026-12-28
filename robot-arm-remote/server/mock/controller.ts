// Mock controller: connects to the server like the ESP32 and follows the same rules, without hardware.
// It is also the reference for the firmware. Run directly: npm run mock
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { WebSocket } from 'ws';
import { CLAW_OPEN, HOME, JOINTS, LIMITS, type Joint, type Position } from '../src/limits.ts';
import type { FromController, ToController } from '../src/protocol.ts';
import { checkActions, type Action } from '../src/task.ts';

const TICK_MS = 20;
const STATE_MS = 200;
const JOG_TIMEOUT_MS = 450;
const SERVER_SILENCE_MS = 3000;
const REMEMBERED_ACTIONS = 50;

type Options = {
  url: string; key: string; positionKnown?: boolean; speedUsPerSec?: number; reconnectMs?: number;
  onState?: (text: string) => void;
};

export async function startMockController(options: Options) {
  const { speedUsPerSec = 200, reconnectMs = 2000, onState = () => {} } = options;
  const position: Position = { ...HOME };
  const executed: string[] = []; // every action that really started
  const received: ToController[] = [];
  const faults = { ignoreDone: false, silent: false, dropAccepted: 0, delayMs: 0 };

  let bootId = randomUUID() as string;
  let positionKnown = options.positionKnown ?? true;
  let enabled = false; // no motion before the server passes on a person's confirmation
  let current: { id: string; action: Action; leftMs: number } | null = null;
  let jog: { joint: Joint; dir: number; at: number } | null = null;
  let history = new Map<string, 'accepted' | 'done'>();
  let socket: WebSocket | null = null;
  let lastHeard = 0;
  let lastState = 0;
  let lastTick = Date.now();
  let retry: NodeJS.Timeout | undefined;
  let closed = false;

  function send(message: FromController): void {
    const target = socket;
    const transmit = () => {
      if (!faults.silent && target?.readyState === WebSocket.OPEN) target.send(JSON.stringify(message));
    };
    if (faults.delayMs > 0) setTimeout(transmit, faults.delayMs);
    else transmit();
  }

  function halt(): void {
    enabled = false;
    current = null;
    jog = null;
  }

  function sendAccepted(actionId: string): void {
    if (faults.dropAccepted > 0) faults.dropAccepted--;
    else send({ type: 'accepted', actionId });
  }

  function execute(actionId: string, action: Action): void {
    const known = history.get(actionId);
    if (known) { // a resend: report again, never perform again
      sendAccepted(actionId);
      if (known === 'done' && !faults.ignoreDone) send({ type: 'done', actionId });
      return;
    }
    const reason = !enabled ? 'not enabled' : current || jog ? 'busy' : checkActions([action]).ok ? null : 'illegal action';
    if (reason) {
      send({ type: 'rejected', actionId, reason });
      return;
    }
    history.set(actionId, 'accepted');
    if (history.size > REMEMBERED_ACTIONS) history.delete(history.keys().next().value!);
    executed.push(actionId);
    current = { id: actionId, action, leftMs: action.type === 'wait' ? action.ms : 0 };
    sendAccepted(actionId);
  }

  function handle(message: ToController): void {
    switch (message.type) {
      case 'enable':
        // Without a known position the servos are switched on at the home pose, which may be a sudden move.
        if (!positionKnown) Object.assign(position, HOME);
        positionKnown = true;
        enabled = true;
        send({ type: 'ready' });
        return;
      case 'execute': return execute(message.actionId, message.action);
      case 'jog':
        if (enabled && !current && JOINTS.includes(message.joint)) {
          jog = { joint: message.joint, dir: message.dir, at: Date.now() };
        }
        return;
      case 'jogStop': jog = null; return;
      case 'stop':
        halt();
        send({ type: 'stopped', stopId: message.stopId });
        return;
      case 'heartbeat': send({ type: 'pong', seq: message.seq }); return;
    }
  }

  // Moves one joint towards its target, inside its limits. True when it is there.
  function step(joint: Joint, target: number, distance: number): boolean {
    const [min, max] = LIMITS[joint];
    const goal = Math.min(max, Math.max(min, target));
    const left = goal - position[joint];
    position[joint] = Math.abs(left) <= distance ? goal : Math.round(position[joint] + Math.sign(left) * distance);
    return position[joint] === goal;
  }

  function perform(action: Action, elapsedMs: number, distance: number): boolean {
    if (action.type === 'claw') return step('claw', action.op === 'open' ? CLAW_OPEN : action.width, distance);
    if (action.type === 'wait') return (current!.leftMs -= elapsedMs) <= 0;
    return Object.entries(action.position)
      .map(([joint, target]) => step(joint as Joint, target, distance)).every(Boolean);
  }

  function tick(): void {
    const now = Date.now();
    const elapsedMs = now - lastTick;
    lastTick = now;
    if (socket?.readyState === WebSocket.OPEN && now - lastHeard >= SERVER_SILENCE_MS) {
      halt();
      socket.terminate();
    }
    const distance = Math.max(1, Math.round((speedUsPerSec * elapsedMs) / 1000));
    if (jog && now - jog.at >= JOG_TIMEOUT_MS) jog = null;
    if (jog) step(jog.joint, jog.dir > 0 ? Infinity : -Infinity, distance);
    if (current && perform(current.action, elapsedMs, distance)) {
      const actionId = current.id;
      current = null; // cleared first, so no later state message names a finished action
      history.set(actionId, 'done');
      if (!faults.ignoreDone) send({ type: 'done', actionId });
    }
    if (now - lastState >= STATE_MS) {
      lastState = now;
      send({ type: 'state', position: { ...position }, actionId: current?.id ?? null });
    }
  }

  function connect(): void {
    if (closed) return;
    if (faults.silent) {
      retry = setTimeout(connect, reconnectMs);
      return;
    }
    const next = new WebSocket(`${options.url}/controller`);
    next.on('open', () => {
      socket = next;
      lastHeard = Date.now();
      onState('connected');
      send({ type: 'hello', key: options.key, bootId, positionKnown });
    });
    next.on('message', (data) => {
      lastHeard = Date.now();
      const message = JSON.parse(data.toString()) as ToController;
      received.push(message);
      if (received.length > 1000) received.shift();
      handle(message);
    });
    next.on('error', () => {}); // always followed by close
    next.on('close', () => {
      halt();
      socket = null;
      onState('disconnected');
      if (!closed) retry = setTimeout(connect, reconnectMs);
    });
  }

  const timer = setInterval(tick, TICK_MS);
  connect();

  return {
    position: () => ({ ...position }),
    executed,
    received,
    faults,
    disconnect: () => { socket?.terminate(); },
    // The PCA9685 keeps its outputs when only the ESP32 restarts, so the arm stays where it is.
    reboot: () => {
      halt();
      bootId = randomUUID();
      history = new Map();
      positionKnown = true;
      socket?.terminate();
    },
    close: async () => {
      closed = true;
      clearInterval(timer);
      clearTimeout(retry);
      socket?.terminate();
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { PORT = '8080', SERVER_URL = `ws://127.0.0.1:${PORT}`, CONTROLLER_KEY = '' } = process.env;
  const mock = await startMockController({ url: SERVER_URL, key: CONTROLLER_KEY, onState: console.log });
  console.log(`Mock controller for ${SERVER_URL}`);
  console.log('Keys: s silence on/off, d never report done on/off, x disconnect, r restart, q quit');
  const press = (key: string) => {
    if (key === 's') console.log('silent:', mock.faults.silent = !mock.faults.silent);
    if (key === 'd') console.log('ignore done:', mock.faults.ignoreDone = !mock.faults.ignoreDone);
    if (key === 'x') mock.disconnect();
    if (key === 'r') mock.reboot();
    if (key === 'q' || key === '\u0003') process.exit(0);
  };
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  process.stdin.on('data', (data) => [...data.toString()].forEach(press));
}
