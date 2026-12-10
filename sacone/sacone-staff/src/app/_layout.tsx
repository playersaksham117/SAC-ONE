import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SessionProvider } from '../lib/session';
import { colors } from '../ui/theme';

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <StatusBar style="dark" />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
          <Stack.Screen name="index" />
          <Stack.Screen name="server" />
          <Stack.Screen name="login" />
          <Stack.Screen name="firm" />
          <Stack.Screen name="scan-checkin" />
          <Stack.Screen name="checkin" />
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="payslip/[id]" options={{ headerShown: true, title: 'Payslip' }} />
        </Stack>
      </SessionProvider>
    </SafeAreaProvider>
  );
}
