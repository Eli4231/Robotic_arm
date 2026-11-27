import { StyleSheet, TextStyle } from 'react-native';

export const colors = {
  blue: '#174a86',
  accent: '#1f6fe0',
  panel: '#f3f5f9',
  border: '#d9dee8',
  text: '#111827',
  green: '#1e8e4e',
  red: '#e23b3b',
  amber: '#d97706',
  white: '#ffffff',
};

// Hebrew text is aligned explicitly because the layout itself is not mirrored (see App.tsx).
export const hebrew: TextStyle = { textAlign: 'right', writingDirection: 'rtl' };

export const shared = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.white },
  header: { backgroundColor: colors.blue, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, height: 60 },
  title: { flex: 1, color: colors.white, fontSize: 22, fontWeight: 'bold', textAlign: 'center' },
  headerSide: { width: 44, alignItems: 'center' },
});
