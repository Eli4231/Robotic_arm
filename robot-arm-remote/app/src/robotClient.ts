import { Command, parseServerMessage, RobotState } from './protocol';

export type Status = 'connected' | 'connecting' | 'disconnected' | 'busy';
export type Snapshot = { status: Status; state: RobotState | null };
export type SocketLike = Pick<
  WebSocket,
  'send' | 'close' | 'readyState' | 'onopen' | 'onmessage' | 'onclose' | 'onerror'
>;

const PING_MS = 1000;
const STALE_MS = 1000; // connected: no state for this long means the link is dead
const ATTEMPT_MS = 3000; // connecting: how long to wait for the first state
const RETRY_MS = 2000;

// Keeps one connection to the robot alive, retrying until disconnect() is called.
export class RobotClient {
  private url: string | null = null;
  private socket: SocketLike | null = null;
  private snapshot: Snapshot = { status: 'disconnected', state: null };
  private listeners = new Set<() => void>();
  private gotBusy = false;
  private watchdog?: ReturnType<typeof setTimeout>;
  private retry?: ReturnType<typeof setTimeout>;
  private ping?: ReturnType<typeof setInterval>;

  constructor(private createSocket: (url: string) => SocketLike = (url) => new WebSocket(url)) {}

  connect(url: string): void {
    this.disconnect();
    this.url = url;
    this.open();
  }

  disconnect(): void {
    this.url = null;
    clearTimeout(this.retry);
    this.drop();
    this.update('disconnected', null);
  }

  send(command: Command): boolean {
    if (this.snapshot.status !== 'connected' || !this.socket) return false;
    this.socket.send(JSON.stringify(command));
    return true;
  }

  getSnapshot(): Snapshot {
    return this.snapshot;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private open() {
    if (!this.url) return;
    this.gotBusy = false;
    // "busy" stays on screen during the retries, so the message doesn't flicker.
    this.update(this.snapshot.status === 'busy' ? 'busy' : 'connecting', null);
    let socket: SocketLike;
    try {
      socket = this.createSocket(this.url);
    } catch {
      this.fail();
      return;
    }
    this.socket = socket;
    socket.onmessage = (event) => {
      if (socket === this.socket) this.receive(String(event.data));
    };
    socket.onclose = socket.onerror = () => {
      if (socket === this.socket) this.fail();
    };
    this.watchdog = setTimeout(() => this.fail(), ATTEMPT_MS);
  }

  private receive(raw: string) {
    const message = parseServerMessage(raw);
    if (!message) return;
    if (message.type === 'busy') {
      this.gotBusy = true;
      this.update('busy', null);
      return;
    }
    clearTimeout(this.watchdog);
    this.watchdog = setTimeout(() => this.fail(), STALE_MS);
    this.ping ??= setInterval(() => this.send({ cmd: 'ping' }), PING_MS);
    this.update('connected', message);
  }

  private fail() {
    this.drop();
    this.update(this.gotBusy ? 'busy' : 'disconnected', null);
    clearTimeout(this.retry);
    this.retry = setTimeout(() => this.open(), RETRY_MS);
  }

  // Forgets the current socket; its late events are ignored because it is no longer this.socket.
  private drop() {
    clearTimeout(this.watchdog);
    clearInterval(this.ping);
    this.ping = undefined;
    const socket = this.socket;
    this.socket = null;
    socket?.close();
  }

  private update(status: Status, state: RobotState | null) {
    const old = this.snapshot;
    if (old.status === status && JSON.stringify(old.state) === JSON.stringify(state)) return;
    this.snapshot = { status, state };
    this.listeners.forEach((listener) => listener());
  }
}
