import { IBMPlexSansHebrew_500Medium } from '@expo-google-fonts/ibm-plex-sans-hebrew/500Medium';
import { IBMPlexSansHebrew_700Bold } from '@expo-google-fonts/ibm-plex-sans-hebrew/700Bold';
import { Karantina_700Bold } from '@expo-google-fonts/karantina/700Bold';
import { useFonts } from 'expo-font';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { BackHandler, I18nManager, StyleSheet } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Draft } from './src/draft';
import { LoginScreen } from './src/screens/LoginScreen';
import { MainScreen } from './src/screens/MainScreen';
import { colors } from './src/theme';
import { useMachine } from './src/useMachine';

// The layout is never mirrored, so the arrows keep their physical sides on a Hebrew phone too.
I18nManager.allowRTL(false);

export default function App() {
  const { view, api } = useMachine();
  const { status, problem } = view;
  const [draft, setDraft] = useState<Draft | null>(null); // kept here so that a lost session doesn't lose it
  const [inside, setInside] = useState(false);
  // Not waited for: until the fonts arrive (or if they fail) the system font is used.
  useFonts({ Karantina_700Bold, IBMPlexSansHebrew_500Medium, IBMPlexSansHebrew_700Bold });

  // Once logged in, stay inside even if the link drops (the status shows it), unless the server
  // ended the session.
  useEffect(() => {
    if (status === 'connected') setInside(true);
    else if (problem) setInside(false);
  }, [status, problem]);

  function logOut() {
    api.disconnect();
    setInside(false);
  }

  useEffect(() => {
    if (!inside) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      logOut();
      return true;
    });
    return () => subscription.remove();
  }, [inside]);

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.safe} edges={['top']}>
        <StatusBar style="dark" />
        <SafeAreaView style={inside ? styles.safe : styles.panel} edges={['bottom', 'left', 'right']}>
          {inside ? (
            <MainScreen view={view} api={api} draft={draft} setDraft={setDraft} onLogout={logOut} />
          ) : (
            <LoginScreen view={view} onLogin={api.connect} />
          )}
        </SafeAreaView>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.shell },
  // The login screen ends in the dark panel, which continues under the home indicator.
  panel: { flex: 1, backgroundColor: colors.panel },
});
