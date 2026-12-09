import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { LeaveRequest, LeaveType } from '../../lib/api';
import { dateLabel, isDate, istDay } from '../../lib/format';
import { can, useSession } from '../../lib/session';
import { Button, Card, Field, Loading, Message, Pill, Screen, s } from '../../ui/kit';
import { colors } from '../../ui/theme';

const TONE: Record<string, [string, string]> = {
  pending: [colors.amberSoft, colors.amber], approved: [colors.greenSoft, colors.green], rejected: [colors.redSoft, colors.red], cancelled: ['#f1f5f9', colors.muted],
};

/** Apply for leave and see the status of my requests. */
export default function Leave() {
  const { api, info } = useSession();
  const [types, setTypes] = useState<LeaveType[] | null>(null);
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [typeId, setTypeId] = useState('');
  const [from, setFrom] = useState(istDay(1));
  const [to, setTo] = useState(istDay(1));
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await api<{ leaveTypes: LeaveType[]; requests: LeaveRequest[] }>('/api/me/leave');
      setTypes(d.leaveTypes);
      setRequests(d.requests);
      setTypeId((cur) => cur || d.leaveTypes[0]?.id || '');
    } catch (e) { setError((e as Error).message); }
  }, [api]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const apply = async () => {
    setError('');
    setOk('');
    if (!isDate(from) || !isDate(to)) { setError('Dates must be like 2026-12-24'); return; }
    setBusy(true);
    try {
      const r = await api<LeaveRequest>('/api/me/leave', { method: 'POST', body: { leaveTypeId: typeId, fromDate: from, toDate: to, reason } });
      setOk(`Applied for ${r.days} day(s). Your manager will approve or reject it.`);
      setReason('');
      load();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const withdraw = async (id: string) => {
    try { await api(`/api/me/leave/${id}/cancel`, { method: 'POST' }); load(); } catch (e) { setError((e as Error).message); }
  };

  return (
    <Screen title="Leave">
      {!types ? <Loading /> : can(info, 'hr.self.create') ? (
        <Card>
          <Text style={s.h2}>Apply for leave</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {types.map((t) => (
              <Pressable key={t.id} onPress={() => setTypeId(t.id)} style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, backgroundColor: typeId === t.id ? colors.primary : '#f1f5f9' }}>
                <Text style={{ color: typeId === t.id ? '#fff' : colors.text, fontSize: 13 }}>{t.name}{t.isPaid ? '' : ' (unpaid)'}</Text>
              </Pressable>
            ))}
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}><Field label="From (YYYY-MM-DD)" value={from} onChangeText={(v) => { setFrom(v); if (isDate(v) && v > to) setTo(v); }} autoCapitalize="none" /></View>
            <View style={{ flex: 1 }}><Field label="To" value={to} onChangeText={setTo} autoCapitalize="none" /></View>
          </View>
          <Field label="Reason" value={reason} onChangeText={setReason} multiline />
          <Message text={error} />
          <Message tone="ok" text={ok} />
          <Button label="Apply" onPress={apply} busy={busy} disabled={!typeId} />
          <Text style={s.muted}>Weekly offs inside the dates are not counted.</Text>
        </Card>
      ) : null}
      <Text style={[s.h2, { marginTop: 8 }]}>My requests</Text>
      {!requests.length && types ? <Text style={s.muted}>No leave requests yet.</Text> : null}
      {requests.map((r) => (
        <Card key={r.id}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={[s.h2, { flex: 1 }]}>{r.leaveType} · {r.days} day{r.days === 1 ? '' : 's'}</Text>
            <Pill text={r.status} bg={TONE[r.status][0]} fg={TONE[r.status][1]} />
          </View>
          <Text style={s.muted}>{dateLabel(r.fromDate)}{r.toDate !== r.fromDate ? ` – ${dateLabel(r.toDate)}` : ''}{r.isPaid ? '' : ' · unpaid'}</Text>
          {r.reason ? <Text style={s.muted}>{r.reason}</Text> : null}
          {r.decisionNote ? <Text style={s.muted}>Note: {r.decisionNote}</Text> : null}
          {r.status === 'pending' ? <Button small tone="danger" label="Withdraw" onPress={() => withdraw(r.id)} /> : null}
        </Card>
      ))}
    </Screen>
  );
}
