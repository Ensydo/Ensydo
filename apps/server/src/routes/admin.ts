import { vValidator } from '@hono/valibot-validator';
import {
  CreateInvitationSchema,
  JoinRequestSchema,
  UpdateAccountSchema,
  type AccountInfo,
  type CreatedInvitation,
  type DeletedAccountInfo,
  type InvitationInfo,
  type JoinRequestInfo,
  UuidSchema,
} from '@ensydo/core/protocol';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { createMiddleware } from 'hono/factory';
import * as v from 'valibot';
import { deleteAccount } from '../accounts';
import { removeFreePlan, setFreePlan } from '../billing';
import { recentlyAuthed, type User } from '../auth';
import {
  createInvitation,
  joinLink,
  listAccounts,
  listInvitations,
  updateAccount,
  withdrawInvitation,
} from '../invitations';
import { SharedLimiter } from '../limits';
import { dismissJoinRequest, joinRequests } from '../pending-shares';
import { DAY_MS, DEFAULT_LIMITS } from '../quotas';
import { emailJoinInvitation } from '../mail';
import { idParams, type RouteContext } from './context';

/**
 * After requireUser: only the instance's admins, signed in themselves: never agents, never a
 * session made with an API key (a leaked key could make another admin, who then blocks the key's
 * person: revoking the key wouldn't help any more).
 */
const requireAdmin = createMiddleware<{ Variables: { user: User; apiKeyId: string | null } }>(
  async (c, next) => {
    if (!c.var.user.admin || c.var.user.agentOf) return c.json({ error: 'not_admin' }, 403);
    if (c.var.apiKeyId) return c.json({ error: 'api_key' }, 403);
    await next();
  },
);

/** Admin: invitations and accounts (docs/decisions.md). */
export function adminRoutes({
  config,
  sql,
  mail,
  counter,
  feed,
  requireUser,
  requireRecentAuth,
  providers,
}: RouteContext) {
  /** Invitation emails per admin: enough for a few people, not a mailing list. */
  const inviteMails = new SharedLimiter(counter, 'join-mail', 30, 24 * 60 * 60_000);
  /** Invitations per admin and day, emailed or not: a stolen admin session can't mint thousands. */
  const invitations = new SharedLimiter(
    counter,
    'join-invitation',
    config.limits?.joinInvitations ?? DEFAULT_LIMITS.joinInvitations,
    DAY_MS,
  );
  const IdParam = v.object({ id: UuidSchema });

  return (
    new Hono()
      .get('/admin/invitations', requireUser, requireAdmin, async (c) =>
        c.json<InvitationInfo[]>(await listInvitations(sql), 200),
      )
      .post(
        '/admin/invitations',
        requireUser,
        requireAdmin,
        bodyLimit({ maxSize: 4096 }),
        vValidator('json', CreateInvitationSchema),
        async (c) => {
          const { email, name, locale, freePlan } = c.req.valid('json');
          const me = c.var.user;
          if (!(await invitations.take(me.id)))
            return c.json({ error: 'too_many_invitations' }, 429);
          const { id, token } = await createInvitation(sql, {
            email,
            by: me.id,
            name: name || null,
            freePlan: !!freePlan && !!config.billing,
          });
          const link = joinLink(config.appUrl, token);
          let emailed = false;
          if (mail && (await inviteMails.take(me.id))) {
            emailed = true;
            void emailJoinInvitation(mail, config.appUrl, {
              to: email,
              from: name || me.email || config.appUrl.host,
              link,
              locale: locale ?? 'en',
              android: !!config.androidReleases,
            }).catch((err: unknown) =>
              // Not the address: it's personal data.
              console.warn('join invitation email failed:', (err as Error).message),
            );
          }
          return c.json<CreatedInvitation>({ id, link, emailed }, 200);
        },
      )
      .delete('/admin/invitations/:id', requireUser, requireAdmin, idParams(IdParam), async (c) => {
        const ok = await withdrawInvitation(sql, c.req.valid('param').id);
        return ok ? c.body(null, 204) : c.json({ error: 'not_found' }, 404);
      })
      // People someone wants to share a list with on an invite-only server (pending-shares.ts):
      // the admin invites them with POST /admin/invitations, or turns the request down.
      .get('/admin/join-requests', requireUser, requireAdmin, async (c) =>
        c.json<JoinRequestInfo[]>(await joinRequests(sql), 200),
      )
      .post(
        '/admin/join-requests/dismiss',
        requireUser,
        requireAdmin,
        bodyLimit({ maxSize: 1024 }),
        vValidator('json', JoinRequestSchema),
        async (c) => {
          const ok = await dismissJoinRequest(sql, c.req.valid('json').email);
          return ok ? c.body(null, 204) : c.json({ error: 'not_found' }, 404);
        },
      )
      .get('/admin/users', requireUser, requireAdmin, async (c) =>
        c.json<AccountInfo[]>(await listAccounts(sql), 200),
      )
      .put(
        '/admin/users/:id',
        requireUser,
        requireAdmin,
        bodyLimit({ maxSize: 1024 }),
        vValidator('json', UpdateAccountSchema),
        idParams(IdParam),
        async (c) => {
          const { freePlan, ...change } = c.req.valid('json');
          const { id } = c.req.valid('param');
          // Making or removing an admin, blocking or unblocking: like a sign-in change, a session
          // alone (a borrowed browser) doesn't do; the admin confirms it's them first.
          if (
            (change.admin !== undefined || change.blocked !== undefined) &&
            !recentlyAuthed({ authedAt: c.var.authedAt })
          )
            return c.json({ error: 'reauth_required' }, 403);
          const error = await updateAccount(sql, c.var.user.id, id, change);
          if (error === 'not_found') return c.json({ error }, 404);
          if (error) return c.json({ error }, 409);
          if (freePlan === false) await removeFreePlan(sql, id);
          else if (freePlan) {
            const until = freePlan.until ? new Date(freePlan.until) : null;
            if (!(await setFreePlan(sql, id, c.var.user.id, until)))
              return c.json({ error: 'not_found' }, 404);
          }
          // Their devices: sync may have started or stopped.
          if (freePlan !== undefined) feed.notify(new Set([id]), c.var.sessionId, c.var.user.id);
          return c.body(null, 204);
        },
      )
      // Deletes someone else's account (their own goes through POST /api/me/delete). Shared lists
      // they own go to the member who's been in them longest; nothing of others is deleted.
      .delete(
        '/admin/users/:id',
        requireUser,
        requireAdmin,
        requireRecentAuth,
        idParams(IdParam),
        async (c) => {
          const { id } = c.req.valid('param');
          if (id === c.var.user.id) return c.json({ error: 'self' }, 409);
          const deleted = await deleteAccount(sql, config.files, id, [], { providers });
          if (deleted === 'not_found') return c.json({ error: deleted }, 404);
          if (typeof deleted === 'string') return c.json({ error: deleted }, 409);
          feed.notify(deleted.notify, c.var.sessionId, c.var.user.id);
          return c.json<DeletedAccountInfo>(
            { handedOver: deleted.handedOver, deletedLists: deleted.deletedLists },
            200,
          );
        },
      )
  );
}
