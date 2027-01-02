/**
 * GSTIN checks: the 15-character format and its check character (the last one), the same test the
 * GST portal applies, so a typo is caught before a return is uploaded.
 */
const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const FORMAT = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
/** UIN / NRTP / TDS / OIDAR style numbers are 15 characters too, with the same check character. */
const LOOSE = /^[0-9]{2}[0-9A-Z]{13}$/;

export function gstinCheckChar(first14) {
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    const value = CHARS.indexOf(first14[i]);
    if (value < 0) return null;
    const product = value * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return CHARS[(36 - (sum % 36)) % 36];
}

/** 'ok' | 'empty' | 'format' (not 15 characters / wrong pattern) | 'checksum' (a typo). */
export function gstinStatus(value) {
  const g = String(value || '').trim().toUpperCase();
  if (!g) return 'empty';
  if (!LOOSE.test(g)) return 'format';
  if (gstinCheckChar(g.slice(0, 14)) !== g[14]) return 'checksum';
  return FORMAT.test(g) || LOOSE.test(g) ? 'ok' : 'format';
}

/** A GSTIN the bill can be reported under (B2B): 15 characters in the GSTIN pattern. */
export const looksLikeGstin = (value) => LOOSE.test(String(value || '').trim().toUpperCase());

export const STATE_NAMES = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana',
  '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', 10: 'Bihar', 11: 'Sikkim', 12: 'Arunachal Pradesh', 13: 'Nagaland',
  14: 'Manipur', 15: 'Mizoram', 16: 'Tripura', 17: 'Meghalaya', 18: 'Assam', 19: 'West Bengal', 20: 'Jharkhand', 21: 'Odisha',
  22: 'Chhattisgarh', 23: 'Madhya Pradesh', 24: 'Gujarat', 26: 'Dadra & Nagar Haveli & Daman & Diu', 27: 'Maharashtra',
  29: 'Karnataka', 30: 'Goa', 31: 'Lakshadweep', 32: 'Kerala', 33: 'Tamil Nadu', 34: 'Puducherry', 35: 'Andaman & Nicobar Islands',
  36: 'Telangana', 37: 'Andhra Pradesh', 38: 'Ladakh', 96: 'Foreign Country', 97: 'Other Territory',
};
export const stateName = (code) => STATE_NAMES[code] || STATE_NAMES[Number(code)] || code || '';
