export const colors = {
  bg: '#f1f5f9',
  card: '#ffffff',
  text: '#0f172a',
  muted: '#64748b',
  border: '#e2e8f0',
  primary: '#0f172a',
  green: '#059669',
  greenSoft: '#d1fae5',
  amber: '#d97706',
  amberSoft: '#fef3c7',
  red: '#e11d48',
  redSoft: '#ffe4e6',
  blue: '#0284c7',
  blueSoft: '#e0f2fe',
};

export const STATUS: Record<string, { label: string; short: string; bg: string; fg: string }> = {
  present: { label: 'Present', short: 'P', bg: '#10b981', fg: '#fff' },
  half_day: { label: 'Half day', short: 'H', bg: '#fbbf24', fg: '#fff' },
  absent: { label: 'Absent', short: 'A', bg: '#f43f5e', fg: '#fff' },
  leave: { label: 'Leave', short: 'L', bg: '#0ea5e9', fg: '#fff' },
  unpaid_leave: { label: 'Unpaid leave', short: 'LWP', bg: '#fda4af', fg: '#fff' },
  holiday: { label: 'Holiday', short: 'Hol', bg: '#a78bfa', fg: '#fff' },
  week_off: { label: 'Week off', short: 'Off', bg: '#cbd5e1', fg: '#334155' },
};
