import { StyleSheet, Text, View } from 'react-native';
import { inControl, isFresh } from '../server/guide';
import { MODES, STATES } from '../server/text';
import { colors, fonts } from '../theme';
import { MachineView } from '../useMachine';

// Always on screen: both connections, the machine's state and mode, and who is in control.
export function StatusPanel({ view }: { view: MachineView }) {
  const { status, machine } = view;
  const server = status === 'connected';
  const controller = server && !!machine && machine.state !== 'OFFLINE';
  const fresh = isFresh(view);
  const trouble = machine?.state === 'FAULT' || machine?.state === 'STOPPED';

  const link = (ok: boolean, text: string) => (
    <View style={styles.link}>
      <View style={[styles.dot, { backgroundColor: ok ? colors.green : colors.redDark }]} />
      <Text style={[styles.text, !ok && styles.bad]}>{text}</Text>
    </View>
  );

  return (
    <View testID="status" style={styles.lcd}>
      <View style={styles.row}>
        {link(server, server ? 'השרת מחובר' : status === 'connecting' ? 'מתחבר לשרת' : 'אין קשר לשרת')}
        {server && link(controller, controller ? 'הבקר מחובר' : 'הבקר מנותק')}
        {!fresh && <Text style={[styles.text, styles.bad]}>המידע לא עדכני</Text>}
      </View>
      {machine && (
        <View style={[styles.row, !fresh && styles.old]}>
          {machine.state !== 'OFFLINE' && (
            <Text style={[styles.state, trouble && styles.bad]}>{STATES[machine.state]}</Text>
          )}
          <Text style={styles.text}>{MODES[machine.mode]}</Text>
          <Text style={[styles.text, inControl(view, view.username) && styles.mine]} numberOfLines={1}>
            {machine.controlledBy === null ? 'אין מי ששולט' : `בשליטה: ${machine.controlledBy}`}
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  lcd: { backgroundColor: colors.lcd, borderRadius: 10, borderWidth: 3, borderColor: colors.ink, paddingHorizontal: 12, paddingVertical: 6, gap: 2 },
  // The layout is not mirrored, so rows of Hebrew are reversed by hand.
  row: { flexDirection: 'row-reverse', flexWrap: 'wrap', alignItems: 'center', columnGap: 14 },
  link: { flexDirection: 'row-reverse', alignItems: 'center', gap: 5 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  text: { fontFamily: fonts.body, fontSize: 14, color: colors.ink, writingDirection: 'rtl', flexShrink: 1 },
  state: { fontFamily: fonts.bold, fontSize: 18, color: colors.ink, writingDirection: 'rtl' },
  mine: { fontFamily: fonts.bold },
  bad: { fontFamily: fonts.bold, color: colors.redDark },
  old: { opacity: 0.4 },
});
