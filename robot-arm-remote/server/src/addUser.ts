// npm run add-user -- <name>    creates an operator, or changes the password of an existing one
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { hashPassword } from './auth.ts';
import { Store } from './store.ts';

const username = process.argv[2]?.trim();
if (!username || username.length > 60) {
  console.error('Usage: npm run add-user -- <name>');
  process.exit(1);
}

process.stdout.write(`Password for ${username} (hidden, at least 8 characters): `);
const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
const input = createInterface({ input: process.stdin, output: silent, terminal: process.stdin.isTTY });
const password = await input.question('');
input.close();
console.log();

if (password.length < 8 || password.length > 200) {
  console.error('The password must have 8 to 200 characters. Nothing was saved.');
  process.exit(1);
}
const path = process.env.DB_PATH ?? 'data/robot.db';
mkdirSync(dirname(path), { recursive: true });
const store = new Store(path);
store.addUser(username, await hashPassword(password));
store.close();
console.log(`Saved ${username}.`);
