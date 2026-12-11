import type { CreemEvent, CreemSubscription } from '../src/billing-creem';
import type { PlayNotification, PlaySubscription } from '../src/billing-play';

/**
 * What Creem and Google Play send and answer, shaped after their documented payloads
 * (docs.creem.io: SubscriptionEntity, webhook envelopes; developers.google.com:
 * SubscriptionPurchaseV2, DeveloperNotification, Pub/Sub push). No test account exists yet
 * (cBaeTcdB): once one does, replace these with recorded ones.
 */

export const CREEM_MONTH = 'prod_TestMonthExample000000';
export const CREEM_YEAR = 'prod_TestYearExample0000000';

/** GET /v1/subscriptions?subscription_id=… */
export function creemSubscription(
  id: string,
  account: string,
  over: Partial<CreemSubscription> = {},
): CreemSubscription & Record<string, unknown> {
  const now = Date.now();
  return {
    id,
    object: 'subscription',
    mode: 'test',
    product: {
      id: CREEM_MONTH,
      object: 'product',
      name: 'Ensydo Sync',
      price: 400,
      currency: 'EUR',
      billing_type: 'recurring',
      billing_period: 'every-month',
    },
    customer: { id: `cust_${id.slice(4)}`, object: 'customer', email: 'someone@example.com' },
    items: [
      {
        id: `sitem_${id.slice(4)}`,
        object: 'subscription_item',
        product_id: CREEM_MONTH,
        units: 1,
      },
    ],
    collection_method: 'charge_automatically',
    status: 'active',
    last_transaction_id: `tran_${id.slice(4)}`,
    last_transaction_date: new Date(now).toISOString(),
    next_transaction_date: new Date(now + 30 * 86_400_000).toISOString(),
    current_period_start_date: new Date(now).toISOString(),
    current_period_end_date: new Date(now + 30 * 86_400_000).toISOString(),
    canceled_at: null,
    created_at: new Date(now).toISOString(),
    updated_at: new Date(now).toISOString(),
    metadata: { account },
    ...over,
  };
}

/** A webhook: `{ id, eventType, created_at, object }` */
export const creemEvent = (
  eventType: string,
  object: Record<string, unknown>,
  id = `evt_${Math.random().toString(36).slice(2)}`,
): CreemEvent => ({ id, eventType, created_at: Date.now(), object });

export const PLAY_PACKAGE = 'com.ensydo.app';

/** purchases.subscriptionsv2.get */
export function playSubscription(
  account: string | undefined,
  over: Partial<PlaySubscription> & { basePlan?: string; product?: string; renews?: boolean } = {},
): PlaySubscription & Record<string, unknown> {
  const { basePlan = 'monthly', product = 'ensydo_sync', renews = true, ...rest } = over;
  return {
    kind: 'androidpublisher#subscriptionPurchaseV2',
    regionCode: 'DE',
    startTime: new Date().toISOString(),
    subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
    acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
    ...(account ? { externalAccountIdentifiers: { obfuscatedExternalAccountId: account } } : {}),
    lineItems: [
      {
        productId: product,
        expiryTime: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        autoRenewingPlan: { autoRenewEnabled: renews },
        offerDetails: { basePlanId: basePlan, offerTags: [] },
        latestSuccessfulOrderId: 'GPA.1234-5678-9012-34567',
      },
    ],
    testPurchase: {},
    ...rest,
  };
}

/** A Pub/Sub push carrying a DeveloperNotification. */
export function playPush(
  note: Omit<PlayNotification, 'packageName' | 'version'> & { packageName?: string },
  messageId = String(Math.floor(Math.random() * 1e15)),
) {
  const body: PlayNotification = {
    version: '1.0',
    packageName: PLAY_PACKAGE,
    eventTimeMillis: String(Date.now()),
    ...note,
  };
  return {
    message: {
      attributes: {},
      data: Buffer.from(JSON.stringify(body)).toString('base64'),
      messageId,
      publishTime: new Date().toISOString(),
    },
    subscription: 'projects/example-project/subscriptions/play-rtdn',
  };
}
