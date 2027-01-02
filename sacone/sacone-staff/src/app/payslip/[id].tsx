import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import type { Payslip } from '../../lib/api';
import { sharePdf, printHtml } from '../../lib/document';
import { inr, monthLabel } from '../../lib/format';
import { useSession } from '../../lib/session';
import { Button, Card, Loading, Message, Row, Screen, s } from '../../ui/kit';

const n = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

/** One payslip: the figures, and the PDF to save / share or print. */
export default function PayslipView() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api } = useSession();
  const [p, setP] = useState<Payslip | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  useEffect(() => { api<Payslip>(`/api/me/payslips/${id}`).then(setP).catch((e) => setError(e.message)); }, [api, id]);

  const doc = async (kind: 'pdf' | 'print') => {
    setBusy(kind);
    setError('');
    try {
      const { html } = await api<{ html: string }>(`/api/me/payslips/${id}/document`);
      if (kind === 'pdf') await sharePdf(html, `Payslip ${p ? monthLabel(p.month) : ''}`);
      else await printHtml(html);
    } catch (e) { setError((e as Error).message); } finally { setBusy(''); }
  };

  if (!p) return error ? <Screen title="Payslip"><Message text={error} /></Screen> : <Loading />;
  return (
    <Screen title={monthLabel(p.month)} subtitle={`${p.runNumber} · ${p.runStatus === 'paid' ? 'paid' : 'payment pending'}`}>
      <Message text={error} />
      <Card style={{ alignItems: 'center' }}>
        <Text style={s.muted}>Net pay</Text>
        <Text style={{ fontSize: 32, fontWeight: '700' }}>{inr(p.netPay)}</Text>
      </Card>
      <Card>
        <Text style={s.h2}>Days</Text>
        <Row label="Paid days" value={`${n(p.paidDays)} of ${p.monthDays}`} />
        <Row label="Present / half days" value={`${n(p.presentDays)} / ${n(p.halfDays)}`} />
        <Row label="Paid / unpaid leave" value={`${n(p.paidLeaveDays)} / ${n(p.unpaidLeaveDays)}`} />
        <Row label="Holidays + week offs" value={n(p.holidayDays + p.weekOffDays)} />
        <Row label="Absent" value={n(p.absentDays + p.notMarkedDays)} />
      </Card>
      <Card>
        <Text style={s.h2}>Earnings</Text>
        <Row label={p.payType === 'monthly' ? 'Salary' : 'Wages'} value={inr(p.basePay)} />
        {p.overtimePay ? <Row label={`Overtime (${n(p.overtimeHours)} h)`} value={inr(p.overtimePay)} /> : null}
        {p.bonus ? <Row label="Bonus" value={inr(p.bonus)} /> : null}
        <Row label="Gross" value={inr(p.grossPay)} />
        <Text style={[s.h2, { marginTop: 6 }]}>Deductions</Text>
        <Row label="Advance recovery" value={inr(p.advanceRecovery)} />
        <Row label="Other" value={inr(p.deduction)} />
        {p.note ? <Text style={s.muted}>Note: {p.note}</Text> : null}
      </Card>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}><Button label="Save / share PDF" busy={busy === 'pdf'} onPress={() => doc('pdf')} /></View>
        <View style={{ flex: 1 }}><Button label="Print" tone="light" busy={busy === 'print'} onPress={() => doc('print')} /></View>
      </View>
    </Screen>
  );
}
