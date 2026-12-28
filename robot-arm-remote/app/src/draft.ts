import { JOINT_LIMITS } from './joints';
import { Action, JointName, Position, Task } from './server/protocol';

export const MAX_ACTIONS = 50;
export const MAX_NAME = 60;

// A task being edited. Nothing here reaches the server before it is saved.
export type Draft = {
  id?: number;
  version?: number; // the version that was opened, so a newer one is never overwritten
  name: string;
  actions: Action[];
  target: number | null; // the action being taught again; null adds a new one
  original: string; // the content that was opened, to know whether anything changed
  attempt?: { content: string; requestId: string }; // a save that got no answer
};

const content = ({ name, actions }: Pick<Draft, 'name' | 'actions'>) => JSON.stringify({ name, actions });

export function newDraft(task?: Task): Draft {
  const name = task?.name ?? '';
  const actions = task?.actions ?? [];
  return { id: task?.id, version: task?.version, name, actions, target: null, original: content({ name, actions }) };
}

export const isChanged = (draft: Draft): boolean => content(draft) !== draft.original;

export function addAction(draft: Draft, action: Action): Draft {
  return draft.actions.length < MAX_ACTIONS ? { ...draft, actions: [...draft.actions, action] } : draft;
}

export function changeAction(draft: Draft, index: number, action: Action): Draft {
  return { ...draft, actions: draft.actions.map((old, i) => (i === index ? action : old)) };
}

export function removeAction(draft: Draft, index: number): Draft {
  return { ...draft, target: null, actions: draft.actions.filter((_, i) => i !== index) };
}

export function moveAction(draft: Draft, index: number, by: 1 | -1): Draft {
  const other = index + by;
  if (other < 0 || other >= draft.actions.length) return draft;
  const actions = [...draft.actions];
  [actions[index], actions[other]] = [actions[other], actions[index]];
  return { ...draft, target: null, actions };
}

function inRange(joint: JointName, value: number): number {
  const [min, max] = JOINT_LIMITS[joint];
  return Math.min(max, Math.max(min, Math.round(value)));
}

function nextPointName(actions: Action[]): string {
  const used = actions.map((action) => (action.type === 'move' ? Number(/^נקודה (\d+)$/.exec(action.name)?.[1] ?? 0) : 0));
  return `נקודה ${Math.max(0, ...used) + 1}`;
}

export function teachPoint(draft: Draft, position: Position): Draft {
  const taught = {
    base: inRange('base', position.base),
    shoulder: inRange('shoulder', position.shoulder),
    elbow: inRange('elbow', position.elbow),
    wristPitch: inRange('wristPitch', position.wristPitch),
    wristRoll: inRange('wristRoll', position.wristRoll),
  };
  const old = draft.target === null ? undefined : draft.actions[draft.target];
  if (draft.target !== null && old?.type === 'move') {
    return { ...changeAction(draft, draft.target, { ...old, position: taught }), target: null };
  }
  return addAction(draft, { type: 'move', name: nextPointName(draft.actions), position: taught });
}

// The real width and not a full close, so the servo doesn't keep pressing on what it holds.
export function teachClaw(draft: Draft, position: Position): Draft {
  const action: Action = { type: 'claw', op: 'close', width: inRange('claw', position.claw) };
  if (draft.target !== null && draft.actions[draft.target]?.type === 'claw') {
    return { ...changeAction(draft, draft.target, action), target: null };
  }
  return addAction(draft, action);
}

// What must be fixed before saving. The server checks everything again.
export function draftProblem({ name, actions }: Draft): string | null {
  if (!name.trim()) return 'חסר שם למשימה';
  if (actions.length === 0) return 'המשימה ריקה';
  for (const [index, action] of actions.entries()) {
    if (action.type === 'move' && !action.name.trim()) return `פעולה ${index + 1}: חסר שם לנקודה`;
    if (action.type === 'wait' && !(action.ms >= 100 && action.ms <= 60_000)) {
      return `פעולה ${index + 1}: המתנה צריכה להיות בין 0.1 ל-60 שניות`;
    }
  }
  return null;
}
