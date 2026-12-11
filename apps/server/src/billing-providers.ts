import { randomUUID } from 'node:crypto';
import {
  applySubscription,
  LIVE,
  type Applied,
  type SubscriptionState,
  type SubscriptionStatus,
} from './billing';
import { CreemProvider } from './billing-creem';
import { PlayProvider } from './billing-play';
import type { BillingConfig } from './config';
import type { TransactionSql } from 'postgres';
import { exclusive, LOCKS, type Sql } from './db';

/**
 * Payment providers (ZhqzuGDK, FnsvgkW0; docs/decisions/billing-accounts.md): Creem for
 * the web, Google Play in the Play build, Apple later. Each one only translates: what it reports is
 * fetched from its API (a webhook's body is never trusted, only taken as "look again") and goes
 * through `applySubscription`, which owns the rules (once per event, newest wins, one live
 * subscription per billing account).
 */

/** A subscription as the provider holds it right now. */
export interface ProviderSubscription {
  externalId: string;
  /** Our billing account it was bought for (Creem's metadata, Play's obfuscatedExternalAccountId) */
  accountId: string | undefined;
  customerId?: string | null;
  /** The store's product, as bought */
  product: string;
  /** Our price for it; undefined: a product the config doesn't know */
  priceId: string | undefined;
  status: SubscriptionStatus;
  periodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  /** When it was fetched: a state fetched later is newer */
  at: Date;
  replaces?: string;
  endsTrial?: boolean;
  /** The provider's answer, kept 90 days */
  raw: unknown;
}

export interface BillingProvider {
  /** `subscriptions.provider` */
  readonly id: string;
  /** Fetches the subscription's current state; 'gone': the provider no longer knows it */
  current(externalId: string): Promise<ProviderSubscription | 'gone'>;
  /** A raced second subscription (`duplicate`): stop it at once and refund all it was charged */
  refund(externalId: string): Promise<void>;
  /** Its account is deleted: no more charges */
  cancel(externalId: string): Promise<void>;
  /** After a state is stored, what the provider needs (Play: acknowledge a new purchase) */
  settle?(sub: ProviderSubscription, applied: Applied): Promise<void>;
}

export type BillingProviders = ReadonlyMap<string, BillingProvider>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * What an event or a re-check did. `claimed`: it continues a subscription of another billing
 * account (a purchase is never moved); `unknown_product`: the config has no price for it.
 */
export type Reported =
  | { result: Applied | 'unknown_product' | 'claimed'; sub: ProviderSubscription }
  | { result: 'gone'; sub?: undefined };

/**
 * Fetches a subscription from its provider and applies it, as event `event` (a webhook's ID, or a
 * new one for a verify call or a re-check). `ended`: the provider says it's void (a refund or a
 * chargeback): it ends now, whatever its state says.
 */
export async function report(
  sql: Sql,
  provider: BillingProvider,
  externalId: string,
  event: { id: string; kind: string; payload?: unknown; ended?: boolean },
): Promise<Reported> {
  const sub = await provider.current(externalId);
  if (sub === 'gone') {
    // Nothing left there to bill or to refund.
    await sql`
      update subscriptions set status = 'canceled', refund_due = false, updated_at = now()
      where provider = ${provider.id} and external_id = ${externalId}
        and (status <> 'canceled' or refund_due)`;
    return { result: 'gone' };
  }
  if (event.ended) {
    sub.status = 'canceled';
    if (!sub.periodEnd || sub.periodEnd > sub.at) sub.periodEnd = sub.at;
  }
  if (!sub.priceId) {
    console.error(`billing: ${provider.id} product ${sub.product} is in no price (config)`);
    return { result: 'unknown_product', sub };
  }
  // Rows it continues (Play's linked token): who they belong to decides.
  const linked = await sql<{ account_id: string }[]>`
    select account_id from subscriptions
    where provider = ${provider.id}
      and external_id in ${sql([sub.externalId, sub.replaces ?? sub.externalId])}`;
  // A resubscribe from the store's own pages may carry no account: the one it continues.
  if (!sub.accountId && linked.length === 1) sub.accountId = linked[0]!.account_id;
  if (!sub.accountId || !UUID.test(sub.accountId)) return { result: 'no_account', sub };
  if (linked.some((l) => l.account_id !== sub.accountId)) {
    console.error(`billing: ${provider.id} purchase continues another account's subscription`);
    return { result: 'claimed', sub };
  }
  const state: SubscriptionState = {
    provider: provider.id,
    eventId: event.id,
    eventKind: event.kind,
    accountId: sub.accountId,
    externalId: sub.externalId,
    customerId: sub.customerId,
    priceId: sub.priceId,
    status: sub.status,
    periodEnd: sub.periodEnd,
    cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
    at: sub.at,
    replaces: sub.replaces,
    endsTrial: sub.endsTrial,
    payload: { event: event.payload ?? null, fetched: sub.raw },
    voided: event.ended,
  };
  const result = await applySubscription(sql, state);
  // Voided: no further charges either (it ended here for good already).
  if (event.ended && sub.raw && result !== 'seen')
    await provider
      .cancel(sub.externalId)
      .catch((err: unknown) =>
        console.error(`billing: stopping a voided ${provider.id} subscription failed`, err),
      );
  await settleRefund(sql, provider, sub.externalId);
  await provider.settle?.(sub, result);
  return { result, sub };
}

/**
 * Refunds a duplicate its provider still has to (also one an earlier try failed on). Claimed
 * first, so a webhook and the re-check never refund it twice; given back if it failed.
 */
async function settleRefund(sql: Sql, provider: BillingProvider, externalId: string) {
  const [due] = await sql<{ id: string }[]>`
    update subscriptions set refund_due = false
    where provider = ${provider.id} and external_id = ${externalId} and refund_due
    returning id`;
  if (!due) return;
  try {
    await provider.refund(externalId);
  } catch (err) {
    await sql`update subscriptions set refund_due = true where id = ${due.id}`;
    throw err;
  }
}

/**
 * Before an account is deleted: its provider subscriptions that still bill stop, or it keeps
 * paying for nothing. False: one of them couldn't be stopped (its provider isn't set up here or
 * didn't answer); nothing should be deleted then.
 */
export async function cancelForDeletion(
  sql: Sql | TransactionSql,
  providers: BillingProviders,
  personId: string,
): Promise<boolean> {
  // Also a duplicate still to refund: it's live at its provider until then.
  const live = await sql<{ provider: string; external_id: string; refund_due: boolean }[]>`
    select s.provider, s.external_id, s.refund_due from subscriptions s
    join billing_accounts a on a.id = s.account_id
    where a.person_id = ${personId} and (s.status in ${sql(LIVE)} or s.refund_due)
      and s.provider <> 'sandbox'`;
  for (const s of live) {
    const provider = providers.get(s.provider);
    if (!provider) return false;
    try {
      if (s.refund_due) await provider.refund(s.external_id);
      else await provider.cancel(s.external_id);
    } catch (err) {
      console.error(`billing: cancelling at ${s.provider} failed`, err);
      return false;
    }
  }
  return true;
}

/** Each subscription is fetched again once this long after its last report. */
const RECHECK_AFTER = '20 hours';
/** At most this many per run (every hour): the providers' API limits. */
const RECHECK_BATCH = 500;

/**
 * The re-check (one process at a time): every subscription that isn't canceled is fetched from
 * its provider about once a day, so a lost webhook or a missed notification can't leave a plan
 * on or off for good. Also refunds the duplicates an earlier try couldn't, and empties stored
 * provider payloads after 90 days.
 */
export async function recheckSubscriptions(
  sql: Sql,
  providers: BillingProviders,
): Promise<{ checked: number; failed: number }> {
  let checked = 0;
  let failed = 0;
  const ids = [...providers.keys()];
  if (ids.length) {
    const due = await sql<{ id: string; provider: string; external_id: string }[]>`
      select id, provider, external_id from subscriptions
      where provider in ${sql(ids)}
        and (refund_due or (status <> 'canceled' and updated_at < now() - ${RECHECK_AFTER}::interval))
      order by updated_at limit ${RECHECK_BATCH}`;
    for (const s of due) {
      const provider = providers.get(s.provider)!;
      try {
        const done = await report(sql, provider, s.external_id, {
          id: `recheck-${randomUUID()}`,
          kind: 'recheck',
        });
        // Nothing new (an event raced it): checked all the same.
        if (done.result !== 'applied' && done.result !== 'duplicate')
          await sql`update subscriptions set updated_at = now() where id = ${s.id}`;
        checked++;
      } catch (err) {
        failed++;
        console.error(`billing: re-check at ${s.provider} failed`, err);
      }
    }
  }
  // The re-check's own events (one a day each) only matter while they're fresh.
  await sql`
    delete from billing_events where kind = 'recheck' and received_at < now() - interval '90 days'`;
  await sql`
    update billing_events set payload = null
    where payload is not null and received_at < now() - interval '90 days'`;
  return { checked, failed };
}

/** Runs the re-check every hour (one process at a time). Returns a stop function. */
export function startBillingRecheck(sql: Sql, providers: BillingProviders): () => void {
  const run = () =>
    void exclusive(sql, LOCKS.billingRecheck, () => recheckSubscriptions(sql, providers))
      .then((r) => r?.failed && console.error(`billing: ${r.failed} re-check(s) failed`))
      .catch((err: unknown) => console.error('billing re-check failed', err));
  const timer = setInterval(run, 60 * 60_000);
  run();
  return () => clearInterval(timer);
}

/** The providers a server's billing config sets up (none for the sandbox alone). */
export function billingProviders(billing: BillingConfig | undefined): BillingProviders {
  const out = new Map<string, BillingProvider>();
  if (billing?.creem) out.set('creem', new CreemProvider(billing.creem));
  if (billing?.play) out.set('google_play', new PlayProvider(billing.play));
  return out;
}
