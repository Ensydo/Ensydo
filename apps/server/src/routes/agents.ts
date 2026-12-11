import { vValidator } from '@hono/valibot-validator';
import {
  AgentFeedbackSchema,
  AgentLoginSchema,
  AgentPairingSchema,
  CreateAgentSchema,
  UuidSchema,
  type AgentInfo,
  type AgentLoginResponse,
} from '@ensydo/core/protocol';
import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import * as v from 'valibot';
import {
  createAgent,
  deleteAgent,
  isAgentOf,
  listAgents,
  setAgentFeedback,
  signOutAgent,
} from '../agents';
import { createSession } from '../auth';
import { SharedLimiter } from '../limits';
import { signInAdded } from './auth';
import { idParams, type RouteContext } from './context';

const PAIRING_TTL_MS = 10 * 60_000;

const IdParam = v.object({ id: UuidSchema });
const SessionParam = v.object({ id: UuidSchema, session: UuidSchema });

/**
 * A person's agents (src/agents.ts) and pairing them (docs/decisions.md): the owner's
 * client opens a code with the agent's master key sealed under the code's key, and `auth`, the
 * code's other key; the agent's machine redeems `auth` once for a session and the sealed key.
 * The server keeps only the SHA-256 of `auth`, in `handshakes` (kind `pairing`, 10 minutes) like
 * device links, so the agent may redeem it on another server instance. A paired agent opens the
 * owner's lists for as long as its session lasts, so making an agent or a code needs a fresh
 * sign-in (requireRecentAuth), and the owner hears about a pairing by email.
 */
export function agentRoutes({
  config,
  sql,
  mail,
  feed,
  counter,
  requireUser,
  requireHuman,
  requireRecentAuth,
  clientIp,
}: RouteContext) {
  const dropFor = (agentId: string) =>
    sql`delete from handshakes where kind = 'pairing' and agent_id = ${agentId}`;
  const hash = (auth: string) => createHash('sha256').update(auth).digest('hex');
  /** Redeeming codes, per client address: a code can't be guessed, but nobody should try. */
  const attempts = new SharedLimiter(counter, 'agent-pairing', 30, 15 * 60_000);

  return (
    new Hono()
      .get('/agents', requireUser, requireHuman, async (c) => {
        const pairings = await sql<{ agent_id: string; expires_at: Date }[]>`
          select agent_id, expires_at from handshakes
          where kind = 'pairing' and user_id = ${c.var.user.id} and expires_at > now()`;
        const open = new Map(pairings.map((p) => [p.agent_id, p.expires_at]));
        const agents = await listAgents(sql, c.var.user.id);
        c.header('cache-control', 'no-store');
        return c.json<{ agents: AgentInfo[] }>(
          {
            agents: agents.map((a) => {
              const expires = open.get(a.id);
              return { ...a, pairingExpiresAt: expires ? expires.toISOString() : null };
            }),
          },
          200,
        );
      })

      .post(
        '/agents',
        requireUser,
        requireHuman,
        requireRecentAuth,
        bodyLimit({ maxSize: 4096 }),
        vValidator('json', CreateAgentSchema),
        async (c) => {
          const id = await createAgent(sql, c.var.user.id, c.req.valid('json'));
          return c.json<{ id: string }>({ id }, 201);
        },
      )

      // Removing an agent; the owner's client rotates the keys of the lists it was in first.
      .delete('/agents/:id', requireUser, requireHuman, idParams(IdParam), async (c) => {
        const { id } = c.req.valid('param');
        const notify = await deleteAgent(sql, c.var.user.id, id);
        if (!notify) return c.json({ error: 'not_found' }, 404);
        await dropFor(id);
        feed.notify(notify, c.var.sessionId, c.var.user.id);
        return c.body(null, 204);
      })

      // Signs the agent out everywhere: it needs a new code to work again.
      .delete('/agents/:id/sessions', requireUser, requireHuman, idParams(IdParam), async (c) => {
        const { id } = c.req.valid('param');
        if (!(await signOutAgent(sql, c.var.user.id, id)))
          return c.json({ error: 'not_found' }, 404);
        return c.body(null, 204);
      })

      // Signs the agent out on one machine (one of its sessions).
      .delete(
        '/agents/:id/sessions/:session',
        requireUser,
        requireHuman,
        idParams(SessionParam),
        async (c) => {
          const { id, session } = c.req.valid('param');
          if (!(await signOutAgent(sql, c.var.user.id, id, session)))
            return c.json({ error: 'not_found' }, 404);
          return c.body(null, 204);
        },
      )

      // Settings › External access: an admin lets their agent read feedback and write drafts (a
      // person signed in themselves: never an agent or an API key). Servers that take feedback.
      .put(
        '/agents/:id/feedback',
        requireUser,
        requireHuman,
        bodyLimit({ maxSize: 1024 }),
        idParams(IdParam),
        vValidator('json', AgentFeedbackSchema),
        async (c) => {
          if (!config.feedback || !c.var.user.admin) return c.json({ error: 'not_admin' }, 403);
          const { id } = c.req.valid('param');
          if (!(await setAgentFeedback(sql, c.var.user.id, id, c.req.valid('json').on)))
            return c.json({ error: 'not_found' }, 404);
          return c.body(null, 204);
        },
      )

      .post(
        '/agents/:id/pairing',
        requireUser,
        requireHuman,
        requireRecentAuth,
        bodyLimit({ maxSize: 8192 }),
        idParams(IdParam),
        vValidator('json', AgentPairingSchema),
        async (c) => {
          const { id } = c.req.valid('param');
          if (!(await isAgentOf(sql, id, c.var.user.id)))
            return c.json({ error: 'not_found' }, 404);
          await sql`delete from handshakes where kind = 'pairing' and expires_at < now()`;
          await dropFor(id);
          const { auth, sealed } = c.req.valid('json');
          const [row] = await sql<{ expires_at: Date }[]>`
            insert into handshakes (kind, id, user_id, agent_id, data, expires_at)
            values ('pairing', ${hash(auth)}, ${c.var.user.id}, ${id}, ${sql.json(sealed)},
              now() + ${PAIRING_TTL_MS} * interval '1 millisecond')
            returning expires_at`;
          return c.json({ expiresAt: row!.expires_at.toISOString() }, 201);
        },
      )

      .delete('/agents/:id/pairing', requireUser, requireHuman, idParams(IdParam), async (c) => {
        const { id } = c.req.valid('param');
        if (await isAgentOf(sql, id, c.var.user.id)) await dropFor(id);
        return c.body(null, 204);
      })

      // The agent's machine: a code for a session, once.
      .post(
        '/auth/agent',
        bodyLimit({ maxSize: 1024 }),
        vValidator('json', AgentLoginSchema),
        async (c) => {
          if (!(await attempts.take(clientIp(c) ?? 'unknown')))
            return c.json({ error: 'too_many_attempts' }, 429);
          const [row] = await sql<
            {
              agent_id: string;
              user_id: string;
              data: AgentLoginResponse['sealed'];
              live: boolean;
            }[]
          >`
            delete from handshakes
            where kind = 'pairing' and id = ${hash(c.req.valid('json').auth)}
            returning agent_id, user_id, data, expires_at > now() as live`;
          if (!row?.live) return c.json({ error: 'invalid_code' }, 404);
          const pairing = { agentId: row.agent_id, ownerId: row.user_id, sealed: row.data };
          // Still the owner's agent (not removed meanwhile)?
          if (!(await isAgentOf(sql, pairing.agentId, pairing.ownerId)))
            return c.json({ error: 'invalid_code' }, 404);
          const token = await createSession(
            sql,
            pairing.agentId,
            c.req.header('user-agent') ?? null,
          );
          signInAdded(
            sql,
            mail,
            config.appUrl,
            pairing.ownerId,
            { kind: 'agent' },
            c.req.header('user-agent'),
          );
          c.header('cache-control', 'no-store');
          return c.json<AgentLoginResponse>(
            { token, userId: pairing.agentId, sealed: pairing.sealed },
            200,
          );
        },
      )
  );
}
