import { useState } from 'react';
import { Text, View } from 'react-native';
import type { AgeingBucket, CustomerAgeing } from '../api/sacone';
import { formatMoney } from '../domain/money';
import { Card, Chip, Row, colors, font, space } from './components';

export const BUCKET_LABEL: Record<AgeingBucket, string> = {
  current: 'Not due', '1-30': '1–30 days', '31-60': '31–60 days', '61-90': '61–90 days', '91-180': '91–180 days', '180+': '180+ days',
};
const late = (b: AgeingBucket) => b !== 'current';
const dmy = (d: string | null) => (d ? new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit', timeZone: 'UTC' }) : '—');

/** A customer's open bills by age (from the server, as of today); tap a bucket to see only its bills. */
export function AgeingCard({ ageing }: { ageing: CustomerAgeing }) {
  const [only, setOnly] = useState<AgeingBucket | null>(null);
  const bills = only ? ageing.items.filter((i) => i.bucket === only) : ageing.items;
  return (
    <Card>
      <Row style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
        <Text style={{ fontWeight: '800', color: colors.text }}>Ageing · {dmy(ageing.asOf)}</Text>
        <Text style={{ color: ageing.overdueTotal > 0 ? colors.danger : colors.success, fontWeight: '700', fontSize: font.sm }}>
          Overdue {formatMoney(ageing.overdueTotal)}
        </Text>
      </Row>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, marginTop: space.sm }}>
        {ageing.buckets.map((b) => (
          <View key={b.key} style={{ width: '31.5%', borderRadius: 8, borderWidth: 1, padding: 6,
            borderColor: only === b.key ? colors.text : late(b.key) && b.amount > 0 ? colors.danger : colors.border,
            backgroundColor: late(b.key) && b.amount > 0 ? colors.dangerSoft : b.key === 'current' && b.amount > 0 ? colors.successSoft : 'transparent' }}>
            <Text onPress={() => setOnly(only === b.key ? null : b.key)} style={{ fontSize: font.xs, color: colors.textMuted, fontWeight: '700' }}>{BUCKET_LABEL[b.key]}</Text>
            <Text onPress={() => setOnly(only === b.key ? null : b.key)} style={{ fontWeight: '800', color: colors.text, fontSize: font.sm }}>{formatMoney(b.amount)}</Text>
            <Text style={{ fontSize: font.xs, color: colors.textFaint }}>{b.count} bill{b.count === 1 ? '' : 's'}</Text>
          </View>
        ))}
      </View>
      {only ? <Row style={{ marginTop: space.sm }}><Chip label={`${BUCKET_LABEL[only]} · show all`} active onPress={() => setOnly(null)} /></Row> : null}
      {bills.map((i) => (
        <Row key={i.id} style={{ justifyContent: 'space-between', paddingVertical: 6, borderTopWidth: 1, borderTopColor: colors.border, marginTop: 6 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '700', color: colors.text }} numberOfLines={1}>{i.number}</Text>
            <Text style={{ color: colors.textMuted, fontSize: font.xs }}>{dmy(i.date)}{i.dueDate ? ` · due ${dmy(i.dueDate)}` : ''}{i.paid > 0 ? ` · paid ${formatMoney(i.paid)}` : ''}</Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={{ fontWeight: '800', color: colors.text }}>{formatMoney(i.due)}</Text>
            <Text style={{ fontSize: font.xs, fontWeight: '700', color: i.daysOverdue > 0 ? colors.danger : colors.success }}>
              {i.daysOverdue > 0 ? `${i.daysOverdue} days overdue` : 'Not due'}
            </Text>
          </View>
        </Row>
      ))}
      {!bills.length ? <Text style={{ color: colors.textMuted, marginTop: space.sm }}>No open bills here.</Text> : null}
    </Card>
  );
}
