/** A narrow no-break space: the small space between an amount and its currency sign */
const SMALL_SPACE = ' ';

/**
 * A price the way Ensydo writes it in every language: the amount, a small space, the currency
 * sign after it ("4 €", "3.33 €", "40 €"), never before (cEaJ3qSC).
 * Whole amounts come without decimals.
 */
export function formatMoney(amount: number, currency: string, locale: string): string {
  const whole = Number.isInteger(amount);
  const digits = { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 };
  const sign =
    new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' })
      .formatToParts(amount)
      .find((p) => p.type === 'currency')?.value ?? currency;
  return `${new Intl.NumberFormat(locale, digits).format(amount)}${SMALL_SPACE}${sign}`;
}
