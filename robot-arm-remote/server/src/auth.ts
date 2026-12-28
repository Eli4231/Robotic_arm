import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify<string, Buffer, number, Buffer>(scrypt);
const KEY_BYTES = 32;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await derive(password, salt, KEY_BYTES)).toString('hex')}`;
}

const NO_USER = await hashPassword(randomBytes(16).toString('hex'));

// A missing user costs the same time as a wrong password, so names cannot be guessed by timing.
export async function verifyPassword(password: string, hash: string | null): Promise<boolean> {
  const [salt, key] = (hash ?? NO_USER).split(':').map((part) => Buffer.from(part, 'hex'));
  const matches = timingSafeEqual(await derive(password, salt, KEY_BYTES), key);
  return matches && hash !== null;
}

export function sameSecret(a: string, b: string): boolean {
  const digest = (text: string) => createHash('sha256').update(text).digest();
  return timingSafeEqual(digest(a), digest(b));
}

const MAX_FAILURES = 5;
const WINDOW_MS = 60_000;

// Five failures within a minute block an address for a minute.
export class LoginLimiter {
  private readonly failures = new Map<string, { count: number; until: number }>();

  allowed(ip: string): boolean {
    const entry = this.failures.get(ip);
    if (entry && Date.now() >= entry.until) this.failures.delete(ip);
    return (this.failures.get(ip)?.count ?? 0) < MAX_FAILURES;
  }

  failed(ip: string): void {
    const now = Date.now();
    for (const [key, { until }] of this.failures) if (now >= until) this.failures.delete(key);
    const count = (this.failures.get(ip)?.count ?? 0) + 1;
    this.failures.set(ip, { count, until: now + WINDOW_MS });
  }

  succeeded(ip: string): void {
    this.failures.delete(ip);
  }
}
