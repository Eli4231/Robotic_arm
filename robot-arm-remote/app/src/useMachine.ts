import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { JogController } from './jog';
import { Login, ServerClient, View } from './server/client';
import { Reply, Request } from './server/protocol';
import { PHYSICAL_STOP, reasonText, replyText } from './server/text';

export type MachineView = View & {
  username: string;
  notice: string | null; // why the last action did not work
  pending: boolean; // an action is waiting for its reply
  jogRefusals: number; // goes up when the server refuses a held arrow
};

function createMachine() {
  const client = new ServerClient();
  const jog = new JogController((message) => client.jog(message));
  const listeners = new Set<() => void>();
  let login: Login | null = null;
  let paused = false;
  let extra = { username: '', notice: null as string | null, pending: false, jogRefusals: 0 };
  let view: MachineView = { ...client.getSnapshot(), ...extra };

  function update(changes: Partial<typeof extra> = {}) {
    extra = { ...extra, ...changes };
    view = { ...client.getSnapshot(), ...extra };
    listeners.forEach((listener) => listener());
  }

  // A held arrow must not keep (or resume) moving once anything but a jog is going on.
  client.subscribe(() => {
    const { status, machine } = client.getSnapshot();
    const canJog = status === 'connected' && (machine?.state === 'IDLE' || machine?.state === 'JOGGING');
    if (!canJog) jog.cancel({ silent: true });
    update();
  });
  client.onJogRefused = (code) => {
    jog.cancel({ silent: true });
    update({ notice: reasonText(code), jogRefusals: extra.jogRefusals + 1 });
  };

  return {
    jog,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => view,
    connect(next: Login) {
      login = next;
      paused = false;
      update({ username: next.username, notice: null, pending: false });
      client.connect(next);
    },
    disconnect() {
      jog.cancel();
      login = null;
      update({ notice: null });
      client.disconnect();
    },
    // For reading data: the caller shows its own errors.
    ask: (request: Request, requestId?: string) => client.request(request, requestId),
    // For a button: one at a time, and a refusal becomes the notice.
    async act(request: Request): Promise<Reply | null> {
      if (extra.pending) return null;
      update({ pending: true, notice: null });
      const reply = await client.request(request);
      update({ pending: false, notice: reply.ok ? null : replyText(reply) });
      return reply;
    },
    // Never waits for anything else.
    async stop() {
      jog.cancel({ silent: true });
      update({ notice: null });
      const reply = await client.request({ type: 'stop' });
      if (reply.code === 'NO_ANSWER') update({ notice: `לא התקבל אישור לעצירה. ${PHYSICAL_STOP}` });
      else if (!reply.ok) update({ notice: replyText(reply) });
    },
    dismiss: () => update({ notice: null }),
    // Leaving the foreground stops a manual movement. A running task goes on.
    appStateChanged(state: string) {
      if (state !== 'active') {
        jog.cancel();
        paused = true;
        client.disconnect();
      } else if (paused && login) {
        paused = false;
        client.connect(login);
      }
    },
  };
}

export type MachineApi = Omit<ReturnType<typeof createMachine>, 'subscribe' | 'getSnapshot' | 'appStateChanged'>;

export function useMachine(): { view: MachineView; api: MachineApi } {
  const [machine] = useState(createMachine);
  const view = useSyncExternalStore(machine.subscribe, machine.getSnapshot);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', machine.appStateChanged);
    return () => {
      subscription.remove();
      machine.disconnect();
    };
  }, [machine]);

  return { view, api: machine };
}
