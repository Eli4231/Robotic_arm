import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Draft, MAX_ACTIONS, teachClaw, teachPoint } from '../draft';
import { isFresh } from '../server/guide';
import { countText } from '../server/text';
import { MachineView } from '../useMachine';
import { Body, Button, Card } from './ui';

const SETTLED_MS = 600;
const REPORTED_MS = 500;

// True once the arm has stood still for a while and the controller is still reporting it. The
// position arrives a little late, so right after a movement it is not yet where the arm really is.
// Measured on the server's clock: a stalled network must not count as standing still.
function useSettled(view: MachineView): boolean {
  const { machine } = view;
  const still = isFresh(view) && machine?.state === 'IDLE' && machine.positionKnown && machine.position;
  const key = still ? JSON.stringify(machine.position) : null;
  const now = Date.parse(machine?.serverTime ?? '');
  const [since, setSince] = useState<{ key: string; at: number } | null>(null);
  useEffect(() => setSince(key === null ? null : { key, at: now }), [key]);
  return since !== null && since.key === key && now - since.at >= SETTLED_MS && machine!.controllerAgeMs! <= REPORTED_MS;
}

type Props = { view: MachineView; draft: Draft; onChange: (draft: Draft) => void; onBack: () => void };

// Above the manual controls while a task is being edited: saves where the arm is now.
export function TeachPanel({ view, draft, onChange, onBack }: Props) {
  const settled = useSettled(view);
  const position = view.machine?.position;
  const target = draft.target === null ? undefined : draft.actions[draft.target];
  const disabled = !settled || !position || (!target && draft.actions.length >= MAX_ACTIONS);

  function teach(how: typeof teachPoint) {
    if (!position) return;
    onChange(how(draft, position));
    if (target) onBack();
  }

  return (
    <Card style={styles.card}>
      <View style={styles.row}>
        {target?.type !== 'claw' && (
          <Button
            style={styles.grow}
            label={target?.type === 'move' ? `עדכון המיקום של ${target.name}` : 'שמור נקודה'}
            disabled={disabled}
            onPress={() => teach(teachPoint)}
          />
        )}
        {target?.type !== 'move' && (
          <Button
            style={styles.grow}
            label={target ? 'עדכון רוחב הצבת' : 'שמור צבת'}
            accessibilityLabel={target ? 'עדכון רוחב הצבת' : 'שמור סגירת צבת'}
            disabled={disabled}
            onPress={() => teach(teachClaw)}
          />
        )}
        <Button kind="plain" label="לעריכה" accessibilityLabel="חזרה לעריכה" onPress={onBack} />
      </View>
      <Body numberOfLines={1}>{`${draft.name || 'משימה חדשה'}: ${countText(draft.actions)}${settled ? '' : ' · שומרים כשהזרוע עומדת'}`}</Body>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { padding: 8, gap: 4 },
  row: { flexDirection: 'row-reverse', gap: 8 },
  grow: { flex: 1, paddingHorizontal: 6 },
});
