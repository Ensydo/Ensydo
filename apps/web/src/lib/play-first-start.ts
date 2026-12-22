import { appServer } from './join-link';
import type { PlayReferrer } from './play-invite';

/*
 * The first start of the app Google Play installed (vRcXnnYn, play-invite.ts): only the app's
 * boot loads this, after the start (app/boot.svelte.ts fromPlay), never a browser.
 */

/** Handles are 32 random bytes, base64url (crates/ensydo-server/src/invitations.rs). */
const HANDLE = /^[A-Za-z0-9_-]{43}$/;

/**
 * The install referrer Play handed the app (InstallReferrer.kt), or null when it isn't one of
 * ours (an install from Play's search says `utm_source=google-play&utm_medium=organic`).
 */
export function parsePlayReferrer(raw: string | null | undefined): PlayReferrer | null {
  if (!raw) return null;
  const q = new URLSearchParams(raw);
  let server: string;
  try {
    const s = appServer(q.get('server') ?? '');
    if (!s) return null;
    server = s;
  } catch {
    return null;
  }
  const handle = q.get('ensydo_invite');
  if (handle !== null) return HANDLE.test(handle) ? { kind: 'invite', server, handle } : null;
  if (q.get('ensydo_from') === 'web') return { kind: 'browser', server };
  return null;
}

/** What the app's first start does with what Play said (app/boot.svelte.ts) */
export type FirstStart =
  /** Sign up with this invitation on `server` */
  | { join: string; server: string }
  /** Log in on `server`, Continue with the browser first */
  | { browser: string }
  /** Another server than the app's: the user says first (`declined`: not asked again) */
  | { ask: PlayReferrer; declined: () => void }
  /** The normal start */
  | null;

export interface FirstStartDeps {
  /** Whether `server` is the one the app uses anyway: another one is asked about first */
  ours: (server: string) => boolean;
  /** Play's install referrer, or null (InstallReferrer.kt through the bridge) */
  referrer: () => Promise<string | null>;
  /** The handle's token on `server`: null when it's used or expired; throws when unreachable */
  claim: (server: string, handle: string) => Promise<string | null>;
  /** The handle claimed (or found used) before, so a later start doesn't ask again */
  claimed: { get(): string | null; set(handle: string): void };
  /** The longest the first screen waits for each answer */
  waitMs: number;
  /**
   * The server answered with the invitation after the first screen stopped waiting (the claim
   * used it up there): it still opens, now.
   */
  late: (got: { join: string; server: string }) => void;
}

/** `p`, or `fallback` after `ms` */
const within = <T>(p: Promise<T>, ms: number, fallback: T): Promise<T> =>
  Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);

/**
 * The first start of the app Google Play installed from one of our links: an invitation's handle
 * becomes the invitation (the login screen signs up with it, as from the email's link), a
 * signed-in browser's link offers Continue with the browser first. Anything else, or no answer in
 * time (offline: the first screen never waits long), is the normal start; a handle the server
 * didn't answer for is tried again at the next start. A link naming another server than the app's
 * is only handed back to ask about: nothing is sent there before a yes.
 */
export async function firstStart(deps: FirstStartDeps): Promise<FirstStart> {
  const ref = parsePlayReferrer(
    await within(
      deps.referrer().catch(() => null),
      deps.waitMs,
      null,
    ),
  );
  if (!ref) return null;
  if (!deps.ours(ref.server)) {
    const key = ref.kind === 'invite' ? ref.handle : `from ${ref.server}`;
    if (deps.claimed.get() === key) return null;
    return { ask: ref, declined: () => deps.claimed.set(key) };
  }
  if (ref.kind === 'browser') return { browser: ref.server };
  if (deps.claimed.get() === ref.handle) return null;
  const server = ref.server;
  let waiting = true;
  const asked = deps.claim(server, ref.handle).then(
    (token) => {
      deps.claimed.set(ref.handle);
      if (token && !waiting) deps.late({ join: token, server });
      return { token };
    },
    () => undefined,
  );
  const got = await within(asked, deps.waitMs, undefined);
  waiting = false;
  return got?.token ? { join: got.token, server } : null;
}
