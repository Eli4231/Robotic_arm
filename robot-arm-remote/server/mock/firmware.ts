// Connects the real arm logic, compiled for this computer (firmware/sim), to the server in place of the ESP32.
// Same interface as the mock controller, so the acceptance tests can run against either.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { WebSocket } from 'ws';
import { HOME, JOINTS, type Position } from '../src/limits.ts';
import type { FromController, ToController } from '../src/protocol.ts';
import type { startMockController } from './controller.ts';

const STEPS_PER_SEC = 50;

type Start = typeof startMockController;

export const startFirmwareController = (program: string): Start => async (options) => {
  const { speedUsPerSec = 200, reconnectMs = 2000, positionKnown = true, onState = () => {} } = options;
  const sim = spawn(program, [options.key, String(speedUsPerSec / STEPS_PER_SEC), positionKnown ? '1' : '0'],
    { stdio: ['pipe', 'pipe', 'inherit'] });
  const executed: string[] = [];
  const received: ToController[] = [];
  const faults = { ignoreDone: false, silent: false, dropAccepted: 0, delayMs: 0 };
  let position: Position = { ...HOME };
  let socket: WebSocket | null = null;
  let retry: NodeJS.Timeout | undefined;
  let closed = false;

  const tell = (line: string) => { if (!closed) sim.stdin.write(`${line}\n`); };

  function transmit(text: string): void {
    const { type } = JSON.parse(text) as FromController;
    if (faults.silent || (type === 'done' && faults.ignoreDone)) return;
    if (type === 'accepted' && faults.dropAccepted > 0) {
      faults.dropAccepted--;
      return;
    }
    const target = socket;
    const send = () => { if (target?.readyState === WebSocket.OPEN) target.send(text); };
    if (faults.delayMs > 0) setTimeout(send, faults.delayMs);
    else send();
  }

  createInterface({ input: sim.stdout }).on('line', (line) => {
    const text = line.slice(2).trim();
    if (line[0] === 'S') transmit(text);
    if (line[0] === 'E') executed.push(text);
    if (line[0] === 'X') socket?.terminate();
    if (line[0] === 'P') {
      const values = text.split(' ').map(Number);
      position = Object.fromEntries(JOINTS.map((joint, i) => [joint, values[i]])) as Position;
    }
  });

  function connect(): void {
    if (closed) return;
    if (faults.silent) {
      retry = setTimeout(connect, reconnectMs);
      return;
    }
    const next = new WebSocket(`${options.url}/controller`);
    next.on('open', () => {
      socket = next;
      onState('connected');
      tell('C');
    });
    next.on('message', (data) => {
      received.push(JSON.parse(data.toString()));
      tell(`M ${data.toString()}`);
    });
    next.on('error', () => {}); // always followed by close
    next.on('close', () => {
      if (socket === next) {
        socket = null;
        onState('disconnected');
        tell('D');
      }
      if (!closed) retry = setTimeout(connect, reconnectMs);
    });
  }
  connect();

  return {
    position: () => ({ ...position }),
    executed,
    received,
    faults,
    disconnect: () => { socket?.terminate(); },
    reboot: () => {
      tell('B');
      socket?.terminate();
    },
    close: async () => {
      closed = true;
      clearTimeout(retry);
      socket?.terminate();
      const ended = new Promise((done) => sim.once('exit', done));
      sim.stdin.end();
      await ended;
    },
  };
};
