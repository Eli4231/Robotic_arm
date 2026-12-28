import { useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { RunProgress } from '../components/RunProgress';
import { Body, Button, Card, Title } from '../components/ui';
import {
  addAction, changeAction, Draft, draftProblem, isChanged, MAX_ACTIONS, MAX_NAME, moveAction, removeAction,
} from '../draft';
import { newId } from '../server/client';
import { Action, Code } from '../server/protocol';
import { actionText, replyText } from '../server/text';
import { colors, fonts, hebrew } from '../theme';
import { MachineApi, MachineView } from '../useMachine';

type Props = {
  view: MachineView;
  api: MachineApi;
  draft: Draft;
  onChange: (draft: Draft | null) => void; // null closes the editor
  onTeach: (target: number | null) => void;
};

export function EditorScreen({ view, api, draft, onChange, onTeach }: Props) {
  const [error, setError] = useState<{ text: string; code?: Code | 'NO_ANSWER' } | null>(null);
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const { actions } = draft;
  const full = actions.length >= MAX_ACTIONS;

  function edit(next: Draft) {
    setError(null);
    onChange(next);
  }

  async function save(toSave: Draft) {
    const problem = draftProblem(toSave);
    if (problem) {
      setError({ text: problem });
      return;
    }
    const { id, version, name } = toSave;
    const task = { ...(id === undefined ? {} : { id, version }), name: name.trim(), actions: toSave.actions };
    // After a save without an answer, the same content goes out with the same id: if the first
    // one did arrive, the server answers with its result instead of creating a second task.
    const content = JSON.stringify(task);
    const requestId = toSave.attempt?.content === content ? toSave.attempt.requestId : newId();
    onChange({ ...toSave, attempt: { content, requestId } });
    setError(null);
    setSaving(true);
    const reply = await api.ask({ type: 'saveTask', ...task }, requestId);
    setSaving(false);
    if (reply.ok) {
      onChange(null);
      return;
    }
    if (reply.code !== 'NO_ANSWER') onChange({ ...toSave, attempt: undefined });
    setError({ text: reply.code === 'NO_ANSWER' ? 'השרת לא ענה. אפשר ללחוץ שוב על שמירה' : replyText(reply), code: reply.code });
  }

  const copy = (): Draft => ({
    ...draft, id: undefined, version: undefined, attempt: undefined, name: `${draft.name.trim().slice(0, MAX_NAME - 7)} (עותק)`,
  });

  function row(action: Action, index: number) {
    const number = index + 1;
    const replace = (next: Action) => edit(changeAction(draft, index, next));
    const small = (label: string, symbol: string, disabled: boolean, onPress: () => void) => (
      <Button style={styles.small} kind="plain" label={symbol} accessibilityLabel={label} disabled={disabled} onPress={onPress} />
    );
    return (
      <Card key={index} style={styles.row}>
        {action.type === 'move' ? (
          <View style={styles.line}>
            <Body style={styles.label}>{`${number}. תנועה אל`}</Body>
            <TextInput
              accessibilityLabel={`שם הנקודה בפעולה ${number}`}
              style={[styles.input, styles.grow]}
              value={action.name}
              maxLength={MAX_NAME}
              onChangeText={(name) => replace({ ...action, name })}
            />
          </View>
        ) : action.type === 'wait' ? (
          <View style={styles.line}>
            <Body style={styles.label}>{`${number}. המתנה`}</Body>
            <SecondsInput label={`שניות המתנה בפעולה ${number}`} ms={action.ms} onChange={(ms) => replace({ type: 'wait', ms })} />
            <Body>שניות</Body>
          </View>
        ) : (
          <Body style={styles.label}>{`${number}. ${actionText(action)}`}</Body>
        )}
        <View style={styles.line}>
          {small(`הזזת פעולה ${number} למעלה`, '▲', index === 0, () => edit(moveAction(draft, index, -1)))}
          {small(`הזזת פעולה ${number} למטה`, '▼', index === actions.length - 1, () => edit(moveAction(draft, index, 1)))}
          {small(`מחיקת פעולה ${number}`, '✕', false, () => edit(removeAction(draft, index)))}
          {(action.type === 'move' || (action.type === 'claw' && action.op === 'close')) && (
            <Button
              style={[styles.small, styles.grow]}
              kind="plain"
              label="עדכון מהזרוע"
              accessibilityLabel={`עדכון פעולה ${number} מהזרוע`}
              onPress={() => onTeach(index)}
            />
          )}
        </View>
      </Card>
    );
  }

  return (
    <View style={styles.screen} pointerEvents={saving ? 'none' : 'auto'}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {view.machine?.run && <RunProgress view={view} />}
        <Card>
          <Title>{draft.id === undefined ? 'משימה חדשה' : 'עריכת משימה'}</Title>
          <TextInput
            accessibilityLabel="שם המשימה"
            style={styles.input}
            value={draft.name}
            maxLength={MAX_NAME}
            placeholder="שם המשימה"
            placeholderTextColor="#6b7280"
            onChangeText={(name) => edit({ ...draft, name })}
          />
        </Card>
        {actions.map(row)}
        <Card>
          <Body style={styles.label}>{full ? `הגעתם ל-${MAX_ACTIONS} פעולות` : 'הוספת פעולה'}</Body>
          <Button label="הוספה מהזרוע" disabled={full} onPress={() => onTeach(null)} />
          <View style={styles.line}>
            <Button style={styles.grow} kind="plain" label="פתיחת צבת" disabled={full} onPress={() => edit(addAction(draft, { type: 'claw', op: 'open' }))} />
            <Button style={styles.grow} kind="plain" label="המתנה" disabled={full} onPress={() => edit(addAction(draft, { type: 'wait', ms: 1000 }))} />
          </View>
        </Card>
      </ScrollView>

      {error && (
        <Card alert>
          <Body>{error.text}</Body>
          {(error.code === 'VERSION_CONFLICT' || error.code === 'NOT_FOUND') && (
            <Button label="שמירה כמשימה חדשה" onPress={() => save(copy())} />
          )}
        </Card>
      )}
      {leaving ? (
        <Card>
          <Body>יש שינויים שלא נשמרו.</Body>
          <View style={styles.line}>
            <Button style={styles.grow} label="המשך עריכה" onPress={() => setLeaving(false)} />
            <Button style={styles.grow} kind="danger" label="לצאת בלי לשמור" onPress={() => onChange(null)} />
          </View>
        </Card>
      ) : (
        <View style={styles.line}>
          <Button style={styles.save} kind="dark" label={saving ? 'שומר...' : 'שמירה'} disabled={saving} onPress={() => save(draft)} />
          <Button style={styles.grow} kind="plain" label="ביטול עריכה" onPress={() => (isChanged(draft) ? setLeaving(true) : onChange(null))} />
        </View>
      )}
    </View>
  );
}

const toMs = (text: string) => (/^\d+(\.\d+)?$/.test(text.trim()) ? Math.round(Number(text) * 1000) : NaN);

// Keeps what was typed, even when it is not a number yet. NaN reaches the draft and blocks saving.
function SecondsInput({ label, ms, onChange }: { label: string; ms: number; onChange: (ms: number) => void }) {
  const [text, setText] = useState(String(ms / 1000));
  // The row now shows another action, because the order changed.
  const shown = Object.is(toMs(text), ms) ? text : Number.isNaN(ms) ? '' : String(ms / 1000);
  return (
    <TextInput
      accessibilityLabel={label}
      style={[styles.input, styles.seconds]}
      value={shown}
      keyboardType="decimal-pad"
      maxLength={6}
      onChangeText={(next) => {
        const typed = next.replace(',', '.');
        setText(typed);
        onChange(toMs(typed));
      }}
    />
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, gap: 8 },
  content: { gap: 8, paddingBottom: 8 },
  row: { padding: 10 },
  line: { flexDirection: 'row-reverse', alignItems: 'center', gap: 8 },
  label: { fontFamily: fonts.bold },
  input: { ...hebrew, minHeight: 44, backgroundColor: colors.white, borderRadius: 8, borderWidth: 2, borderColor: colors.keyEdge, paddingHorizontal: 10, fontFamily: fonts.body, fontSize: 16, color: colors.ink },
  seconds: { width: 84, textAlign: 'center' },
  small: { minWidth: 48 },
  grow: { flex: 1 },
  save: { flex: 2 },
});
