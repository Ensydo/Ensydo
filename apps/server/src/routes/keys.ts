import { vValidator } from '@hono/valibot-validator';
import {
  PutKeysSchema,
  SessionKeySchema,
  UuidSchema,
  type KeyBlob,
  type KeysResponse,
} from '@ensydo/core/protocol';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import * as v from 'valibot';
import { loginSlotKdf, sameKdf } from '@ensydo/core';
import {
  getLocalKey,
  listSessions,
  loginKdfOf,
  recentlyAuthed,
  revokeOtherSessions,
  revokeSession,
  setLocalKey,
} from '../auth';
import type { RouteContext } from './context';

/** The encrypted key blob, the session-bound local key, and the user's sessions. */
export function keyRoutes({ sql, requireUser, requireHuman, requireRecentAuth }: RouteContext) {
  return (
    new Hono()
      .get('/keys', requireUser, async (c) => {
        const [row] = await sql<{ blob: KeyBlob; rev: number }[]>`
        select blob, rev from key_blobs where user_id = ${c.var.user.id}`;
        if (!row) return c.json({ error: 'not_found' }, 404);
        return c.json<KeysResponse>({ blob: row.blob, rev: row.rev }, 200);
      })

      .put(
        '/keys',
        requireUser,
        // An agent has no key blob: its owner keeps its master key.
        requireHuman,
        bodyLimit({ maxSize: 16 * 1024 }),
        vValidator('json', PutKeysSchema),
        async (c) => {
          const { rev } = c.req.valid('json');
          let { blob } = c.req.valid('json');
          // Replacing the blob can lock the user out of their recovery key, so the session must
          // have proven its user just now; creating the first one (rev 0) is part of signing up.
          if (rev !== 0 && !recentlyAuthed({ authedAt: c.var.authedAt }))
            return c.json({ error: 'reauth_required' }, 403);
          const slot = blob.passphrase;
          if ('login' in slot) {
            // A login slot is only on the account's login parameters: on others the password
            // wouldn't open it at the next login. An older app sends the stored
            // slot back without its `kdf` (it doesn't know it): the same slot, kept as it was.
            // Anything else (that app wrapping it again with 64 MiB keys) is refused.
            const want = await loginKdfOf(sql, c.var.user.id);
            if (!sameKdf(loginSlotKdf(slot), want)) {
              const [row] = await sql<{ blob: KeyBlob }[]>`
                select blob from key_blobs where user_id = ${c.var.user.id}`;
              const stored = row?.blob.passphrase;
              if (
                !slot.kdf &&
                stored &&
                'login' in stored &&
                stored.nonce === slot.nonce &&
                stored.ciphertext === slot.ciphertext
              )
                blob = { ...blob, passphrase: { ...slot, kdf: want } };
              else return c.json({ error: 'login_kdf' }, 409);
            }
          }
          // rev 0 creates the blob; otherwise the client must have seen the current version, so
          // two devices can't silently overwrite each other's passphrase change.
          const rows =
            rev === 0
              ? await sql`
              insert into key_blobs (user_id, blob) values (${c.var.user.id}, ${sql.json(blob)})
              on conflict (user_id) do nothing returning rev`
              : await sql`
              update key_blobs set blob = ${sql.json(blob)}, rev = rev + 1, updated_at = now()
              where user_id = ${c.var.user.id} and rev = ${rev} returning rev`;
          if (rows.length === 0) return c.json({ error: 'conflict' }, 409);
          return c.json({ rev: (rows[0] as { rev: number }).rev }, 200);
        },
      )

      // Session-bound unlock: the local key that decrypts the master key stored on this device.
      .get('/session/key', requireUser, async (c) => {
        c.header('cache-control', 'no-store');
        const key = await getLocalKey(sql, c.var.token);
        if (!key) return c.json({ error: 'not_found' }, 404);
        return c.json({ key: key.toString('base64') }, 200);
      })

      .put(
        '/session/key',
        requireUser,
        bodyLimit({ maxSize: 1024 }),
        vValidator('json', SessionKeySchema),
        async (c) => {
          await setLocalKey(sql, c.var.token, Buffer.from(c.req.valid('json').key, 'base64'));
          return c.body(null, 204);
        },
      )

      // Whether the session proved its user recently enough for a sign-in change (204), or must
      // first (403 reauth_required): Settings asks before it sends the browser off to link a login.
      .get('/session/recent', requireUser, requireHuman, requireRecentAuth, (c) =>
        c.body(null, 204),
      )

      .get('/sessions', requireUser, async (c) =>
        c.json(await listSessions(sql, c.var.user.id, c.var.sessionId)),
      )

      // Settings › "Log out all other devices" (nLGOWYoo): every session but this one, API keys'
      // and agents' too stay (they have their own lists). Says how many ended.
      .delete('/sessions', requireUser, requireHuman, async (c) =>
        c.json({ ended: await revokeOtherSessions(sql, c.var.user.id, c.var.sessionId) }, 200),
      )

      .delete(
        '/sessions/:id',
        requireUser,
        requireHuman,
        vValidator('param', v.object({ id: UuidSchema })),
        async (c) => {
          const ok = await revokeSession(sql, c.var.user.id, c.req.valid('param').id);
          return ok ? c.body(null, 204) : c.json({ error: 'not_found' }, 404);
        },
      )
  );
}
