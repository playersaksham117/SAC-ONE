'use client';

/**
 * Plain notes on what a small business (MSME) needs to file on the GST portal. Rules change by
 * notification: the guide says so, and links to the portal.
 */
const BLOCKS = [
  {
    icon: '📅',
    title: 'Which returns, when',
    tone: 'from-indigo-50',
    items: [
      ['GSTR-1 (sales)', 'Monthly by the 11th of the next month. Under QRMP (turnover up to ₹5 crore, chosen on the portal): quarterly by the 13th after the quarter, with optional IFF for B2B bills of months 1 and 2 by the 13th.'],
      ['GSTR-3B (summary + tax payment)', 'Monthly by the 20th. Under QRMP: quarterly by the 22nd or 24th (Punjab, Haryana, Delhi, UP and other northern states: 24th), with tax for months 1 and 2 paid by challan PMT-06 by the 25th.'],
      ['Composition dealers', 'CMP-08 (tax payment) quarterly by the 18th; GSTR-4 yearly by 30 April. No input credit, no tax collected on the bill (“Bill of Supply”).'],
      ['GSTR-9 (annual)', 'By 31 December after the year. Optional if turnover is up to ₹2 crore. GSTR-9C (reconciliation) when above ₹5 crore.'],
      ['Nil month', 'If nothing was sold or bought, file nil GSTR-1 and GSTR-3B (also possible by SMS). Not filing still attracts the late fee.'],
    ],
  },
  {
    icon: '⚠️',
    title: 'Late fee, interest, time limits',
    tone: 'from-rose-50',
    items: [
      ['Late fee', '₹50 a day (₹25 CGST + ₹25 SGST) per return; ₹20 a day for nil returns; capped by turnover. Paid in cash, not from input credit.'],
      ['Interest', '18% a year on tax paid in cash after the due date, from the due date to the day paid.'],
      ['3-year bar', 'A return cannot be filed more than 3 years after its due date. Keep months filed in order: GSTR-3B cannot be filed until earlier months are filed.'],
      ['Order', 'File GSTR-1 before GSTR-3B. A GSTR-1 mistake found after filing goes in GSTR-1A of the same month (before 3B) or as an amendment in a later GSTR-1.'],
    ],
  },
  {
    icon: '🧾',
    title: 'On every bill',
    tone: 'from-emerald-50',
    items: [
      ['HSN / SAC', 'Turnover up to ₹5 crore: at least 4 digits on B2B bills; above ₹5 crore: 6 digits. GSTR-1 Table 12 takes 4, 6 or 8 digits only, with B2B and B2C in separate tabs.'],
      ['Buyer GSTIN and state', 'A wrong GSTIN gives your buyer no credit and comes back as a dispute. The place of supply decides IGST (other state) or CGST + SGST (same state).'],
      ['Invoice number', 'Up to 16 characters, unique in the financial year, one series per type. Cancelled numbers are reported in Table 13 (documents issued).'],
      ['E-way bill', 'For goods moved worth more than ₹50,000 (per consignment): generate on ewaybillgst.gov.in before the goods leave.'],
      ['E-invoice (IRN)', 'Needed only when yearly turnover in any year since 2017-18 crossed ₹5 crore: B2B bills must be registered on the IRP (with ₹10 crore+, within 30 days of the bill date).'],
    ],
  },
  {
    icon: '📥',
    title: 'Input credit (ITC) on purchases',
    tone: 'from-sky-50',
    items: [
      ['Only what is in GSTR-2B', 'Claim credit only for bills your supplier has uploaded (they appear in your GSTR-2B, ready on the 14th). Match them in the “GSTR-2B Match” tab and chase suppliers for missing ones.'],
      ['IMS', 'In the Invoice Management System on the portal you can accept, reject or keep pending each supplier bill before the 2B is made; accepted ones flow into 3B.'],
      ['Pay the supplier in 180 days', 'Credit taken on a bill not paid within 180 days of its date must be reversed (with interest) and can be taken again on payment.'],
      ['Last date', 'Credit of a year can be taken up to 30 November of the next year (or the annual return, if earlier).'],
      ['Blocked credit', 'No credit on food, cars (with exceptions), personal use, or goods for building your own premises; none from composition / unregistered suppliers.'],
      ['Reverse charge', 'For some services (goods transport agency, advocate, rent of commercial property from an unregistered landlord, and others) the buyer pays the GST in cash and then takes the credit.'],
    ],
  },
  {
    icon: '🌐',
    title: 'Filing on gst.gov.in',
    tone: 'from-violet-50',
    items: [
      ['GSTR-1', 'Returns → Returns dashboard → year, month → GSTR-1 → Prepare offline → Upload the JSON from SACONE → wait for “Processed” → Prepare online: check the summary → Submit → File with DSC or EVC (OTP).'],
      ['GSTR-3B', 'Table 3 (sales) is filled from GSTR-1 and cannot be changed in 3B; Table 4 (credit) from GSTR-2B. Compare with SACONE, pay any cash in Payment of tax (create challan, pay by net banking / UPI), then File with DSC or EVC.'],
      ['Credit ledger', 'Services → Ledgers → Electronic credit ledger shows the credit left: enter it in 3B as “credit brought forward” when the months don’t match.'],
      ['ARN', 'After filing the portal shows an ARN: enter it with the date in SACONE so the month is marked filed and later changes are flagged.'],
    ],
  },
];

export default function GstGuide() {
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        <b>Notes for small businesses.</b> Dates, limits and forms change by notification: before filing, check the GST portal
        {' '}(<a className="font-semibold underline" href="https://www.gst.gov.in" target="_blank" rel="noopener noreferrer">gst.gov.in</a>) or ask your CA. SACONE prepares the figures and the upload file; filing and paying happen on the portal.
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {BLOCKS.map((b) => (
          <section key={b.title} className={`rounded-2xl border border-slate-200 bg-gradient-to-br ${b.tone} to-white p-5 shadow-sm`}>
            <h3 className="mb-3 flex items-center gap-2 text-base font-bold text-slate-900"><span className="text-xl">{b.icon}</span>{b.title}</h3>
            <dl className="space-y-3">
              {b.items.map(([k, v]) => (
                <div key={k}>
                  <dt className="text-sm font-semibold text-slate-800">{k}</dt>
                  <dd className="mt-0.5 text-sm leading-relaxed text-slate-600">{v}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </div>
  );
}
