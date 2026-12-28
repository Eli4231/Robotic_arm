import { ReactNode } from 'react';
import { Pressable, StyleProp, StyleSheet, Text, TextStyle, View, ViewStyle } from 'react-native';
import { colors, fonts, hebrew } from '../theme';

type ButtonProps = {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  kind?: 'main' | 'dark' | 'plain' | 'danger';
  style?: StyleProp<ViewStyle>;
  // For a button whose text alone is ambiguous, such as one in every row of a list.
  accessibilityLabel?: string;
};

export function Button({ label, onPress, disabled = false, kind = 'main', style, accessibilityLabel = label }: ButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => {
        onPress();
      }}
      style={({ pressed }) => [styles.button, styles[kind], pressed && styles.pressed, disabled && styles.disabled, style]}
    >
      <Text style={[styles.label, kind === 'danger' && styles.dangerLabel, kind === 'dark' && styles.darkLabel]}>{label}</Text>
    </Pressable>
  );
}

export function Card({ children, alert, style }: { children: ReactNode; alert?: boolean; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, alert && styles.alert, style]}>{children}</View>;
}

export function Title({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[styles.title, style]}>{children}</Text>;
}

export function Body({ children, style, numberOfLines }: { children: ReactNode; style?: StyleProp<TextStyle>; numberOfLines?: number }) {
  return <Text numberOfLines={numberOfLines} style={[styles.body, style]}>{children}</Text>;
}

const styles = StyleSheet.create({
  button: { minHeight: 46, borderRadius: 12, borderBottomWidth: 5, paddingHorizontal: 14, paddingVertical: 8, alignItems: 'center', justifyContent: 'center' },
  main: { backgroundColor: colors.shell, borderColor: colors.shellDark },
  // The main button where the background itself is yellow.
  dark: { backgroundColor: colors.panel, borderColor: colors.ink },
  plain: { backgroundColor: colors.key, borderColor: colors.keyEdge },
  danger: { backgroundColor: colors.red, borderColor: colors.redDark },
  pressed: { borderBottomWidth: 2, transform: [{ translateY: 2 }] },
  disabled: { opacity: 0.4 },
  label: { fontFamily: fonts.bold, fontSize: 17, color: colors.ink, textAlign: 'center', writingDirection: 'rtl' },
  darkLabel: { color: colors.shell },
  dangerLabel: { color: colors.white },
  card: { backgroundColor: colors.key, borderRadius: 14, padding: 14, gap: 8 },
  alert: { borderWidth: 3, borderColor: colors.red },
  title: { ...hebrew, fontFamily: fonts.bold, fontSize: 19, color: colors.ink },
  body: { ...hebrew, fontFamily: fonts.body, fontSize: 15, lineHeight: 22, color: colors.ink },
});
