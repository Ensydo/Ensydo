import { vValidator } from '@hono/valibot-validator';
import { MAX_SHARE_SEALED, UuidSchema } from '@ensydo/core/protocol';
import {
  GroupInviteSchema,
  GroupNamesSchema,
  GroupOwnerSchema,
  NewGroupSchema,
  SpaceGroupSchema,
  type GroupsResponse,
} from '@ensydo/core/protocol-groups';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import * as v from 'valibot';
import { discoveryOn } from '../config';
import {
  acceptGroupInvite,
  createGroup,
  dropGroupInvite,
  endGroup,
  inviteToGroup,
  leaveGroup,
  linkSpace,
  listGroups,
  makeGroupOwner,
  renameGroup,
  unlinkSpace,
} from '../groups';
import { SharedLimiter } from '../limits';
import { DAY_MS, DEFAULT_LIMITS } from '../quotas';
import { idParams, type RouteContext } from './context';

const IdParam = v.object({ id: UuidSchema });

/** Groups (src/groups.ts, gpdH6hma): people to share areas and lists with. */
export function groupRoutes({
  config,
  sql,
  mail,
  feed,
  counter,
  requireUser,
  requireHuman,
}: RouteContext) {
  /** Group invitations count with list invitations: each shows up in someone's app. */
  const invites = new SharedLimiter(
    counter,
    'share-invite',
    config.limits?.invites ?? DEFAULT_LIMITS.invites,
    DAY_MS,
  );
  /** An invitation shows the inviter's address: only a confirmed one (as for lists, BePAS4kb). */
  const unconfirmed = async (userId: string) => {
    const [row] = await sql<{ refused: boolean }[]>`
      select email_enc is not null and not email_verified as refused
      from users where id = ${userId}`;
    return row?.refused ?? false;
  };

  /** Whether sharing finds people by email (ENSYDO_USER_DISCOVERY; yHxA385P) */
  const discovery = discoveryOn(config, mail);

  return (
    new Hono()
      .get('/groups', requireUser, async (c) =>
        c.json<GroupsResponse>(await listGroups(sql, c.var.user.id, discovery), 200),
      )
      .post(
        '/groups',
        requireUser,
        requireHuman,
        bodyLimit({ maxSize: 4096 }),
        vValidator('json', NewGroupSchema),
        async (c) => {
          const { id, sealed } = c.req.valid('json');
          await createGroup(sql, c.var.user.id, id, sealed);
          feed.notify([c.var.user.id], c.var.sessionId, c.var.user.id);
          return c.body(null, 204);
        },
      )
      .put(
        '/groups/:id/names',
        requireUser,
        bodyLimit({ maxSize: 160 * 1024 }),
        vValidator('json', GroupNamesSchema),
        idParams(IdParam),
        async (c) => {
          const notify = await renameGroup(
            sql,
            c.req.valid('param').id,
            c.var.user.id,
            c.req.valid('json').names,
          );
          feed.notify(notify, c.var.sessionId, c.var.user.id);
          return c.body(null, 204);
        },
      )
      .post(
        '/groups/:id/invites',
        requireUser,
        bodyLimit({ maxSize: 200 * (MAX_SHARE_SEALED + 128) }),
        vValidator('json', GroupInviteSchema),
        idParams(IdParam),
        async (c) => {
          if (await unconfirmed(c.var.user.id)) return c.json({ error: 'email_unconfirmed' }, 403);
          if (!(await invites.take(c.var.user.id)))
            return c.json({ error: 'too_many_invites' }, 429);
          const notify = await inviteToGroup(
            sql,
            c.req.valid('param').id,
            c.var.user.id,
            c.req.valid('json'),
          );
          feed.notify(notify, undefined, c.var.user.id);
          return c.body(null, 204);
        },
      )
      // Withdraws (the owner) or declines (the invitee) a group invitation.
      .delete('/groups/invites/:id', requireUser, idParams(IdParam), async (c) => {
        const notify = await dropGroupInvite(sql, c.req.valid('param').id, c.var.user.id);
        feed.notify(notify, c.var.sessionId, c.var.user.id);
        return c.body(null, 204);
      })
      .post('/groups/invites/:id/accept', requireUser, idParams(IdParam), async (c) => {
        const notify = await acceptGroupInvite(sql, c.req.valid('param').id, c.var.user.id);
        feed.notify(notify, c.var.sessionId, c.var.user.id);
        return c.body(null, 204);
      })
      // The owner takes someone out, or a member leaves.
      .delete(
        '/groups/:id/members/:user',
        requireUser,
        idParams(v.object({ id: UuidSchema, user: UuidSchema })),
        async (c) => {
          const { id, user } = c.req.valid('param');
          feed.notify(
            await leaveGroup(sql, id, c.var.user.id, user),
            c.var.sessionId,
            c.var.user.id,
          );
          return c.body(null, 204);
        },
      )
      .post(
        '/groups/:id/owner',
        requireUser,
        bodyLimit({ maxSize: 1024 }),
        vValidator('json', GroupOwnerSchema),
        idParams(IdParam),
        async (c) => {
          const notify = await makeGroupOwner(
            sql,
            c.req.valid('param').id,
            c.var.user.id,
            c.req.valid('json').to,
          );
          feed.notify(notify, c.var.sessionId, c.var.user.id);
          return c.body(null, 204);
        },
      )
      .delete('/groups/:id', requireUser, idParams(IdParam), async (c) => {
        const notify = await endGroup(sql, c.req.valid('param').id, c.var.user.id);
        feed.notify(notify, c.var.sessionId, c.var.user.id);
        return c.body(null, 204);
      })
      .post(
        '/spaces/:id/groups',
        requireUser,
        bodyLimit({ maxSize: 1024 }),
        vValidator('json', SpaceGroupSchema),
        idParams(IdParam),
        async (c) => {
          const notify = await linkSpace(
            sql,
            c.req.valid('param').id,
            c.req.valid('json').group,
            c.var.user.id,
          );
          feed.notify(notify, c.var.sessionId, c.var.user.id);
          return c.body(null, 204);
        },
      )
      .delete(
        '/spaces/:id/groups/:group',
        requireUser,
        idParams(v.object({ id: UuidSchema, group: UuidSchema })),
        async (c) => {
          const { id, group } = c.req.valid('param');
          feed.notify(
            await unlinkSpace(sql, id, group, c.var.user.id),
            c.var.sessionId,
            c.var.user.id,
          );
          return c.body(null, 204);
        },
      )
  );
}
