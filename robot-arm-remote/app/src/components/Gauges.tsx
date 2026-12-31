import { Pressable, StyleSheet, Text, View } from 'react-native';
import { fraction, Joint, JOINT_NAMES } from '../joints';
import { arrowToJog, Vertical } from '../mapping';
import { Position } from '../server/protocol';
import { colors, fonts, hebrew } from '../theme';

type Props = {
  position: Position | null;
  vertical: Vertical;
  onSelect: (vertical: Vertical) => void;
};

// Rows read right to left, like the Hebrew names (the layout itself is not mirrored).
const ROWS: [Joint, Joint][] = [
  ['shoulder', 'base'],
  ['wristPitch', 'elbow'],
  ['claw', 'wristRoll'],
];
const isVertical = (joint: Joint): joint is Vertical =>
  joint === 'shoulder' || joint === 'elbow' || joint === 'wristPitch';

// One gauge per joint: where it is inside its calibrated range. Tapping the gauge of a joint
// that the up/down arrows can drive selects it.
export function Gauges({ position, vertical, onSelect }: Props) {
  // A gauge is mirrored when its right arrow lowers the pulse, so the marker follows the arrow.
  // This is read from the arrow mapping: reversing a direction there reverses the gauge too.
  function place(joint: Joint, value: number) {
    const at = fraction(joint, value);
    // The arrow that moves the marker right: the right arrow, the right roll arrow, or ▲ for the vertical joints.
    const sign = joint === 'base' ? arrowToJog('right', vertical).dir
      : joint === 'wristRoll' ? arrowToJog('rollRight', vertical).dir
      : isVertical(joint) ? arrowToJog('up', joint).dir
      : 1;
    return (sign < 0 ? 1 - at : at) * 100;
  }

  function gauge(joint: Joint) {
    const selected = joint === vertical;
    return (
      <Pressable
        key={joint}
        testID={`gauge-${joint}`}
        accessibilityRole={isVertical(joint) ? 'button' : undefined}
        accessibilityLabel={isVertical(joint) ? `בחירת ${JOINT_NAMES[joint]}` : JOINT_NAMES[joint]}
        accessibilityState={isVertical(joint) ? { selected } : undefined}
        disabled={!isVertical(joint)}
        onPress={() => isVertical(joint) && onSelect(joint)}
        style={[styles.gauge, selected && styles.selected]}
      >
        <Text style={[styles.name, selected && styles.selectedText]}>{JOINT_NAMES[joint]}</Text>
        <View style={[styles.track, selected && styles.selectedTrack]}>
          {position && (
            <View
              testID={`marker-${joint}`}
              style={[
                styles.marker,
                selected && styles.selectedMarker,
                { left: `${place(joint, position[joint])}%` },
              ]}
            />
          )}
        </View>
      </Pressable>
    );
  }

  return (
    <View style={styles.grid}>
      {ROWS.map((row) => (
        <View key={row[0]} style={styles.row}>
          {row.map(gauge)}
        </View>
      ))}
    </View>
  );
}

const MARKER = 8;

const styles = StyleSheet.create({
  grid: { gap: 2 },
  row: { flexDirection: 'row', gap: 8 },
  gauge: { flex: 1, borderRadius: 6, paddingHorizontal: 8, paddingBottom: 7, paddingTop: 1 },
  selected: { backgroundColor: colors.ink },
  name: { ...hebrew, fontFamily: fonts.body, fontSize: 13, color: colors.ink },
  selectedText: { color: colors.lcd },
  // Padded by half a marker so it stays inside the track at both ends.
  track: { height: 4, borderRadius: 2, backgroundColor: colors.track, marginHorizontal: MARKER / 2 },
  selectedTrack: { backgroundColor: colors.line },
  marker: { position: 'absolute', top: -5, width: MARKER, height: 14, marginLeft: -MARKER / 2, borderRadius: 2, backgroundColor: colors.ink },
  selectedMarker: { backgroundColor: colors.shell },
});
