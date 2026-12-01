/**
 * Minus shortcut for price boxes: type an amount incl. GST with a minus in front (-100) and,
 * when the box is left or Enter is pressed, it becomes the basic price before GST at the
 * item's GST rate, rounded to paise (-100 at 18% → 84.75). 18% when the rate is not known.
 */

const DEFAULT_GST = 18;

/** The basic price for a typed "-amount", or null when the text is not a minus amount. */
export function basicFromMinus(raw, gstPercent) {
  const text = String(raw ?? '').trim();
  if (!text.startsWith('-')) return null;
  const incl = Number(text.slice(1));
  if (!Number.isFinite(incl) || incl <= 0) return null;
  const rate = gstPercent === '' || gstPercent == null || !Number.isFinite(Number(gstPercent)) || Number(gstPercent) < 0
    ? DEFAULT_GST
    : Number(gstPercent);
  return Math.round((incl / (1 + rate / 100) + Number.EPSILON) * 100) / 100;
}

/**
 * Props for a price <input>: `<input {...gstMinus((v) => setPrice(v), gstPercent)} value=… onChange=… />`.
 * `commit` receives the basic price as a number.
 */
export function gstMinus(commit, gstPercent) {
  const apply = (e) => {
    const basic = basicFromMinus(e.target.value, gstPercent);
    if (basic === null) return false;
    commit(basic);
    return true;
  };
  return {
    onBlur: apply,
    onKeyDown: (e) => { if (e.key === 'Enter' && apply(e)) e.preventDefault(); },
    title: 'Tip: type a minus before the price incl. GST (e.g. -100) to enter it before GST',
  };
}
