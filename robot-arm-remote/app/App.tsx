import { IBMPlexSansHebrew_500Medium } from '@expo-google-fonts/ibm-plex-sans-hebrew/500Medium';
import { IBMPlexSansHebrew_700Bold } from '@expo-google-fonts/ibm-plex-sans-hebrew/700Bold';
import { Karantina_700Bold } from '@expo-google-fonts/karantina/700Bold';
import { useFonts } from 'expo-font';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { BackHandler, I18nManager, StyleSheet } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { ConnectScreen } from './src/screens/ConnectScreen';
import { ControlScreen } from './src/screens/ControlScreen';
import { colors } from './src/theme';
import { useRobot } from './src/useRobot';

// The layout is never mirrored, so the arrows keep their physical sides on a Hebrew phone too.
I18nManager.allowRTL(false);

export default function App() {
  const { snapshot, connect, disconnect, send, jog } = useRobot();
  const [controlling, setControlling] = useState(false);
  // Not waited for: until the fonts arrive (or if they fail) the system font is used.
  useFonts({ Karantina_700Bold, IBMPlexSansHebrew_500Medium, IBMPlexSansHebrew_700Bold });

  // Once connected, stay on the control screen even if the link drops (it shows the status).
  useEffect(() => {
    if (snapshot.status === 'connected') setControlling(true);
  }, [snapshot.status]);

  function back() {
    disconnect();
    setControlling(false);
  }

  useEffect(() => {
    if (!controlling) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      back();
      return true;
    });
    return () => subscription.remove();
  }, [controlling]);

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.safe} edges={['top']}>
        <StatusBar style="dark" />
        <SafeAreaView style={controlling ? styles.safe : styles.panel} edges={['bottom', 'left', 'right']}>
          {controlling ? (
            <ControlScreen snapshot={snapshot} jog={jog} send={send} onBack={back} />
          ) : (
            <ConnectScreen status={snapshot.status} onConnect={connect} />
          )}
        </SafeAreaView>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.shell },
  // The connect screen ends in the dark panel, which continues under the home indicator.
  panel: { flex: 1, backgroundColor: colors.panel },
});
