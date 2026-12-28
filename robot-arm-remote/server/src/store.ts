import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { Action } from './task.ts';

export type Task = { id: number; name: string; actions: unknown; version: number; updatedAt: string };
export type RunResult = 'RUNNING' | 'SUCCEEDED' | 'STOPPED' | 'FAILED';
export type Run = {
  id: number; taskId: number; taskName: string; actions: Action[]; username: string;
  startedAt: string; endedAt: string | null; result: RunResult; reason: string | null; lastAction: number | null;
};
// Without the actions, so that a long list stays small. getRun has them.
export type RunSummary = Omit<Run, 'actions'>;
export type EventInput = {
  type: string; severity?: 'info' | 'warn' | 'error'; username?: string;
  runId?: number; actionId?: string; code?: string; details?: Record<string, unknown>;
};
export type EventRow = EventInput & { id: number; at: string };

type Row = Record<string, any>;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (username TEXT PRIMARY KEY, passwordHash TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, actions TEXT NOT NULL,
    version INTEGER NOT NULL, updatedAt TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, taskId INTEGER NOT NULL, taskName TEXT NOT NULL, actions TEXT NOT NULL,
    username TEXT NOT NULL, startedAt TEXT NOT NULL, endedAt TEXT, result TEXT NOT NULL, reason TEXT, lastAction INTEGER);
  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, type TEXT NOT NULL, severity TEXT NOT NULL,
    username TEXT, runId INTEGER, actionId TEXT, code TEXT, details TEXT);
  CREATE INDEX IF NOT EXISTS eventsByRun ON events (runId);
`;

const now = () => new Date().toISOString();

function parseJson(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const toTask = (row: Row): Task => ({
  id: row.id, name: row.name, actions: parseJson(row.actions), version: row.version, updatedAt: row.updatedAt,
});
const toRun = (row: Row): Run => ({ ...row, actions: parseJson(row.actions) ?? [] }) as Run;
const toEvent = (row: Row): EventRow => {
  const present = Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null));
  if (row.details !== null) present.details = parseJson(row.details);
  return present as EventRow;
};

export class Store {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA busy_timeout = 500'); // another program, such as add-user, may be writing
    this.db.exec('PRAGMA journal_mode = WAL');
    this.db.exec(SCHEMA);
  }

  // Also resets the password of an existing user.
  addUser(username: string, passwordHash: string): void {
    this.run('INSERT INTO users VALUES (?, ?) ON CONFLICT (username) DO UPDATE SET passwordHash = excluded.passwordHash',
      username, passwordHash);
  }

  passwordHash(username: string): string | null {
    return this.get('SELECT passwordHash FROM users WHERE username = ?', username)?.passwordHash ?? null;
  }

  listTasks(): Task[] {
    return this.all('SELECT * FROM tasks ORDER BY id').map(toTask);
  }

  getTask(id: number): Task | null {
    const row = this.get('SELECT * FROM tasks WHERE id = ?', id);
    return row ? toTask(row) : null;
  }

  createTask(name: string, actions: Action[]): Task {
    const id = this.run('INSERT INTO tasks (name, actions, version, updatedAt) VALUES (?, ?, 1, ?)',
      name, JSON.stringify(actions), now()).id;
    return this.getTask(id)!;
  }

  updateTask(id: number, version: number, name: string, actions: Action[]): Task | 'NOT_FOUND' | 'VERSION_CONFLICT' {
    const { changes } = this.run(
      'UPDATE tasks SET name = ?, actions = ?, version = version + 1, updatedAt = ? WHERE id = ? AND version = ?',
      name, JSON.stringify(actions), now(), id, version);
    const task = this.getTask(id);
    if (!task) return 'NOT_FOUND';
    return changes ? task : 'VERSION_CONFLICT';
  }

  deleteTask(id: number): boolean {
    return this.run('DELETE FROM tasks WHERE id = ?', id).changes > 0;
  }

  startRun(task: { id: number; name: string; actions: Action[] }, username: string): number {
    return this.transaction(() => {
      const runId = this.run(
        "INSERT INTO runs (taskId, taskName, actions, username, startedAt, result) VALUES (?, ?, ?, ?, ?, 'RUNNING')",
        task.id, task.name, JSON.stringify(task.actions), username, now()).id;
      this.addEvent({ type: 'RUN_STARTED', username, runId, details: { taskId: task.id, taskName: task.name } });
      return runId;
    });
  }

  finishRun(id: number, result: Exclude<RunResult, 'RUNNING'>, reason: string | null, lastAction: number): void {
    this.run('UPDATE runs SET endedAt = ?, result = ?, reason = ?, lastAction = ? WHERE id = ?',
      now(), result, reason, lastAction, id);
  }

  // Runs left open by a server that went down. They are never continued.
  closeOpenRuns(): number {
    return this.transaction(() => {
      const open = this.all("SELECT id FROM runs WHERE result = 'RUNNING'");
      for (const { id } of open) {
        this.run("UPDATE runs SET endedAt = ?, result = 'FAILED', reason = 'SERVER_RESTART' WHERE id = ?", now(), id);
        this.addEvent({ type: 'RUN_FAILED', severity: 'error', runId: id, code: 'SERVER_RESTART' });
      }
      return open.length;
    });
  }

  listRuns(limit: number, beforeId = Number.MAX_SAFE_INTEGER): RunSummary[] {
    return this.all(
      `SELECT id, taskId, taskName, username, startedAt, endedAt, result, reason, lastAction
       FROM runs WHERE id < ? ORDER BY id DESC LIMIT ?`, beforeId, limit) as RunSummary[];
  }

  getRun(id: number): Run | null {
    const row = this.get('SELECT * FROM runs WHERE id = ?', id);
    return row ? toRun(row) : null;
  }

  addEvent(event: EventInput): void {
    this.run(
      'INSERT INTO events (at, type, severity, username, runId, actionId, code, details) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      now(), event.type, event.severity ?? 'info', event.username ?? null, event.runId ?? null, event.actionId ?? null,
      event.code ?? null, event.details ? JSON.stringify(event.details) : null);
  }

  listEvents(filter: { type?: string; runId?: number; beforeId?: number; limit: number }): EventRow[] {
    const conditions: string[] = [];
    const values: SQLInputValue[] = [];
    const add = (condition: string, value: SQLInputValue | undefined) => {
      if (value === undefined) return;
      conditions.push(condition);
      values.push(value);
    };
    add('type = ?', filter.type);
    add('runId = ?', filter.runId);
    add('id < ?', filter.beforeId);
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    return this.all(`SELECT * FROM events ${where} ORDER BY id DESC LIMIT ?`, ...values, filter.limit).map(toEvent);
  }

  close(): void {
    this.db.close();
  }

  private run(sql: string, ...values: SQLInputValue[]): { id: number; changes: number } {
    const result = this.db.prepare(sql).run(...values);
    return { id: Number(result.lastInsertRowid), changes: Number(result.changes) };
  }

  private get(sql: string, ...values: SQLInputValue[]): Row | undefined {
    return this.db.prepare(sql).get(...values) as Row | undefined;
  }

  private all(sql: string, ...values: SQLInputValue[]): Row[] {
    return this.db.prepare(sql).all(...values) as Row[];
  }

  private transaction<T>(work: () => T): T {
    this.db.exec('BEGIN');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}
