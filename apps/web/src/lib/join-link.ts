/**
 * Invitations on Android (docs/architecture.md, "Invitations on Android"): the web join page hands its
 * invitation to the app, which signs up there, so nobody makes the account in the browser and
 * then signs in a second time in the app.
 */

/** An invitation's token, kept until an account is signed in (app.keepJoinToken). */
export const JOIN_KEY = 'ensydo:join';

/** Hosts a link may name over plain http: only this machine. */
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * The origin of a server a link from outside (a join link, Play's install referrer) may send the
 * app to, or null. Any page can make such a link: never a server reached in the clear, where anyone
 * on the way reads and changes what it sends (the apps refuse cleartext anyway), except this very
 * machine, as in development. Throws on what isn't a URL.
 */
export function appServer(url: string): string | null {
  const s = new URL(url);
  if (s.protocol === 'https:' || (s.protocol === 'http:' && LOOPBACK.has(s.hostname)))
    return s.origin;
  return null;
}

/**
 * What a link from outside would do, asked about first (JoinAskDialog): take the app to `server`,
 * or move the local tasks there. Nothing is kept, switched, moved or sent before `yes`.
 */
export interface JoinAsk {
  server: string;
  /** No invitation: installed from a signed-in browser on that server (play-first-start.ts) */
  login?: boolean;
  yes: () => void;
  no?: () => void;
}

/**
 * Whether the app may go to a link's server without a question: only when it's the one it uses
 * already (`current`, '' when none is set). Any page can make such a link, and a password typed on
 * another server's login screen is that server's.
 */
export function sameServer(server: string, current: string): boolean {
  try {
    return new URL(server).origin === new URL(current).origin;
  } catch {
    return false;
  }
}

/** The app's package (ANDROID_PACKAGE in crates/ensydo-server/src/config.rs). */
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
      const s = appServer(server);
      return s ? { server: s, token } : null;
    } catch {
      return null;
    }
  }
  if (u.protocol !== 'https:' || u.pathname !== '/join') return null;
  const token = new URLSearchParams(u.hash.slice(1)).get('token');
  return token ? { server: u.origin, token } : null;
}
