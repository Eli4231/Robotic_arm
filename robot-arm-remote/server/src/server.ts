import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import { LoginLimiter, sameSecret, verifyPassword } from './auth.ts';
import { Machine, TIMINGS, type Timings } from './machine.ts';
import { appRequest, fromController, login, type Reply } from './protocol.ts';
import type { Store } from './store.ts';

const MAX_MESSAGE_BYTES = 64 * 1024;
const LOGIN_MS = 10_000;
const PING_MS = 1000;
const APP_SILENCE_MS = 3000;
const SESSION_REPLACED = 4001; // the app must not reconnect by itself after this

type Options = {
  host: string; port: number; controllerKey: string; store: Store; timings?: Partial<Timings>;
};

function parse(data: { toString(): string }): unknown {
  try {
    return JSON.parse(data.toString());
  } catch {
    return undefined;
  }
}

function requestIdOf(message: unknown): string | null {
  const id = (message as { requestId?: unknown } | null | undefined)?.requestId;
  return typeof id === 'string' ? id.slice(0, 100) : null;
}

// Behind the local proxy (Caddy) every connection comes from this computer, and the proxy adds the real address.
function addressOf(request: IncomingMessage): string {
  const direct = request.socket.remoteAddress ?? 'unknown';
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(direct)) return direct;
  return request.headers['x-forwarded-for']?.toString().split(',').at(-1)?.trim() || direct;
}

export async function startServer(options: Options): Promise<{ port: number; close(): Promise<void> }> {
  const { store, controllerKey } = options;
  const sessions = new Map<string, WebSocket>(); // one connection for each logged-in operator
  const limiter = new LoginLimiter();
  let closing = false;

  const broadcast = (message: unknown) => {
    const text = JSON.stringify(message);
    for (const socket of sessions.values()) socket.send(text);
  };

  const machine = new Machine({ store, timings: options.timings, onChange: broadcast });

  function serveApp(socket: WebSocket, ip: string): void {
    let username: string | null = null;
    let checking = false;
    let lastHeard = Date.now();

    const reply = (message: Omit<Reply, 'type'>) => socket.send(JSON.stringify({ type: 'reply', ...message }));
    const deny = (requestId: string | null, code: 'UNAUTHORIZED' | 'RATE_LIMITED') => {
      machine.rejected(undefined, 'login', { code, detail: ip });
      reply({ requestId, ok: false, code });
      socket.close();
    };
    const loginTimer = setTimeout(() => socket.terminate(), LOGIN_MS);
    const pingTimer = setInterval(() => {
      if (Date.now() - lastHeard > APP_SILENCE_MS) socket.terminate();
      else socket.ping();
    }, PING_MS);

    async function enter(message: unknown): Promise<void> {
      const parsed = login.safeParse(message);
      if (!parsed.success) return deny(requestIdOf(message), 'UNAUTHORIZED');
      const { requestId, password } = parsed.data;
      if (!limiter.allowed(ip)) return deny(requestId, 'RATE_LIMITED');
      limiter.failed(ip); // counted before the slow check, so parallel guesses do not slip through
      checking = true;
      const valid = await verifyPassword(password, store.passwordHash(parsed.data.username));
      checking = false;
      if (closing || socket.readyState !== socket.OPEN) return;
      if (!valid) return deny(requestId, 'UNAUTHORIZED');

      limiter.succeeded(ip);
      clearTimeout(loginTimer);
      username = parsed.data.username;
      const previous = sessions.get(username);
      reply({ requestId, ok: true, data: { username } });
      sessions.set(username, socket);
      previous?.close(SESSION_REPLACED, 'SESSION_REPLACED');
      machine.operatorConnected(username); // also sends the first snapshot
    }

    socket.on('message', (data) => {
      lastHeard = Date.now();
      // Nothing is accepted between login and its reply: the app must wait for it.
      if (closing || checking || socket.readyState !== socket.OPEN) return;
      const message = parse(data);
      if (username === null) {
        enter(message).catch((error) => {
          console.error('Login failed:', error);
          socket.terminate();
        });
        return;
      }
      if (sessions.get(username) !== socket) return;
      const request = appRequest.safeParse(message);
      if (!request.success) {
        machine.rejected(username, 'unknown', { code: 'BAD_REQUEST' });
        reply({ requestId: requestIdOf(message), ok: false, code: 'BAD_REQUEST' });
        return;
      }
      const answer = machine.request(username, request.data);
      if (answer.requestId !== null || !answer.ok) socket.send(JSON.stringify(answer));
    });
    socket.on('pong', () => { lastHeard = Date.now(); });
    socket.on('close', () => {
      clearTimeout(loginTimer);
      clearInterval(pingTimer);
      if (closing || username === null || sessions.get(username) !== socket) return;
      sessions.delete(username);
      machine.operatorDisconnected(username);
    });
  }

  let controller: WebSocket | null = null;

  function serveController(socket: WebSocket, ip: string): void {
    let known = false;
    const loginTimer = setTimeout(() => socket.terminate(), LOGIN_MS);

    socket.on('message', (data) => {
      if (closing || socket.readyState !== socket.OPEN) return;
      const message = fromController.safeParse(parse(data));
      if (!known) {
        if (!message.success || message.data.type !== 'hello' || !sameSecret(message.data.key, controllerKey)) {
          machine.rejected(undefined, 'hello', { code: 'UNAUTHORIZED', detail: ip });
          socket.close();
          return;
        }
        known = true;
        clearTimeout(loginTimer);
        controller = socket;
        machine.controllerConnected({
          send: (command) => socket.send(JSON.stringify(command)),
          close: () => socket.terminate(),
        }, message.data);
        return;
      }
      if (controller !== socket) return;
      if (message.success) machine.controllerMessage(message.data);
      else machine.rejected(undefined, 'controller', { code: 'BAD_REQUEST' });
    });
    socket.on('close', () => {
      clearTimeout(loginTimer);
      if (closing || controller !== socket) return;
      controller = null;
      machine.controllerDisconnected();
    });
  }

  const http = createServer((_, response) => { response.writeHead(404).end(); });
  const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  http.on('upgrade', (request, stream, head) => {
    const serve = { '/app': serveApp, '/controller': serveController }[request.url ?? ''];
    if (!serve) {
      stream.destroy();
      return;
    }
    sockets.handleUpgrade(request, stream, head, (socket) => {
      socket.on('error', () => {}); // always followed by close, which is handled
      serve(socket, addressOf(request));
    });
  });

  const snapshotTimer = setInterval(
    () => broadcast(machine.snapshot()), options.timings?.snapshotMs ?? TIMINGS.snapshotMs);

  const close = async () => {
    closing = true;
    clearInterval(snapshotTimer);
    machine.close();
    for (const socket of sockets.clients) socket.terminate();
    await new Promise((done) => http.close(done));
  };

  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(options.port, options.host, () => {
      // Only once the port is ours: otherwise another server may be in the middle of these runs.
      store.closeOpenRuns();
      store.addEvent({ type: 'SERVER_STARTED' });
      resolve();
    });
  }).catch(async (error) => {
    await close();
    throw error;
  });
  return { port: (http.address() as AddressInfo).port, close };
}
