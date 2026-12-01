import { describe, expect, it } from 'vitest';
import { basicFromMinus } from '../src/domain/tax';

describe('minus shortcut: -amount incl. GST → price before GST', () => {
  it('cuts at the line GST rate, rounded to paise', () => {
    expect(basicFromMinus('-100', 18)).toBe(84.75);
    expect(basicFromMinus('-560', 18)).toBe(474.58);
    expect(basicFromMinus('-112', 12)).toBe(100);
    expect(basicFromMinus('-105', 5)).toBe(100);
    expect(basicFromMinus('-100', 0)).toBe(100);
  });
  it('uses 18% when the rate is not known', () => {
    expect(basicFromMinus('-100')).toBe(84.75);
    expect(basicFromMinus('-100', null)).toBe(84.75);
  });
  it('leaves anything that is not a minus amount', () => {
    expect(basicFromMinus('100', 18)).toBeNull();
    expect(basicFromMinus('-', 18)).toBeNull();
    expect(basicFromMinus('', 18)).toBeNull();
    expect(basicFromMinus('-0', 18)).toBeNull();
  });
});
