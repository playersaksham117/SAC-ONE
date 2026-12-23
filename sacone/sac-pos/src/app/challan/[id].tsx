import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { sync, type DeliveryChallan } from '../../api/sacone';
import { formatMoney, formatQty } from '../../domain/money';
import { challanWhatsAppText, documentMail, shareFileName, WEB_TEXT_MAX_LINES } from '../../domain/share';
import { normalizePhone } from '../../domain/validation';
import { useCatalog } from '../../store/catalog';
import { goBack } from '../../lib/nav';
import { CHALLAN_STATUS } from '../../domain/challan';
import { challanHtml, PDF_SIZES, PRINT_SIZES, printBill, savePdf, shareChallan, type PaperSize, type PdfSize } from '../../lib/receipt';
import { usePref } from '../../lib/usePref';
import { deviceConfig, useDevice } from '../../store/device';
import { useCan, useSession } from '../../store/session';
import { confirm, notify } from '../../ui/dialogs';
import { WebShareButtons } from '../../ui/WebShareButtons';
import { Badge, Banner, Button, Card, Chip, Divider, Empty, Field, Header, KeyValue, Row, Screen, SectionTitle, Segmented, colors, font, space } from '../../ui/components';

const day = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

/** A delivery challan (from the SACONE server): print / PDF / share, and close it when the goods are back or billed. */
export default function ChallanDetail() {
  const { id, done } = useLocalSearchParams<{ id: string; done?: string }>();
  const company = useDevice((s) => s.info?.company);
  const canClose = useCan('sell');
  const [ch, setCh] = useState<DeliveryChallan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [printSize, setPrintSize] = usePref<PaperSize>('sacpos.printSize', '80mm', PRINT_SIZES.map((p) => p.value));
  const [pdfSize, setPdfSize] = usePref<PdfSize>('sacpos.pdfSize', 'A4', PDF_SIZES.map((p) => p.value));
  const email = useCatalog((s) => (ch?.customerId ? s.customers[ch.customerId]?.email : null));
  const [invoiceNo, setInvoiceNo] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const cfg = deviceConfig();
    const userId = useSession.getState().currentUserId;
    if (!cfg || !userId) return;
    try { setCh(await sync.challan(cfg, userId, id)); setError(null); } catch (e) { setError((e as Error).message); }
  }, [id]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (!ch) {
    return (
      <Screen>
        <Header title="Delivery challan" onBack={() => goBack()} />
        {error ? <Banner tone="danger" title="Could not open the challan" messages={[error]} action={<Button title="Retry" size="sm" onPress={load} />} /> : <Empty icon="cube-outline" title="Loading…" message="Asking the SACONE server." />}
      </Screen>
    );
  }

  const html = (size: PaperSize) => challanHtml(ch, company, size);
  const run = async (fn: () => Promise<unknown>) => { try { await fn(); } catch (e) { notify('Printing', (e as Error).message); } };
  const close = async (as: 'returned' | 'invoiced' | 'kept' | 'cancelled') => {
    const what = {
      returned: ['Goods returned?', 'All items come back into stock.'],
      invoiced: ['Billed?', `Bill ${invoiceNo.trim()} took these goods out of stock, so the challan's stock comes back to avoid counting it twice.`],
      kept: ['Kept by the party?', 'The stock stays out (sample given / written off).'],
      cancelled: ['Cancel challan?', 'All items come back into stock and the challan is marked cancelled.'],
    }[as];
    if (as === 'invoiced' && !invoiceNo.trim()) { notify('Billed', 'Enter the bill number these goods were billed on.'); return; }
    if (!(await confirm(what[0], what[1], 'Yes', as === 'cancelled'))) return;
    const cfg = deviceConfig();
    const userId = useSession.getState().currentUserId;
    if (!cfg || !userId) return;
    setBusy(as);
    try { setCh(await sync.closeChallan(cfg, ch.id, { userId, as, invoiceNumber: as === 'invoiced' ? invoiceNo.trim() : undefined })); } catch (e) { notify('Challan not closed', (e as Error).message); } finally { setBusy(null); }
  };
  const st = CHALLAN_STATUS[ch.status];

  return (
    <Screen padded={false} scroll>
      <Header title={done ? 'Challan saved' : 'Delivery challan'} subtitle={ch.challanNumber} onBack={() => (done ? router.replace('/sell') : goBack())} />
      <View style={{ paddingHorizontal: space.lg, paddingBottom: space.xl }}>
        {done ? (
          <Card style={{ alignItems: 'center', backgroundColor: colors.primarySoft, borderColor: colors.primarySoft, marginBottom: space.md }}>
            <Ionicons name="cube" size={44} color={colors.primary} />
            <Text style={{ fontSize: font.xxl, fontWeight: '800', color: colors.text, marginTop: 6 }}>{ch.challanNumber}</Text>
            <Text style={{ color: colors.textMuted, marginTop: 4, textAlign: 'center' }}>Stock is out. No sale, no GST. Print it to send with the goods.</Text>
          </Card>
        ) : null}

        <Card>
          <Text style={{ color: colors.textMuted, fontSize: font.xs, fontWeight: '700', marginBottom: 6 }}>PRINT</Text>
          <Row gap={space.xs} style={{ flexWrap: 'wrap', marginBottom: space.sm }}>
            {PRINT_SIZES.map((p) => <Chip key={p.value} label={p.label} active={printSize === p.value} onPress={() => setPrintSize(p.value)} />)}
          </Row>
          <Button title={`Print ${PRINT_SIZES.find((p) => p.value === printSize)?.label} challan`} icon="print-outline" onPress={() => run(() => printBill(html(printSize), printSize))} testID="print-challan" />
          <Divider />
          <Text style={{ color: colors.textMuted, fontSize: font.xs, fontWeight: '700', marginBottom: 6 }}>PDF</Text>
          <Segmented value={pdfSize} options={PDF_SIZES} onChange={setPdfSize} />
          <Button title="Share challan" icon="share-social-outline" style={{ marginTop: space.sm }} onPress={() => run(() => shareChallan(html(pdfSize), pdfSize, ch))} />
          <WebShareButtons
            html={() => html(pdfSize)}
            size={pdfSize}
            fileName={shareFileName(ch.challanNumber, 'Challan')}
            text={challanWhatsAppText(ch, company?.businessName, WEB_TEXT_MAX_LINES)}
            mobile={normalizePhone(ch.partyPhone)}
            mail={documentMail({ label: 'Delivery challan', number: ch.challanNumber, date: ch.challanDate, amount: ch.totalValue, amountLabel: 'Value of goods', customerName: ch.partyName, to: email, shopName: company?.businessName })}
          />
          <Button title="Save PDF" icon="document-outline" variant="secondary" style={{ marginTop: space.sm }} onPress={() => run(async () => { const where = await savePdf(html(pdfSize), pdfSize, ch.challanNumber, 'Challan'); if (where) notify('PDF saved', where); })} />
        </Card>

        <SectionTitle right={<Badge tone={st.tone} label={st.label} />}>Challan {ch.challanNumber}</SectionTitle>
        <Card>
          <KeyValue label="Date" value={day(ch.challanDate)} muted />
          <KeyValue label="Purpose" value={ch.purposeLabel} muted />
          <KeyValue label="To" value={ch.partyName} muted />
          {ch.partyAddress ? <KeyValue label="Address" value={ch.partyAddress} muted /> : null}
          {ch.vehicleNumber ? <KeyValue label="Vehicle" value={ch.vehicleNumber} muted /> : null}
          {ch.createdByName ? <KeyValue label="Made by" value={ch.createdByName} muted /> : null}
          {ch.invoiceNumber ? <KeyValue label="Billed on" value={ch.invoiceNumber} muted /> : null}
          {ch.closedAt ? <KeyValue label="Closed" value={new Date(ch.closedAt).toLocaleString('en-IN')} muted /> : null}
          <Divider />
          {ch.items.map((l, i) => (
            <View key={`${l.productId}-${i}`} style={{ paddingVertical: 6 }}>
              <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <Text style={{ flex: 1, fontWeight: '600', color: colors.text }}>{l.productName}</Text>
                <Text style={{ fontWeight: '700', color: colors.text }}>{formatMoney(l.value)}</Text>
              </Row>
              <Text style={{ color: colors.textMuted, fontSize: font.xs }}>{formatQty(l.quantity)} {l.unit ?? ''} × {formatMoney(l.rate)}{l.sku ? ` · ${l.sku}` : ''}</Text>
            </View>
          ))}
          <Divider />
          <KeyValue label="Quantity" value={formatQty(ch.totalQuantity)} muted />
          <KeyValue label="Value (no GST)" value={formatMoney(ch.totalValue)} bold />
        </Card>

        {canClose && ch.status === 'open' ? (
          <>
            <SectionTitle>Close this challan</SectionTitle>
            <Card style={{ gap: space.sm }}>
              <Button title="Goods returned" icon="return-down-back-outline" variant="secondary" loading={busy === 'returned'} onPress={() => close('returned')} testID="challan-returned" />
              <Field label="Billed on bill no." value={invoiceNo} onChangeText={setInvoiceNo} autoCapitalize="characters" placeholder="e.g. TR/0301/26-27" />
              <Button title="Billed (sold)" icon="receipt-outline" variant="secondary" loading={busy === 'invoiced'} onPress={() => close('invoiced')} />
              <Button title="Kept by party (sample / written off)" icon="gift-outline" variant="secondary" loading={busy === 'kept'} onPress={() => close('kept')} />
              <Button title="Cancel challan" icon="close-circle-outline" variant="ghost" loading={busy === 'cancelled'} onPress={() => close('cancelled')} />
            </Card>
          </>
        ) : null}
      </View>
    </Screen>
  );
}
