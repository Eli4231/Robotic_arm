import type { Code, JogMessage, Machine, Reply, Request } from './protocol';

export type Status = 'connected' | 'connecting' | 'disconnected';
// Why the client gave up. Only the operator can start it again.
export type Problem = 'UNAUTHORIZED' | 'RATE_LIMITED' | 'SESSION_REPLACED';
// machine is the last one received. It is old whenever status is not 'connected'.
export type View = { status: Status; machine: Machine | null; problem: Problem | null };
export type Login = { url: string; username: string; password: string };
export type SocketLike = Pick<WebSocket, 'send' | 'close' | 'onopen' | 'onmessage' | 'onclose' | 'onerror'>;

const STALE_MS = 2000; // the server sends at least every 500 ms
const ATTEMPT_MS = 5000; // connecting and logging in, over the internet
const RETRY_MS = 2000;
const ANSWER_MS = 5000;
const SESSION_REPLACED = 4001;
const NO_ANSWER: Reply = { ok: false, code: 'NO_ANSWER' };

// Unique over restarts of the app too: the server answers a repeated id with the old reply.
const session = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
let counter = 0;
export const newId = () => `${session}-${++counter}`;

// Also run by server/test/app.test.ts directly in Node, which only removes the types: no `import`
// of values here and no TypeScript syntax that needs compiling.
// Keeps one logged-in connection to the task server, retrying until disconnect() is called.
export class ServerClient {
  onJogRefused?: (code: Code) => void;
  private login: Login | null = null; // in memory only, never stored
  private loginId: string | null = null;
  private socket: SocketLike | null = null;
  private view: View = { status: 'disconnected', machine: null, problem: null };
  private listeners = new Set<() => void>();
  private waiting = new Map<string, (reply: Reply) => void>();
  private watchdog?: ReturnType<typeof setTimeout>;
  private retry?: ReturnType<typeof setTimeout>;

  private createSocket: (url: string) => SocketLike;

  constructor(createSocket: (url: string) => SocketLike = (url) => new WebSocket(url)) {
    this.createSocket = createSocket;
  }

  connect(login: Login): void {
    this.disconnect();
    this.login = login;
    this.open();
  }

  disconnect(): void {
    this.login = null;
    clearTimeout(this.retry);
    this.drop();
    this.update({ status: 'disconnected', machine: null, problem: null });
  }

  // Never repeated by itself: an action that got no answer may have been carried out, and the
  // next snapshot shows whether it was. A caller that does repeat it must pass the same requestId.
  request(message: Request, requestId = newId()): Promise<Reply> {
    const socket = this.socket;
    if (this.view.status !== 'connected' || !socket) return Promise.resolve(NO_ANSWER);
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.answer(requestId, NO_ANSWER), ANSWER_MS);
      this.waiting.set(requestId, (reply) => {
        clearTimeout(timer);
        resolve(reply);
      });
      socket.send(JSON.stringify({ ...message, requestId }));
    });
  }

  jog(message: JogMessage): void {
    if (this.view.status === 'connected') this.socket?.send(JSON.stringify(message));
  }

  getSnapshot(): View {
    return this.view;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private open() {
    const login = this.login;
    if (!login) return;
    this.update({ ...this.view, status: 'connecting' });
    let socket: SocketLike;
    try {
      socket = this.createSocket(login.url);
    } catch {
      this.fail();
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      if (socket !== this.socket) return;
      this.loginId = newId();
      const { username, password } = login;
      socket.send(JSON.stringify({ type: 'login', requestId: this.loginId, username, password }));
    };
    socket.onmessage = (event) => {
      if (socket === this.socket) this.receive(String(event.data));
    };
    socket.onclose = (event) => {
      if (socket !== this.socket) return;
      if (event?.code === SESSION_REPLACED) this.giveUp('SESSION_REPLACED');
      else this.fail();
    };
    socket.onerror = () => {
      if (socket === this.socket) this.fail();
    };
    this.watchdog = setTimeout(() => this.fail(), ATTEMPT_MS);
  }

  private receive(raw: string) {
    let message: any;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (message?.type === 'snapshot') {
      clearTimeout(this.watchdog);
      this.watchdog = setTimeout(() => this.fail(), STALE_MS);
      this.update({ status: 'connected', machine: message, problem: null });
    } else if (message?.type === 'reply') {
      const { type, requestId, ...reply } = message;
      if (requestId === this.loginId && requestId) this.loginAnswered(reply);
      else if (requestId) this.answer(requestId, reply);
      else if (!reply.ok && reply.code) this.onJogRefused?.(reply.code);
    }
  }

  private loginAnswered(reply: Reply) {
    if (reply.ok) return; // connected once the first snapshot arrives
    if (reply.code === 'UNAUTHORIZED' || reply.code === 'RATE_LIMITED') this.giveUp(reply.code);
    else this.fail();
  }

  private answer(requestId: string, reply: Reply) {
    const resolve = this.waiting.get(requestId);
    this.waiting.delete(requestId);
    resolve?.(reply);
  }

  private fail() {
    this.drop();
    this.update({ ...this.view, status: 'disconnected' });
    clearTimeout(this.retry);
    this.retry = setTimeout(() => this.open(), RETRY_MS);
  }

  private giveUp(problem: Problem) {
    this.login = null;
    this.drop();
    this.update({ ...this.view, status: 'disconnected', problem });
  }

  // Forgets the current socket; its late events are ignored because it is no longer this.socket.
  private drop() {
    clearTimeout(this.watchdog);
    const socket = this.socket;
    this.socket = null;
    this.loginId = null;
    socket?.close();
    for (const id of [...this.waiting.keys()]) this.answer(id, NO_ANSWER);
  }

  private update(view: View) {
    this.view = view;
    this.listeners.forEach((listener) => listener());
  }
}
