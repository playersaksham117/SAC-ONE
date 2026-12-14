import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { sync, type ChallanPurpose } from '../../api/sacone';
import { formatMoney, formatQty } from '../../domain/money';
import { goBack } from '../../lib/nav';
import { useCartTotals } from '../../lib/useCartTotals';
import { useCart } from '../../store/cart';
import { deviceConfig } from '../../store/device';
import { useSession } from '../../store/session';
import { CHALLAN_PURPOSES } from '../../domain/challan';
import { Banner, Button, Card, Chip, Divider, Empty, Field, Header, Row, Screen, SectionTitle, colors, font, space } from '../../ui/components';

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Delivery challan from the cart: the goods go out (stock out now) without a sale and without GST,
 * e.g. on approval or for job work. Needs the SACONE server (it numbers the challan).
 */
export default function NewChallan() {
  const { lines, customer } = useCartTotals();
  const [purpose, setPurpose] = useState<ChallanPurpose>('approval');
  const [partyName, setPartyName] = useState('');
  const [partyPhone, setPartyPhone] = useState('');
  const [partyAddress, setPartyAddress] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const goods = lines.filter((l) => l.itemType !== 'service');
  const services = lines.length - goods.length;
  const value = r2(goods.reduce((s, l) => s + l.quantity * l.unitPrice, 0));
  const qty = goods.reduce((s, l) => s + l.quantity, 0);

  const save = async () => {
    const cfg = deviceConfig();
    const userId = useSession.getState().currentUserId;
    if (!cfg || !userId) { setError('Unlock SAC-POS with your PIN first.'); return; }
    if (!customer && !partyName.trim()) { setError('Enter who the goods go to (or pick a customer in the cart).'); return; }
    setBusy(true); setError(null);
    try {
      const made = await sync.createChallan(cfg, {
        userId, purpose,
        customerId: customer && !customer.isLocal ? customer.id : null,
        partyName: partyName.trim() || customer?.name,
        partyPhone: partyPhone.trim() || undefined,
        partyAddress: partyAddress.trim() || undefined,
        vehicleNumber: vehicle.trim() || undefined,
        notes: notes.trim() || undefined,
        // value for transport / insurance only: the price before GST
        items: goods.map((l) => ({ productId: l.productId, quantity: l.quantity, rate: r2(l.unitPrice), description: l.shortDescription ?? null })),
      });
      useCart.getState().clear();
      router.replace({ pathname: '/challan/[id]', params: { id: made.id, done: '1' } });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!goods.length) {
    return (
      <Screen>
        <Header title="Delivery challan" onBack={() => goBack()} />
        <Empty icon="cube-outline" title="No goods in the cart" message="Add the items on the Sell screen, then press Delivery challan in the cart." action={<Button title="Back" onPress={() => goBack()} />} />
      </Screen>
    );
  }

  return (
    <Screen padded={false} scroll>
      <Header title="Delivery challan" subtitle={`${goods.length} item(s) · not a sale`} onBack={() => goBack()} />
      <View style={{ paddingHorizontal: space.lg, paddingBottom: space.xl }}>
        <Banner tone="info" messages={['Goods go out without a sale and without GST: stock leaves now. When they come back, or are billed, close the challan in Delivery challans.']} />
        {services ? <Banner tone="warning" messages={[`${services} service line(s) left out: services cannot go on a challan.`]} /> : null}

        <SectionTitle>Why the goods go out</SectionTitle>
        <Row gap={space.xs} style={{ flexWrap: 'wrap' }}>
          {CHALLAN_PURPOSES.map((p) => <Chip key={p.value} label={p.label} active={purpose === p.value} onPress={() => setPurpose(p.value)} />)}
        </Row>

        <SectionTitle>To</SectionTitle>
        <Card>
          {customer ? (
            <>
              <Text style={{ fontWeight: '700', color: colors.text }}>{customer.name}</Text>
              <Text style={{ color: colors.textMuted, fontSize: font.xs }}>{[customer.address, customer.city, customer.state].filter(Boolean).join(', ') || 'No address'}</Text>
              <Text style={{ color: colors.textFaint, fontSize: font.xs, marginTop: 4 }}>The customer chosen in the cart. Fill below only to print a different name / address.</Text>
              <Divider />
            </>
          ) : null}
          <Field label={customer ? 'Name (optional)' : 'Name *'} value={partyName} onChangeText={setPartyName} placeholder={customer?.name ?? 'Person or business'} />
          <Field label="Phone" value={partyPhone} onChangeText={setPartyPhone} keyboardType="phone-pad" />
          <Field label="Address" value={partyAddress} onChangeText={setPartyAddress} multiline />
          <Field label="Vehicle no." value={vehicle} onChangeText={setVehicle} autoCapitalize="characters" />
          <Field label="Notes" value={notes} onChangeText={setNotes} multiline />
        </Card>

        <SectionTitle>Items</SectionTitle>
        <Card>
          {goods.map((l, i) => (
            <Row key={`${l.productId}-${i}`} style={{ justifyContent: 'space-between', paddingVertical: 4 }}>
              <Text style={{ flex: 1, color: colors.text }}>{l.name}</Text>
              <Text style={{ color: colors.textMuted }}>{formatQty(l.quantity)} × {formatMoney(l.unitPrice)}</Text>
            </Row>
          ))}
          <Divider />
          <Row style={{ justifyContent: 'space-between' }}>
            <Text style={{ fontWeight: '700', color: colors.text }}>Qty {formatQty(qty)}</Text>
            <Text style={{ fontWeight: '700', color: colors.text }}>Value {formatMoney(value)}</Text>
          </Row>
          <Text style={{ color: colors.textFaint, fontSize: font.xs, marginTop: 4 }}>Value (before GST) prints for transport / insurance only.</Text>
        </Card>

        {error ? <Banner tone="danger" title="Challan not saved" messages={[error]} /> : null}
        <Button title="Save delivery challan" icon="cube-outline" size="lg" loading={busy} onPress={save} style={{ marginTop: space.lg }} testID="save-challan" />
      </View>
    </Screen>
  );
}
