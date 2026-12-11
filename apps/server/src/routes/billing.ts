import { vValidator } from '@hono/valibot-validator';
import { randomUUID } from 'node:crypto';
import {
  CheckoutSchema,
  SandboxEventSchema,
  SandboxRefSchema,
  TrialStartSchema,
  VerifyPurchaseSchema,
  type TrialStartResponse,
  type VerifyPurchaseResponse,
} from '@ensydo/core/protocol';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import {
  applySubscription,
  holdsPlan,
  personAccount,
  planInfo,
  planOf,
  Sandbox,
  type SubscriptionStatus,
} from '../billing';
import {
  creemEventSubscription,
  creemSigned,
  type CreemEvent,
  CreemProvider,
} from '../billing-creem';
import { notificationKind, type PlayNotification, PlayProvider } from '../billing-play';
import { report } from '../billing-providers';
import { withEmails } from '../data-key';
import { startTrial, welcomeMail } from '../trial';
import type { RouteContext } from './context';

/**
 * Paid sync (billing.ts): where the app sends someone to pay or to manage their plan. Only on a
 * server with billing (404 otherwise), only for people themselves (not agents or API keys).
 */
export function billingRoutes({
  config,
  sql,
  feed,
  mail,
  requireUser,
  requireHuman,
  providers,
}: RouteContext) {
  const billing = config.billing;
  const sandbox = new Sandbox();
  const creem = providers.get('creem') as CreemProvider | undefined;
  const play = providers.get('google_play') as PlayProvider | undefined;

  /** The people a subscription's account pays for: their devices start or stop syncing. */
  async function notifyAccount(accountId: string | undefined) {
    if (!accountId) return;
    const [row] = await sql<{ person_id: string | null }[]>`
      select person_id from billing_accounts where id = ${accountId}`.catch(() => []);
    if (row?.person_id) feed.notify(new Set([row.person_id]), undefined, row.person_id);
  }

  /** The days left of a running free trial (a Creem checkout then starts billing at its end). */
  async function trialDaysLeft(user: string): Promise<number> {
    const until = (await planOf(sql, user)).grants.find(
      (g) => g.kind === 'trial' && g.until,
    )?.until;
    const left = until ? until.getTime() - Date.now() : 0;
    return left > 0 ? Math.ceil(left / (24 * 60 * 60_000)) : 0;
  }

  /** What the sandbox reports for a person's account, as a provider's webhook would; false: no account */
  async function sandboxEvent(
    user: string,
    kind: 'paid' | 'failed' | 'cancelled',
    price: 'month' | 'year' | undefined,
  ): Promise<boolean> {
    const account = await personAccount(sql, user);
    if (!account) return false;
    const [current] = await sql<
      { price_id: string; status: SubscriptionStatus; period_end: Date | null }[]
    >`
      select price_id, status, period_end from subscriptions
      where provider = 'sandbox' and external_id = ${`sandbox-${account}`}`;
    // Paid during the trial: the paid time starts at its end.
    const trial = (await planOf(sql, user)).grants.find(
      (g) => g.kind === 'trial' && g.until,
    )?.until;
    const state = sandbox.state(account, kind, price, current, new Date(), trial ?? undefined);
    if (state) await applySubscription(sql, state);
    // The account's devices: sync may have started or stopped.
    feed.notify(new Set([user]), undefined, user);
    return true;
  }
  return (
    new Hono()
      .post(
        '/billing/checkout',
        requireUser,
        requireHuman,
        bodyLimit({ maxSize: 1024 }),
        vValidator('json', CheckoutSchema),
        async (c) => {
          const price = billing?.prices.find((p) => p.id === c.req.valid('json').price);
          if (!billing) return c.json({ error: 'no_billing' }, 404);
          if (!price) return c.json({ error: 'unknown_price' }, 400);
          // Paying twice is impossible: a plan is changed in the portal, not bought again.
          if (holdsPlan(await planOf(sql, c.var.user.id)))
            return c.json({ error: 'already_subscribed' }, 409);
          // A test server (BILLING=skip, 1agJd0eg): paid at once, the page only says so.
          if (billing.skipPayment) {
            if (!(await sandboxEvent(c.var.user.id, 'paid', price.id)))
              return c.json({ error: 'no_account' }, 409);
            const url = new URL('/billing/skipped', config.appUrl);
            url.hash = new URLSearchParams({ price: price.id }).toString();
            return c.json<{ url: string }>({ url: url.href }, 200);
          }
          if (creem) {
            const account = await personAccount(sql, c.var.user.id);
            if (!account) return c.json({ error: 'no_account' }, 409);
            const [me] = withEmails(
              await sql<{ email: Buffer | null }[]>`
                select email_enc as email from users where id = ${c.var.user.id}`,
            );
            const url = await creem.checkout({
              accountId: account,
              price: price.id,
              email: me?.email,
              successUrl: new URL('/billing/return', config.appUrl).href,
              trialDays: await trialDaysLeft(c.var.user.id),
            });
            return c.json<{ url: string }>({ url }, 200);
          }
          return c.json<{ url: string }>(
            { url: sandbox.checkoutUrl(config.appUrl, c.var.user.id, price) },
            200,
          );
        },
      )
      // A purchase in an app store (the Play build; Apple later): applied at once.
      .post(
        '/billing/verify',
        requireUser,
        requireHuman,
        bodyLimit({ maxSize: 8 * 1024 }),
        vValidator('json', VerifyPurchaseSchema),
        async (c) => {
          if (!billing) return c.json({ error: 'no_billing' }, 404);
          const { provider: id, token, product } = c.req.valid('json');
          const provider = providers.get(id);
          if (!provider) return c.json({ error: 'no_store' }, 404);
          const user = c.var.user.id;
          const account = await personAccount(sql, user);
          if (!account) return c.json({ error: 'no_account' }, 409);
          // The cheap checks first; report() fetches it again and applies it.
          let sub: Awaited<ReturnType<typeof provider.current>>;
          try {
            sub = await provider.current(token);
          } catch (err) {
            // A token the store doesn't know (400, 404); anything else is ours to retry.
            const status = (err as { status?: number }).status;
            if (status === 400 || status === 404) return c.json({ error: 'unknown_purchase' }, 400);
            throw err;
          }
          if (sub === 'gone' || sub.product !== product)
            return c.json({ error: 'unknown_purchase' }, 400);
          if (!sub.priceId) return c.json({ error: 'unknown_product' }, 400);
          // Bought for someone else's account (its app session, or a shared phone).
          if (sub.accountId && sub.accountId !== account)
            return c.json({ error: 'wrong_account' }, 403);
          const done = await report(sql, provider, token, {
            id: `verify-${randomUUID()}`,
            kind: 'verify',
          });
          // Continues another account's subscription: never moved.
          if (done.result === 'claimed') return c.json({ error: 'claimed' }, 409);
          if (done.result === 'no_account' || done.sub?.accountId !== account)
            return c.json({ error: 'wrong_account' }, 403);
          feed.notify(new Set([user]), undefined, user);
          if (done.result === 'duplicate') return c.json({ error: 'already_subscribed' }, 409);
          return c.json<VerifyPurchaseResponse>(
            { plan: planInfo(await planOf(sql, user), Date.now(), billing.trial.keepDays) },
            200,
          );
        },
      )
      // Creem's webhooks: signed, then the subscription is fetched and applied.
      .post('/billing/creem', bodyLimit({ maxSize: 256 * 1024 }), async (c) => {
        if (!creem) return c.json({ error: 'no_provider' }, 404);
        const body = await c.req.text();
        if (!creemSigned(creem.config.webhookSecret, body, c.req.header('creem-signature')))
          return c.json({ error: 'invalid_signature' }, 401);
        let event: CreemEvent;
        try {
          event = JSON.parse(body) as CreemEvent;
        } catch {
          return c.json({ error: 'invalid_body' }, 400);
        }
        if (typeof event?.id !== 'string') return c.json({ error: 'invalid_body' }, 400);
        const subscription = creemEventSubscription(event);
        if (!subscription) return c.body(null, 204);
        // Errors answer 500: Creem tries again (its retries keep the event's ID).
        const done = await report(sql, creem, subscription, {
          id: event.id,
          kind: event.eventType,
          payload: event,
          ended: event.eventType === 'dispute.created',
        });
        if (done.result === 'no_account' || done.result === 'claimed')
          console.error(`billing: creem ${event.eventType} ${event.id}: ${done.result}`);
        // Not in the config (yet): Creem tries again until it is.
        if (done.result === 'unknown_product') return c.json({ error: 'unknown_product' }, 500);
        await notifyAccount(done.sub?.accountId);
        return c.body(null, 204);
      })
      // Google Play's real-time developer notifications (a Pub/Sub push).
      .post('/billing/google', bodyLimit({ maxSize: 64 * 1024 }), async (c) => {
        if (!play) return c.json({ error: 'no_provider' }, 404);
        if (!(await play.pushSigned(c.req.header('authorization'))))
          return c.json({ error: 'unauthenticated' }, 401);
        let note: PlayNotification;
        let messageId: string;
        try {
          const push = (await c.req.json()) as { message?: { data?: string; messageId?: string } };
          messageId = push.message?.messageId ?? '';
          note = JSON.parse(
            Buffer.from(push.message?.data ?? '', 'base64').toString('utf8'),
          ) as PlayNotification;
        } catch {
          // Pub/Sub would retry a non-2xx for days: a body nobody can read is dropped.
          return c.body(null, 204);
        }
        if (!messageId || note.packageName !== play.config.packageName) return c.body(null, 204);
        const sub = note.subscriptionNotification;
        const voided = note.voidedPurchaseNotification;
        const token =
          sub?.purchaseToken ?? (voided?.productType === 1 ? voided.purchaseToken : undefined);
        if (!token) return c.body(null, 204);
        // Errors answer 500: Pub/Sub delivers it again.
        const done = await report(sql, play, token, {
          id: messageId,
          kind: sub ? notificationKind(sub.notificationType) : 'play.voided',
          payload: note,
          // A refund or chargeback: it ends now.
          ended: !!voided,
        });
        if (done.result === 'no_account' || done.result === 'claimed')
          console.error(`billing: play notification ${messageId}: ${done.result}`);
        // Not in the config (yet): Pub/Sub delivers it again until it is.
        if (done.result === 'unknown_product') return c.json({ error: 'unknown_product' }, 500);
        await notifyAccount(done.sub?.accountId);
        return c.body(null, 204);
      })
      // The sync flow (T0GEFYhj): the free trial, right after the new account. Refused (with
      // why) when there's none for it: then the flow offers a plan.
      .post(
        '/billing/trial',
        requireUser,
        requireHuman,
        bodyLimit({ maxSize: 1024 }),
        vValidator('json', TrialStartSchema),
        async (c) => {
          if (!billing) return c.json({ error: 'no_billing' }, 404);
          const { platform, entry, locale } = c.req.valid('json');
          const id = c.var.user.id;
          // Its mails go in the app's language.
          if (locale) await sql`update users set locale = ${locale} where id = ${id}`;
          const started = await startTrial(sql, billing.trial, id, { platform, entry });
          const plan = planInfo(await planOf(sql, id), Date.now(), billing.trial.keepDays);
          if (typeof started === 'string')
            return c.json<TrialStartResponse>({ started: false, reason: started, plan }, 200);
          void welcomeMail(sql, billing, mail, config.appUrl, id, started).catch((err: unknown) =>
            console.error('trial welcome mail failed', err),
          );
          // The account's devices: sync starts.
          feed.notify(new Set([id]), undefined, id);
          return c.json<TrialStartResponse>({ started: true, plan: plan! }, 200);
        },
      )
      .post('/billing/portal', requireUser, requireHuman, async (c) => {
        if (!billing) return c.json({ error: 'no_billing' }, 404);
        if (creem) {
          // Its latest Creem subscription's customer (Play's is managed in Play).
          const [row] = await sql<{ customer_id: string | null }[]>`
            select s.customer_id from subscriptions s
            join billing_accounts a on a.id = s.account_id
            where a.person_id = ${c.var.user.id} and s.provider = 'creem'
              and s.customer_id is not null
            order by s.updated_at desc limit 1`;
          if (!row?.customer_id) return c.json({ error: 'no_subscription' }, 404);
          return c.json<{ url: string }>({ url: await creem.portal(row.customer_id) }, 200);
        }
        return c.json<{ url: string }>(
          { url: sandbox.portalUrl(config.appUrl, c.var.user.id) },
          200,
        );
      })
      // The placeholder checkout's page: the plan of the account its link names.
      .post(
        '/billing/sandbox/plan',
        bodyLimit({ maxSize: 1024 }),
        vValidator('json', SandboxRefSchema),
        async (c) => {
          if (billing?.provider !== 'sandbox') return c.json({ error: 'no_sandbox' }, 404);
          const user = sandbox.user(c.req.valid('json').ref);
          if (!user) return c.json({ error: 'invalid_ref' }, 400);
          return c.json(
            {
              plan: planInfo(await planOf(sql, user), Date.now(), billing.trial.keepDays),
              prices: billing.prices,
            },
            200,
          );
        },
      )
      // Its buttons: the events a real provider's webhook would send.
      .post(
        '/billing/sandbox',
        bodyLimit({ maxSize: 1024 }),
        vValidator('json', SandboxEventSchema),
        async (c) => {
          if (billing?.provider !== 'sandbox') return c.json({ error: 'no_sandbox' }, 404);
          const { ref, kind, price } = c.req.valid('json');
          const user = sandbox.user(ref);
          if (!user) return c.json({ error: 'invalid_ref' }, 400);
          if (kind === 'paid' && !billing.prices.some((p) => p.id === price))
            return c.json({ error: 'unknown_price' }, 400);
          if (!(await sandboxEvent(user, kind, price)))
            return c.json({ error: 'invalid_ref' }, 400);
          return c.body(null, 204);
        },
      )
  );
}
