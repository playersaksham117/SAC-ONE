import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { FlatList, Text, View } from 'react-native';
import { formatMoney } from '../../domain/money';
import { useCart } from '../../store/cart';
import { useLedger } from '../../store/ledger';
import { useCan } from '../../store/session';
import { confirm } from '../../ui/dialogs';
import { DocSyncBadge } from '../../ui/SyncBadge';
import { Button, Card, Chip, Empty, Header, Row, Screen, SearchBar, Segmented, colors, font, space } from '../../ui/components';

type Tab = 'sales' | 'quotes' | 'held' | 'returns' | 'payments';

const time = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

export default function Sales() {
  const params = useLocalSearchParams<{ tab?: Tab }>();
  const [tab, setTab] = useState<Tab>(params.tab ?? 'sales');
  const [q, setQ] = useState('');
  const canAllSales = useCan('viewAllSales');
  const canQuotes = useCan('viewQuotes');
  const canChallans = useCan('viewSales');
  const allSales = useLedger((s) => s.sales);
  const returns = useLedger((s) => s.returns);
  const payments = useLedger((s) => s.payments);
  const held = useLedger((s) => s.held);
  const allQuotes = useLedger((s) => s.quotations);
  // Documents pulled from the ERP / other terminals only for staff whose ERP role allows them.
  const sales = useMemo(() => (canAllSales ? allSales : allSales.filter((s) => !s.origin)), [allSales, canAllSales]);
  const quotations = useMemo(() => (allQuotes ?? []).filter((x) => !x.origin || canQuotes), [allQuotes, canQuotes]);

  useEffect(() => { if (params.tab) setTab(params.tab); }, [params.tab]);

  const query = q.trim().toLowerCase();
  // All bills / GST invoices / Quick Bills (walk-in / unregistered)
  const [series, setSeries] = useState<'' | 'gst' | 'quick'>('');
  const filteredSales = useMemo(() => sales.filter((s) => (!series || (series === 'quick') === (s.series === 'quick')) && (!query
    || s.number.toLowerCase().includes(query) || (s.serverNumber ?? '').toLowerCase().includes(query)
    || (s.customer?.name ?? '').toLowerCase().includes(query) || (s.customer?.phone ?? '').includes(query))), [sales, query, series]);
  const shownTotal = useMemo(() => filteredSales.filter((s) => !s.cancelledInErp).reduce((t, s) => t + s.totals.grandTotal, 0), [filteredSales]);

  const resume = async (id: string) => {
    const bill = held.find((h) => h.id === id);
    if (!bill) return;
    if (useCart.getState().lines.length && !(await confirm('Replace cart?', 'The current cart will be replaced by the held bill.', 'Replace'))) return;
    useCart.getState().load(bill);
    useLedger.getState().removeHeld(id);
    router.push('/cart');
  };

  return (
    <Screen padded={false}>
      <Header title="Sales" subtitle={canAllSales ? 'This phone, other terminals and the ERP (last 30 days)' : 'Bills from this phone (last 30 days)'} />
      <View style={{ paddingHorizontal: space.lg, gap: space.sm }}>
        <Segmented<Tab>
          value={tab}
          onChange={setTab}
          options={[
            { value: 'sales', label: `Bills ${sales.length}` },
            { value: 'quotes', label: `Quotes ${quotations.length}` },
            { value: 'held', label: `Held ${held.length}` },
            { value: 'returns', label: 'Returns' },
            { value: 'payments', label: 'Collections' },
          ]}
        />
        {tab === 'sales' ? <SearchBar value={q} onChangeText={setQ} placeholder="Bill no, customer or phone" /> : null}
        {tab === 'sales' ? (
          <Row gap={6} style={{ flexWrap: 'wrap', marginTop: space.xs }}>
            {([['', 'All bills'], ['gst', 'GST invoices'], ['quick', 'Quick Bills']] as const).map(([v, l]) => (
              <Chip key={v} label={l} active={series === v} onPress={() => setSeries(v)} />
            ))}
            {canChallans ? <Chip label="Delivery challans ›" active={false} onPress={() => router.push('/challans')} /> : null}
            <Text style={{ color: colors.textMuted, fontSize: font.xs, alignSelf: 'center' }}>{filteredSales.length} · {formatMoney(shownTotal)}</Text>
          </Row>
        ) : null}
      </View>

      {tab === 'sales' && (
        <FlatList
          data={filteredSales}
          keyExtractor={(s) => s.id}
          contentContainerStyle={{ padding: space.lg }}
          ListEmptyComponent={<Empty icon="receipt-outline" title="No bills yet" message="Completed sales appear here." />}
          renderItem={({ item }) => (
            <Card style={{ marginBottom: space.sm, padding: space.md }} onPress={() => router.push({ pathname: '/sale/[id]', params: { id: item.id } })}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text style={{ fontWeight: '800', color: item.cancelledInErp ? colors.danger : colors.text }}>{item.serverNumber ?? item.number}{item.series === 'quick' ? ' · Quick Bill' : ''}{item.cancelledInErp ? ' · Cancelled' : ''}{item.origin ? (item.origin === 'erp' ? ' · ERP' : ' · other terminal') : ''}</Text>
                <Text style={{ fontWeight: '800', color: colors.text }}>{formatMoney(item.totals.grandTotal)}</Text>
              </Row>
              <Row style={{ justifyContent: 'space-between', marginTop: 6 }}>
                <Text style={{ color: colors.textMuted, fontSize: font.xs, flex: 1 }} numberOfLines={1}>
                  {time(item.createdAt)} · {item.customer?.name ?? 'Walk-in'} · {item.payments.map((p) => p.method).join('+')}
                </Text>
                <DocSyncBadge doc={item} />
              </Row>
            </Card>
          )}
        />
      )}

      {tab === 'quotes' && (
        <FlatList
          data={quotations}
          keyExtractor={(q) => q.id}
          contentContainerStyle={{ padding: space.lg }}
          ListEmptyComponent={<Empty icon="document-text-outline" title="No quotations" message={canQuotes ? 'Switch the Sell screen to Quotation to make one. Quotations made in the ERP appear here too.' : 'Switch the Sell screen to Quotation to make one.'} />}
          renderItem={({ item }) => (
            <Card style={{ marginBottom: space.sm, padding: space.md }} onPress={() => router.push({ pathname: '/quotation/[id]', params: { id: item.id } })}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text style={{ fontWeight: '800', color: colors.text }}>{item.serverNumber ?? item.number}{item.status === 'converted' ? ' · sold' : ''}{item.origin ? ' · ERP' : ''}</Text>
                <Text style={{ fontWeight: '800', color: colors.text }}>{formatMoney(item.totals.grandTotal)}</Text>
              </Row>
              <Row style={{ justifyContent: 'space-between', marginTop: 6 }}>
                <Text style={{ color: colors.textMuted, fontSize: font.xs, flex: 1 }} numberOfLines={1}>
                  {time(item.createdAt)} · {item.customer?.name ?? 'Walk-in'} · valid to {new Date(`${item.validUntil}T00:00:00`).toLocaleDateString('en-IN')}
                </Text>
                <DocSyncBadge doc={item} />
              </Row>
            </Card>
          )}
        />
      )}

      {tab === 'held' && (
        <FlatList
          data={held}
          keyExtractor={(h) => h.id}
          contentContainerStyle={{ padding: space.lg }}
          ListEmptyComponent={<Empty icon="pause-circle-outline" title="No held bills" message="Use Hold in the cart to park a bill and serve the next customer." />}
          renderItem={({ item }) => (
            <Card style={{ marginBottom: space.sm, padding: space.md }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '700', color: colors.text }}>{item.label}</Text>
                  <Text style={{ color: colors.textMuted, fontSize: font.xs }}>{time(item.createdAt)} · {item.lines.length} item(s)</Text>
                </View>
                <Row gap={space.sm}>
                  <Button title="Delete" size="sm" variant="ghost" onPress={async () => { if (await confirm('Delete held bill?', item.label, 'Delete', true)) useLedger.getState().removeHeld(item.id); }} />
                  <Button title="Resume" size="sm" onPress={() => resume(item.id)} />
                </Row>
              </Row>
            </Card>
          )}
        />
      )}

      {tab === 'returns' && (
        <FlatList
          data={returns}
          keyExtractor={(r) => r.id}
          contentContainerStyle={{ padding: space.lg }}
          ListEmptyComponent={<Empty icon="return-down-back-outline" title="No returns" message="Open a bill and tap Return items." />}
          renderItem={({ item }) => (
            <Card style={{ marginBottom: space.sm, padding: space.md }} onPress={() => router.push({ pathname: '/sale/[id]', params: { id: item.saleId } })}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text style={{ fontWeight: '800', color: colors.text }}>{item.number}</Text>
                <Text style={{ fontWeight: '800', color: colors.danger }}>− {formatMoney(item.total)}</Text>
              </Row>
              <Row style={{ justifyContent: 'space-between', marginTop: 6 }}>
                <Text style={{ color: colors.textMuted, fontSize: font.xs, flex: 1 }} numberOfLines={1}>{time(item.createdAt)} · bill {item.saleNumber} · {item.refundMethod}</Text>
                <DocSyncBadge doc={item} />
              </Row>
            </Card>
          )}
        />
      )}

      {tab === 'payments' && (
        <FlatList
          data={payments}
          keyExtractor={(p) => p.id}
          contentContainerStyle={{ padding: space.lg }}
          ListEmptyComponent={<Empty icon="wallet-outline" title="No collections" message="Collect dues from a customer's page." />}
          renderItem={({ item }) => (
            <Card style={{ marginBottom: space.sm, padding: space.md }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text style={{ fontWeight: '800', color: colors.text }}>{item.customerName}</Text>
                <Text style={{ fontWeight: '800', color: colors.success }}>{formatMoney(item.amount)}</Text>
              </Row>
              <Row style={{ justifyContent: 'space-between', marginTop: 6 }}>
                <Text style={{ color: colors.textMuted, fontSize: font.xs, flex: 1 }}>{time(item.createdAt)} · {item.number} · {item.method}</Text>
                <DocSyncBadge doc={item} />
              </Row>
            </Card>
          )}
        />
      )}
    </Screen>
  );
}
