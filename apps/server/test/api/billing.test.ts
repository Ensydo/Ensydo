/**
 * Paid sync (black box), on the billing servers of the stack: the sandbox provider's checkout,
 * portal and webhook-like events (API_BILLING_URL), Creem's signed webhooks (API_CREEM_URL) and
 * the trial; and on the plain server (API_BASE_URL), no billing at all. From the in-process
 * billing.test.ts and trial.test.ts; what needs the clock or the database (ending a period, an
 * admin's free plan) stays there.
 */
import { createHmac, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { BILLING_URL, Client, CREEM_SECRET, CREEM_URL } from './client';
import { addMember, rec, user as newUser } from './spaces';

interface Plan {
  plan: string;
  status: string;
  syncs: boolean;
  given: boolean;
  until?: string | null;
  ends?: boolean;
}

const user = () => newUser({ base: BILLING_URL });
const me = async (c: Client) => c.get<{ plan?: Plan | null }>('/api/me');

async function push(c: Client, records: unknown[]) {
  const res = await c.json('/api/sync/push', 'POST', { records });
  expect(res.status).toBe(200);
  return (await res.json()) as { accepted: { id: string }[]; paused?: string[] };
}

/** The account's reference, from its portal link (the sandbox's page has it in its hash) */
async function refOf(c: Client) {
  const res = await c.json('/api/billing/portal', 'POST', {});
  const { url } = (await res.json()) as { url: string };
  return new URLSearchParams(new URL(url).hash.slice(1)).get('ref')!;
}

/** The sandbox checkout's buttons, through the reference in its link (no session there) */
async function pay(c: Client, kind: 'paid' | 'failed' | 'cancelled', price?: 'month' | 'year') {
  const ref = await refOf(c);
  return new Client(BILLING_URL).json('/api/billing/sandbox', 'POST', { ref, kind, price });
}

describe.skipIf(!BILLING_URL)('paid sync (the sandbox provider)', () => {
  it('says what it offers in /api/instance and the plan in /api/me', async () => {
    const info = await new Client(BILLING_URL).get<{ billing: unknown; donate: unknown }>(
      '/api/instance',
    );
    expect(info.billing).toMatchObject({ sandbox: true, prices: expect.any(Array) });
    expect(info.donate).toBeNull();
    const ann = await user();
    expect((await me(ann)).plan).toBeNull();
  });

  it('keeps records of lists without a plan on the device, and takes them once paid', async () => {
    const ann = await user();
    const list = randomUUID();
    const first = await push(ann, [rec(list, list)]);
    expect(first.accepted).toEqual([]);
    expect(first.paused).toEqual([list]);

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
    const res = await push(ann, [rec(ann.id, randomUUID(), 'key', 0, 'master')]);
    expect(res.accepted).toHaveLength(1);
  });

  it("counts a shared list for its owner: a member's own plan doesn't matter there", async () => {
    const [ann, bob] = [await user(), await user()];
    await pay(ann, 'paid', 'month');
    const list = randomUUID();
    await push(ann, [rec(list, list)]);
    await addMember(ann, bob, list);
    // Bob has no plan: Ann's list syncs, his own doesn't, in the same push.
    const own = randomUUID();
    const res = await push(bob, [rec(list, randomUUID()), rec(own, own)]);
    expect(res.accepted).toHaveLength(1);
    expect(res.paused).toEqual([own]);
  });

  it('cancelling keeps syncing to the end of the paid period; paying again renews it', async () => {
    const ann = await user();
    await pay(ann, 'paid', 'year');
    expect((await pay(ann, 'cancelled')).status).toBe(204);
    const plan = (await me(ann)).plan!;
    expect(plan).toMatchObject({ plan: 'year', status: 'active', syncs: true, ends: true });
    const list = randomUUID();
    expect((await push(ann, [rec(list, list)])).accepted).toHaveLength(1);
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

  it('hands out checkout and portal links, and its page shows the plan without a session', async () => {
    const ann = await user();
    const ref = await refOf(ann);
    expect(ref.startsWith(`${ann.id}.`)).toBe(true);
    const res = await ann.json('/api/billing/checkout', 'POST', { price: 'year' });
    expect(await res.json()).toEqual({
      url: `${BILLING_URL}/billing/sandbox#ref=${encodeURIComponent(ref)}&price=year`,
    });
    // The checkout itself pays nothing: the sandbox's page does.
    expect((await me(ann)).plan).toBeNull();
    const page = await new Client(BILLING_URL).json('/api/billing/sandbox/plan', 'POST', { ref });
    expect(await page.json()).toMatchObject({ plan: null, prices: expect.any(Array) });
    expect(
      (await new Client(BILLING_URL).json('/api/billing/checkout', 'POST', { price: 'year' }))
        .status,
    ).toBe(401);
    expect((await ann.json('/api/billing/checkout', 'POST', { price: 'week' })).status).toBe(400);
  });

  it('refuses a checkout while subscribed, also after cancelling', async () => {
    const ann = await user();
    const checkout = () => ann.json('/api/billing/checkout', 'POST', { price: 'year' });
    await pay(ann, 'paid', 'month');
    const res = await checkout();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'already_subscribed' });
    await pay(ann, 'cancelled');
    expect((await checkout()).status).toBe(409);
  });

  it("refuses a forged reference: nobody pays for someone else's plan by guessing", async () => {
    const ann = await user();
    const forged = `${ann.id}.${'A'.repeat(43)}`;
    const res = await new Client(BILLING_URL).json('/api/billing/sandbox', 'POST', {
      ref: forged,
      kind: 'paid',
      price: 'year',
    });
    expect(res.status).toBe(400);
    expect((await me(ann)).plan).toBeNull();
  });

  it('starts the free trial once per person, and sync with it', async () => {
    const ann = await user();
    const res = await ann.json('/api/billing/trial', 'POST', {});
    expect(res.status).toBe(200);
    const started = (await res.json()) as { started: boolean; plan: Plan };
    expect(started).toMatchObject({ started: true, plan: { syncs: true } });
    const list = randomUUID();
    expect((await push(ann, [rec(list, list)])).accepted).toHaveLength(1);
    const again = (await (await ann.json('/api/billing/trial', 'POST', {})).json()) as {
      started: boolean;
      reason?: string;
    };
    expect(again.started).toBe(false);
    expect(again.reason).toEqual(expect.any(String));
  });
});

describe('a server without billing', () => {
  it('syncs everything, has no plans and no checkout', async () => {
    const ann = await newUser();
    const list = randomUUID();
    expect((await push(ann, [rec(list, list)])).accepted).toHaveLength(1);
    expect((await me(ann)).plan).toBeUndefined();
    for (const [path, body] of [
      ['/api/billing/checkout', { price: 'year' }],
      ['/api/billing/portal', {}],
      ['/api/billing/trial', {}],
    ] as const)
      expect((await ann.json(path, 'POST', body)).status).toBe(404);
    expect(
      (await ann.json('/api/billing/sandbox', 'POST', { ref: `${ann.id}.x`, kind: 'paid' })).status,
    ).toBeGreaterThanOrEqual(400);
    expect((await new Client().json('/api/billing/creem', 'POST', { id: 'x' })).status).toBe(404);
    expect((await new Client().json('/api/billing/google', 'POST', {})).status).toBe(404);
  });
});

describe.skipIf(!CREEM_URL)("Creem's webhooks", () => {
  const sign = (body: string, secret = CREEM_SECRET) =>
    createHmac('sha256', secret).update(body).digest('hex');
  const send = (body: string, signature?: string) =>
    new Client(CREEM_URL).request('/api/billing/creem', {
      method: 'POST',
      body,
      headers: {
        'content-type': 'application/json',
        ...(signature === undefined ? {} : { 'creem-signature': signature }),
      },
    });

  it('takes only events signed with the webhook secret', async () => {
    const body = JSON.stringify({ id: `evt_${randomUUID()}`, eventType: 'checkout.completed' });
    expect((await send(body)).status).toBe(401);
    expect((await send(body, sign(body, 'another-secret'))).status).toBe(401);
    expect((await send(body, sign(`${body} `))).status).toBe(401);
    expect(await (await send(body, 'nothex')).json()).toEqual({ error: 'invalid_signature' });
  });

  it('answers a signed event about no subscription with 204, and a malformed one with 400', async () => {
    // Nothing to look up (no subscription in it): acknowledged, so Creem doesn't retry.
    const none = JSON.stringify({
      id: `evt_${randomUUID()}`,
      eventType: 'refund.created',
      object: {},
    });
    expect((await send(none, sign(none))).status).toBe(204);
    for (const bad of ['not json', JSON.stringify({ eventType: 'x' })])
      expect((await send(bad, sign(bad))).status).toBe(400);
  });

  it('has no sandbox', async () => {
    const ann = await newUser({ base: CREEM_URL });
    expect(
      (
        await new Client(CREEM_URL).json('/api/billing/sandbox', 'POST', {
          ref: `${ann.id}.x`,
          kind: 'paid',
        })
      ).status,
    ).toBe(404);
  });
});
