import { TextStyle } from 'react-native';

// The look of an industrial teach pendant: safety-yellow shell, dark key panel, LCD readout.
// Red is reserved for stopping the arm and for errors.
export const colors = {
  shell: '#F2B807',
  shellDark: '#B98C00',
  panel: '#26343B',
  line: '#45575F',
  key: '#E8ECEA',
  keyEdge: '#8C9A99',
  ink: '#10181C',
  soft: '#4A5A52',
  lcd: '#C9D8C5',
  track: '#93A891',
  onPanel: '#E8ECEA',
  errorOnPanel: '#FFB0A8',
  green: '#17713A',
  amber: '#9A5B00',
  red: '#D3261C',
  redDark: '#8F150F',
  white: '#ffffff',
};

// Android ignores fontWeight on custom fonts, so each weight is its own family.
export const fonts = {
  title: 'Karantina_700Bold',
  body: 'IBMPlexSansHebrew_500Medium',
  bold: 'IBMPlexSansHebrew_700Bold',
};

// Hebrew text is aligned explicitly because the layout itself is not mirrored (see App.tsx).
export const hebrew: TextStyle = { textAlign: 'right', writingDirection: 'rtl' };
