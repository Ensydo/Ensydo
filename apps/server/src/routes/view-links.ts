import { vValidator } from '@hono/valibot-validator';
import {
  MAX_VIEW_LINK_SEALED,
  UuidSchema,
  ViewLinkCreateSchema,
  ViewLinkTokenSchema,
  ViewLinkUpdateSchema,
  type ViewLinkInfo,
} from '@ensydo/core/protocol';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { streamSSE } from 'hono/streaming';
import * as v from 'valibot';
import { reconnectMs, viewerKey } from '../events';
import { FileError, getListFile } from '../files';
import { SharedLimiter } from '../limits';
import {
  countOpen,
  createLink,
  deleteLink,
  findLink,
  linkOf,
  updateLink,
  viewPage,
} from '../view-links';
import { idParams, type RouteContext } from './context';

const IdParam = v.object({ id: UuidSchema });
const TokenParam = v.object({ token: ViewLinkTokenSchema });

/**
 * A list's live read-only link (src/view-links.ts): the owner's routes, and the public ones a
 * link opens, without an account. Every link that doesn't work (unknown, turned off, expired, its
 * list deleted or handed on) gets the same answer, so none tells why.
 */
export function viewLinkRoutes(
  { config, sql, feed, counter, requireUser, clientIp }: RouteContext,
  pingMs: number,
  checkMs: number,
) {
  /** Requests through links per address: plenty for a few people looking, not for a scan */
  const views = new SharedLimiter(counter, 'view-link', 600, 10 * 60_000);
  const gone = (c: Context) => c.json({ error: 'not_found' as const }, 404);
  /** The link behind the token, counted against the caller's address; null: refused */
  const opened = async (c: Context, token: string) => {
    if (!(await views.take(clientIp(c) ?? 'unknown'))) return 'limited' as const;
    return (await findLink(sql, token)) ?? null;
  };
  const noStore = (c: Context) => {
    c.header('Cache-Control', 'no-store');
    c.header('X-Robots-Tag', 'noindex, nofollow');
  };

  return (
    new Hono()
      .get('/spaces/:id/link', requireUser, idParams(IdParam), async (c) =>
        c.json<{ link: ViewLinkInfo | null }>(
          { link: await linkOf(sql, c.req.valid('param').id, c.var.user.id) },
          200,
        ),
      )
      .post(
        '/spaces/:id/link',
        requireUser,
        bodyLimit({ maxSize: MAX_VIEW_LINK_SEALED + 1024 }),
        vValidator('json', ViewLinkCreateSchema),
        idParams(IdParam),
        async (c) => {
          const { id } = c.req.valid('param');
          await createLink(sql, id, c.var.user.id, c.req.valid('json'));
          // The members' header marks it (SpaceInfo.link).
          await notifyMembers(id);
          return c.body(null, 204);
        },
      )
      .put(
        '/spaces/:id/link',
        requireUser,
        bodyLimit({ maxSize: MAX_VIEW_LINK_SEALED + 1024 }),
        vValidator('json', ViewLinkUpdateSchema),
        idParams(IdParam),
        async (c) => {
          const { id } = c.req.valid('param');
          if (!(await updateLink(sql, id, c.var.user.id, c.req.valid('json')))) return gone(c);
          // A new seal: open pages fetch it (and what it opens) again.
          feed.notifyViewers([id]);
          return c.body(null, 204);
        },
      )
      .delete('/spaces/:id/link', requireUser, idParams(IdParam), async (c) => {
        const { id } = c.req.valid('param');
        await deleteLink(sql, id, c.var.user.id);
        // Open pages find it gone.
        feed.notifyViewers([id]);
        await notifyMembers(id);
        return c.body(null, 204);
      })

      // The public part: by the token alone, read only.
      .get('/view/:token', idParams(TokenParam), async (c) => {
        noStore(c);
        const link = await opened(c, c.req.valid('param').token);
        if (link === 'limited') return c.json({ error: 'too_many_attempts' }, 429);
        if (!link) return gone(c);
        const since = Math.max(0, Number(c.req.query('since')) || 0);
        // A page load, not its updates or later pages.
        if (since === 0 && c.req.query('again') === undefined) await countOpen(sql, link.id);
        return c.json(await viewPage(sql, link, since), 200);
      })
      .get(
        '/view/:token/files/:id',
        idParams(v.object({ token: ViewLinkTokenSchema, id: UuidSchema })),
        async (c) => {
          noStore(c);
          const { token, id } = c.req.valid('param');
          const link = await opened(c, token);
          if (link === 'limited') return c.json({ error: 'too_many_attempts' }, 429);
          if (!link || !config.files) return gone(c);
          try {
            const file = await getListFile(sql, config.files, link.space_id, id);
            return c.body(file.stream, 200, {
              'content-type': 'application/octet-stream',
              'content-length': String(file.size),
              'cache-control': 'no-store',
            });
          } catch (err) {
            if (err instanceof FileError) return gone(c);
            throw err;
          }
        },
      )
      // "sync" whenever the list changes, until the link stops working.
      .get('/view/:token/events', idParams(TokenParam), async (c) => {
        noStore(c);
        const { token } = c.req.valid('param');
        const link = await opened(c, token);
        if (link === 'limited') return c.json({ error: 'too_many_attempts' }, 429);
        if (!link) return gone(c);
        c.header('X-Accel-Buffering', 'no');
        return streamSSE(c, async (stream) => {
          let wake: (() => void) | undefined;
          let pending = false;
          let checked = Date.now() - Math.random() * checkMs;
          const unsubscribe = feed.subscribe(viewerKey(link.space_id), '', () => {
            pending = true;
            wake?.();
          });
          stream.onAbort(() => {
            unsubscribe();
            wake?.();
          });
          try {
            await stream.writeSSE({ event: 'ready', data: '', retry: reconnectMs() });
            while (!stream.aborted) {
              if (!pending)
                await new Promise<void>((resolve) => {
                  const timer = setTimeout(resolve, pingMs);
                  wake = () => {
                    clearTimeout(timer);
                    resolve();
                  };
                });
              wake = undefined;
              if (stream.aborted) break;
              // Turned off, expired: the page finds out by fetching. Checked on a change (a deleted
              // link notifies its viewers, migration 050) and every few minutes (expiry), not on
              // every ping.
              const check = pending || Date.now() - checked >= checkMs;
              if (check) checked = Date.now();
              const still = check ? await findLink(sql, token) : true;
              if (pending || !still) {
                pending = false;
                await stream.writeSSE({ event: 'sync', data: '' });
                if (!still) break;
              } else await stream.writeSSE({ event: 'ping', data: '' });
            }
          } finally {
            unsubscribe();
          }
        });
      })
  );

  async function notifyMembers(spaceId: string) {
    const rows = await sql<{ user_id: string }[]>`
      select user_id from space_members where space_id = ${spaceId}`;
    feed.notify(rows.map((r) => r.user_id));
  }
}
