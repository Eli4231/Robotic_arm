# Task Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** שרת שמנהל משימות, שליטה, עצירה, תקלות והיסטוריה של הזרוע, ונבדק מקצה לקצה מול בקר מדומה.

**Architecture:** כל כללי המכונה נמצאים במחלקה אחת, `Machine`, שעובדת באופן סינכרוני ולא מכירה רשת. לכן שתי בקשות לא יכולות להתערבב, ואפשר לבדוק אותה עם שעון מדומה. סביבה: `Store` (SQLite), ו-`server.ts` שמחבר אליה אפליקציות ובקר דרך WebSocket.

**Tech Stack:** Node.js 22.18+ שמריץ TypeScript ישירות (בלי build), `ws`, `zod`, `node:sqlite`, `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-26-task-management-design.md`

## היקף

התוכנית מכסה את השרת ואת הבקר המדומה בלבד, והכול רץ על המחשב המקומי. קושחה (כולל ניסוי החיבור המוצפן), אפליקציה והתקנה ב-Oracle יקבלו תוכניות נפרדות. האפליקציה והרובוט המדומה הקיימים ממשיכים לעבוד ולא משתנים כאן.

## Global Constraints

- כל הנתיבים יחסיים ל-`robot-arm-remote/`. הקוד החדש ב-`server/`.
- TypeScript עם `strict` ו-`erasableSyntaxOnly`: אין `enum` ואין parameter properties. ייבוא קבצים עם סיומת `.ts`.
- תלויות ריצה: `ws` ו-`zod` בלבד. פיתוח: `typescript ~6.0.3`, `@types/node ^22`, `@types/ws`.
- גבולות המפרקים נקראים מ-`tools/limits.json`. לא מעתיקים אותם לקוד השרת.
- משימה: 1–50 פעולות. המתנה: 100–60000ms. מיקום: מספר שלם ב-µs בתוך הגבולות.
- זמנים (`Timings`, ב-ms): `acceptMs 3000`, `doneGraceMs 3000`, `stopAckMs 3000`, `enableMs 10000`, `controllerSilenceMs 3000`, `heartbeatMs 1000`, `jogExpiryMs 450`, `linkSlowMs 1000`, `controlReleaseMs 10000`, `snapshotMs 500`.
- מהירות לחישוב זמן צפוי: `200` µs/s.
- אחרי תקלה, עצירה או ניתוק לא נשלחת לבקר שום פקודת תנועה עד `confirm` של מפעיל.
- סיסמאות ומפתחות לא נכנסים ל-git, ליומן או להודעות שגיאה.
- commit בסוף כל משימה, עם שורת ה-`Co-Authored-By` של הסשן.

## החלטות שנוספו בתוכנית

המסמך המאושר לא קבע את הדברים הבאים:

1. **הודעות נוספות:** `pong` מהבקר (למדידת השהיה) ו-`jogStop` לבקר. ל-`stop` ול-`stopped` יש `stopId`, כדי שאישור ישן לא ייחשב לאישור של עצירה חדשה.
2. **יציאה מ-`FAULT` רק אחרי שהבקר אישר עצירה.** אחרת מאשרים מכונה שאולי עוד זזה. הקוד: `STOP_UNCONFIRMED`. אם הבקר תקוע, אתחול שלו פותח את החסימה.
3. **אותו משתמש ממכשיר שני** מחליף את החיבור הראשון.
4. **עריכת משימה** פתוחה לכל מפעיל מחובר. אם מישהו אחר שמר בינתיים, השמירה נדחית (`VERSION_CONFLICT`) ולא דורסת.
5. **היומן נכשל באמצע משימה:** עוצרים ועוברים ל-`FAULT`.
6. **`actionId` הוא UUID** ולא מספר רץ, כדי שמחיקת מסד הנתונים לא תגרום לבקר לזהות פעולה חדשה כישנה.

### שינויים אחרי הביצוע והסקירה

הקוד קובע במקום שבו הוא שונה מהממשקים למטה:

- `confirm` נושא `confirmId` מה-`snapshot` שהמפעיל ראה. אם המצב השתנה מאז, הבקשה נדחית (`CONFIRM_OUTDATED`).
- במקום `exportHistory`, האפליקציה אוספת את ההיסטוריה בדפים עם `beforeId` ב-`listRuns` וב-`listEvents`. הודעה אחת גדולה הייתה מנתקת טלפון ברשת איטית.
- `listRuns` לא כולל את הפעולות. הן ב-`getRun`.
- האפליקציה חייבת לחכות לתשובה ל-`login` לפני בקשה נוספת.
- ל-`ControllerLink` יש גם `close()`, ו-`stop` מתבצע תמיד, גם עם `requestId` שכבר נשלח.

## File Structure

```
server/
  package.json, tsconfig.json, .env.example
  src/
    limits.ts      גבולות המפרקים מתוך tools/limits.json
    task.ts        סוגי הפעולות, בדיקת חוקיות, זמן צפוי
    protocol.ts    כל ההודעות (zod), קודי הדחייה, Snapshot
    store.ts       SQLite: משתמשים, משימות, הרצות, אירועים
    control.ts     מי שולט ומתי השליטה משתחררת
    run.ts         הרצה אחת: שליחת פעולה, המתנות, שליחה חוזרת
    machine.ts     מצבי המכונה וכל ההחלטות
    auth.ts        סיסמאות והגבלת ניסיונות
    server.ts      חיבורי WebSocket: ‎/app ו-‎/controller
    index.ts       הפעלה מקובץ ‎.env
    addUser.ts     יצירת מפעיל משורת הפקודה
  mock/controller.ts   בקר מדומה שמתחבר לשרת, עם תקלות יזומות
  test/                task, store, machine, run, server, acceptance
```

## Review Focus

1. לחיצה על חץ בזמן שאסור: דחייה כל 100ms מציפה את היומן. מצופה רישום אחד לכל היותר ב-5 שניות לכל מפעיל וקוד (משימה 3).
2. `done` שמגיע אחרי בקשת עצירה: לא מפעיל את הפעולה הבאה ולא מסמן הצלחה (משימה 4).
3. הבקר מתחבר מחדש לפני שהשרת הבין שהחיבור הישן מת: הישן מוחלף, המשימה נכשלת, ונדרש אישור (משימה 5).
4. הודעה שבורה, ענקית או לא מוכרת: נדחית, והשרת לא קורס (משימה 5).
5. שני מפעילים עורכים אותה משימה: השני מקבל הודעה ולא דורס (משימה 2).

---

### Task 1: שלד הפרויקט ובדיקת משימות

**Files:** Create `server/package.json`, `server/tsconfig.json`, `server/src/limits.ts`, `server/src/task.ts`, `server/test/task.test.ts`. Modify `.gitignore` (להוסיף `server/.env`, `server/data/`).

**Interfaces — Produces:**

```ts
// limits.ts
export const JOINTS = ['base','shoulder','elbow','wristPitch','wristRoll','claw'] as const;
export type Joint = typeof JOINTS[number];
export type ArmJoint = Exclude<Joint, 'claw'>;
export const LIMITS: Record<Joint, readonly [number, number]>;
export const CLAW_OPEN: number;
// task.ts
export type Action =
  | { type: 'move'; name: string; position: Record<ArmJoint, number> }
  | { type: 'claw'; op: 'open' }
  | { type: 'claw'; op: 'close'; width: number }
  | { type: 'wait'; ms: number };
export type TaskCheck = { ok: true; actions: Action[] } | { ok: false; actionIndex: number | null; detail: string };
export function checkActions(raw: unknown): TaskCheck;      // actionIndex מתחיל מ-1; null = הרשימה עצמה
export function expectedMs(action: Action, from: Record<Joint, number>): number;
```

- [ ] **Step 1: שלד.** סקריפטים: `start` = `node --disable-warning=ExperimentalWarning --env-file=.env src/index.ts`, `test` = `node --disable-warning=ExperimentalWarning --test "test/**/*.test.ts"`, `typecheck` = `tsc --noEmit`. ב-tsconfig: `module`/`moduleResolution` = `nodenext`, `allowImportingTsExtensions`, `noEmit`. מריצים `npm install`.
- [ ] **Step 2: בדיקות נכשלות** ב-`task.test.ts`:

| שם הבדיקה | קביעה |
|---|---|
| `accepts the six-step transfer task` | move, move, claw close 1900, move, claw open, move ← `ok: true` |
| `names the illegal action` | הפעולה השלישית עם `base: 2401` ← `ok: false`, `actionIndex: 3` |
| `accepts exact limits` | `base` 600 ו-2400 ← `ok: true` |
| `rejects empty and 51 actions` | `actionIndex: null` בשני המקרים |
| `rejects NaN, fractions, missing joints and unknown types` | כל אחד `ok: false`, `actionIndex: 1` |
| `wait bounds` | 100 ו-60000 תקינים; 99 ו-60001 לא |
| `expected time follows the longest joint` | בסיס 600→2400 וכתף +100 ← `9000`; wait 500 ← `500`; claw לפי המרחק מהמיקום הנוכחי |

- [ ] **Step 3:** `npm test` ← FAIL, המודול לא קיים.
- [ ] **Step 4:** מימוש `limits.ts` ו-`task.ts`.
- [ ] **Step 5:** `npm test && npm run typecheck` ← הכול עובר.
- [ ] **Step 6:** `git commit -m "feat(server): task model and validation"`

### Task 2: שמירת נתונים

**Files:** Create `server/src/store.ts`, `server/test/store.test.ts`.

**Interfaces — Consumes:** `Action`. **Produces:**

```ts
export type Task = { id: number; name: string; actions: unknown; version: number; updatedAt: string };
export type RunResult = 'RUNNING' | 'SUCCEEDED' | 'STOPPED' | 'FAILED';
export type Run = { id: number; taskId: number; taskName: string; actions: Action[]; username: string;
  startedAt: string; endedAt: string | null; result: RunResult; reason: string | null; lastAction: number | null };
export type EventInput = { type: string; severity?: 'info' | 'warn' | 'error'; username?: string;
  runId?: number; actionId?: string; code?: string; details?: Record<string, unknown> };
export type EventRow = EventInput & { id: number; at: string };
export class Store {
  constructor(path: string);                       // ':memory:' בבדיקות
  addUser(username: string, passwordHash: string): void;
  passwordHash(username: string): string | null;
  listTasks(): Task[];  getTask(id: number): Task | null;
  createTask(name: string, actions: Action[]): Task;
  updateTask(id: number, version: number, name: string, actions: Action[]): Task | 'NOT_FOUND' | 'VERSION_CONFLICT';
  deleteTask(id: number): boolean;
  startRun(task: { id: number; name: string; actions: Action[] }, username: string): number;  // הרצה + אירוע RUN_STARTED בטרנזקציה אחת
  finishRun(id: number, result: Exclude<RunResult, 'RUNNING'>, reason: string | null, lastAction: number): void;
  closeOpenRuns(): number;                         // FAILED / SERVER_RESTART, ואירוע לכל הרצה
  listRuns(limit: number): Run[];  getRun(id: number): Run | null;
  addEvent(event: EventInput): void;
  listEvents(filter: { type?: string; runId?: number; beforeId?: number; limit: number }): EventRow[];  // חדש קודם
  close(): void;
}
```

`Task.actions` הוא `unknown` בכוונה: מה שנקרא ממסד הנתונים עובר שוב `checkActions` לפני הרצה. JSON פגום מוחזר כ-`null`.

- [ ] **Step 1: בדיקות נכשלות:**

| שם הבדיקה | קביעה |
|---|---|
| `task survives reopening the file` | נשמר, נסגר, נפתח שוב, ונקרא זהה |
| `second editor gets a conflict` | שתי שמירות עם `version: 1` ← השנייה `'VERSION_CONFLICT'` והתוכן של הראשונה נשאר |
| `run keeps the task as it was` | עריכה ומחיקה של המשימה לא משנות את `getRun().actions` |
| `closeOpenRuns fails unfinished runs` | הרצה פתוחה ← `FAILED`, `SERVER_RESTART`, `endedAt` מלא; הרצה גמורה לא משתנה |
| `events filter by type and run, newest first` | סינון, סדר ו-`beforeId` |
| `corrupt actions read as null` | JSON פגום בטבלה ← `getTask().actions === null` |

- [ ] **Step 2:** `npm test` ← FAIL.
- [ ] **Step 3:** מימוש. ארבע טבלאות: `users`, `tasks`, `runs`, `events`. `AUTOINCREMENT` במזהים, `journal_mode=WAL`, זמנים ב-ISO UTC.
- [ ] **Step 4:** `npm test && npm run typecheck` ← עובר.
- [ ] **Step 5:** `git commit -m "feat(server): sqlite store for tasks, runs and events"`

### Task 3: מצבי המכונה, שליטה ותנועה ידנית

**Files:** Create `server/src/protocol.ts`, `server/src/control.ts`, `server/src/machine.ts`, `server/test/helpers.ts`, `server/test/machine.test.ts`.

**Interfaces — Consumes:** `Store`, `Action`, `Joint`. **Produces:**

```ts
// protocol.ts
export type MachineState = 'OFFLINE'|'NEEDS_CONFIRM'|'ENABLING'|'IDLE'|'JOGGING'|'RUNNING'|'STOPPING'|'STOPPED'|'FAULT';
export type Mode = 'MANUAL' | 'TASK';
export type Code = 'BUSY'|'NOT_IDLE'|'NOT_IN_CONTROL'|'CONTROL_TAKEN'|'WRONG_MODE'|'INVALID_TASK'|'NEEDS_CONFIRM'
  |'STOP_UNCONFIRMED'|'OFFLINE'|'LINK_SLOW'|'NOT_FOUND'|'VERSION_CONFLICT'|'LOG_UNAVAILABLE'
  |'BAD_REQUEST'|'UNAUTHORIZED'|'RATE_LIMITED';
export type FaultReason = 'CONTROLLER_LOST'|'NO_ACCEPT'|'NO_DONE'|'NO_STOP_ACK'|'ENABLE_TIMEOUT'
  |'CONTROLLER_REJECTED'|'STATE_MISMATCH'|'LOG_UNAVAILABLE'|'SERVER_RESTART';
// שרת → בקר
export type ToController =
  | { type: 'enable' } | { type: 'execute'; actionId: string; action: Action }
  | { type: 'jog'; joint: Joint; dir: 1 | -1 } | { type: 'jogStop' }
  | { type: 'stop'; stopId: string } | { type: 'heartbeat'; seq: number };
// בקר → שרת (fromController: zod schema)
export type FromController =
  | { type: 'hello'; key: string; bootId: string; positionKnown: boolean }
  | { type: 'accepted' | 'done'; actionId: string } | { type: 'rejected'; actionId: string; reason: string }
  | { type: 'stopped'; stopId: string } | { type: 'ready' } | { type: 'pong'; seq: number }
  | { type: 'state'; position: Record<Joint, number>; actionId: string | null };
// אפליקציה → שרת (appRequest: zod schema). לכולן requestId, חוץ מ-jog ו-jogStop.
export type AppRequest =
  | { type: 'takeControl' | 'releaseControl' | 'acknowledge' | 'confirm' | 'stop' | 'listTasks' | 'exportHistory'; requestId: string }
  | { type: 'setMode'; requestId: string; mode: Mode }
  | { type: 'startTask' | 'deleteTask'; requestId: string; taskId: number }
  | { type: 'saveTask'; requestId: string; id?: number; version?: number; name: string; actions: unknown }
  | { type: 'listRuns'; requestId: string; limit?: number } | { type: 'getRun'; requestId: string; runId: number }
  | { type: 'listEvents'; requestId: string; eventType?: string; runId?: number; beforeId?: number; limit?: number }
  | { type: 'jog'; joint: Joint; dir: 1 | -1 } | { type: 'jogStop' };
export type Reply = { type: 'reply'; requestId: string | null; ok: boolean; code?: Code; detail?: string;
  actionIndex?: number | null; data?: unknown; duplicate?: true };
export type Snapshot = { type: 'snapshot'; serverTime: string; state: MachineState; mode: Mode;
  controlledBy: string | null; controllerAgeMs: number | null; linkSlow: boolean; positionKnown: boolean;
  position: Record<Joint, number> | null; fault: FaultReason | null;
  run: { id: number; taskId: number; taskName: string; actionNumber: number; actionCount: number; action: Action } | null;
  lastRun: { id: number; taskName: string; result: RunResult; reason: string | null } | null };
// control.ts
export class Control {
  constructor(releaseMs: number, onRelease: (username: string) => void);
  holder: string | null;
  take(username: string): boolean;                 // true גם אם כבר אצלו
  release(): void;
  scheduleRelease(): void;  cancelRelease(): void;
}
// machine.ts
export type Timings = { /* השמות והערכים מ-Global Constraints */ };
export const TIMINGS: Timings;
export type ControllerLink = { send(message: ToController): void };
export class Machine {
  constructor(options: { store: Store; timings?: Partial<Timings>; onChange: (snapshot: Snapshot) => void });
  request(username: string, request: AppRequest): Reply;     // סינכרוני, בלי await
  operatorConnected(username: string): void;  operatorDisconnected(username: string): void;
  controllerConnected(link: ControllerLink, hello: { bootId: string; positionKnown: boolean }): void;
  controllerMessage(message: FromController): void;  controllerDisconnected(): void;
  snapshot(): Snapshot;  close(): void;                      // close מנקה את כל הטיימרים
}
```

**כללים שהממשק לא מראה:**

- סדר הבדיקה ב-`jog`: שליטה, מצב מכונה, מצב עבודה, `linkSlow`. לכן `jog` של מי ששולט בזמן משימה מחזיר `BUSY`.
- קוד לפי מצב, כשנדרש `IDLE`: ‏`OFFLINE` ← `OFFLINE`; ‏`NEEDS_CONFIRM`, `STOPPED`, `FAULT` ← `NEEDS_CONFIRM`; כל השאר ← `BUSY`. חריג: `setMode` מחזיר תמיד `NOT_IDLE`.
- `acknowledge`: ‏`STOPPED`/`FAULT` ← `NEEDS_CONFIRM`. `confirm`: ‏`NEEDS_CONFIRM` ← `ENABLING`, ושולח `enable`. שתיהן דורשות שליטה.
- `stop` לא דורש שליטה. ב-`STOPPING` וב-`STOPPED` מחזיר `ok` בלי לשנות דבר. ב-`FAULT` שולח שוב `stop` ונשאר `FAULT`. ב-`OFFLINE` נדחה.
- `releaseControl` נדחה ב-`BUSY` כשהמצב הוא `RUNNING`, `STOPPING`, `JOGGING` או `ENABLING`.
- התשובות ל-1000 ה-`requestId` האחרונים נשמרות בזיכרון, לפי מפעיל. חזרה מחזירה את אותה תשובה עם `duplicate: true` ונרשמת כ-`DUPLICATE`. אחרי אתחול השרת אין סיכון, כי הוא עולה ב-`MANUAL` ודורש אישור.
- `linkSlow`: זמן ה-`pong` האחרון, או גיל ה-`heartbeat` הישן ביותר שלא נענה, עולה על `linkSlowMs`.
- `state` עם `actionId` שלא שייך להרצה הנוכחית: שליחת `stop` ומעבר ל-`FAULT` / `STATE_MISMATCH`. לא נבדק ב-`FAULT` עד שהעצירה אושרה.

- [ ] **Step 1: `helpers.ts`:** `setup(t)` מפעיל `t.mock.timers` (`setTimeout`, `setInterval`, `Date`), יוצר `Store(':memory:')`, `Machine` ו-`FakeLink` ששומר `sent: ToController[]`. בנוסף `toIdle(h, username, mode)` שמביא ל-`IDLE` בדרך הרגילה.
- [ ] **Step 2: בדיקות נכשלות** ב-`machine.test.ts`:

| שם הבדיקה | קביעה |
|---|---|
| `hello never causes motion` | אחרי `hello`: ‏`NEEDS_CONFIRM`, וב-`sent` אין `enable`, `jog` או `execute` |
| `confirm then ready reaches IDLE` | `ENABLING` עם `enable` אחד, ואז `IDLE` |
| `enable without ready faults` | אחרי 10000ms: ‏`FAULT`, `ENABLE_TIMEOUT` |
| `only one operator controls` | השני: `CONTROL_TAKEN` ב-`takeControl`, `NOT_IN_CONTROL` ב-`jog` |
| `mode changes only when idle` | ב-`JOGGING`: ‏`NOT_IDLE`; ב-`IDLE` עובד |
| `jog in task mode is rejected` | `WRONG_MODE`, ואין `jog` ב-`sent` |
| `jog expires` | אחרי 450ms בלי `jog`: ‏`jogStop` נשלח, `IDLE` |
| `operator disconnect stops jog, frees control after 10s` | `jogStop` מיד; ב-9999ms עדיין שולט; ב-10000ms `controlledBy: null` |
| `reconnect within 10s keeps control` | השליטה נשארת |
| `any operator can stop` | `stop` ממי שלא שולט ← `STOPPING`; `stopped` תואם ← `STOPPED`; ‏`stopId` ישן לא משנה כלום |
| `missing stop ack faults and blocks acknowledge` | אחרי 3000ms `FAULT`/`NO_STOP_ACK`; ‏`acknowledge` ← `STOP_UNCONFIRMED`; אחרי `stopped` עובד |
| `silent controller goes offline` | 3000ms בלי הודעה ← `OFFLINE` |
| `slow link blocks jog` | `pong` אחרי 1001ms ← `LINK_SLOW`; ‏`pong` מהיר משחרר |
| `unknown action in state faults` | ב-`IDLE`, ‏`actionId: 'x'` ← `stop` נשלח ו-`STATE_MISMATCH` |
| `rejected jogs are logged once per 5s` | 50 `jog` דחויים ב-5 שניות ← אירוע דחייה אחד |

- [ ] **Step 3:** `npm test` ← FAIL.
- [ ] **Step 4:** מימוש. כל שינוי מצב עובר בפונקציה אחת, `setState(next, event)`, שרושמת אירוע וקוראת ל-`onChange`.
- [ ] **Step 5:** `npm test && npm run typecheck` ← עובר.
- [ ] **Step 6:** `git commit -m "feat(server): machine states, control and manual motion"`

### Task 4: הרצת משימות

**Files:** Create `server/src/run.ts`, `server/test/run.test.ts`. Modify `server/src/machine.ts`.

**Interfaces — Consumes:** `Machine`, `Store`, `checkActions`, `expectedMs`, `helpers.ts`. **Produces:**

```ts
export class ActiveRun {
  constructor(options: { runId: number; actions: Action[]; timings: Timings; position: () => Record<Joint, number>;
    send: (message: ToController) => void; onEvent: (event: EventInput) => void;
    onFinished: () => void; onFault: (reason: FaultReason) => void });
  readonly actionId: string | null;  readonly actionNumber: number;   // מתחיל מ-1
  start(): void;  handle(message: FromController): void;  cancel(): void;  // cancel: אין יותר שליחות או טיימרים
}
```

**זרימה של פעולה אחת:** `execute` ← עד 3000ms ל-`accepted` ← אם לא הגיע, אותו `execute` עם אותו `actionId` פעם אחת ← עוד 3000ms ← `NO_ACCEPT`. מרגע `accepted`: ‏`expectedMs + 3000` עד `done`, אחרת `NO_DONE`. ‏`done` בלי `accepted` לפניו נחשב לשניהם. בכל תקלה `Machine` קורא ל-`cancel`, שולח `stop`, מסיים את ההרצה ועובר ל-`FAULT`.

**`startTask`:** התנאים לפי סדר סעיף 6.2 במסמך. `store.startRun` נקרא לפני ה-`execute` הראשון, ואם הוא זורק שגיאה מוחזר `LOG_UNAVAILABLE` ושום דבר לא נשלח.

- [ ] **Step 1: בדיקות נכשלות:**

| שם הבדיקה | קביעה |
|---|---|
| `runs six actions in order` | כל `execute` נשלח רק אחרי `done` של הקודם; בסוף `SUCCEEDED`, `IDLE`, ו-6 אירועי `accepted` ו-`done` |
| `progress is visible` | בפעולה 3: ‏`run.actionNumber === 3`, `actionCount === 6` |
| `second start is rejected` | `BUSY`; הרצה אחת ב-`listRuns`; הדחייה ביומן |
| `same requestId runs once` | אותה תשובה עם `duplicate: true`; ‏`execute` אחד |
| `jog during a run is BUSY` | אין `jog` ב-`sent` והמשימה ממשיכה |
| `tampered task does not move` | ערך מחוץ לטווח ישירות ב-SQL ← `INVALID_TASK` עם `actionIndex`; אין `execute` |
| `no log, no motion` | `startRun` זורק ← `LOG_UNAVAILABLE`; אין `execute`; המצב `IDLE` |
| `log failure mid-run stops` | `addEvent` זורק באמצע ← `stop` נשלח, `FAULT` |
| `resends once with the same id` | אחרי 3000ms `execute` שני זהה; אחרי 6000ms `NO_ACCEPT` |
| `missing done faults` | אחרי `expectedMs + 3000`: ‏`stop` נשלח, `NO_DONE` |
| `controller rejection faults` | `CONTROLLER_REJECTED` |
| `stop cancels the rest` | `STOPPED`, אין `execute` נוסף, `lastAction` ושם העוצר נרשמו |
| `late done after stop is ignored` | `done` ב-`STOPPING` ← אין `execute`; התוצאה `STOPPED` |
| `controller loss fails the run for good` | `FAILED`/`CONTROLLER_LOST`; אחרי `hello`, `confirm` ו-`ready` אין `execute` |
| `operator disconnect does not stop the run` | המשימה מסתיימת; השליטה משתחררת 10 שניות אחרי הסוף |
| `running task cannot be edited or deleted` | `BUSY` בשתיהן; משימה אחרת כן ניתנת לעריכה |

- [ ] **Step 2:** `npm test` ← FAIL.
- [ ] **Step 3:** מימוש `ActiveRun`, חיבור ל-`Machine`, ובקשות המשימות וההיסטוריה. ברירת מחדל של 100 שורות ומקסימום 500.
- [ ] **Step 4:** `npm test && npm run typecheck` ← עובר.
- [ ] **Step 5:** `git commit -m "feat(server): task execution with timeouts and safe stop"`

### Task 5: רשת, הזדהות והפעלה

**Files:** Create `server/src/auth.ts`, `server/src/server.ts`, `server/src/index.ts`, `server/src/addUser.ts`, `server/.env.example`, `server/test/server.test.ts`.

**Interfaces — Consumes:** `Machine`, `Store`, הסכמות מ-`protocol.ts`. **Produces:**

```ts
// auth.ts
export function hashPassword(password: string): Promise<string>;                  // scrypt עם salt
export function verifyPassword(password: string, hash: string | null): Promise<boolean>;  // null: אותו זמן חישוב, false
export function sameSecret(a: string, b: string): boolean;                       // timingSafeEqual
export class LoginLimiter { allowed(ip: string): boolean; failed(ip: string): void; succeeded(ip: string): void }
// server.ts
export function startServer(options: { host: string; port: number; controllerKey: string; store: Store;
  timings?: Partial<Timings> }): Promise<{ port: number; close(): Promise<void> }>;
```

**התנהגות:**

- **`/app`:** ההודעה הראשונה היא `{type:'login', requestId, username, password}`, אחרת `UNAUTHORIZED` וסגירה. אחרי כניסה נשלח מיד `snapshot`.
- **`/controller`:** ההודעה הראשונה היא `hello` עם המפתח הנכון, אחרת סגירה.
- חיבור שלא הזדהה תוך 10 שניות נסגר. `maxPayload` הוא 64KB.
- הגבלת כניסה: 5 כישלונות בדקה מאותה כתובת חוסמים אותה לדקה (`RATE_LIMITED`). ‏`X-Forwarded-For` נחשב רק כשהחיבור מגיע מ-loopback (כלומר מ-Caddy).
- כניסה שנייה של אותו משתמש סוגרת את הראשונה עם קוד `4001`, והאפליקציה לא תתחבר אז מחדש לבד. סגירת הישן לא נחשבת לניתוק המפעיל.
- אפליקציה מתה: `ping` כל שנייה, וניתוק אחרי 3 שניות בלי תשובה.
- `snapshot` נשלח לכולם בכל שינוי, ולפחות כל 500ms.
- `index.ts`: ‏`HOST` (ברירת מחדל `127.0.0.1`), `PORT` (`8080`), `DB_PATH` (`data/robot.db`), `CONTROLLER_KEY`. מפתח חסר או קצר מ-16 תווים ← יציאה עם הסבר. קורא ל-`closeOpenRuns()` לפני שמתחיל להאזין.
- `addUser.ts`: ‏`npm run add-user -- <name>`, והסיסמה נקלטת מהמקלדת ולא מהפקודה. לפחות 8 תווים.

- [ ] **Step 1: בדיקות נכשלות** מול שרת אמיתי על `port: 0`:

| שם הבדיקה | קביעה |
|---|---|
| `login then snapshot` | תשובה `ok` ומיד `snapshot` במצב `OFFLINE` |
| `nothing works before login` | `takeControl` ראשון ← `UNAUTHORIZED` וסגירה |
| `wrong user and wrong password look the same` | אותה תשובה בדיוק |
| `sixth attempt is limited` | `RATE_LIMITED`, גם עם סיסמה נכונה |
| `wrong controller key is refused` | החיבור נסגר, המצב נשאר `OFFLINE`, והמפתח לא מופיע ביומן |
| `new controller connection replaces the old` | באמצע הרצה: ‏`CONTROLLER_LOST`, ואז `NEEDS_CONFIRM`; סגירה מאוחרת של הישן לא משנה כלום |
| `second login of a user replaces the first` | הראשון נסגר ב-`4001`; השליטה נשמרת |
| `bad messages do not crash` | טקסט שבור, `{}`, סוג לא מוכר ← `BAD_REQUEST`; ‏70KB ← החיבור נסגר; לקוח אחר ממשיך לקבל `snapshot` |
| `snapshots arrive at least every 500ms` | לפחות 3 ב-2 שניות בלי שום שינוי |

- [ ] **Step 2:** `npm test` ← FAIL.
- [ ] **Step 3:** מימוש.
- [ ] **Step 4:** `npm test && npm run typecheck` ← עובר. הפעלה ידנית: `npm start` מדפיס כתובת, ובלי מפתח יוצא עם הסבר.
- [ ] **Step 5:** `git commit -m "feat(server): websocket endpoints, login and startup"`

### Task 6: בקר מדומה ובדיקות קבלה

**Files:** Create `server/mock/controller.ts`, `server/test/acceptance.test.ts`, `docs/acceptance-results.md`. Modify `README.md` (הפעלת השרת והבקר המדומה).

**Interfaces — Consumes:** `startServer`, `ToController`, `FromController`, `LIMITS`. **Produces:**

```ts
export function startMockController(options: { url: string; key: string; bootId?: string; positionKnown?: boolean;
  speedUsPerSec?: number }): Promise<{   // ברירת מחדל 200; בבדיקות 20000
  position(): Record<Joint, number>;  executed: string[];           // actionId של כל פעולה שבוצעה בפועל
  faults: { ignoreDone: boolean; silent: boolean; dropAccepted: number; delayMs: number };
  disconnect(): void;  close(): Promise<void> }>;
```

הבקר המדומה הוא גם המפרט המעשי לקושחה: הוא אוכף גבולות, מזיז מפרקים יחד, עוצר אחרי 3000ms בלי הודעה או 450ms בלי `jog`, זוכר `actionId` אחרונים ולא מבצע פעמיים, ולא זז לפני `enable`. מ-`npm run mock` אפשר להפעיל תקלות מהמקלדת: `s` שתיקה, `d` בלי `done`, `x` ניתוק, `r` אתחול.

- [ ] **Step 1: בדיקות נכשלות.** `acceptance.test.ts` מכיל 15 בדיקות בשמות `AT01`–`AT15`, אחת לכל שורה בסעיף 11 במסמך, דרך WebSocket אמיתי. הקביעות הן עמודת "תוצאה צפויה", ובנוסף:

| בדיקה | קביעה נוספת |
|---|---|
| AT03 | שתי הבקשות נשלחות בלי להמתין ביניהן, אחת מכל מפעיל; `executed` מכיל פעולות של הרצה אחת בלבד |
| AT07 | `position()` לא משתנה במשך 500ms אחרי `STOPPED` |
| AT08 | ניסיון אחד דרך `saveTask` ואחד דרך SQL; `executed` ריק |
| AT10 | מתוך `getRun` ו-`listEvents` בלבד מתקבלים: הסיבה, הזמן, מספר הפעולה, ו-`accepted` בלי `done` |
| AT13 | `dropAccepted: 1` ← `execute` נשלח פעמיים, ו-`executed` מכיל את המזהה פעם אחת |
| AT14 | סגירת השרת באמצע והפעלה על אותו קובץ; ההרצה `SERVER_RESTART`; אין `execute` חדש |

- [ ] **Step 2:** `npm test` ← FAIL.
- [ ] **Step 3:** מימוש הבקר המדומה, ותיקון מה שהבדיקות מגלות בשרת.
- [ ] **Step 4:** `npm test` שלוש פעמים ברצף ← עובר בכולן, כדי לגלות בדיקות לא יציבות.
- [ ] **Step 5:** `docs/acceptance-results.md`: טבלה עם מטרה, ביצוע, צפוי, בפועל, הצלחה או כישלון והסבר. ממלאים רק מה שרץ בפועל, ומציינים "מול בקר מדומה". בדיקות על הזרוע ובדיקה 10 עם חבר צוות נשארות "טרם בוצע".
- [ ] **Step 6:** `git commit -m "test(server): mock controller and acceptance tests"`

## מה יהיה בסוף

שרת שרץ מקומית, 15 בדיקות קבלה אוטומטיות מול בקר מדומה, וטבלת תוצאות ראשונה. הזרוע והאפליקציה עוד לא מחוברות אליו.
