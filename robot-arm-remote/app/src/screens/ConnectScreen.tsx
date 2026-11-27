import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { toRobotUrl } from '../protocol';
import { Status } from '../robotClient';
import { colors, hebrew, shared } from '../theme';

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
    <View style={shared.screen}>
      <View style={shared.header}>
        <Text style={shared.title}>ממחזר חכם</Text>
      </View>
      <View style={styles.body}>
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
        <Pressable accessibilityRole="button" accessibilityLabel="התחבר" style={styles.button} onPress={connect}>
          <Text style={styles.buttonText}>התחבר</Text>
        </Pressable>
        <Text style={styles.message}>{message}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { padding: 20, gap: 12 },
  label: { ...hebrew, fontSize: 18, fontWeight: 'bold', color: colors.text },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: 14, fontSize: 20, textAlign: 'center', color: colors.text },
  button: { backgroundColor: colors.blue, borderRadius: 10, padding: 16, alignItems: 'center' },
  buttonText: { color: colors.white, fontSize: 20, fontWeight: 'bold' },
  message: { textAlign: 'center', fontSize: 17, color: colors.red },
});
