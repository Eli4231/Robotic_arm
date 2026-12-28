import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { NextStep } from '../components/NextStep';
import { RunProgress } from '../components/RunProgress';
import { Body, Button, Card, Title } from '../components/ui';
import { nextStep } from '../server/guide';
import { Task } from '../server/protocol';
import { actionText, countText, replyText } from '../server/text';
import { colors } from '../theme';
import { MachineApi, MachineView } from '../useMachine';

type Props = { view: MachineView; api: MachineApi; onEdit: (task?: Task) => void };

export function TasksScreen({ view, api, onEdit }: Props) {
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [deleting, setDeleting] = useState(false);

  const connected = view.status === 'connected';
  const step = nextStep(view, view.username, 'TASK');
  const running = view.machine?.run?.taskId;
  const ready = step === null && view.machine?.state === 'IDLE' && !view.pending;

  async function load() {
    const reply = await api.ask({ type: 'listTasks' });
    setError(reply.ok ? null : replyText(reply));
    if (reply.ok) setTasks(reply.data);
  }
  // Also after a reconnection: the list may have changed meanwhile.
  useEffect(() => {
    if (connected) load();
  }, [connected]);

  function select(id: number) {
    setDeleting(false);
    setSelected(id === selected ? null : id);
  }

  async function remove(taskId: number) {
    setDeleting(false);
    await api.act({ type: 'deleteTask', taskId });
    load();
  }

  function details(task: Task) {
    const busy = view.pending || !connected || running === task.id;
    if (deleting) {
      return (
        <>
          <Body style={styles.bad}>{`למחוק את "${task.name}"? ההיסטוריה שלה תישאר.`}</Body>
          <View style={styles.buttons}>
            <Button style={styles.grow} kind="danger" label="מחיקה" accessibilityLabel="למחוק את המשימה" disabled={busy} onPress={() => remove(task.id)} />
            <Button style={styles.grow} kind="plain" label="ביטול" onPress={() => setDeleting(false)} />
          </View>
        </>
      );
    }
    return (
      <>
        {task.actions === null ? (
          <Body style={styles.bad}>המשימה פגומה ואי אפשר להפעיל אותה</Body>
        ) : (
          task.actions.map((action, index) => <Body key={index}>{`${index + 1}. ${actionText(action)}`}</Body>)
        )}
        <View style={styles.buttons}>
          <Button
            style={styles.start}
            label="הפעלה"
            disabled={!ready || task.actions === null}
            onPress={() => {
              api.act({ type: 'startTask', taskId: task.id });
            }}
          />
          <Button style={styles.grow} kind="plain" label="עריכה" disabled={busy || task.actions === null} onPress={() => onEdit(task)} />
          <Button style={styles.grow} kind="plain" label="מחיקה" disabled={busy} onPress={() => setDeleting(true)} />
        </View>
      </>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.content}>
      {step && <NextStep step={step} view={view} api={api} />}
      <RunProgress view={view} />
      <View style={styles.buttons}>
        <Button style={styles.start} kind="dark" label="משימה חדשה" onPress={() => onEdit()} />
        <Button style={styles.grow} kind="plain" label="רענון" disabled={!connected} onPress={load} />
      </View>
      {error && <Card alert><Body>{error}</Body></Card>}
      {tasks?.length === 0 && <Card><Title>עוד אין משימות</Title></Card>}
      {tasks?.map((task) => (
        <Card key={task.id}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={task.name}
            accessibilityState={{ expanded: task.id === selected }}
            onPress={() => select(task.id)}
            style={styles.name}
          >
            <Title>{task.name}</Title>
            <Body style={styles.soft}>{task.actions ? countText(task.actions) : 'פגומה'}</Body>
          </Pressable>
          {task.id === selected && details(task)}
        </Card>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { gap: 10, paddingBottom: 12 },
  buttons: { flexDirection: 'row-reverse', gap: 10 },
  grow: { flex: 1 },
  start: { flex: 2 },
  name: { minHeight: 44, justifyContent: 'center' },
  soft: { color: colors.soft },
  bad: { color: colors.redDark },
});
