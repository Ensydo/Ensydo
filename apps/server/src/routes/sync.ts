import {
  ForgetRequestSchema,
  IDENTITY_EPOCH,
  MAX_PUSH_BODY,
  PullRequestSchema,
  PushRequestSchema,
  SYNC_PROTOCOL,
  type PullResponse,
} from '@ensydo/core/protocol';
import { RECORD_FORMAT_VERSION } from '@ensydo/core';
import { decodeWire, encodeWire, WIRE_TYPE } from '@ensydo/core/wire';
import { Hono, type Context } from 'hono';
import { discoveryOn } from '../config';
import * as v from 'valibot';
import { createMiddleware } from 'hono/factory';
import { streamSSE } from 'hono/streaming';
import { findSession } from '../auth';
import { largeBody } from '../body-limit';
import { RateLimiter } from '../limits';
import { pausedSpaces } from '../billing';
import { DEFAULT_LIMITS, RecordQuota, WRITE_WINDOW_MS } from '../quotas';
import { mediaType } from '../origin';
import { reconnectMs } from '../events';
import { forget, pull, push, PushRejected } from '../sync';
import type { RouteContext } from './context';

/**
 * Refuses bodies that aren't sent as MessagePack. Its type isn't one a form or a no-cors fetch
 * may send, so other pages can't post one without a CORS preflight (origin.ts).
 */
const wireBody = createMiddleware(async (c, next) => {
  if (mediaType(c.req.header('content-type')) !== WIRE_TYPE)
    return c.json({ error: 'unsupported_media_type' }, 415);
  await next();
});

/**
 * A MessagePack body (wire.ts) as `schema`, or undefined if it isn't one. Not valibot's issues
 * in the answer: for a big push they were too long a string to send, and it went out as a 500.
 */
async function readWire<S extends v.GenericSchema>(
  c: Context,
  schema: S,
): Promise<v.InferOutput<S> | undefined> {
  try {
    const result = v.safeParse(schema, decodeWire(new Uint8Array(await c.req.arrayBuffer())));
    return result.success ? result.output : undefined;
  } catch {
    return undefined;
  }
}

const wire = (c: Context, body: unknown) =>
  c.body(encodeWire(body), 200, { 'content-type': WIRE_TYPE });

/**
 * An app from before the current sync protocol (SYNC_PROTOCOL): it may write what this server no
 * longer takes (since 2, derived record IDs anyone can work out; since 3, member records and
 * shares made with identity keys from before the reset), so it syncs nothing until it's
 * updated. Its local changes wait on the device and go out after the update.
 */
const outdated = (c: Context, req: { protocol?: number | undefined }) =>
  (req.protocol ?? 0) < SYNC_PROTOCOL ? c.json({ error: 'update' }, 426) : null;

/** Pull, push, and the event stream that tells devices to sync. */
export function syncRoutes(
  { config, sql, mail, feed, requireUser }: RouteContext,
  eventPingMs: number,
  sessionCheckMs: number,
) {
  const limits = { ...DEFAULT_LIMITS, ...config.limits };
  /** Without user discovery, pending shares say nothing of the invitee before they accept */
  const discovery = discoveryOn(config, mail);
  const quota = new RecordQuota(limits);
  /** Records and bytes pushed per account: a runaway client or script can't churn the disk. */
  const writes = new RateLimiter(limits.writes, WRITE_WINDOW_MS);
  const writeBytes = new RateLimiter(limits.writeBytes, WRITE_WINDOW_MS);
  /**
   * Purges and list deletions per account, apart from `writes` so an account paused for writing
   * can still tidy up: each leaves a row (a tombstone, a deleted list's row) that no quota counts.
   */
  const deletions = new RateLimiter(limits.writes, WRITE_WINDOW_MS);
  return (
    new Hono()
      .post('/sync/pull', requireUser, wireBody, largeBody(1024 * 1024), async (c) => {
        const req = await readWire(c, PullRequestSchema);
        if (!req) return c.json({ error: 'invalid pull' }, 400);
        const old = outdated(c, req);
        if (old) return old;
        // Remember the session's protocol (one cheap statement, only when it changed).
        const sessionId = c.var.sessionId;
        if (sessionId)
          await sql`update sessions set sync_protocol = ${req.protocol ?? 0}
            where id = ${sessionId} and sync_protocol is distinct from ${req.protocol ?? 0}`;
        const page = await pull(sql, c.var.user.id, req.cursors, {
          epoch: req.epoch,
          discovery,
        });
        // Every key this server holds is of this generation (migration 037 forgot the others).
        return wire(c, { ...page, identity: IDENTITY_EPOCH, trash: true } satisfies PullResponse);
      })
      // Server-sent events: "sync" whenever another device changed something this user can see.
      .get('/sync/events', requireUser, (c) => {
        c.header('Cache-Control', 'no-store');
        c.header('X-Accel-Buffering', 'no');
        const token = c.var.token;
        return streamSSE(c, async (stream) => {
          let wake: (() => void) | undefined;
          let pending = false;
          let ended = false;
          const unsubscribe = feed.subscribe(c.var.user.id, c.var.sessionId, () => {
            pending = true;
            wake?.();
          });
          // Logout, revoked, account deleted: the stream ends at once (migration 050's trigger).
          const unwatch = feed.whenEnded(c.var.sessionId, () => {
            ended = true;
            wake?.();
          });
          stream.onAbort(() => {
            unsubscribe();
            unwatch();
            wake?.();
          });
          // Spread over the interval, so streams opened together (after a deploy) don't check
          // together every time.
          let checked = Date.now() - Math.random() * sessionCheckMs;
          try {
            // Once more now that it's watched: one that ended since requireUser's lookup.
            if (!(await findSession(sql, token))) return;
            await stream.writeSSE({ event: 'ready', data: '', retry: reconnectMs() });
            while (!stream.aborted && !ended) {
              if (!pending) {
                await new Promise<void>((resolve) => {
                  const timer = setTimeout(resolve, eventPingMs);
                  wake = () => {
                    clearTimeout(timer);
                    resolve();
                  };
                });
                wake = undefined;
              }
              if (stream.aborted || ended) break;
              if (pending) {
                pending = false;
                await stream.writeSSE({ event: 'sync', data: '' });
              } else {
                // Keep-alive. The session itself only every few minutes (cmMjtLZI: once per ping
                // was most of an idle stream's CPU): what ends it without a deleted row (expiry)
                // or a NOTIFY missed in a reconnect.
                // Pulls check it on every request, and the stream carries no content.
                if (Date.now() - checked >= sessionCheckMs) {
                  checked = Date.now();
                  if (!(await findSession(sql, token))) break;
                }
                await stream.writeSSE({ event: 'ping', data: '' });
              }
            }
          } finally {
            unsubscribe();
            unwatch();
          }
        });
      })

      .post('/sync/push', requireUser, wireBody, largeBody(MAX_PUSH_BODY), async (c) => {
        const req = await readWire(c, PushRequestSchema);
        if (!req) return c.json({ error: 'invalid push' }, 400);
        const old = outdated(c, req);
        if (old) return old;
        // An app from before the current record format (record-crypto.ts): update it.
        if (req.records.some((r) => r.ciphertext[0] !== RECORD_FORMAT_VERSION))
          return c.json({ error: 'old record format' }, 400);
        // Deletions first: a push they refuse doesn't spend the account's write budget.
        const deleting = (req.purges?.length ?? 0) + (req.delete_spaces?.length ?? 0);
        if (deleting && !deletions.take(c.var.user.id, Date.now(), deleting))
          return c.json({ error: 'too_many_writes' }, 429);
        if (req.records.length) {
          const now = Date.now();
          const bytes = req.records.reduce((n, r) => n + r.ciphertext.length, 0);
          const user = c.var.user.id;
          // Both counted, so neither lets through what the other refused.
          const ok = [
            writes.take(user, now, req.records.length),
            writeBytes.take(user, now, bytes),
          ];
          if (!ok.every(Boolean)) return c.json({ error: 'too_many_writes' }, 429);
        }
        // With billing on: records in lists whose owner's plan doesn't sync stay on the device.
        const paused = config.billing
          ? await pausedSpaces(sql, c.var.user.id, [...new Set(req.records.map((r) => r.space_id))])
          : new Set<string>();
        const kept = paused.size
          ? { ...req, records: req.records.filter((r) => !paused.has(r.space_id)) }
          : req;
        try {
          const pushed = await push(sql, c.var.user.id, kept, { quota, lists: limits.lists });
          const res = paused.size ? { ...pushed, paused: [...paused] } : pushed;
          if (res.accepted.length || res.purged.length || res.deleted_spaces.length) {
            // Everyone in the spaces this push changed (deleted spaces have no members left):
            // what push() wrote, never what it skipped or refused, so a push can't wake the
            // members of spaces the user may not write.
            const spaces = [...new Set([...res.accepted, ...res.purged].map((r) => r.space_id))];
            const members = spaces.length
              ? await sql<{ user_id: string }[]>`
                  select distinct user_id from space_members where space_id in ${sql(spaces)}`
              : [];
            feed.notify(
              new Set([c.var.user.id, ...members.map((m) => m.user_id)]),
              c.var.sessionId,
              c.var.user.id,
            );
            // And whoever has one of them open through its read-only link.
            if (spaces.length) {
              const linked = await sql<{ space_id: string }[]>`
                select space_id from view_links where space_id in ${sql(spaces)}`;
              feed.notifyViewers(linked.map((l) => l.space_id));
            }
          }
          return wire(c, res);
        } catch (err) {
          if (err instanceof PushRejected) return c.json({ error: err.message }, err.status);
          throw err;
        }
      })

      // Records whose copies moved to keyed IDs: deleted for good, without a tombstone.
      .post('/sync/forget', requireUser, wireBody, largeBody(1024 * 1024), async (c) => {
        const req = await readWire(c, ForgetRequestSchema);
        if (!req) return c.json({ error: 'invalid forget' }, 400);
        const old = outdated(c, req);
        if (old) return old;
        return wire(c, await forget(sql, c.var.user.id, req));
      })
  );
}
