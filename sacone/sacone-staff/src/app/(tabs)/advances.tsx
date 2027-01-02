import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text } from 'react-native';
import type { Advance } from '../../lib/api';
import { dateLabel, inr, monthLabel } from '../../lib/format';
import { useSession } from '../../lib/session';
import { Card, Loading, Message, Pill, Row, Screen, s } from '../../ui/kit';
import { colors } from '../../ui/theme';

/** My salary advances and how they are recovered from my pay. */
export default function Advances() {
  const { api } = useSession();
  const [data, setData] = useState<{ balance: number; advances: Advance[] } | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try { setData(await api('/api/me/advances')); } catch (e) { setError((e as Error).message); }
  }, [api]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  return (
    <Screen title="Advances">
      <Message text={error} />
      {!data ? <Loading /> : (
        <>
          <Card style={{ alignItems: 'center' }}>
            <Text style={s.muted}>Still to be recovered from my pay</Text>
            <Text style={{ fontSize: 30, fontWeight: '700', color: data.balance ? colors.amber : colors.text }}>{inr(data.balance)}</Text>
          </Card>
          {!data.advances.length ? <Text style={s.muted}>No salary advances.</Text> : null}
          {data.advances.map((a) => (
            <Card key={a.id}>
              <Text style={s.h2}>{a.advanceNumber} · {inr(a.amount)}</Text>
              <Pill text={a.status === 'closed' ? 'recovered' : 'open'} bg={a.status === 'closed' ? colors.greenSoft : colors.amberSoft} fg={a.status === 'closed' ? colors.green : colors.amber} />
              <Row label="Given on" value={dateLabel(a.givenDate)} />
              <Row label="Recovered" value={inr(a.recoveredAmount)} />
              <Row label="Balance" value={inr(a.balance)} />
              <Row label="Per month" value={a.installment ? inr(a.installment) : 'All from next pay'} />
              {a.reason ? <Text style={s.muted}>{a.reason}</Text> : null}
              {a.recoveries.map((r, i) => <Text key={i} style={s.muted}>From {monthLabel(r.month)} pay: {inr(r.amount)}</Text>)}
            </Card>
          ))}
        </>
      )}
    </Screen>
  );
}
