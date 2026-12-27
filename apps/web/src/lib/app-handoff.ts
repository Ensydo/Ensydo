import { approveLink } from './device-link';

/**
 * The Android app, the desktop app or the browser extension signing in with this browser's session (docs/architecture.md, "The app from
 * the browser"; the app's side is native/login.ts startHandoff). The app opens
 * `/app-signin#c=<challenge>&s=<state>&k=<public key>`; once this browser is signed in and
 * unlocked, it asks, and a yes gets the app a session of its own and the master key sealed to `k`.
 */
export interface HandoffRequest {
  /** The hash of the app's login secret (traded with the secret at `/api/auth/app-token`) */
  challenge: string;
  /** The app's login state, which the redirect carries back */
  state: string;
  /** The app's device link key (newDeviceLinkKey, X-Wing), base64url */
  publicKey: string;
  /**
   * The desktop app asked (`t=desktop`): the redirect goes to its loopback `port` (`p`). The
   * browser extension (`t=extension`): to the server's page whose URL it watches in this tab. The
   * native Android app (`t=native`): by the app's scheme, never the App Link (not verified for it).
   */
  to?: 'desktop' | 'extension' | 'native';
  port?: number;
}

const PENDING = 'ensydo:app-handoff';

/** The request in an `/app-signin` URL (absolute), or null. */
export function parseHandoff(url: string): HandoffRequest | null {
  try {
    const u = new URL(url);
    if (u.pathname !== '/app-signin') return null;
    const q = new URLSearchParams(u.hash.slice(1));
    const [challenge, state, publicKey] = [q.get('c'), q.get('s'), q.get('k')];
    if (!challenge || !/^[\w-]{43}$/.test(challenge)) return null;
    if (!state || !/^[\w-]{16,64}$/.test(state)) return null;
    // The app's X-Wing key itself (1216 bytes): no QR code to keep small here.
    if (!publicKey || !/^[\w-]{1622}$/.test(publicKey)) return null;
    if (q.get('t') === 'extension') return { challenge, state, publicKey, to: 'extension' };
    if (q.get('t') === 'native') return { challenge, state, publicKey, to: 'native' };
    if (q.get('t') !== 'desktop') return { challenge, state, publicKey };
    // The desktop app listens on 127.0.0.1 at this port; without one there's nowhere to go.
    const port = Number(q.get('p'));
    if (!Number.isInteger(port) || port < 1024 || port > 65535) return null;
    return { challenge, state, publicKey, to: 'desktop', port };
  } catch {
    return null;
  }
}

/** Kept while this browser signs in or unlocks first: in sessionStorage, so it ends with the tab. */
export function keepHandoff(req: HandoffRequest) {
  sessionStorage.setItem(PENDING, JSON.stringify(req));
}

export function keptHandoff(): HandoffRequest | null {
  try {
    return JSON.parse(sessionStorage.getItem(PENDING) ?? 'null') as HandoffRequest | null;
  } catch {
    return null;
  }
}

export const forgetHandoff = () => sessionStorage.removeItem(PENDING);

/**
 * A phone's or tablet's browser, by how it's used: touched with a finger, or a Mac with a
 * touchscreen. (The server goes by its name.)
 */
function phoneLike(): boolean {
  const { userAgent, maxTouchPoints } = navigator;
  if (!maxTouchPoints || /Windows/.test(userAgent)) return false;
  return /Macintosh/.test(userAgent) || matchMedia('(pointer: coarse)').matches;
}

/**
 * The user said yes: a session and a device link for the app, the master key sealed to the app's
 * key. Returns where to go to hand both to the app (its login redirect), or null when the server
 * refused, or the desktop app is said to ask on a phone (docs/decisions/sign-in-security.md). The
 * key is best effort: if it can't be sealed, the app signs in and asks to unlock.
 */
export async function handOff(masterKey: Uint8Array, req: HandoffRequest): Promise<string | null> {
  if (req.to === 'desktop' && phoneLike()) return null;
  const res = await fetch('/api/auth/app-handoff', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      challenge: req.challenge,
      state: req.state,
      to: req.to,
      port: req.port,
    }),
  });
  if (!res.ok) return null;
  const { link, redirect } = (await res.json()) as { link: string; redirect: string };
  await approveLink(masterKey, { id: link, publicKey: req.publicKey }).catch(() => false);
  return redirect;
}
