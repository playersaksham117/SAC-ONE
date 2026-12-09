import { router } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import { useSession } from '../lib/session';
import { Button, Card, Field, Message, Screen, s } from '../ui/kit';

/** The SACONE server's address (the shop PC on Wi-Fi, or its public / Tailscale address). */
export default function Server() {
  const { baseUrl, setServer, token } = useSession();
  const [url, setUrl] = useState(baseUrl || 'http://');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await setServer(url);
      router.replace(token ? '/' : '/login');
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Screen title="SACONE Staff" subtitle="Connect to your company's SACONE server">
      <Card>
        <Field label="Server address" value={url} onChangeText={setUrl} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="http://192.168.1.10:4000" />
        <Text style={s.muted}>Ask your manager for the address. It is the same server the ERP and SAC-POS use.</Text>
        <Message text={error} />
        <Button label="Connect" onPress={save} busy={busy} />
      </Card>
    </Screen>
  );
}
