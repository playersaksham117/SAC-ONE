import { describe, expect, it } from 'vitest';
import { challanWhatsAppText, documentMail, gmailUrl, invoiceWhatsAppText, mailtoUrl, webWhatsAppUrl } from '../src/domain/share';

const bill = (n: number) => ({
  number: 'QB/0007', createdAt: '2026-12-23T06:00:00Z', customer: { name: 'A & B Traders' },
  totals: { lines: Array.from({ length: n }, (_, i) => ({ name: `Item ${i + 1}`, quantity: 1, lineTotal: 10 })), grandTotal: n * 10 },
});

describe('web share', () => {
  it('opens WhatsApp for the customer, or lets the user choose the chat', () => {
    expect(webWhatsAppUrl('a & b', '9876543210')).toBe('https://wa.me/919876543210?text=a%20%26%20b');
    expect(webWhatsAppUrl('x', null)).toBe('https://wa.me/?text=x');
  });

  it('labels quotations and shortens long bills', () => {
    const text = invoiceWhatsAppText(bill(32), 'Shop', { label: 'Quotation', maxLines: 30 });
    expect(text).toContain('Quotation: *QB/0007*');
    expect(text).toContain('30. Item 30');
    expect(text).not.toContain('Item 31');
    expect(text).toContain('…and 2 more items');
    expect(text).toContain('*Total: ');
    expect(invoiceWhatsAppText(bill(2))).toContain('Invoice: *QB/0007*');
    expect(invoiceWhatsAppText(bill(2))).not.toContain('more item');
  });

  it('fills in the email, with awkward characters kept inside the fields', () => {
    const m = documentMail({ label: 'Invoice', number: 'QB/0007', date: '2026-12-23T06:00:00Z', amount: 118, due: 18, customerName: 'A & B Traders', to: ' a+b@example.com ', shopName: 'Shop' });
    expect(m.subject).toBe('Invoice QB/0007 from Shop');
    expect(m.body).toContain('Balance due');
    const g = new URL(gmailUrl(m));
    expect(g.searchParams.get('to')).toBe('a+b@example.com');
    expect(g.searchParams.get('body')).toBe(m.body);
    const mt = mailtoUrl(m);
    expect(mt.startsWith('mailto:a%2Bb@example.com?subject=Invoice%20QB%2F0007')).toBe(true);
    expect(mt).toContain('A%20%26%20B');
    expect(gmailUrl({ ...m, to: null })).not.toContain('&to=');
  });

  it('a challan says it is not a sale', () => {
    const text = challanWhatsAppText({ challanNumber: 'DC/1', challanDate: '2026-12-23', purposeLabel: 'On approval', partyName: 'X', totalValue: 50, items: [{ productName: 'Fan', quantity: 2, unit: 'PCS' }] }, 'Shop');
    expect(text).toContain('not a sale');
    expect(text).toContain('1. Fan | Qty 2 PCS');
  });
});
