import { describe, expect, it, vi } from 'vitest';

// The same spans as Android's DaysSpanTest: the title over several days reads alike on every app.

const language = vi.hoisted(() => ({ current: 'en-US' }));
vi.mock('./i18n', async (real) => ({
  ...(await real<typeof import('./i18n')>()),
  intlLocale: () => language.current,
}));
const { addDays, daysSpan } = await import('./dates');

/** Without the spaces around the dash: Unicode's data changed them from one version to the next */
const bare = (text: string) => text.replace(/\s*–\s*/g, '–').replace(/\s/g, ' ');

// @feature:calendar.views
describe('several days as a title', () => {
  it.each([
    // Over the new year, never with a year
    ['de', '2026-12-28', 7, '28. Dez. – 3. Jan.'],
    ['en-GB', '2026-12-28', 7, '28 Dec – 3 Jan'],
    ['en-US', '2026-12-28', 7, 'Dec 28 – Jan 3'],
    ['de', '2026-12-31', 3, '31. Dez. – 2. Jan.'],
    // Over a month's end
    ['de', '2027-01-29', 7, '29. Jan. – 4. Feb.'],
    ['en-GB', '2027-01-29', 7, '29 Jan – 4 Feb'],
    ['de', '2028-02-27', 7, '27. Feb. – 4. März'],
    ['de', '2028-02-27', 3, '27.–29. Feb.'],
    // Within a month
    ['de', '2027-01-01', 3, '1.–3. Jan.'],
    ['en-GB', '2027-01-01', 3, '1–3 Jan'],
    ['en-US', '2027-01-01', 3, 'Jan 1 – 3'],
    // One day
    ['de', '2027-01-04', 1, '4. Jan.'],
    ['en-GB', '2027-01-04', 1, '4 Jan'],
    ['en-US', '2027-01-04', 1, 'Jan 4'],
  ])('%s, %s and %i days: %s', (locale, from, count, text) => {
    language.current = locale;
    expect(bare(daysSpan(from, addDays(from, count - 1)))).toBe(bare(text));
  });
});
