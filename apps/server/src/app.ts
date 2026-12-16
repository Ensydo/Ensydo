import { trace } from '@opentelemetry/api';
import { setTimeout as sleep } from 'node:timers/promises';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import type { RouterRoute } from 'hono/types';
import { BlockedError } from './auth';
import type { Config } from './config';
import type { ChangeFeed } from './events';
import type { Counter } from './limits';
import type { Sql } from './db';
import { FileError } from './files';
import type { MailSender } from './mail';
import { defaultBodyLimit } from './body-limit';
import { appSetting } from './env';
import { sameOriginWrites } from './origin';
import { ShareError } from './sharing';
import { webBuild } from './static';
import type { Telemetry } from './telemetry';
import type { WakeSend } from './wake';
import type { BillingProviders } from './billing-providers';
import { adminRoutes } from './routes/admin';
import { agentRoutes } from './routes/agents';
import { apiKeyRoutes } from './routes/api-keys';
import { authRoutes } from './routes/auth';
import { calendarRoutes } from './routes/calendar';
import { linkTitleRoutes } from './routes/link-title';
import { clientRoutes } from './routes/client';
import { usageRoutes } from './routes/usage';
import { createContext } from './routes/context';
import { feedbackRoutes, isOpenFeedbackPath } from './routes/feedback';
import { modelRoutes } from './routes/models';
import { fileRoutes } from './routes/files';
import { keyRoutes } from './routes/keys';
import { linkRoutes } from './routes/links';
import { passkeyRoutes } from './routes/passkeys';
import { meRoutes } from './routes/me';
import { billingRoutes } from './routes/billing';
import { pushRoutes } from './routes/push';
import { releaseRoutes } from './routes/releases';
import { groupRoutes } from './routes/groups';
import { sharingRoutes } from './routes/sharing';
import { syncRoutes } from './routes/sync';
import { viewLinkRoutes } from './routes/view-links';
import { twoStepRoutes } from './routes/two-step';
import { useDataKey } from './data-key';

export { APP_CALLBACK, APP_DONE, APP_LINK_CALLBACK, desktopCallback } from './routes/auth';

/** Where the Android app's WebView runs (Capacitor's default), allowed to call the API. */
export const APP_ORIGIN = 'https://localhost';
/** Where the desktop app's window runs (apps/desktop/src/origin.ts), allowed the same. */
export const DESKTOP_ORIGIN = 'app://local';

export interface AppDeps {
  config: Config;
  sql: Sql;
  /** Keep-alive interval of the change event stream. */
  eventPingMs?: number;
  /**
   * How often an event stream checks its session or read-only link itself (default 5 min). Ended
   * sessions and turned-off links end their streams at once anyway (events.ts).
   */
  streamCheckMs?: number;
  /** Sends emails (password reset links); unset: the instance has no SMTP. */
  mail?: MailSender;
  /** OpenTelemetry; unset: off (no OTEL_EXPORTER_OTLP_ENDPOINT). */
  telemetry?: Telemetry;
  /** Sends wake pushes to sleeping Android apps (wake.ts); unset: none. */
  wake?: WakeSend;
  /** Wakes per device within this window become one (default 30 s). */
  wakeDebounceMs?: number;
  /** Change notices to the event streams; main.ts passes one that listens to the other processes. */
  feed?: ChangeFeed;
  /** Where login throttles and email limits count; unset: in memory (tests). */
  counter?: Counter;
  /** Origins besides APP_URL's that may write with the session cookie (e2e-server behind another origin). */
  extraOrigins?: string[];
  /** How long /api/health waits for the database (default 2 s; tests on a busy runner wait longer). */
  healthDbTimeoutMs?: number;
  /** Payment providers (billing-providers.ts); unset: made from config.billing */
  providers?: BillingProviders;
}

/**
 * The API: the route modules in src/routes, composed with `route()` so `AppType` carries every
 * route's types for the clients' `hc<AppType>`.
 */
export function createApp({
  config,
  sql,
  eventPingMs = 25_000,
  streamCheckMs = 5 * 60_000,
  mail,
  telemetry,
  wake,
  wakeDebounceMs,
  feed,
  counter,
  extraOrigins = [],
  healthDbTimeoutMs = 2_000,
  providers,
}: AppDeps) {
  // Every query that seals or looks up an address uses it (data-key.ts).
  useDataKey(config.dataKey);
  const ctx = createContext({
    config,
    sql,
    mail,
    telemetry,
    wake,
    wakeDebounceMs,
    feed,
    counter,
    providers,
  });

  /** The web app build the server serves, for /api/version */
  const web = webBuild(config.staticDir);
  /** The API's routes, for the body limit (it reads them at the first request) */
  let routes: readonly RouterRoute[] = [];
  const app = new Hono()
    .basePath('/api')
    .use((c, next) => (telemetry ? telemetry.middleware(c, next) : next()))
    // Only the Android and desktop apps call from another origin, with their token (no cookies),
    // and any page may send feedback (the web apps of other servers, the extension: no cookies).
    .use(
      cors({
        origin: (origin, c) =>
          [APP_ORIGIN, DESKTOP_ORIGIN].includes(origin) ||
          (config.feedback && isOpenFeedbackPath(c.req.path))
            ? origin
            : null,
        // traceparent/tracestate: the app's traces continue on the server.
        allowHeaders: ['Authorization', 'Content-Type', 'traceparent', 'tracestate'],
        allowMethods: ['GET', 'POST', 'PUT', 'DELETE'],
        maxAge: 86400,
      }),
    )
    // API answers are per person: a cache in between (a CDN with a default TTL) must never keep
    // one and hand it to someone else. Routes that pick their own (files, releases) keep theirs;
    // event streams too, whose `no-cache` comes from Hono's streamSSE, not from the route.
    .use(async (c, next) => {
      await next();
      if (
        !c.res.headers.has('Cache-Control') ||
        c.res.headers.get('Content-Type')?.startsWith('text/event-stream')
      )
        c.header('Cache-Control', 'no-store');
    })
    // Bodies above 64 KiB only where a route asks for more (body-limit.ts).
    .use(defaultBodyLimit(() => routes))
    // Cookie-authenticated writes only from the app's own pages (origin.ts).
    .use(sameOriginWrites([config.appUrl.origin, APP_ORIGIN, ...extraOrigins]))
    // 503 when the database doesn't answer (Docker's health check). Public and on any host, so
    // it says nothing about the running code: that's /api/version, for signed-in callers.
    .get('/health', async (c) => {
      const db = await Promise.race([
        sql`select 1`.then(
          () => true,
          () => false,
        ),
        sleep(healthDbTimeoutMs, undefined, { ref: false }).then(() => false),
      ]);
      return c.json({ ok: db, db }, db ? 200 : 503);
    })
    // The running code, for Settings and the release a page reports. `build`: the commit count
    // on main (0: unknown, e.g. in development). `web`: the web app build it serves (static.ts
    // webBuild).
    .get('/version', ctx.requireUser, (c) =>
      c.json({
        version: appSetting('VERSION') ?? 'dev',
        build: Number(appSetting('BUILD')) || 0,
        web,
      }),
    )
    .route('/', clientRoutes(ctx))
    .route('/', usageRoutes(ctx))
    .route('/', authRoutes(ctx))
    .route('/', sharingRoutes(ctx))
    .route('/', groupRoutes(ctx))
    .route('/', meRoutes(ctx))
    .route('/', keyRoutes(ctx))
    .route('/', passkeyRoutes(ctx))
    .route('/', linkRoutes(ctx))
    .route('/', agentRoutes(ctx))
    .route('/', apiKeyRoutes(ctx))
    .route('/', adminRoutes(ctx))
    .route('/', billingRoutes(ctx))
    .route('/', syncRoutes(ctx, eventPingMs, streamCheckMs))
    .route('/', pushRoutes(ctx))
    .route('/', fileRoutes(ctx))
    .route('/', viewLinkRoutes(ctx, eventPingMs, streamCheckMs))
    .route('/', calendarRoutes(ctx))
    .route('/', linkTitleRoutes(ctx))
    .route('/', twoStepRoutes(ctx))
    .route('/', releaseRoutes(ctx))
    .route('/', feedbackRoutes(ctx))
    .route('/', modelRoutes(ctx));
  routes = app.routes;

  // Sharing and file refusals (who may do what) and blocked logins become their status and code.
  app.onError((err, c) => {
    if (err instanceof ShareError || err instanceof FileError || err instanceof BlockedError)
      return c.json({ error: err.code }, err.status);
    if (err instanceof HTTPException) return err.getResponse();
    trace.getActiveSpan()?.recordException(err);
    console.error(err);
    return c.json({ error: 'internal' }, 500);
  });

  return app;
}

export type AppType = ReturnType<typeof createApp>;
