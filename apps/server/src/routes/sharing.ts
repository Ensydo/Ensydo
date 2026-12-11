import { vValidator } from '@hono/valibot-validator';
import {
  IdentitySchema,
  MAX_SHARE_SEALED,
  OwnerRequestSchema,
  PendingInviteSchema,
  RoleRequestSchema,
  ShareRequestSchema,
  SYNC_PROTOCOL,
  UuidSchema,
  type MembersResponse,
  type PendingInviteResult,
  type SharesResponse,
  type UserInfo,
} from '@ensydo/core/protocol';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import * as v from 'valibot';
import { rekeyed } from '../accounts';
import { type User } from '../auth';
import { discoveryOn } from '../config';
import { joinLink } from '../invitations';
import { SharedLimiter } from '../limits';
import { DAY_MS, DEFAULT_LIMITS } from '../quotas';
import { emailInvitation, emailShareJoin, emailShareNotice } from '../mail';
import { withEmails } from '../data-key';
import {
  accountState,
  answerRequest,
  createPending,
  createPendingGroup,
  pendingInviters,
  pendingVia,
  shareRequests,
  withdrawPending,
  withdrawPendingGroup,
  type PendingVia,
} from '../pending-shares';
import {
  accept,
  decline,
  findUser,
  incoming,
  makeOwner,
  members,
  putIdentity,
  removeMember,
  setRole,
  share,
} from '../sharing';
import { EmailSchema, idParams, type RouteContext } from './context';

const IdParam = v.object({ id: UuidSchema });

/** Sharing lists (src/sharing.ts). */
export function sharingRoutes({ config, sql, mail, feed, counter, requireUser }: RouteContext) {
  const HOUR = 60 * 60_000;
  /** Whether sharing finds people by email (ENSYDO_USER_DISCOVERY; yHxA385P) */
  const discovery = discoveryOn(config, mail);
  /**
   * Invitation emails per invitee, from anyone: inviting again and again shouldn't flood them.
   * Not per inviter and invitee: `rate_limits` would then say who invited whom (HS7FANsw).
   */
  const inviteMails = new SharedLimiter(counter, 'invite-mail', 5, HOUR);
  /** Looking users up by email, per user: sharing needs a few, not a scan of all emails. */
  const lookups = new SharedLimiter(counter, 'user-lookup', 60, HOUR);
  /** Invitations per inviter and day: each shows up in someone's app, so no spamming people. */
  const invites = new SharedLimiter(
    counter,
    'share-invite',
    config.limits?.invites ?? DEFAULT_LIMITS.invites,
    DAY_MS,
  );
  /**
   * Profile shares per sender and day (audit 04-01): one per person in the sender's shared lists,
   * sent again only after the identity reset or after leaving and sharing again.
   */
  const profileShares = new SharedLimiter(
    counter,
    'share-profile',
    config.limits?.profileShares ?? DEFAULT_LIMITS.profileShares,
    DAY_MS,
  );
  /**
   * Invitations for people without an account per inviter and day (pending shares): each may
   * email a stranger, so far fewer than invitations to people who are here.
   */
  const pendingInvites = new SharedLimiter(
    counter,
    'pending-invite',
    config.limits?.pendingInvites ?? DEFAULT_LIMITS.pendingInvites,
    DAY_MS,
  );
  /**
   * The email a pending share sends, by what the address has (accountState): a sign-up link
   * (nobody, open sign-up), "confirm your email in Settings" without a link (an unconfirmed account), the plain invitation
   * (a confirmed account without a key yet). Nobody's email on invite-only servers: the admins
   * decide. An account that's ready gets the invitation itself from the inviter's app. Only the
   * inviter's address goes in, never text they typed: no way to send strangers a message.
   */
  const mailPending = async (
    from: User,
    email: string,
    via: PendingVia,
    token: string | null,
    locale: 'en' | 'de',
    what: 'list' | 'group' = 'list',
  ) => {
    if (!mail || !from.email) return;
    const account = await accountState(sql, email);
    // A ready account gets the invitation from the inviter's app, unless (no user discovery) it
    // has to accept the request first: then the plain invitation email, as for one without a key.
    if (
      (account.kind === 'ready' && discovery) ||
      (account.kind === 'none' && (via !== 'email' || !token))
    )
      return;
    // An account by its ID, as mailInvitation counts it; nobody's by the address.
    if (!(await inviteMails.take(account.kind === 'none' ? email : account.id))) return;
    if (account.kind === 'none')
      return emailShareJoin(mail, config.appUrl, {
        to: email,
        from: from.email,
        link: joinLink(config.appUrl, token!),
        locale,
        what,
      });
    if (account.kind === 'no_key' || account.kind === 'ready')
      return emailInvitation(mail, config.appUrl, {
        to: account.email,
        locale: account.locale,
        from: from.email,
        what,
      });
    // No confirmation link (audit 04-02): it would confirm the address for whoever signed up
    // with it. The account confirms with a code it asks for itself (QTz8rUC7).
    return emailShareNotice(mail, config.appUrl, {
      to: account.email,
      from: from.email,
      locale: account.locale,
      what,
    });
  };
  /**
   * Whether `from` may not invite `to` (null: anyone, a pending share) yet: an account whose email
   * isn't confirmed (BePAS4kb). Invitations show the inviter's address, and anyone can sign up
   * with someone else's. Agents and accounts without an email have none to show; the user's own
   * agents can always be added.
   */
  const mustConfirm = async (from: User, to: string | null) => {
    if (!from.email || from.agentOf) return false;
    const [row] = await sql<{ refused: boolean }[]>`
      select not u.email_verified
        and not exists (select 1 from users a where a.id = ${to} and a.owner_id = u.id) as refused
      from users u where u.id = ${from.id}`;
    return row?.refused ?? false;
  };
  /**
   * Invites an address to a list or a group by email (pending-shares.ts): the same answer whether
   * an account exists or not, so it can't tell who has one; the emails go out in the background.
   */
  const invitePending = async (
    me: User,
    target: { space: string } | { group: string },
    email: string,
    locale: 'en' | 'de' | undefined,
  ): Promise<PendingInviteResult | { error: string; status: 403 | 409 | 429 }> => {
    const via = pendingVia(config, !!mail);
    if (!via) return { error: 'no_mail', status: 409 };
    if (await mustConfirm(me, null)) return { error: 'email_unconfirmed', status: 403 };
    if (!(await pendingInvites.take(me.id))) return { error: 'too_many_invites', status: 429 };
    const { token } =
      'group' in target
        ? await createPendingGroup(sql, target.group, me, email, via)
        : await createPending(sql, target.space, me, email, via);
    // Without user discovery the invitee's devices are woken for the request (theirs only:
    // nothing the inviter sees), after the answer.
    if (!discovery)
      setImmediate(
        () =>
          void accountState(sql, email)
            .then((a) => {
              if (a.kind !== 'none') feed.notify([a.id]);
            })
            .catch(() => {}),
      );
    void mailPending(me, email, via, token, locale ?? 'en', 'group' in target ? 'group' : 'list')
      // Not the address: it's personal data.
      .catch((err: unknown) =>
        console.warn('pending invitation email failed:', (err as Error).message),
      );
    return { via };
  };
  /** Emails the invitee, if the instance has SMTP and they have an address. Not awaited. */
  const mailInvitation = async (from: User, to: string, role?: 'editor' | 'viewer') => {
    if (!mail || !from.email) return;
    if (!(await inviteMails.take(to))) return;
    const [row] = withEmails(
      await sql<{ email: Buffer | null; locale: string }[]>`
        select email_enc as email, locale from users where id = ${to}`,
    );
    if (!row?.email) return;
    await emailInvitation(mail, config.appUrl, {
      to: row.email,
      locale: row.locale,
      from: from.email,
      // (6p0xZrPZ) A viewer is invited to watch (a routine), not to a list to work in
      ...(role === 'viewer' ? { what: 'watch' as const } : {}),
    });
  };

  return (
    new Hono()
      .put(
        '/identity',
        requireUser,
        bodyLimit({ maxSize: 4096 }),
        vValidator('json', IdentitySchema),
        async (c) => {
          const { publicKey, kemPublicKey, protocol } = c.req.valid('json');
          // A build from before the identity reset (M51bVT2d) would register its old key, and the
          // server keeps the first one: it's told to update instead.
          if ((protocol ?? 0) < SYNC_PROTOCOL) return c.json({ error: 'update' }, 426);
          await putIdentity(sql, c.var.user.id, publicKey, kemPublicKey);
          // Someone invited this address to a list before it had a key (pending shares).
          const inviters = await pendingInviters(sql, c.var.user.id, discovery);
          if (inviters.length) feed.notify(inviters);
          return c.body(null, 204);
        },
      )
      .get('/users', requireUser, async (c) => {
        if (!(await lookups.take(c.var.user.id)))
          return c.json({ error: 'too_many_attempts' }, 429);
        const email = v.safeParse(EmailSchema, c.req.query('email') ?? '');
        if (!email.success) return c.json({ error: 'invalid_email' }, 400);
        const user = await findUser(sql, email.output, c.var.user.id, discovery);
        if (!user) return c.json({ error: 'not_found' }, 404);
        return c.json<UserInfo>(user, 200);
      })
      .get('/spaces/:id/members', requireUser, idParams(IdParam), async (c) =>
        c.json<MembersResponse>(
          await members(sql, c.req.valid('param').id, c.var.user.id, discovery),
          200,
        ),
      )
      .post(
        '/spaces/:id/shares',
        requireUser,
        bodyLimit({ maxSize: MAX_SHARE_SEALED + 1024 }),
        vValidator('json', ShareRequestSchema),
        idParams(IdParam),
        async (c) => {
          const req = c.req.valid('json');
          if (req.kind === 'invite' && (await mustConfirm(c.var.user, req.to)))
            return c.json({ error: 'email_unconfirmed' }, 403);
          if (req.kind === 'invite' && !(await invites.take(c.var.user.id)))
            return c.json({ error: 'too_many_invites' }, 429);
          if (req.kind === 'profile' && !(await profileShares.take(c.var.user.id)))
            return c.json({ error: 'too_many_profile_shares' }, 429);
          await share(sql, c.req.valid('param').id, c.var.user.id, req);
          feed.notify([req.to], undefined, c.var.user.id);
          if (req.kind === 'invite')
            void mailInvitation(c.var.user, req.to, req.role).catch((err: unknown) =>
              // Not the address: it's personal data.
              console.warn('invitation email failed:', (err as Error).message),
            );
          return c.body(null, 204);
        },
      )
      // Invites an address nobody with a confirmed email and a key uses yet (pending-shares.ts).
      .post(
        '/spaces/:id/pending',
        requireUser,
        bodyLimit({ maxSize: 1024 }),
        vValidator('json', PendingInviteSchema),
        idParams(IdParam),
        async (c) => {
          const { email, locale } = c.req.valid('json');
          const res = await invitePending(
            c.var.user,
            { space: c.req.valid('param').id },
            email,
            locale,
          );
          if ('error' in res) return c.json({ error: res.error }, res.status);
          return c.json<PendingInviteResult>(res, 200);
        },
      )
      // The same for a group (gpdH6hma): its owner invites an address to it.
      .post(
        '/groups/:id/pending',
        requireUser,
        bodyLimit({ maxSize: 1024 }),
        vValidator('json', PendingInviteSchema),
        idParams(IdParam),
        async (c) => {
          const { email, locale } = c.req.valid('json');
          const res = await invitePending(
            c.var.user,
            { group: c.req.valid('param').id },
            email,
            locale,
          );
          if ('error' in res) return c.json({ error: res.error }, res.status);
          return c.json<PendingInviteResult>(res, 200);
        },
      )
      .delete(
        '/groups/:id/pending/:pending',
        requireUser,
        idParams(v.object({ id: UuidSchema, pending: UuidSchema })),
        async (c) => {
          const { id, pending } = c.req.valid('param');
          await withdrawPendingGroup(sql, id, c.var.user.id, pending);
          return c.body(null, 204);
        },
      )
      .delete(
        '/spaces/:id/pending/:pending',
        requireUser,
        idParams(v.object({ id: UuidSchema, pending: UuidSchema })),
        async (c) => {
          const { id, pending } = c.req.valid('param');
          await withdrawPending(sql, id, c.var.user.id, pending);
          return c.body(null, 204);
        },
      )
      .delete(
        '/spaces/:id/members/:user',
        requireUser,
        idParams(v.object({ id: UuidSchema, user: UuidSchema })),
        async (c) => {
          const { id, user } = c.req.valid('param');
          feed.notify(
            await removeMember(sql, id, c.var.user.id, user),
            c.var.sessionId,
            c.var.user.id,
          );
          return c.body(null, 204);
        },
      )
      // The owner makes someone in the list (or invited) an editor or a viewer (6p0xZrPZ).
      .put(
        '/spaces/:id/members/:user',
        requireUser,
        bodyLimit({ maxSize: 1024 }),
        vValidator('json', RoleRequestSchema),
        idParams(v.object({ id: UuidSchema, user: UuidSchema })),
        async (c) => {
          const { id, user } = c.req.valid('param');
          feed.notify(
            await setRole(sql, id, c.var.user.id, user, c.req.valid('json').role),
            c.var.sessionId,
            c.var.user.id,
          );
          return c.body(null, 204);
        },
      )
      .post(
        '/spaces/:id/owner',
        requireUser,
        bodyLimit({ maxSize: 1024 }),
        vValidator('json', OwnerRequestSchema),
        idParams(IdParam),
        async (c) => {
          const { id } = c.req.valid('param');
          const { protocol, to } = c.req.valid('json');
          // Apps that don't say include those from before owner records, which hand a list over
          // without first telling the members whose new keys to take: they'd leave the new
          // owner's keys unread (uzCAxe9z). Updated, they say.
          if ((protocol ?? 0) < SYNC_PROTOCOL) return c.json({ error: 'update' }, 426);
          feed.notify(await makeOwner(sql, id, c.var.user.id, to), c.var.sessionId, c.var.user.id);
          return c.body(null, 204);
        },
      )
      // The owner made a new key version after a member left (`spaces[].rekey` in pulls): clears
      // the mark, unless another member left after the one the app saw.
      .delete(
        '/spaces/:id/rekey',
        requireUser,
        idParams(IdParam),
        vValidator('query', v.object({ seen: v.pipe(v.string(), v.isoTimestamp()) })),
        async (c) => {
          const ok = await rekeyed(
            sql,
            c.req.valid('param').id,
            c.var.user.id,
            new Date(c.req.valid('query').seen),
          );
          return ok ? c.body(null, 204) : c.json({ error: 'not_found' }, 404);
        },
      )
      .get('/shares', requireUser, async (c) => {
        const shares = await incoming(sql, c.var.user.id);
        // Without user discovery: invitations by email that wait for the user's yes.
        if (discovery) return c.json<SharesResponse>({ shares }, 200);
        return c.json<SharesResponse>(
          { shares, requests: await shareRequests(sql, c.var.user.id) },
          200,
        );
      })
      // A share request (no user discovery; yHxA385P): accepting tells the inviter's devices the
      // account, which then send the list's keys; declining tells nobody anything.
      .post(
        '/shares/requests/:id/:answer',
        requireUser,
        idParams(v.object({ id: UuidSchema, answer: v.picklist(['accept', 'decline']) })),
        async (c) => {
          const { id, answer } = c.req.valid('param');
          const inviters = await answerRequest(sql, c.var.user.id, id, answer);
          if (inviters.length) feed.notify(inviters);
          // The user's other devices: the shares tag changed.
          feed.notify([c.var.user.id], c.var.sessionId, c.var.user.id);
          return c.body(null, 204);
        },
      )
      .post('/shares/:id/accept', requireUser, idParams(IdParam), async (c) => {
        feed.notify(
          await accept(sql, c.req.valid('param').id, c.var.user.id),
          c.var.sessionId,
          c.var.user.id,
        );
        return c.body(null, 204);
      })
      .delete('/shares/:id', requireUser, idParams(IdParam), async (c) => {
        await decline(sql, c.req.valid('param').id, c.var.user.id);
        // The user's other devices: their pull's shares tag changed, the invitation goes there too.
        feed.notify([c.var.user.id], c.var.sessionId, c.var.user.id);
        return c.body(null, 204);
      })
  );
}
