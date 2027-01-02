import { describe, expect, it, vi } from 'vitest';

vi.mock('expo-print', () => ({}));
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('../src/store/upiQr', () => ({ uploadedQr: () => null }));
vi.mock('../src/store/signStamp', () => ({ signStampImages: () => ({ sign: null, stamp: null, print: false }) }));
vi.mock('../src/services/documentShare', () => ({ DocumentShareService: {} }));
vi.mock('../src/store/persist', () => ({ jsonStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined } }));

const { billHtml, printName } = await import('../src/lib/receipt');
const { invoiceWhatsAppText } = await import('../src/domain/share');
const { useCart } = await import('../src/store/cart');
import type { Sale } from '../src/domain/types';

const base = { unit: 'pcs', quantity: 1, unitPrice: 100, listPrice: 100, discountAmount: 0, gstRate: 18, gross: 100, invoiceDiscountShare: 0, taxableAmount: 100, gstAmount: 18, lineTotal: 118 };
const a = { ...base, productId: 'p1', name: 'PVC GANG BOX 4 WAY TOPSON', sku: 'PVCTOP-GB-04W-6A', hsn: '3917', shortDescription: 'white, 6A', skuOnly: true };
const b = { ...base, productId: 'p2', name: 'ANCHOR ZIVA 6A SWITCH', sku: 'ANCZ-68001', hsn: '8536' };
const sale: Sale = {
  id: 's1', number: 'Q-1', createdAt: '2026-12-12T10:00:00.000Z', userId: 'u1', userName: 'Asha', customer: null,
  totals: { lines: [a, b], subtotal: 200, itemDiscountTotal: 0, invoiceDiscount: 0, taxableAmount: 200, cgstAmount: 18, sgstAmount: 18, igstAmount: 0, gstAmount: 36, grandTotal: 236, taxSplit: 'cgst_sgst' },
  payments: [{ method: 'cash', amount: 236 }], amountPaid: 236, amountDue: 0, returned: {}, sync: 'pending',
};
const plain = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('print items as SKU only', () => {
  for (const [size, layout] of [['A4', 'classic'], ['A5', 'modern'], ['A4', 'modern'], ['80mm', 'classic'], ['58mm', 'classic']] as const) {
    it(`${size} ${layout}: the marked line prints its SKU, the other its name`, () => {
      const text = plain(billHtml(sale, null, undefined, size, { layout }));
      expect(text).toContain('PVCTOP-GB-04W-6A');
      expect(text).not.toContain('GANG BOX');
      expect(text).not.toContain('white, 6A'); // short description left off too
      expect(text).toContain('ANCHOR ZIVA 6A SWITCH');
    });
  }
  it('a line with no SKU keeps its name', () => {
    expect(printName({ name: 'Labour', sku: ' ', skuOnly: true })).toBe('Labour');
  });
  it('WhatsApp text follows the same choice', () => {
    const text = invoiceWhatsAppText({ number: 'Q-1', createdAt: sale.createdAt, customer: null, totals: sale.totals });
    expect(text).toContain('1. PVCTOP-GB-04W-6A');
    expect(text).toContain('2. ANCHOR ZIVA 6A SWITCH');
  });
  it('cart: one line, then all lines, then none', () => {
    const cart = useCart.getState();
    cart.clear();
    for (const [id, name, sku] of [['p1', 'One', 'S1'], ['p2', 'Two', 'S2']]) {
      cart.add({ id, name, sku, unit: 'pcs', gstRate: 18, mrp: 0, price: 10, onHand: 1, available: 1, isActive: true, updatedAt: '' });
    }
    useCart.getState().updateLine('p1', { skuOnly: true });
    expect(useCart.getState().lines.map((l) => Boolean(l.skuOnly))).toEqual([true, false]);
    useCart.getState().setSkuOnlyAll(true);
    expect(useCart.getState().lines.every((l) => l.skuOnly)).toBe(true);
    useCart.getState().setSkuOnlyAll(false);
    expect(useCart.getState().lines.some((l) => l.skuOnly)).toBe(false);
  });
});
