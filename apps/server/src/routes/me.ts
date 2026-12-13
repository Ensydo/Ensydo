import { feedbackAccess, newFeedbackCount } from '../feedback';
import { vValidator } from '@hono/valibot-validator';
import { DeleteAccountSchema, type DeletedAccountInfo, type Me } from '@ensydo/core/protocol';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import * as v from 'valibot';
import { deleteAccount } from '../accounts';
import { getPasswordHash, recentlyAuthed } from '../auth';
import { clearSessionCookie } from '../session-cookie';
import { argon2Slots, LoginThrottle, verifyLogin } from '../passwords';
import { profileSpace } from '../sharing';
import { usedBytes } from '../files';
import { personAccount, planInfo, planOf, trialOnly } from '../billing';
import { trialOpen } from '../trial';
import { largeBody } from '../body-limit';
import { LocaleSchema, type RouteContext } from './context';

/**
 * GET /api/me's `locale`: the app's language, sent with every start, so the user's emails
 * (invitations, security notices, reminders) follow it. Anything else (an older app, a language
 * this server doesn't know) leaves the stored one alone.
 */
const meQuery = vValidator('query', v.object({ locale: v.optional(v.string()) }));

/** The user's own account: profile, reminder emails, telemetry switch. */
export function meRoutes({
  config,
  sql,
  telemetry,
  feed,
  counter,
  secure,
  requireUser,
  requireHuman,
  providers,
}: RouteContext) {
  /** The same counts as the password checks in routes/auth.ts (`change:<user>`). */
  const throttle = new LoginThrottle(counter, 'login');
  return (
    new Hono()
      .get('/me', requireUser, meQuery, async (c) => {
        const { id, email, hasPassword, emailReminders, agentOf } = c.var.user;
        const { locale } = c.req.valid('query');
        const [row] = await sql<{ verified: boolean; locale: string }[]>`
          select email_verified as verified, locale
          from users where id = ${id}`;
        if (row && v.is(LocaleSchema, locale) && locale !== row.locale) {
          await sql`update users set locale = ${locale} where id = ${id}`;
        }
        const plan = config.billing ? await planOf(sql, id) : undefined;
        const info = plan && planInfo(plan, Date.now(), config.billing?.trial.keepDays);
        return c.json<Me>({
          id,
          email,
          hasPassword,
          // Agents have no address of their own to confirm.
          emailVerified: !!row?.verified || !email || !!agentOf,
          reminderEmails: { available: !!config.mail && !!email, on: emailReminders },
          telemetry: { available: !!telemetry, on: !!telemetry?.wants(c.var.user) },
          usageStats: config.usageStats,
          files: config.files
            ? {
                maxFileBytes: config.files.maxFileBytes,
                // On the trial alone: its smaller quota (TRIAL_FILES_MB).
                quotaBytes:
                  plan && trialOnly(plan)
                    ? Math.min(config.files.quotaBytes, config.billing!.trial.filesBytes)
                    : config.files.quotaBytes,
                usedBytes: await usedBytes(sql, id),
              }
            : null,
          agentOf,
          admin: c.var.user.admin,
          apiKey: c.var.apiKeyId,
          ...(info !== undefined ? { plan: info } : {}),
          // A store purchase names it (Play: obfuscatedAccountId).
          ...(config.billing?.play && !agentOf && !c.var.apiKeyId
            ? {
                billingAccount:
                  (
                    await sql<{ id: string }[]>`
                      select id from billing_accounts where person_id = ${id}`
                  )[0]?.id ?? (await personAccount(sql, id)),
              }
            : {}),
          // No plan yet: whether the free trial can still start (the app offers it only then).
          ...(config.billing && info === null
            ? { trialOpen: await trialOpen(sql, config.billing.trial, id) }
            : {}),
          // Admin › Feedback, with its dot.
          ...(config.feedback && (await feedbackAccess(sql, c.var.user, c.var.apiKeyId))
            ? { feedback: { new: await newFeedbackCount(sql) } }
            : {}),
        });
      })
      // The user's profile space (made on first use); its contents are encrypted.
      .post('/profile/space', requireUser, async (c) =>
        c.json<{ id: string }>({ id: await profileSpace(sql, c.var.user.id) }, 200),
      )

      // Deletes the account and everything only it has (accounts.ts). Accounts with a password
      // confirm with it; one without (from before single sign-on was removed) needs a sign-in
      // within REAUTH_MS, as for adding a way in, so a session cookie alone can't delete it.
      .post(
        '/me/delete',
        requireUser,
        requireHuman,
        largeBody(128 * 1024),
        vValidator('json', DeleteAccountSchema),
        async (c) => {
          const { password, oldPassword, lists } = c.req.valid('json');
          const me = c.var.user;
          const hash = await getPasswordHash(sql, me.id);
          if (hash) {
            if (!password) return c.json({ error: 'invalid_credentials' }, 401);
            const key = `change:${me.id}`;
            if (!(await throttle.take(key))) return c.json({ error: 'too_many_attempts' }, 429);
            const ok = await argon2Slots.run(() => verifyLogin(hash, password, oldPassword));
            if (ok === undefined) {
              await throttle.refund(key);
              return c.json({ error: 'busy' }, 429);
            }
            if (!ok) return c.json({ error: 'invalid_credentials' }, 401);
            await throttle.succeed(key);
          } else if (!recentlyAuthed({ authedAt: c.var.authedAt }))
            return c.json({ error: 'reauth_required' }, 403);
          const deleted = await deleteAccount(sql, config.files, me.id, lists, {
            chooseAll: true,
            providers,
          });
          if (deleted === 'not_found') return c.json({ error: deleted }, 404);
          if (typeof deleted === 'string') return c.json({ error: deleted }, 409);
          feed.notify(deleted.notify, c.var.sessionId, me.id);
          clearSessionCookie(c, secure);
          return c.json<DeletedAccountInfo>(
            { handedOver: deleted.handedOver, deletedLists: deleted.deletedLists },
            200,
          );
        },
      )

      // Reminder emails on or off, in the language of the app that turned them on.
      .put(
        '/me/reminder-emails',
        requireUser,
        bodyLimit({ maxSize: 1024 }),
        vValidator('json', v.object({ on: v.boolean(), locale: LocaleSchema })),
        async (c) => {
          const { on, locale } = c.req.valid('json');
          if (on && (!config.mail || !c.var.user.email))
            return c.json({ error: 'unavailable' }, 400);
          // Only to a confirmed address: anyone can sign up with someone else's (mail.ts).
          if (on) {
            const [row] = await sql<{ verified: boolean }[]>`
              select email_verified as verified from users where id = ${c.var.user.id}`;
            if (!row?.verified) return c.json({ error: 'unverified' }, 400);
          }
          await sql`
          update users set email_reminders = ${on}, locale = ${locale}
          where id = ${c.var.user.id}`;
          return c.body(null, 204);
        },
      )

      // Telemetry about this user on or off (only means something where the instance collects it).
      .put(
        '/me/telemetry',
        requireUser,
        bodyLimit({ maxSize: 1024 }),
        vValidator('json', v.object({ on: v.boolean() })),
        async (c) => {
          await sql`update users set telemetry = ${c.req.valid('json').on} where id = ${c.var.user.id}`;
          return c.body(null, 204);
        },
      )
  );
}
