import { formatMoney, type InstanceInfo } from '@ensydo/kernel';
import * as api from './api';
import { native } from './native/bridge';
import { isDesktop, isNative } from './native/platform';
import { storePending } from './unsaved';

/**
 * Paid sync (docs/decisions.md): what the server offers and what this
 * device may show of it. A server without billing offers nothing and everything syncs; the
 * Play build never shows prices or links to pay (Google's fees), only a plan's status.
 */
export type Price = NonNullable<InstanceInfo['billing']>['prices'][number];

/**
 * The web app acting as the Play build (`ensydo:as-play-build` in localStorage): for e2e specs
 * and labs of what the Play build shows (hTzfvT2F). It can only hide prices, never show them.
 */
function asPlayBuild(): boolean {
  try {
    return localStorage.getItem('ensydo:as-play-build') === 'true';
  } catch {
    return false;
  }
}

class Billing {
  /** The server's prices; null: no billing there; undefined: not known yet */
  offer = $state<NonNullable<InstanceInfo['billing']> | null | undefined>(undefined);
  /** Where the donate prompt goes (servers without billing); null: none */
  donate = $state<{ url: string } | null>(null);
  /** Prices and links to pay may show here (not in the Play build) */
  sells = $state(!isNative && !asPlayBuild());
  /** Lists the last sync left out because their owner's plan doesn't sync */
  paused = $state<string[]>([]);
  #loaded: Promise<void> | null = null;

  /** Asks the server once per start (again with `force`, e.g. after signing in elsewhere). */
  load(force = false): Promise<void> {
    if (!this.#loaded || force)
      this.#loaded = (async () => {
        const [info, sells] = await Promise.all([
          api.getInstanceInfo().catch(() => null),
          native.sellsPlans(),
        ]);
        this.sells = sells && !asPlayBuild();
        if (!info) {
          // Offline: tried again next start. Unknown isn't "no billing".
          this.#loaded = null;
          return;
        }
        this.offer = info.billing ?? null;
        this.donate = info.donate ?? null;
      })();
    return this.#loaded;
  }
}

export const billing = new Billing();

/** What a price comes to a month (a year's: a twelfth, to the cent) */
export const perMonth = (p: Price): Price => ({
  ...p,
  amount: p.id === 'year' ? Math.round((p.amount / 12) * 100) / 100 : p.amount,
});

/** The least a month of sync costs on any of the prices ("from 3.33 € / month") */
export function cheapestMonth(prices: Price[]): Price | null {
  return prices
    .map(perMonth)
    .reduce<Price | null>((a, b) => (!a || b.amount < a.amount ? b : a), null);
}

/** Months a year saves over paying monthly ("2 months free"), when it's whole months; 0: none */
export function yearSaves(prices: Price[]): number {
  const month = prices.find((p) => p.id === 'month');
  const year = prices.find((p) => p.id === 'year');
  if (!month || !year || month.currency !== year.currency || !month.amount) return 0;
  const n = (12 * month.amount - year.amount) / month.amount;
  return Number.isInteger(n) && n > 0 ? n : 0;
}

/** "4 €", "40 €", "4,50 €": the amount, a small space, the sign (every language) */
export function formatPrice(p: Price, locale: string): string {
  return formatMoney(p.amount, p.currency, locale);
}

/**
 * Opens a page of the payment provider (checkout or portal) outside the app: a new tab on the
 * web, the system browser in the Android app. The tab opens at the click, then gets its address
 * (a popup blocker lets only a click open one).
 */
export async function openPayment(url: () => Promise<string>): Promise<void> {
  if (isNative || isDesktop) {
    const { openExternal } = await import('./native/external');
    await openExternal(await url());
    return;
  }
  const tab = window.open('', '_blank');
  try {
    const href = await url();
    if (tab) tab.location.href = href;
    else {
      // Leaving the page: what's still being stored first (9iibZyYQ).
      await storePending();
      location.href = href;
    }
  } catch (err) {
    tab?.close();
    throw err;
  }
}

/** A day as the person's language writes it, e.g. "1 Dec 2026" */
export function planDay(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(Date.parse(iso));
}
