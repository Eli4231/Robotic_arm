import { ComponentRef, useEffect, useRef, useState } from 'react';
import { GestureResponderEvent, Pressable, StyleSheet, Text, View } from 'react-native';
import { JogController } from '../jog';
import { Arrow, arrowToJog, Vertical } from '../mapping';
import { measureInPage } from '../measure';
import { ArrowRects, contains, PadTracker, Rect } from '../padTouch';
import { Command } from '../protocol';
import { Snapshot, Status } from '../robotClient';
import { colors, shared } from '../theme';

type Props = {
  snapshot: Snapshot;
  jog: JogController;
  send: (command: Command) => void;
  onBack: () => void;
};

const STATUS: Record<Status, { text: string; color: string }> = {
  connected: { text: 'מחובר', color: colors.green },
  connecting: { text: 'מתחבר', color: colors.amber },
  disconnected: { text: 'מנותק', color: colors.red },
  busy: { text: 'הרובוט תפוס', color: colors.amber },
};
const VERTICAL_NAMES: Record<Vertical, string> = { shoulder: 'כתף', elbow: 'מרפק', wristPitch: 'הטיה' };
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

  function clawButton(label: string, value: 'open' | 'close', color: string) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={disabled}
        onPress={() => send({ cmd: 'claw', value })}
        style={({ pressed }) => [styles.claw, { backgroundColor: color }, pressed && styles.dim, disabled && styles.disabled]}
      >
        <Text style={styles.clawText}>{label}</Text>
      </Pressable>
    );
  }

  function toggleVertical() {
    tracker.block();
    hold(null);
    setVertical((v) => NEXT_VERTICAL[v]);
  }

  function toggleEstop() {
    if (!estop) {
      tracker.block();
      jog.cancel({ silent: true });
    }
    send({ cmd: estop ? 'resume' : 'estop' });
  }

  return (
    <View style={shared.screen}>
      <View style={shared.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="חזרה" style={shared.headerSide} onPress={onBack}>
          <Text style={styles.back}>‹</Text>
        </Pressable>
        <Text style={shared.title}>שליטה ידנית</Text>
        <View style={shared.headerSide} />
      </View>

      <View style={styles.body}>
        <View style={styles.statusRow}>
          <View style={[styles.dot, { backgroundColor: STATUS[status].color }]} />
          <Text style={styles.status}>{STATUS[status].text}</Text>
        </View>
        <Text style={styles.angles}>
          {state
            ? `בסיס ${state.base}  ·  כתף ${state.shoulder}  ·  מרפק ${state.elbow}  ·  הטיה ${state.wristPitch}  ·  סיבוב ${state.wristRoll}  ·  צבת ${state.claw}`
            : ' '}
        </Text>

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
              onPress={toggleVertical}
              style={({ pressed }) => [styles.key, pressed && styles.pressed]}
            >
              <Text style={styles.joint}>{VERTICAL_NAMES[vertical]}</Text>
              <Text style={styles.hint}>החלפה</Text>
            </Pressable>
            {arrow('right')}
          </View>
          <View style={styles.row}>{arrow('down')}</View>
          <View style={styles.row}>
            {arrow('rollLeft')}
            <Text style={[styles.hint, styles.rollLabel]}>סיבוב כף</Text>
            {arrow('rollRight')}
          </View>
        </View>

        <View style={styles.clawRow}>
          {clawButton('פתח', 'open', colors.green)}
          {clawButton('סגור', 'close', colors.red)}
        </View>

        <Pressable
          ref={estopView}
          testID="estop"
          onLayout={measureArrows}
          accessibilityRole="button"
          accessibilityLabel={estop ? 'המשך' : 'עצירת חירום'}
          disabled={!connected}
          onPress={toggleEstop}
          style={[styles.estop, estop && styles.resume, !connected && styles.disabled]}
        >
          <Text style={styles.clawText}>{estop ? 'המשך' : 'עצירת חירום'}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  back: { color: colors.white, fontSize: 34, lineHeight: 38 },
  body: { flex: 1, padding: 16, gap: 12 },
  statusRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8 },
  dot: { width: 12, height: 12, borderRadius: 6 },
  status: { fontSize: 18, color: colors.text, writingDirection: 'rtl' },
  angles: { textAlign: 'center', fontSize: 13, color: '#6b7280', writingDirection: 'rtl' },
  // direction: 'ltr' keeps the right arrow on the right, whatever the phone's language.
  pad: { direction: 'ltr', flex: 1, justifyContent: 'center', gap: 10, backgroundColor: colors.panel, borderRadius: 14 },
  row: { flexDirection: 'row', justifyContent: 'center', gap: 10 },
  key: { width: 90, height: 70, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  pressed: { backgroundColor: '#dbe8fb' },
  dim: { opacity: 0.7 },
  disabled: { opacity: 0.35 },
  symbol: { fontSize: 34, color: colors.blue },
  joint: { fontSize: 20, fontWeight: 'bold', color: colors.blue },
  hint: { fontSize: 12, color: '#6b7280' },
  rollLabel: { width: 90, textAlign: 'center', alignSelf: 'center' },
  clawRow: { direction: 'ltr', flexDirection: 'row', gap: 12 },
  claw: { flex: 1, borderRadius: 12, paddingVertical: 22, alignItems: 'center' },
  clawText: { color: colors.white, fontSize: 22, fontWeight: 'bold' },
  estop: { backgroundColor: '#991b1b', borderRadius: 12, paddingVertical: 16, alignItems: 'center' },
  resume: { backgroundColor: colors.accent },
});
