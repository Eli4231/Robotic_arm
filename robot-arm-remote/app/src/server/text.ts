import { Problem } from './client';
import { Action, Code, EventRow, FaultReason, MachineState, Mode, Reply, RunResult } from './protocol';

export const PHYSICAL_STOP = 'אם הזרוע זזה, נתקו את ספק הכוח של הסרוואים.';

export const STATES: Record<MachineState, string> = {
  OFFLINE: 'הבקר מנותק',
  NEEDS_CONFIRM: 'דורשת אישור',
  ENABLING: 'בהפעלה',
  IDLE: 'פנויה',
  JOGGING: 'תנועה ידנית',
  RUNNING: 'מבצעת משימה',
  STOPPING: 'בעצירה',
  STOPPED: 'עצורה',
  FAULT: 'תקלה',
};
export const MODES: Record<Mode, string> = { MANUAL: 'מצב ידני', TASK: 'מצב משימות' };

const REASONS: Record<Code | FaultReason | Problem | 'NO_ANSWER' | 'OPERATOR_STOP', string> = {
  BUSY: 'הזרוע עסוקה',
  NOT_IDLE: 'אפשר לעשות את זה רק כשהזרוע פנויה',
  NOT_IN_CONTROL: 'צריך לקחת שליטה קודם',
  CONTROL_TAKEN: 'מפעיל אחר שולט בזרוע',
  WRONG_MODE: 'הפעולה לא מתאימה למצב העבודה',
  INVALID_TASK: 'המשימה לא תקינה',
  NEEDS_CONFIRM: 'צריך לאשר קודם את מצב הזרוע',
  CONFIRM_OUTDATED: 'המצב השתנה מאז הבדיקה. בדקו ואשרו שוב',
  STOP_UNCONFIRMED: `הבקר עוד לא אישר שהזרוע נעצרה. ${PHYSICAL_STOP}`,
  OFFLINE: 'הבקר מנותק',
  LINK_SLOW: 'התקשורת איטית מדי לתנועה ידנית',
  NOT_FOUND: 'לא נמצא. ייתכן שנמחק',
  VERSION_CONFLICT: 'המשימה השתנתה בינתיים אצל מפעיל אחר',
  LOG_UNAVAILABLE: 'השרת לא מצליח לכתוב ליומן',
  BAD_REQUEST: 'השרת לא קיבל את הבקשה',
  UNAUTHORIZED: 'שם המשתמש או הסיסמה שגויים',
  RATE_LIMITED: 'יותר מדי ניסיונות כניסה. נסו שוב בעוד דקה',
  SESSION_REPLACED: 'החשבון התחבר ממכשיר אחר',
  NO_ANSWER: 'השרת לא ענה. בדקו את המצב לפני שמנסים שוב',
  CONTROLLER_LOST: 'הבקר התנתק',
  NO_ACCEPT: 'הבקר לא אישר את הפעולה',
  NO_DONE: 'הפעולה לא הסתיימה בזמן',
  NO_STOP_ACK: `הבקר לא אישר את העצירה. ${PHYSICAL_STOP}`,
  ENABLE_TIMEOUT: 'הפעלת הזרוע לא הסתיימה בזמן',
  CONTROLLER_REJECTED: 'הבקר דחה את הפעולה',
  STATE_MISMATCH: 'אי-התאמה בין הבקר לשרת',
  SERVER_RESTART: 'השרת הופעל מחדש באמצע',
  OPERATOR_STOP: 'נעצרה בידי מפעיל',
};

// An unknown code is shown as it is, rather than hidden.
export const reasonText = (code: string): string => (REASONS as Record<string, string>)[code] ?? code;

export function replyText(reply: Reply): string {
  const text = reasonText(reply.code ?? 'BAD_REQUEST');
  return reply.actionIndex ? `${text}: פעולה ${reply.actionIndex}` : text;
}

export const countText = (actions: unknown[]) => (actions.length === 1 ? 'פעולה אחת' : `${actions.length} פעולות`);

export function actionText(action: Action): string {
  switch (action.type) {
    case 'move': return `תנועה אל ${action.name}`;
    case 'claw': return action.op === 'open' ? 'פתיחת הצבת' : 'סגירת הצבת';
    case 'wait': return `המתנה ${action.ms / 1000} שניות`;
  }
}

export const RESULTS: Record<RunResult, string> = {
  RUNNING: 'רצה עכשיו', SUCCEEDED: 'הסתיימה', STOPPED: 'נעצרה', FAILED: 'נכשלה',
};

export const EVENTS: Record<string, string> = {
  RUN_STARTED: 'הרצה התחילה',
  RUN_SUCCEEDED: 'הרצה הסתיימה',
  RUN_FAILED: 'הרצה נכשלה',
  ACTION_ACCEPTED: 'הבקר התחיל פעולה',
  ACTION_DONE: 'פעולה הסתיימה',
  ACTION_RESENT: 'פעולה נשלחה שוב',
  ACTION_REJECTED: 'הבקר דחה פעולה',
  STOP_REQUESTED: 'התבקשה עצירה',
  STOPPED: 'הזרוע נעצרה',
  STOP_CONFIRMED: 'הבקר אישר עצירה',
  FAULT: 'תקלה',
  REJECTED: 'בקשה נדחתה',
  DUPLICATE: 'בקשה כפולה',
  CONTROLLER_CONNECTED: 'הבקר התחבר',
  CONTROLLER_LOST: 'הבקר התנתק',
  OPERATOR_CONNECTED: 'מפעיל התחבר',
  OPERATOR_DISCONNECTED: 'מפעיל התנתק',
  CONTROL_TAKEN: 'שליטה נלקחה',
  CONTROL_RELEASED: 'שליטה שוחררה',
  MODE_CHANGED: 'מצב העבודה הוחלף',
  ACKNOWLEDGED: 'הזרוע נבדקה',
  CONFIRMED: 'מצב הזרוע אושר',
  READY: 'הזרוע מוכנה',
  JOG_STARTED: 'תנועה ידנית התחילה',
  JOG_ENDED: 'תנועה ידנית הסתיימה',
  TASK_SAVED: 'משימה נשמרה',
  TASK_DELETED: 'משימה נמחקה',
  SERVER_STARTED: 'השרת הופעל',
};

// One line: what happened, to which action or task, why, and by whom.
export function eventText({ type, code, details = {}, username }: EventRow): string {
  const title = EVENTS[type] ?? type;
  const reason = code && reasonText(code);
  const more = [
    details.actionNumber && `פעולה ${details.actionNumber}`,
    type.startsWith('TASK_') && details.name,
    type === 'MODE_CHANGED' && MODES[details.mode as Mode],
    type === 'CONTROLLER_CONNECTED' && (details.rebooted ? 'הבקר אותחל' : null),
    reason !== title && reason,
    username,
  ].filter(Boolean);
  return more.length ? `${title}: ${more.join(', ')}` : title;
}

const two = (value: number) => String(value).padStart(2, '0');

// The time was set by the server and is shown in the phone's time zone.
export function timeText(iso: string): string {
  const at = new Date(iso);
  return `${two(at.getDate())}/${two(at.getMonth() + 1)} ${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}`;
}
