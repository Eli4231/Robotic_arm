import { addAction, changeAction, draftProblem, moveAction, newDraft, removeAction, teachPoint, teachClaw } from '../src/draft';
import { MACHINE, TASK } from '../test-utils/app';
import { Position } from '../src/server/protocol';

const position = MACHINE.position!;
const ARM = { base: 1500, shoulder: 1500, elbow: 1500, wristPitch: 700, wristRoll: 1500 };

test('points are taught from where the arm is, without the claw', () => {
  let draft = teachPoint(newDraft(), position);
  draft = teachPoint(draft, { ...position, base: 1600.4 });
  expect(draft.actions).toEqual([
    { type: 'move', name: 'נקודה 1', position: ARM },
    { type: 'move', name: 'נקודה 2', position: { ...ARM, base: 1600 } },
  ]);
  // A name is never used twice, even after a point was removed.
  draft = teachPoint(removeAction(draft, 0), position);
  expect(draft.actions.map((a) => a.type === 'move' && a.name)).toEqual(['נקודה 2', 'נקודה 3']);
});

test('the claw is taught at its real width', () => {
  expect(teachClaw(newDraft(), position).actions).toEqual([{ type: 'claw', op: 'close', width: 1870 }]);
});

test('values are kept inside the calibrated range', () => {
  const outside: Position = { ...position, base: 599.6, claw: 2300 };
  expect(teachPoint(newDraft(), outside).actions[0]).toMatchObject({ position: { base: 600 } });
  expect(teachClaw(newDraft(), outside).actions[0]).toMatchObject({ width: 2220 });
});

test('teaching again replaces only the position', () => {
  let draft = { ...newDraft(TASK as any), target: 0 as number | null };
  draft = teachPoint(draft, { ...position, base: 1700 });
  expect(draft.actions[0]).toEqual({ type: 'move', name: 'התחלה', position: { ...ARM, base: 1700 } });
  expect(draft.actions).toHaveLength(3);
  expect(draft.target).toBeNull();
  draft = teachClaw({ ...draft, target: 1 }, { ...position, claw: 1950 });
  expect(draft.actions[1]).toEqual({ type: 'claw', op: 'close', width: 1950 });
});

test('actions can be ordered, changed and removed, and the original stays as it was', () => {
  const draft = newDraft(TASK as any);
  expect(moveAction(draft, 1, -1).actions.map((a) => a.type)).toEqual(['claw', 'move', 'wait']);
  expect(moveAction(draft, 0, -1)).toEqual(draft);
  expect(moveAction(draft, 2, 1)).toEqual(draft);
  expect(changeAction(draft, 2, { type: 'wait', ms: 300 }).actions[2]).toEqual({ type: 'wait', ms: 300 });
  expect(removeAction(draft, 0).actions).toHaveLength(2);
  expect(TASK.actions).toHaveLength(3);
});

test('says what is missing before saving', () => {
  expect(draftProblem(newDraft())).toBe('חסר שם למשימה');
  expect(draftProblem({ ...newDraft(), name: 'א' })).toBe('המשימה ריקה');
  const good = newDraft(TASK as any);
  expect(draftProblem(good)).toBeNull();
  expect(draftProblem(changeAction(good, 0, { type: 'move', name: ' ', position: ARM }))).toBe('פעולה 1: חסר שם לנקודה');
  for (const ms of [NaN, 0, 99, 60001]) {
    expect(draftProblem(changeAction(good, 2, { type: 'wait', ms }))).toBe('פעולה 3: המתנה צריכה להיות בין 0.1 ל-60 שניות');
  }
  let full = good;
  while (full.actions.length < 50) full = addAction(full, { type: 'claw', op: 'open' });
  expect(draftProblem(full)).toBeNull();
  expect(addAction(full, { type: 'claw', op: 'open' })).toEqual(full);
});
