import { createMiddleware } from 'hono/factory';
import { hasSessionCookie } from './session-cookie';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
/**
 * Writes that never read the session cookie: trading a login code for a token (the extension
 * does it from its own origin, and older builds send the browser's cookie for the site along, so a
 * user logged in on the web couldn't log in to the extension).
 */
const COOKIELESS_PATHS = new Set(['/api/auth/app-token']);

/**
 * Refuses writes that ride on the session cookie from another origin. `SameSite=Lax` only stops
 * cross-site requests, and every page on a sibling subdomain (previews, other apps on the same
 * domain) is same-site with the app. Only requests that send the cookie and no Bearer token are checked: the Android app,
 * the CLI and the extension use their token, and logging in has no cookie yet. Requests without
 * `Sec-Fetch-Site` and `Origin` (not from a browser) pass.
 */
export const sameOriginWrites = (origins: string[]) =>
  createMiddleware(async (c, next) => {
    if (
      SAFE_METHODS.has(c.req.method) ||
      COOKIELESS_PATHS.has(c.req.path) ||
      c.req.header('authorization')?.startsWith('Bearer ') ||
      !hasSessionCookie(c)
    )
      return next();
    const site = c.req.header('sec-fetch-site');
    const origin = c.req.header('origin');
    if (
      (site !== undefined && site !== 'same-origin' && site !== 'none') ||
      (origin !== undefined && !origins.includes(origin))
    )
      return c.json({ error: 'cross_origin' }, 403);
    await next();
  });

/** The request body's media type without parameters, e.g. `application/json`. */
export const mediaType = (header: string | undefined) =>
  header?.split(';')[0]?.trim().toLowerCase();

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * The host of a Host header or an origin, comparable: lower case, one trailing dot and the default
 * ports :80 and :443 dropped (a client may write them out); undefined if it isn't one.
 */
const hostOf = (value: string) => {
  try {
    return new URL(value.includes('://') ? value : `http://${value}`).host
      .replace(/:(80|443)$/, '')
      .replace(/\.(?=:|$)/, '');
  } catch {
    return undefined;
  }
};

/**
 * Answers 404 when the request's Host isn't one this server is meant to be reached by: APP_URL's,
 * the origins in `others` (PASSKEY_ORIGINS) and localhost /
 * 127.0.0.1 / [::1] on any port (the apps' `https://localhost` and `app://local` talk to the
 * server's own host, not their origin; the container's health check calls 127.0.0.1).
 * `/api/health` answers on any host: the platform's health check calls it by the raw address.
 * Reads Host only, never X-Forwarded-Host (a client could set it); reverse proxies and the
 * hosting platform's front pass the original Host on. Without `appUrl` nothing is checked.
 */
export const knownHosts = (appUrl: URL | undefined, others: string[] = []) => {
  const allowed = new Set(
    [appUrl && hostOf(appUrl.origin), ...others.map(hostOf)].filter((h) => h !== undefined),
  );
  return createMiddleware(async (c, next) => {
    if (!appUrl || c.req.path === '/api/health') return next();
    const host = hostOf(c.req.header('host') ?? '');
    if (host !== undefined && (allowed.has(host) || LOCAL_HOSTS.has(host.replace(/:\d+$/, ''))))
      return next();
    return c.json({ error: 'not_found' }, 404);
  });
};
