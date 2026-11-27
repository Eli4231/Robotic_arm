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
        <StatusBar style="light" />
        <SafeAreaView style={styles.content} edges={['bottom', 'left', 'right']}>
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
  safe: { flex: 1, backgroundColor: colors.blue },
  content: { flex: 1, backgroundColor: colors.white },
});
