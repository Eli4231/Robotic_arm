// Every message that crosses the network. See docs/superpowers/specs/2026-12-26-task-management-design.md.
import { z } from 'zod';
import { JOINTS, type Joint, type Position } from './limits.ts';
import type { RunResult } from './store.ts';
import type { Action } from './task.ts';

export type MachineState =
  | 'OFFLINE' | 'NEEDS_CONFIRM' | 'ENABLING' | 'IDLE' | 'JOGGING' | 'RUNNING' | 'STOPPING' | 'STOPPED' | 'FAULT';
export type Mode = 'MANUAL' | 'TASK';

// Why a request was refused.
export type Code =
  | 'BUSY' | 'NOT_IDLE' | 'NOT_IN_CONTROL' | 'CONTROL_TAKEN' | 'WRONG_MODE' | 'INVALID_TASK' | 'NEEDS_CONFIRM'
  | 'CONFIRM_OUTDATED' | 'STOP_UNCONFIRMED' | 'OFFLINE' | 'LINK_SLOW' | 'NOT_FOUND' | 'VERSION_CONFLICT' | 'LOG_UNAVAILABLE'
  | 'BAD_REQUEST' | 'UNAUTHORIZED' | 'RATE_LIMITED';
// Why the machine stopped by itself.
export type FaultReason =
  | 'CONTROLLER_LOST' | 'NO_ACCEPT' | 'NO_DONE' | 'NO_STOP_ACK' | 'ENABLE_TIMEOUT' | 'CONTROLLER_REJECTED'
  | 'STATE_MISMATCH' | 'LOG_UNAVAILABLE' | 'SERVER_RESTART';

export type ToController =
  | { type: 'enable' }
  | { type: 'execute'; actionId: string; action: Action }
  | { type: 'jog'; joint: Joint; dir: 1 | -1 }
  | { type: 'jogStop' }
  | { type: 'stop'; stopId: string }
  | { type: 'heartbeat'; seq: number };

const id = z.string().min(1).max(100);
const rowId = z.int().min(1);
const joint = z.enum(JOINTS);
const position: z.ZodType<Position> = z.object({
  base: z.number(), shoulder: z.number(), elbow: z.number(),
  wristPitch: z.number(), wristRoll: z.number(), claw: z.number(),
});

export const fromController = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hello'), key: z.string(), bootId: id, positionKnown: z.boolean() }),
  z.object({ type: z.literal('accepted'), actionId: id }),
  z.object({ type: z.literal('done'), actionId: id }),
  z.object({ type: z.literal('rejected'), actionId: id, reason: z.string().max(200) }),
  z.object({ type: z.literal('stopped'), stopId: id }),
  z.object({ type: z.literal('ready') }),
  z.object({ type: z.literal('pong'), seq: z.int() }),
  // actionId is the action being performed. It must be cleared before `done` is sent.
  z.object({ type: z.literal('state'), position, actionId: id.nullable() }),
]);
export type FromController = z.infer<typeof fromController>;

export const login = z.object({
  type: z.literal('login'), requestId: id, username: z.string().min(1).max(60), password: z.string().max(200),
});

const simple = <T extends string>(type: T) => z.object({ type: z.literal(type), requestId: id });
const limit = z.int().min(1).max(500).optional();

export const appRequest = z.discriminatedUnion('type', [
  simple('takeControl'), simple('releaseControl'), simple('acknowledge'), simple('stop'),
  simple('listTasks'),
  // confirmId comes from the snapshot the operator saw when confirming.
  z.object({ type: z.literal('confirm'), requestId: id, confirmId: id }),
  z.object({ type: z.literal('setMode'), requestId: id, mode: z.enum(['MANUAL', 'TASK']) }),
  z.object({ type: z.literal('startTask'), requestId: id, taskId: rowId }),
  z.object({ type: z.literal('deleteTask'), requestId: id, taskId: rowId }),
  z.object({
    type: z.literal('saveTask'), requestId: id, id: rowId.optional(), version: rowId.optional(),
    name: z.string().trim().min(1).max(60), actions: z.unknown(),
  }),
  z.object({ type: z.literal('listRuns'), requestId: id, beforeId: rowId.optional(), limit }),
  z.object({ type: z.literal('getRun'), requestId: id, runId: rowId }),
  z.object({
    type: z.literal('listEvents'), requestId: id, eventType: z.string().optional(), runId: rowId.optional(),
    beforeId: rowId.optional(), limit,
  }),
  // Sent every 100 ms while a button is held; answered only when refused.
  z.object({ type: z.literal('jog'), joint, dir: z.union([z.literal(1), z.literal(-1)]) }),
  z.object({ type: z.literal('jogStop') }),
]);
export type AppRequest = z.infer<typeof appRequest>;

export type Reply = {
  type: 'reply'; requestId: string | null; ok: boolean; code?: Code; detail?: string;
  actionIndex?: number | null; data?: unknown; duplicate?: true;
};

export type Snapshot = {
  type: 'snapshot'; serverTime: string; state: MachineState; mode: Mode; controlledBy: string | null;
  controllerAgeMs: number | null; linkSlow: boolean; positionKnown: boolean; position: Position | null;
  fault: FaultReason | null;
  confirmId: string | null; // set while a confirmation is needed, new for every situation
  run: {
    id: number; taskId: number; taskName: string; actionNumber: number; actionCount: number; action: Action;
  } | null;
  lastRun: { id: number; taskName: string; result: RunResult; reason: string | null } | null;
};
