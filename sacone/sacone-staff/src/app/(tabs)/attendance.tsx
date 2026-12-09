import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { AttendanceRecord, MyAttendance } from '../../lib/api';
import { hours, istMonth, monthLabel, shiftMonth, time12 } from '../../lib/format';
import { useSession } from '../../lib/session';
import { Card, Loading, Message, Screen, s } from '../../ui/kit';
import { STATUS, colors } from '../../ui/theme';

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const statusKey = (r: AttendanceRecord) => (r.status === 'leave' && r.paidLeave === false ? 'unpaid_leave' : r.status);

/** My attendance calendar for a month. */
export default function AttendanceCalendar() {
  const { api } = useSession();
  const [month, setMonth] = useState(istMonth());
  const [data, setData] = useState<MyAttendance | null>(null);
  const [picked, setPicked] = useState<AttendanceRecord | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try { setData(await api<MyAttendance>(`/api/me/attendance?month=${month}`)); } catch (e) { setError((e as Error).message); }
  }, [api, month]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const [y, m] = month.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: (string | null)[] = [...Array(first).fill(null), ...Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)];
  while (cells.length % 7) cells.push(null);
  const byDate = new Map((data?.records ?? []).map((r) => [r.date, r]));
  const t = data?.totals;

  return (
    <Screen title="Attendance" subtitle="My month">
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Pressable onPress={() => { setData(null); setPicked(null); setMonth(shiftMonth(month, -1)); }} hitSlop={12}><Text style={{ fontSize: 24, paddingHorizontal: 12 }}>‹</Text></Pressable>
        <Text style={s.h2}>{monthLabel(month)}</Text>
        <Pressable disabled={month >= istMonth()} onPress={() => { setData(null); setPicked(null); setMonth(shiftMonth(month, 1)); }} hitSlop={12}>
          <Text style={{ fontSize: 24, paddingHorizontal: 12, opacity: month >= istMonth() ? 0.2 : 1 }}>›</Text>
        </Pressable>
      </View>
      <Message text={error} />
      {!data ? <Loading /> : (
        <Card>
          <View style={{ flexDirection: 'row' }}>
            {WEEKDAYS.map((d, i) => <Text key={i} style={[s.muted, { flex: 1, textAlign: 'center' }]}>{d}</Text>)}
          </View>
          {Array.from({ length: cells.length / 7 }, (_, w) => (
            <View key={w} style={{ flexDirection: 'row', gap: 4 }}>
              {cells.slice(w * 7, w * 7 + 7).map((date, i) => {
                if (!date) return <View key={i} style={{ flex: 1, aspectRatio: 1 }} />;
                const r = byDate.get(date);
                const st = r ? STATUS[statusKey(r)] : null;
                const off = data.settings.weekOff.includes(new Date(`${date}T00:00:00Z`).getUTCDay());
                return (
                  <Pressable key={date} onPress={() => setPicked(r ?? null)} style={{
                    flex: 1, aspectRatio: 1, borderRadius: 10, alignItems: 'center', justifyContent: 'center',
                    backgroundColor: st ? st.bg : off ? '#f1f5f9' : '#fff', borderWidth: date === data.date ? 2 : st ? 0 : 1,
                    borderColor: date === data.date ? colors.primary : colors.border,
                  }}>
                    <Text style={{ color: st ? st.fg : date > data.date ? '#cbd5e1' : colors.muted, fontWeight: '700' }}>{Number(date.slice(8))}</Text>
                    {st ? <Text style={{ color: st.fg, fontSize: 9 }}>{st.short}</Text> : null}
                  </Pressable>
                );
              })}
            </View>
          ))}
        </Card>
      )}
      {picked ? (
        <Card>
          <Text style={s.h2}>{picked.date} · {STATUS[statusKey(picked)]?.label}</Text>
          {picked.inTime ? <Text style={s.muted}>In {time12(picked.inTime)} · Out {time12(picked.outTime)} · {hours(picked.minutes)}{picked.late ? ' · late' : ''}</Text> : null}
          {picked.note ? <Text style={s.muted}>{picked.note}</Text> : null}
        </Card>
      ) : null}
      {t ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {[['Present', t.present], ['Half days', t.half_day], ['Leave', t.leave], ['Unpaid', t.unpaid_leave], ['Absent', t.absent], ['Late', t.late], ['Hours', hours(t.minutes)]].map(([label, v]) => (
            <Card key={String(label)} style={{ flexBasis: '30%', flexGrow: 1, alignItems: 'center', padding: 10 }}>
              <Text style={s.muted}>{label}</Text><Text style={s.h2}>{v}</Text>
            </Card>
          ))}
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {Object.entries(STATUS).map(([k, v]) => (
          <View key={k} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <View style={{ width: 12, height: 12, borderRadius: 3, backgroundColor: v.bg }} /><Text style={s.muted}>{v.label}</Text>
          </View>
        ))}
      </View>
    </Screen>
  );
}
