import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, TextInputProps, View } from 'react-native';
import { Button } from '../components/ui';
import { toServerUrl } from '../server/address';
import { Login, View as ServerView } from '../server/client';
import { reasonText } from '../server/text';
import { colors, fonts, hebrew } from '../theme';

const ADDRESS_KEY = 'serverAddress';
const USERNAME_KEY = 'username';

type Props = { view: ServerView; onLogin: (login: Login) => void };

export function LoginScreen({ view: { status, problem }, onLogin }: Props) {
  const [address, setAddress] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState(''); // never stored
  const [invalid, setInvalid] = useState<string | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const fill = (key: string, set: (change: (typed: string) => string) => void) =>
      AsyncStorage.getItem(key).then((saved) => saved && set((typed) => typed || saved)).catch(() => {});
    fill(ADDRESS_KEY, setAddress);
    fill(USERNAME_KEY, setUsername);
  }, []);

  // Remembered across retries, so the error doesn't flicker while reconnecting.
  useEffect(() => {
    if (attempted && status === 'disconnected') setFailed(true);
  }, [attempted, status]);

  function login() {
    const url = toServerUrl(address);
    const name = username.trim();
    const wrong = !url ? 'כתובת לא תקינה' : !name || !password ? 'חסרים שם משתמש או סיסמה' : null;
    setInvalid(wrong);
    setFailed(false);
    setAttempted(!wrong);
    if (!url || wrong) return;
    AsyncStorage.setItem(ADDRESS_KEY, address.trim()).catch(() => {});
    AsyncStorage.setItem(USERNAME_KEY, name).catch(() => {});
    onLogin({ url, username: name, password });
  }

  let message = '';
  if (invalid) message = invalid;
  else if (problem) message = reasonText(problem);
  else if (failed) message = 'אין קשר לשרת';
  else if (status === 'connecting') message = 'מתחבר...';

  const field = (label: string, value: string, onChangeText: (text: string) => void, props: TextInputProps = {}) => (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        style={styles.input}
        value={value}
        onChangeText={onChangeText}
        onSubmitEditing={login}
        placeholderTextColor="#9ca3af"
        autoCapitalize="none"
        autoCorrect={false}
        {...props}
      />
    </View>
  );

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.nameplate}>
          <Text style={styles.name}>ממחזר חכם</Text>
          <Text style={styles.about}>ניהול זרוע רובוטית</Text>
        </View>
        <View style={styles.panel}>
          {field('כתובת השרת', address, setAddress, { placeholder: 'לדוגמה: 192.168.1.5', keyboardType: 'url' })}
          {field('שם משתמש', username, setUsername, { autoComplete: 'username' })}
          {field('סיסמה', password, setPassword, { secureTextEntry: true, autoComplete: 'current-password' })}
          <Text style={styles.message}>{message}</Text>
          <Button label="כניסה" onPress={login} />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.shell },
  content: { flexGrow: 1 },
  nameplate: { paddingHorizontal: 24, paddingTop: 32, paddingBottom: 24 },
  name: { ...hebrew, fontFamily: fonts.title, fontSize: 76, lineHeight: 80, color: colors.ink },
  about: { ...hebrew, fontFamily: fonts.body, fontSize: 17, color: colors.ink },
  panel: { flex: 1, backgroundColor: colors.panel, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 24, gap: 14 },
  field: { gap: 6 },
  label: { ...hebrew, fontFamily: fonts.bold, fontSize: 16, color: colors.onPanel },
  // Light enough for the grey placeholder to read as an example and not as typed text.
  input: { backgroundColor: colors.key, borderRadius: 10, borderWidth: 3, borderColor: colors.ink, padding: 12, fontFamily: fonts.body, fontSize: 20, textAlign: 'center', color: colors.ink },
  message: { minHeight: 26, textAlign: 'center', fontFamily: fonts.bold, fontSize: 17, color: colors.errorOnPanel, writingDirection: 'rtl' },
});
