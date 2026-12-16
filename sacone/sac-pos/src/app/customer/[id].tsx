import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Linking, Platform, Share, Text, TextInput, View } from 'react-native';
import { agedReminderText, paymentReminderText, smsUrl, whatsAppUrl } from '../../domain/share';
import { sync, type CustomerAgeing, type ReminderTone } from '../../api/sacone';
import { deviceConfig } from '../../store/device';
import { useCan, useSession } from '../../store/session';
import { AgeingCard } from '../../ui/AgeingCard';
import { normalizePhone } from '../../domain/validation';
import { istToday } from '../../domain/billDate';
import { notify } from '../../ui/dialogs';
import { formatMoney } from '../../domain/money';
import type { CustomerPayment } from '../../domain/types';
import { validateCollection } from '../../domain/validation';
import { ValidationError, collectPayment } from '../../services/pos';
import { useCart } from '../../store/cart';
import { useCatalog, type LocalCustomer } from '../../store/catalog';
import { useLedger } from '../../store/ledger';
import { hasUpi } from '../../domain/upi';
import { useDevice } from '../../store/device';
import { useUpiQr } from '../../store/upiQr';
import { UpiQrModal } from '../../ui/UpiQrModal';
import { DocSyncBadge } from '../../ui/SyncBadge';
import {
  Banner, Button, Card, Chip, Empty, Header, KeyValue, Row, Screen, SectionTitle, StatTile, colors, font, radius, space,
} from '../../ui/components';
import { goBack } from '../../lib/nav';
import { refreshCustomers } from '../../sync/engine';

const METHODS: { m: CustomerPayment['method']; label: string }[] = [
  { m: 'cash', label: 'Cash' }, { m: 'upi', label: 'UPI' }, { m: 'bank', label: 'Card / Bank' },
];

export default function CustomerDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const c = useCatalog((s) => s.customers[id]);
  // The balance as the ERP has it now (receipts posted there since the last sync).
  useEffect(() => { refreshCustomers([id]); }, [id]);
  const sales = useLedger((s) => s.sales);
  const payments = useLedger((s) => s.payments);
  const canCollect = useCan('collectPayment');
  const canSell = useCan('sell');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<CustomerPayment['method']>('cash');
  const [reference, setReference] = useState('');
  const [msg, setMsg] = useState<{ tone: 'danger' | 'success'; text: string } | null>(null);
  const [qrOpen, setQrOpen] = useState(false);
  // Dues by age from the server (online; same as the ERP statement)
  const canViewSales = useCan('viewSales');
  const canSeeDues = canCollect || canViewSales;
  const [ageing, setAgeing] = useState<CustomerAgeing | null>(null);
  const [ageingError, setAgeingError] = useState<string | null>(null);
  const [tone, setTone] = useState<ReminderTone>('friendly');
  const [overdueOnly, setOverdueOnly] = useState(true);
  const [followUp, setFollowUp] = useState<number>(0);
  const [reminderNote, setReminderNote] = useState<string | null>(null);
  useEffect(() => {
    const cfg = deviceConfig();
    const userId = useSession.getState().currentUserId;
    if (!cfg || !userId || !canSeeDues || !id) return;
    let live = true;
    sync.customerAgeing(cfg, userId, id)
      .then((a) => { if (live) { setAgeing(a); setAgeingError(null); } })
      .catch((e) => { if (live) setAgeingError((e as Error).message); });
    return () => { live = false; };
  }, [id, canSeeDues, c?.outstanding]);
  // Scan-to-pay QR for a due payment by UPI: the firm's bank for this terminal (same as checkout)
  const deviceInfo = useDevice((s) => s.info);
  const invoiceCfg = deviceInfo?.settings?.invoice;
  const payBank = invoiceCfg?.bank;
  const cachedQr = useUpiQr((s) => s.image);
  const qrImage = invoiceCfg?.upiQrSource === 'uploaded' ? cachedQr : null;
  const canShowQr = Boolean(payBank) && invoiceCfg?.posUpiQr !== false && (Boolean(qrImage) || hasUpi(payBank));

  const bills = useMemo(() => sales.filter((s) => s.customer?.id === id).slice(0, 20), [sales, id]);
  const collections = useMemo(() => payments.filter((p) => p.customerId === id).slice(0, 20), [payments, id]);

  if (!c) {
    return (
      <Screen>
        <Header title="Customer" onBack={() => goBack()} />
        <Empty title="Customer not found" />
      </Screen>
    );
  }
  const local = c.isLocal ? (c as LocalCustomer) : null;
  const amt = Number(amount.replace(/[^0-9.]/g, '')) || 0;
  const live = validateCollection(amt, c);
  const qrAmount = amt > 0 ? amt : Math.max(c.outstanding, 0);

  // WhatsApp payment reminder: balance due, unpaid bills, the shop's UPI ID (phone app only)
  const mobile = normalizePhone(c.phone);
  const shopName = deviceInfo?.settings?.labels?.businessName || deviceInfo?.company?.businessName || ageing?.firmName;
  const reminderText = () => (ageing && ageing.total > 0.009
    ? agedReminderText({
      customerName: c.name, shopName, upiId: hasUpi(payBank) ? payBank.upiId : null, asOf: ageing.asOf,
      total: ageing.total, overdue: ageing.overdueTotal, oldestDaysOverdue: ageing.oldestDaysOverdue,
      bills: ageing.items.map((i) => ({ number: i.number, date: i.date, due: i.due, daysOverdue: i.daysOverdue })),
      tone, overdueOnly,
    })
    : null);
  const noteReminder = async (channel: 'whatsapp' | 'sms' | 'share') => {
    const cfg = deviceConfig();
    const userId = useSession.getState().currentUserId;
    if (!cfg || !userId || !ageing) return;
    const amount = overdueOnly && ageing.overdueTotal > 0.009 ? ageing.overdueTotal : ageing.total;
    const followUpDate = followUp ? istToday(new Date(Date.now() + followUp * 86400000)) : undefined;
    try {
      const r = await sync.logReminder(cfg, c.id, { userId, channel, tone, amount, followUpDate });
      setReminderNote(r.logged ? `Reminder noted in CRM${r.followUp ? `, follow-up on ${r.followUp}` : ''}.` : null);
    } catch { /* the message was still sent */ }
  };
  const sendSms = async () => {
    const text = reminderText();
    if (!text) return;
    try { await Linking.openURL(smsUrl(text, mobile, Platform.OS === 'ios')); noteReminder('sms'); } catch { notify('SMS', 'Could not open the SMS app.'); }
  };
  const shareReminder = async () => {
    const text = reminderText();
    if (!text) return;
    try { await Share.share({ message: text }); noteReminder('share'); } catch (e) { notify('Share', (e as Error).message); }
  };
  const sendReminder = async () => {
    const aged = reminderText();
    if (aged) {
      try {
        await Linking.openURL(Platform.OS === 'web' ? `https://wa.me/${mobile ? `91${mobile}` : ''}?text=${encodeURIComponent(aged)}` : whatsAppUrl(aged, mobile));
        noteReminder('whatsapp');
      } catch {
        notify('WhatsApp', 'WhatsApp is not installed on this phone.');
      }
      return;
    }
    const dueBills = sales.filter((s) => s.customer?.id === id && !s.cancelledInErp && s.amountDue > 0)
      .map((s) => ({ number: s.serverNumber ?? s.number, createdAt: s.createdAt, amountDue: s.amountDue, dueDate: s.dueDate }));
    const text = paymentReminderText({
      customerName: c.name,
      outstanding: c.outstanding,
      bills: dueBills,
      shopName: deviceInfo?.settings?.labels?.businessName || deviceInfo?.company?.businessName,
      upiId: hasUpi(payBank) ? payBank.upiId : null,
      today: istToday(),
      creditDays: c.creditDays ?? 30,
    });
    try {
      await Linking.openURL(whatsAppUrl(text, mobile));
    } catch {
      notify('WhatsApp', 'WhatsApp is not installed on this phone.');
    }
  };

  const collect = () => {
    try {
      const p = collectPayment(c.id, amt, method, { reference });
      setMsg({ tone: 'success', text: `Collected ${formatMoney(p.amount)} · voucher ${p.number}` });
      setAmount('');
      setReference('');
    } catch (e) {
      setMsg({ tone: 'danger', text: e instanceof ValidationError ? e.message : (e as Error).message });
    }
  };

  return (
    <Screen padded={false} scroll>
      <Header title={c.name} subtitle={[c.phone, c.code].filter(Boolean).join(' · ')} onBack={() => goBack()} />
      <View style={{ paddingHorizontal: space.lg }}>
        {local?.sync === 'review' ? <Banner tone="danger" messages={[local.syncError ?? 'ERP rejected this customer']} /> : null}
        <Row gap={space.sm}>
          <StatTile label="Outstanding" value={formatMoney(c.outstanding)} tone={c.outstanding > 0 ? 'warning' : 'success'} icon="time-outline" />
          <StatTile label={c.creditApproved ? 'Credit limit' : 'Credit'} value={!c.creditApproved ? 'Cash only' : `${c.creditLimit ? formatMoney(c.creditLimit) : 'No limit'} · ${c.creditDays ?? 30} days`} icon="shield-checkmark-outline" tone={c.creditApproved ? 'info' : 'warning'} />
        </Row>

        <Card style={{ marginTop: space.md }}>
          {c.gstin ? <KeyValue label="GSTIN" value={c.gstin} muted /> : null}
          {c.email ? <KeyValue label="Email" value={c.email} muted /> : null}
          {c.address || c.city ? <KeyValue label="Address" value={[c.address, c.city, c.state].filter(Boolean).join(', ')} muted /> : null}
          {canSell ? (
            <Button title="New bill for this customer" icon="cart-outline" variant="secondary" style={{ marginTop: space.sm }}
              onPress={() => { useCart.getState().setCustomer(c.id); router.push('/sell'); }} />
          ) : null}
          {c.outstanding > 0 && Platform.OS !== 'web' && !(ageing && ageing.total > 0.009) ? (
            <Button title={mobile ? `WhatsApp payment reminder to ${c.name}` : 'WhatsApp payment reminder'} icon="logo-whatsapp" variant="secondary"
              style={{ marginTop: space.sm }} onPress={sendReminder} testID="whatsapp-payment-reminder" />
          ) : null}
        </Card>

        {ageing && ageing.total > 0.009 ? (
          <>
            <SectionTitle>Dues by age</SectionTitle>
            <AgeingCard ageing={ageing} />
            <SectionTitle>Payment reminder</SectionTitle>
            <Card>
              <Row gap={space.sm} style={{ flexWrap: 'wrap' }}>
                {([['friendly', 'Friendly'], ['firm', 'Firm'], ['final', 'Final notice']] as const).map(([t, label]) => (
                  <Chip key={t} label={label} active={tone === t} onPress={() => setTone(t)} />
                ))}
                {ageing.overdueTotal > 0.009 ? <Chip label="Overdue only" icon={overdueOnly ? 'checkbox-outline' : 'square-outline'} active={overdueOnly} onPress={() => setOverdueOnly(!overdueOnly)} /> : null}
              </Row>
              <Text style={{ color: colors.textMuted, fontSize: font.xs, marginTop: space.sm }}>Follow up</Text>
              <Row gap={space.sm} style={{ flexWrap: 'wrap', marginTop: 4 }}>
                {([['None', 0], ['Tomorrow', 1], ['In 3 days', 3], ['Next week', 7]] as const).map(([label, d]) => (
                  <Chip key={label} label={label} active={followUp === d} onPress={() => setFollowUp(d)} />
                ))}
              </Row>
              <Row gap={space.sm} style={{ marginTop: space.md, flexWrap: 'wrap' }}>
                <Button title="WhatsApp" icon="logo-whatsapp" onPress={sendReminder} disabled={!mobile && Platform.OS !== 'web'} testID="whatsapp-payment-reminder" />
                {Platform.OS !== 'web' ? <Button title="SMS" icon="chatbubble-outline" variant="secondary" onPress={sendSms} disabled={!mobile} /> : null}
                <Button title="Share" icon="share-social-outline" variant="secondary" onPress={shareReminder} />
              </Row>
              {!mobile ? <Text style={{ color: colors.warning, fontSize: font.xs, marginTop: space.sm }}>No mobile number for this customer: use Share, or add the number.</Text> : null}
              {reminderNote ? <View style={{ marginTop: space.sm }}><Banner tone="success" messages={[reminderNote]} /></View> : null}
            </Card>
          </>
        ) : ageingError && c.outstanding > 0 ? (
          <Text style={{ color: colors.textFaint, fontSize: font.xs, marginTop: space.sm }}>Dues by age need the SACONE server: {ageingError}</Text>
        ) : null}

        {canCollect ? (
          <>
            <SectionTitle>Collect payment</SectionTitle>
            <Card>
              <TextInput
                value={amount}
                onChangeText={setAmount}
                keyboardType="decimal-pad"
                placeholder={c.outstanding > 0 ? c.outstanding.toFixed(2) : 'Amount'}
                placeholderTextColor={colors.textFaint}
                style={{ height: 52, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: 12, fontSize: font.xl, fontWeight: '700', color: colors.text }}
              />
              <Row gap={space.sm} style={{ marginTop: space.sm, flexWrap: 'wrap' }}>
                {METHODS.map((x) => <Chip key={x.m} label={x.label} active={method === x.m} onPress={() => setMethod(x.m)} />)}
                {c.outstanding > 0 ? <Chip label="Full due" onPress={() => setAmount(c.outstanding.toFixed(2))} /> : null}
              </Row>
              {method !== 'cash' ? (
                <TextInput value={reference} onChangeText={setReference} placeholder="Reference / UTR" placeholderTextColor={colors.textFaint}
                  style={{ marginTop: space.sm, height: 44, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, paddingHorizontal: 10, color: colors.text }} />
              ) : null}
              {method === 'upi' && canShowQr && payBank ? (
                <Row style={{ marginTop: space.sm, justifyContent: 'space-between', alignItems: 'center' }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontWeight: '700', color: colors.text }}>UPI {qrAmount > 0 ? formatMoney(qrAmount) : ''}</Text>
                    <Text style={{ color: colors.textMuted, fontSize: font.xs }}>{payBank.upiId || 'Your UPI QR'}</Text>
                  </View>
                  <Button title="Show QR" icon="qr-code-outline" variant="secondary" size="sm" onPress={() => setQrOpen(true)} testID="show-due-upi-qr" />
                </Row>
              ) : null}
              {amount && live.errors.length ? <View style={{ marginTop: space.sm }}><Banner tone="danger" messages={live.errors.map((e) => e.message)} /></View> : null}
              {amount && live.warnings.length ? <View style={{ marginTop: space.sm }}><Banner tone="warning" messages={live.warnings.map((e) => e.message)} /></View> : null}
              {msg ? <View style={{ marginTop: space.sm }}><Banner tone={msg.tone} messages={[msg.text]} /></View> : null}
              <Button title="Record collection" icon="wallet-outline" variant="success" style={{ marginTop: space.sm }} onPress={collect} disabled={live.errors.length > 0} />
              <Text style={{ color: colors.textFaint, fontSize: font.xs, marginTop: space.sm }}>
                Arrives in ERP as a draft receipt — the accountant posts it to the cash/bank account.
              </Text>
            </Card>
          </>
        ) : null}

        {bills.length ? <SectionTitle>Recent bills (this phone)</SectionTitle> : null}
        {bills.map((s) => (
          <Card key={s.id} style={{ marginBottom: space.sm, padding: space.md }} onPress={() => router.push({ pathname: '/sale/[id]', params: { id: s.id } })}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text style={{ fontWeight: '700', color: colors.text }}>{s.number}</Text>
              <Text style={{ fontWeight: '700', color: colors.text }}>{formatMoney(s.totals.grandTotal)}</Text>
            </Row>
            <Row style={{ justifyContent: 'space-between', marginTop: 4 }}>
              <Text style={{ color: colors.textMuted, fontSize: font.xs }}>{s.amountDue > 0 ? `Due ${formatMoney(s.amountDue)}` : 'Paid'}</Text>
              <DocSyncBadge doc={s} />
            </Row>
          </Card>
        ))}
        {collections.length ? <SectionTitle>Collections (this phone)</SectionTitle> : null}
        {collections.map((p) => (
          <Card key={p.id} style={{ marginBottom: space.sm, padding: space.md }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text style={{ fontWeight: '700', color: colors.text }}>{p.number} · {p.method}</Text>
              <Text style={{ fontWeight: '700', color: colors.success }}>{formatMoney(p.amount)}</Text>
            </Row>
            <View style={{ marginTop: 4 }}><DocSyncBadge doc={p} /></View>
          </Card>
        ))}
      </View>
      {qrOpen && canShowQr && payBank ? (
        <UpiQrModal bank={payBank} image={qrImage} amount={qrAmount} payee={deviceInfo?.company?.businessName}
          note={`Due payment ${c.name}`.slice(0, 50)} onClose={() => setQrOpen(false)} />
      ) : null}
    </Screen>
  );
}
