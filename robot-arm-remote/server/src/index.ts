import { mkdirSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { dirname } from 'node:path';
import { startServer } from './server.ts';
import { Store } from './store.ts';

const { HOST = '127.0.0.1', PORT = '8080', DB_PATH = 'data/robot.db', CONTROLLER_KEY = '' } = process.env;

if (CONTROLLER_KEY.length < 16) {
  console.error('CONTROLLER_KEY in .env must have at least 16 characters. See .env.example.');
  process.exit(1);
}

mkdirSync(dirname(DB_PATH), { recursive: true });
const store = new Store(DB_PATH);
const server = await startServer({ host: HOST, port: Number(PORT), controllerKey: CONTROLLER_KEY, store });
console.log(`Server on ws://${HOST}:${server.port} (apps: /app, controller: /controller)`);
const addresses = Object.values(networkInterfaces()).flat()
  .filter((i) => i?.family === 'IPv4' && !i.internal).map((i) => i!.address);
if (HOST === '0.0.0.0') console.log(`Enter one of these in the app: ${addresses.join(', ')}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await server.close();
    store.close();
    process.exit(0);
  });
}
