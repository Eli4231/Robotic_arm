import { StyleSheet, View } from 'react-native';
import { isFresh } from '../server/guide';
import { actionText, reasonText } from '../server/text';
import { colors } from '../theme';
import { MachineView } from '../useMachine';
import { Body, Card, Title } from './ui';

const RESULTS = { RUNNING: '', SUCCEEDED: 'הסתיימה', STOPPED: 'נעצרה', FAILED: 'נכשלה' };

// The running task, or how the last one ended.
export function RunProgress({ view }: { view: MachineView }) {
  const { machine } = view;
  if (!machine) return null;
  const { run, lastRun } = machine;

  if (run) {
    const done = (run.actionNumber - 1) / run.actionCount;
    return (
      <View testID="progress">
        <Card>
          {!isFresh(view) && <Body style={styles.bad}>המידע לא עדכני</Body>}
          <View style={[styles.run, !isFresh(view) && styles.old]}>
            <Title>{run.taskName}</Title>
            <Body>{`פעולה ${run.actionNumber} מתוך ${run.actionCount}`}</Body>
            <Body>{actionText(run.action)}</Body>
            <View style={styles.track}>
              <View testID="progress-bar" style={[styles.bar, { width: `${done * 100}%` }]} />
            </View>
          </View>
        </Card>
      </View>
    );
  }

  if (!lastRun || lastRun.result === 'RUNNING') return null;
  const succeeded = lastRun.result === 'SUCCEEDED';
  return (
    <View testID="progress">
      <Card>
        <Title style={!succeeded && styles.bad}>{`ההרצה האחרונה ${RESULTS[lastRun.result]}`}</Title>
        <Body>{lastRun.reason ? `${lastRun.taskName}: ${reasonText(lastRun.reason)}` : lastRun.taskName}</Body>
        {succeeded && <Body>כל הפקודות נשלחו ובוצעו. אין חיישן שמודד את התוצאה, לכן בדקו אותה בעין.</Body>}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  run: { gap: 6 },
  // Fills from the right, like the text.
  track: { height: 14, borderRadius: 7, backgroundColor: colors.track, flexDirection: 'row-reverse', overflow: 'hidden' },
  bar: { height: 14, backgroundColor: colors.green },
  bad: { color: colors.redDark },
  old: { opacity: 0.4 },
});
