import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { FlatList, Text } from 'react-native';
import { sync, type DeliveryChallan } from '../api/sacone';
import { formatMoney, formatQty } from '../domain/money';
import { goBack } from '../lib/nav';
import { useCart } from '../store/cart';
import { deviceConfig } from '../store/device';
import { useCan, useSession } from '../store/session';
import { notify } from '../ui/dialogs';
import { Badge, Banner, Button, Card, Chip, Empty, Header, Row, Screen, SearchBar, colors, font, space } from '../ui/components';
import { CHALLAN_STATUS as STATUS } from '../domain/challan';

/** Delivery challans (from the SACONE server): open ones first; tap one to print or close it. */
export default function Challans() {
  const canMake = useCan('sell');
  const [items, setItems] = useState<DeliveryChallan[]>([]);
  const [status, setStatus] = useState<'open' | ''>('open');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const cfg = deviceConfig();
    const userId = useSession.getState().currentUserId;
    if (!cfg || !userId) return;
    setBusy(true);
    try { setItems((await sync.challans(cfg, userId, { status: status || undefined, search: q.trim() || undefined })).items); setError(null); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }, [status, q]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const make = () => {
    const cart = useCart.getState();
    if (cart.mode !== 'sale') cart.setMode('sale');
    if (cart.lines.length) { router.push('/challan/new'); return; }
    notify('Delivery challan', 'Add the items on the Sell screen, then press Delivery challan in the cart.');
    router.push('/sell');
  };

  return (
    <Screen padded={false}>
      <Header title="Delivery challans" subtitle="Goods out without a sale · needs the SACONE server" onBack={() => goBack()}
        right={canMake ? <Button title="New" icon="add" size="sm" onPress={make} testID="new-challan" /> : undefined} />
      <Row gap={space.xs} style={{ paddingHorizontal: space.lg }}>
        <Chip label="Open" active={status === 'open'} onPress={() => setStatus('open')} />
        <Chip label="All" active={status === ''} onPress={() => setStatus('')} />
      </Row>
      <SearchBar value={q} onChangeText={setQ} placeholder="Challan no. or party" onSubmitEditing={load} />
      {error ? <Banner tone="danger" title="Could not load challans" messages={[error]} action={<Button title="Retry" size="sm" onPress={load} />} /> : null}
      <FlatList
        data={items}
        keyExtractor={(x) => x.id}
        refreshing={busy}
        onRefresh={load}
        contentContainerStyle={{ padding: space.lg }}
        ListEmptyComponent={busy ? null : <Empty icon="cube-outline" title={status === 'open' ? 'No open challans' : 'No challans'} message="Make one from the cart: add items, then Delivery challan." />}
        renderItem={({ item }) => (
          <Card style={{ marginBottom: space.sm, padding: space.md }} onPress={() => router.push({ pathname: '/challan/[id]', params: { id: item.id } })}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text style={{ fontWeight: '800', color: colors.text }}>{item.challanNumber}</Text>
              <Badge tone={STATUS[item.status].tone} label={STATUS[item.status].label} />
            </Row>
            <Text style={{ color: colors.text, marginTop: 4 }} numberOfLines={1}>{item.partyName}</Text>
            <Text style={{ color: colors.textMuted, fontSize: font.xs, marginTop: 2 }}>
              {new Date(`${item.challanDate}T00:00:00`).toLocaleDateString('en-IN')} · {item.purposeLabel} · qty {formatQty(item.totalQuantity)} · {formatMoney(item.totalValue)}
            </Text>
          </Card>
        )}
      />
    </Screen>
  );
}
