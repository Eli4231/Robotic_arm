import { ComponentRef, RefObject, useEffect, useRef, useState } from 'react';
import { GestureResponderEvent, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Gauges } from '../components/Gauges';
import { NextStep } from '../components/NextStep';
import { JOINT_NAMES } from '../joints';
import { Arrow, arrowToJog, Vertical } from '../mapping';
import { measureInPage } from '../measure';
import { ArrowRects, contains, PadTracker, Rect } from '../padTouch';
import { isFresh, nextStep } from '../server/guide';
import { colors, fonts } from '../theme';
import { MachineApi, MachineView } from '../useMachine';

type Props = {
  view: MachineView;
  api: MachineApi;
  stopView: RefObject<ComponentRef<typeof View> | null>; // the stop button, outside this screen
  canStop: boolean;
  teaching: boolean; // the teach panel is above and takes some of the height
};

// Below this the arrows are too small to hold while teaching, so the gauges make room for them.
const SHORT_SCREEN = 760;

const NEXT_VERTICAL: Record<Vertical, Vertical> = { shoulder: 'elbow', elbow: 'wristPitch', wristPitch: 'shoulder' };
const ARROWS: Record<Arrow, { label: string; symbol: string }> = {
  up: { label: 'למעלה', symbol: '▲' },
  down: { label: 'למטה', symbol: '▼' },
  left: { label: 'שמאלה', symbol: '◀︎' },
  right: { label: 'ימינה', symbol: '▶︎' },
  rollLeft: { label: 'סיבוב שמאלה', symbol: '↺' },
  rollRight: { label: 'סיבוב ימינה', symbol: '↻' },
  clawOpen: { label: 'פתח', symbol: 'פתח' },
  clawClose: { label: 'סגור', symbol: 'סגור' },
};

export function ControlScreen({ view, api, stopView, canStop, teaching }: Props) {
  const { jog } = api;
  const [vertical, setVertical] = useState<Vertical>('shoulder');
  const { height } = useWindowDimensions();
  const showGauges = !teaching || height >= SHORT_SCREEN;
  const step = nextStep(view, view.username, 'MANUAL');
  const disabled = step !== null;

  // The whole pad is one touch responder, so every finger on it is followed.
  const tracker = useRef(new PadTracker()).current;
  const views = useRef<Partial<Record<Arrow, ComponentRef<typeof View> | null>>>({});
  const rects = useRef<ArrowRects>({});
  const stopRect = useRef<Rect | null>(null);
  const heldRef = useRef<Arrow | null>(null);
  const [held, setHeld] = useState<Arrow | null>(null);

  useEffect(() => () => jog.cancel(), [jog]);

  // After a lost link, a stop or a refusal, a finger that is still down must be lifted first.
  function letFingersGo() {
    jog.cancel();
    tracker.block();
    heldRef.current = null;
    setHeld(null);
  }
  useEffect(() => {
    if (disabled || view.jogRefusals > 0) letFingersGo();
  }, [disabled, view.jogRefusals]);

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
    if (stopView.current) measureInPage(stopView.current, (rect) => (stopRect.current = rect));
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
    const onStop = event.nativeEvent.changedTouches.some((t) => contains(stopRect.current, t));
    if (onStop && canStop) {
      api.stop();
      letFingersGo();
    } else {
      follow(event);
    }
  }

  function letGo() {
    tracker.update([], rects.current);
    hold(null);
  }

  // A key that moves the arm for as long as a finger is on it.
  function arrow(name: Arrow) {
    const claw = name === 'clawOpen' || name === 'clawClose';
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
        style={[claw ? styles.claw : styles.key, held === name && !disabled && styles.pressed, disabled && styles.disabled]}
      >
        <Text style={claw ? styles.clawText : styles.symbol}>{ARROWS[name].symbol}</Text>
      </View>
    );
  }

  // A held arrow must not carry over to the newly selected joint.
  function selectVertical(next: Vertical) {
    tracker.block();
    hold(null);
    setVertical(next);
  }

  return (
    <View style={styles.screen}>
      {showGauges && (
        <View style={[styles.lcd, !isFresh(view) && styles.disabled]}>
          <Gauges position={view.machine?.positionKnown ? view.machine.position : null} vertical={vertical} onSelect={selectVertical} />
        </View>
      )}

      {/* One touch responder for every hold-to-move key, claw included. */}
      <View
        testID="pad"
        style={styles.controls}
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
        <View style={styles.pad}>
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
          {arrow('clawOpen')}
          {arrow('clawClose')}
        </View>
        {/* Covers the pad instead of replacing it, so the keys never shift under a finger. */}
        {step && (
          <View style={styles.cover}>
            <NextStep step={step} view={view} api={api} />
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, gap: 8 },
  lcd: { backgroundColor: colors.lcd, borderRadius: 10, borderWidth: 3, borderColor: colors.ink, padding: 6 },
  // direction: 'ltr' keeps the right arrow on the right, whatever the phone's language.
  controls: { direction: 'ltr', flex: 1, gap: 8 },
  pad: { flex: 1, justifyContent: 'center', gap: 8, paddingVertical: 10, backgroundColor: colors.panel, borderRadius: 18 },
  // Rows shrink on short screens so the claw keys never leave the screen.
  row: { flex: 1, maxHeight: 76, flexDirection: 'row', justifyContent: 'center', gap: 8 },
  key: { width: 96, borderRadius: 14, backgroundColor: colors.key, borderBottomWidth: 6, borderColor: colors.keyEdge, alignItems: 'center', justifyContent: 'center' },
  // A pressed key sinks and lights up.
  pressed: { backgroundColor: colors.shell, borderColor: colors.shellDark, borderBottomWidth: 2, transform: [{ translateY: 3 }] },
  selector: { width: 96, borderRadius: 14, borderWidth: 2, borderColor: colors.shell, alignItems: 'center', justifyContent: 'center' },
  cover: { ...StyleSheet.absoluteFill, justifyContent: 'center', padding: 14, borderRadius: 18, backgroundColor: 'rgba(38, 52, 59, 0.85)' },
  dim: { opacity: 0.7 },
  disabled: { opacity: 0.35 },
  symbol: { fontSize: 32, color: colors.ink },
  joint: { fontFamily: fonts.bold, fontSize: 20, color: colors.shell },
  hint: { fontFamily: fonts.body, fontSize: 12, color: colors.onPanel },
  divider: { height: 1, marginHorizontal: 24, backgroundColor: colors.line },
  rollLabel: { width: 96, alignItems: 'center', justifyContent: 'center' },
  clawRow: { flexDirection: 'row', gap: 10 },
  claw: { flex: 1, height: 52, borderRadius: 12, backgroundColor: colors.key, borderBottomWidth: 5, borderColor: colors.keyEdge, alignItems: 'center', justifyContent: 'center' },
  clawText: { fontFamily: fonts.bold, fontSize: 20, color: colors.ink },
});
