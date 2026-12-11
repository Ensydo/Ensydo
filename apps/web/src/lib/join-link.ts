/**
 * Invitations on Android (docs/architecture.md, "Invitations on Android"): the web join page hands its
 * invitation to the app, which signs up there, so nobody makes the account in the browser and
 * then signs in a second time in the app.
 */

/** An invitation's token, kept until an account is signed in (app.keepJoinToken). */
export const JOIN_KEY = 'ensydo:join';

/** The app's package (ANDROID_PACKAGE in apps/server/src/config.ts). */
const PACKAGE = 'com.ensydo.app';

/**
 * The link that opens the invitation in the app, by its own scheme (AndroidManifest.xml), so it
 * works for any server; without the app, the browser goes to `fallback`: the server's download
 * page, or Google Play with the invitation's handle (lib/play-invite.ts). The token is in the
 * intent only, which never reaches a server.
 */
export function appJoinIntent(
  server: string,
  token: string,
  fallback = new URL('/android', server).href,
): string {
  const q = new URLSearchParams({ server, token });
  return `intent://join?${q}#Intent;scheme=${PACKAGE};package=${PACKAGE};S.browser_fallback_url=${encodeURIComponent(fallback)};end`;
}

/**
 * An invitation the app was opened with: `com.ensydo.app://join?server=…&token=…` from the join
 * page, or the invitation email's `https://<server>/join#token=…` as an App Link. Null for
 * anything else.
 */
export function parseJoinLink(url: string): { server: string; token: string } | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol === `${PACKAGE}:`) {
    // `join` is the host where URLs with custom schemes have one (Chromium 130+, Node), else
    // the path's start.
    if (u.host !== 'join' && !/^\/\/join\/?$/.test(u.pathname)) return null;
    const server = u.searchParams.get('server');
    const token = u.searchParams.get('token');
    if (!server || !token) return null;
    try {
      const s = new URL(server);
      if (s.protocol !== 'https:' && s.protocol !== 'http:') return null;
      return { server: s.origin, token };
    } catch {
      return null;
    }
  }
  if (u.protocol !== 'https:' || u.pathname !== '/join') return null;
  const token = new URLSearchParams(u.hash.slice(1)).get('token');
  return token ? { server: u.origin, token } : null;
}
