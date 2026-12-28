import { View } from './client';
import { Mode, Request } from './protocol';
import { PHYSICAL_STOP, reasonText } from './text';

const FRESH_MS = 2000;

// What stands between the operator and working in the wanted mode, and the action that moves it forward.
export type Step = {
  title: string;
  text?: string;
  alert?: boolean;
  button?: { label: string; request: Request };
};

export function isFresh({ status, machine }: View): boolean {
  return status === 'connected' && machine?.controllerAgeMs != null && machine.controllerAgeMs <= FRESH_MS;
}

export function inControl({ machine }: View, username: string): boolean {
  return machine?.controlledBy === username;
}

export function nextStep(view: View, username: string, wanted: Mode): Step | null {
  const { status, machine } = view;
  if (status !== 'connected' || !machine) {
    return {
      title: 'אין קשר לשרת',
      text: `מנסה להתחבר שוב. אי אפשר לעצור מכאן, ומשימה שרצה ממשיכה. ${PHYSICAL_STOP}`,
      alert: true,
    };
  }
  const { state, controlledBy } = machine;
  if (state === 'OFFLINE') {
    return { title: 'הבקר מנותק', text: `אי אפשר לעצור מכאן. ${PHYSICAL_STOP}`, alert: true };
  }
  if (!isFresh(view)) return { title: 'המידע לא עדכני', text: `הבקר לא מגיב. ${PHYSICAL_STOP}`, alert: true };

  if (state === 'STOPPING') return { title: 'הזרוע בעצירה' };
  if (state === 'ENABLING') return { title: 'הזרוע בהפעלה', text: 'שמרו מרחק מהזרוע.' };
  if (state === 'RUNNING') return wanted === 'TASK' ? null : { title: 'הזרוע מבצעת משימה' };

  const mine = controlledBy === username;
  const takeControl = controlledBy === null
    ? { label: 'לקיחת שליטה', request: { type: 'takeControl' } as Request }
    : undefined;
  const others = !mine && controlledBy !== null ? `${controlledBy} בשליטה.` : '';

  if (state === 'STOPPED' || state === 'FAULT') {
    const why = state === 'FAULT' && machine.fault ? `${reasonText(machine.fault).replace(/\.$/, '')}.` : '';
    return {
      title: state === 'FAULT' ? 'תקלה' : 'הזרוע עצורה',
      text: [why, 'בדקו את הזרוע ואת האזור לפני שממשיכים.', others].filter(Boolean).join(' '),
      alert: state === 'FAULT',
      button: mine ? { label: 'הזרוע נבדקה', request: { type: 'acknowledge' } } : takeControl,
    };
  }
  if (!mine) {
    return controlledBy === null
      ? { title: 'אין מי ששולט בזרוע', button: takeControl }
      : { title: `${controlledBy} בשליטה`, text: 'אפשר לצפות ולעצור.' };
  }
  if (state === 'NEEDS_CONFIRM') {
    return {
      title: 'צריך לאשר את מצב הזרוע',
      text: 'עד האישור הזרוע לא תזוז.',
      button: { label: 'בדיקה ואישור', request: { type: 'confirm', confirmId: machine.confirmId ?? '' } },
    };
  }
  if (machine.mode !== wanted) {
    return wanted === 'MANUAL'
      ? { title: 'המכונה במצב משימות', button: { label: 'מעבר למצב ידני', request: { type: 'setMode', mode: 'MANUAL' } } }
      : { title: 'המכונה במצב ידני', button: { label: 'מעבר למצב משימות', request: { type: 'setMode', mode: 'TASK' } } };
  }
  if (wanted === 'MANUAL' && machine.linkSlow) {
    return { title: 'התקשורת איטית', text: 'תנועה ידנית חסומה עד שהתקשורת תשתפר.' };
  }
  return null;
}
