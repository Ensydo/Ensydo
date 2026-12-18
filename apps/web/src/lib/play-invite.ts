/**
 * The Android app through Google Play (vRcXnnYn; docs/architecture/auth.md, "Invitations through
 * Google Play"): on a server whose app is on Play (`AuthMethods.androidPlay`), every "Get the app"
 * opens Ensydo's Play listing, and the link's `referrer` tells the newly installed app what to
 * open on its first start (the Install Referrer API, InstallReferrer.kt):
 *
 * - an invitation: a one-time handle the server swaps for the invitation's token
 *   (`/api/auth/invitation/claim`). Never the token itself: Play's URL and logs see the referrer,
 *   and the token never reaches a server (join-link.ts).
 * - `from=web`: a browser that is signed in to the server: the app opens on Log in with
 *   "Continue with the browser" first, which signs it in from that browser (app-handoff).
 *
 * Nothing in a referrer is secret beyond a handle that works once.
 */

/** The app's package (ANDROID_PACKAGE in crates/ensydo-server/src/config.rs). */
const PACKAGE = 'com.ensydo.app';

/** Ensydo's Play listing */
export const PLAY_LISTING = `https://play.google.com/store/apps/details?id=${PACKAGE}`;

/** What a Play link tells the app it installs. */
export type PlayReferrer =
  /** An invitation: claim `handle` on `server`, then sign up with it */
  | { kind: 'invite'; server: string; handle: string }
  /** A browser signed in to `server`: offer "Continue with the browser" first */
  | { kind: 'browser'; server: string };

/** The Play listing, with what the app should open on its first start. */
export function playLink(referrer?: PlayReferrer | null): string {
  if (!referrer) return PLAY_LISTING;
  const q =
    referrer.kind === 'invite'
      ? new URLSearchParams({ ensydo_invite: referrer.handle, server: referrer.server })
      : new URLSearchParams({ ensydo_from: 'web', server: referrer.server });
  return `${PLAY_LISTING}&referrer=${encodeURIComponent(q.toString())}`;
}
