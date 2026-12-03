import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expandShortForms } from '../src/core/product-names.js';

const cases = [
  ['DN2-250D MCCB 200 A', 'MOULDED CASE CIRCUIT BREAKER (MCCB) DN2-250D 200 A'],
  ['MCB 32AMP SP TITAN SHEILD 10KA STURLITE', 'MINIATURE CIRCUIT BREAKER (MCB) 32AMP SP TITAN SHEILD 10KA STURLITE'],
  ['LRD04 TESYS LRD THERMAL OVERLOAD RELAY 0.4-0.63 A', 'THERMAL OVERLOAD RELAY (OLR) LRD04 TESYS LRD 0.4-0.63 A'],
  ['MNX-25 POWER CONTACTOR 25 A', 'POWER CONTACTOR MNX-25 25 A'],
  ['BK-1000VA CONTROL TRANSFORMER 415 V', 'CONTROL TRANSFORMER BK-1000VA 415 V'],
  ['EASY9 EZ9S36240 ISOLATOR SWITCH DISCONNECTOR 2P 40 A', 'ISOLATOR SWITCH DISCONNECTOR EASY9 EZ9S36240 2P 40 A'],
  ['C-LINE MANUAL CHANGEOVER SWITCH 63 A 4P', 'MANUAL CHANGEOVER SWITCH C-LINE 63 A 4P'],
  ['CAD32M7 TESYS D CONTROL RELAY 3 NO + 2 NC', 'CONTROL RELAY CAD32M7 TESYS D 3 NO + 2 NC'],
  ['THEBEN TR 610 DIGITAL TIMER', 'DIGITAL TIMER THEBEN TR 610'],
];

test('switchgear names put the full type first, short form in brackets', () => {
  for (const [from, to] of cases) assert.equal(expandShortForms(from), to, from);
});

test('running it again changes nothing', () => {
  for (const [, to] of cases) assert.equal(expandShortForms(to), to);
});

test('accessories and items that only mention a type keep their order', () => {
  for (const name of [
    'COPPER CABLE LUG FOR TRANSFORMER 240 SQ.MM',
    'HANDLE FOR CHANGEOVER SWITCH',
    '4 WAY DB WITH ISOLATOR',
    'CKC TIMER ROUND PIPE BASE 5A-25VAC',
    'ADAPTER FOR LRD01-LRD35 OVERLOAD RELAYS',
  ]) assert.equal(expandShortForms(name), name);
});
