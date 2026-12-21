import type { PlanInfo } from '@ensydo/kernel';
import * as api from '#lib/api.js';
import { billing, openPayment, type Price } from '#lib/billing.svelte.js';
import { playBillingFlag } from '#lib/dev-flags.svelte.js';
import { m } from '#lib/i18n.js';
import { native, type PlayOffer, type PlayPurchase } from '#lib/native/bridge.js';
import { isNative } from '#lib/native/platform.js';
import { pickOffer, playManageUrl, playPrices, trialDaysLeft } from './play';

/**
 * Where Ensydo Sync is bought (H4wPz55r): one interface, a way per store, picked by platform.
 * `web`: the payment provider's checkout (the web app, the extension, the desktop and F-Droid
 * apps). `google_play`: Play Billing in the Play build, which sells only through Play (Play
 * policy: no link to pay on the web). Apple's StoreKit later adds a third. Settings › Plan asks
 * `currentStore()` and calls these, never a store's own API.
 */
export type StoreId = 'web' | 'google_play';

/** What a purchase came to */
export type Bought =
  /** The provider's page opened elsewhere (web): the plan arrives later */
  | { kind: 'opened' }
  /** Bought and applied: the plan now */
  | { kind: 'bought'; plan: PlanInfo | null }
  /** Play waits for the payment (cash, a bank): the plan comes once it's paid */
  | { kind: 'pending' }
  | { kind: 'cancelled' }
  /** A plan is billed already (bought elsewhere, or by another account on this Google account) */
  | { kind: 'paid-elsewhere'; error: string }
  | { kind: 'failed'; error: string };

export interface Store {
  readonly id: StoreId;
  /** The prices to choose from, as this store sells them (Play: the person's country's) */
  prices(): Promise<Price[]>;
  /** Buys `price`; `plan`: the plan now (a trial's days, a plan bought here to replace) */
  buy(price: Price['id'], plan: PlanInfo | null): Promise<Bought>;
}

/** The payment provider's checkout and portal, in a browser tab (billing.svelte.ts openPayment) */
export const webStore: Store = {
  id: 'web',
  async prices() {
    return billing.offer?.prices ?? [];
  },
  async buy(price) {
    await openPayment(() => api.billingCheckout(price));
    return { kind: 'opened' };
  },
};

export type PlayStore = Store & {
  restore(o?: { all?: boolean }): Promise<PlanInfo | null>;
  /**
   * When Play would bill buying `price` now (ISO), when its sheet starts with free days (our
   * trial's offer); null: Play bills at once (no trial, or Play gives this Google account none).
   */
  freeUntil(price: Price['id'], plan: PlanInfo | null): Promise<string | null>;
};

/** What the Play build's purchases need from the rest of the app */
export interface PlayDeps {
  /** The billing account a purchase is for (/api/me `billingAccount`) */
  account(): string | undefined;
  verify: typeof api.billingVerify;
  bridge: NonNullable<typeof native.playBilling>;
}

/** Play Billing (Billing.kt): Play's prices, its purchase sheet, then the server checks it */
export function playStore(deps: PlayDeps): PlayStore {
  const products = () => billing.offer?.stores?.google_play ?? {};
  let offers: Promise<PlayOffer[]> | null = null;
  function load(): Promise<PlayOffer[]> {
    offers ??= (async () => {
      const ids = Object.values(products()).flatMap((p) => (p ? [p.product] : []));
      const res = await deps.bridge.billingProducts({ ids });
      if (!res.products) throw new Error(`play products: ${res.error ?? 'none'}`);
      return res.products;
    })().catch((err: unknown) => {
      offers = null;
      throw err;
    });
    return offers;
  }

  /** The server checks a purchase and applies it */
  async function verify(p: PlayPurchase, product: string): Promise<Bought> {
    const res = await deps.verify({ provider: 'google_play', token: p.token, product });
    if ('plan' in res) return { kind: 'bought', plan: res.plan };
    if (
      res.error === 'already_subscribed' ||
      res.error === 'claimed' ||
      res.error === 'wrong_account'
    )
      return { kind: 'paid-elsewhere', error: res.error };
    return { kind: 'failed', error: res.error };
  }

  /** Whether `id` is a Play product this app sells */
  const ours = (id: string) => Object.values(products()).some((p) => p?.product === id);

  /**
   * Purchases the server may not have seen (the app closed before it heard back, a pending
   * payment that went through): the ones Play still waits to have acknowledged (the server
   * acknowledges what it stored) go to it again; `all`: the acknowledged ones too (Play says this
   * Google account holds the plan already: a reinstall, or the server lost it). Only those bought
   * for this billing account. The plan after, or null when nothing came through.
   */
  async function restore({ all = false } = {}): Promise<PlanInfo | null> {
    const account = deps.account();
    if (!account) return null;
    const held = await deps.bridge.billingPurchases();
    let plan: PlanInfo | null = null;
    for (const p of held.purchases ?? []) {
      const product = p.products.find((id) => ours(id));
      if (!product || p.state !== 'purchased' || (p.acknowledged && !all)) continue;
      if (p.accountId && p.accountId !== account) continue;
      const res = await verify(p, product);
      if (res.kind === 'bought') plan = res.plan;
    }
    return plan;
  }

  return {
    id: 'google_play',
    restore,
    async freeUntil(price, plan) {
      const want = products()[price];
      if (!want?.plan) return null;
      const offer = pickOffer(await load(), want.product, want.plan, trialDaysLeft(plan));
      const first = offer?.phases[0];
      const days = first && first.micros === 0 ? /^P(\d+)D$/.exec(first.period) : null;
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a value, not state
      return days ? new Date(Date.now() + Number(days[1]) * 86_400_000).toISOString() : null;
    },
    async prices() {
      return playPrices(await load(), products());
    },
    async buy(price, plan) {
      const want = products()[price];
      const account = deps.account();
      if (!want?.plan || !account) return { kind: 'failed', error: 'not_sold' };
      const offer = pickOffer(await load(), want.product, want.plan, trialDaysLeft(plan));
      if (!offer) return { kind: 'failed', error: 'unknown_product' };
      // A plan bought here before (another product, or another base plan of the same): Play
      // replaces it (month → year) and credits what's left of it.
      let oldToken: string | null = null;
      if (plan?.store === 'google_play' && plan.plan !== price) {
        const held = await deps.bridge.billingPurchases();
        oldToken =
          held.purchases?.find((p) => p.state === 'purchased' && p.products.some((id) => ours(id)))
            ?.token ?? null;
      }
      const sheet = await deps.bridge.billingBuy({
        product: want.product,
        basePlan: want.plan,
        offerId: offer.offerId,
        accountId: account,
        oldToken,
      });
      if (sheet.result === 'cancelled') return { kind: 'cancelled' };
      if (sheet.result === 'pending') return { kind: 'pending' };
      if (sheet.result === 'owned') {
        // Held by this Google account already: applied again (a reinstall), or someone else's.
        const plan = await restore({ all: true });
        return plan?.syncs
          ? { kind: 'bought', plan }
          : { kind: 'paid-elsewhere', error: 'claimed' };
      }
      const bought = sheet.purchases?.find(
        (p) => p.state === 'purchased' && p.products.includes(want.product),
      );
      if (sheet.result !== 'purchased' || !bought)
        return { kind: 'failed', error: sheet.error ?? 'failed' };
      return verify(bought, want.product);
    },
  };
}

let play: PlayStore | null = null;

/**
 * Where this device buys Sync: Play in the Play build (when the server sells through Play and the
 * `play-billing` flag is on), the web checkout where plans may be sold, else nowhere (null: the
 * plan's status only).
 */
export function currentStore(account: () => string | undefined): Store | null {
  if (isNative && !billing.sells) {
    const bridge = native.playBilling;
    if (!playBillingFlag.on() || !bridge || !billing.offer?.stores?.google_play) return null;
    play ??= playStore({
      account,
      verify: api.billingVerify,
      bridge,
    });
    return play;
  }
  return billing.sells ? webStore : null;
}

/** The Play build's store, when it sells here (currentStore) */
export function playHere(account: () => string | undefined): PlayStore | null {
  return currentStore(account)?.id === 'google_play' ? play : null;
}

/**
 * At start in the Play build: purchases the server never confirmed go to it again
 * (PlayStore.restore). True when one came through (the plan changed).
 */
export async function restorePurchases(
  account: () => string | undefined,
  changed: () => Promise<unknown>,
): Promise<boolean> {
  if (currentStore(account)?.id !== 'google_play' || !play) return false;
  const store = play;
  if (!listening) {
    listening = true;
    native.playBilling?.onUpdate(() => {
      void store
        .restore()
        .then((plan) => plan && changed())
        .catch(() => undefined);
    });
  }
  try {
    return !!(await store.restore());
  } catch (err) {
    // Offline (the request didn't go out): tried again next start.
    if (err instanceof TypeError || !navigator.onLine) return false;
    throw err;
  }
}
let listening = false;

/** What a purchase came to, as a line under it (null: nothing to say, or the plan says it) */
export function boughtText(r: Bought): string | null {
  switch (r.kind) {
    case 'pending':
      return m.plan_play_pending();
    case 'paid-elsewhere':
      // Paid twice (the web and Play): the server refunds the Play purchase.
      return r.error === 'already_subscribed' ? m.plan_play_twice() : m.plan_play_claimed();
    case 'failed':
      return r.error === 'unavailable' ? m.plan_play_unavailable() : m.plan_play_failed();
    default:
      return null;
  }
}

/** Where this device buys Sync, if anywhere (the web, or Play in the Play build) */
export const sellsHere = (account: () => string | undefined): boolean => !!currentStore(account);

/**
 * Where a running plan is managed, from here: `google_play` → Play's subscriptions page (a link
 * on every platform), `web` → the provider's portal, `elsewhere` → only said, not linked (a plan
 * paid on the web, seen in the Play build: no way out to the web there). Null: nothing to manage.
 */
export function manageWhere(
  plan: PlanInfo | null | undefined,
): 'google_play' | 'web' | 'elsewhere' | null {
  if (!plan || plan.plan === 'free') return null;
  if (plan.store === 'google_play') return 'google_play';
  // Bought before servers said where (store missing): the web's.
  return billing.sells ? 'web' : 'elsewhere';
}

/** Opens where `plan` is managed (manageWhere), outside the app */
export async function manage(plan: PlanInfo): Promise<void> {
  if (plan.store === 'google_play') {
    const product =
      billing.offer?.stores?.google_play?.[plan.plan === 'month' ? 'month' : 'year']?.product;
    const url = playManageUrl(product);
    if (isNative) {
      const { openExternal } = await import('#lib/native/external.js');
      await openExternal(url);
    } else window.open(url, '_blank', 'noopener');
    return;
  }
  await openPayment(api.billingPortal);
}
