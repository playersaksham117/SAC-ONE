/**
 * Product names spell switchgear short forms out: the full name first, the short form in
 * brackets after it — "DN2-250D MCCB 200 A" → "DN2-250D MOULDED CASE CIRCUIT BREAKER (MCCB) 200 A".
 * Applied whenever a product is saved; running it again changes nothing.
 */
const TERMS = [
  ['MCCB', 'MOULDED CASE CIRCUIT BREAKER', 'MOU?LDED CASE CIRCUIT BREAKER'],
  ['MCB', 'MINIATURE CIRCUIT BREAKER', '(?:MINIATURE|MINI) CIRCUIT BREAKER'],
  ['RCCB', 'RESIDUAL CURRENT CIRCUIT BREAKER', 'RESIDUAL CURRENT CIRCUIT BREAKER'],
  ['RCBO', 'RESIDUAL CURRENT BREAKER WITH OVERCURRENT PROTECTION', 'RESIDUAL CURRENT (?:CIRCUIT )?BREAKER WITH OVER-?CURRENT(?: PROTECTION)?'],
  ['ELCB', 'EARTH LEAKAGE CIRCUIT BREAKER', 'EARTH LEAKAGE CIRCUIT BREAKER'],
  ['MPCB', 'MOTOR PROTECTION CIRCUIT BREAKER', 'MOTOR PROTECTION (?:CIRCUIT )?BREAKER'],
  ['ATS', 'AUTOMATIC TRANSFER SWITCH', 'AUTOMATIC TRANSFER SWITCH'],
  ['SPD', 'SURGE PROTECTION DEVICE', 'SURGE PROTECTI(?:ON|VE) DEVICE'],
  ['HRC', 'HIGH RUPTURING CAPACITY', 'HIGH RUPTURING CAPACITY'],
  // THERMAL / ELECTRONIC … stay part of the name: "THERMAL OVERLOAD RELAY (OLR)"
  ['OLR', 'OVERLOAD RELAY', '(?:(?:THERMAL|BIMETAL(?:LIC)?|ELECTRONIC|DIGITAL|DIFFERENTIAL(?: THERMAL)?) )?OVERLOAD RELAY(?![A-Z])'],
];
/** Short forms whose full name is always written one way (MOLDED → MOULDED, MINI → MINIATURE). */
const CANONICAL = new Set(['MCCB', 'MCB']);
/** Types with no short form that also go first: "POWER CONTACTOR MNX-25 25 A 3P". */
const CONTACTOR = /(?:(?:POWER|CAPACITOR DUTY|CAPACITOR SWITCHING|REVERSING|VACUUM|MAGNETIC|MINI|AC|DC) )*CONTACTOR(?![A-Z])/i;
/** "STANDARD DUTY BOX CAPACITOR LTBCD307B2 7.5 KVAR" (not the "CAPACITOR DUTY" of a contactor). */
const CAPACITOR = /(?:(?:STANDARD|HEAVY|SUPER HEAVY|ULTRA HEAVY|GAS FILLED) DUTY )?(?:(?:BOX|CYLINDRICAL|CAN|POWER|PFC|APP|MPP|LT|HT|MOTOR RUN|CEILING|FAN|RUNNING|STARTING|EXHAUST) )*CAPACITOR(?!\s*DUTY)(?![A-Z])/i;
/** "CONTROL TRANSFORMER BK-1000VA 415/440 V TO 220/240 V" (not a lug "FOR TRANSFORMER"). */
const CONTROL_TRANSFORMER = /(?:(?:SINGLE PHASE|THREE PHASE|STEP[ -]DOWN|ISOLATION) )*CONTROL TRANSFORMER(?![A-Z])/i;
/** "ISOLATOR SWITCH DISCONNECTOR EASY9 EZ9S36240 2P 40 A", "ISOLATOR TRIPPER 40 A 2P". */
const ISOLATOR = /(?:SWITCH )?ISOLAT(?:OR|ER)(?: SWITCH(?: DISCONNECTOR)?)?(?![A-Z])/i;
/** "MANUAL CHANGEOVER SWITCH C-LINE (OPEN EXECUTION) 100 A 4P". */
const CHANGEOVER = /(?:(?:MANUAL|AUTOMATIC|ON[ -]?LOAD|OFF[ -]?LOAD) )?CHANGE[ -]?OVER SWITCH(?:ES)?(?![A-Z])/i;
/** "CONTROL RELAY CAD32M7 TESYS D 3 NO + 2 NC" (overload relays are handled as OLR above). */
const RELAY = /(?:(?:CONTROL|AUXILIARY|INTERFACE|SLIM|PLUG-IN|GENERAL PURPOSE|POWER|SOLID STATE|TIME DELAY|ON[ -]DELAY|OFF[ -]DELAY|STAR[ -]DELTA|TIMER|MONITORING|VOLTAGE MONITORING|PHASE FAILURE|PHASE MONITORING|PHASE PREVENTER|SINGLE PHASING PREVENTER|EARTH LEAKAGE|LATCHING|SAFETY) )*RELAY(?![A-Z])/i;
/** "DIGITAL TIMER THEBEN TR 610 TOP2", "STAR DELTA TIMER …". */
const TIMER = /(?:(?:DIGITAL|ANALOG(?:UE)?|ELECTRONIC|MULTI[ -]?FUNCTION|STAR[ -]DELTA|ON[ -]DELAY|OFF[ -]DELAY|CYCLIC|TWIN|PROGRAMMABLE|WEEKLY|DAILY|ASTRONOMICAL|SYNCHRONOUS|MECHANICAL|INDUSTRIAL|MANUAL|AUTOMATIC|MODULE|MODULAR) )*TIMER(?: SWITCH)?(?![A-Z])/i;
/** Types with no short form, checked in this order. */
const PLAIN_TYPES = [CONTACTOR, CAPACITOR, CONTROL_TRANSFORMER, CHANGEOVER, ISOLATOR, RELAY, TIMER];

const titleCase = (s) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

export function expandShortForms(name) {
  if (!name || typeof name !== 'string') return name;
  let out = name;
  const upper = !/[a-z]/.test(name);
  for (const [abbr, full, fullRe] of TERMS) {
    const fullText = upper ? full : titleCase(full);
    // a short form standing on its own (not already in brackets, not part of a code like JG-ATS-63)
    const alone = new RegExp(`(?<![A-Za-z0-9(\\-/])(?:MINI\\s+)?${abbr}(?![A-Za-z0-9)\\-/])`, 'i');
    const fullFound = new RegExp(`(${fullRe})(?!\\s*\\(${abbr}\\))`, 'i');
    const done = new RegExp(`(${fullRe})\\s*\\(${abbr}\\)`, 'i');
    if (!alone.test(out) && !fullFound.test(out) && !done.test(out)) continue;

    if (done.test(out)) {
      // already "FULL (SHORT)": tidy the spacing only
      out = out.replace(done, (m, f) => `${CANONICAL.has(abbr) ? fullText : f} (${abbr})`);
    } else if (alone.test(out)) {
      out = out.replace(alone, `${fullText} (${abbr})`);
    } else {
      out = out.replace(fullFound, (m, f) => `${f} (${abbr})`);
    }
    // the full name or the short form said again later in the name: drop the repeat
    const marker = new RegExp(`(${fullRe})\\s*\\(${abbr}\\)`, 'i');
    const at = out.search(marker);
    const head = out.slice(0, at + out.slice(at).match(marker)[0].length);
    let tail = out.slice(head.length);
    tail = tail.replace(new RegExp(`\\s*(?<![A-Za-z0-9(\\-/])(?:${fullRe}|${abbr})(?![A-Za-z0-9)\\-/])`, 'gi'), '');
    out = head + tail;
  }
  return moveTypeToFront(out.replace(/\s{2,}/g, ' ').trim());
}

/** Words after the short form that make the item an accessory or another device (kept in place). */
const ACCESSORY_AFTER = /^(SWITCH|DEVICE|ISOLAT[EO]R|DISTRIBUTION|SPREADER|HANDLE|COVER|RELEASE|AUXILIARY|ACCESSOR(Y|IES)|BOX|LINKS?|ENCLOSURE|SHUNT|PANEL|BASE|KIT|TERMINAL|SHROUD|LOCK|BUSBAR|CHANGEOVER|DB)\b/i;
/** Words before the short form that make it part of another item's name. */
const OTHER_BEFORE = /\b(FOR|WITH|EXTINGUISHER|METERING|METER|CONTACTOR|RELAY|TIMER|PANEL|ENCLOSURE|BOX|SWITCHBOARD|CABINET|DB|TESTER)\b/i;

/**
 * Put the device type first: "LV540306 EASYPACT CVS400F MOULDED CASE CIRCUIT BREAKER (MCCB) 400 A"
 * → "MOULDED CASE CIRCUIT BREAKER (MCCB) LV540306 EASYPACT CVS400F 400 A". An HRC fuse moves as
 * "HIGH RUPTURING CAPACITY (HRC) FUSE". Accessories and other devices that only mention the type
 * (a handle FOR an MCCB, an MCB distribution box) keep their word order.
 */
function moveTypeToFront(name) {
  for (const [abbr, , fullRe] of TERMS) {
    const m = name.match(new RegExp(`(${fullRe}) \\(${abbr}\\)(\\s+FUSES?\\b)?`, 'i'));
    if (!m) continue;
    const term = abbr === 'HRC' ? m[0] : m[0].replace(/\s+FUSES?\b$/i, '');
    if (abbr === 'HRC' && !m[2]) return name;
    const at = name.indexOf(m[0]);
    if (at === 0) return name;
    const before = name.slice(0, at);
    const after = name.slice(at + term.length).trim();
    if (OTHER_BEFORE.test(before) || ACCESSORY_AFTER.test(after)) return name;
    return `${term} ${before.trim()} ${after}`.replace(/\s{2,}/g, ' ').trim();
  }
  for (const type of PLAIN_TYPES) {
    const c = name.match(type);
    if (!c) continue;
    if (c.index === 0) return name;
    const before = name.slice(0, c.index);
    const after = name.slice(c.index + c[0].length).trim();
    if (!OTHER_BEFORE.test(before) && !ACCESSORY_AFTER.test(after) && !/^(COIL|CONTACTS?|SPARES?|BANK|PANEL)(?![A-Z])/i.test(after)
      && !/^(?:[A-Z0-9-]+ ){0,2}(?:BASE|SOCKET)(?![A-Z])/i.test(after)) {
      return `${c[0]} ${before.trim()} ${after}`.replace(/\s{2,}/g, ' ').trim();
    }
    return name;
  }
  return name;
}
