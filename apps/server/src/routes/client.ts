import { context, ROOT_CONTEXT } from '@opentelemetry/api';
import { bodyLimit } from 'hono/body-limit';
import { Hono } from 'hono';
import { redact, telemetryPath, URL_ATTRIBUTES } from '@ensydo/core/redact';
import * as v from 'valibot';
import { findSession } from '../auth';
import { RateLimiter } from '../limits';
import { mediaType } from '../origin';
import type { Signal } from '../telemetry';
import { largeBody } from '../body-limit';
import { idParams, type RouteContext } from './context';

const ClientErrorsSchema = v.object({
  errors: v.pipe(
    v.array(
      v.object({
        at: v.number(),
        where: v.pipe(v.string(), v.maxLength(100)),
        level: v.optional(v.picklist(['info', 'warn', 'error'])),
        message: v.pipe(v.string(), v.maxLength(2000)),
        stack: v.optional(v.pipe(v.string(), v.maxLength(4000))),
        version: v.optional(v.pipe(v.string(), v.maxLength(100))),
        native: v.optional(v.boolean()),
      }),
    ),
    v.maxLength(20),
  ),
});

/**
 * Reports a person said yes to (the web app's lib/asked-report.ts, 8hkzzCvi): one error each,
 * with only these fields. Strict, so nothing else a client puts in gets logged.
 */
const ProblemReportsSchema = v.object({
  reports: v.pipe(
    v.array(
      v.strictObject({
        kind: v.pipe(v.string(), v.regex(/^[a-z0-9 :._-]{1,200}$/)),
        source: v.picklist(['crash', 'uncaught', 'banner']),
        where: v.pipe(v.string(), v.regex(/^[a-z0-9 :._-]{1,60}$/)),
        message: v.pipe(v.string(), v.maxLength(300)),
        stack: v.pipe(v.array(v.pipe(v.string(), v.maxLength(200))), v.maxLength(30)),
        version: v.pipe(v.string(), v.maxLength(40)),
        platform: v.picklist(['android', 'desktop', 'web']),
        screen: v.pipe(v.string(), v.regex(/^\/[a-z:/-]{0,40}$/)),
        at: v.number(),
        uptime: v.number(),
      }),
    ),
    v.minLength(1),
    v.maxLength(5),
  ),
});

/** What the web app sends: traces and metrics, no logs (lib/telemetry-otel.ts). */
const CLIENT_SIGNALS = ['traces', 'metrics'] as const satisfies readonly Signal[];
/** The web app's service name; the server's own (`ensydo`) can't be claimed by a client. */
export const CLIENT_SERVICE = 'ensydo-web';
/** Bytes of OTLP a user may forward per minute: the app sends a few KB, now and then. */
const TELEMETRY_BYTES_PER_MINUTE = 2 * 1024 * 1024;

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const RESOURCES = { traces: 'resourceSpans', metrics: 'resourceMetrics' } as const;

type KeyValue = { key?: unknown; value?: { stringValue?: unknown } };

/**
 * Every URL and path attribute in a client's OTLP request (spans' and metrics' data points') cut
 * by core's `telemetryPath`, as the web app does itself since HS7FANsw: older builds (an Android
 * app not updated yet) still send list and task codes in `url.path`, next to their user's ID.
 * Iterative: the body is the client's, nested as deep as it likes.
 */
function scrubPaths(body: unknown) {
  const stack = [body];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    const { key, value } = node as KeyValue;
    if (
      typeof key === 'string' &&
      URL_ATTRIBUTES.includes(key) &&
      typeof value?.stringValue === 'string'
    )
      value.stringValue = telemetryPath(value.stringValue);
    else for (const child of Object.values(node)) stack.push(child);
  }
}

/**
 * A client's OTLP/JSON request, checked and re-encoded: every resource must be the web app's
 * service, loses other `service.*` attributes (namespace, instance) and is tagged with the user who
 * sent it; URLs and paths lose their IDs (`scrubPaths`). Undefined when it's anything else.
 */
export function clientOtlp(
  signal: (typeof CLIENT_SIGNALS)[number],
  raw: ArrayBuffer,
  userId: string,
): string | undefined {
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return undefined;
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return undefined;
  const key = RESOURCES[signal];
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== key) return undefined;
  const list = (body as Record<string, unknown>)[key];
  if (!Array.isArray(list)) return undefined;
  for (const item of list as unknown[]) {
    if (!item || typeof item !== 'object') return undefined;
    const resource = (item as { resource?: { attributes?: unknown } }).resource;
    const attributes = resource?.attributes;
    if (!resource || !Array.isArray(attributes)) return undefined;
    const service = (attributes as KeyValue[]).find((a) => a?.key === 'service.name');
    if (service?.value?.stringValue !== CLIENT_SERVICE) return undefined;
    resource.attributes = [
      ...(attributes as KeyValue[]).filter(
        (a) =>
          a &&
          typeof a.key === 'string' &&
          a.key !== 'user.id' &&
          (!a.key.startsWith('service.') ||
            a.key === 'service.name' ||
            a.key === 'service.version'),
      ),
      { key: 'user.id', value: { stringValue: userId } },
    ];
  }
  scrubPaths(body);
  return JSON.stringify(body);
}

/** Errors and telemetry from the clients. */
export function clientRoutes({
  sql,
  telemetry,
  sessionToken,
  requireUser,
  clientIp,
}: RouteContext) {
  const clientErrors = new RateLimiter(30, 60_000);
  const problemReports = new RateLimiter(10, 60_000);
  const telemetryRequests = new RateLimiter(60, 60_000);
  const telemetryBytes = new RateLimiter(TELEMETRY_BYTES_PER_MINUTE, 60_000);

  return (
    new Hono()
      // Errors and console warnings from clients (web and app), written to the server log so they
      // can be read there, from users who want telemetry (Send diagnostics) and no one else: the
      // app sends nothing by default (vMkj6Kku), and the console also ends up
      // in docker logs, which an opt-out doesn't reach. Current clients only send them then
      // (lib/report.ts); this drops older clients' too. Not tied to the user, except development
      // diagnostics (`info`), and redacted once more here in case an older client didn't. Never
      // send content or keys here.
      .post('/client-errors', bodyLimit({ maxSize: 16 * 1024 }), async (c) => {
        // JSON only: other types need no CORS preflight, so any page could post them.
        if (mediaType(c.req.header('content-type')) !== 'application/json')
          return c.json({ error: 'unsupported_media_type' }, 415);
        const ip = clientIp(c) ?? 'unknown';
        if (!clientErrors.take(ip)) return c.body(null, 429);
        const raw = await c.req.text();
        const token = sessionToken(c);
        const session = token ? await findSession(sql, token) : undefined;
        const body = v.safeParse(ClientErrorsSchema, parseJson(raw));
        if (!body.success) return c.json({ error: 'bad_request' }, 400);
        if (session) telemetry?.honourOptOut(session.user);
        // Not wanted: taken and forgotten, so the client doesn't send them again.
        if (!session || !telemetry?.wants(session.user)) return c.body(null, 204);
        const ua = c.req.header('user-agent')?.slice(0, 200) ?? null;
        for (const { level, ...e } of body.output.errors) {
          const entry = {
            ...e,
            message: redact(e.message),
            ...(e.stack ? { stack: redact(e.stack) } : {}),
            ua,
          };
          // Clients from before `level` only reported errors, but these went out as warnings.
          // `info`: development diagnostics (lib/report.ts reportDev, sent only from devices with
          // Settings → Developer → Send diagnostics on), with whose they are. IDs and states,
          // never content (5QemksMo).
          if (level === 'info')
            console.info('client info:', JSON.stringify({ ...entry, user: session.user.id }));
          // Outside the request's trace: the console also goes out as OTLP logs inside the active
          // one (telemetry.ts), which continues the client's fetch span, tagged with its user.
          else
            context.with(ROOT_CONTEXT, () =>
              (level === 'error' ? console.error : console.warn)(
                `client ${level ?? 'error'}:`,
                JSON.stringify(entry),
              ),
            );
        }
        return c.body(null, 204);
      })
      // Reports a person said yes to with Send diagnostics off (the web app's
      // lib/asked-report.svelte.ts, 8hkzzCvi): "Something went wrong. Send a report?". Logged
      // whatever the account's diagnostics say, since the person asked for this one, but never
      // tied to anyone (no session is read; it works without an account) and redacted once more.
      // Only the schema's fields, never content: the client sends no task details.
      .post('/problem-reports', bodyLimit({ maxSize: 32 * 1024 }), async (c) => {
        if (mediaType(c.req.header('content-type')) !== 'application/json')
          return c.json({ error: 'unsupported_media_type' }, 415);
        if (!problemReports.take(clientIp(c) ?? 'unknown')) return c.body(null, 429);
        const body = v.safeParse(ProblemReportsSchema, parseJson(await c.req.text()));
        if (!body.success) return c.json({ error: 'bad_request' }, 400);
        // Nothing beyond what the person saw in "What's in it" (no user agent either).
        for (const r of body.output.reports) {
          const entry = { ...r, message: redact(r.message), stack: r.stack.map(redact) };
          context.with(ROOT_CONTEXT, () => console.warn('client report:', JSON.stringify(entry)));
        }
        return c.body(null, 204);
      })
      // The clients' OTLP/HTTP requests (JSON, as the web app's exporters send them), forwarded to
      // the collector with its token. Only from users who want telemetry; others are told to stop
      // (403). Any account can turn it on, so only the web app's own data gets through: its
      // service, tagged with the user who sent it, within a byte budget.
      .post(
        '/telemetry/v1/:signal',
        requireUser,
        idParams(v.object({ signal: v.picklist(CLIENT_SIGNALS) })),
        largeBody(512 * 1024),
        async (c) => {
          const { signal } = c.req.valid('param');
          if (!telemetry) return c.json({ error: 'not_found' }, 404);
          if (!telemetry.wants(c.var.user)) return c.json({ error: 'telemetry_off' }, 403);
          if (mediaType(c.req.header('content-type')) !== 'application/json')
            return c.json({ error: 'unsupported_media_type' }, 415);
          const raw = await c.req.arrayBuffer();
          const now = Date.now();
          // Retry-After: when the client may send again (the web app pauses all its tabs until
          // then, lib/telemetry-export.ts). Of the window that refused it.
          if (!telemetryRequests.take(c.var.user.id, now))
            return c.body(null, 429, {
              'retry-after': String(telemetryRequests.retryAfter(c.var.user.id, now)),
            });
          if (!telemetryBytes.take(c.var.user.id, now, raw.byteLength))
            return c.body(null, 429, {
              'retry-after': String(telemetryBytes.retryAfter(c.var.user.id, now)),
            });
          const body = clientOtlp(signal, raw, c.var.user.id);
          if (!body) return c.json({ error: 'bad_request' }, 400);
          try {
            const status = await telemetry.forward(signal, body, 'application/json');
            return c.body(null, status >= 200 && status < 300 ? 204 : 502);
          } catch {
            return c.body(null, 502);
          }
        },
      )
  );
}
