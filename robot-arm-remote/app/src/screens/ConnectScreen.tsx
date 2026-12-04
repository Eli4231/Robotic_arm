import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { toRobotUrl } from '../protocol';
import { Status } from '../robotClient';
import { colors, fonts, hebrew } from '../theme';

const HOST_KEY = 'robotHost';

type Props = { status: Status; onConnect: (url: string) => void };

export function ConnectScreen({ status, onConnect }: Props) {
  const [host, setHost] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem(HOST_KEY)
      .then((saved) => saved && setHost((typed) => typed || saved))
      .catch(() => {});
  }, []);

  // Remembered across retries, so the error doesn't flicker while reconnecting.
  useEffect(() => {
    if (attempted && status === 'disconnected') setFailed(true);
  }, [attempted, status]);

  function connect() {
    const url = toRobotUrl(host);
    setInvalid(!url);
    setFailed(false);
    setAttempted(!!url);
    if (!url) return;
    AsyncStorage.setItem(HOST_KEY, host.trim()).catch(() => {});
    onConnect(url);
  }

  let message = '';
  if (invalid) message = 'כתובת לא תקינה';
  else if (status === 'busy') message = 'הרובוט תפוס';
  else if (failed) message = 'אין חיבור לרובוט';
  else if (status === 'connecting') message = 'מתחבר...';

  return (
    <View style={styles.screen}>
      <View style={styles.nameplate}>
        <Text style={styles.name}>ממחזר חכם</Text>
        <Text style={styles.about}>שלט לזרוע רובוטית עם שישה מפרקים</Text>
      </View>
      <View style={styles.panel}>
        <Text style={styles.label}>כתובת IP</Text>
        <TextInput
          accessibilityLabel="כתובת IP"
          style={styles.input}
          value={host}
          onChangeText={setHost}
          onSubmitEditing={connect}
          placeholder="לדוגמה: 192.168.1.5"
          placeholderTextColor="#9ca3af"
          keyboardType={Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'phone-pad'}
          autoCorrect={false}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="התחבר"
          style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
          onPress={connect}
        >
          <Text style={styles.buttonText}>התחבר</Text>
        </Pressable>
        <Text style={styles.message}>{message}</Text>
        <Text style={styles.help}>הטלפון והזרוע צריכים להיות על אותה רשת Wi-Fi. הכתובת מופיעה ב-Serial Monitor.</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.shell },
  nameplate: { paddingHorizontal: 24, paddingTop: 40, paddingBottom: 28 },
  name: { ...hebrew, fontFamily: fonts.title, fontSize: 76, lineHeight: 80, color: colors.ink },
  about: { ...hebrew, fontFamily: fonts.body, fontSize: 17, color: colors.ink },
  panel: { flex: 1, backgroundColor: colors.panel, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 24, gap: 14 },
  label: { ...hebrew, fontFamily: fonts.bold, fontSize: 16, color: colors.onPanel },
  // The address is typed into the pendant's LCD. It stays light enough for the grey placeholder
  // to read as an example and not as a typed address.
  input: { backgroundColor: colors.key, borderRadius: 10, borderWidth: 3, borderColor: colors.ink, padding: 14, fontFamily: fonts.body, fontSize: 22, textAlign: 'center', color: colors.ink },
  button: { backgroundColor: colors.shell, borderRadius: 14, borderBottomWidth: 6, borderColor: colors.shellDark, padding: 14, alignItems: 'center' },
  buttonPressed: { borderBottomWidth: 2, transform: [{ translateY: 3 }] },
  buttonText: { fontFamily: fonts.bold, fontSize: 21, color: colors.ink },
  message: { minHeight: 26, textAlign: 'center', fontFamily: fonts.bold, fontSize: 17, color: colors.errorOnPanel, writingDirection: 'rtl' },
  help: { ...hebrew, fontFamily: fonts.body, fontSize: 13, lineHeight: 20, color: colors.onPanel },
});
