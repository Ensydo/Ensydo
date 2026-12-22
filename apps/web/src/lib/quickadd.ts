import * as core from '@ensydo/kernel';
import { getLocale, intlLocale } from './i18n';

export type { Span } from '@ensydo/kernel';

// The parser lives in core (the CLI reads dates the same way); the app's language is its default.

/** Regions that write the month first ("12/24") */
const MONTH_FIRST = new Set(['US', 'PH']);

/**
 * How the app reads dates: its language, and whether "10/12" is 10 December, from the browser's
 * region for that language (en-GB, en-AU: yes; en-US or no region: no; German: always).
 */
export function reading(
  language: string = getLocale(),
  region = intlLocale(),
): core.ReadingOptions {
  const place = region.split('-')[1]?.toUpperCase();
  return { language, dayFirst: language !== 'en' || (!!place && !MONTH_FIRST.has(place)) };
}

/** Like `reading`, for text read where nothing shows what was read (see core's `silent`). */
export const silentReading = (): core.ReadingOptions => ({ ...reading(), silent: true });

/** Core's `parseMarks`, in the app's language. */
export function parseMarks(
  input: string,
  lists: core.ListName[] = [],
  ignore: string[] = [],
  now = new Date(),
  locale: core.Reading = reading(),
) {
  return core.parseMarks(input, lists, ignore, now, locale);
}

/** Core's `parseQuickAdd`, in the app's language. */
export function parseQuickAdd(
  input: string,
  now = new Date(),
  locale: core.Reading = reading(),
  lists: core.ListName[] = [],
  ignore: string[] = [],
) {
  return core.parseQuickAdd(input, now, locale, lists, ignore);
}

/** Core's `dateSpans`, in the app's language. */
export function dateSpans(
  input: string,
  now = new Date(),
  locale: core.Reading = reading(),
  lists: core.ListName[] = [],
  ignore: string[] = [],
) {
  return core.dateSpans(input, now, locale, lists, ignore);
}
