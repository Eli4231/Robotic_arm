import { ComponentRef, useEffect, useRef, useState } from 'react';
import { GestureResponderEvent, Pressable, StyleSheet, Text, View } from 'react-native';
import { Gauges } from '../components/Gauges';
import { JogController } from '../jog';
import { JOINT_NAMES } from '../joints';
import { Arrow, arrowToJog, Vertical } from '../mapping';
import { measureInPage } from '../measure';
import { ArrowRects, contains, PadTracker, Rect } from '../padTouch';
import { Command } from '../protocol';
import { Snapshot, Status } from '../robotClient';
import { colors, fonts } from '../theme';

type Props = {
  snapshot: Snapshot;
  jog: JogController;
  send: (command: Command) => void;
  onBack: () => void;
};

const STATUS: Record<Status, { text: string; color: string }> = {
  connected: { text: 'מחובר', color: colors.green },
  connecting: { text: 'מתחבר', color: colors.amber },
  disconnected: { text: 'מנותק', color: colors.redDark },
  busy: { text: 'הרובוט תפוס', color: colors.amber },
};
const NEXT_VERTICAL: Record<Vertical, Vertical> = { shoulder: 'elbow', elbow: 'wristPitch', wristPitch: 'shoulder' };
const ARROWS: Record<Arrow, { label: string; symbol: string }> = {
  up: { label: 'למעלה', symbol: '▲' },
  down: { label: 'למטה', symbol: '▼' },
  left: { label: 'שמאלה', symbol: '◀︎' },
  right: { label: 'ימינה', symbol: '▶︎' },
  rollLeft: { label: 'סיבוב שמאלה', symbol: '↺' },
  rollRight: { label: 'סיבוב ימינה', symbol: '↻' },
};

export function ControlScreen({ snapshot, jog, send, onBack }: Props) {
  const [vertical, setVertical] = useState<Vertical>('shoulder');
  const { status, state } = snapshot;
  const connected = status === 'connected';
  const estop = state?.estop ?? false;
  const disabled = !connected || estop;

  // The whole pad is one touch responder, so every finger on it is followed.
  const tracker = useRef(new PadTracker()).current;
  const views = useRef<Partial<Record<Arrow, ComponentRef<typeof View> | null>>>({});
  const rects = useRef<ArrowRects>({});
  const estopView = useRef<ComponentRef<typeof View>>(null);
  const estopRect = useRef<Rect | null>(null);
  const heldRef = useRef<Arrow | null>(null);
  const [held, setHeld] = useState<Arrow | null>(null);

  useEffect(() => () => jog.cancel(), [jog]);

  // After a lost link or an emergency stop, a finger that is still down must be lifted first.
  useEffect(() => {
    if (!disabled) return;
    tracker.block();
    heldRef.current = null;
    setHeld(null);
  }, [disabled, tracker]);

  function hold(next: Arrow | null) {
    if (next === heldRef.current) return;
    heldRef.current = next;
    setHeld(next);
    if (!next) {
      jog.cancel();
      return;
    }
    const { joint, dir } = arrowToJog(next, vertical);
    jog.press(joint, dir);
  }

  function measureArrows() {
    for (const name of Object.keys(ARROWS) as Arrow[]) {
      const view = views.current[name];
      if (view) measureInPage(view, (rect) => (rects.current[name] = rect));
    }
    if (estopView.current) measureInPage(estopView.current, (rect) => (estopRect.current = rect));
  }

  function follow({ nativeEvent }: GestureResponderEvent, ended = false) {
    // On some platforms the lifted finger is still listed in touches.
    const lifted = new Set(ended ? nativeEvent.changedTouches.map((t) => t.identifier) : []);
    const next = tracker.update(
      nativeEvent.touches.filter((t) => !lifted.has(t.identifier)),
      rects.current,
    );
    if (disabled) tracker.block();
    else hold(next);
  }

  // While the pad owns the touches the stop button gets none of its own, so a second finger
  // on it is detected here.
  function touchStarted(event: GestureResponderEvent) {
    const onStop = event.nativeEvent.changedTouches.some((t) => contains(estopRect.current, t));
    if (onStop && !disabled) {
      toggleEstop();
      heldRef.current = null;
      setHeld(null);
    } else {
      follow(event);
    }
  }

  function letGo() {
    tracker.update([], rects.current);
    hold(null);
  }

  function arrow(name: Arrow) {
    return (
      <View
        ref={(view) => {
          views.current[name] = view;
        }}
        testID={`arrow-${name}`}
        collapsable={false}
        accessible
        accessibilityRole="button"
        accessibilityLabel={ARROWS[name].label}
        accessibilityState={{ disabled }}
        style={[styles.key, held === name && !disabled && styles.pressed, disabled && styles.disabled]}
      >
        <Text style={styles.symbol}>{ARROWS[name].symbol}</Text>
      </View>
    );
  }

  function clawButton(label: string, value: 'open' | 'close') {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={disabled}
        onPress={() => send({ cmd: 'claw', value })}
        style={({ pressed }) => [styles.claw, pressed && styles.clawPressed, disabled && styles.disabled]}
      >
        <Text style={styles.clawText}>{label}</Text>
      </Pressable>
    );
  }

  // A held arrow must not carry over to the newly selected joint.
  function selectVertical(next: Vertical) {
    tracker.block();
    hold(null);
    setVertical(next);
  }

  function toggleEstop() {
    if (!estop) {
      tracker.block();
      jog.cancel({ silent: true });
    }
    send({ cmd: estop ? 'resume' : 'estop' });
  }

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="חזרה" style={styles.headerSide} onPress={onBack}>
          <Text style={styles.back}>‹</Text>
        </Pressable>
        <Text style={styles.title}>שליטה ידנית</Text>
        <View style={styles.headerSide} />
      </View>

      <View style={styles.body}>
        <View style={styles.lcd}>
          <View style={styles.statusRow}>
            {estop && <Text style={styles.stopped}>הזרוע עצורה</Text>}
            <Text style={[styles.status, { color: STATUS[status].color }]}>{STATUS[status].text}</Text>
            <View style={[styles.dot, { backgroundColor: STATUS[status].color }]} />
          </View>
          <Gauges state={state} vertical={vertical} onSelect={selectVertical} />
        </View>

        <View
          testID="pad"
          style={styles.pad}
          onLayout={measureArrows}
          onStartShouldSetResponder={() => !disabled}
          onResponderTerminationRequest={() => false}
          onResponderGrant={(event) => {
            measureArrows();
            follow(event);
          }}
          onResponderStart={touchStarted}
          onResponderMove={(event) => follow(event)}
          onResponderEnd={(event) => follow(event, true)}
          onResponderRelease={letGo}
          onResponderTerminate={letGo}
        >
          <View style={styles.row}>{arrow('up')}</View>
          <View style={styles.row}>
            {arrow('left')}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="החלפת מפרק"
              onPress={() => selectVertical(NEXT_VERTICAL[vertical])}
              style={({ pressed }) => [styles.selector, pressed && styles.dim]}
            >
              <Text style={styles.joint}>{JOINT_NAMES[vertical]}</Text>
              <Text style={styles.hint}>החלפה</Text>
            </Pressable>
            {arrow('right')}
          </View>
          <View style={styles.row}>{arrow('down')}</View>
          <View style={styles.divider} />
          <View style={styles.row}>
            {arrow('rollLeft')}
            <View style={styles.rollLabel}>
              <Text style={styles.hint}>סיבוב כף</Text>
            </View>
            {arrow('rollRight')}
          </View>
        </View>

        <View style={styles.clawRow}>
          {clawButton('פתח', 'open')}
          {clawButton('סגור', 'close')}
        </View>

        <Pressable
          ref={estopView}
          testID="estop"
          onLayout={measureArrows}
          accessibilityRole="button"
          accessibilityLabel={estop ? 'המשך' : 'עצירת חירום'}
          disabled={!connected}
          onPress={toggleEstop}
          style={({ pressed }) => [
            styles.estop,
            estop && styles.resume,
            pressed && styles.dim,
            !connected && styles.offline,
          ]}
        >
          <Text style={styles.estopText}>{estop ? 'המשך' : 'עצירת\nחירום'}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.shell },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, height: 52 },
  headerSide: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, textAlign: 'center', fontFamily: fonts.title, fontSize: 38, color: colors.ink },
  back: { color: colors.ink, fontSize: 36, lineHeight: 40 },
  body: { flex: 1, paddingHorizontal: 12, paddingBottom: 8, gap: 8 },
  lcd: { backgroundColor: colors.lcd, borderRadius: 10, borderWidth: 3, borderColor: colors.ink, padding: 6 },
  statusRow: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 6, paddingHorizontal: 8 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  status: { fontFamily: fonts.bold, fontSize: 15, writingDirection: 'rtl' },
  stopped: { flex: 1, fontFamily: fonts.bold, fontSize: 15, color: colors.redDark, writingDirection: 'rtl' },
  // direction: 'ltr' keeps the right arrow on the right, whatever the phone's language.
  pad: { direction: 'ltr', flex: 1, justifyContent: 'center', gap: 8, paddingVertical: 10, backgroundColor: colors.panel, borderRadius: 18 },
  // Rows shrink on short screens so the stop button never leaves the screen.
  row: { flex: 1, maxHeight: 76, flexDirection: 'row', justifyContent: 'center', gap: 8 },
  key: { width: 96, borderRadius: 14, backgroundColor: colors.key, borderBottomWidth: 6, borderColor: colors.keyEdge, alignItems: 'center', justifyContent: 'center' },
  // A pressed key sinks and lights up.
  pressed: { backgroundColor: colors.shell, borderColor: colors.shellDark, borderBottomWidth: 2, transform: [{ translateY: 3 }] },
  selector: { width: 96, borderRadius: 14, borderWidth: 2, borderColor: colors.shell, alignItems: 'center', justifyContent: 'center' },
  dim: { opacity: 0.7 },
  disabled: { opacity: 0.35 },
  symbol: { fontSize: 32, color: colors.ink },
  joint: { fontFamily: fonts.bold, fontSize: 20, color: colors.shell },
  hint: { fontFamily: fonts.body, fontSize: 12, color: colors.onPanel },
  divider: { height: 1, marginHorizontal: 24, backgroundColor: colors.line },
  rollLabel: { width: 96, alignItems: 'center', justifyContent: 'center' },
  clawRow: { direction: 'ltr', flexDirection: 'row', gap: 10 },
  claw: { flex: 1, height: 52, borderRadius: 12, backgroundColor: colors.key, borderBottomWidth: 5, borderColor: colors.keyEdge, alignItems: 'center', justifyContent: 'center' },
  clawPressed: { backgroundColor: colors.white, borderBottomWidth: 2, transform: [{ translateY: 2 }] },
  clawText: { fontFamily: fonts.bold, fontSize: 20, color: colors.ink },
  // A round red mushroom button on yellow, like the emergency stop of a real machine.
  estop: { alignSelf: 'center', width: 92, height: 92, borderRadius: 46, backgroundColor: colors.red, borderWidth: 7, borderColor: colors.redDark, alignItems: 'center', justifyContent: 'center' },
  resume: { backgroundColor: colors.panel, borderColor: colors.ink },
  // Grey while there is no link: a stop button that cannot work must not look live.
  offline: { backgroundColor: '#7D8584', borderColor: '#5C6362' },
  estopText: { fontFamily: fonts.bold, fontSize: 17, lineHeight: 21, color: colors.white, textAlign: 'center', writingDirection: 'rtl' },
});
