import type { AgentInfo } from '@ensydo/core/protocol';
import type { Sql } from './db';
import { ShareError } from './sharing';

/**
 * Agents (docs/decisions.md): users owned by a person (`users.owner_id`), with no
 * login of their own. Their owner's client makes their master key and registers the public key
 * derived from it; they're added to lists like members and paired with a one-time code.
 */

/** Agents per person at most. */
export const MAX_AGENTS = 10;

/**
 * Makes an agent for `ownerId` with its identity public keys (X25519 and X-Wing): its user row and
 * personal space.
 */
export async function createAgent(
  sql: Sql,
  ownerId: string,
  keys: { publicKey: string; kemPublicKey: string },
): Promise<string> {
  return sql.begin(async (tx) => {
    // One at a time per owner, so two requests at once can't both pass the limit.
    await tx`select 1 from users where id = ${ownerId} for update`;
    const [{ n } = { n: 0 }] = await tx<{ n: number }[]>`
      select count(*)::int as n from users where owner_id = ${ownerId}`;
    if (n >= MAX_AGENTS) throw new ShareError('too_many_agents', 409);
    const [row] = await tx<{ id: string }[]>`
      insert into users (owner_id, email_verified) values (${ownerId}, false) returning id`;
    const id = row!.id;
    await tx`insert into spaces (id, kind) values (${id}, 'personal')`;
    await tx`insert into space_members (space_id, user_id, role) values (${id}, ${id}, 'owner')`;
    await tx`insert into user_keys (user_id, public_key, kem_public_key, kem_at)
      values (${id}, ${keys.publicKey}, ${keys.kemPublicKey}, now())`;
    return id;
  });
}

/** The person's agents, with where each is paired (its sessions). */
export async function listAgents(
  sql: Sql,
  ownerId: string,
): Promise<Omit<AgentInfo, 'pairingExpiresAt'>[]> {
  const rows = await sql<
    {
      id: string;
      public_key: string;
      created_at: Date;
      feedback_drafts: boolean;
      sessions: { id: string; createdAt: string; lastSeenAt: string; userAgent: string | null }[];
    }[]
  >`
    select u.id, k.public_key, u.created_at, u.feedback_drafts,
      coalesce((
        select json_agg(json_build_object('id', s.id, 'createdAt', s.created_at,
          'lastSeenAt', s.last_seen_at, 'userAgent', s.user_agent) order by s.last_seen_at desc)
        from sessions s where s.user_id = u.id and s.expires_at > now()
      ), '[]'::json) as sessions
    from users u join user_keys k on k.user_id = u.id
    where u.owner_id = ${ownerId} order by u.created_at`;
  return rows.map((r) => ({
    id: r.id,
    publicKey: r.public_key,
    createdAt: r.created_at.toISOString(),
    feedbackDrafts: r.feedback_drafts,
    sessions: r.sessions.map((s) => ({
      ...s,
      createdAt: new Date(s.createdAt).toISOString(),
      lastSeenAt: new Date(s.lastSeenAt).toISOString(),
    })),
  }));
}

/** Whether `agentId` is one of `ownerId`'s agents. */
export async function isAgentOf(sql: Sql, agentId: string, ownerId: string): Promise<boolean> {
  const [row] = await sql`select 1 from users where id = ${agentId} and owner_id = ${ownerId}`;
  return !!row;
}

/**
 * Ends the agent's sessions, or only `sessionId` (one machine): pair it again with a new code.
 * False if it isn't the owner's agent (or that session isn't the agent's).
 */
export async function signOutAgent(
  sql: Sql,
  ownerId: string,
  agentId: string,
  sessionId?: string,
): Promise<boolean> {
  if (!(await isAgentOf(sql, agentId, ownerId))) return false;
  if (sessionId === undefined) {
    await sql`delete from sessions where user_id = ${agentId}`;
    return true;
  }
  const rows = await sql`
    delete from sessions where user_id = ${agentId} and id = ${sessionId} returning id`;
  return rows.length > 0;
}

/**
 * Deletes an agent: its sessions, memberships and shares, its personal and profile spaces. Lists
 * it owns (a converted account) pass to its owner if they're a member, else they're deleted like
 * an owner deletes a list. Returns the users to notify (everyone in a space with it), or null if
 * it isn't the owner's agent.
 */
export async function deleteAgent(
  sql: Sql,
  ownerId: string,
  agentId: string,
): Promise<string[] | null> {
  return sql.begin(async (tx) => {
    const [agent] = await tx`
      select 1 from users where id = ${agentId} and owner_id = ${ownerId} for update`;
    if (!agent) return null;
    const notify = await tx<{ user_id: string }[]>`
      select distinct m2.user_id from space_members m
      join space_members m2 on m2.space_id = m.space_id
      where m.user_id = ${agentId} and m2.user_id <> ${agentId}`;
    const owned = await tx<{ id: string; kind: string }[]>`
      select s.id, s.kind from spaces s join space_members m on m.space_id = s.id
      where m.user_id = ${agentId} and m.role = 'owner' and s.deleted_at is null
      for update of s`;
    for (const s of owned) {
      if (s.kind === 'list') {
        // Under the lock, which removeMember takes too: the person can't leave it meanwhile.
        const promoted = await tx`update space_members set role = 'owner'
          where space_id = ${s.id} and user_id = ${ownerId} returning user_id`;
        if (promoted.length) continue;
      }
      await tx`delete from records where space_id = ${s.id}`;
      await tx`delete from space_members where space_id = ${s.id}`;
      // Personal and profile spaces go; a list's row stays, so offline pushes can't recreate it.
      if (s.kind === 'list') await tx`update spaces set deleted_at = now() where id = ${s.id}`;
      else await tx`delete from spaces where id = ${s.id}`;
    }
    await tx`delete from users where id = ${agentId}`;
    return notify.map((r) => r.user_id);
  });
}

/**
 * Lets an admin's agent read feedback and write reply drafts, or stops it (never send). False if it isn't the owner's agent.
 */
export async function setAgentFeedback(
  sql: Sql,
  ownerId: string,
  agentId: string,
  on: boolean,
): Promise<boolean> {
  const rows = await sql`
    update users set feedback_drafts = ${on}
    where id = ${agentId} and owner_id = ${ownerId} returning id`;
  return rows.length > 0;
}
