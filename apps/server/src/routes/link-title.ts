import { vValidator } from '@hono/valibot-validator';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import * as v from 'valibot';
import { fetchLinkTitle, LinkTitleFetchError } from '../link-title';
import { RateLimiter } from '../limits';
import type { RouteContext } from './context';

/** Requests at once per user, and per hour (links typed or pasted, one request each) */
const CONCURRENT = 4;
const PER_HOUR = 300;

/**
 * A page's title for a link typed on the web (src/link-title.ts), for users who switched it on:
 * the link comes in the body (never the URL, which access logs keep), only the title goes back,
 * nothing is stored or logged.
 */
export function linkTitleRoutes({ requireUser }: RouteContext) {
  const hourly = new RateLimiter(PER_HOUR, 60 * 60 * 1000);
  const running = new Map<string, number>();
  return new Hono().post(
    '/link-title',
    requireUser,
    bodyLimit({ maxSize: 8 * 1024 }),
    vValidator('json', v.object({ url: v.pipe(v.string(), v.maxLength(4096)) })),
    async (c) => {
      const user = c.var.user.id;
      const now = running.get(user) ?? 0;
      if (now >= CONCURRENT || !hourly.take(user)) return c.json({ error: 'rate_limited' }, 429);
      running.set(user, now + 1);
      c.header('cache-control', 'no-store');
      try {
        const language = c.req.header('accept-language')?.slice(0, 256);
        const title = await fetchLinkTitle(c.req.valid('json').url, { language });
        return c.json({ title }, 200);
      } catch (err) {
        if (!(err instanceof LinkTitleFetchError)) throw err;
        // Not 5xx: clients take those for our server being down.
        const status = err.code === 'invalid_url' || err.code === 'blocked' ? 400 : 422;
        return c.json({ error: err.code }, status);
      } finally {
        const left = (running.get(user) ?? 1) - 1;
        if (left > 0) running.set(user, left);
        else running.delete(user);
      }
    },
  );
}
