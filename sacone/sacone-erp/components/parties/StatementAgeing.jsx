'use client';

import { useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';

const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const istDay = (plus = 0) => new Date(Date.now() + 330 * 60000 + plus * 86400000).toISOString().slice(0, 10);
const dmy = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

const BUCKETS = {
  current: ['Not due', 'text-emerald-700 bg-emerald-50 border-emerald-200'],
  '1-30': ['1–30 days', 'text-amber-700 bg-amber-50 border-amber-200'],
  '31-60': ['31–60 days', 'text-orange-700 bg-orange-50 border-orange-200'],
  '61-90': ['61–90 days', 'text-red-700 bg-red-50 border-red-200'],
  '91-180': ['91–180 days', 'text-red-800 bg-red-100 border-red-300'],
  '180+': ['180+ days', 'text-white bg-red-700 border-red-800'],
};

/** Ageing of the open bills (as of today) on a customer / supplier statement. */
export function StatementAgeingTable({ ageing, partyType }) {
  const [bucket, setBucket] = useState('');
  if (!ageing) return null;
  const rows = bucket ? ageing.items.filter((i) => i.bucket === bucket) : ageing.items;
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 print:break-inside-avoid">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-semibold">Ageing (as of {dmy(ageing.asOf)})</h3>
        <div className="text-sm text-slate-600">
          {partyType === 'customer' ? 'Due' : 'Payable'}: <strong>{money(ageing.total)}</strong>
          {' · '}Overdue: <strong className={ageing.overdueTotal > 0 ? 'text-red-700' : ''}>{money(ageing.overdueTotal)}</strong>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        {ageing.buckets.map((b) => {
          const [label, cls] = BUCKETS[b.key] || [b.key, 'border-slate-200 bg-white'];
          return (
            <button
              key={b.key}
              type="button"
              onClick={() => setBucket(bucket === b.key ? '' : b.key)}
              className={`rounded-lg border px-3 py-2 text-left ${cls} ${bucket === b.key ? 'ring-2 ring-slate-900' : ''}`}
            >
              <div className="text-[11px] font-semibold uppercase tracking-wide opacity-80">{label}</div>
              <div className="text-sm font-bold tabular-nums">{money(b.amount)}</div>
              <div className="text-[11px] opacity-80">{b.count} {b.count === 1 ? 'bill' : 'bills'}</div>
            </button>
          );
        })}
      </div>
      {rows.length > 0 ? (
        <div className="mt-3 overflow-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left">
              <tr>
                <th className="px-3 py-2">{partyType === 'customer' ? 'Invoice' : 'Bill'}</th>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2">Due date</th>
                <th className="px-3 py-2 text-right">Amount</th>
                <th className="px-3 py-2 text-right">Paid</th>
                <th className="px-3 py-2 text-right">Due</th>
                <th className="px-3 py-2 text-right">Days overdue</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((i) => (
                <tr key={i.id}>
                  <td className="px-3 py-2 font-medium">{i.number}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{dmy(i.date)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{i.dueDate ? dmy(i.dueDate) : '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{money(i.amount)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{money(i.paid)}</td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums">{money(i.due)}</td>
                  <td className={`px-3 py-2 text-right tabular-nums ${i.daysOverdue > 0 ? 'text-red-700 font-semibold' : 'text-emerald-700'}`}>
                    {i.daysOverdue > 0 ? i.daysOverdue : 'Not due'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="mt-3 text-sm text-slate-500">{bucket ? 'No bills in this bucket.' : 'Nothing open: no bills are due.'}</p>
      )}
    </div>
  );
}

const TONES = [
  ['friendly', 'Friendly'],
  ['firm', 'Firm'],
  ['final', 'Final notice'],
];

function reminderText({ partyType, party, ageing, tone, withBills, onlyOverdue }) {
  const firm = ageing.firmName || 'us';
  const open = ageing.items.filter((i) => i.due > 0.009 && (!onlyOverdue || i.daysOverdue > 0));
  const amount = onlyOverdue ? ageing.overdueTotal : ageing.total;
  const bills = withBills && open.length
    ? `\n\n${open.map((i) => `• ${i.number} dated ${dmy(i.date)}: ${money(i.due)}${i.daysOverdue > 0 ? ` (${i.daysOverdue} days overdue)` : ''}`).join('\n')}`
    : '';
  const name = party?.name || '';
  if (partyType === 'supplier') {
    return `Dear ${name},\n\nAs per our books, the balance payable to you as on ${dmy(ageing.asOf)} is ${money(ageing.total)}.${bills}\n\nPlease confirm this balance or share your statement if it differs.\n\nRegards,\n${firm}`;
  }
  const lead = {
    friendly: `This is a gentle reminder that ${money(amount)} is ${onlyOverdue ? 'overdue' : 'outstanding'} on your account with ${firm} as on ${dmy(ageing.asOf)}.`,
    firm: `Our records show ${money(amount)} ${onlyOverdue ? 'overdue' : 'outstanding'} on your account as on ${dmy(ageing.asOf)}${ageing.oldestDaysOverdue > 0 ? `, the oldest bill being ${ageing.oldestDaysOverdue} days past due` : ''}. Please clear the payment at the earliest.`,
    final: `Despite earlier reminders, ${money(amount)} remains ${onlyOverdue ? 'overdue' : 'outstanding'} on your account as on ${dmy(ageing.asOf)}. Please clear it within 7 days to avoid any hold on further supplies on credit.`,
  }[tone];
  return `Dear ${name},\n\n${lead}${bills}\n\nIf already paid, please share the payment details and ignore this message.\n\nThank you,\n${firm}`;
}

const digits = (p) => {
  const d = String(p || '').replace(/\D/g, '');
  return d.length === 10 ? `91${d}` : d;
};

/**
 * Payment reminder (customers) / balance confirmation (suppliers) from the statement: pick a tone,
 * choose which bills to list, edit the text, then send it by WhatsApp, SMS or email, or copy it.
 * For a customer the reminder is noted on the customer's CRM timeline, and a follow-up can be set.
 */
export function PaymentReminder({ partyType, party, ageing }) {
  const { checkPermission } = useAuth();
  const canLog = partyType === 'customer' && checkPermission('crm.activities.create');
  const [tone, setTone] = useState('friendly');
  const [withBills, setWithBills] = useState(true);
  const [onlyOverdue, setOnlyOverdue] = useState(true);
  const [text, setText] = useState('');
  const [followUp, setFollowUp] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const hasOverdue = (ageing?.overdueTotal || 0) > 0.009;
  const draft = useMemo(
    () => (ageing ? reminderText({ partyType, party, ageing, tone, withBills, onlyOverdue: onlyOverdue && hasOverdue }) : ''),
    [partyType, party, ageing, tone, withBills, onlyOverdue, hasOverdue],
  );
  useEffect(() => { setText(draft); }, [draft]);

  if (!ageing || ageing.total <= 0.009) return null;
  const phone = digits(party?.phone);

  const logIt = async (how) => {
    setNote('');
    setError('');
    if (!canLog) { setNote(`Opened ${how}.`); return; }
    try {
      const amount = onlyOverdue && hasOverdue ? ageing.overdueTotal : ageing.total;
      await apiRequest('/api/crm/activities', {
        method: 'POST',
        body: JSON.stringify({ customerId: party.id, kind: how === 'email' ? 'email' : 'whatsapp', notes: `Payment reminder (${tone}) sent by ${how}: ${money(amount)} ${onlyOverdue && hasOverdue ? 'overdue' : 'due'}` }),
      });
      if (followUp) {
        await apiRequest('/api/crm/follow-ups', {
          method: 'POST',
          body: JSON.stringify({ customerId: party.id, kind: 'call', dueDate: followUp, purpose: `Payment follow-up: ${money(amount)}` }),
        });
      }
      setNote(`Reminder noted on the customer's timeline${followUp ? `, follow-up on ${dmy(followUp)}` : ''}.`);
    } catch (e) {
      setError(e.message);
    }
  };

  const open = (url, how) => { window.open(url, '_blank', 'noopener'); logIt(how); };
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setNote('Message copied.'); } catch { setError('Could not copy: select the text and copy it.'); }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 print:hidden">
      <h3 className="text-base font-semibold">{partyType === 'customer' ? 'Payment reminder' : 'Balance confirmation to supplier'}</h3>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        {partyType === 'customer' && TONES.map(([id, label]) => (
          <button key={id} type="button" onClick={() => setTone(id)} className={`rounded-lg px-3 py-1.5 font-medium ${tone === id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'}`}>{label}</button>
        ))}
        <label className="ml-1 flex items-center gap-1.5"><input type="checkbox" checked={withBills} onChange={(e) => setWithBills(e.target.checked)} /> List the bills</label>
        {partyType === 'customer' && hasOverdue && (
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={onlyOverdue} onChange={(e) => setOnlyOverdue(e.target.checked)} /> Overdue only</label>
        )}
      </div>
      <textarea className="input-field mt-3 font-mono text-xs normal-case" style={{ textTransform: 'none' }} rows={10} value={text} onChange={(e) => setText(e.target.value)} />
      {canLog && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-slate-600">Follow up:</span>
          {[['None', ''], ['Tomorrow', istDay(1)], ['In 3 days', istDay(3)], ['Next week', istDay(7)]].map(([label, d]) => (
            <button key={label} type="button" onClick={() => setFollowUp(d)} className={`rounded-lg px-2.5 py-1 text-xs font-medium ${followUp === d ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'}`}>{label}</button>
          ))}
          <input type="date" className="input-field !w-auto !py-1 text-xs" value={followUp} min={istDay()} onChange={(e) => setFollowUp(e.target.value)} />
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn-primary" disabled={!phone} title={phone ? '' : 'No phone number on this party'} onClick={() => open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`, 'WhatsApp')}>WhatsApp</button>
        <button type="button" className="btn-secondary" disabled={!phone} onClick={() => open(`sms:+${phone}?body=${encodeURIComponent(text)}`, 'SMS')}>SMS</button>
        <button type="button" className="btn-secondary" disabled={!party?.email} title={party?.email ? '' : 'No email on this party'} onClick={() => open(`mailto:${party.email}?subject=${encodeURIComponent(partyType === 'customer' ? `Payment reminder from ${ageing.firmName}` : `Balance confirmation from ${ageing.firmName}`)}&body=${encodeURIComponent(text)}`, 'email')}>Email</button>
        <button type="button" className="btn-secondary" onClick={copy}>Copy</button>
      </div>
      {!phone && <p className="mt-2 text-xs text-amber-700">No phone number on this {partyType}: add one to send by WhatsApp or SMS.</p>}
      {note && <p className="mt-2 text-xs text-emerald-700">{note}</p>}
      {error && <p className="mt-2 text-xs text-red-700">{error}</p>}
    </div>
  );
}
