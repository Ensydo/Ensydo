import { vValidator } from '@hono/valibot-validator';
import {
  DeviceLinkCreateSchema,
  DeviceLinkSealedSchema,
  type DeviceLinkKey,
  type DeviceLinkState,
} from '@ensydo/core/protocol';
import { randomBytes } from 'node:crypto';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import * as v from 'valibot';
import type { Sql } from '../db';
import type { RouteContext } from './context';

const LINK_TTL_MS = 10 * 60_000;
/** Open links per user at most: a device asks for one at a time. */
const MAX_PER_USER = 5;

/**
 * Adding a device from an unlocked one (docs/architecture.md, "Adding a device"; device link v2,
 * oy3ABmLw): the new device, signed in but locked, opens a link with a fresh X-Wing public key and
 * shows the link's ID and the key's hash as a QR code. The unlocked device (same user) fetches the
 * key here, checks it against the hash, seals the master key to it and posts that; the new device
 * fetches it once. The server only relays: a key of its own wouldn't match the hash in the QR
 * code. In `handshakes` (kind `link`; data `{ key?, sealed? }`), so the devices may reach
 * different server instances.
 */
/**
 * A new link for the user's next device (POST /links, with its key; and the app's sign-in from a
 * browser, without: the browser has the app's key from the sign-in URL).
 */
export async function createLink(sql: Sql, userId: string, publicKey?: string): Promise<string> {
  await sql`delete from handshakes where kind = 'link' and expires_at < now()`;
  const id = randomBytes(16).toString('base64url');
  await sql`
    insert into handshakes (kind, id, user_id, data, expires_at)
    values ('link', ${id}, ${userId}, ${sql.json(publicKey ? { key: publicKey } : {})},
      now() + ${LINK_TTL_MS} * interval '1 millisecond')`;
  return id;
}

export function linkRoutes({ sql, requireUser }: RouteContext) {
  const IdParam = vValidator('param', v.object({ id: v.pipe(v.string(), v.regex(/^[\w-]{22}$/)) }));
  /** The user's link: undefined if unknown, expired or someone else's (same answer for all). */
  const find = async (id: string, userId: string) => {
    const [l] = await sql<{ data: { key?: string; sealed?: string } | null }[]>`
      select data from handshakes
      where kind = 'link' and id = ${id} and user_id = ${userId} and expires_at > now()`;
    return l && { key: l.data?.key ?? null, sealed: l.data?.sealed ?? null };
  };

  return (
    new Hono()
      .post(
        '/links',
        requireUser,
        bodyLimit({ maxSize: 4096 }),
        vValidator('json', DeviceLinkCreateSchema),
        async (c) => {
          const userId = c.var.user.id;
          await sql`delete from handshakes where kind = 'link' and expires_at < now()`;
          const [open] = await sql<{ n: number }[]>`
          select count(*)::int as n from handshakes where kind = 'link' and user_id = ${userId}`;
          if (open!.n >= MAX_PER_USER) return c.json({ error: 'too_many_attempts' }, 429);
          const id = await createLink(sql, userId, c.req.valid('json').publicKey);
          return c.json({ id, expiresIn: LINK_TTL_MS / 1000 }, 201);
        },
      )

      // The unlocked device fetches the new device's key, to check it against the QR code's hash.
      .get('/links/:id/key', requireUser, IdParam, async (c) => {
        const link = await find(c.req.valid('param').id, c.var.user.id);
        if (!link?.key || link.sealed) return c.json({ error: 'not_found' }, 404);
        c.header('cache-control', 'no-store');
        return c.json<DeviceLinkKey>({ publicKey: link.key });
      })

      // The new device asks until the key is there; it gets it once, with the user's identity
      // public key to check it against.
      .get('/links/:id', requireUser, IdParam, async (c) => {
        const { id } = c.req.valid('param');
        const link = await find(id, c.var.user.id);
        if (!link) return c.json({ error: 'not_found' }, 404);
        c.header('cache-control', 'no-store');
        if (!link.sealed) return c.json<DeviceLinkState>({ sealed: null });
        // Once: of two concurrent fetches, only the one that deletes it gets the key.
        const gone = await sql`
          delete from handshakes where kind = 'link' and id = ${id} and data ? 'sealed'
          returning id`;
        if (!gone.length) return c.json({ error: 'not_found' }, 404);
        const [row] = await sql<{ public_key: string }[]>`
          select public_key from user_keys where user_id = ${c.var.user.id}`;
        return c.json<DeviceLinkState>({ sealed: link.sealed, identity: row?.public_key ?? null });
      })

      // The unlocked device hands over the sealed key (once).
      .put(
        '/links/:id',
        requireUser,
        bodyLimit({ maxSize: 4096 }),
        IdParam,
        vValidator('json', v.object({ sealed: DeviceLinkSealedSchema })),
        async (c) => {
          const { id } = c.req.valid('param');
          const link = await find(id, c.var.user.id);
          if (!link) return c.json({ error: 'not_found' }, 404);
          const set = await sql`
            update handshakes
            set data = coalesce(data, '{}'::jsonb) || ${sql.json({ sealed: c.req.valid('json').sealed })}
            where kind = 'link' and id = ${id} and not coalesce(data ? 'sealed', false)
            returning id`;
          if (!set.length) return c.json({ error: 'conflict' }, 409);
          return c.body(null, 204);
        },
      )

      .delete('/links/:id', requireUser, IdParam, async (c) => {
        const { id } = c.req.valid('param');
        await sql`
          delete from handshakes where kind = 'link' and id = ${id} and user_id = ${c.var.user.id}`;
        return c.body(null, 204);
      })
  );
}
