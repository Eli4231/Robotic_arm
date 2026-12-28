import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';
import type { AppRequest, FromController, Reply, Snapshot, ToController } from '../src/protocol.ts';
import { hashPassword } from '../src/auth.ts';
import type { Store } from '../src/store.ts';

export const KEY = 'test-controller-key-123';
export const PASSWORD = 'correct horse';
const passwordHash = await hashPassword(PASSWORD);

export function addUsers(store: Store, ...names: string[]) {
  for (const name of names) store.addUser(name, passwordHash);
}

export async function until<T>(what: string, check: () => T | undefined | null | false, ms = 5000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = check();
    if (value) return value;
    assert.ok(Date.now() < deadline, `timed out waiting for ${what}`);
    await sleep(5);
  }
}

type Body = AppRequest extends infer T ? (T extends { requestId: string } ? Omit<T, 'requestId'> & { requestId?: string } : T) : never;
let requests = 0;

export class Client {
  readonly messages: any[] = [];
  closeCode: number | null = null;
  readonly socket: WebSocket;

  private constructor(url: string) {
    this.socket = new WebSocket(url);
    this.socket.on('message', (data) => this.messages.push(JSON.parse(data.toString())));
    this.socket.on('close', (code) => { this.closeCode = code; });
    this.socket.on('error', () => {});
  }

  static async open(port: number, path: '/app' | '/controller' = '/app'): Promise<Client> {
    const client = new Client(`ws://127.0.0.1:${port}${path}`);
    await once(client.socket, 'open');
    return client;
  }

  static async login(port: number, username: string): Promise<Client> {
    const client = await Client.open(port);
    const reply = await client.tryLogin(username, PASSWORD);
    assert.ok(reply.ok, reply.code);
    return client;
  }

  raw(message: unknown) { this.socket.send(typeof message === 'string' ? message : JSON.stringify(message)); }
  tell(message: FromController) { this.raw(message); }
  close() { this.socket.terminate(); }
  closed() { return until('close', () => this.closeCode !== null); }

  async tryLogin(username: string, password: string): Promise<Reply> {
    return this.exchange({ type: 'login', username, password });
  }
  async ask(body: Body): Promise<Reply> { return this.exchange(body); }
  async ok(body: Body): Promise<any> {
    const reply = await this.ask(body);
    assert.ok(reply.ok, `${body.type}: ${reply.code} ${reply.detail ?? ''}`);
    return reply.data;
  }

  async confirm() {
    const { confirmId } = await this.see('confirmId', (s) => s.confirmId !== null);
    await this.ok({ type: 'confirm', confirmId: confirmId! });
  }

  get snapshots(): Snapshot[] { return this.messages.filter((m) => m.type === 'snapshot'); }
  get commands(): ToController[] { return this.messages; }
  // The newest state, or the first one that satisfies the condition.
  async see(what: string, check: (snapshot: Snapshot) => boolean, ms?: number): Promise<Snapshot> {
    return until(what, () => { const last = this.snapshots.at(-1); return last && check(last) && last; }, ms);
  }

  private async exchange(body: { type: string; requestId?: string; [key: string]: unknown }): Promise<Reply> {
    const requestId = body.requestId ?? `q${++requests}`;
    const seen = this.messages.length;
    this.raw({ ...body, requestId });
    return until(`reply to ${body.type}`, () =>
      this.messages.slice(seen).find((m) => m.type === 'reply' && m.requestId === requestId));
  }
}
