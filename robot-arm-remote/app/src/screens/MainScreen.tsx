import { ComponentRef, useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusPanel } from '../components/StatusPanel';
import { inControl } from '../server/guide';
import { colors, fonts, hebrew } from '../theme';
import { MachineApi, MachineView } from '../useMachine';
import { ControlScreen } from './ControlScreen';

type Props = { view: MachineView; api: MachineApi; onLogout: () => void };

export function MainScreen({ view, api, onLogout }: Props) {
  const stopView = useRef<ComponentRef<typeof View>>(null);
  const { status, machine, notice } = view;
  const canStop = status === 'connected' && !!machine && machine.state !== 'OFFLINE';

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="יציאה" style={styles.logout} onPress={onLogout}>
          <Text style={styles.logoutText}>יציאה</Text>
        </Pressable>
        <Text style={styles.title}>שליטה ידנית</Text>
        <View style={styles.logout} />
      </View>

      <View style={styles.body}>
        <StatusPanel view={view} />
        {notice && (
          <Pressable accessibilityRole="alert" style={styles.notice} onPress={api.dismiss}>
            <Text style={styles.noticeText}>{notice}</Text>
          </Pressable>
        )}
        <ControlScreen view={view} api={api} stopView={stopView} canStop={canStop} />
      </View>

      <View style={styles.footer}>
        <View style={styles.side}>
          {inControl(view, view.username) && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="שחרור שליטה"
              style={styles.release}
              disabled={view.pending || status !== 'connected'}
              onPress={() => {
                api.act({ type: 'releaseControl' });
              }}
            >
              <Text style={styles.releaseText}>{'שחרור\nשליטה'}</Text>
            </Pressable>
          )}
        </View>
        <Pressable
          ref={stopView}
          testID="stop"
          accessibilityRole="button"
          accessibilityLabel="עצירה"
          accessibilityState={{ disabled: !canStop }}
          disabled={!canStop}
          onPress={() => {
            api.stop();
          }}
          style={({ pressed }) => [styles.stop, pressed && styles.dim, !canStop && styles.offline]}
        >
          <Text style={styles.stopText}>עצירה</Text>
        </Pressable>
        <View style={styles.side} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.shell },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, height: 48 },
  logout: { width: 64, height: 44, justifyContent: 'center' },
  logoutText: { fontFamily: fonts.bold, fontSize: 15, color: colors.ink },
  title: { flex: 1, textAlign: 'center', fontFamily: fonts.title, fontSize: 36, color: colors.ink },
  body: { flex: 1, paddingHorizontal: 12, gap: 8 },
  notice: { backgroundColor: colors.redDark, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  noticeText: { ...hebrew, fontFamily: fonts.bold, fontSize: 15, color: colors.white },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 16, paddingVertical: 8 },
  side: { width: 92 },
  release: { height: 56, borderRadius: 12, borderWidth: 2, borderColor: colors.ink, alignItems: 'center', justifyContent: 'center' },
  releaseText: { fontFamily: fonts.bold, fontSize: 14, lineHeight: 18, color: colors.ink, textAlign: 'center', writingDirection: 'rtl' },
  // A round red mushroom button on yellow, like the stop of a real machine.
  stop: { width: 84, height: 84, borderRadius: 42, backgroundColor: colors.red, borderWidth: 7, borderColor: colors.redDark, alignItems: 'center', justifyContent: 'center' },
  // Grey while it cannot work: it must not look live.
  offline: { backgroundColor: '#7D8584', borderColor: '#5C6362' },
  dim: { opacity: 0.7 },
  stopText: { fontFamily: fonts.bold, fontSize: 19, color: colors.white, textAlign: 'center', writingDirection: 'rtl' },
});
