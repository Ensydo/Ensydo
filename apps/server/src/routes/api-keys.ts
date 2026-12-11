import { vValidator } from '@hono/valibot-validator';
import {
  ApiKeyLoginSchema,
  CreateApiKeySchema,
  UuidSchema,
  type ApiKeyInfo,
  type ApiKeyLoginResponse,
} from '@ensydo/core/protocol';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import * as v from 'valibot';
import { createApiKey, deleteApiKey, listApiKeys, useApiKey } from '../api-keys';
import { createSession } from '../auth';
import { signInAdded } from './auth';
import { SharedLimiter } from '../limits';
import { idParams, type RouteContext } from './context';

const IdParam = v.object({ id: UuidSchema });

/**
 * Account API keys (src/api-keys.ts, docs/decisions.md). Only a person signed in
 * themselves manages them (requireHuman: not an agent, not a session made with a key); a script
 * logs in with `auth` and gets a session for the key's person and the sealed master key. A key
 * is a way in that outlives the session that made it, so making one needs a fresh sign-in
 * (requireRecentAuth) and the person hears about it by email, like a new passkey.
 */
export function apiKeyRoutes({
  config,
  sql,
  mail,
  counter,
  requireUser,
  requireHuman,
  requireRecentAuth,
  clientIp,
}: RouteContext) {
  /** Logins with a key, per client address: a key can't be guessed, but nobody should try. */
  const attempts = new SharedLimiter(counter, 'api-key-login', 30, 15 * 60_000);

  return (
    new Hono()
      .get('/api-keys', requireUser, requireHuman, async (c) => {
        c.header('cache-control', 'no-store');
        return c.json<{ keys: ApiKeyInfo[] }>({ keys: await listApiKeys(sql, c.var.user.id) }, 200);
      })

      .post(
        '/api-keys',
        requireUser,
        requireHuman,
        requireRecentAuth,
        bodyLimit({ maxSize: 8192 }),
        vValidator('json', CreateApiKeySchema),
        async (c) => {
          const key = c.req.valid('json');
          if (!(await createApiKey(sql, c.var.user.id, key)))
            return c.json({ error: 'conflict' }, 409);
          signInAdded(
            sql,
            mail,
            config.appUrl,
            c.var.user.id,
            { kind: 'api_key' },
            c.req.header('user-agent'),
          );
          return c.json<{ id: string }>({ id: key.id }, 201);
        },
      )

      // Revoking: the key and every session made with it end at once.
      .delete('/api-keys/:id', requireUser, requireHuman, idParams(IdParam), async (c) => {
        const ok = await deleteApiKey(sql, c.var.user.id, c.req.valid('param').id);
        return ok ? c.body(null, 204) : c.json({ error: 'not_found' }, 404);
      })

      // A script logs in with its key.
      .post(
        '/auth/key',
        bodyLimit({ maxSize: 1024 }),
        vValidator('json', ApiKeyLoginSchema),
        async (c) => {
          if (!(await attempts.take(clientIp(c) ?? 'unknown')))
            return c.json({ error: 'too_many_attempts' }, 429);
          const key = await useApiKey(sql, c.req.valid('json').auth);
          // 404 like a used pairing code (clients take a 401 for an ended session).
          if (!key) return c.json({ error: 'invalid_key' }, 404);
          const token = await createSession(
            sql,
            key.userId,
            c.req.header('user-agent') ?? null,
            false,
            key.id,
          );
          c.header('cache-control', 'no-store');
          return c.json<ApiKeyLoginResponse>(
            { token, userId: key.userId, keyId: key.id, sealed: key.sealed },
            200,
          );
        },
      )
  );
}
