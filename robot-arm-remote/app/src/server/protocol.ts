// Messages exchanged with the task server. Must match server/src/protocol.ts.
export type JointName = 'base' | 'shoulder' | 'elbow' | 'wristPitch' | 'wristRoll' | 'claw';
export type Position = Record<JointName, number>;
export type Dir = 1 | -1;
export type Mode = 'MANUAL' | 'TASK';
export type MachineState =
  | 'OFFLINE' | 'NEEDS_CONFIRM' | 'ENABLING' | 'IDLE' | 'JOGGING' | 'RUNNING' | 'STOPPING' | 'STOPPED' | 'FAULT';

export type Action =
  | { type: 'move'; name: string; position: Omit<Position, 'claw'> }
  | { type: 'claw'; op: 'open' }
  | { type: 'claw'; op: 'close'; width: number }
  | { type: 'wait'; ms: number };

export type Code =
  | 'BUSY' | 'NOT_IDLE' | 'NOT_IN_CONTROL' | 'CONTROL_TAKEN' | 'WRONG_MODE' | 'INVALID_TASK' | 'NEEDS_CONFIRM'
  | 'CONFIRM_OUTDATED' | 'STOP_UNCONFIRMED' | 'OFFLINE' | 'LINK_SLOW' | 'NOT_FOUND' | 'VERSION_CONFLICT'
  | 'LOG_UNAVAILABLE' | 'BAD_REQUEST' | 'UNAUTHORIZED' | 'RATE_LIMITED';
export type FaultReason =
  | 'CONTROLLER_LOST' | 'NO_ACCEPT' | 'NO_DONE' | 'NO_STOP_ACK' | 'ENABLE_TIMEOUT' | 'CONTROLLER_REJECTED'
  | 'STATE_MISMATCH' | 'LOG_UNAVAILABLE' | 'SERVER_RESTART';
export type RunResult = 'RUNNING' | 'SUCCEEDED' | 'STOPPED' | 'FAILED';

export type Machine = {
  type: 'snapshot';
  serverTime: string;
  state: MachineState;
  mode: Mode;
  controlledBy: string | null;
  controllerAgeMs: number | null;
  linkSlow: boolean;
  positionKnown: boolean;
  position: Position | null;
  fault: FaultReason | null;
  confirmId: string | null;
  run: { id: number; taskId: number; taskName: string; actionNumber: number; actionCount: number; action: Action } | null;
  lastRun: { id: number; taskName: string; result: RunResult; reason: string | null } | null;
};

export type Task = { id: number; name: string; actions: Action[] | null; version: number; updatedAt: string };
export type RunSummary = {
  id: number; taskId: number; taskName: string; username: string; startedAt: string; endedAt: string | null;
  result: RunResult; reason: string | null; lastAction: number | null;
};
export type Run = RunSummary & { actions: Action[] };
export type EventRow = {
  id: number; at: string; type: string; severity: 'info' | 'warn' | 'error'; username?: string; runId?: number;
  actionId?: string; code?: string; details?: Record<string, unknown>;
};

export type JogMessage = { type: 'jog'; joint: JointName; dir: Dir } | { type: 'jogStop' };
export type Request =
  | { type: 'takeControl' | 'releaseControl' | 'acknowledge' | 'stop' | 'listTasks' }
  | { type: 'confirm'; confirmId: string }
  | { type: 'setMode'; mode: Mode }
  | { type: 'startTask' | 'deleteTask'; taskId: number }
  | { type: 'saveTask'; id?: number; version?: number; name: string; actions: Action[] }
  | { type: 'listRuns'; beforeId?: number; limit?: number }
  | { type: 'getRun'; runId: number }
  | { type: 'listEvents'; eventType?: string; runId?: number; beforeId?: number; limit?: number };

// NO_ANSWER is the app's own: the request may or may not have reached the server.
export type Reply = {
  ok: boolean; code?: Code | 'NO_ANSWER'; detail?: string; actionIndex?: number | null; data?: any; duplicate?: true;
};
