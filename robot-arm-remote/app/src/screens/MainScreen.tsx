import { ComponentRef, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusPanel } from '../components/StatusPanel';
import { TeachPanel } from '../components/TeachPanel';
import { Draft, newDraft } from '../draft';
import { inControl } from '../server/guide';
import { colors, fonts, hebrew } from '../theme';
import { MachineApi, MachineView } from '../useMachine';
import { ControlScreen } from './ControlScreen';
import { EditorScreen } from './EditorScreen';
import { HistoryScreen } from './HistoryScreen';
import { TasksScreen } from './TasksScreen';

type Props = {
  view: MachineView;
  api: MachineApi;
  draft: Draft | null; // the task being edited, if any
  setDraft: (draft: Draft | null) => void;
  onLogout: () => void;
};

type Tab = 'manual' | 'tasks' | 'history';
// In the order they are read, from the right.
const TABS: [Tab, string][] = [['manual', 'ידני'], ['tasks', 'משימות'], ['history', 'היסטוריה']];

export function MainScreen({ view, api, draft, setDraft, onLogout }: Props) {
  const stopView = useRef<ComponentRef<typeof View>>(null);
  const [tab, setTab] = useState<Tab>('manual');
  const { status, machine, notice } = view;
  const canStop = status === 'connected' && !!machine && machine.state !== 'OFFLINE';

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="יציאה" style={styles.logout} onPress={onLogout}>
          <Text style={styles.logoutText}>יציאה</Text>
        </Pressable>
        <View style={styles.tabs}>
          {TABS.map(([name, label]) => (
            <Pressable
              key={name}
              accessibilityRole="tab"
              accessibilityLabel={label}
              accessibilityState={{ selected: tab === name }}
              style={[styles.tab, tab === name && styles.current]}
              onPress={() => setTab(name)}
            >
              <Text style={[styles.tabText, tab === name && styles.currentText]}>{label}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <View style={styles.body}>
        <StatusPanel view={view} />
        {notice && (
          <Pressable accessibilityRole="alert" style={styles.notice} onPress={api.dismiss}>
            <Text style={styles.noticeText}>{notice}</Text>
          </Pressable>
        )}
        {tab === 'manual' && draft && (
          <TeachPanel view={view} draft={draft} onChange={setDraft} onBack={() => setTab('tasks')} />
        )}
        {tab === 'manual' && <ControlScreen view={view} api={api} stopView={stopView} canStop={canStop} teaching={draft !== null} />}
        {tab === 'history' && <HistoryScreen view={view} api={api} />}
        {tab === 'tasks' && !draft && (
          <TasksScreen view={view} api={api} onEdit={(task) => setDraft(newDraft(task))} />
        )}
        {tab === 'tasks' && draft && (
          <EditorScreen
            view={view}
            api={api}
            draft={draft}
            onChange={setDraft}
            onTeach={(target) => {
              setDraft({ ...draft, target });
              setTab('manual');
            }}
          />
        )}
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
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, height: 52 },
  logout: { width: 52, height: 44, justifyContent: 'center' },
  logoutText: { fontFamily: fonts.bold, fontSize: 15, color: colors.ink },
  tabs: { flex: 1, flexDirection: 'row-reverse', gap: 4 },
  tab: { paddingHorizontal: 12, height: 44, borderRadius: 10, justifyContent: 'center' },
  current: { backgroundColor: colors.panel },
  tabText: { fontFamily: fonts.title, fontSize: 28, color: colors.ink },
  currentText: { color: colors.shell },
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
