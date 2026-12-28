import { z } from 'zod';
import { CLAW_OPEN, LIMITS, type ArmJoint, type Joint, type Position } from './limits.ts';

const SPEED_US_PER_SEC = 200;
const MAX_ACTIONS = 50;

const within = (joint: Joint) => z.int().min(LIMITS[joint][0]).max(LIMITS[joint][1]);

const actionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('move'),
    name: z.string().trim().min(1).max(60),
    position: z.object({
      base: within('base'),
      shoulder: within('shoulder'),
      elbow: within('elbow'),
      wristPitch: within('wristPitch'),
      wristRoll: within('wristRoll'),
    }),
  }),
  z.discriminatedUnion('op', [
    z.object({ type: z.literal('claw'), op: z.literal('open') }),
    z.object({ type: z.literal('claw'), op: z.literal('close'), width: within('claw') }),
  ]),
  z.object({ type: z.literal('wait'), ms: z.int().min(100).max(60_000) }),
]);

export type Action = z.infer<typeof actionSchema>;
// actionIndex counts from 1; null means the list itself is wrong.
export type TaskCheck = { ok: true; actions: Action[] } | { ok: false; actionIndex: number | null; detail: string };

export function checkActions(raw: unknown): TaskCheck {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_ACTIONS) {
    return { ok: false, actionIndex: null, detail: `a task needs 1 to ${MAX_ACTIONS} actions` };
  }
  const actions: Action[] = [];
  for (const [index, item] of raw.entries()) {
    const parsed = actionSchema.safeParse(item);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return { ok: false, actionIndex: index + 1, detail: `${issue.path.join('.')}: ${issue.message}` };
    }
    actions.push(parsed.data);
  }
  return { ok: true, actions };
}

// How long the controller should need, starting from the given position. All joints move together.
export function expectedMs(action: Action, from: Position): number {
  if (action.type === 'wait') return action.ms;
  const distance = action.type === 'claw'
    ? Math.abs((action.op === 'open' ? CLAW_OPEN : action.width) - from.claw)
    : Math.max(...Object.entries(action.position).map(([joint, target]) => Math.abs(target - from[joint as ArmJoint])));
  return (distance / SPEED_US_PER_SEC) * 1000;
}
