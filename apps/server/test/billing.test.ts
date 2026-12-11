import { randomUUID } from 'node:crypto';
import type {
  AccountInfo,
  CreatedInvitation,
  InstanceInfo,
  InvitationInfo,
  Me,
} from '@ensydo/core/protocol';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import {
  applySubscription,
  holdsPlan,
  periodEnd,
  personAccount,
  planInfo,
  planOf,
  syncs,
  type Billing,
  type SubscriptionRow,
  type SubscriptionState,
} from '../src/billing';
import { ConfigError, loadConfig } from '../src/config';
import { testConfig, TEST_DATA_KEY } from './env';
import { adminCli, Client, setupApp } from './helpers';

const { sql } = setupApp();
const billing = {
  provider: 'sandbox' as const,
  prices: [
    { id: 'month' as const, amount: 4, currency: 'EUR' },
    { id: 'year' as const, amount: 40, currency: 'EUR' },
  ],
  trial: { days: 14, keepDays: 7, filesBytes: 2 * 1024 * 1024, dailyCap: 0 },
};
/** A server with paid sync, and the same database without (as self-hosted servers run). */
const app = createApp({ config: { ...testConfig, billing }, sql });
const free = createApp({ config: testConfig, sql });

const fakeKey = () =>
  Buffer.from(randomUUID().replace(/-/g, '')).toString('base64').slice(0, 43) + '=';

async function user(on = app) {
  const c = new Client(on);
  await c.login(`billing-${randomUUID()}`);
  const me = (await (await c.request('/api/me')).json()) as Me;
  await c.json('/api/identity', 'PUT', { publicKey: fakeKey() });
  return Object.assign(c, { id: me.id });
}

const rec = (space: string, id = randomUUID()) => ({
  space_id: space,
  id,
  key_id: `${space}:1`,
  base_seq: 0,
  ciphertext: Buffer.from([3, 1, 2, 3]).toString('base64'),
});

async function push(c: Client, records: unknown[]) {
  const res = await c.json('/api/sync/push', 'POST', { records });
  expect(res.status).toBe(200);
  return (await res.json()) as { accepted: { id: string }[]; paused?: string[] };
}

/** The same session on another app (same database). */
const on = (c: Client, other: typeof app) => Object.assign(new Client(other), { jar: c.jar });

const me = async (c: Client) => (await (await c.request('/api/me')).json()) as Me;
/** The placeholder checkout's buttons, through the reference in its link (no session there). */
async function pay(c: Client, kind: 'paid' | 'failed' | 'cancelled', price?: 'month' | 'year') {
  const ref = await refOf(c);
  return new Client(app).json('/api/billing/sandbox', 'POST', { ref, kind, price });
}
/** Moves the end of their paid period into the past, as time passing would. */
async function endPeriod(c: { id: string }) {
  await sql`
    update subscriptions set period_end = now() - interval '30 days'
    where account_id = (select id from billing_accounts where person_id = ${c.id})`;
}
async function refOf(c: Client) {
  const res = await c.json('/api/billing/portal', 'POST', {});
  const { url } = (await res.json()) as { url: string };
  return new URLSearchParams(new URL(url).hash.slice(1)).get('ref')!;
}

describe('plans', () => {
  const day = 24 * 60 * 60_000;
  const now = Date.parse('2026-11-01T12:00:00Z');
  const sub = (p: Partial<SubscriptionRow> = {}): Billing => ({
    subscriptions: [
      {
        price_id: 'month',
        status: 'active',
        period_end: new Date(now + day),
        cancel_at_period_end: false,
        past_due_since: null,
        ...p,
      },
    ],
    grants: [],
  });
  const grant = (until: Date | null, kind: 'free' | 'trial' = 'free'): Billing => ({
    subscriptions: [],
    grants: [{ kind, until, given_by: null }],
  });

  it('sync while paid, a little past the period, and while a payment is retried', () => {
    expect(syncs(undefined, now)).toBe(false);
    expect(syncs({ subscriptions: [], grants: [] }, now)).toBe(false);
    expect(syncs(sub(), now)).toBe(true);
    // A late renewal webhook: 3 days of grace.
    expect(syncs(sub({ period_end: new Date(now - 2 * day) }), now)).toBe(true);
    expect(syncs(sub({ period_end: new Date(now - 4 * day) }), now)).toBe(false);
    const pastDue = (since: number) => sub({ status: 'past_due', past_due_since: new Date(since) });
    expect(syncs(pastDue(now - 13 * day), now)).toBe(true);
    expect(syncs(pastDue(now - 15 * day), now)).toBe(false);
    // A renewal that failed when the period ended: still the 14 days, not the 3 (audit 06-05).
    const failedRenewal = { status: 'past_due' as const, period_end: new Date(now - 5 * day) };
    expect(syncs(sub({ ...failedRenewal, past_due_since: new Date(now - 5 * day) }), now)).toBe(
      true,
    );
    expect(syncs(sub({ ...failedRenewal, past_due_since: new Date(now - 15 * day) }), now)).toBe(
      false,
    );
    expect(syncs(sub({ status: 'paused' }), now)).toBe(false);
    expect(syncs(sub({ status: 'canceled' }), now)).toBe(false);
  });

  it('a cancelled subscription syncs to the end of its period, without grace', () => {
    const ending = (end: number) => sub({ period_end: new Date(end), cancel_at_period_end: true });
    expect(syncs(ending(now + 1000), now)).toBe(true);
    expect(planInfo(ending(now + 1000), now)).toMatchObject({ syncs: true, ends: true });
    expect(syncs(ending(now - 1000), now)).toBe(false);
    expect(planInfo(ending(now - 1000), now)).toMatchObject({ status: 'paused', syncs: false });
    expect(planInfo(ending(now - 1000), now)).not.toHaveProperty('ends');
  });

  it('free sync lasts for good or until its date, without grace', () => {
    expect(syncs(grant(null), now)).toBe(true);
    expect(syncs(grant(new Date(now + day)), now)).toBe(true);
    expect(syncs(grant(new Date(now - 1000)), now)).toBe(false);
    expect(planInfo(grant(new Date(now - 1000)), now)).toMatchObject({
      plan: 'free',
      status: 'paused',
      syncs: false,
      given: true,
    });
  });

  it('shows what counts now: a running subscription over ended free sync, and the other way', () => {
    const ended = sub({ period_end: new Date(now - 10 * day) });
    const both = (b: Billing, g: Billing) => ({ ...b, grants: g.grants });
    expect(planInfo(both(sub(), grant(new Date(now - day))), now)).toMatchObject({
      plan: 'month',
      syncs: true,
    });
    expect(planInfo(both(ended, grant(null)), now)).toMatchObject({ plan: 'free', syncs: true });
    expect(planInfo(ended, now)).toMatchObject({ plan: 'month', status: 'paused' });
    expect(planInfo({ subscriptions: [], grants: [] }, now)).toBeNull();
  });

  it('holds a plan (no second checkout) while billed or free for good', () => {
    expect(holdsPlan(sub(), now)).toBe(true);
    expect(holdsPlan(sub({ cancel_at_period_end: true }), now)).toBe(true);
    // Paused at the provider: it may resume, so not bought again.
    expect(holdsPlan(sub({ status: 'paused' }), now)).toBe(true);
    expect(holdsPlan(sub({ period_end: new Date(now - 10 * day) }), now)).toBe(false);
    expect(holdsPlan(sub({ status: 'canceled' }), now)).toBe(false);
    expect(holdsPlan(grant(null), now)).toBe(true);
    // Free until a date may be paid for: the payment ends it.
    expect(holdsPlan(grant(new Date(now + day)), now)).toBe(false);
    // So may a trial; paid during it, the subscription is trialing and counts as held.
    expect(holdsPlan(grant(new Date(now + day), 'trial'), now)).toBe(false);
    expect(holdsPlan(sub({ status: 'trialing' }), now)).toBe(true);
  });

  it('a trial syncs until its date and shows as one, not as given by an admin', () => {
    const trial = grant(new Date(now + day), 'trial');
    expect(syncs(trial, now)).toBe(true);
    expect(planInfo(trial, now)).toMatchObject({ plan: 'free', given: false, trial: true });
    expect(syncs(grant(new Date(now - 1000), 'trial'), now)).toBe(false);
    // Paid during the trial: billed from its end, syncing all along.
    expect(syncs(sub({ status: 'trialing' }), now)).toBe(true);
  });

  it('a period is a calendar month or year', () => {
    expect(periodEnd('month', new Date('2026-01-31T00:00:00Z')).toISOString()).toBe(
      '2026-03-03T00:00:00.000Z',
    );
    expect(periodEnd('year', new Date(now)).toISOString()).toBe('2027-11-01T12:00:00.000Z');
  });
});

describe('provider reports', () => {
  const day = 24 * 60 * 60_000;
  let n = 0;
  const state = (accountId: string, p: Partial<SubscriptionState> = {}): SubscriptionState => ({
    provider: 'test',
    eventId: randomUUID(),
    eventKind: 'subscription.updated',
    accountId,
    externalId: 'sub_a',
    priceId: 'month',
    status: 'active',
    periodEnd: new Date(Date.now() + 30 * day),
    cancelAtPeriodEnd: false,
    at: new Date(Date.now() + ++n),
    ...p,
  });
  async function account() {
    const c = await user();
    return { c, id: (await personAccount(sql, c.id))!, ext: `sub_${randomUUID()}` };
  }
  const rows = (accountId: string) => sql<{ external_id: string; status: string }[]>`
    select external_id, status from subscriptions where account_id = ${accountId}
    order by created_at, external_id`;

  it('counts an event once', async () => {
    const a = await account();
    const s = state(a.id, { externalId: a.ext });
    expect(await applySubscription(sql, s)).toBe('applied');
    expect(await applySubscription(sql, { ...s, status: 'canceled' })).toBe('seen');
    expect(await rows(a.id)).toEqual([{ external_id: a.ext, status: 'active' }]);
  });

  it('never lets an older state overwrite a newer one (events arrive out of order)', async () => {
    const a = await account();
    const t = Date.now();
    const failed = state(a.id, { externalId: a.ext, status: 'past_due', at: new Date(t + 2000) });
    const paid = state(a.id, { externalId: a.ext, status: 'active', at: new Date(t + 1000) });
    expect(await applySubscription(sql, failed)).toBe('applied');
    expect(await applySubscription(sql, paid)).toBe('stale');
    expect(planInfo(await planOf(sql, a.c.id))).toMatchObject({ status: 'past_due' });
    // The payment that went through later counts.
    const later = state(a.id, { externalId: a.ext, at: new Date(t + 3000) });
    expect(await applySubscription(sql, later)).toBe('applied');
    expect(planInfo(await planOf(sql, a.c.id))).toMatchObject({ status: 'active' });
  });

  it('keeps when payments started failing across further reports', async () => {
    const a = await account();
    const t = Date.now();
    const at = (ms: number) => new Date(t + ms);
    await applySubscription(sql, state(a.id, { externalId: a.ext, status: 'past_due', at: at(1) }));
    await applySubscription(sql, state(a.id, { externalId: a.ext, status: 'past_due', at: at(9) }));
    const [row] = await sql<{ past_due_since: Date }[]>`
      select past_due_since from subscriptions where external_id = ${a.ext}`;
    expect(row!.past_due_since.getTime()).toBe(t + 1);
  });

  it('refuses a second live subscription: it never counts, for the adapter to refund', async () => {
    const a = await account();
    expect(await applySubscription(sql, state(a.id, { externalId: `${a.ext}-1` }))).toBe('applied');
    const second = state(a.id, { externalId: `${a.ext}-2`, priceId: 'year' });
    expect(await applySubscription(sql, second)).toBe('duplicate');
    expect(await rows(a.id)).toEqual([
      { external_id: `${a.ext}-1`, status: 'active' },
      { external_id: `${a.ext}-2`, status: 'canceled' },
    ]);
    expect(planInfo(await planOf(sql, a.c.id))).toMatchObject({ plan: 'month', syncs: true });
    // The provider reports it again (a renewal, a retry): still refused.
    const again = { ...second, eventId: randomUUID(), at: new Date(second.at.getTime() + 1000) };
    expect(await applySubscription(sql, again)).toBe('duplicate');
  });

  it('allows one live subscription per account in the database, whatever writes it', async () => {
    const a = await account();
    await applySubscription(sql, state(a.id, { externalId: a.ext }));
    await expect(sql`
      insert into subscriptions (account_id, provider, external_id, price_id, status,
        provider_updated_at)
      values (${a.id}, 'other', ${a.ext}, 'month', 'active', now())`).rejects.toThrow(
      /subscriptions_one_live/,
    );
  });

  it('ends a subscription that is over but was never reported so, when a new one starts', async () => {
    const a = await account();
    await applySubscription(
      sql,
      state(a.id, { externalId: `${a.ext}-old`, periodEnd: new Date(Date.now() - 10 * day) }),
    );
    expect(await applySubscription(sql, state(a.id, { externalId: `${a.ext}-new` }))).toBe(
      'applied',
    );
    expect(await rows(a.id)).toEqual([
      { external_id: `${a.ext}-old`, status: 'canceled' },
      { external_id: `${a.ext}-new`, status: 'active' },
    ]);
  });

  it('ends free sync until a date with the first payment, not free sync for good', async () => {
    const a = await account();
    const b = await account();
    await sql`insert into grants (account_id, until) values (${a.id}, now() + interval '9 days')`;
    await sql`insert into grants (account_id, until) values (${b.id}, null)`;
    await applySubscription(sql, state(a.id, { externalId: a.ext }));
    await applySubscription(sql, state(b.id, { externalId: b.ext }));
    expect((await planOf(sql, a.c.id)).grants).toEqual([]);
    expect((await planOf(sql, b.c.id)).grants).toHaveLength(1);
  });

  it('keeps the trial when paid during it or after it: one trial per person', async () => {
    const a = await account();
    await sql`insert into grants (account_id, kind, until)
      values (${a.id}, 'trial', now() + interval '9 days')`;
    const t = Date.now();
    const at = (ms: number) => new Date(t + ms);
    await applySubscription(sql, state(a.id, { externalId: a.ext, status: 'trialing', at: at(1) }));
    await applySubscription(sql, state(a.id, { externalId: a.ext, status: 'active', at: at(2) }));
    expect((await planOf(sql, a.c.id)).grants).toMatchObject([{ kind: 'trial' }]);
    // A second checkout while subscribed would be paying twice.
    expect((await a.c.json('/api/billing/checkout', 'POST', { price: 'year' })).status).toBe(409);
  });

  it("doesn't let an admin's free sync replace or remove a trial", async () => {
    const a = await account();
    await sql`insert into grants (account_id, kind, until)
      values (${a.id}, 'trial', now() + interval '9 days')`;
    const { removeFreePlan, setFreePlan } = await import('../src/billing');
    await setFreePlan(sql, a.c.id, null, null);
    await removeFreePlan(sql, a.c.id);
    expect((await planOf(sql, a.c.id)).grants).toMatchObject([{ kind: 'trial' }]);
  });

  it('ignores reports for unknown accounts', async () => {
    expect(await applySubscription(sql, state(randomUUID()))).toBe('no_account');
  });

  it("counts a team's subscription for the members holding a seat", async () => {
    const [owner, kid, guest] = [await user(), await user(), await user()];
    const [team] = await sql<{ id: string }[]>`
      insert into billing_accounts (kind, name) values ('team', 'Family') returning id`;
    await sql`insert into billing_members (account_id, user_id, role, seat) values
      (${team!.id}, ${owner.id}, 'owner', true), (${team!.id}, ${kid.id}, 'member', true),
      (${team!.id}, ${guest.id}, 'member', false)`;
    await applySubscription(sql, state(team!.id, { externalId: `sub_${randomUUID()}` }));
    for (const c of [owner, kid]) expect((await me(c)).plan).toMatchObject({ syncs: true });
    expect((await me(guest)).plan).toBeNull();
    // One seat per person.
    const [other] = await sql<{ id: string }[]>`
      insert into billing_accounts (kind) values ('team') returning id`;
    await expect(sql`insert into billing_members (account_id, user_id, role)
      values (${other!.id}, ${kid.id}, 'member')`).rejects.toThrow(/billing_members_one_seat/);
  });
});

describe('deleting an account', () => {
  it('deletes its billing account with its subscriptions and free sync', async () => {
    const ann = await user();
    await pay(ann, 'paid', 'month');
    const { setFreePlan } = await import('../src/billing');
    await setFreePlan(sql, ann.id, null, null);
    const { deleteAccount } = await import('../src/accounts');
    const [{ id }] = (await sql`
      select id from billing_accounts where person_id = ${ann.id}`) as unknown as [{ id: string }];
    expect(await deleteAccount(sql, undefined, ann.id)).not.toBeTypeOf('string');
    expect(await sql`select 1 from billing_accounts where id = ${id}`).toHaveLength(0);
    expect(await sql`select 1 from subscriptions where account_id = ${id}`).toHaveLength(0);
    expect(await sql`select 1 from grants where account_id = ${id}`).toHaveLength(0);
  });
});

describe('paying twice', () => {
  const checkout = (c: Client) => c.json('/api/billing/checkout', 'POST', { price: 'year' });

  it('refuses a checkout while subscribed, also after cancelling, until the period ends', async () => {
    const ann = await user();
    expect((await checkout(ann)).status).toBe(200);
    await pay(ann, 'paid', 'month');
    const res = await checkout(ann);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'already_subscribed' });
    await pay(ann, 'cancelled');
    expect((await checkout(ann)).status).toBe(409);
    await endPeriod(ann);
    expect((await checkout(ann)).status).toBe(200);
  });

  it('refuses a checkout with free sync for good, not with free sync until a date', async () => {
    const [ann, bob] = [await user(), await user()];
    const { setFreePlan } = await import('../src/billing');
    await setFreePlan(sql, ann.id, null, null);
    await setFreePlan(sql, bob.id, null, new Date(Date.now() + 9 * 24 * 60 * 60_000));
    expect((await checkout(ann)).status).toBe(409);
    expect((await checkout(bob)).status).toBe(200);
    // Bob pays: his free days end, so the two never overlap.
    await pay(bob, 'paid', 'year');
    expect((await me(bob)).plan).toMatchObject({ plan: 'year', given: false });
    expect((await planOf(sql, bob.id)).grants).toEqual([]);
  });
});

describe('billing config', () => {
  const base = {
    DATABASE_URL: 'x',
    ENSYDO_DATA_KEY: TEST_DATA_KEY,
    ENSYDO_APP_URL: 'https://ensydo.example',
  };
  it('is off by default, with the donate prompt', () => {
    const c = loadConfig(base);
    expect(c.billing).toBeUndefined();
    expect(c.donate).toEqual({ url: 'https://app.ensydo.com/support' });
    expect(loadConfig({ ...base, ENSYDO_SUPPORT: 'off' }).donate).toBeUndefined();
    expect(loadConfig({ ...base, ENSYDO_SUPPORT_URL: 'https://x.example/give' }).donate).toEqual({
      url: 'https://x.example/give',
    });
  });

  it('reads the sandbox and its prices; no donate prompt then', () => {
    const c = loadConfig({
      ...base,
      ENSYDO_BILLING: 'sandbox',
      ENSYDO_BILLING_PRICES: 'year:36:EUR',
    });
    expect(c.billing).toEqual({
      provider: 'sandbox',
      skipPayment: false,
      prices: [{ id: 'year', amount: 36, currency: 'EUR' }],
      trial: { days: 14, keepDays: 7, filesBytes: 250 * 1024 * 1024, dailyCap: 0 },
    });
    expect(c.donate).toBeUndefined();
    expect(loadConfig({ ...base, ENSYDO_BILLING: 'sandbox' }).billing?.prices).toHaveLength(2);
    expect(() => loadConfig({ ...base, ENSYDO_BILLING: 'stripe' })).toThrow(ConfigError);
    // The trial's settings, all four (tkyAb8oM).
    const trial = loadConfig({
      ...base,
      ENSYDO_BILLING: 'sandbox',
      ENSYDO_TRIAL_DAYS: '30',
      ENSYDO_TRIAL_KEEP_DAYS: '0',
      ENSYDO_TRIAL_FILES_MB: '100',
      ENSYDO_TRIAL_DAILY_CAP: '50',
      ENSYDO_FILES_DIR: '/tmp/x',
    });
    expect(trial.billing?.trial).toEqual({
      days: 30,
      keepDays: 0,
      filesBytes: 100 * 1024 * 1024,
      dailyCap: 50,
    });
    expect(trial.files?.trialQuotaBytes).toBe(100 * 1024 * 1024);
    expect(() =>
      loadConfig({ ...base, ENSYDO_BILLING: 'sandbox', ENSYDO_TRIAL_DAYS: '-1' }),
    ).toThrow(ConfigError);
    expect(() =>
      loadConfig({ ...base, ENSYDO_BILLING: 'sandbox', ENSYDO_TRIAL_FILES_MB: '1.5' }),
    ).toThrow(ConfigError);
    expect(() =>
      loadConfig({ ...base, ENSYDO_BILLING: 'sandbox', ENSYDO_BILLING_PRICES: 'week:1:EUR' }),
    ).toThrow(ConfigError);
  });
});

describe('skipped payments (BILLING=skip, 1agJd0eg)', () => {
  const base = {
    DATABASE_URL: 'x',
    ENSYDO_DATA_KEY: TEST_DATA_KEY,
    ENSYDO_APP_URL: 'https://stg.ensydo.example',
  };
  it('is never on unless set, and never on the official server', () => {
    // Prod sets no BILLING (or sandbox): no checkout ever pays itself there.
    expect(loadConfig(base).billing).toBeUndefined();
    expect(loadConfig({ ...base, ENSYDO_BILLING: 'sandbox' }).billing?.skipPayment).toBe(false);
    expect(loadConfig({ ...base, ENSYDO_BILLING: 'skip' }).billing).toMatchObject({
      provider: 'sandbox',
      skipPayment: true,
    });
    expect(() =>
      loadConfig({ ...base, ENSYDO_APP_URL: 'https://app.ensydo.com', ENSYDO_BILLING: 'skip' }),
    ).toThrow(ConfigError);
  });

  const skipping = createApp({
    config: { ...testConfig, billing: { ...billing, skipPayment: true } },
    sql,
  });

  it('gives the plan at checkout and sends the browser to the notice, not a payment page', async () => {
    const ann = await user(skipping);
    expect((await me(ann)).plan).toBeNull();
    const res = await ann.json('/api/billing/checkout', 'POST', { price: 'year' });
    expect(await res.json()).toEqual({ url: 'http://app.test/billing/skipped#price=year' });
    expect((await me(ann)).plan).toMatchObject({ plan: 'year', syncs: true, given: false });
    // Paying twice stays impossible.
    expect((await ann.json('/api/billing/checkout', 'POST', { price: 'month' })).status).toBe(409);
  });

  it('starts the paid time at the end of a running trial, as a real payment would', async () => {
    const ann = await user(skipping);
    const trial = await ann.json('/api/billing/trial', 'POST', { platform: 'web', entry: 'start' });
    expect(await trial.json()).toMatchObject({ started: true });
    const until = (await me(ann)).plan?.until;
    await ann.json('/api/billing/checkout', 'POST', { price: 'month' });
    const plan = (await me(ann)).plan;
    expect(plan).toMatchObject({ plan: 'month', syncs: true });
    expect(Date.parse(plan!.until!)).toBeGreaterThan(Date.parse(until!));
  });

  it('pays nothing at checkout with the sandbox: its page does', async () => {
    const ann = await user();
    await ann.json('/api/billing/checkout', 'POST', { price: 'year' });
    expect((await me(ann)).plan).toBeNull();
  });
});

describe('paid sync', () => {
  it('says what it offers in /api/instance and the plan in /api/me', async () => {
    const info = (await (await new Client(app).request('/api/instance')).json()) as InstanceInfo;
    expect(info.billing).toEqual({
      prices: billing.prices,
      sandbox: true,
      trialDays: 14,
      trialKeepDays: 7,
    });
    expect(info.donate).toBeNull();
    const ann = await user();
    expect((await me(ann)).plan).toBeNull();
    // Without billing there's no plan at all.
    expect((await me(on(ann, free))).plan).toBeUndefined();
  });

  it('keeps records of lists without a plan on the device, and takes them once paid', async () => {
    const ann = await user();
    const list = randomUUID();
    const first = await push(ann, [rec(list, list)]);
    expect(first.accepted).toEqual([]);
    expect(first.paused).toEqual([list]);
    // The list wasn't even made.
    expect(await sql`select 1 from spaces where id = ${list}`).toHaveLength(0);

    expect((await pay(ann, 'paid', 'year')).status).toBe(204);
    const plan = (await me(ann)).plan!;
    expect(plan).toMatchObject({ plan: 'year', status: 'active', syncs: true, given: false });
    expect(Date.parse(plan.until!)).toBeGreaterThan(Date.now() + 360 * 24 * 60 * 60_000);
    const second = await push(ann, [rec(list, list)]);
    expect(second.accepted).toHaveLength(1);
    expect(second.paused).toBeUndefined();
  });

  it('keeps the personal space syncing without a plan', async () => {
    const ann = await user();
    const res = await push(ann, [{ ...rec(ann.id), key_id: 'master' }]);
    expect(res.accepted).toHaveLength(1);
  });

  it("counts a shared list for its owner: a member's own plan doesn't matter there", async () => {
    const [ann, bob] = [await user(), await user()];
    await pay(ann, 'paid', 'month');
    const list = randomUUID();
    await push(ann, [rec(list, list)]);
    await ann.json(`/api/spaces/${list}/shares`, 'POST', {
      to: bob.id,
      kind: 'invite',
      sealed: 'AnNlYWxlZA==',
    });
    const { shares } = (await (await bob.request('/api/shares')).json()) as {
      shares: { id: string }[];
    };
    await bob.request(`/api/shares/${shares[0]!.id}/accept`, { method: 'POST' });
    // Bob has no plan: Ann's list syncs, his own doesn't, in the same push.
    const own = randomUUID();
    const res = await push(bob, [rec(list), rec(own, own)]);
    expect(res.accepted).toHaveLength(1);
    expect(res.paused).toEqual([own]);

    // Ann's plan ends: her list stops taking anyone's records.
    await endPeriod(ann);
    expect((await me(ann)).plan).toMatchObject({ status: 'paused', syncs: false });
    expect((await push(bob, [rec(list)])).paused).toEqual([list]);
  });

  it('cancelling keeps syncing to the end of the paid period', async () => {
    const ann = await user();
    await pay(ann, 'paid', 'year');
    expect((await pay(ann, 'cancelled')).status).toBe(204);
    const plan = (await me(ann)).plan!;
    expect(plan).toMatchObject({ plan: 'year', status: 'active', syncs: true, ends: true });
    expect(Date.parse(plan.until!)).toBeGreaterThan(Date.now() + 360 * 24 * 60 * 60_000);
    const list = randomUUID();
    expect((await push(ann, [rec(list, list)])).accepted).toHaveLength(1);
    // Paying again in the portal renews it.
    await pay(ann, 'paid', 'year');
    expect((await me(ann)).plan).not.toHaveProperty('ends');
  });

  it('keeps syncing while a payment is retried', async () => {
    const ann = await user();
    await pay(ann, 'paid', 'month');
    await pay(ann, 'failed');
    expect((await me(ann)).plan).toMatchObject({ status: 'past_due', syncs: true });
    const list = randomUUID();
    expect((await push(ann, [rec(list, list)])).accepted).toHaveLength(1);
  });

  it("gives an agent its person's plan", async () => {
    const ann = await user();
    await pay(ann, 'paid', 'month');
    const [agent] = await sql<{ id: string }[]>`
      insert into users (oidc_issuer, owner_id) values ('agent', ${ann.id}) returning id`;
    expect(planInfo(await planOf(sql, agent!.id))).toMatchObject({ plan: 'month', syncs: true });
  });

  it('refuses attachments into a list without a plan', async () => {
    const ann = await user();
    const res = await ann.request(
      `/api/spaces/${randomUUID()}/files/${randomUUID()}?item=${randomUUID()}`,
      {
        method: 'PUT',
        body: new Uint8Array([1, 2, 3]),
        headers: { 'content-type': 'application/octet-stream' },
      },
    );
    expect(res.status).toBe(402);
    expect(await res.json()).toEqual({ error: 'sync_paused' });
  });

  it('hands out checkout and portal links, only with billing', async () => {
    const ann = await user();
    const ref = await refOf(ann);
    expect(ref.startsWith(`${ann.id}.`)).toBe(true);
    const res = await ann.json('/api/billing/checkout', 'POST', { price: 'year' });
    expect(await res.json()).toEqual({
      url: `http://app.test/billing/sandbox#ref=${encodeURIComponent(ref)}&price=year`,
    });
    expect(await (await ann.json('/api/billing/portal', 'POST', {})).json()).toEqual({
      url: `http://app.test/billing/sandbox#ref=${encodeURIComponent(ref)}&portal=1`,
    });
    // The page shows the plan of the link's account, without a session.
    const page = await new Client(app).json('/api/billing/sandbox/plan', 'POST', { ref });
    expect(await page.json()).toEqual({ plan: null, prices: billing.prices });
    const off = on(ann, free);
    expect((await off.json('/api/billing/checkout', 'POST', { price: 'year' })).status).toBe(404);
    expect(
      (await off.json('/api/billing/sandbox', 'POST', { ref, kind: 'paid', price: 'year' })).status,
    ).toBe(404);
  });

  it("refuses a forged reference: nobody pays for someone else's plan by guessing", async () => {
    const ann = await user();
    const forged = `${ann.id}.${'A'.repeat(43)}`;
    const res = await new Client(app).json('/api/billing/sandbox', 'POST', {
      ref: forged,
      kind: 'paid',
      price: 'year',
    });
    expect(res.status).toBe(400);
    expect((await me(ann)).plan).toBeNull();
  });

  it('syncs everything on a server without billing', async () => {
    const ann = await user(free);
    const list = randomUUID();
    const res = await push(ann, [rec(list, list)]);
    expect(res.accepted).toHaveLength(1);
  });
});

describe('free plans', () => {
  async function admin() {
    const c = await user();
    await sql`update users set role = 'admin' where id = ${c.id}`;
    return c;
  }

  it('an admin gives free sync, for good or until a date, and takes it away', async () => {
    const [boss, lena] = [await admin(), await user()];
    const set = (freePlan: unknown) =>
      boss.json(`/api/admin/users/${lena.id}`, 'PUT', { freePlan });
    expect((await set({ until: null })).status).toBe(204);
    expect((await me(lena)).plan).toEqual({
      plan: 'free',
      status: 'active',
      until: null,
      syncs: true,
      given: true,
    });
    const accounts = (await (await boss.request('/api/admin/users')).json()) as AccountInfo[];
    expect(accounts.find((a) => a.id === lena.id)?.plan).toMatchObject({ plan: 'free' });

    const until = new Date(Date.now() + 7 * 24 * 60 * 60_000).toISOString();
    expect((await set({ until })).status).toBe(204);
    expect((await me(lena)).plan).toMatchObject({ until, syncs: true });

    expect((await set(false)).status).toBe(204);
    expect((await me(lena)).plan).toBeNull();
    // Not for people who aren't admins.
    expect(
      (await lena.json(`/api/admin/users/${boss.id}`, 'PUT', { freePlan: { until: null } })).status,
    ).toBe(403);
  });

  it('lets the server’s admins sync free, with their agents, and never sells them a plan', async () => {
    const boss = await admin();
    expect((await me(boss)).plan).toEqual({
      plan: 'free',
      status: 'active',
      until: null,
      syncs: true,
      given: true,
      admin: true,
    });
    const list = randomUUID();
    expect((await push(boss, [rec(list, list)])).accepted).toHaveLength(1);
    const [agent] = await sql<{ id: string }[]>`
      insert into users (oidc_issuer, owner_id) values ('agent', ${boss.id}) returning id`;
    expect(planInfo(await planOf(sql, agent!.id))).toMatchObject({ syncs: true, admin: true });
    expect((await boss.json('/api/billing/checkout', 'POST', { price: 'month' })).status).toBe(409);
    // Nothing stored: it ends with the admin role.
    await sql`update users set role = 'user' where id = ${boss.id}`;
    expect((await me(boss)).plan).toBeNull();
  });

  it("doesn't take a paid plan away", async () => {
    const [boss, lena] = [await admin(), await user()];
    await pay(lena, 'paid', 'year');
    await boss.json(`/api/admin/users/${lena.id}`, 'PUT', { freePlan: false });
    expect((await me(lena)).plan).toMatchObject({ plan: 'year' });
  });

  it('an invitation can come with free sync', async () => {
    const boss = await admin();
    const to = `invited-${randomUUID()}@example.test`;
    const res = await boss.json('/api/admin/invitations', 'POST', { email: to, freePlan: true });
    const created = (await res.json()) as CreatedInvitation;
    const list = (await (await boss.request('/api/admin/invitations')).json()) as InvitationInfo[];
    expect(list.find((i) => i.id === created.id)?.freePlan).toBe(true);
    const token = new URLSearchParams(new URL(created.link).hash.slice(1)).get('token')!;
    const c = new Client(app);
    const signup = await c.json('/api/auth/password/signup', 'POST', {
      email: to,
      password: 'hunter22',
      invite: token,
    });
    expect(signup.status).toBe(200);
    expect((await me(c)).plan).toMatchObject({ plan: 'free', given: true, syncs: true });
  });

  it('an invitation on a server without billing comes with nothing', async () => {
    const boss = await admin();
    const c = on(boss, free);
    const res = await c.json('/api/admin/invitations', 'POST', {
      email: `x-${randomUUID()}@example.test`,
      freePlan: true,
    });
    const created = (await res.json()) as CreatedInvitation;
    const list = (await (await c.request('/api/admin/invitations')).json()) as InvitationInfo[];
    expect(list.find((i) => i.id === created.id)?.freePlan).toBe(false);
  });
});

// Last in this file: `--all` gives every account here a plan.
describe('cli.js set-plan', () => {
  const cli = async (...args: string[]) => {
    const result = await adminCli(args, { env: { ENSYDO_APP_URL: 'http://app.test' } });
    expect(result).toMatchObject({ code: 0, stderr: '' });
    return result;
  };

  it('gives free sync for good or until a day, takes it away, and comes with an invitation', async () => {
    const c = new Client(app);
    const email = `cli-${randomUUID()}@example.test`;
    await c.json('/api/auth/password/signup', 'POST', { email, password: 'hunter22' });
    expect((await cli('set-plan', email, 'free', '2027-06-01')).stdout).toBe(
      `${email} has free sync until 2027-06-01.\n`,
    );
    expect((await me(c)).plan).toMatchObject({ plan: 'free', until: '2027-06-01T23:59:59.000Z' });
    await cli('set-plan', email, 'none');
    expect((await me(c)).plan).toBeNull();
    const invited = await cli('invite', `cli-inv-${randomUUID()}@example.test`, '--free');
    expect(invited.stdout).toMatch(/with free sync, works once for 14 days/);
  });

  it('--all gives every account without a plan free sync, and leaves paid ones', async () => {
    const [ann, bob] = [await user(), await user()];
    await pay(ann, 'paid', 'year');
    const { stdout } = await cli('set-plan', '--all', 'free');
    expect(stdout).toMatch(/^\d+ account\(s\) have free sync for good\.\n$/);
    expect((await me(ann)).plan).toMatchObject({ plan: 'year' });
    expect((await me(bob)).plan).toMatchObject({ plan: 'free', until: null });
    expect(await adminCli(['set-plan', '--all', 'none'])).toMatchObject({
      code: 1,
      stderr: 'set-plan --all only gives free plans.\n',
    });
  });
});
