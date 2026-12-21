import { describe, expect, it } from 'vitest';
import { formatMoney } from '@ensydo/kernel';

describe('formatMoney', () => {
  it('puts the sign after the amount, after a small space, in every language', () => {
    expect(formatMoney(4, 'EUR', 'en-GB')).toBe('4 €');
    expect(formatMoney(40, 'EUR', 'en')).toBe('40 €');
    expect(formatMoney(4, 'EUR', 'de-DE')).toBe('4 €');
  });

  it('keeps two decimals for partial amounts, in the language’s separator', () => {
    expect(formatMoney(3.33, 'EUR', 'en')).toBe('3.33 €');
    expect(formatMoney(4.5, 'EUR', 'de-DE')).toBe('4,50 €');
  });

  it('writes other currencies by their sign too', () => {
    expect(formatMoney(5, 'USD', 'en')).toBe('5 $');
  });
});
