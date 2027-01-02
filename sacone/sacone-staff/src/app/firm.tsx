import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSession } from '../lib/session';
import { Button, Card, Message, Screen, s } from '../ui/kit';
import { colors } from '../ui/theme';

/** More than one firm: choose which one to work in (as in the ERP after signing in). */
export default function Firm() {
  const { firms, selectFirm, logout, info } = useSession();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const pick = async (id: string) => {
    setBusy(id);
    setError('');
    try {
      await selectFirm(id);
      router.replace('/(tabs)');
    } catch (e) { setError((e as Error).message); } finally { setBusy(''); }
  };
  return (
    <Screen title="Choose firm" subtitle={info ? `Signed in as ${info.user.fullName}` : undefined}>
      <Message text={error} />
      {firms.map((f) => (
        <Pressable key={f.id} onPress={() => pick(f.id)} disabled={!!busy}>
          <Card style={info?.firm?.id === f.id ? { borderColor: colors.primary, borderWidth: 2 } : undefined}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text style={[s.h2, { flex: 1 }]}>{f.name}</Text>
              <Text style={s.muted}>{busy === f.id ? 'Opening…' : '›'}</Text>
            </View>
          </Card>
        </Pressable>
      ))}
      {!firms.length && <Message tone="info" text="No firm is assigned to your login. Ask your manager." />}
      <Button label="Sign out" tone="light" onPress={async () => { await logout(); router.replace('/'); }} />
    </Screen>
  );
}
