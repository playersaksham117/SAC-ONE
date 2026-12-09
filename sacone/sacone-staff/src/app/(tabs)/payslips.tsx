import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { Payslip } from '../../lib/api';
import { dateLabel, inr, monthLabel } from '../../lib/format';
import { useSession } from '../../lib/session';
import { Card, Loading, Message, Screen, s } from '../../ui/kit';

/** My payslips (approved / paid months only). */
export default function Payslips() {
  const { api } = useSession();
  const [rows, setRows] = useState<Payslip[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try { setRows(await api<Payslip[]>('/api/me/payslips')); } catch (e) { setError((e as Error).message); }
  }, [api]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  return (
    <Screen title="Payslips">
      <Message text={error} />
      {!rows ? <Loading /> : !rows.length ? <Text style={s.muted}>No payslips yet. A payslip appears once that month's payroll is approved.</Text> : rows.map((p) => (
        <Pressable key={p.id} onPress={() => router.push({ pathname: '/payslip/[id]', params: { id: p.id } })}>
          <Card>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <View style={{ flex: 1 }}>
                <Text style={s.h2}>{monthLabel(p.month)}</Text>
                <Text style={s.muted}>{p.paidDays} paid days · {p.runStatus === 'paid' ? `paid ${dateLabel(p.paymentDate)}` : 'payment pending'}</Text>
              </View>
              <Text style={[s.h2, { fontSize: 18 }]}>{inr(p.netPay)} ›</Text>
            </View>
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}
