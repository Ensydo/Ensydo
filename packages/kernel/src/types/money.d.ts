/**
 * A price the way Ensydo writes it in every language: the amount, a small space, the currency
 * sign after it ("4 €", "3.33 €", "40 €"), never before (cEaJ3qSC).
 * Whole amounts come without decimals.
 */
export declare function formatMoney(amount: number, currency: string, locale: string): string;
