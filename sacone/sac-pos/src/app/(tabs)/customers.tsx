import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, View } from 'react-native';
import { formatMoney } from '../../domain/money';
import { sameNameCounts, searchCustomers, useCatalog } from '../../store/catalog';
import { useCan } from '../../store/session';
import { CustomerRow } from '../../ui/CustomerRow';
import { useCustomersAgeing } from '../../store/ageing';
import { Chip, Empty, Header, IconButton, Row, Screen, SearchBar, StatTile, space } from '../../ui/components';

export default function Customers() {
  const customers = useCatalog((s) => s.customers);
  const canCreate = useCan('createCustomers');
  const [q, setQ] = useState('');
  const [dueOnly, setDueOnly] = useState<'' | 'dues' | 'overdue' | '90'>('');
  const dues = useCustomersAgeing();

  const list = useMemo(() => {
    const hits = searchCustomers(customers, q, 300);
    if (!dueOnly) return hits;
    if (dueOnly === 'dues' || !dues) return hits.filter((c) => c.outstanding > 0).sort((a, b) => b.outstanding - a.outstanding);
    const late = (id: string) => dues[id]?.oldestDaysOverdue ?? 0;
    return hits
      .filter((c) => (dues[c.id]?.overdue ?? 0) > 0.009 && (dueOnly === 'overdue' || late(c.id) > 90))
      .sort((a, b) => late(b.id) - late(a.id));
  }, [customers, q, dueOnly, dues]);
  const overdueTotal = useMemo(() => (dues ? Object.values(dues).reduce((s, d) => s + d.overdue, 0) : null), [dues]);

  const twins = useMemo(() => sameNameCounts(Object.values(customers).filter((c) => c.isActive)), [customers]);
  const totalDue = useMemo(() => Object.values(customers).reduce((s, c) => s + Math.max(c.outstanding, 0), 0), [customers]);

  return (
    <Screen padded={false}>
      <Header
        title="Customers"
        subtitle={`${Object.keys(customers).length} synced from ERP`}
        right={canCreate ? <IconButton icon="person-add" label="Add customer" tone="primary" onPress={() => router.push('/customer/new')} /> : null}
      />
      <View style={{ paddingHorizontal: space.lg, gap: space.sm }}>
        <Row>
          <StatTile label="Total dues" value={formatMoney(totalDue)} tone="warning" icon="time-outline" />
          {overdueTotal != null ? <StatTile label="Overdue" value={formatMoney(overdueTotal)} tone="danger" icon="alert-circle-outline" /> : null}
        </Row>
        <SearchBar value={q} onChangeText={setQ} placeholder="Name, area, city, mobile or GSTIN  (e.g. pims garha)" />
        <Row gap={space.sm}>
          <Chip label="All" active={!dueOnly} onPress={() => setDueOnly('')} />
          <Chip label="With dues" icon="alert-circle-outline" active={dueOnly === 'dues'} onPress={() => setDueOnly('dues')} />
          {dues ? <Chip label="Overdue" active={dueOnly === 'overdue'} onPress={() => setDueOnly('overdue')} /> : null}
          {dues ? <Chip label="90+ days" active={dueOnly === '90'} onPress={() => setDueOnly('90')} /> : null}
        </Row>
      </View>
      <FlatList
        data={list}
        keyExtractor={(c) => c.id}
        contentContainerStyle={{ padding: space.lg }}
        renderItem={({ item }) => <CustomerRow c={item} due={dues?.[item.id]} sameName={twins[item.name.trim().toLowerCase()]} onPress={() => router.push({ pathname: '/customer/[id]', params: { id: item.id } })} />}
        ListEmptyComponent={<Empty icon="people-outline" title="No customers" message="Registered customers sync from SACONE ERP. Walk-in sales need no customer." />}
      />
    </Screen>
  );
}
