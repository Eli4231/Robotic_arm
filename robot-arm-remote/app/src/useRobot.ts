import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { JogController } from './jog';
import { Command } from './protocol';
import { RobotClient } from './robotClient';

function createRobot() {
  const client = new RobotClient();
  const jog = new JogController((command) => {
    client.send(command);
  });
  let url: string | null = null;
  let paused = false;

  // A held arrow must not keep (or resume) moving after the link drops or an emergency stop.
  client.subscribe(() => {
    const { status, state } = client.getSnapshot();
    if (status !== 'connected' || state?.estop) jog.cancel({ silent: true });
  });

  return {
    jog,
    subscribe: (listener: () => void) => client.subscribe(listener),
    getSnapshot: () => client.getSnapshot(),
    send: (command: Command) => client.send(command),
    connect(next: string) {
      url = next;
      paused = false;
      client.connect(next);
    },
    disconnect() {
      jog.cancel();
      url = null;
      client.disconnect();
    },
    // Leaving the foreground stops the arm and frees it for another phone.
    appStateChanged(state: string) {
      if (state !== 'active') {
        jog.cancel();
        paused = true;
        client.disconnect();
      } else if (paused && url) {
        paused = false;
        client.connect(url);
      }
    },
  };
}

export function useRobot() {
  const [robot] = useState(createRobot);
  const snapshot = useSyncExternalStore(robot.subscribe, robot.getSnapshot);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', robot.appStateChanged);
    return () => {
      subscription.remove();
      robot.disconnect();
    };
  }, [robot]);

  const { connect, disconnect, send, jog } = robot;
  return { snapshot, connect, disconnect, send, jog };
}
