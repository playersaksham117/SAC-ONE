import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { formatMoney, formatQty, round2 } from '../domain/money';
import { basicFromMinus, billDiscountExclGst, billDiscountInclGst, exclGst, inclGst } from '../domain/tax';
import type { CartLine } from '../domain/types';
import { validateLine } from '../domain/validation';
import { useCartTotals } from '../lib/useCartTotals';
import { holdCurrentBill, saveQuotation } from '../services/pos';
import { lineKey, useCart } from '../store/cart';
import { ExchangeNotice } from '../ui/ExchangeNotice';
import { useCan } from '../store/session';
import { confirm, notify } from '../ui/dialogs';
import { parseSerials } from '../domain/serials';
import { BatchInput } from '../ui/BatchInput';
import {
  Badge, Banner, Button, Card, Chip, Divider, Empty, Header, IconButton, KeyValue, Row, Screen, SectionTitle, Stepper,
  colors, font, radius, space,
} from '../ui/components';
import { goBack } from '../lib/nav';

/**
 * `minusGst` (a price box before GST): "-100" is taken as incl. GST and cut to the price before GST
 * at that rate (84.75 at 18%); the keypad then has a minus key.
 */
function NumberInput({ value, onCommit, label, testID, minusGst }: {
  value: number; onCommit: (v: number) => void; label: string; testID?: string; minusGst?: number | null;
}) {
  const [text, setText] = useState(String(value));
  const commit = () => {
    const basic = minusGst !== undefined ? basicFromMinus(text, minusGst) : null;
    if (basic !== null) setText(String(basic));
    onCommit(basic ?? (Number(text.replace(/[^0-9.]/g, '')) || 0));
  };
  return (
    <View style={{ flex: 1 }}>
      <Text style={{ fontSize: font.xs, color: colors.textMuted, marginBottom: 4, fontWeight: '600' }}>{label}</Text>
      <TextInput
        testID={testID}
        value={text}
        onChangeText={setText}
        onBlur={commit}
        onSubmitEditing={commit}
        keyboardType={minusGst !== undefined ? 'numeric' : 'decimal-pad'}
        style={{ height: 40, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, paddingHorizontal: 10, color: colors.text, backgroundColor: colors.surface }}
      />
    </View>
  );
}

/**
 * One cart line. On a Quick Bill (`quick`) the counter sees and types GST-inclusive rates and
 * discounts only; they are turned into the price before GST that the bill holds, so the ERP still
 * books the taxable value and works out GST, margin and profit.
 */
/** A line's amount before the bill discount (incl. GST on a Quick Bill). */
function quickLineAmount(line: CartLine, quick: boolean): number {
  return quick
    ? inclGst(line.unitPrice, line.gstRate) * line.quantity - inclGst(line.discountAmount, line.gstRate)
    : line.unitPrice * line.quantity - line.discountAmount;
}

/** Small pill switch: print this line (or every line) as its SKU only. */
function SkuPill({ on, label, onPress, hint, testID }: { on: boolean; label: string; onPress: () => void; hint: string; testID?: string }) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      accessibilityLabel={hint}
      testID={testID}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', gap: 4, height: 26, paddingHorizontal: 10, borderRadius: 999, borderWidth: 1,
        borderColor: on ? colors.primary : colors.border,
        backgroundColor: on ? colors.primary : pressed ? colors.primarySoft : colors.surface,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <Ionicons name={on ? 'checkmark-circle' : 'barcode-outline'} size={14} color={on ? '#fff' : colors.textMuted} />
      <Text style={{ fontSize: 11, fontWeight: '800', letterSpacing: 0.5, color: on ? '#fff' : colors.textMuted }}>{label}</Text>
    </Pressable>
  );
}

export function LineRow({ line, canOverride, canCost, quick = false }: { line: CartLine; canOverride: boolean; canCost: boolean; quick?: boolean }) {
  const { setQty, updateLine } = useCart.getState();
  const [open, setOpen] = useState(false);
  // services start with their details open: the work differs for every customer
  const [detailsOpen, setDetailsOpen] = useState(line.itemType === 'service');
  const [descText, setDescText] = useState(line.shortDescription ?? '');
  const [serialOpen, setSerialOpen] = useState(Boolean(line.serialNumbers?.length));
  const [serialText, setSerialText] = useState((line.serialNumbers || []).join('\n'));
  const serialCheck = parseSerials(serialText, line.quantity);
  const [batchOpen, setBatchOpen] = useState(Boolean(line.batchNumber));
  const goods = line.itemType !== 'service';
  const hasWarranty = Boolean(line.warranty || line.guarantee);
  const issues = validateLine(line, { canOverridePrice: canOverride });
  const rate = quick ? inclGst(line.unitPrice, line.gstRate) : line.unitPrice;
  const listRate = quick ? inclGst(line.listPrice, line.gstRate) : line.listPrice;
  const discount = quick ? inclGst(line.discountAmount, line.gstRate) : line.discountAmount;
  const lineGross = quickLineAmount(line, quick);
  const hasSku = Boolean(line.sku?.trim());
  const skuOnly = Boolean(line.skuOnly) && hasSku;
  return (
    <Card style={{ marginBottom: space.sm, padding: space.md }}>
      <Row style={{ alignItems: 'flex-start' }}>
        <View style={{ flex: 1 }}>
          <Text style={{ fontWeight: '700', fontSize: font.md, color: skuOnly ? colors.textMuted : colors.text }} numberOfLines={2}>{line.name}</Text>
          {skuOnly ? (
            <Row gap={6} style={{ marginTop: 4, alignSelf: 'flex-start', backgroundColor: colors.primarySoft, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 }}>
              <Ionicons name="print-outline" size={13} color={colors.primary} />
              <Text style={{ fontSize: font.xs, color: colors.primary, fontWeight: '600' }}>Prints as</Text>
              <Text style={{ fontSize: font.xs, color: colors.primaryDark, fontWeight: '800', fontFamily: 'monospace' }} numberOfLines={1}>{line.sku.trim()}</Text>
            </Row>
          ) : null}
          <Text style={{ color: colors.textMuted, fontSize: font.xs, marginTop: 2 }}>
            {formatMoney(rate)} × {formatQty(line.quantity)} {line.unit}{quick ? ' · incl. GST' : ` · GST ${line.gstRate}%`} · Retail {formatMoney(listRate)}
          </Text>
          {line.discountAmount > 0 ? <Badge tone="success" label={`− ${formatMoney(discount)} discount`} /> : null}
          {Math.abs(line.unitPrice - line.listPrice) > 0.001 ? <Badge tone="warning" label={`Price changed (retail ${formatMoney(listRate)})`} /> : null}
          {!detailsOpen && line.shortDescription ? <Text style={{ color: colors.textMuted, fontSize: font.xs, marginTop: 2 }} numberOfLines={2}>{line.shortDescription}</Text> : null}
          {!detailsOpen && canCost && line.costAmount != null ? <Text style={{ color: colors.textFaint, fontSize: font.xs }}>Cost to us {formatMoney(line.costAmount)}</Text> : null}
        </View>
        <View style={{ alignItems: 'flex-end', gap: 6 }}>
          <Text style={{ fontWeight: '800', fontSize: font.md, color: colors.text }}>{formatMoney(lineGross)}</Text>
          {hasSku ? (
            <SkuPill
              on={skuOnly}
              label="SKU"
              hint={skuOnly ? `Print ${line.name} by name` : `Print ${line.name} as SKU ${line.sku} only`}
              onPress={() => updateLine(lineKey(line), { skuOnly: !skuOnly })}
              testID={`sku-only-${lineKey(line)}`}
            />
          ) : null}
        </View>
      </Row>
      <Row style={{ marginTop: space.sm, justifyContent: 'space-between', flexWrap: 'wrap', rowGap: space.sm }}>
        <Stepper value={line.quantity} onChange={(v) => setQty(lineKey(line), v)} />
        <Pressable onPress={() => setSerialOpen(!serialOpen)} hitSlop={8}>
          <Row gap={4}>
            <Ionicons name="barcode-outline" size={16} color={hasWarranty ? colors.primary : colors.textMuted} />
            <Text style={{ color: hasWarranty ? colors.primary : colors.textMuted, fontWeight: '700', fontSize: font.sm }}>
              Serial no.{line.serialNumbers?.length ? ` (${line.serialNumbers.length})` : ''}
            </Text>
          </Row>
        </Pressable>
        {goods ? (
          <Pressable onPress={() => setBatchOpen(!batchOpen)} hitSlop={8} testID={`batch-toggle-${line.productId}`}>
            <Row gap={4}>
              <Ionicons name="layers-outline" size={16} color={line.batchNumber ? colors.primary : colors.textMuted} />
              <Text style={{ color: line.batchNumber ? colors.primary : colors.textMuted, fontWeight: '700', fontSize: font.sm }}>
                Batch{line.batchNumber ? ` ${line.batchNumber}` : ''}
              </Text>
            </Row>
          </Pressable>
        ) : null}
        <Pressable onPress={() => setDetailsOpen(!detailsOpen)} hitSlop={8}>
          <Row gap={4}>
            <Ionicons name="create-outline" size={16} color={line.itemType === 'service' || line.shortDescription ? colors.primary : colors.textMuted} />
            <Text style={{ color: line.itemType === 'service' || line.shortDescription ? colors.primary : colors.textMuted, fontWeight: '700', fontSize: font.sm }}>
              Short description{line.shortDescription ? ' ✓' : ''}
            </Text>
          </Row>
        </Pressable>
        {canOverride ? (
          <Pressable onPress={() => setOpen(!open)} hitSlop={8}>
            <Row gap={4}>
              <Ionicons name="pricetag-outline" size={16} color={colors.primary} />
              <Text style={{ color: colors.primary, fontWeight: '700', fontSize: font.sm }}>Price / discount</Text>
            </Row>
          </Pressable>
        ) : null}
      </Row>
      {open && canOverride ? (
        <Row style={{ marginTop: space.sm }} gap={space.sm}>
          {quick ? (
            <>
              <NumberInput key={`r${line.unitPrice}`} label="Rate ₹ (incl. GST)" value={rate} onCommit={(v) => updateLine(lineKey(line), { unitPrice: exclGst(v, line.gstRate, line.listPrice) })} testID={`rate-${line.productId}`} />
              <NumberInput key={`d${line.discountAmount}`} label="Line discount ₹ (incl. GST)" value={discount} onCommit={(v) => updateLine(lineKey(line), { discountAmount: exclGst(v, line.gstRate) })} testID={`disc-${line.productId}`} />
            </>
          ) : (
            <>
              <NumberInput key={`u${line.unitPrice}`} label="Unit price (excl. GST) · -amount = incl. GST" value={line.unitPrice} minusGst={line.gstRate} onCommit={(v) => updateLine(lineKey(line), { unitPrice: v })} testID={`unit-${line.productId}`} />
              <NumberInput label="Line discount ₹" value={line.discountAmount} onCommit={(v) => updateLine(lineKey(line), { discountAmount: v })} />
            </>
          )}
        </Row>
      ) : null}
      {detailsOpen ? (
        <View style={{ marginTop: space.sm, gap: space.sm }}>
          <View>
            <Text style={{ fontSize: font.xs, color: colors.textMuted, marginBottom: 4, fontWeight: '600' }}>
              {line.itemType === 'service'
                ? 'Work done for this customer (prints on the bill)'
                : 'Short description: prints under the item on this bill only (the product in the ERP is not changed)'}
            </Text>
            <TextInput
              value={descText}
              onChangeText={(t) => { setDescText(t); updateLine(lineKey(line), { shortDescription: t.trim() || null }); }}
              placeholder={line.itemType === 'service' ? 'e.g. AC gas refill + coil cleaning, 2 units, Sector 21' : 'e.g. 1200 mm, 75 W, 5-star, colour white'}
              placeholderTextColor={colors.textFaint}
              multiline
              maxLength={500}
              style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: space.sm, color: colors.text, minHeight: 44 }}
              testID={`desc-${line.productId}`}
            />
          </View>
          {canCost ? (
            <NumberInput
              label={line.itemType === 'service' ? 'Cost to us for this job ₹ (not printed)' : 'Cost to us for this line ₹ (not printed)'}
              value={line.costAmount ?? 0}
              onCommit={(v) => updateLine(lineKey(line), { costAmount: v > 0 ? v : null })}
              testID={`cost-${line.productId}`}
            />
          ) : null}
        </View>
      ) : null}
      {batchOpen && goods ? (
        <View style={{ marginTop: space.sm }}>
          <BatchInput productId={line.productId} value={line.batchNumber} onChange={(v) => updateLine(lineKey(line), { batchNumber: v })} testID={`batch-${line.productId}`} />
        </View>
      ) : null}
      {serialOpen ? (
        <View style={{ marginTop: space.sm }}>
          <TextInput
            value={serialText}
            onChangeText={(t) => {
              setSerialText(t);
              const next = parseSerials(t, line.quantity);
              if (!next.error) updateLine(lineKey(line), { serialNumbers: next.serials });
            }}
            placeholder={`Serial number${line.quantity > 1 ? 's, one per line' : ''}${hasWarranty ? ' (for warranty)' : ''}`}
            placeholderTextColor={colors.textFaint}
            multiline
            autoCapitalize="characters"
            autoCorrect={false}
            style={{ borderWidth: 1, borderColor: serialCheck.error ? colors.danger : colors.border, borderRadius: 10, padding: space.sm, color: colors.text, fontFamily: 'monospace', minHeight: 44 }}
            testID={`serials-${line.productId}`}
          />
          {serialCheck.error ? <Text style={{ color: colors.danger, fontSize: font.xs, marginTop: 2 }}>{serialCheck.error}</Text> : null}
        </View>
      ) : null}
      {issues.length ? <View style={{ marginTop: space.sm }}><Banner tone="danger" messages={issues.map((i) => i.message)} /></View> : null}
    </Card>
  );
}

export default function Cart() {
  return <CartView />;
}

/** The cart beside the products on the wide Sell screen (SAC-POS web, tablets). */
export function CartPanel() {
  return <CartView embedded />;
}

function CartView({ embedded = false }: { embedded?: boolean }) {
  const { totals, customer, lines, invoiceDiscount } = useCartTotals();
  const canOverride = useCan('overridePrice');
  const canCost = useCan('enterCost');
  const setInvoiceDiscount = useCart((s) => s.setInvoiceDiscount);
  const setCustomer = useCart((s) => s.setCustomer);
  const canQuote = useCan('quote');
  const quoting = useCart((s) => s.mode === 'quotation') && canQuote;
  const fromQuotation = useCart((s) => s.fromQuotation);
  const [validDays, setValidDays] = useState(15);
  // Quick Bill: GST-inclusive rates, discounts and totals only (the ERP works out GST, margin, profit)
  const quick = useCart((s) => s.series === 'quick') && !quoting;
  const quickItems = round2(lines.reduce((s, l) => s + quickLineAmount(l, true), 0));
  const quickBillDiscount = billDiscountInclGst(invoiceDiscount, lines);
  const quickRoundOff = round2(totals.grandTotal - (quickItems - quickBillDiscount));
  const setSkuOnlyAll = useCart((s) => s.setSkuOnlyAll);
  const skuLines = lines.filter((l) => l.sku?.trim());
  const skuOn = skuLines.filter((l) => l.skuOnly).length;
  const allSku = skuLines.length > 0 && skuOn === skuLines.length;

  const save = () => {
    try {
      const q = saveQuotation({ validDays });
      router.replace({ pathname: '/quotation/[id]', params: { id: q.id, done: '1' } });
    } catch (e) {
      notify('Cannot save quotation', (e as Error).message);
    }
  };

  const clear = async () => {
    const ex = useCart.getState().exchange;
    const message = ex
      ? `This also cancels the exchange: give the customer ${formatMoney(ex.amount)} in cash for return ${ex.returnNumber}.`
      : 'All items will be removed.';
    if (await confirm('Clear cart?', message, 'Clear', true)) {
      useCart.getState().clear();
      if (!embedded) goBack();
    }
  };

  const hold = () => {
    if (useCart.getState().exchange) {
      notify('Cannot hold', 'Finish the exchange first: the returned value is waiting to be used on this bill.');
      return;
    }
    try {
      holdCurrentBill();
      if (!embedded) goBack();
    } catch (e) {
      notify('Cannot hold', (e as Error).message);
    }
  };

  if (!lines.length && embedded) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', padding: space.lg }}>
        <Empty icon="cart-outline" title={quoting ? 'Quotation is empty' : 'Cart is empty'} message="Click products (or scan a barcode) to add them. F2 search · F9 checkout." />
      </View>
    );
  }

  if (!lines.length) {
    return (
      <Screen>
        <Header title="Cart" onBack={() => goBack()} />
        <Empty icon="cart-outline" title="Cart is empty" message="Tap products on the Sell screen to add them." action={<Button title="Back to products" onPress={() => goBack()} />} />
      </Screen>
    );
  }

  const footer = (
        <View style={{ padding: space.lg, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border }}>
          {quoting ? (
            <>
              <Row gap={space.xs} style={{ marginBottom: space.sm, alignItems: 'center' }}>
                <Text style={{ color: colors.textMuted, fontSize: font.sm, marginRight: 4 }}>Valid for</Text>
                {[7, 15, 30].map((d) => <Chip key={d} label={`${d} days`} active={validDays === d} onPress={() => setValidDays(d)} />)}
              </Row>
              <Button title={`Save quotation ${formatMoney(totals.grandTotal)}`} icon="document-text-outline" onPress={save} testID="save-quotation" />
            </>
          ) : (
            <Row>
              <Button title="Hold" variant="secondary" icon="pause" onPress={hold} style={{ flex: 1 }} />
              <Button title={`Checkout ${formatMoney(totals.grandTotal)}`} icon="card-outline" onPress={() => router.push('/checkout')} style={{ flex: 2 }} testID="go-checkout" />
            </Row>
          )}
        </View>
  );
  const title = <Header title={quoting ? 'Quotation' : 'Cart'} subtitle={`${lines.length} item(s)`} onBack={embedded ? undefined : () => goBack()} right={<IconButton icon="trash-outline" label="Clear cart" tone="danger" onPress={clear} />} />;
  const body = (
      <View style={{ paddingHorizontal: space.lg, paddingBottom: space.lg }}>
        <ExchangeNotice />
        {quoting ? <Banner tone="info" messages={['Quotation: no stock or money moves. Customers can be walk-in.']} /> : null}
        {!quoting && fromQuotation ? <Banner tone="info" messages={[`From quotation ${fromQuotation.number}: completing this sale marks it converted.`]} /> : null}
        <SectionTitle>Customer</SectionTitle>
        <Card onPress={() => router.push('/customer-picker')} style={{ padding: space.md }}>
          <Row>
            <Ionicons name={customer ? 'person' : 'person-outline'} size={22} color={colors.primary} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '700', color: colors.text }}>{customer ? customer.name : 'Walk-in customer'}</Text>
              <Text style={{ color: colors.textMuted, fontSize: font.xs }}>
                {customer ? [customer.phone, customer.gstin && `GSTIN ${customer.gstin}`].filter(Boolean).join(' · ') || 'No phone' : 'Tap to select for credit or GST bill'}
              </Text>
            </View>
            {customer ? <IconButton icon="close" label="Remove customer" onPress={() => setCustomer(null)} /> : <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />}
          </Row>
          {customer && !customer.creditApproved && !quoting ? (
            <View style={{ marginTop: 6 }}><Badge tone="neutral" label="Cash only · credit needs admin approval" /></View>
          ) : null}
          {customer && customer.outstanding > 0 ? (
            <View style={{ marginTop: 6 }}><Badge tone="warning" label={`Outstanding ${formatMoney(customer.outstanding)}${customer.creditLimit ? ` / limit ${formatMoney(customer.creditLimit)}` : ''}`} /></View>
          ) : null}
        </Card>

        <SectionTitle
          right={skuLines.length ? (
            <SkuPill
              on={allSku}
              label={allSku ? 'ALL AS SKU' : skuOn ? `SKU ${skuOn}/${skuLines.length}` : 'ALL AS SKU'}
              hint={allSku ? 'Print every item by name' : 'Print every item as its SKU only'}
              onPress={() => setSkuOnlyAll(!allSku)}
              testID="sku-only-all"
            />
          ) : null}
        >
          Items
        </SectionTitle>
        {lines.map((l) => <LineRow key={lineKey(l)} line={l} canOverride={canOverride} canCost={canCost} quick={quick} />)}

        <SectionTitle>Bill</SectionTitle>
        <Card>
          {canOverride ? (
            <View style={{ marginBottom: space.sm }}>
              {quick ? (
                <NumberInput
                  key={`b${invoiceDiscount}`}
                  label="Bill discount ₹ (incl. GST)"
                  value={billDiscountInclGst(invoiceDiscount, lines)}
                  onCommit={(v) => setInvoiceDiscount(billDiscountExclGst(v, lines))}
                  testID="bill-discount"
                />
              ) : (
                <NumberInput label="Bill discount ₹ (before GST)" value={invoiceDiscount} onCommit={setInvoiceDiscount} testID="bill-discount" />
              )}
            </View>
          ) : null}
          {quick ? (
            <>
              <KeyValue label="Items (incl. GST)" value={formatMoney(quickItems)} muted />
              {quickBillDiscount > 0 ? <KeyValue label="Bill discount" value={`− ${formatMoney(quickBillDiscount)}`} muted /> : null}
              {Math.abs(quickRoundOff) >= 0.01 ? <KeyValue label="Round off" value={formatMoney(quickRoundOff)} muted /> : null}
              <Divider />
              <KeyValue label="Total" value={formatMoney(totals.grandTotal)} bold />
            </>
          ) : (
            <>
          <KeyValue label="Subtotal" value={formatMoney(totals.subtotal)} muted />
          {totals.itemDiscountTotal + totals.invoiceDiscount > 0 ? (
            <KeyValue label="Discount" value={`− ${formatMoney(totals.itemDiscountTotal + totals.invoiceDiscount)}`} muted />
          ) : null}
          <KeyValue label="Taxable" value={formatMoney(totals.taxableAmount)} muted />
          {totals.taxSplit === 'igst'
            ? <KeyValue label="IGST" value={formatMoney(totals.igstAmount)} muted />
            : (
              <>
                <KeyValue label="CGST" value={formatMoney(totals.cgstAmount)} muted />
                <KeyValue label="SGST" value={formatMoney(totals.sgstAmount)} muted />
              </>
            )}
          <Divider />
          <KeyValue label="Total" value={formatMoney(totals.grandTotal)} bold />
            </>
          )}
        </Card>
      </View>
  );

  if (embedded) {
    return (
      <View style={{ flex: 1 }}>
        {title}
        <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled">{body}</ScrollView>
        {footer}
      </View>
    );
  }
  return (
    <Screen padded={false} scroll footer={footer}>
      {title}
      {body}
    </Screen>
  );
}
