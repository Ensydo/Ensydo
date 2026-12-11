import { vValidator } from '@hono/valibot-validator';
import {
  PushSubscriptionSchema,
  PutRemindersSchema,
  SYNC_PROTOCOL,
  WakeSubscriptionSchema,
  type WakeInfo,
} from '@ensydo/core/protocol';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import {
  deleteSubscription,
  hasSubscription,
  listReminders,
  putReminders,
  saveSubscription,
  vapidKeys,
} from '../push';
import { deleteWakeSubscription, saveWakeSubscription, wakeTransport } from '../wake';
import { blockedEndpoint } from '../outbound';
import { largeBody } from '../body-limit';
import type { RouteContext } from './context';

/**
 * A new reminder this soon wakes the user's phones at high priority, so a phone that hasn't
 * synced yet arms its alarm in time.
 */
const NEAR_REMINDER_MS = 2 * 60 * 60 * 1000;

/** Web Push subscriptions, wake subscriptions (Android) and upcoming reminders. */
export function pushRoutes({ sql, config, waker, requireUser }: RouteContext) {
  return (
    new Hono()
      // Web Push: the VAPID public key, and this device's subscription.
      .get('/push/key', requireUser, async (c) => c.json({ key: (await vapidKeys(sql)).publicKey }))
      .get('/push/subscription', requireUser, async (c) =>
        c.json({ subscribed: await hasSubscription(sql, c.var.sessionId) }),
      )
      .put(
        '/push/subscription',
        requireUser,
        bodyLimit({ maxSize: 8 * 1024 }),
        vValidator('json', PushSubscriptionSchema),
        async (c) => {
          const s = c.req.valid('json');
          // Push services are on the internet; an address in our own network is refused.
          if (blockedEndpoint(s.endpoint)) return c.json({ error: 'blocked' }, 400);
          await saveSubscription(sql, c.var.user.id, c.var.sessionId, s);
          return c.body(null, 204);
        },
      )
      .delete('/push/subscription', requireUser, async (c) => {
        await deleteSubscription(sql, c.var.sessionId);
        return c.body(null, 204);
      })

      // Waking the Android app: what the server supports, and this device's subscription.
      .get('/push/wake', requireUser, async (c) =>
        c.json<WakeInfo>({
          vapidKey: (await vapidKeys(sql)).publicKey,
          fcmProject: config.fcm?.projectId ?? null,
          transport: await wakeTransport(sql, c.var.sessionId),
        }),
      )
      .put(
        '/push/wake',
        requireUser,
        bodyLimit({ maxSize: 8 * 1024 }),
        vValidator('json', WakeSubscriptionSchema),
        async (c) => {
          const s = c.req.valid('json');
          if (s.transport === 'fcm' && !config.fcm) return c.json({ error: 'no fcm' }, 400);
          if (s.transport === 'unifiedpush' && blockedEndpoint(s.endpoint))
            return c.json({ error: 'blocked' }, 400);
          await saveWakeSubscription(sql, c.var.user.id, c.var.sessionId, s);
          return c.body(null, 204);
        },
      )
      .delete('/push/wake', requireUser, async (c) => {
        await deleteWakeSubscription(sql, c.var.sessionId);
        return c.body(null, 204);
      })

      // Upcoming reminders, computed by the clients; replaced as a whole (events apart, Rv6Ratd8).
      .get('/reminders', requireUser, async (c) =>
        c.json({ reminders: await listReminders(sql, c.var.user.id) }),
      )
      .put(
        '/reminders',
        requireUser,
        largeBody(512 * 1024),
        vValidator('json', PutRemindersSchema),
        async (c) => {
          const { reminders, events, protocol = 0 } = c.req.valid('json');
          // An app from before the current protocol schedules reminders from old-label data.
          if (protocol < SYNC_PROTOCOL) return c.json({ error: 'update' }, 426);
          const added = await putReminders(sql, c.var.user.id, reminders, events);
          // Remembered so `cli.js old-labels` can tell when no old app is left uploading.
          await sql`update users set reminders_protocol = ${protocol}
            where id = ${c.var.user.id} and reminders_protocol is distinct from ${protocol}`;
          const now = Date.now();
          if (added.some((at) => +at > now && +at - now <= NEAR_REMINDER_MS))
            void waker
              .changed([c.var.user.id], { except: c.var.sessionId, urgency: 'high' })
              .catch((err: unknown) => console.warn('wake failed:', (err as Error).message));
          return c.body(null, 204);
        },
      )
  );
}
