import { GoogleAuth, OAuth2Client } from 'google-auth-library';
import type { Applied, SubscriptionStatus } from './billing';
import type { BillingProvider, ProviderSubscription } from './billing-providers';
import type { PlayConfig } from './config';

/**
 * Google Play Billing (FnsvgkW0): purchases in the Play build. Plain `fetch` against the Play
 * Developer API (`purchases.subscriptionsv2`), signed in with a service account through
 * `google-auth-library` (already here for FCM; not the 246 MB `googleapis`).
 *
 * - The app buys with the billing account's UUID as `obfuscatedExternalAccountId` and hands the
 *   purchase token to POST /billing/verify, so the plan shows at once.
 * - Real-time developer notifications come as Pub/Sub pushes to /billing/google, signed with an
 *   OIDC token of the push subscription's service account; they only say "look again".
 * - A new purchase is acknowledged once stored (else Google refunds it after 3 days); one that
 *   must not count (`duplicate`, or no account of ours) isn't, and a duplicate is revoked with a
 *   full refund at once.
 * - An upgrade or a resubscribe is a new purchase token whose `linkedPurchaseToken` is the old one:
 *   the same subscription row.
 * - Bought during our free trial: the app buys a free-trial offer for the days left (`trial-<n>d`,
 *   H4wPz55r), so Play bills when our trial ends: `trialing`, as a web
 *   payment during the trial. Play may sell the base plan at once anyway (its own check for
 *   repeated trials): then it's `active` and our trial ends now (`endsTrial`).
 */

const API = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications/';
const SCOPE = 'https://www.googleapis.com/auth/androidpublisher';

/** The parts of SubscriptionPurchaseV2 this reads. */
export interface PlaySubscription {
  subscriptionState: string;
  acknowledgementState?: string;
  linkedPurchaseToken?: string;
  testPurchase?: object;
  externalAccountIdentifiers?: { obfuscatedExternalAccountId?: string };
  lineItems?: {
    productId: string;
    expiryTime?: string;
    autoRenewingPlan?: { autoRenewEnabled?: boolean };
    offerDetails?: {
      basePlanId?: string;
      offerId?: string;
      offerTags?: string[];
      [k: string]: unknown;
    };
    /** At most one is set: which phase the item is in now */
    offerPhase?: { freeTrial?: object; introductoryPrice?: object; basePrice?: object };
    [k: string]: unknown;
  }[];
}

/** A real-time developer notification (DeveloperNotification). */
export interface PlayNotification {
  version?: string;
  packageName: string;
  eventTimeMillis?: string;
  subscriptionNotification?: { notificationType: number; purchaseToken: string };
  voidedPurchaseNotification?: { purchaseToken: string; orderId?: string; productType: number };
  testNotification?: object;
}

/** subscriptionNotification.notificationType, for the event's kind. */
const NOTIFICATIONS: Record<number, string> = {
  1: 'recovered',
  2: 'renewed',
  3: 'canceled',
  4: 'purchased',
  5: 'on_hold',
  6: 'in_grace_period',
  7: 'restarted',
  9: 'deferred',
  10: 'paused',
  11: 'pause_schedule_changed',
  12: 'revoked',
  13: 'expired',
  17: 'items_changed',
  18: 'cancellation_scheduled',
  19: 'price_change_updated',
  20: 'pending_purchase_canceled',
};
export const notificationKind = (type: number) => `play.${NOTIFICATIONS[type] ?? type}`;

/** States of a paid purchase, which is acknowledged. */
const ACKNOWLEDGED_STATES = [
  'SUBSCRIPTION_STATE_ACTIVE',
  'SUBSCRIPTION_STATE_IN_GRACE_PERIOD',
  'SUBSCRIPTION_STATE_CANCELED',
];

export class PlayError extends Error {
  constructor(
    readonly status: number,
    readonly reason: string,
    message: string,
  ) {
    super(message);
  }
}

export interface PlayDeps {
  http?: typeof fetch;
  /** An access token for the Play Developer API */
  token?: () => Promise<string>;
  /** Google's public keys for OIDC tokens (kid → PEM) */
  certs?: () => Promise<Record<string, string>>;
}

export class PlayProvider implements BillingProvider {
  readonly id = 'google_play';
  private readonly http: typeof fetch;
  private readonly token: () => Promise<string>;
  private readonly certs: () => Promise<Record<string, string>>;
  private readonly oidc = new OAuth2Client();

  constructor(
    readonly config: PlayConfig,
    deps: PlayDeps = {},
  ) {
    this.http = deps.http ?? fetch;
    const auth = new GoogleAuth({ credentials: config.credentials, scopes: [SCOPE] });
    this.token =
      deps.token ??
      (async () => {
        const t = await auth.getAccessToken();
        if (!t) throw new PlayError(0, 'no_token', 'play: no access token for the service account');
        return t;
      });
    this.certs =
      deps.certs ??
      (async () =>
        (await this.oidc.getFederatedSignonCertsAsync()).certs as Record<string, string>);
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const res = await this.http(
      `${API}${encodeURIComponent(this.config.packageName)}/purchases/${path}`,
      {
        method,
        headers: {
          authorization: `Bearer ${await this.token()}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      },
    );
    const text = await res.text();
    if (!res.ok) {
      let reason = '';
      try {
        const e = JSON.parse(text) as {
          error?: { errors?: { reason?: string }[]; status?: string };
        };
        reason = e.error?.errors?.[0]?.reason ?? e.error?.status ?? '';
      } catch {
        // Not JSON: the status says enough.
      }
      throw new PlayError(res.status, reason, `play ${method} ${path}: ${res.status} ${text}`);
    }
    return (text ? JSON.parse(text) : {}) as T;
  }

  /** Our price for a Play product and base plan */
  priceOf(product: string, basePlan: string | undefined): string | undefined {
    return Object.entries(this.config.products).find(
      ([, p]) => p?.product === product && (!p.plan || p.plan === basePlan),
    )?.[0];
  }

  private sub = (token: string) => `subscriptionsv2/tokens/${encodeURIComponent(token)}`;

  async fetchSubscription(token: string): Promise<PlaySubscription | 'gone'> {
    try {
      return await this.call<PlaySubscription>('GET', this.sub(token));
    } catch (err) {
      // 410: expired over 60 days ago.
      // Anything else (a wrong package, a bad key) is an error, never "all are gone".
      if (err instanceof PlayError && err.status === 410) return 'gone';
      throw err;
    }
  }

  async current(token: string): Promise<ProviderSubscription | 'gone'> {
    const at = new Date();
    const s = await this.fetchSubscription(token);
    if (s === 'gone') return s;
    return playState(token, s, at, (p, b) => this.priceOf(p, b));
  }

  /** Revoked with a full refund: it ends at once (paying twice must be impossible). */
  async refund(token: string): Promise<void> {
    try {
      await this.call('POST', `${this.sub(token)}:revoke`, {
        revocationContext: { fullRefund: {} },
      });
    } catch (err) {
      // Already revoked or expired: nothing left to refund.
      if (err instanceof PlayError && (err.status === 410 || err.reason === 'invalidPurchaseState'))
        return;
      throw err;
    }
  }

  /** Its account is deleted: no further payments (it runs out at the period's end at Google). */
  async cancel(token: string): Promise<void> {
    try {
      await this.call('POST', `${this.sub(token)}:cancel`, {
        cancellationContext: { cancellationType: 'DEVELOPER_REQUESTED_STOP_PAYMENTS' },
      });
    } catch (err) {
      if (err instanceof PlayError && (err.status === 410 || err.reason === 'invalidPurchaseState'))
        return;
      throw err;
    }
  }

  /** Acknowledges a new purchase once it counts for an account of ours. */
  async settle(sub: ProviderSubscription, applied: Applied): Promise<void> {
    const raw = sub.raw as PlaySubscription;
    if (raw.acknowledgementState !== 'ACKNOWLEDGEMENT_STATE_PENDING') return;
    if (applied === 'duplicate' || applied === 'no_account') return;
    // Only once paid (a pending one is acknowledged when it is).
    if (!ACKNOWLEDGED_STATES.includes(raw.subscriptionState)) return;
    await this.call(
      'POST',
      `subscriptions/${encodeURIComponent(sub.product)}/tokens/${encodeURIComponent(sub.externalId)}:acknowledge`,
      {},
    );
  }

  /**
   * Whether a Pub/Sub push comes from our push subscription: its `Authorization: Bearer` OIDC
   * token is Google's, for our audience, of the subscription's service account.
   */
  async pushSigned(authorization: string | undefined): Promise<boolean> {
    if (!authorization?.startsWith('Bearer ')) return false;
    try {
      const ticket = await this.oidc.verifySignedJwtWithCertsAsync(
        authorization.slice('Bearer '.length),
        await this.certs(),
        this.config.push.audience,
        ['accounts.google.com', 'https://accounts.google.com'],
      );
      const claims = ticket.getPayload();
      return (
        claims?.email === this.config.push.serviceAccount &&
        String(claims.email_verified) === 'true'
      );
    } catch {
      return false;
    }
  }
}

/** Play's subscription as ours. */
export function playState(
  token: string,
  s: PlaySubscription,
  at: Date,
  priceOf: (product: string, basePlan: string | undefined) => string | undefined,
): ProviderSubscription {
  const line = s.lineItems?.[0];
  const product = line?.productId ?? '';
  const renews = line?.autoRenewingPlan?.autoRenewEnabled ?? false;
  // In its free-trial phase (a `trial-<n>d` offer): billed from its end.
  const trial =
    !!line?.offerPhase?.freeTrial ||
    (!line?.offerPhase && !!line?.offerDetails?.offerTags?.some((t) => /^trial-\d+d$/.test(t)));
  const status = ((): SubscriptionStatus => {
    switch (s.subscriptionState) {
      case 'SUBSCRIPTION_STATE_ACTIVE':
        return 'active';
      // Cancelled: Google keeps it to the end of the paid time.
      case 'SUBSCRIPTION_STATE_CANCELED':
        return 'active';
      // Payment failed, Google retries (with access in its grace period).
      case 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD':
        return 'past_due';
      // No access until paid or resumed, may come back; or bought, not paid yet (cash): counts
      // as taken, doesn't sync yet.
      case 'SUBSCRIPTION_STATE_ON_HOLD':
      case 'SUBSCRIPTION_STATE_PAUSED':
      case 'SUBSCRIPTION_STATE_PENDING':
        return 'paused';
      case 'SUBSCRIPTION_STATE_EXPIRED':
      case 'SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED':
        return 'canceled';
      default:
        throw new PlayError(0, 'unknown_state', `play: unknown state ${s.subscriptionState}`);
    }
  })();
  return {
    externalId: token,
    accountId: s.externalAccountIdentifiers?.obfuscatedExternalAccountId,
    customerId: null,
    product,
    priceId: priceOf(product, line?.offerDetails?.basePlanId),
    status,
    periodEnd: line?.expiryTime ? new Date(line.expiryTime) : null,
    cancelAtPeriodEnd: status !== 'canceled' && !renews,
    at,
    ...(s.linkedPurchaseToken ? { replaces: s.linkedPurchaseToken } : {}),
    ...(status === 'active' && trial ? { status: 'trialing' as const } : {}),
    endsTrial: !trial,
    raw: s,
  };
}
