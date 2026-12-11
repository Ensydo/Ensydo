import { createHmac, createSign, generateKeyPairSync, randomUUID } from 'node:crypto';
import type { InstanceInfo, Me } from '@ensydo/core/protocol';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { personAccount } from '../src/billing';
import { CreemProvider, type CreemSubscription } from '../src/billing-creem';
import { PlayProvider, type PlaySubscription } from '../src/billing-play';
import {
  recheckSubscriptions,
  startBillingRecheck,
  type BillingProviders,
} from '../src/billing-providers';
import { exclusive, LOCKS } from '../src/db';
import { ConfigError, loadConfig, type BillingConfig } from '../src/config';
import {
  CREEM_MONTH,
  CREEM_YEAR,
  creemEvent,
  creemSubscription,
  PLAY_PACKAGE,
  playPush,
  playSubscription,
} from './billing-fixtures';
import { testConfig, TEST_DATA_KEY } from './env';
import { Client, setupApp } from './helpers';

const { sql } = setupApp();

const WEBHOOK_SECRET = 'whsec_test_ensydo';
const PUSH_AUDIENCE = 'https://app.test/api/billing/google';
const PUSH_ACCOUNT = 'play-rtdn@example-project.iam.gserviceaccount.com';

const billing: BillingConfig = {
  provider: 'creem',
  prices: [
    { id: 'month', amount: 4, currency: 'EUR' },
    { id: 'year', amount: 40, currency: 'EUR' },
  ],
  trial: { days: 14, keepDays: 7, filesBytes: 2 * 1024 * 1024, dailyCap: 0 },
  creem: {
    apiKey: 'creem_test_key',
    webhookSecret: WEBHOOK_SECRET,
    products: { month: CREEM_MONTH, year: CREEM_YEAR },
    apiBase: new URL('https://test-api.creem.io'),
  },
  play: {
    packageName: PLAY_PACKAGE,
    credentials: {
      client_email: 'play@example-project.iam.gserviceaccount.com',
      private_key: 'unused',
    },
    products: {
      month: { product: 'ensydo_sync', plan: 'monthly' },
      year: { product: 'ensydo_sync', plan: 'yearly' },
    },
    push: { audience: PUSH_AUDIENCE, serviceAccount: PUSH_ACCOUNT },
  },
};

interface Call {
  method: string;
  path: string;
  body: unknown;
}

/** Creem's API as far as the adapter uses it, holding subscriptions in memory. */
class FakeCreem {
  subs = new Map<string, CreemSubscription & Record<string, unknown>>();
  refunded = new Set<string>();
  calls: Call[] = [];
  /** Answers these paths with a 500 */
  failing = new Set<string>();

  fetch: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    expect(url.origin).toBe('https://test-api.creem.io');
    expect(new Headers(init?.headers).get('x-api-key')).toBe('creem_test_key');
    const body = init?.body
      ? (JSON.parse(String(init.body)) as Record<string, unknown>)
      : undefined;
    const method = init?.method ?? 'GET';
    this.calls.push({ method, path: url.pathname, body });
    const json = (x: unknown, status = 200) => Response.json(x, { status });
    if (this.failing.has(url.pathname)) return json({ error: 'down' }, 500);
    if (method === 'GET' && url.pathname === '/v1/subscriptions') {
      const s = this.subs.get(url.searchParams.get('subscription_id')!);
      return s ? json(s) : json({ message: 'not found' }, 404);
    }
    const cancel = /^\/v1\/subscriptions\/([^/]+)\/cancel$/.exec(url.pathname);
    if (method === 'POST' && cancel) {
      const s = this.subs.get(cancel[1]!)!;
      s.status = body?.mode === 'immediate' ? 'canceled' : 'scheduled_cancel';
      return json(s);
    }
    if (method === 'GET' && url.pathname === '/v1/transactions') {
      const id = url.searchParams.get('transaction_id')!;
      return json({ id, status: this.refunded.has(id) ? 'refunded' : 'paid' });
    }
    if (method === 'POST' && url.pathname === '/v1/refunds') {
      this.refunded.add(body!.transaction_id as string);
      return json({ id: `ref_${randomUUID()}`, status: 'succeeded' });
    }
    if (method === 'POST' && url.pathname === '/v1/checkouts')
      return json({
        id: 'ch_1',
        checkout_url: 'https://checkout.creem.io/ch_1',
        metadata: body?.metadata,
      });
    if (method === 'POST' && url.pathname === '/v1/customers/billing')
      return json({ customer_portal_link: `https://creem.io/portal/${String(body?.customer_id)}` });
    return json({ message: 'unexpected' }, 400);
  };
}

/** The Play Developer API, holding purchases by token. */
class FakePlay {
  purchases = new Map<string, PlaySubscription & Record<string, unknown>>();
  calls: Call[] = [];
  /** A wrong package name: Google knows no such app */
  noApp = false;

  fetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer play-token');
    const prefix = `/androidpublisher/v3/applications/${PLAY_PACKAGE}/purchases/`;
    expect(url.pathname.startsWith(prefix)).toBe(true);
    const path = decodeURIComponent(url.pathname.slice(prefix.length));
    const method = init?.method ?? 'GET';
    const body = init?.body ? (JSON.parse(String(init.body)) as unknown) : undefined;
    this.calls.push({ method, path, body });
    const json = (x: unknown, status = 200) => Response.json(x, { status });
    if (this.noApp)
      return json({ error: { code: 404, errors: [{ reason: 'applicationNotFound' }] } }, 404);
    const v2 = /^subscriptionsv2\/tokens\/([^:]+)(?::(revoke|cancel))?$/.exec(path);
    if (v2) {
      const p = this.purchases.get(v2[1]!);
      if (!p)
        return json(
          { error: { code: 410, errors: [{ reason: 'purchaseTokenNoLongerValid' }] } },
          410,
        );
      if (v2[2] === 'revoke') p.subscriptionState = 'SUBSCRIPTION_STATE_EXPIRED';
      if (v2[2] === 'cancel') p.subscriptionState = 'SUBSCRIPTION_STATE_CANCELED';
      return json(v2[2] ? {} : p);
    }
    const ack = /^subscriptions\/([^/]+)\/tokens\/([^:]+):acknowledge$/.exec(path);
    if (ack && method === 'POST') {
      this.purchases.get(ack[2]!)!.acknowledgementState = 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED';
      return new Response(null, { status: 204 });
    }
    return json({ error: { code: 400 } }, 400);
  };
}

/** Google's OIDC signing key for push tokens, and tokens signed with it (or another). */
const google = generateKeyPairSync('rsa', { modulusLength: 2048 });
const stranger = generateKeyPairSync('rsa', { modulusLength: 2048 });
const certs = {
  k1: google.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
};
function oidcToken(
  claims: Record<string, unknown> = {},
  key: typeof google.privateKey = google.privateKey,
): string {
  const b64 = (x: unknown) => Buffer.from(JSON.stringify(x)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'RS256', kid: 'k1', typ: 'JWT' });
  const body = b64({
    iss: 'https://accounts.google.com',
    aud: PUSH_AUDIENCE,
    email: PUSH_ACCOUNT,
    email_verified: true,
    sub: '1234567890',
    iat: now,
    exp: now + 3600,
    ...claims,
  });
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(key).toString('base64url');
  return `${head}.${body}.${sig}`;
}

let creem: FakeCreem;
let play: FakePlay;
let providers: BillingProviders;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  creem = new FakeCreem();
  play = new FakePlay();
  providers = new Map<string, CreemProvider | PlayProvider>([
    ['creem', new CreemProvider(billing.creem!, creem.fetch)],
    [
      'google_play',
      new PlayProvider(billing.play!, {
        http: play.fetch,
        token: () => Promise.resolve('play-token'),
        certs: () => Promise.resolve(certs),
      }),
    ],
  ]);
  app = createApp({ config: { ...testConfig, billing }, sql, providers });
});

// The first account of a fresh database is its admin (free sync for good): not one of these.
beforeAll(async () => {
  await new Client(createApp({ config: testConfig, sql })).login(`providers-admin-${randomUUID()}`);
});

async function person() {
  const c = new Client(app);
  await c.login(`providers-${randomUUID()}`);
  const me = (await (await c.request('/api/me')).json()) as Me;
  return Object.assign(c, { id: me.id, account: (await personAccount(sql, me.id))! });
}

const plan = async (c: Client) => ((await (await c.request('/api/me')).json()) as Me).plan;

/** Delivers a Creem webhook, signed unless `signature` says otherwise. */
function deliver(event: unknown, signature?: string) {
  const body = JSON.stringify(event);
  return new Client(app).request('/api/billing/creem', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'creem-signature':
        signature ?? createHmac('sha256', WEBHOOK_SECRET).update(body).digest('hex'),
    },
    body,
  });
}

function push(body: unknown, token: string | undefined = oidcToken()) {
  return new Client(app).request('/api/billing/google', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

const subsOf = (account: string) =>
  sql<{ provider: string; external_id: string; status: string; refund_due: boolean }[]>`
    select provider, external_id, status, refund_due from subscriptions
    where account_id = ${account} order by created_at`;

/** A Creem subscription of theirs, live at Creem, reported by its webhook. */
async function subscribeAtCreem(c: { account: string }, over: Partial<CreemSubscription> = {}) {
  const id = `sub_${randomUUID().replace(/-/g, '')}`;
  creem.subs.set(id, creemSubscription(id, c.account, over));
  expect((await deliver(creemEvent('subscription.paid', creem.subs.get(id)!))).status).toBe(204);
  return id;
}

describe('Creem webhooks', () => {
  it('refuses unsigned and forged ones', async () => {
    const c = await person();
    const id = `sub_${randomUUID()}`;
    creem.subs.set(id, creemSubscription(id, c.account));
    const event = creemEvent('subscription.paid', creem.subs.get(id)!);
    expect((await deliver(event, '')).status).toBe(401);
    expect((await deliver(event, 'ab'.repeat(32))).status).toBe(401);
    const other = createHmac('sha256', 'another secret')
      .update(JSON.stringify(event))
      .digest('hex');
    expect((await deliver(event, other)).status).toBe(401);
    expect(await plan(c)).toBeNull();
    expect(creem.calls).toEqual([]);
  });

  it('applies what Creem holds, not what the body says', async () => {
    const c = await person();
    const id = `sub_${randomUUID()}`;
    creem.subs.set(id, creemSubscription(id, c.account, { product: { id: CREEM_YEAR } }));
    // The body claims a month; Creem's API says a year.
    const res = await deliver(creemEvent('subscription.paid', creemSubscription(id, c.account)));
    expect(res.status).toBe(204);
    expect(await plan(c)).toMatchObject({
      plan: 'year',
      status: 'active',
      syncs: true,
      store: 'web',
    });
    const [row] = await sql<{ payload: { event: { eventType: string } } }[]>`
      select payload from billing_events where provider = 'creem' and subscription_id is not null
        and user_id = ${c.id}`;
    expect(row?.payload.event.eventType).toBe('subscription.paid');
  });

  it('counts a repeated event once, and a late one never undoes a newer state', async () => {
    const c = await person();
    const id = await subscribeAtCreem(c);
    // Cancelled in the portal: scheduled to end at the period's end.
    creem.subs.get(id)!.status = 'scheduled_cancel';
    const cancelled = creemEvent('subscription.scheduled_cancel', creem.subs.get(id)!);
    expect((await deliver(cancelled)).status).toBe(204);
    expect(await plan(c)).toMatchObject({ ends: true, syncs: true });
    const fetched = creem.calls.length;
    // Creem retries the same event: it counted already (fetched again, applied once).
    expect((await deliver(cancelled)).status).toBe(204);
    const events = await sql`select 1 from billing_events where event_id = ${cancelled.id}`;
    expect(events).toHaveLength(1);
    expect(creem.calls.length).toBe(fetched + 1);
    // The first payment's event arrives late: Creem's state now still says cancelled.
    expect((await deliver(creemEvent('subscription.active', { id }))).status).toBe(204);
    expect(await plan(c)).toMatchObject({ ends: true });
  });

  it('refunds and ends a raced second subscription at once', async () => {
    const c = await person();
    const first = await subscribeAtCreem(c);
    // A second checkout paid at the same time.
    const second = await subscribeAtCreem(c);
    expect(creem.refunded).toEqual(new Set([`tran_${second.slice(4)}`]));
    expect(creem.subs.get(second)!.status).toBe('canceled');
    expect(creem.subs.get(first)!.status).toBe('active');
    expect((await subsOf(c.account)).map((s) => [s.external_id, s.status, s.refund_due])).toEqual([
      [first, 'active', false],
      [second, 'canceled', false],
    ]);
  });

  it('tries a failed refund again in the re-check until it went through', async () => {
    const c = await person();
    await subscribeAtCreem(c);
    creem.failing.add('/v1/refunds');
    const second = `sub_${randomUUID().replace(/-/g, '')}`;
    creem.subs.set(second, creemSubscription(second, c.account));
    // Answers 500, so Creem retries: the refund isn't lost.
    expect((await deliver(creemEvent('subscription.paid', creem.subs.get(second)!))).status).toBe(
      500,
    );
    expect((await subsOf(c.account))[1]).toMatchObject({ status: 'canceled', refund_due: true });
    await recheckSubscriptions(sql, providers);
    expect((await subsOf(c.account))[1]!.refund_due).toBe(true);
    creem.failing.clear();
    await recheckSubscriptions(sql, providers);
    expect((await subsOf(c.account))[1]!.refund_due).toBe(false);
    expect(creem.refunded.has(`tran_${second.slice(4)}`)).toBe(true);
    expect(creem.subs.get(second)!.status).toBe('canceled');
  });

  it('ends a subscription with a dispute (chargeback)', async () => {
    const c = await person();
    const id = await subscribeAtCreem(c);
    const dispute = creemEvent('dispute.created', {
      id: 'disp_1',
      object: 'dispute',
      amount: 400,
      currency: 'EUR',
      subscription: creem.subs.get(id),
    });
    expect((await deliver(dispute)).status).toBe(204);
    expect(await plan(c)).toMatchObject({ syncs: false });
  });

  it('ignores events of no subscription and of unknown accounts', async () => {
    expect((await deliver(creemEvent('credits.granted', { id: 'cred_1' }))).status).toBe(204);
    const id = `sub_${randomUUID()}`;
    creem.subs.set(id, creemSubscription(id, 'not-a-uuid'));
    expect((await deliver(creemEvent('subscription.paid', creem.subs.get(id)!))).status).toBe(204);
    creem.subs.set(id, creemSubscription(id, randomUUID()));
    expect((await deliver(creemEvent('subscription.paid', creem.subs.get(id)!))).status).toBe(204);
    expect(await sql`select 1 from subscriptions where external_id = ${id}`).toHaveLength(0);
  });
});

describe('Creem checkout and portal', () => {
  it('names the billing account, never the user, and starts billing when a running trial ends', async () => {
    const c = await person();
    await sql`
      insert into grants (account_id, kind, until)
      values (${c.account}, 'trial', now() + interval '9 days 2 hours')`;
    const res = await c.json('/api/billing/checkout', 'POST', { price: 'year' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: 'https://checkout.creem.io/ch_1' });
    const call = creem.calls.find((x) => x.path === '/v1/checkouts')!;
    expect(call.body).toMatchObject({
      product_id: CREEM_YEAR,
      metadata: { account: c.account },
      success_url: 'http://app.test/billing/return',
      trial_period_days: 10,
    });
    // Paid then: Creem's trial, billed when ours ends.
    const id = `sub_${randomUUID()}`;
    creem.subs.set(id, creemSubscription(id, c.account, { status: 'trialing' }));
    await deliver(creemEvent('subscription.trialing', creem.subs.get(id)!));
    expect(await plan(c)).toMatchObject({ syncs: true, trialUntil: expect.any(String) });
  });

  it('refuses a second checkout and opens the portal of the subscription instead', async () => {
    const c = await person();
    const id = await subscribeAtCreem(c);
    expect((await c.json('/api/billing/checkout', 'POST', { price: 'month' })).status).toBe(409);
    const res = await c.request('/api/billing/portal', { method: 'POST' });
    expect(await res.json()).toEqual({ url: `https://creem.io/portal/cust_${id.slice(4)}` });
    const none = await person();
    expect((await none.request('/api/billing/portal', { method: 'POST' })).status).toBe(404);
  });
});

describe('the re-check', () => {
  it('fetches each subscription again after a day, and ends what the provider ended', async () => {
    const c = await person();
    const id = await subscribeAtCreem(c);
    // A lost webhook: Creem ended it.
    creem.subs.get(id)!.status = 'canceled';
    await recheckSubscriptions(sql, providers);
    // Reported under a day ago: not fetched yet.
    expect(await plan(c)).toMatchObject({ syncs: true });
    await sql`update subscriptions set updated_at = now() - interval '21 hours' where external_id = ${id}`;
    const { checked } = await recheckSubscriptions(sql, providers);
    expect(checked).toBeGreaterThanOrEqual(1);
    expect(await plan(c)).toMatchObject({ syncs: false });
    // Canceled ones aren't fetched any more.
    await sql`update subscriptions set updated_at = now() - interval '21 hours' where external_id = ${id}`;
    const before = creem.calls.length;
    await recheckSubscriptions(sql, providers);
    expect(creem.calls.slice(before).some((x) => x.path === '/v1/subscriptions')).toBe(false);
  });

  it('runs at start and every hour, skipped while another process runs it', async () => {
    const c = await person();
    const id = await subscribeAtCreem(c);
    creem.subs.get(id)!.status = 'canceled';
    const aged = () =>
      sql`update subscriptions set updated_at = now() - interval '21 hours' where external_id = ${id}`;
    const fetches = () =>
      creem.calls.filter((x) => x.path === '/v1/subscriptions' && x.method === 'GET').length;
    await aged();
    // Another process holds it: this one's run does nothing.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let started!: () => void;
    const holding = new Promise<void>((r) => (started = r));
    const other = exclusive(sql, LOCKS.billingRecheck, async () => {
      started();
      await held;
    });
    await holding;
    const before = fetches();
    const stop = startBillingRecheck(sql, providers);
    await new Promise((r) => setTimeout(r, 300));
    expect(fetches()).toBe(before);
    stop();
    release();
    await other;
    const again = startBillingRecheck(sql, providers);
    await expect.poll(async () => (await plan(c))?.syncs, { timeout: 10_000 }).toBe(false);
    again();
  });

  it('empties stored payloads after 90 days', async () => {
    const c = await person();
    const id = await subscribeAtCreem(c);
    await sql`
      update billing_events set received_at = now() - interval '91 days'
      where subscription_id = (select id from subscriptions where external_id = ${id})`;
    await recheckSubscriptions(sql, providers);
    const rows = await sql<{ payload: unknown }[]>`
      select payload from billing_events
      where subscription_id = (select id from subscriptions where external_id = ${id})`;
    expect(rows.map((r) => r.payload)).toEqual([null]);
  });
});

describe('deleting an account', () => {
  it('cancels its subscription at the provider first', async () => {
    const c = await person();
    const id = await subscribeAtCreem(c);
    const res = await deleteAccountOf(c);
    expect(res).toBe(true);
    // No renewal: if the deletion failed after this, the plan would still run to its end.
    expect(creem.subs.get(id)!.status).toBe('scheduled_cancel');
  });

  it("refuses when the provider can't be reached, deleting nothing", async () => {
    const c = await person();
    const id = await subscribeAtCreem(c);
    creem.failing.add(`/v1/subscriptions/${id}/cancel`);
    expect(await deleteAccountOf(c)).toBe('billing_unreachable');
    expect(await sql`select 1 from users where id = ${c.id}`).toHaveLength(1);
    // Without the provider here (the CLI): refused too.
    const { deleteAccount } = await import('../src/accounts');
    expect(await deleteAccount(sql, undefined, c.id)).toBe('billing_unreachable');
  });
});

async function deleteAccountOf(c: { id: string }) {
  const { deleteAccount } = await import('../src/accounts');
  const r = await deleteAccount(sql, undefined, c.id, [], { providers });
  return typeof r === 'string' ? r : true;
}

describe('Google Play purchases (POST /billing/verify)', () => {
  const verify = (c: Client, token: string, product = 'ensydo_sync') =>
    c.json('/api/billing/verify', 'POST', { provider: 'google_play', token, product });

  it('gives the plan at once and acknowledges the purchase, once', async () => {
    const c = await person();
    const me = (await (await c.request('/api/me')).json()) as Me;
    expect(me.billingAccount).toBe(c.account);
    const token = `tok-${randomUUID()}`;
    play.purchases.set(token, playSubscription(c.account, { basePlan: 'yearly' }));
    const res = await verify(c, token);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ plan: { plan: 'year', syncs: true } });
    expect(play.purchases.get(token)!.acknowledgementState).toBe(
      'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
    );
    expect((await verify(c, token)).status).toBe(200);
    expect(play.calls.filter((x) => x.path.endsWith(':acknowledge'))).toHaveLength(1);
  });

  it("refuses a purchase for another account, one another account holds, and one that isn't ours", async () => {
    const a = await person();
    const b = await person();
    const token = `tok-${randomUUID()}`;
    play.purchases.set(token, playSubscription(a.account));
    expect((await verify(b, token)).status).toBe(403);
    expect((await verify(a, token, 'another_product')).status).toBe(400);
    expect((await verify(a, `tok-${randomUUID()}`)).status).toBe(400);
    const foreign = `tok-${randomUUID()}`;
    play.purchases.set(foreign, playSubscription(a.account, { basePlan: 'weekly' }));
    expect((await verify(a, foreign)).status).toBe(400);
    expect((await verify(a, token)).status).toBe(200);
    // Moved to b's account by hand: still a's.
    play.purchases.get(token)!.externalAccountIdentifiers = {
      obfuscatedExternalAccountId: b.account,
    };
    expect(await (await verify(b, token)).json()).toEqual({ error: 'claimed' });
    expect(await plan(b)).toBeNull();
  });

  it('revokes with a full refund a Play purchase made while a Creem plan is billed', async () => {
    const c = await person();
    await subscribeAtCreem(c);
    const token = `tok-${randomUUID()}`;
    play.purchases.set(token, playSubscription(c.account));
    expect(await (await verify(c, token)).json()).toEqual({ error: 'already_subscribed' });
    expect(play.calls.find((x) => x.path.endsWith(':revoke'))?.body).toEqual({
      revocationContext: { fullRefund: {} },
    });
    expect(play.calls.some((x) => x.path.endsWith(':acknowledge'))).toBe(false);
    expect((await subsOf(c.account)).map((s) => [s.provider, s.status, s.refund_due])).toEqual([
      ['creem', 'active', false],
      ['google_play', 'canceled', false],
    ]);
  });

  const inTrial = async (c: { account: string }) =>
    sql`insert into grants (account_id, kind, until)
      values (${c.account}, 'trial', now() + interval '9 days')`;

  it("bills from the trial's end with Play's free-trial offer for the days left (H4wPz55r)", async () => {
    const c = await person();
    await inTrial(c);
    const [grant] = await sql<{ until: Date }[]>`
      select until from grants where account_id = ${c.account} and kind = 'trial'`;
    const until = grant!.until;
    // The app reads the trial's end to pick the offer (trial-9d here).
    expect(await plan(c)).toMatchObject({ trial: true, until: until.toISOString() });
    const token = `tok-${randomUUID()}`;
    const p = playSubscription(c.account, { basePlan: 'yearly' });
    p.lineItems![0]!.offerPhase = { freeTrial: {} };
    p.lineItems![0]!.offerDetails = {
      basePlanId: 'yearly',
      offerId: 'trial-9d',
      offerTags: ['trial-9d'],
    };
    p.lineItems![0]!.expiryTime = until.toISOString();
    play.purchases.set(token, p);
    expect((await verify(c, token)).status).toBe(200);
    // Our trial runs on; the paid time starts at its end.
    const [trial] = await sql<{ until: Date }[]>`
      select until from grants where account_id = ${c.account} and kind = 'trial'`;
    expect(trial!.until.getTime()).toBe(until.getTime());
    expect(await plan(c)).toMatchObject({
      plan: 'year',
      syncs: true,
      store: 'google_play',
      trialUntil: until.toISOString(),
    });
    expect(play.purchases.get(token)!.acknowledgementState).toBe(
      'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
    );
    // Our trial's end: Play's first payment, the plain subscription.
    await sql`update grants set until = now() - interval '1 minute' where account_id = ${c.account}`;
    p.lineItems![0]!.offerPhase = { basePrice: {} };
    p.lineItems![0]!.expiryTime = new Date(Date.now() + 365 * 86_400_000).toISOString();
    await push(
      playPush({ subscriptionNotification: { notificationType: 2, purchaseToken: token } }),
    );
    const after = await plan(c);
    expect(after).toMatchObject({ plan: 'year', syncs: true, status: 'active' });
    expect(after?.trialUntil).toBeUndefined();
  });

  it('ends a running trial when Play sells the base plan at once (its own trial check)', async () => {
    const c = await person();
    await inTrial(c);
    const token = `tok-${randomUUID()}`;
    const p = playSubscription(c.account);
    p.lineItems![0]!.offerPhase = { basePrice: {} };
    play.purchases.set(token, p);
    expect((await verify(c, token)).status).toBe(200);
    const [trial] = await sql<{ until: Date }[]>`
      select until from grants where account_id = ${c.account} and kind = 'trial'`;
    expect(trial!.until.getTime()).toBeLessThanOrEqual(Date.now());
    const now = await plan(c);
    expect(now).toMatchObject({ plan: 'month', syncs: true, store: 'google_play' });
    expect(now?.trialUntil).toBeUndefined();
  });
});

describe('Google Play notifications (Pub/Sub push)', () => {
  it("refuses a push without Google's OIDC token of our push account", async () => {
    const c = await person();
    const token = `tok-${randomUUID()}`;
    play.purchases.set(token, playSubscription(c.account));
    const body = playPush({
      subscriptionNotification: { notificationType: 4, purchaseToken: token },
    });
    expect((await push(body, '')).status).toBe(401);
    expect((await push(body, oidcToken({}, stranger.privateKey))).status).toBe(401);
    expect((await push(body, oidcToken({ aud: 'https://evil.test' }))).status).toBe(401);
    expect((await push(body, oidcToken({ email: 'someone@evil.test' }))).status).toBe(401);
    expect((await push(body, oidcToken({ email_verified: false }))).status).toBe(401);
    expect((await push(body, oidcToken({ iss: 'https://evil.test' }))).status).toBe(401);
    expect((await push(body, oidcToken({ exp: Math.floor(Date.now() / 1000) - 600 }))).status).toBe(
      401,
    );
    expect(play.calls).toEqual([]);
    expect((await push(body)).status).toBe(204);
    expect(await plan(c)).toMatchObject({ syncs: true });
  });

  it('counts a repeated notification once and fetches the state for an out-of-order one', async () => {
    const c = await person();
    const token = `tok-${randomUUID()}`;
    play.purchases.set(token, playSubscription(c.account));
    const bought = playPush({
      subscriptionNotification: { notificationType: 4, purchaseToken: token },
    });
    expect((await push(bought)).status).toBe(204);
    expect((await push(bought)).status).toBe(204);
    expect(
      await sql`select 1 from billing_events where event_id = ${bought.message.messageId}`,
    ).toHaveLength(1);
    // Cancelled in Play (runs to the period's end); the CANCELED notice arrives before a late
    // RENEWED one: both fetch Play's state, which says cancelled.
    play.purchases.set(
      token,
      playSubscription(c.account, {
        renews: false,
        subscriptionState: 'SUBSCRIPTION_STATE_CANCELED',
      }),
    );
    await push(
      playPush({ subscriptionNotification: { notificationType: 3, purchaseToken: token } }),
    );
    await push(
      playPush({ subscriptionNotification: { notificationType: 2, purchaseToken: token } }),
    );
    expect(await plan(c)).toMatchObject({ ends: true, syncs: true });
    // Payment failed: Google retries in its grace period.
    play.purchases.get(token)!.subscriptionState = 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD';
    await push(
      playPush({ subscriptionNotification: { notificationType: 6, purchaseToken: token } }),
    );
    expect(await plan(c)).toMatchObject({ status: 'past_due', syncs: true });
    play.purchases.get(token)!.subscriptionState = 'SUBSCRIPTION_STATE_ON_HOLD';
    await push(
      playPush({ subscriptionNotification: { notificationType: 5, purchaseToken: token } }),
    );
    expect(await plan(c)).toMatchObject({ syncs: false });
  });

  it('keeps one subscription across an upgrade (a new token linked to the old one)', async () => {
    const c = await person();
    const old = `tok-${randomUUID()}`;
    play.purchases.set(old, playSubscription(c.account));
    await push(playPush({ subscriptionNotification: { notificationType: 4, purchaseToken: old } }));
    const upgraded = `tok-${randomUUID()}`;
    play.purchases.set(
      upgraded,
      playSubscription(c.account, { basePlan: 'yearly', linkedPurchaseToken: old }),
    );
    play.purchases.get(old)!.subscriptionState = 'SUBSCRIPTION_STATE_EXPIRED';
    await push(
      playPush({ subscriptionNotification: { notificationType: 4, purchaseToken: upgraded } }),
    );
    expect((await subsOf(c.account)).map((s) => [s.external_id, s.status])).toEqual([
      [upgraded, 'active'],
    ]);
    expect(await plan(c)).toMatchObject({ plan: 'year', syncs: true });
    // The old token's EXPIRED notice afterwards changes nothing that counts.
    await push(
      playPush({ subscriptionNotification: { notificationType: 13, purchaseToken: old } }),
    );
    expect(await plan(c)).toMatchObject({ plan: 'year', syncs: true });
    expect(play.purchases.get(upgraded)!.acknowledgementState).toBe(
      'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
    );
  });

  it('ends a voided purchase (a refund or a chargeback)', async () => {
    const c = await person();
    const token = `tok-${randomUUID()}`;
    play.purchases.set(token, playSubscription(c.account));
    await push(
      playPush({ subscriptionNotification: { notificationType: 4, purchaseToken: token } }),
    );
    expect(await plan(c)).toMatchObject({ syncs: true });
    const res = await push(
      playPush({
        voidedPurchaseNotification: { purchaseToken: token, orderId: 'GPA.1', productType: 1 },
      }),
    );
    expect(res.status).toBe(204);
    expect(await plan(c)).toMatchObject({ syncs: false });
  });

  it("doesn't acknowledge a purchase of no account of ours (Google refunds it)", async () => {
    const token = `tok-${randomUUID()}`;
    play.purchases.set(token, playSubscription(undefined));
    expect(
      (
        await push(
          playPush({ subscriptionNotification: { notificationType: 4, purchaseToken: token } }),
        )
      ).status,
    ).toBe(204);
    expect(play.calls.some((x) => x.path.endsWith(':acknowledge'))).toBe(false);
    // Another app's notice, a test notice: nothing to do.
    expect(
      (
        await push(
          playPush({
            packageName: 'com.other',
            subscriptionNotification: { notificationType: 4, purchaseToken: token },
          }),
        )
      ).status,
    ).toBe(204);
    expect((await push(playPush({ testNotification: { version: '1.0' } }))).status).toBe(204);
  });
});

describe('review cases', () => {
  const verify = (c: Client, token: string) =>
    c.json('/api/billing/verify', 'POST', {
      provider: 'google_play',
      token,
      product: 'ensydo_sync',
    });
  const bought = (token: string, type = 4) =>
    push(playPush({ subscriptionNotification: { notificationType: type, purchaseToken: token } }));
  const age = () => sql`update subscriptions set updated_at = now() - interval '21 hours'`;

  it('refunds a pending duplicate when its account is deleted', async () => {
    const c = await person();
    await subscribeAtCreem(c);
    creem.failing.add('/v1/refunds');
    const second = `sub_${randomUUID().replace(/-/g, '')}`;
    creem.subs.set(second, creemSubscription(second, c.account));
    await deliver(creemEvent('subscription.paid', creem.subs.get(second)!));
    creem.failing.clear();
    expect(await deleteAccountOf(c)).toBe(true);
    expect(creem.refunded.has(`tran_${second.slice(4)}`)).toBe(true);
    expect(creem.subs.get(second)!.status).toBe('canceled');
  });

  it('keeps a disputed or voided subscription ended, whatever the re-check fetches later', async () => {
    const c = await person();
    const id = await subscribeAtCreem(c);
    await deliver(creemEvent('dispute.created', { id: 'disp_2', subscription: { id } }));
    // Creem keeps it billing during a dispute; we stopped it (to its period's end).
    creem.subs.get(id)!.status = 'active';
    await age();
    await recheckSubscriptions(sql, providers);
    expect(await plan(c)).toMatchObject({ syncs: false });

    const p = await person();
    const token = `tok-${randomUUID()}`;
    play.purchases.set(token, playSubscription(p.account));
    await bought(token);
    // One renewal refunded: Play still says ACTIVE.
    await push(playPush({ voidedPurchaseNotification: { purchaseToken: token, productType: 1 } }));
    play.purchases.get(token)!.subscriptionState = 'SUBSCRIPTION_STATE_ACTIVE';
    await age();
    await recheckSubscriptions(sql, providers);
    await bought(token, 2);
    expect(await plan(p)).toMatchObject({ syncs: false });
  });

  it("doesn't acknowledge a purchase that isn't paid yet", async () => {
    const c = await person();
    const token = `tok-${randomUUID()}`;
    play.purchases.set(
      token,
      playSubscription(c.account, { subscriptionState: 'SUBSCRIPTION_STATE_PENDING' }),
    );
    expect((await bought(token)).status).toBe(204);
    expect(play.calls.some((x) => x.path.endsWith(':acknowledge'))).toBe(false);
    expect(await plan(c)).toMatchObject({ syncs: false });
    // Paid: it counts, and is acknowledged then.
    play.purchases.get(token)!.subscriptionState = 'SUBSCRIPTION_STATE_ACTIVE';
    await bought(token, 1);
    expect(await plan(c)).toMatchObject({ syncs: true });
    expect(play.purchases.get(token)!.acknowledgementState).toBe(
      'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
    );
  });

  it('never refunds the old purchase of an upgrade that Play still reports as live', async () => {
    const c = await person();
    const old = `tok-${randomUUID()}`;
    play.purchases.set(old, playSubscription(c.account));
    await bought(old);
    const upgraded = `tok-${randomUUID()}`;
    play.purchases.set(
      upgraded,
      playSubscription(c.account, { basePlan: 'yearly', linkedPurchaseToken: old }),
    );
    await bought(upgraded, 4);
    // The old token's late notice, still ACTIVE at Play for a moment.
    await bought(old, 2);
    expect(play.calls.some((x) => x.path.endsWith(':revoke'))).toBe(false);
    expect((await subsOf(c.account)).map((s) => [s.external_id, s.status, s.refund_due])).toEqual([
      [upgraded, 'active', false],
    ]);
  });

  it("refuses a purchase that continues another account's subscription, on every path", async () => {
    const a = await person();
    const b = await person();
    const old = `tok-${randomUUID()}`;
    play.purchases.set(old, playSubscription(a.account));
    await bought(old);
    const next = `tok-${randomUUID()}`;
    play.purchases.set(next, playSubscription(b.account, { linkedPurchaseToken: old }));
    expect(await (await verify(b, next)).json()).toEqual({ error: 'claimed' });
    expect((await bought(next)).status).toBe(204);
    expect(await plan(b)).toBeNull();
    expect(play.purchases.get(next)!.acknowledgementState).toBe('ACKNOWLEDGEMENT_STATE_PENDING');
  });

  it('takes the account of the subscription a resubscribe without one continues', async () => {
    const c = await person();
    const old = `tok-${randomUUID()}`;
    play.purchases.set(old, playSubscription(c.account, { renews: false }));
    await bought(old);
    const again = `tok-${randomUUID()}`;
    play.purchases.set(again, playSubscription(undefined, { linkedPurchaseToken: old }));
    expect((await verify(c, again)).status).toBe(200);
    expect((await subsOf(c.account)).map((s) => s.external_id)).toEqual([again]);
    expect(play.purchases.get(again)!.acknowledgementState).toBe(
      'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
    );
  });

  it("doesn't end anything when Play answers for a wrong package", async () => {
    const c = await person();
    const token = `tok-${randomUUID()}`;
    play.purchases.set(token, playSubscription(c.account));
    await bought(token);
    play.noApp = true;
    await age();
    const { failed } = await recheckSubscriptions(sql, providers);
    expect(failed).toBeGreaterThanOrEqual(1);
    expect(await plan(c)).toMatchObject({ syncs: true });
  });

  it("answers 500 for a product the config doesn't know, so the provider sends it again", async () => {
    const c = await person();
    const id = `sub_${randomUUID()}`;
    creem.subs.set(id, creemSubscription(id, c.account, { product: { id: 'prod_unknown' } }));
    expect((await deliver(creemEvent('subscription.paid', { id }))).status).toBe(500);
    expect((await deliver({ eventType: 'subscription.paid' })).status).toBe(400);
  });
});

describe('provider config', () => {
  const env = (extra: Record<string, string>) => ({
    ENSYDO_APP_URL: 'https://ensydo.test',
    DATABASE_URL: 'postgres://x/y',
    ENSYDO_DATA_KEY: TEST_DATA_KEY,
    ...extra,
  });
  const key = JSON.stringify({
    project_id: 'example-project',
    client_email: 'play@example-project.iam.gserviceaccount.com',
    private_key: 'pem',
  });

  it('turns a provider on only with its keys', () => {
    expect(() => loadConfig(env({ ENSYDO_BILLING: 'creem' }))).toThrow(ConfigError);
    const on = loadConfig(
      env({
        ENSYDO_BILLING: 'creem',
        ENSYDO_CREEM_API_KEY: 'creem_test_abc',
        ENSYDO_CREEM_WEBHOOK_SECRET: 'whsec',
        ENSYDO_CREEM_PRODUCTS: `month:${CREEM_MONTH},year:${CREEM_YEAR}`,
      }),
    ).billing!;
    expect(on.provider).toBe('creem');
    expect(on.creem).toMatchObject({ products: { month: CREEM_MONTH, year: CREEM_YEAR } });
    expect(on.creem!.apiBase.href).toBe('https://test-api.creem.io/');
    expect(on.play).toBeUndefined();
    expect(
      loadConfig(
        env({
          ENSYDO_BILLING: 'creem',
          ENSYDO_CREEM_API_KEY: 'creem_live',
          ENSYDO_CREEM_WEBHOOK_SECRET: 'whsec',
          ENSYDO_CREEM_PRODUCTS: `month:${CREEM_MONTH},year:${CREEM_YEAR}`,
        }),
      ).billing!.creem!.apiBase.href,
    ).toBe('https://api.creem.io/');
    // A price without its product would fail at checkout: refused at start.
    expect(() =>
      loadConfig(
        env({
          ENSYDO_BILLING: 'creem',
          ENSYDO_CREEM_API_KEY: 'creem_live',
          ENSYDO_CREEM_WEBHOOK_SECRET: 'whsec',
          ENSYDO_CREEM_PRODUCTS: `month:${CREEM_MONTH}`,
        }),
      ),
    ).toThrow(/no product for the price year/);
    expect(() =>
      loadConfig(env({ ENSYDO_BILLING: 'sandbox', ENSYDO_PLAY_SERVICE_ACCOUNT: key })),
    ).toThrow(ConfigError);
    const store = loadConfig(
      env({
        ENSYDO_BILLING: 'sandbox',
        ENSYDO_PLAY_SERVICE_ACCOUNT: key,
        ENSYDO_PLAY_PACKAGE: PLAY_PACKAGE,
        ENSYDO_PLAY_PRODUCTS: 'month:ensydo_sync:monthly,year:ensydo_sync:yearly',
        ENSYDO_PLAY_PUSH_SERVICE_ACCOUNT: PUSH_ACCOUNT,
      }),
    ).billing!;
    expect(store.play).toMatchObject({
      packageName: PLAY_PACKAGE,
      products: { year: { product: 'ensydo_sync', plan: 'yearly' } },
      push: { audience: 'https://ensydo.test/api/billing/google', serviceAccount: PUSH_ACCOUNT },
    });
    expect(() =>
      loadConfig(
        env({
          ENSYDO_BILLING: 'sandbox',
          ENSYDO_PLAY_SERVICE_ACCOUNT: key,
          ENSYDO_PLAY_PACKAGE: PLAY_PACKAGE,
          ENSYDO_PLAY_PRODUCTS: 'month:ensydo_sync',
          ENSYDO_PLAY_PUSH_SERVICE_ACCOUNT: PUSH_ACCOUNT,
        }),
      ),
    ).toThrow(ConfigError);
  });

  it('tells the app what to buy in Play', async () => {
    const info = (await (await new Client(app).request('/api/instance')).json()) as InstanceInfo;
    expect(info.billing?.stores?.google_play?.month).toEqual({
      product: 'ensydo_sync',
      plan: 'monthly',
    });
  });

  it('answers 404 for providers that are off', async () => {
    const off = createApp({
      config: {
        ...testConfig,
        billing: { ...billing, provider: 'sandbox', creem: undefined, play: undefined },
      },
      sql,
    });
    expect(
      (await new Client(off).request('/api/billing/creem', { method: 'POST', body: '{}' })).status,
    ).toBe(404);
    expect(
      (await new Client(off).request('/api/billing/google', { method: 'POST', body: '{}' })).status,
    ).toBe(404);
  });
});
