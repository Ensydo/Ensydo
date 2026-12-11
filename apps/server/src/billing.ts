import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { metrics } from '@opentelemetry/api';
import type { PlanInfo } from '@ensydo/core/protocol';
import type { BillingConfig, BillingPrice } from './config';
import type { Sql } from './db';

/**
 * Plans for hosted sync (docs/decisions.md "Paid sync"; who pays: "Billing
 * accounts"). With billing on, the lists an account owns sync only while its person's plan does;
 * everything else (pulls, sign-in, invitations, personal settings, backups) never waits for one.
 * Without billing (self-hosted, the default) none of this runs.
 *
 * Who pays is a billing account (`billing_accounts`): a person's own, or a team's they hold a seat
 * in (nothing makes teams yet). An account has subscriptions at payment providers, as the provider
 * last reported them (at most one live), and free grants from an admin.
 */

/** `trialing`: paid during the free trial, billed from its end. */
export type SubscriptionStatus = 'trialing' | 'active' | 'past_due' | 'paused' | 'canceled';
/** A provider still bills these (or may again): an account has at most one. */
export const LIVE: SubscriptionStatus[] = ['trialing', 'active', 'past_due', 'paused'];

export interface SubscriptionRow {
  /** Who bills it (`creem`, `google_play`, `sandbox`); missing: unknown (tests) */
  provider?: string;
  /** Our price: `month` or `year` for now */
  price_id: string;
  status: SubscriptionStatus;
  /** Paid through */
  period_end: Date | null;
  /** Cancelled: ends at period_end */
  cancel_at_period_end: boolean;
  past_due_since: Date | null;
}

export interface GrantRow {
  /** `free` from an admin; `trial`: a new account's free days (one per person, kept after) */
  kind: 'free' | 'trial';
  /** Null: for good */
  until: Date | null;
  given_by: string | null;
  /** The server's own: its admins sync free for good (not stored, billingOf adds it) */
  admin?: boolean;
}

/** What a person's billing accounts hold. */
export interface Billing {
  subscriptions: SubscriptionRow[];
  grants: GrantRow[];
}

/** A failed payment keeps sync on this long while the provider retries. */
export const PAST_DUE_GRACE_MS = 14 * 24 * 60 * 60_000;
/** A paid period that ended without word of the renewal keeps syncing this long (a late webhook). */
export const RENEWAL_GRACE_MS = 3 * 24 * 60 * 60_000;

/** Whether a subscription lets its account's lists sync now. */
export function subscriptionSyncs(s: SubscriptionRow, now = Date.now()): boolean {
  if (s.status === 'paused' || s.status === 'canceled') return false;
  // `trialing` and `active` alike: paid through period_end.
  // A failed payment (often the renewal at the period's end) gets 14 days, whatever the period says.
  if (s.status === 'past_due' && s.past_due_since)
    return now - s.past_due_since.getTime() <= PAST_DUE_GRACE_MS;
  if (!s.period_end) return false;
  // A cancelled one ends at the period's end: no renewal is coming late.
  const grace = s.cancel_at_period_end ? 0 : RENEWAL_GRACE_MS;
  return s.period_end.getTime() + grace > now;
}

export const grantSyncs = (g: GrantRow, now = Date.now()) => !g.until || g.until.getTime() > now;

/** Whether a person's plan lets the lists they own sync now. */
export function syncs(b: Billing | undefined, now = Date.now()): boolean {
  if (!b) return false;
  return (
    b.subscriptions.some((s) => subscriptionSyncs(s, now)) ||
    b.grants.some((g) => grantSyncs(g, now))
  );
}

/**
 * Whether a checkout would make them pay twice: a subscription the provider still bills (paused
 * ones may resume), or free sync for good. Free sync until a date may be paid for (the payment
 * ends it).
 */
export function holdsPlan(b: Billing, now = Date.now()): boolean {
  return (
    b.subscriptions.some((s) => s.status === 'paused' || subscriptionSyncs(s, now)) ||
    b.grants.some((g) => g.kind === 'free' && !g.until)
  );
}

/**
 * A trial with nothing chosen beside it: no subscription the provider bills (or may again), no
 * free sync from an admin. Its mails, its smaller attachments quota and the deletion of its server
 * copy are for these (trial.ts).
 */
export function trialOnly(b: Billing, now = Date.now()): boolean {
  if (b.subscriptions.some((s) => s.status === 'paused' || subscriptionSyncs(s, now))) return false;
  if (b.grants.some((g) => g.kind === 'free' && grantSyncs(g, now))) return false;
  return b.grants.some((g) => g.kind === 'trial');
}

/**
 * What the app shows (GET /api/me): what counts now, else the latest; null for nothing.
 * `keepDays` (TRIAL_KEEP_DAYS): a trial that ended without a plan says when its server copy goes.
 */
export function planInfo(
  b: Billing | undefined,
  now = Date.now(),
  keepDays?: number,
): PlanInfo | null {
  if (!b) return null;
  const subs = [...b.subscriptions].sort(
    (x, y) => (y.period_end?.getTime() ?? 0) - (x.period_end?.getTime() ?? 0),
  );
  const grants = [...b.grants].sort(
    (x, y) => (y.until?.getTime() ?? Infinity) - (x.until?.getTime() ?? Infinity),
  );
  const sub = (s: SubscriptionRow, on: boolean): PlanInfo => ({
    plan: s.price_id === 'year' ? 'year' : 'month',
    status: on ? (s.status === 'past_due' ? 'past_due' : 'active') : 'paused',
    until: s.period_end?.toISOString() ?? null,
    syncs: on,
    given: false,
    ...(s.provider ? { store: s.provider === 'google_play' ? 'google_play' : 'web' } : {}),
    ...(s.cancel_at_period_end && on ? { ends: true } : {}),
  });
  const grant = (g: GrantRow, on: boolean): PlanInfo => ({
    plan: 'free',
    status: on ? 'active' : 'paused',
    until: g.until?.toISOString() ?? null,
    syncs: on,
    given: g.kind === 'free',
    ...(g.kind === 'trial' ? { trial: true } : {}),
    ...(g.admin ? { admin: true } : {}),
  });
  const paid = subs.find((s) => subscriptionSyncs(s, now));
  if (paid) {
    // Paid during the trial: its paid time starts when the trial ends.
    const trial = grants.find((g) => g.kind === 'trial' && g.until && g.until.getTime() > now);
    return {
      ...sub(paid, true),
      ...(trial?.until && paid.status === 'trialing'
        ? { trialUntil: trial.until.toISOString() }
        : {}),
    };
  }
  const given = grants.find((g) => grantSyncs(g, now));
  if (given) return grant(given, true);
  if (subs[0]) return sub(subs[0], false);
  const last = grants[0];
  if (!last) return null;
  // Only a trial that ended: its server copy goes TRIAL_KEEP_DAYS after.
  if (
    last.kind === 'trial' &&
    last.until &&
    keepDays !== undefined &&
    grants.every((g) => g.kind === 'trial')
  )
    return {
      ...grant(last, false),
      deletes: new Date(last.until.getTime() + keepDays * 24 * 60 * 60_000).toISOString(),
    };
  return grant(last, false);
}

/**
 * What the billing accounts of these users hold, by user: their person's own account and the team
 * they hold a seat in. An agent's are its person's. Users without any are left out.
 */
export async function billingOf(sql: Sql, users: string[]): Promise<Map<string, Billing>> {
  const out = new Map<string, Billing>();
  if (!users.length) return out;
  const rows = await sql<
    ({ user_id: string; kind: 'sub' | 'grant' } & SubscriptionRow & {
        until: Date | null;
        given_by: string | null;
        grant_kind: GrantRow['kind'] | 'admin' | null;
      })[]
  >`
    with people as (
      select id, coalesce(owner_id, id) as person from users where id in ${sql([...new Set(users)])}),
    accounts as (
      select p.id as user_id, a.id from people p join billing_accounts a on a.person_id = p.person
      union
      select p.id, m.account_id from people p
      join billing_members m on m.user_id = p.person and m.seat)
    select a.user_id, 'sub' as kind, s.provider, s.price_id, s.status, s.period_end, s.cancel_at_period_end,
      s.past_due_since, null::timestamptz as until, null::uuid as given_by,
      null::text as grant_kind
    from accounts a join subscriptions s on s.account_id = a.id
    union all
    select a.user_id, 'grant', null, null, null, null, false, null, g.until, g.given_by, g.kind
    from accounts a join grants g on g.account_id = a.id
    union all
    select p.id, 'grant', null, null, null, null, false, null, null, null, 'admin'
    from people p join users u on u.id = p.person and u.role = 'admin'`;
  for (const r of rows) {
    let b = out.get(r.user_id);
    if (!b) out.set(r.user_id, (b = { subscriptions: [], grants: [] }));
    if (r.kind === 'grant')
      b.grants.push(
        r.grant_kind === 'admin'
          ? { kind: 'free', until: null, given_by: null, admin: true }
          : { kind: r.grant_kind ?? 'free', until: r.until, given_by: r.given_by },
      );
    else
      b.subscriptions.push({
        provider: r.provider,
        price_id: r.price_id,
        status: r.status,
        period_end: r.period_end,
        cancel_at_period_end: r.cancel_at_period_end,
        past_due_since: r.past_due_since,
      });
  }
  return out;
}

/** The plan that counts for a user (an agent's is its person's); empty for none. */
export async function planOf(sql: Sql, userId: string): Promise<Billing> {
  return (await billingOf(sql, [userId])).get(userId) ?? { subscriptions: [], grants: [] };
}

/** Of these users, the ones whose lists don't sync now. */
export async function pausedOwners(
  sql: Sql,
  users: string[],
  now = Date.now(),
): Promise<Set<string>> {
  if (!users.length) return new Set();
  const billing = await billingOf(sql, users);
  return new Set(users.filter((u) => !syncs(billing.get(u), now)));
}

/**
 * Of the lists records are pushed into, the ones whose owner's plan doesn't sync: their records
 * stay on the device. A list the server doesn't know yet is the pusher's own. Personal and
 * profile spaces always sync (settings, keys, the name people in shared lists see).
 */
export async function pausedSpaces(
  sql: Sql,
  userId: string,
  spaceIds: string[],
  now = Date.now(),
): Promise<Set<string>> {
  if (!spaceIds.length) return new Set();
  const known = await sql<{ id: string; kind: string; owner: string | null }[]>`
    select s.id, s.kind, m.user_id as owner from spaces s
    left join space_members m on m.space_id = s.id and m.role = 'owner'
    where s.id in ${sql(spaceIds)}`;
  const owners = new Map<string, string>();
  const byId = new Map(known.map((k) => [k.id, k]));
  for (const id of spaceIds) {
    const k = byId.get(id);
    if (!k) owners.set(id, userId);
    else if (k.kind === 'list' && k.owner) owners.set(id, k.owner);
  }
  const paused = await pausedOwners(sql, [...owners.values()], now);
  return new Set([...owners].filter(([, owner]) => paused.has(owner)).map(([id]) => id));
}

/** A person's own billing account, made on first use; undefined for agents and unknown users. */
export async function personAccount(sql: Sql, personId: string): Promise<string | undefined> {
  const [made] = await sql<{ id: string }[]>`
    insert into billing_accounts (kind, person_id)
    select 'person', id from users where id = ${personId} and owner_id is null
    on conflict (person_id) do nothing
    returning id`;
  if (made) return made.id;
  const [found] = await sql<{ id: string }[]>`
    select id from billing_accounts where person_id = ${personId}`;
  return found?.id;
}

/** Gives a person free sync, for good (`until` null) or until a date; replaces an admin's grant. */
export async function setFreePlan(
  sql: Sql,
  userId: string,
  by: string | null,
  until: Date | null,
): Promise<boolean> {
  const account = await personAccount(sql, userId);
  if (!account) return false;
  await sql.begin(async (tx) => {
    // As payments: a trial's server copy isn't deleted while this lands (trial.ts).
    await tx`select id from billing_accounts where id = ${account} for update`;
    await tx`delete from grants where account_id = ${account} and kind = 'free'`;
    await tx`
      insert into grants (account_id, kind, until, given_by)
      values (${account}, 'free', ${until}::timestamptz, ${by}::uuid)`;
  });
  return true;
}

/** Takes free sync away (a subscription stays: it's the provider's). */
export async function removeFreePlan(sql: Sql, userId: string): Promise<void> {
  await sql`
    delete from grants where kind = 'free' and account_id in
      (select id from billing_accounts where person_id = ${userId})`;
}

/**
 * A subscription as the payment provider reports it (its webhook, its API, or the sandbox), for a
 * billing account (the ID the provider was given at checkout).
 */
export interface SubscriptionState {
  provider: string;
  /** The provider's event ID: an event arrives once or more, and counts once */
  eventId: string;
  eventKind: string;
  accountId: string;
  externalId: string;
  customerId?: string | null;
  priceId: string;
  status: SubscriptionStatus;
  periodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  /** The provider's time of this state: events arrive late and out of order */
  at: Date;
  /**
   * The provider's ID of the subscription this one continues (Play's `linkedPurchaseToken`: an
   * upgrade or a resubscribe is a new purchase token): its row becomes this one.
   */
  replaces?: string;
  /**
   * Paid during the free trial where the provider can't start billing at its end (Play): the
   * trial ends now instead of the payment waiting for it (FnsvgkW0; an open question, H4wPz55r).
   */
  endsTrial?: boolean;
  /** What the provider sent, kept 90 days (billing_events.payload) */
  payload?: unknown;
  /** The provider voided it (a refund or a chargeback): ended now and for good */
  voided?: boolean;
}

/**
 * - `applied`
 * - `seen`: this event counted before
 * - `stale`: the provider reported a newer state before; kept as it was
 * - `duplicate`: the account already has another live subscription, so this one is stored as
 *   ended and never counts; the provider's adapter cancels and refunds it at once
 * - `no_account`: unknown billing account
 */
export type Applied = 'applied' | 'seen' | 'stale' | 'duplicate' | 'no_account';

/** Applies what a provider reports about a subscription, once per event, newest state wins. */
export async function applySubscription(sql: Sql, s: SubscriptionState): Promise<Applied> {
  return sql.begin(async (tx) => {
    // Locked: two subscriptions of one account are applied one after the other.
    const [account] = await tx<{ person_id: string | null }[]>`
      select person_id from billing_accounts where id = ${s.accountId} for update`;
    if (!account) return 'no_account' as const;
    const fresh = await tx`
      insert into billing_events (provider, event_id, user_id, kind, occurred_at, payload)
      values (${s.provider}, ${s.eventId}, ${account.person_id}, ${s.eventKind}, ${s.at},
        ${s.payload === undefined ? null : tx.json(s.payload as never)})
      on conflict do nothing returning event_id`;
    if (!fresh.length) return 'seen' as const;
    const link = (id: string) => tx`
      update billing_events set subscription_id = ${id}
      where provider = ${s.provider} and event_id = ${s.eventId}`;
    // A token an upgrade or a resubscribe replaced: its row lives on under the new one.
    const [replaced] = await tx<{ id: string }[]>`
      select id from subscriptions
      where account_id = ${s.accountId} and provider = ${s.provider}
        and ${s.externalId} = any(previous_ids)`;
    if (replaced) {
      await link(replaced.id);
      return 'stale' as const;
    }
    // Continues another subscription of this account (a new purchase token): the same row.
    if (s.replaces && s.replaces !== s.externalId)
      await tx`
        update subscriptions set external_id = ${s.externalId},
          previous_ids = array_append(previous_ids, ${s.replaces}::text)
        where provider = ${s.provider} and external_id = ${s.replaces}
          and account_id = ${s.accountId}
          and not exists (select 1 from subscriptions
            where provider = ${s.provider} and external_id = ${s.externalId})`;
    const [old] = await tx<
      {
        id: string;
        status: SubscriptionStatus;
        provider_updated_at: Date;
        past_due_since: Date | null;
        voided_at: Date | null;
      }[]
    >`
      select id, status, provider_updated_at, past_due_since, voided_at from subscriptions
      where provider = ${s.provider} and external_id = ${s.externalId} for update`;
    if (old && old.provider_updated_at > s.at) {
      await link(old.id);
      return 'stale' as const;
    }
    // Voided once (a refund or a chargeback): it stays ended.
    let status: SubscriptionStatus = old?.voided_at ? 'canceled' : s.status;
    let result: Applied = 'applied';
    if (LIVE.includes(status)) {
      const others = await tx<({ id: string } & SubscriptionRow)[]>`
        select id, price_id, status, period_end, cancel_at_period_end, past_due_since
        from subscriptions where account_id = ${s.accountId} and status in ${tx(LIVE)}`;
      for (const o of others.filter((o) => o.id !== old?.id)) {
        // Over, but its provider never said so (or not yet): it ends now.
        if (o.status !== 'paused' && !subscriptionSyncs(o))
          await tx`update subscriptions set status = 'canceled', updated_at = now() where id = ${o.id}`;
        else {
          status = 'canceled';
          result = 'duplicate';
        }
      }
    }
    const pastDueSince = status === 'past_due' ? (old?.past_due_since ?? s.at) : null;
    const [row] = await tx<{ id: string }[]>`
      insert into subscriptions (account_id, provider, external_id, customer_id, price_id, status,
        period_end, cancel_at_period_end, past_due_since, provider_updated_at, refund_due,
        voided_at)
      values (${s.accountId}, ${s.provider}, ${s.externalId}, ${s.customerId ?? null}, ${s.priceId},
        ${status}, ${s.periodEnd}, ${s.cancelAtPeriodEnd}, ${pastDueSince}, ${s.at},
        ${result === 'duplicate'}, ${s.voided ? s.at : null}::timestamptz)
      on conflict (provider, external_id) do update set
        customer_id = coalesce(excluded.customer_id, subscriptions.customer_id),
        price_id = excluded.price_id, status = excluded.status,
        period_end = excluded.period_end, cancel_at_period_end = excluded.cancel_at_period_end,
        past_due_since = excluded.past_due_since,
        provider_updated_at = excluded.provider_updated_at,
        refund_due = subscriptions.refund_due or excluded.refund_due,
        voided_at = coalesce(subscriptions.voided_at, excluded.voided_at), updated_at = now()
      returning id`;
    await link(row!.id);
    // A plan bought (Z2BjxUrE: the funnel's count, aggregates only).
    if ((status === 'active' || status === 'trialing') && (!old || !LIVE.includes(old.status)))
      metrics
        .getMeter('ensydo-billing')
        .createCounter('ensydo.trial.plan_bought')
        .add(1, { price: s.priceId, during_trial: String(status === 'trialing') });
    // The first payment ends an admin's free sync until a date, so the two never overlap. A
    // trial stays (one per person); paying during it is `trialing` until it ends.
    if (status === 'active' && (!old || !LIVE.includes(old.status)))
      await tx`
        delete from grants where account_id = ${s.accountId} and kind = 'free'
          and until is not null`;
    // Billed from now (Play): a running trial ends, so the two never overlap. Kept: one per person.
    if (s.endsTrial && status === 'active')
      await tx`
        update grants set until = ${s.at} where account_id = ${s.accountId} and kind = 'trial'
          and (until is null or until > ${s.at})`;
    return result;
  });
}

/** The end of a period of `plan` that starts now. */
export function periodEnd(plan: 'month' | 'year', from = new Date()): Date {
  const d = new Date(from);
  if (plan === 'year') d.setUTCFullYear(d.getUTCFullYear() + 1);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  return d;
}

/**
 * The placeholder provider (BILLING=sandbox): its checkout and portal are a page of the app
 * (`/billing/sandbox`) whose buttons send the events a real provider's webhook would. Like a real
 * provider's payment link it knows the account by a reference in the link, not by a session (on
 * Android it opens in the browser). For development servers and tests: anyone with an account can give
 * themselves a plan there.
 */
export class Sandbox {
  /** Signs references; new per process, so links from before a restart stop working */
  private readonly secret = randomBytes(32);

  /** The account's reference in links: its ID and a signature */
  ref(userId: string): string {
    return `${userId}.${this.sign(userId)}`;
  }

  /** The account a reference names, or undefined if it's forged */
  user(ref: string): string | undefined {
    const [id, sig] = ref.split('.');
    if (!id || !sig) return undefined;
    const want = Buffer.from(this.sign(id));
    const got = Buffer.from(sig);
    return want.length === got.length && timingSafeEqual(want, got) ? id : undefined;
  }

  private sign(id: string) {
    return createHmac('sha256', this.secret).update(id).digest('base64url');
  }

  checkoutUrl(appUrl: URL, userId: string, price: BillingPrice): string {
    const url = new URL('/billing/sandbox', appUrl);
    url.hash = new URLSearchParams({ ref: this.ref(userId), price: price.id }).toString();
    return url.href;
  }

  portalUrl(appUrl: URL, userId: string): string {
    const url = new URL('/billing/sandbox', appUrl);
    url.hash = new URLSearchParams({ ref: this.ref(userId), portal: '1' }).toString();
    return url.href;
  }

  /**
   * What its buttons report for an account, given its subscription so far (one per account):
   * paying starts a new period (also switching month and year), a failed payment is past due,
   * cancelling ends it at the period's end. Undefined: nothing to report (no subscription).
   */
  state(
    accountId: string,
    kind: 'paid' | 'failed' | 'cancelled',
    price: 'month' | 'year' | undefined,
    current: { price_id: string; status: SubscriptionStatus; period_end: Date | null } | undefined,
    now = new Date(),
    /** The end of a trial that runs: paid during it, the paid time starts then (`trialing`) */
    trialUntil?: Date,
  ): SubscriptionState | undefined {
    const base = {
      provider: 'sandbox',
      eventId: randomUUID(),
      eventKind: kind,
      accountId,
      externalId: `sandbox-${accountId}`,
      customerId: `sandbox-${accountId}`,
      at: now,
    };
    if (kind === 'paid' && price) {
      const trial = trialUntil && trialUntil > now && current?.status !== 'active';
      return {
        ...base,
        priceId: price,
        status: trial ? 'trialing' : 'active',
        periodEnd: periodEnd(price, trial ? trialUntil : now),
        cancelAtPeriodEnd: false,
      };
    }
    if (!current || current.status === 'canceled') return undefined;
    if (kind === 'failed')
      return {
        ...base,
        priceId: current.price_id,
        status: 'past_due',
        periodEnd: current.period_end,
        cancelAtPeriodEnd: false,
      };
    return {
      ...base,
      priceId: current.price_id,
      // A payment that keeps failing has nothing left to wait for.
      status: current.status === 'past_due' ? 'canceled' : current.status,
      periodEnd: current.period_end,
      cancelAtPeriodEnd: true,
    };
  }
}

/** The prices the app offers, for GET /api/instance. */
export const billingInfo = (b: BillingConfig) => ({
  prices: b.prices,
  sandbox: b.provider === 'sandbox',
  trialDays: b.trial.days,
  trialKeepDays: b.trial.keepDays,
  ...(b.play ? { stores: { google_play: b.play.products } } : {}),
});
