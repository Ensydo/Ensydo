import type { ReportSource } from './asked-report';

/**
 * Where errors are offered for a report (https://app.ensydo.com/t/8hkzzCvi): the crash toast,
 * uncaught errors and problem banners call `offerReport`; ./asked-report.svelte sets the handler
 * when it loads (the root layout imports it). Its own module, so crash.svelte.ts and
 * feedback.svelte.ts stay free of the report's imports.
 */
type Offer = (source: ReportSource, where: string, err?: unknown) => void;

let handler: Offer | null = null;
let withdraw: ((key: string) => void) | null = null;

export function setReportOffer(
  offer: Offer | null,
  withdrawn: ((key: string) => void) | null = null,
) {
  handler = offer;
  withdraw = withdrawn;
}

/** A banner went (closed, or fixed by the app): the report it offered isn't asked any more. */
export function withdrawReport(key: string) {
  try {
    withdraw?.(key);
  } catch {
    // Asking must never break the app.
  }
}

/** Something went wrong: may ask for a report of it. Never throws. */
export function offerReport(source: ReportSource, where: string, err?: unknown) {
  try {
    handler?.(source, where, err);
  } catch {
    // Asking must never break the app.
  }
}
