import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text } from 'react-native';
import { useSession } from '../lib/session';
import { Button, Card, Field, Message, Screen, s } from '../ui/kit';
import { colors } from '../ui/theme';

/** Sign in with your own ERP login (email + password). */
export default function Login() {
  const { login, baseUrl } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      await login(email, password);
      router.replace('/');
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Screen title="Sign in" subtitle="Use your SACONE ERP email and password">
      <Card>
        <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" />
        <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" onSubmitEditing={submit} />
        <Message text={error} />
        <Button label="Sign in" onPress={submit} busy={busy} disabled={!email || !password} />
      </Card>
      <Pressable onPress={() => router.push('/server')}>
        <Text style={[s.muted, { textAlign: 'center' }]}>Server: {baseUrl} · <Text style={{ color: colors.blue }}>change</Text></Text>
      </Pressable>
    </Screen>
  );
}
