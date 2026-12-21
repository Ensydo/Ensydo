import type { InstanceInfo, PlanInfo } from '@ensydo/kernel';
import type { Price } from '#lib/billing.svelte.js';
import type { PlayOffer } from '#lib/native/bridge.js';

/**
 * Google Play's side of buying Ensydo Sync (H4wPz55r), as plain functions: which offer to buy,
 * which prices to show, where its subscriptions page is. lib/store/index.svelte.ts runs them.
 */

/** What the server sells in Play: per price, the Play product and its base plan */
export type PlayProducts = NonNullable<
  NonNullable<NonNullable<InstanceInfo['billing']>['stores']>['google_play']
>;

const DAY = 86_400_000;

/**
 * The days left of a running free trial (`plan.until` while `plan.trial`), counted as the server
 * does (a part day is a day); 0: no trial running.
 */
export function trialDaysLeft(plan: PlanInfo | null | undefined, now = Date.now()): number {
  if (!plan?.trial || !plan.until) return 0;
  const left = Date.parse(plan.until) - now;
  return left > 0 ? Math.ceil(left / DAY) : 0;
}

/** `trial-10d` → 10 */
function trialTag(tags: string[]): number | null {
  for (const t of tags) {
    const m = /^trial-(\d+)d$/.exec(t);
    if (m) return Number(m[1]);
  }
  return null;
}

/**
 * The offer to buy: during our free trial, the Play free-trial
 * offer (`trial-<n>d`) whose days cover what's left, the shortest that does (so billing starts when
 * our trial ends, or at most a few days later: Play's shortest is 3); the longest when none covers
 * it. No trial, or no such offers: the base plan itself (`offerId` null), billed at once.
 */
export function pickOffer(
  offers: PlayOffer[],
  product: string,
  basePlan: string,
  daysLeft: number,
): PlayOffer | null {
  const mine = offers.filter((o) => o.product === product && o.basePlan === basePlan);
  const base = mine.find((o) => o.offerId === null) ?? null;
  if (daysLeft <= 0) return base;
  const trials = mine
    .map((o) => ({ o, days: trialTag(o.tags) }))
    .filter((t): t is { o: PlayOffer; days: number } => t.days !== null)
    .sort((a, b) => a.days - b.days);
  return (trials.find((t) => t.days >= daysLeft) ?? trials.at(-1))?.o ?? base;
}

/**
 * The prices to show, from Play's own (the person's country and currency): each base plan's
 * recurring price. A price Play doesn't know is left out.
 */
export function playPrices(offers: PlayOffer[], products: PlayProducts): Price[] {
  const out: Price[] = [];
  for (const id of ['month', 'year'] as const) {
    const want = products[id];
    if (!want?.plan) continue;
    const base = offers.find(
      (o) => o.product === want.product && o.basePlan === want.plan && o.offerId === null,
    );
    const phase = base?.phases.at(-1);
    if (phase) out.push({ id, amount: phase.micros / 1_000_000, currency: phase.currency });
  }
  return out;
}

/** Play's page for this app's subscription to `product` (cancel, payment method, resubscribe) */
export function playManageUrl(product: string | undefined, packageName = 'com.ensydo.app'): string {
  const url = new URL('https://play.google.com/store/account/subscriptions');
  if (product) {
    url.searchParams.set('sku', product);
    url.searchParams.set('package', packageName);
  }
  return url.href;
}
