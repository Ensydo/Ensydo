import { USAGE_EVENTS } from '@ensydo/core/protocol';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import * as v from 'valibot';
import { mediaType } from '../origin';
import { RateLimiter } from '../limits';
import { recordUsage } from '../usage';
import type { RouteContext } from './context';

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** A day as the device saw it: at most a week back, and a day ahead at most (time zones). */
const DAY_MS = 24 * 60 * 60_000;
function recentDay(day: string, now = Date.now()): boolean {
  const at = Date.parse(`${day}T00:00:00Z`);
  // A real date: 2026-02-31 would roll over, and the database refuse it.
  if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== day) return false;
  return at > now - 8 * DAY_MS && at < now + DAY_MS;
}

/** Strict: nothing beyond the device's random ID, its platform and the named events. */
const UsageReportSchema = v.strictObject({
  device: v.pipe(v.string(), v.uuid()),
  platform: v.picklist(['android', 'desktop', 'web']),
  days: v.pipe(
    v.array(
      v.strictObject({
        day: v.pipe(
          v.string(),
          v.regex(/^\d{4}-\d{2}-\d{2}$/),
          v.check((day) => recentDay(day)),
        ),
        events: v.pipe(v.array(v.picklist(USAGE_EVENTS)), v.maxLength(USAGE_EVENTS.length)),
      }),
    ),
    v.minLength(1),
    v.maxLength(8),
  ),
});

/**
 * Anonymous usage statistics (pYYOGHqD): what a device whose person said yes used, per day
 * (the web app's lib/usage-stats.svelte.ts). Never tied to anyone: no session is read (the app's
 * cookie comes along, unread), no IP address or user agent is kept. Off unless USAGE_STATS.
 */
export function usageRoutes({ sql, config, telemetry, clientIp }: RouteContext) {
  // A device sends once a day; a few more for retries and several devices behind one address.
  const reports = new RateLimiter(30, 60 * 60_000);
  return new Hono().post('/usage', bodyLimit({ maxSize: 8 * 1024 }), async (c) => {
    // Never in telemetry: no span of these is kept, whoever sends them (feedback.ts does the same).
    telemetry?.honourOptOut({ telemetry: false });
    if (!config.usageStats) return c.json({ error: 'usage_stats_off' }, 404);
    if (mediaType(c.req.header('content-type')) !== 'application/json')
      return c.json({ error: 'unsupported_media_type' }, 415);
    if (!reports.take(clientIp(c) ?? 'unknown')) return c.body(null, 429);
    const body = v.safeParse(UsageReportSchema, parseJson(await c.req.text()));
    if (!body.success) return c.json({ error: 'bad_request' }, 400);
    await recordUsage(sql, body.output);
    return c.body(null, 204);
  });
}
