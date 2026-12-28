import { describe, expect, it, vi } from 'vitest';

vi.mock('expo-print', () => ({}));
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('../src/store/upiQr', () => ({ uploadedQr: () => null }));
vi.mock('../src/store/signStamp', () => ({ signStampImages: () => ({ sign: null, stamp: null, print: false }) }));
vi.mock('../src/services/documentShare', () => ({ DocumentShareService: {} }));

const { billHtml, quotationForPrint } = await import('../src/lib/receipt');
import type { Quotation } from '../src/domain/types';

// Quotation lines: 2 × ₹100 + 18% GST = ₹118 each incl. GST → ₹236
const line = {
  productId: 'p1', name: 'Steel Bottle', sku: 'B1', hsn: '7323', unit: 'pcs', quantity: 2, unitPrice: 100, listPrice: 100,
  discountAmount: 0, gstRate: 18, gross: 200, invoiceDiscountShare: 0, taxableAmount: 200, gstAmount: 36, lineTotal: 236,
};
const quote: Quotation = {
  id: 'q1', number: 'Q1-0001', createdAt: '2026-12-28T10:00:00.000Z', userId: 'u1', userName: 'Asha', customer: null,
  totals: { lines: [line], subtotal: 200, itemDiscountTotal: 0, invoiceDiscount: 0, taxableAmount: 200, cgstAmount: 18, sgstAmount: 18, igstAmount: 0, gstAmount: 36, grandTotal: 236, taxSplit: 'cgst_sgst' },
  validUntil: '2027-01-12', notes: 'Delivery by Friday <b>', terms: '1. 50% advance\n\n2) Balance on delivery', status: 'open', sync: 'pending',
};
const plain = (html: string) => html.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const invoice = { terms: 'Invoice term', quotationTerms: 'Usual quotation term' };

describe('quotation notes and terms & conditions on the print', () => {
  for (const [size, layout] of [['A4', 'modern'], ['A5', 'modern'], ['A4', 'classic'], ['80mm', 'classic']] as const) {
    it(`${layout} ${size}`, () => {
      const html = billHtml(quotationForPrint(quote), null, undefined, size, { layout, invoice });
      const text = plain(html);
      expect(text).toContain('Delivery by Friday &lt;b&gt;');
      expect(text).toMatch(/1\. +50% advance/);
      expect(text).toMatch(/2\. +Balance on delivery/);
      expect(text).not.toContain('Usual quotation term');
      expect(text).not.toContain('Invoice term');
      const usual = plain(billHtml(quotationForPrint({ ...quote, notes: null, terms: null }), null, undefined, size, { layout, invoice }));
      expect(usual).toContain('Usual quotation term');
    });
  }
  it('a Modern bill is unchanged', () => {
    const sale = { ...quotationForPrint(quote), docKind: undefined };
    const text = plain(billHtml(sale, null, undefined, 'A4', { layout: 'modern', invoice }));
    expect(text).not.toContain('50% advance');
    expect(text).toContain('Thank you for your business');
  });
});

describe('the ERP quotation print', () => {
  const erpQuote = {
    quotationNumber: 'T/Q/0001/26-27', quotationDate: '2026-12-28', validUntil: '2027-01-12', customerSnapshot: {}, grandTotal: 7434,
    subtotal: 6300, taxableAmount: 6300, gstAmount: 1134, cgstAmount: 567, sgstAmount: 567,
    notes: 'Site ready · From COUNTER (POS1-Q1-0001)', customerNotes: 'Site ready', termsConditions: 'Net 15 days\nFreight extra',
    items: [{ productName: 'CABLE', hsnCode: '8544', unitAbbreviation: 'MTRS', quantity: 180, unitPrice: 35, gstPercentage: 18, taxableAmount: 6300, gstAmount: 1134, lineTotal: 7434 }],
  };
  for (const [size, layout] of [['A4', 'modern'], ['A5', 'modern'], ['A4', 'classic']] as const) {
    it(`${layout} ${size}: unit, notes and terms`, async () => {
      // @ts-ignore plain JS from the ERP
      const { documentHtml, quotationDocument } = await import('../../sacone-erp/lib/bill-document.js');
      const text = plain(documentHtml(quotationDocument(erpQuote, invoice), null, size, { layout, invoice }));
      expect(text).toMatch(/180(\.000)? MTRS/);
      expect(text).toContain('Site ready');
      expect(text).not.toContain('COUNTER');
      expect(text).toMatch(/1\. +Net 15 days/);
      expect(text).toMatch(/2\. +Freight extra/);
      expect(text).not.toContain('Invoice term');
    });
  }
});
