import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { drawerSettings, openCashDrawer } from '../lib/cashDrawer';
import { DENOMINATIONS, notesTotal, suggestChange, type NoteCounts } from '../domain/cash';
import { formatMoney, round2 } from '../domain/money';
import { readCustomerPo, todayPoText } from '../domain/po';
import { hasUpi } from '../domain/upi';
import { useDevice } from '../store/device';
import { UpiQrModal } from '../ui/UpiQrModal';
import { useUpiQr } from '../store/upiQr';
import type { Payment, PaymentMethod } from '../domain/types';
import { useCartTotals } from '../lib/useCartTotals';
import { ValidationError, checkCheckout, completeSale, withExchangeCredit } from '../services/pos';
import { useCart } from '../store/cart';
import { Badge, Banner, Button, Card, Chip, Divider, Field, Header, IconButton, KeyValue, Row, Screen, SectionTitle, Stepper, colors, font, radius, space } from '../ui/components';
import { useWide } from '../ui/layout';
import { emptyShipTo, emptyTransport, readShipTo, readTransport } from '../domain/dispatch';
import { DispatchSection } from '../ui/DispatchSection';
import { DEFAULT_CREDIT_DAYS, addDays, billTimestamp, daysAgo, isAdminRole, istToday } from '../domain/billDate';
import { parsePoDate } from '../domain/po';
import { useCurrentUser } from '../store/session';
import { goBack } from '../lib/nav';

const METHODS: { method: PaymentMethod; label: string; icon: 'cash-outline' | 'qr-code-outline' | 'card-outline' | 'time-outline' }[] = [
  { method: 'cash', label: 'Cash', icon: 'cash-outline' },
  { method: 'upi', label: 'UPI', icon: 'qr-code-outline' },
  { method: 'bank', label: 'Card', icon: 'card-outline' },
  { method: 'credit', label: 'Credit', icon: 'time-outline' },
];

const toNum = (t: string) => Number(t.replace(/[^0-9.]/g, '')) || 0;

function AmountInput({ value, onChange, placeholder, testID }: { value: string; onChange: (v: string) => void; placeholder?: string; testID?: string }) {
  return (
    <TextInput
      testID={testID}
      value={value}
      onChangeText={onChange}
      keyboardType="decimal-pad"
      placeholder={placeholder}
      placeholderTextColor={colors.textFaint}
      style={{ flex: 1, height: 44, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, paddingHorizontal: 10, fontSize: font.md, color: colors.text, backgroundColor: colors.surface }}
    />
  );
}

/** One counter row per note / coin, with the running amount. */
function NoteCounter({ counts, onChange }: { counts: NoteCounts; onChange: (next: NoteCounts) => void }) {
  return (
    <View>
      {DENOMINATIONS.map((value) => {
        const key = String(value);
        const n = counts[key] || 0;
        return (
          <Row key={key} style={{ justifyContent: 'space-between', paddingVertical: 4 }}>
            <Text style={{ width: 64, fontWeight: '700', color: colors.text }}>₹{value}</Text>
            <Stepper integer value={n} onChange={(v) => onChange({ ...counts, [key]: Math.max(0, v) })} />
            <Text style={{ width: 84, textAlign: 'right', color: n ? colors.text : colors.textFaint }}>{formatMoney(value * n)}</Text>
          </Row>
        );
      })}
    </View>
  );
}

/** '2026-11-28' → '28 Nov 2026'. */
const dueLabel = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

interface Row_ { method: PaymentMethod; amount: string; reference: string }

export default function Checkout() {
  const { totals, customer } = useCartTotals();
  const exchange = useCart((s) => s.exchange);
  const total = totals.grandTotal;
  const credit = exchange ? round2(Math.min(exchange.amount, total)) : 0;
  const giveBack = exchange ? round2(Math.max(exchange.amount - total, 0)) : 0;
  const due = round2(total - credit);

  // A payment screen left over from a finished bill must not take a new bill's PO / address:
  // when its cart is empty, go back to Sell.
  const lineCount = useCart((s) => s.lines.length);
  const done = useRef(false);
  useEffect(() => {
    if (!lineCount && !done.current) router.dismissTo('/sell');
  }, [lineCount]);

  const [split, setSplit] = useState(false);
  const [rows, setRows] = useState<Row_[]>([{ method: 'cash', amount: due.toFixed(2), reference: '' }]);
  const [tendered, setTendered] = useState('');
  // ERP → Settings → POS Devices & Sync → Cash drawer: count notes for cash bills (on by default)
  const [drawerOn, setDrawerOn] = useState(() => Boolean(useDevice.getState().info?.settings?.cashDrawer?.countNotes));
  const [received, setReceived] = useState<NoteCounts>({});
  const [changeCounts, setChangeCounts] = useState<NoteCounts | null>(null); // null = suggested
  const [busy, setBusy] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const deviceInfo = useDevice((s) => s.info);
  const wide = useWide();
  const invoiceCfg = deviceInfo?.settings?.invoice;
  const series = useCart((s) => s.series);
  const quickBill = series === 'quick';
  // Quick Bills take the Quick Bill bank's UPI (Settings → Invoice printing), when one is set
  const useQuickBank = quickBill && Boolean(invoiceCfg?.quickBank);
  const payBank = useQuickBank ? invoiceCfg?.quickBank : invoiceCfg?.bank;
  const cachedQr = useUpiQr((s) => (useQuickBank ? s.quickImage : s.image));
  const quickB2b = quickBill && Boolean(customer?.gstin);
  const qrImage = invoiceCfg?.upiQrSource === 'uploaded' ? cachedQr : null;
  const canShowQr = Boolean(payBank) && (Boolean(qrImage) || hasUpi(payBank));
  const [poOn, setPoOn] = useState(false);
  const [poNumber, setPoNumber] = useState('');
  const [poDate, setPoDate] = useState('');
  const poCheck = poOn ? readCustomerPo(poNumber, poDate) : { po: null, error: null };
  // Admin date control: the firm admin / group owner may date this bill in the past.
  const user = useCurrentUser();
  const isAdmin = isAdminRole(user?.roleSlug);
  const [billDateText, setBillDateText] = useState('');
  const billDate = billDateText.trim() ? parsePoDate(billDateText) : null;
  const billDateError = billDateText.trim() && !billDate ? 'Bill date: use DD/MM/YYYY' : billTimestamp(billDate).error;
  // GST-registered firms: Bill To / Ship To and transport details on the bill.
  const gstFirm = Boolean(deviceInfo?.company?.gstNumber);
  const [transportOn, setTransportOn] = useState(false);
  const [transportDraft, setTransportDraft] = useState(emptyTransport);
  const [shipOn, setShipOn] = useState(false);
  const [shipDraft, setShipDraft] = useState(emptyShipTo);
  const transportCheck = gstFirm && transportOn ? readTransport(transportDraft) : { value: null, error: null };
  const shipCheck = gstFirm && shipOn ? readShipTo(shipDraft) : { value: null, error: null };
  const [submitError, setSubmitError] = useState<string[]>([]);
  // Credit (udhar) bills: pay-by date = bill date + the customer's credit days, or a chosen number of days.
  const customerDays = customer?.creditDays ?? DEFAULT_CREDIT_DAYS;
  const [creditDays, setCreditDays] = useState<number | null>(null); // null = the customer's own
  const dueDays = creditDays ?? customerDays;
  const dueDate = addDays((isAdmin && billDate) || istToday(), dueDays);

  const payments: Payment[] = useMemo(
    () => (due > 0 ? rows : [])
      .map((r) => ({ method: r.method, amount: round2(toNum(r.amount)), reference: r.reference.trim() || null }))
      .filter((p) => p.amount > 0),
    [rows, due],
  );
  const check = useMemo(() => checkCheckout(withExchangeCredit(payments, total)), [payments, totals]);
  const paid = round2(payments.reduce((s, p) => s + p.amount, 0));
  const remaining = round2(due - paid);
  const cashPart = round2(payments.filter((p) => p.method === 'cash').reduce((s, p) => s + p.amount, 0));
  const upiAmount = round2(payments.filter((p) => p.method === 'upi').reduce((s, p) => s + p.amount, 0));

  const receivedTotal = notesTotal(received);
  const effectiveTendered = drawerOn ? receivedTotal : toNum(tendered);
  const change = effectiveTendered ? round2(effectiveTendered - cashPart) : 0;
  const suggested = suggestChange(Math.max(change, 0));
  const changeShown = changeCounts ?? suggested.counts;
  const changeNotes = notesTotal(changeShown);
  const changeNeeded = Math.floor(Math.max(change, 0));

  const drawerErrors: string[] = [];
  if (drawerOn && cashPart > 0) {
    if (receivedTotal < cashPart - 0.001) drawerErrors.push(`Notes received (${formatMoney(receivedTotal)}) are less than the cash due (${formatMoney(cashPart)})`);
    else if (changeNotes !== changeNeeded) drawerErrors.push(`Change notes add up to ${formatMoney(changeNotes)}; give ${formatMoney(changeNeeded)}`);
  }
  const blocked = check.errors.length > 0 || drawerErrors.length > 0 || Boolean(poCheck.error)
    || Boolean(transportCheck.error) || Boolean(shipCheck.error) || Boolean(isAdmin && billDateError);

  const choose = (method: PaymentMethod) => {
    setSplit(false);
    setRows([{ method, amount: due.toFixed(2), reference: '' }]);
    setSubmitError([]);
  };
  const update = (i: number, patch: Partial<Row_>) => setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const addRow = () => setRows((rs) => [...rs, { method: rs.some((r) => r.method === 'upi') ? 'bank' : 'upi', amount: Math.max(remaining, 0).toFixed(2), reference: '' }]);
  const setReceivedCounts = (next: NoteCounts) => { setReceived(next); setChangeCounts(null); };

  const submit = () => {
    setBusy(true);
    setSubmitError([]);
    try {
      const sale = completeSale(payments, {
        tendered: effectiveTendered || undefined,
        cashDrawer: drawerOn && cashPart > 0 ? { received, change: change > 0 ? changeShown : {} } : null,
        customerPo: poCheck.po,
        transport: transportCheck.value,
        shipTo: shipCheck.value,
        billDate: isAdmin ? billDate : null,
        dueDate: payments.some((p) => p.method === 'credit') ? dueDate : null,
      });
      done.current = true;
      // Cash drawer on the receipt printer: open it now for a bill paid (partly) in cash.
      if (cashPart > 0 && drawerSettings()?.autoOpen) {
        const counted = drawerOn ? { received, changeNotes: change > 0 ? changeShown : {} } : {};
        void openCashDrawer(sale.id, {
          userId: sale.userId, reason: 'sale', billRef: sale.number, cashAmount: cashPart,
          tendered: effectiveTendered || undefined, change: change > 0 ? change : undefined, ...counted,
        });
      }
      // close the cart and this payment screen for good, then show the finished bill over Sell
      router.dismissTo('/sell');
      router.push({ pathname: '/sale/[id]', params: { id: sale.id, done: '1' } });
    } catch (e) {
      setSubmitError(e instanceof ValidationError ? e.result.errors.map((x) => x.message) : [(e as Error).message]);
    } finally {
      setBusy(false);
    }
  };

  const single = !split ? rows[0] : null;

  // SAC-POS web: two columns (bill, PO, dispatch, date | payment); phones: one column
  const payPart = (
    <>
        <Card style={{ alignItems: 'center', backgroundColor: colors.dark, borderColor: colors.dark }}>
          <Text style={{ color: '#94A3B8', fontWeight: '600' }}>{exchange ? 'To collect after exchange' : 'Amount payable'}</Text>
          <Text style={{ color: '#fff', fontSize: 40, fontWeight: '800', marginTop: 4, letterSpacing: -1 }}>{formatMoney(due)}</Text>
          <Text style={{ color: '#94A3B8', fontSize: font.xs, marginTop: 4 }}>
            {exchange
              ? `Bill ${formatMoney(total)} − exchange credit ${formatMoney(credit)} (${exchange.returnNumber})`
              : quickBill ? 'Quick Bill · GST included' : `incl. GST ${formatMoney(totals.gstAmount)}`}
          </Text>
        </Card>

        {giveBack > 0 ? (
          <Banner tone="warning" title={`Give back ${formatMoney(giveBack)} in cash`} messages={['The returned items are worth more than the new bill.']} />
        ) : null}

        {due > 0 && (
          <SectionTitle right={<Chip label={split ? 'Split on' : 'Split payment'} icon="git-branch-outline" active={split} onPress={() => { setSplit(!split); if (split) choose('cash'); }} />}>
            Pay by
          </SectionTitle>
        )}

        {due > 0 && !split && (
          <Row gap={space.sm} style={{ flexWrap: 'wrap' }}>
            {METHODS.map((m) => {
              const active = single?.method === m.method;
              return (
                <Pressable
                  key={m.method}
                  testID={`pay-${m.method}`}
                  onPress={() => choose(m.method)}
                  style={{
                    flexBasis: '47%', flexGrow: 1, height: 64, borderRadius: radius.lg, borderWidth: 2,
                    borderColor: active ? colors.primary : colors.border, backgroundColor: active ? colors.primarySoft : colors.surface,
                    alignItems: 'center', justifyContent: 'center', gap: 2,
                  }}
                >
                  <Text style={{ fontWeight: '800', color: active ? colors.primary : colors.text, fontSize: font.md }}>{m.label}</Text>
                  <Text style={{ fontSize: font.xs, color: colors.textMuted }}>{m.method === 'credit' ? 'Udhar / due' : m.method === 'bank' ? 'Debit / credit card' : m.method === 'upi' ? 'GPay, PhonePe…' : 'Notes & coins'}</Text>
                </Pressable>
              );
            })}
          </Row>
        )}

        {due > 0 && !split && single?.method === 'cash' && (
          <Card style={{ marginTop: space.md }}>
            <Row style={{ justifyContent: 'space-between', marginBottom: space.sm }}>
              <Text style={{ fontWeight: '700', color: colors.text }}>{drawerOn ? 'Cash drawer' : 'Cash received (optional)'}</Text>
              <Chip label={drawerOn ? 'Counting notes' : 'Count notes'} icon="wallet-outline" active={drawerOn} onPress={() => setDrawerOn(!drawerOn)} />
            </Row>

            {!drawerOn ? (
              <>
                <Row>
                  <AmountInput testID="tendered" value={tendered} onChange={setTendered} placeholder={due.toFixed(2)} />
                </Row>
                <Row gap={space.sm} style={{ marginTop: space.sm, flexWrap: 'wrap' }}>
                  {[due, Math.ceil(due / 100) * 100, Math.ceil(due / 500) * 500, Math.ceil(due / 500) * 500 + 500].filter((v, i, a) => v >= due && a.indexOf(v) === i).slice(0, 4).map((v) => (
                    <Chip key={v} label={formatMoney(v)} onPress={() => setTendered(String(v))} />
                  ))}
                </Row>
              </>
            ) : (
              <>
                <Text style={{ color: colors.textMuted, fontSize: font.xs, marginBottom: 4 }}>Notes & coins received from the customer</Text>
                <NoteCounter counts={received} onChange={setReceivedCounts} />
                <Row style={{ justifyContent: 'space-between', marginTop: 6 }}>
                  <Text style={{ fontWeight: '700', color: colors.text }}>Received</Text>
                  <Text style={{ fontWeight: '800', color: colors.text }}>{formatMoney(receivedTotal)}</Text>
                </Row>

                {change > 0 ? (
                  <View style={{ marginTop: space.md, paddingTop: space.md, borderTopWidth: 1, borderTopColor: colors.border }}>
                    <Row style={{ justifyContent: 'space-between' }}>
                      <Text style={{ color: colors.textMuted, fontSize: font.xs }}>Change to give back{changeCounts ? '' : ' (suggested)'}</Text>
                      {changeCounts ? <Chip label="Use suggestion" onPress={() => setChangeCounts(null)} /> : null}
                    </Row>
                    <NoteCounter counts={changeShown} onChange={setChangeCounts} />
                    {suggested.remainder > 0 ? (
                      <Text style={{ color: colors.textMuted, fontSize: font.xs, marginTop: 4 }}>+ {formatMoney(suggested.remainder)} round-off (paise)</Text>
                    ) : null}
                  </View>
                ) : null}
              </>
            )}

            {effectiveTendered ? (
              <Text style={{ marginTop: space.md, fontSize: font.lg, fontWeight: '800', color: change < 0 ? colors.danger : colors.success }}>
                {change < 0 ? `Short by ${formatMoney(-change)}` : `Return change ${formatMoney(change)}`}
              </Text>
            ) : null}
          </Card>
        )}

        {due > 0 && !split && (single?.method === 'upi' || single?.method === 'bank') && (
          <Card style={{ marginTop: space.md }}>
            <Text style={{ fontWeight: '700', color: colors.text, marginBottom: space.sm }}>{single.method === 'upi' ? 'UPI transaction ID' : 'Card approval / last 4 digits'}</Text>
            <TextInput
              value={single.reference}
              onChangeText={(v) => update(0, { reference: v })}
              placeholder="Reference (recommended)"
              placeholderTextColor={colors.textFaint}
              autoCapitalize="characters"
              style={{ height: 44, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, paddingHorizontal: 10, color: colors.text }}
            />
          </Card>
        )}

        {payments.some((p) => p.method === 'credit') && (
          <Card style={{ marginTop: space.md }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text style={{ fontWeight: '700', color: colors.text }}>Credit due date</Text>
              <Text style={{ fontWeight: '800', color: colors.warning }}>{dueLabel(dueDate)}</Text>
            </Row>
            <Text style={{ color: colors.textMuted, fontSize: font.xs, marginTop: 2 }}>
              {formatMoney(payments.filter((p) => p.method === 'credit').reduce((s, p) => s + p.amount, 0))} to be paid in {dueDays} day{dueDays === 1 ? '' : 's'} · printed on the bill
            </Text>
            <Row gap={6} style={{ marginTop: space.sm, flexWrap: 'wrap' }}>
              <Chip label={`${customerDays} days${customer?.creditDays != null ? ' (customer)' : ''}`} active={creditDays === null} onPress={() => setCreditDays(null)} />
              {[7, 15, 30, 45, 60, 90].filter((d) => d !== customerDays).map((d) => (
                <Chip key={d} label={`${d} days`} active={creditDays === d} onPress={() => setCreditDays(d)} />
              ))}
            </Row>
          </Card>
        )}

        {due > 0 && split && (
          <Card style={{ marginTop: space.sm }}>
            {rows.map((r, i) => (
              <View key={i} style={{ marginBottom: space.md }}>
                <Row gap={6} style={{ flexWrap: 'wrap' }}>
                  {METHODS.map((m) => <Chip key={m.method} label={m.label} active={r.method === m.method} onPress={() => update(i, { method: m.method })} />)}
                  {rows.length > 1 ? <IconButton icon="close-circle" label="Remove" tone="danger" onPress={() => setRows((rs) => rs.filter((_, k) => k !== i))} /> : null}
                </Row>
                <Row style={{ marginTop: space.sm }}>
                  <AmountInput value={r.amount} onChange={(v) => update(i, { amount: v })} placeholder="Amount" />
                  {r.method === 'upi' || r.method === 'bank'
                    ? <AmountInput value={r.reference} onChange={(v) => update(i, { reference: v })} placeholder="Reference" />
                    : null}
                </Row>
              </View>
            ))}
            <Row style={{ justifyContent: 'space-between' }}>
              <Button title="Add payment" icon="add" variant="ghost" size="sm" onPress={addRow} />
              <Text style={{ fontWeight: '700', color: Math.abs(remaining) < 0.01 ? colors.success : colors.warning }}>
                {Math.abs(remaining) < 0.01 ? 'Fully paid' : remaining > 0 ? `${formatMoney(remaining)} left` : `${formatMoney(-remaining)} over`}
              </Text>
            </Row>
          </Card>
        )}

        {upiAmount > 0 && invoiceCfg?.posUpiQr !== false && canShowQr && payBank ? (
          <Card style={{ marginTop: space.md }}>
            <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '700', color: colors.text }}>UPI {formatMoney(upiAmount)}</Text>
                <Text style={{ color: colors.textMuted, fontSize: font.xs }}>{payBank.upiId || 'Your UPI QR'}</Text>
              </View>
              <Button title="Show QR" icon="qr-code-outline" variant="secondary" size="sm" onPress={() => setQrOpen(true)} testID="show-upi-qr" />
            </Row>
          </Card>
        ) : null}
        {qrOpen && canShowQr && payBank ? (
          <UpiQrModal bank={payBank} image={qrImage} amount={upiAmount} payee={deviceInfo?.company?.businessName} note={`${deviceInfo?.device.code || 'POS'} sale`} onClose={() => setQrOpen(false)} />
        ) : null}

    </>
  );
  const detailsPart = (
    <>
        <View style={{ marginTop: space.md }}>
          <SectionTitle right={<Chip label={poOn ? 'Customer PO on' : 'Add customer PO'} icon="document-text-outline" active={poOn} onPress={() => setPoOn(!poOn)} />}>
            Customer PO
          </SectionTitle>
          {poOn ? (
            <Card>
              <Field label="PO number" value={poNumber} onChangeText={setPoNumber} placeholder="Buyer's purchase order no." autoCapitalize="characters" maxLength={60} testID="po-number" />
              <Row style={{ alignItems: 'flex-end' }}>
                <Field label="PO date" value={poDate} onChangeText={setPoDate} placeholder="DD/MM/YYYY" keyboardType="numbers-and-punctuation" style={{ flex: 1, marginBottom: 0 }} testID="po-date" />
                <Button title="Today" variant="ghost" size="sm" onPress={() => setPoDate(todayPoText())} />
              </Row>
              {poCheck.error ? <Text style={{ color: colors.danger, marginTop: space.xs }}>{poCheck.error}</Text> : null}
              <Text style={{ color: colors.textFaint, fontSize: font.xs, marginTop: space.xs }}>Printed on the bill as P.O. No. and searchable in SACONE ERP.</Text>
            </Card>
          ) : null}
        </View>

        {gstFirm ? (
          <DispatchSection
            billToName={customer?.name ?? null}
            addressChoices={[
              ...(deviceInfo?.settings?.shipToAddresses || []).map((f) => ({ key: `firm-${f.firmId}`, label: f.name, sub: 'Our firm', value: { name: f.name, address: f.address, city: f.city, state: f.state, gstin: f.gstin, phone: f.phone } })),
              ...(customer && 'address' in customer && (customer.address || customer.city)
                ? [{ key: 'cust', label: customer.name, sub: 'Bill To address', value: { name: customer.name, address: customer.address || '', city: customer.city || '', state: customer.state || '', gstin: customer.gstin || '', phone: customer.phone || '' } }]
                : []),
            ]}
            transportOn={transportOn} setTransportOn={setTransportOn}
            transport={transportDraft} setTransport={setTransportDraft} transportError={transportCheck.error}
            shipOn={shipOn} setShipOn={setShipOn}
            shipTo={shipDraft} setShipTo={setShipDraft} shipError={shipCheck.error}
          />
        ) : null}

        {isAdmin ? (
          <View style={{ marginTop: space.md }}>
            <SectionTitle right={<Badge tone={billDate && billDate !== istToday() ? 'warning' : 'neutral'} label={billDate && billDate !== istToday() ? `Dated ${billDateText}` : 'Today'} />}>
              Bill date (admin)
            </SectionTitle>
            <Card>
              <Row style={{ flexWrap: 'wrap', marginBottom: space.sm }}>
                <Chip label="Today" active={!billDateText.trim()} onPress={() => setBillDateText('')} />
                <Chip label="Yesterday" active={billDate === daysAgo(1)} onPress={() => setBillDateText(daysAgo(1).split('-').reverse().join('/'))} />
              </Row>
              <Field label="Or date (DD/MM/YYYY)" value={billDateText} onChangeText={setBillDateText} placeholder="Today" keyboardType="numbers-and-punctuation" style={{ marginBottom: 0 }} testID="bill-date" />
              {isAdmin && billDateError ? <Text style={{ color: colors.danger, marginTop: space.xs }}>{billDateError}</Text> : null}
            </Card>
          </View>
        ) : null}

    </>
  );
  const issuesPart = (
        <View style={{ marginTop: space.md }}>
          {check.errors.length ? <Banner tone="danger" title="Cannot complete yet" messages={check.errors.map((e) => e.message)} /> : null}
          {drawerErrors.length ? <Banner tone="danger" title="Cash drawer" messages={drawerErrors} /> : null}
          {check.warnings.length ? <Banner tone="warning" messages={check.warnings.map((e) => e.message)} /> : null}
          {submitError.length ? <Banner tone="danger" messages={submitError} /> : null}
        </View>
  );
  const billSummary = (
    <Card style={{ marginTop: space.md }}>
      <Text style={{ fontWeight: '800', color: colors.text, marginBottom: space.sm }}>{quickBill ? 'Quick Bill' : 'GST invoice'} · {totals.lines.length} item{totals.lines.length === 1 ? '' : 's'}</Text>
      {totals.lines.slice(0, 12).map((l, i) => (
        <Row key={`${l.productId}-${i}`} style={{ justifyContent: 'space-between', paddingVertical: 3 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: colors.text }} numberOfLines={1}>{l.name}</Text>
            {l.shortDescription ? <Text style={{ color: colors.textMuted, fontSize: font.xs }} numberOfLines={1}>{l.shortDescription}</Text> : null}
          </View>
          <Text style={{ color: colors.textMuted, width: 90, textAlign: 'right' }}>{l.quantity} {l.unit}</Text>
          <Text style={{ color: colors.text, fontWeight: '700', width: 110, textAlign: 'right' }}>{formatMoney(l.lineTotal)}</Text>
        </Row>
      ))}
      {totals.lines.length > 12 ? <Text style={{ color: colors.textMuted, fontSize: font.xs }}>…and {totals.lines.length - 12} more</Text> : null}
      <Divider />
      {quickBill ? null : (
        <>
          <KeyValue label="Taxable value" value={formatMoney(totals.taxableAmount)} muted />
          {totals.taxSplit === 'igst'
            ? <KeyValue label="IGST" value={formatMoney(totals.igstAmount)} muted />
            : (<><KeyValue label="CGST" value={formatMoney(totals.cgstAmount)} muted /><KeyValue label="SGST" value={formatMoney(totals.sgstAmount)} muted /></>)}
        </>
      )}
      <KeyValue label="Total" value={formatMoney(total)} bold />
    </Card>
  );

  return (
    <Screen
      padded={false}
      scroll={!wide}
      full={wide}
      footer={(
        <View style={{ padding: space.lg, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border }}>
          <Button
            testID="complete-sale"
            title={blocked ? 'Fix the issues above' : `Complete sale · ${formatMoney(total)}`}
            icon="checkmark-circle"
            variant="success"
            size="lg"
            onPress={submit}
            loading={busy}
            disabled={blocked}
          />
        </View>
      )}
    >
      <Header title={quickBill ? 'Payment · Quick Bill' : 'Payment'} subtitle={customer ? customer.name : 'Walk-in customer'} onBack={() => goBack()} />
      {quickB2b ? (
        <View style={{ paddingHorizontal: space.lg }}>
          <Banner tone="warning" title="Quick Bill for a registered customer" messages={[`${customer?.name} has a GSTIN. The Quick Bill is a B2C bill (no input credit for them); it can be converted to a GST invoice later in SACONE ERP (Sales → Invoices → GST invoice).`]} />
        </View>
      ) : null}
      {wide ? (
        <Row gap={0} style={{ flex: 1, alignItems: 'stretch' }}>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: space.lg, paddingTop: 0 }} keyboardShouldPersistTaps="handled">
            {billSummary}
            {detailsPart}
          </ScrollView>
          <ScrollView style={{ width: 460, flexGrow: 0, borderLeftWidth: 1, borderLeftColor: colors.border, backgroundColor: colors.surface }} contentContainerStyle={{ padding: space.lg, paddingTop: 0 }} keyboardShouldPersistTaps="handled">
            {payPart}
            {issuesPart}
          </ScrollView>
        </Row>
      ) : (
        <View style={{ paddingHorizontal: space.lg }}>
          {payPart}
          {detailsPart}
          {issuesPart}
        </View>
      )}
    </Screen>
  );
}
