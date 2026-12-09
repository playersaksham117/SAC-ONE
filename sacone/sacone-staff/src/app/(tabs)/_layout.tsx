import { Redirect, Tabs } from 'expo-router';
import { Text } from 'react-native';
import { useSession } from '../../lib/session';
import { colors } from '../../ui/theme';
import { Loading } from '../../ui/kit';

const icon = (glyph: string) => ({ focused }: { focused: boolean }) => <Text style={{ fontSize: 20, opacity: focused ? 1 : 0.5 }}>{glyph}</Text>;

export default function TabsLayout() {
  const { ready, token, info } = useSession();
  if (!ready) return <Loading />; // screens must not call the API before the saved session is back
  if (!token) return <Redirect href="/login" />;
  if (info && !info.firm) return <Redirect href="/firm" />;
  return (
    <Tabs screenOptions={{ headerShown: false, tabBarActiveTintColor: colors.primary, tabBarInactiveTintColor: colors.muted }}>
      <Tabs.Screen name="index" options={{ title: 'Today', tabBarIcon: icon('🕘') }} />
      <Tabs.Screen name="attendance" options={{ title: 'Attendance', tabBarIcon: icon('📅') }} />
      <Tabs.Screen name="leave" options={{ title: 'Leave', tabBarIcon: icon('🌴') }} />
      <Tabs.Screen name="advances" options={{ title: 'Advances', tabBarIcon: icon('💵') }} />
      <Tabs.Screen name="payslips" options={{ title: 'Payslips', tabBarIcon: icon('🧾') }} />
    </Tabs>
  );
}
