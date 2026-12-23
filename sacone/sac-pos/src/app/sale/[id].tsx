import { useCatalog, withBuyerAddress } from '../../store/catalog';
import { Ionicons } from '@expo/vector-icons';
import { openCashDrawer, useDrawerStatus } from '../../lib/cashDrawer';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking, Platform, Text, View } from 'react-native';
import { documentMail, invoiceWhatsAppText, shareFileName, WEB_TEXT_MAX_LINES, whatsAppUrl } from '../../domain/share';
import { normalizePhone } from '../../domain/validation';
import { formatNotes } from '../../domain/cash';
import { formatMoney, formatQty } from '../../domain/money';
import { inclGst } from '../../domain/tax';
import { billHtml, LAYOUTS, PDF_SIZES, PRINT_SIZES, printBill, savePdf, shareInvoice, type Layout, type PaperSize, type PdfSize } from '../../lib/receipt';
import { usePref } from '../../lib/usePref';
import { LABEL_SIZES, labelSettingsFrom } from '../../lib/labels';
import { printWarrantyLabels, saleWarrantyUnits } from '../../lib/warrantyLabels';
import { useDevice } from '../../store/device';
import { useLedger } from '../../store/ledger';
import { useCan, useSession } from '../../store/session';
import { notify } from '../../ui/dialogs';
import { WebShareButtons } from '../../ui/WebShareButtons';
import { DocSyncBadge } from '../../ui/SyncBadge';
import { Banner, Button, Card, Chip, Divider, Empty, Header, KeyValue, Row, Screen, SectionTitle, Segmented, colors, font, space } from '../../ui/components';
import { poLabel } from '../../domain/po';
import { goBack } from '../../lib/nav';

const METHOD: Record<string, string> = { cash: 'Cash', upi: 'UPI', bank: 'Card / Bank', credit: 'Credit (due)' };

export default function SaleDetail() {
  const { id, done } = useLocalSearchParams<{ id: string; done?: string }>();
  const drawer = useDrawerStatus((s) => (id ? s.bySale[id] : undefined));
  const sale = useLedger((s) => s.sales.find((x) => x.id === id));
  const returns = useLedger((s) => s.returns);
  const info = useDevice((s) => s.info);
  const canReturn = useCan('returns');
  const [printSize, setPrintSize] = usePref<PaperSize>('sacpos.printSize', '80mm', PRINT_SIZES.map((p) => p.value));
  const [pdfSize, setPdfSize] = usePref<PdfSize>('sacpos.pdfSize', 'A4', PDF_SIZES.map((p) => p.value));
  const invoiceSettings = useDevice((s) => s.info?.settings.invoice);
  const [layout, setLayout] = usePref<Layout>('sacpos.invoiceLayout', invoiceSettings?.layout ?? 'classic', LAYOUTS.map((l) => l.value));
  const [sharing, setSharing] = useState(false);
  const email = useCatalog((s) => (sale?.customer ? s.customers[sale.customer.id]?.email : null));
  const [captionCopied, setCaptionCopied] = useState(false);
  const [labelSize, setLabelSize] = usePref<string>('sacpos.warrantyLabelSize', labelSettingsFrom([{ key: 'label.size', value: info?.settings?.labels?.size }]).size, LABEL_SIZES.map((s) => s.value));

  if (!sale) {
    return (
      <Screen>
        <Header title="Bill" onBack={() => goBack()} />
        <Empty title="Bill not found" message="It may have been cleaned up after syncing (bills are kept on the phone for 30 days)." />
      </Screen>
    );
  }

  const t = sale.totals;
  const saleReturns = returns.filter((r) => r.saleId === sale.id);
  const returnable = !sale.cancelledInErp && t.lines.some((l) => l.quantity - (sale.returned[l.productId] || 0) > 0);
  const html = (size: PaperSize) => billHtml(withBuyerAddress(sale), info?.company, info?.device.code, size, { layout, invoice: invoiceSettings ?? {} });
  const number = sale.serverNumber ?? sale.number;
  // one sticker per unit with a warranty / guarantee / serial number (returned units left out)
  const warrantyUnits = () => saleWarrantyUnits(sale, {
    shop: info?.settings?.labels?.businessName || info?.company?.businessName || 'SACONE',
    branch: info?.warehouse?.name ?? null,
    deviceCode: info?.device.code,
  });
  const warrantyUnitsCount = warrantyUnits().length;
  const run = async (fn: () => Promise<unknown>) => {
    try { await fn(); } catch (e) { notify('Printing', (e as Error).message); }
  };
  const share = async () => {
    if (!useSession.getState().currentUserId) {
      notify('Share invoice', 'Unlock SAC-POS with your PIN first.');
      return;
    }
    setSharing(true);
    setCaptionCopied(false);
    try {
      const { messageCopied } = await shareInvoice(html(pdfSize), pdfSize, sale, info?.device.code);
      setCaptionCopied(messageCopied);
    } catch (e) {
      notify('Share invoice', (e as Error).message);
    } finally {
      setSharing(false);
    }
  };

  const shopName = info?.settings?.labels?.businessName || info?.company?.businessName;
  // WhatsApp text: invoice, date, customer, products with qty and amount (phone app; web: WebShareButtons)
  const shareWhatsApp = async () => {
    const text = invoiceWhatsAppText({ ...sale, number }, shopName);
    try {
      await Linking.openURL(whatsAppUrl(text, normalizePhone(sale.customer?.phone)));
    } catch {
      notify('WhatsApp', 'WhatsApp is not installed on this phone.');
    }
  };

  return (
    <Screen padded={false} scroll>
      <Header title={done ? 'Sale complete' : 'Bill'} subtitle={sale.serverNumber ?? sale.number} onBack={() => goBack()} />
      <View style={{ paddingHorizontal: space.lg }}>
        {sale.cancelledInErp ? (
          <Card style={{ backgroundColor: colors.dangerSoft, borderColor: colors.dangerSoft, marginBottom: space.md }}>
            <Text style={{ color: colors.danger, fontWeight: '800' }}>This bill was cancelled in SACONE ERP.</Text>
          </Card>
        ) : null}
        {done ? (
          <Card style={{ alignItems: 'center', backgroundColor: colors.successSoft, borderColor: colors.successSoft, marginBottom: space.md }}>
            <Ionicons name="checkmark-circle" size={48} color={colors.success} />
            <Text style={{ fontSize: font.xxl, fontWeight: '800', color: colors.text, marginTop: 6 }}>{formatMoney(t.grandTotal)}</Text>
            {sale.change ? <Text style={{ color: colors.success, fontWeight: '700', marginTop: 4 }}>Give change {formatMoney(sale.change)}</Text> : null}
            <Text style={{ color: colors.textMuted, marginTop: 4 }}>Saved on this phone · syncs to SACONE automatically</Text>
          </Card>
        ) : null}

        <Card>
          <Text style={{ color: colors.textMuted, fontSize: font.xs, fontWeight: '700', marginBottom: 6 }}>A5 / A4 LAYOUT</Text>
          <Segmented value={layout} options={LAYOUTS} onChange={setLayout} />
          <Divider />
          <Text style={{ color: colors.textMuted, fontSize: font.xs, fontWeight: '700', marginBottom: 6 }}>PRINT</Text>
          <Row gap={space.xs} style={{ flexWrap: 'wrap', marginBottom: space.sm }}>
            {PRINT_SIZES.map((p) => (
              <Chip key={p.value} label={p.label} active={printSize === p.value} onPress={() => setPrintSize(p.value)} />
            ))}
          </Row>
          <Button
            title={`Print ${PRINT_SIZES.find((p) => p.value === printSize)?.label} ${printSize.endsWith('mm') ? 'receipt' : 'invoice'}`}
            icon="print-outline"
            onPress={() => run(() => printBill(html(printSize), printSize))}
          />
          <Divider />
          <Text style={{ color: colors.textMuted, fontSize: font.xs, fontWeight: '700', marginBottom: 6 }}>PDF</Text>
          <Segmented value={pdfSize} options={PDF_SIZES} onChange={setPdfSize} />
          <Button
            title="Share invoice"
            icon="share-social-outline"
            style={{ marginTop: space.sm }}
            loading={sharing}
            onPress={share}
            testID="share-invoice"
          />
          {Platform.OS !== 'web' ? (
            <Button
              title={sale.customer?.phone && normalizePhone(sale.customer.phone) ? `WhatsApp bill text to ${sale.customer.name}` : 'WhatsApp bill text'}
              icon="logo-whatsapp"
              variant="secondary"
              style={{ marginTop: space.sm }}
              onPress={shareWhatsApp}
              testID="whatsapp-text"
            />
          ) : null}
          <WebShareButtons
            html={() => html(pdfSize)}
            size={pdfSize}
            fileName={shareFileName(number, 'Invoice')}
            text={invoiceWhatsAppText({ ...sale, number }, shopName, { maxLines: WEB_TEXT_MAX_LINES })}
            mobile={normalizePhone(sale.customer?.phone)}
            mail={documentMail({ label: 'Invoice', number, date: sale.createdAt, amount: t.grandTotal, due: sale.amountDue, customerName: sale.customer?.name, to: email, shopName })}
          />
          <Button title="Save PDF" icon="document-outline" variant="secondary" style={{ marginTop: space.sm }} onPress={() => run(async () => { const where = await savePdf(html(pdfSize), pdfSize, number); if (where) notify('PDF saved', where); })} />
          {captionCopied ? (
            <Text style={{ color: colors.textMuted, fontSize: font.xs, marginTop: space.xs }}>
              Caption copied. Paste it in the chat if you want to add it to the PDF.
            </Text>
          ) : null}
          {warrantyUnitsCount > 0 && !sale.cancelledInErp ? (
            <>
              <Divider />
              <Text style={{ color: colors.textMuted, fontSize: font.xs, fontWeight: '700', marginBottom: 6 }}>WARRANTY LABELS · {warrantyUnitsCount}</Text>
              <Row gap={space.xs} style={{ flexWrap: 'wrap', marginBottom: space.sm }}>
                {LABEL_SIZES.map((s) => <Chip key={s.value} label={s.label.split(' · ')[0]} active={labelSize === s.value} onPress={() => setLabelSize(s.value)} />)}
              </Row>
              <Button
                title="Print warranty labels"
                icon="pricetag-outline"
                variant="secondary"
                onPress={() => run(() => printWarrantyLabels(warrantyUnits(), labelSize))}
                testID="print-warranty-labels"
              />
              <Text style={{ color: colors.textFaint, fontSize: font.xs, marginTop: space.xs }}>
                Shop, branch, sale date, warranty end and a barcode of the serial (or bill) number for Warranty Check.
              </Text>
            </>
          ) : null}
        </Card>

        <SectionTitle right={sale.origin ? null : <DocSyncBadge doc={sale} />}>Bill {sale.number}</SectionTitle>
        {sale.origin ? <Banner tone="info" messages={[sale.origin === 'erp' ? 'Made in SACONE ERP.' : 'Made on another SAC-POS terminal.']} /> : null}
        {drawer?.state === 'opening' ? <Banner tone="info" messages={['Opening the cash drawer…']} /> : null}
        {drawer?.state === 'opened' ? <Banner tone="success" messages={['Cash drawer opened.']} /> : null}
        {drawer?.state === 'failed' ? (
          <Banner tone="danger" title="Cash drawer did not open" messages={[drawer.error || 'Could not reach SACONE.']} />
        ) : null}
        {drawer?.state === 'failed' ? (
          <Button
            title="Try opening the drawer again"
            icon="cash-outline"
            variant="secondary"
            onPress={() => void openCashDrawer(sale.id, { userId: sale.userId, reason: 'manual', billRef: sale.number })}
          />
        ) : null}
        {sale.syncError ? <Banner tone="danger" title="ERP could not post this bill" messages={[sale.syncError, 'A manager can fix and retry it in ERP → POS Devices & Sync → Sync inbox.']} /> : null}
        {sale.syncWarnings?.length ? <Banner tone="warning" messages={sale.syncWarnings} /> : null}

        <Card>
          {sale.series === 'quick' ? <KeyValue label="Bill type" value="Quick Bill (walk-in / unregistered, GST included)" muted /> : null}
          <KeyValue label="Date" value={new Date(sale.createdAt).toLocaleString('en-IN')} muted />
          <KeyValue label="Cashier" value={sale.userName} muted />
          {sale.customer ? <KeyValue label="Customer" value={sale.customer.name} muted /> : null}
          {sale.customerPo?.number ? <KeyValue label="Customer PO" value={poLabel(sale.customerPo)} muted /> : null}
          {sale.shipTo ? <KeyValue label="Ship to" value={[sale.shipTo.name, sale.shipTo.city].filter(Boolean).join(', ')} muted /> : null}
          {sale.transport?.vehicleNumber || sale.transport?.transporter ? <KeyValue label="Transport" value={[sale.transport.transporter, sale.transport.vehicleNumber].filter(Boolean).join(' · ')} muted /> : null}
          {sale.transport?.lrNumber ? <KeyValue label="LR / GR" value={sale.transport.lrNumber} muted /> : null}
          {sale.transport?.ewayBillNumber ? <KeyValue label="E-way bill" value={sale.transport.ewayBillNumber} muted /> : null}
          <Divider />
          {t.lines.map((l, i) => (
            <View key={`${l.productId}-${i}`} style={{ paddingVertical: 6 }}>
              <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <Text style={{ flex: 1, fontWeight: '600', color: colors.text }}>{l.name}</Text>
                <Text style={{ fontWeight: '700', color: colors.text }}>{formatMoney(l.lineTotal)}</Text>
              </Row>
              <Text style={{ color: colors.textMuted, fontSize: font.xs }}>
                {formatQty(l.quantity)} × {sale.series === 'quick' ? `${formatMoney(inclGst(l.unitPrice, l.gstRate))} incl. GST` : `${formatMoney(l.unitPrice)} · GST ${l.gstRate}%`}{sale.returned[l.productId] ? ` · returned ${sale.returned[l.productId]}` : ''}
              </Text>
            </View>
          ))}
          <Divider />
          {sale.series === 'quick' ? null : (
            <>
              <KeyValue label="Taxable" value={formatMoney(t.taxableAmount)} muted />
              <KeyValue label="GST" value={formatMoney(t.gstAmount)} muted />
            </>
          )}
          {t.itemDiscountTotal + t.invoiceDiscount > 0 ? (
            <KeyValue
              label="Discount"
              value={`− ${formatMoney(sale.series === 'quick'
                ? Math.max(0, t.lines.reduce((s, l) => s + inclGst(l.unitPrice, l.gstRate) * l.quantity - l.lineTotal, 0)) // incl. GST
                : t.itemDiscountTotal + t.invoiceDiscount)}`}
              muted
            />
          ) : null}
          <KeyValue label="Total" value={formatMoney(t.grandTotal)} bold />
          <Divider />
          {sale.payments.map((p, i) => <KeyValue key={i} label={`${METHOD[p.method]}${p.reference ? ` · ${p.reference}` : ''}`} value={formatMoney(p.amount)} muted />)}
          {sale.amountDue > 0 && sale.dueDate ? <KeyValue label="Credit due date" value={new Date(`${sale.dueDate}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })} bold /> : null}
          {sale.tendered ? <KeyValue label="Cash received" value={formatMoney(sale.tendered)} muted /> : null}
          {sale.change ? <KeyValue label="Change given" value={formatMoney(sale.change)} muted /> : null}
          {sale.cashDrawer && formatNotes(sale.cashDrawer.received) ? (
            <View style={{ marginTop: space.xs }}>
              <Text style={{ color: colors.textMuted, fontSize: font.xs }}>Notes received: {formatNotes(sale.cashDrawer.received)}</Text>
              {formatNotes(sale.cashDrawer.change) ? <Text style={{ color: colors.textMuted, fontSize: font.xs }}>Change notes: {formatNotes(sale.cashDrawer.change)}</Text> : null}
            </View>
          ) : null}
          {sale.exchange ? (
            <Text style={{ color: colors.primary, fontSize: font.xs, marginTop: space.xs }}>
              Exchange: {formatMoney(sale.exchange.credit)} paid by return {sale.exchange.returnNumber}
            </Text>
          ) : null}
        </Card>

        {saleReturns.length ? (
          <>
            <SectionTitle>Returns</SectionTitle>
            {saleReturns.map((r) => (
              <Card key={r.id} style={{ marginBottom: space.sm, padding: space.md }}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Text style={{ fontWeight: '700', color: colors.text }}>{r.number}</Text>
                  <DocSyncBadge doc={r} />
                </Row>
                <Text style={{ color: colors.textMuted, fontSize: font.xs, marginTop: 4 }}>
                  {r.lines.map((l) => `${l.name} × ${l.quantity}`).join(', ')} · {r.type === 'exchange' ? `exchanged ${formatMoney(r.total)}` : `refund ${formatMoney(r.total)} (${r.refundMethod})`}
                </Text>
                {r.approvedBy ? (
                  <Text style={{ color: colors.textMuted, fontSize: font.xs }}>Approved by {r.approvedBy.name} · {new Date(r.approvedBy.at).toLocaleString('en-IN')}</Text>
                ) : null}
              </Card>
            ))}
          </>
        ) : null}

        <View style={{ gap: space.sm, marginTop: space.lg }}>
          {canReturn && returnable ? (
            <Button title="Return / exchange items" icon="return-down-back-outline" variant="secondary" onPress={() => router.push({ pathname: '/return/[id]', params: { id: sale.id } })} />
          ) : null}
          {done ? <Button title="New sale" icon="add-circle-outline" size="lg" onPress={() => router.dismissTo('/sell')} testID="new-sale" /> : null}
        </View>
      </View>
    </Screen>
  );
}
