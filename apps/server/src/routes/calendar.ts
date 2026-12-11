import { vValidator } from '@hono/valibot-validator';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import * as v from 'valibot';
import { CalendarError, fetchCalendar } from '../calendar';
import { RateLimiter } from '../limits';
import type { RouteContext } from './context';

const FetchSchema = v.object({
  url: v.pipe(v.string(), v.maxLength(4096)),
  etag: v.optional(v.pipe(v.string(), v.maxLength(512))),
  lastModified: v.optional(v.pipe(v.string(), v.maxLength(128))),
});

/** Requests at once per user, and per hour (room for Refresh and many tabs: a calendar is due every 1–2 h) */
const CONCURRENT = 4;
const PER_HOUR = 600;

/**
 * External calendars, fetched for the clients (src/calendar.ts): passed through, never stored or
 * logged.
 */
export function calendarRoutes({ config, requireUser }: RouteContext) {
  const hourly = new RateLimiter(PER_HOUR, 60 * 60 * 1000);
  const running = new Map<string, number>();
  return new Hono().post(
    '/calendar/fetch',
    requireUser,
    bodyLimit({ maxSize: 16 * 1024 }),
    vValidator('json', FetchSchema),
    async (c) => {
      const user = c.var.user.id;
      const now = running.get(user) ?? 0;
      if (now >= CONCURRENT) return c.json({ error: 'rate_limited' }, 429, { 'retry-after': '5' });
      if (!hourly.take(user))
        return c.json({ error: 'rate_limited' }, 429, {
          'retry-after': String(hourly.retryAfter(user)),
        });
      running.set(user, now + 1);
      try {
        const { url, etag, lastModified } = c.req.valid('json');
        const res = await fetchCalendar(url, {
          etag,
          lastModified,
          allowHosts: config.calendarAllowHosts,
        });
        return c.json(res, 200);
      } catch (err) {
        if (!(err instanceof CalendarError)) throw err;
        // Not 5xx: clients take those for our server being down.
        const status = err.code === 'invalid_url' || err.code === 'blocked' ? 400 : 422;
        return c.json({ error: err.code, upstreamStatus: err.upstreamStatus ?? null }, status);
      } finally {
        const left = (running.get(user) ?? 1) - 1;
        if (left > 0) running.set(user, left);
        else running.delete(user);
      }
    },
  );
}
