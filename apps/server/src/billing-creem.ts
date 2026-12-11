import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SubscriptionStatus } from './billing';
import type { BillingProvider, ProviderSubscription } from './billing-providers';
import type { CreemConfig } from './config';

/**
 * Creem (creem.io), the web's merchant of record (ZhqzuGDK). Plain `fetch` against its REST API
 * (docs.creem.io): its SDK pulls in 29 MB, too much for a 256 MB container.
 *
 * - Checkout: the billing account's ID goes in the checkout's `metadata.account`, which Creem
 *   copies to the subscription for good. Paid during our free trial: Creem's own trial for the days
 *   left (`trial_period_days`), so billing starts when ours ends (`trialing`).
 * - Webhooks: signed (`creem-signature`, HMAC-SHA256 of the body, hex); only taken as "look
 *   again": the subscription is fetched from the API before it's applied.
 * - Cancelling (the portal): at the period's end (`scheduled_cancel`). Upgrades: Creem's
 *   `proration-charge-immediately`, set in the portal.
 */

/** Creem's subscription statuses (SubscriptionStatus in its API). */
type CreemStatus =
  'active' | 'canceled' | 'unpaid' | 'paused' | 'trialing' | 'scheduled_cancel' | 'past_due';

/** The parts of Creem's SubscriptionEntity this reads. */
export interface CreemSubscription {
  id: string;
  status: CreemStatus;
  product: string | { id: string; [k: string]: unknown };
  customer: string | { id: string; [k: string]: unknown };
  current_period_end_date?: string | null;
  canceled_at?: string | null;
  last_transaction_id?: string | null;
  metadata?: Record<string, unknown> | null;
}

/** A webhook (its envelope). */
export interface CreemEvent {
  id: string;
  eventType: string;
  created_at: number;
  object: Record<string, unknown>;
}

const idOf = (x: unknown): string | undefined =>
  typeof x === 'string'
    ? x
    : typeof (x as { id?: unknown })?.id === 'string'
      ? (x as { id: string }).id
      : undefined;

/** Whether `signature` (the `creem-signature` header) signs `body` with the webhook secret. */
export function creemSigned(secret: string, body: string, signature: string | undefined): boolean {
  if (!signature) return false;
  const want = Buffer.from(createHmac('sha256', secret).update(body).digest('hex'));
  const got = Buffer.from(signature.trim().toLowerCase());
  return want.length === got.length && timingSafeEqual(want, got);
}

/**
 * The subscription a webhook is about: the object itself (subscription.*), or the one a
 * checkout, refund or dispute names. Undefined: nothing of ours (credits, one-time payments).
 */
export function creemEventSubscription(event: CreemEvent): string | undefined {
  if (typeof event.eventType !== 'string' || !event.object || typeof event.object !== 'object')
    return undefined;
  if (event.eventType.startsWith('subscription.')) return idOf(event.object);
  if (['checkout.completed', 'refund.created', 'dispute.created'].includes(event.eventType))
    return idOf(event.object.subscription);
  return undefined;
}

export class CreemError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export class CreemProvider implements BillingProvider {
  readonly id = 'creem';

  constructor(
    readonly config: CreemConfig,
    private readonly http: typeof fetch = fetch,
  ) {}

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const res = await this.http(new URL(path, this.config.apiBase), {
      method,
      headers: {
        'x-api-key': this.config.apiKey,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok)
      throw new CreemError(
        res.status,
        `creem ${method} ${path}: ${res.status} ${await res.text()}`,
      );
    return (await res.json()) as T;
  }

  /** Our price for one of Creem's products */
  priceOf(product: string): string | undefined {
    return Object.entries(this.config.products).find(([, p]) => p === product)?.[0];
  }

  /**
   * A checkout for a billing account. `trialDays`: what's left of a running free trial (Creem's
   * trial then, billed when ours ends).
   */
  async checkout(opts: {
    accountId: string;
    price: string;
    email?: string | null;
    successUrl: string;
    trialDays?: number;
  }): Promise<string> {
    const product = this.config.products[opts.price];
    if (!product) throw new CreemError(400, `no Creem product for ${opts.price}`);
    const made = await this.call<{ checkout_url: string }>('POST', '/v1/checkouts', {
      product_id: product,
      request_id: opts.accountId,
      success_url: opts.successUrl,
      metadata: { account: opts.accountId },
      ...(opts.email ? { customer: { email: opts.email } } : {}),
      ...(opts.trialDays ? { trial_period_days: opts.trialDays } : {}),
    });
    return made.checkout_url;
  }

  /** Creem's customer portal: cancel, change plan, payment method, invoices. */
  async portal(customerId: string): Promise<string> {
    const made = await this.call<{ customer_portal_link: string }>(
      'POST',
      '/v1/customers/billing',
      {
        customer_id: customerId,
      },
    );
    return made.customer_portal_link;
  }

  async fetchSubscription(id: string): Promise<CreemSubscription | 'gone'> {
    try {
      return await this.call<CreemSubscription>(
        'GET',
        `/v1/subscriptions?subscription_id=${encodeURIComponent(id)}`,
      );
    } catch (err) {
      if (err instanceof CreemError && err.status === 404) return 'gone';
      throw err;
    }
  }

  async current(id: string): Promise<ProviderSubscription | 'gone'> {
    const at = new Date();
    const s = await this.fetchSubscription(id);
    if (s === 'gone') return s;
    return creemState(s, at, (p) => this.priceOf(p));
  }

  /** Refunds the last payment, then ends it at once (paying twice must be impossible). */
  async refund(id: string): Promise<void> {
    const s = await this.fetchSubscription(id);
    if (s === 'gone') return;
    if (s.last_transaction_id) {
      const t = await this.call<{ status?: string }>(
        'GET',
        `/v1/transactions?transaction_id=${encodeURIComponent(s.last_transaction_id)}`,
      );
      if (t.status !== 'refunded')
        await this.call('POST', '/v1/refunds', { transaction_id: s.last_transaction_id });
    }
    if (s.status !== 'canceled')
      await this.call('POST', `/v1/subscriptions/${encodeURIComponent(id)}/cancel`, {
        mode: 'immediate',
      });
  }

  /**
   * No further payments: it runs out at the period's end (so a deletion that fails after this
   * only stops the renewal).
   */
  async cancel(id: string): Promise<void> {
    const s = await this.fetchSubscription(id);
    if (s === 'gone' || s.status === 'canceled' || s.status === 'scheduled_cancel') return;
    await this.call('POST', `/v1/subscriptions/${encodeURIComponent(id)}/cancel`, {
      mode: 'scheduled',
    });
  }
}

/** Creem's statuses as ours: a cancelled one runs to its period's end; unpaid is retried. */
const CREEM_STATUS: Record<CreemStatus, SubscriptionStatus> = {
  active: 'active',
  trialing: 'trialing',
  scheduled_cancel: 'active',
  past_due: 'past_due',
  unpaid: 'past_due',
  paused: 'paused',
  canceled: 'canceled',
};

/** Creem's subscription as ours. */
export function creemState(
  s: CreemSubscription,
  at: Date,
  priceOf: (product: string) => string | undefined,
): ProviderSubscription {
  const product = idOf(s.product) ?? '';
  const status = CREEM_STATUS[s.status] as SubscriptionStatus | undefined;
  if (!status) throw new CreemError(0, `creem: unknown status ${String(s.status)}`);
  const account = s.metadata?.account;
  return {
    externalId: s.id,
    accountId: typeof account === 'string' ? account : undefined,
    customerId: idOf(s.customer) ?? null,
    product,
    priceId: priceOf(product),
    status,
    periodEnd: s.current_period_end_date ? new Date(s.current_period_end_date) : null,
    cancelAtPeriodEnd: s.status === 'scheduled_cancel',
    at,
    raw: s,
  };
}
