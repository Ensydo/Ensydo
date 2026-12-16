import { feedback } from '../feedback.svelte';
import { m } from '../i18n';
import { storePending } from '../unsaved';
import { native, type PlayUpdateInfo } from './bridge';

/**
 * A new app version from Google Play (YfZmPVwu): Play's In-App Updates
 * (PlayUpdate.kt), for apps Play installed (internal and closed testing tracks too). Asked at every
 * start and whenever the app comes back (index.ts), after it booted: never in the way of starting
 * or of working offline (no Play, no network: nothing happens). Sideloaded APKs and the F-Droid
 * build get `unavailable` and keep the release toast (update.ts).
 */

/**
 * Whether every newer version shows Play's full-screen "Update available" (the immediate flow) at
 * once. Off since 2026-12-16 (it was on while Ensydo wasn't public, from 2026-12-03; the user
 * turned it off): a newer version is only offered in the account menu ("Update the app"), which
 * starts the same screen when tapped. An update left half way is still resumed (`playPlan`).
 */
export const ALWAYS_IMMEDIATE = false;
// (play-update.test.ts pins it: flipping it means editing that test too.)

/**
 * After the user leaves Play's screen without updating, it's shown again at the next start, or
 * when the app comes back after this long: an update is pushed, but never in a loop.
 */
export const PROMPT_EVERY_MS = 60 * 60_000;

/**
 * Coming back sooner than this (a file picker, the share sheet, a purchase) never shows Play's
 * screen: it would restart the app in the middle of something.
 */
export const SHORT_AWAY_MS = 5 * 60_000;

/** What to do with what Play said: show its screen now, offer it in the account menu, or nothing. */
export function playPlan(
  info: PlayUpdateInfo,
  o: { now: number; lastPrompt: number | null; alwaysImmediate: boolean; away?: number },
): 'immediate' | 'offer' | 'none' {
  const due =
    (o.away ?? Infinity) >= SHORT_AWAY_MS &&
    (o.lastPrompt === null || o.now - o.lastPrompt >= PROMPT_EVERY_MS);
  // Accepted before and left half way (the app ended during the download): Play's screen again to
  // finish it (its own guidance), whatever the switch says; but not in a loop either.
  if (info.state === 'inProgress') return due ? 'immediate' : 'none';
  if (info.state !== 'available' || !info.immediate) return 'none';
  if (!o.alwaysImmediate) return 'offer';
  return due ? 'immediate' : 'none';
}

/**
 * When Play's screen was last shown in this run of the app (null: not yet, so at every start).
 * In sessionStorage: a reload of the page isn't a new start.
 */
const PROMPTED_KEY = 'ensydo:play-update-prompted';
function lastPrompt(): number | null {
  const v = Number(sessionStorage.getItem(PROMPTED_KEY));
  return v > 0 ? v : null;
}

async function start(): Promise<string> {
  // Play installs and restarts the app at the end: what's typed is stored first.
  await storePending();
  return native.startPlayUpdate();
}

/**
 * Asks Play and acts on it (`playPlan`); `away`: ms in the background before this (a start: none). Says what happened: `started` (Play's screen is up),
 * `offered` (the account menu), `none` (nothing newer, or shown lately), `unavailable` (not a Play
 * install: the release toast still applies), `failed` (Play didn't answer).
 */
export async function checkPlayUpdate({
  now = Date.now(),
  away = Infinity,
  alwaysImmediate = ALWAYS_IMMEDIATE,
}: { now?: number; away?: number; alwaysImmediate?: boolean } = {}): Promise<
  'started' | 'offered' | 'none' | 'unavailable' | 'failed'
> {
  const info = await native.playUpdateInfo();
  if (info.state === 'unavailable' || info.state === 'failed') return info.state;
  const plan = playPlan(info, { now, lastPrompt: lastPrompt(), alwaysImmediate, away });
  if (plan === 'offer') {
    feedback.update = { label: m.update_app(), short: m.update_app_short(), run: start };
    return 'offered';
  }
  if (plan === 'none') return 'none';
  sessionStorage.setItem(PROMPTED_KEY, String(now));
  return (await start()) === 'started' ? 'started' : 'none';
}
