import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { HOST_SESSION_COOKIE, SESSION_COOKIE, SESSION_DAYS, sessionCookieName } from './auth';

/** The web app's session cookie: `__Host-ensydo_session` over https, `ensydo_session` over http. */
export function setSessionCookie(c: Context, token: string, secure: boolean) {
  setCookie(c, sessionCookieName(secure), token, {
    path: '/',
    httpOnly: true,
    secure,
    sameSite: 'Lax',
    maxAge: SESSION_DAYS * 24 * 3600,
  });
  // A cookie from before the rename goes now (sign-in, sign-up, passkey).
  if (secure && getCookie(c, SESSION_COOKIE) !== undefined) clearLegacyCookie(c);
}

/** Logged out: both names, so an old `ensydo_session` can't log the browser back in. */
export function clearSessionCookie(c: Context, secure: boolean) {
  deleteCookie(c, sessionCookieName(secure), { path: '/', secure });
  if (secure && getCookie(c, SESSION_COOKIE) !== undefined) clearLegacyCookie(c);
}

const clearLegacyCookie = (c: Context) =>
  deleteCookie(c, SESSION_COOKIE, { path: '/', secure: true });

/**
 * The session token from the cookie: over https only `__Host-ensydo_session`, so a `ensydo_session`
 * planted from a subdomain (or left over from earlier) logs nobody in.
 */
export const readSessionCookie = (c: Context, secure: boolean): string | undefined =>
  getCookie(c, sessionCookieName(secure)) || undefined;

/** Whether the request sends a session cookie under either name (origin.ts). */
export const hasSessionCookie = (c: Context) =>
  getCookie(c, HOST_SESSION_COOKIE) !== undefined || getCookie(c, SESSION_COOKIE) !== undefined;
