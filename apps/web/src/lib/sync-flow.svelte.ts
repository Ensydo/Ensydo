import {
  TRIAL_ENTRIES,
  type Me,
  type TrialStartResponse,
  type TrialEntry,
  type TrialPlatform,
} from '@ensydo/kernel';
import * as api from './api';
import { billing, formatPrice } from './billing.svelte';
import { feedback } from './feedback.svelte';
import { getLocale, intlLocale, m } from './i18n';
import { isDesktop, isExtension, isNative } from './native/platform';
import { spanSinkOn, traceSpan } from './telemetry-span';
import { syncStatus } from './trial-status';

/**
 * The sync flow (T0GEFYhj, behind the `sync-flow` flag): Start syncing (step 1, SyncStartScreen)
 * → the new account (step 2, LoginScreen) → the free trial and the move in, the recovery key
 * (step 3, RecoveryKeyScreen) → "Sync is on" (SyncDoneScreen). Where it was opened from goes
 * along to the trial request for the funnel's counts (Z2BjxUrE), across a redirect (the app's
 * sign-in through the browser).
 */
const ENTRY_KEY = 'ensydo:sync-entry';
const WHAT_KEY = 'ensydo:sync-what';

export const syncFlow = $state({
  /** Step 1 is shown (over the app, which stays as it is behind it) */
  start: false,
  /** The trial started (or the plan synced) and the tasks moved: "Sync is on" is shown */
  done: null as { until: string | null } | null,
  /**
   * Share was asked for in local mode (gFiOFrVt): the sheet that says it needs sync
   * (SyncNeededSheet), with Start syncing. `name`: the list's.
   */
  needed: null as { kind: 'share'; name: string } | null,
  /**
   * An account without a plan that never had its trial (signed up elsewhere, made before billing
   * was on, an admin's invitation): the free trial is offered once, over the app
   * (TrialOfferScreen), or again from the banner or the account menu: where it was opened from.
   * Its Not now leaves the banner (plan-notices.ts).
   */
  offer: null as TrialEntry | null,
  /**
   * Step 1 came from the start screen's Sync my devices, over a profile made for it a moment ago:
   * its Back goes back to the start screen, not into the app.
   */
  fromStart: false,
});

/**
 * Signed up on the login screen with the trial's line on the form: the
 * free trial starts once the account is in, said by "Your free trial has started", no offer first.
 */
const SIGNUP_KEY = 'ensydo:trial-on-signup';
export function trialOnSignup() {
  try {
    sessionStorage.setItem(SIGNUP_KEY, '1');
  } catch {
    // (Storage off: the offer comes instead.)
  }
}
export function takeTrialOnSignup(): boolean {
  try {
    const asked = sessionStorage.getItem(SIGNUP_KEY) === '1';
    sessionStorage.removeItem(SIGNUP_KEY);
    return asked;
  } catch {
    return false;
  }
}
/** Whether the sign-up form says it starts the trial (and then does) */
export const signupStartsTrial = () => (billing.offer?.trialDays ?? 0) > 0;

/** The accounts the free trial was offered to on this device, once each */
const OFFERED_KEY = 'ensydo:trial-offered';

/**
 * After a sync (sync-loop): offers the free trial over the app, once per account and device
 * (counted once it shows, `offeredTrial`), when the server says the trial can start and nothing
 * else of the flow is showing.
 */
export function offerTrialOnce(me: Pick<Me, 'id' | 'plan' | 'trialOpen'>, busy: boolean): boolean {
  if (busy || syncFlow.start || syncFlow.done || syncFlow.offer) return false;
  if (syncStatus(me, billing.offer?.trialDays ?? 0)?.kind !== 'offer') return false;
  try {
    const seen = JSON.parse(localStorage.getItem(OFFERED_KEY) ?? '[]') as string[];
    if (seen.includes(me.id)) return false;
  } catch {
    // (Storage off: offered at every start, as the banner would be.)
  }
  syncFlow.offer = 'offer';
  return true;
}

/** The trial's offer showed to this account (TrialOfferScreen): not offered by itself again. */
export function offeredTrial(id: string, from: TrialEntry) {
  funnel('shown', { entry: from });
  try {
    const seen = JSON.parse(localStorage.getItem(OFFERED_KEY) ?? '[]') as string[];
    if (!seen.includes(id))
      localStorage.setItem(OFFERED_KEY, JSON.stringify([...seen, id].slice(-20)));
  } catch {
    // (Storage off: offered at every start.)
  }
}

/**
 * Starts the free trial for the signed-in account (its offer, Settings › Plan). `started` false:
 * the server gave none (the plan then). The caller shows "Your free trial has started" once the
 * account says so (`syncFlow.done`).
 */
export async function startTrialHere(from: TrialEntry): Promise<TrialStartResponse> {
  try {
    sessionStorage.setItem(ENTRY_KEY, from);
  } catch {
    // (Storage off: counted without its entry point.)
  }
  // Nothing came along from local mode here.
  keepWhat(null);
  const res = await startTrial();
  funnel('trial', { entry: from, started: res.started });
  return res;
}

/** Opens step 1, from `entry`. */
export function openSyncFlow(entry: TrialEntry = 'settings', { fromStart = false } = {}) {
  try {
    sessionStorage.setItem(ENTRY_KEY, entry);
  } catch {
    // (Storage off: counted without its entry point.)
  }
  syncFlow.fromStart = fromStart;
  syncFlow.start = true;
  funnel('start', { entry });
}

export type FunnelStep =
  /** A way in was shown (the Get started card, the Share sheet, the start screen's button…) */
  | 'shown'
  /** Step 1 opened */
  | 'start'
  /** Step 1's Start free trial: on to the account */
  | 'account'
  /** "Sync is on" */
  | 'done'
  /** "Other devices" answered with Just this device */
  | 'only-here'
  /** The server started the trial, or gave none (`started`) */
  | 'trial'
  /** Not now on the trial's offer */
  | 'not-now';

// eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
const funnelShown = new Set<string>();
/** Steps before an account, kept on this device until there is one (local mode sends nothing) */
export const FUNNEL_KEY = 'ensydo:sync-funnel';
/** At most this many kept: counts, not a history */
const FUNNEL_MAX = 30;

type Kept = { at: number; attributes: Record<string, number | string | boolean> };

/**
 * How far people get before and through the flow (Z2BjxUrE), a span `sync funnel`: the step, the
 * way in, counts and times only, never content. Sent only while diagnostics are on. Local mode has no diagnostics and sends nothing, so its steps are kept here and
 * sent when "Sync is on" shows, if the new account's diagnostics are on; dropped otherwise
 * (`flushFunnel`). A way in counts as shown once per start of the app.
 */
export function funnel(step: FunnelStep, attributes: Record<string, number | string | boolean>) {
  if (step === 'shown') {
    const key = String(attributes.entry);
    if (funnelShown.has(key)) return;
    funnelShown.add(key);
  }
  const all = { step, platform: platform(), ...attributes };
  // There's an account by then: its diagnostics decide.
  if (spanSinkOn() || step === 'done') {
    traceSpan('sync funnel', Date.now(), all);
    return;
  }
  try {
    const kept = JSON.parse(localStorage.getItem(FUNNEL_KEY) ?? '[]') as Kept[];
    kept.push({ at: Date.now(), attributes: all });
    localStorage.setItem(FUNNEL_KEY, JSON.stringify(kept.slice(-FUNNEL_MAX)));
  } catch {
    // (Storage off: not counted.)
  }
}

/** The account is there ("Sync is on"): the kept steps go out with diagnostics on, else away. */
export function flushFunnel() {
  try {
    const kept = JSON.parse(localStorage.getItem(FUNNEL_KEY) ?? '[]') as Kept[];
    localStorage.removeItem(FUNNEL_KEY);
    if (spanSinkOn()) for (const k of kept) traceSpan('sync funnel', k.at, k.attributes);
  } catch {
    // (Storage off or unreadable: nothing kept.)
  }
}

/** What comes along: "47 tasks and 6 lists", and how many things that is (for the verb) */
export interface Along {
  what: string;
  count: number;
}

/** What step 1 counted: "Sync is on" says it's in. */
export function keepWhat(along: Along | null) {
  try {
    if (along) sessionStorage.setItem(WHAT_KEY, JSON.stringify(along));
    else sessionStorage.removeItem(WHAT_KEY);
  } catch {
    // (Storage off: the end says nothing about them.)
  }
}
export function keptWhat(): Along | null {
  try {
    const raw = sessionStorage.getItem(WHAT_KEY);
    return raw ? (JSON.parse(raw) as Along) : null;
  } catch {
    return null;
  }
}

/** Where the flow was opened from (kept for its whole way, across a sign-on's redirect) */
export function entry(): TrialEntry | undefined {
  try {
    const kept = sessionStorage.getItem(ENTRY_KEY);
    // One the server wouldn't take (an older build's) would cost the trial: left out instead.
    return (TRIAL_ENTRIES as readonly string[]).includes(kept ?? '')
      ? (kept as TrialEntry)
      : undefined;
  } catch {
    return undefined;
  }
}

export const platform = (): TrialPlatform =>
  isExtension ? 'extension' : isDesktop ? 'desktop' : isNative ? 'android' : 'web';

/**
 * The new account's free trial (POST /api/billing/trial). The plan it has then: a trial, or none
 * (no trial for it: the flow offers a plan).
 */
export async function startTrial(): Promise<TrialStartResponse> {
  const locale = getLocale();
  const res = await api.startTrial({
    platform: platform(),
    ...(entry() ? { entry: entry() } : {}),
    ...(locale === 'de' || locale === 'en' ? { locale } : {}),
  });
  return res;
}

/**
 * Whether sync is sold here: the start screen's Create an account, the restore's offer and the
 * website's link (gFiOFrVt) need it; the ways in from local mode show anyway, their price once known. The
 * Play build (`billing.sells` false, hTzfvT2F) offers them only while the server gives a trial:
 * starting it costs nothing, and paying is never offered there (the trial's emails and the web
 * do that). `billing.load()` first; until it answered, nothing is offered.
 */
export function syncOffered(): boolean {
  return (
    !!billing.offer?.prices.some((p) => p.id === 'month') &&
    (billing.sells || (billing.offer.trialDays ?? 0) > 0)
  );
}

/** "4 €": the monthly price, as the person's language writes it */
export function monthPrice(): string | null {
  const month = billing.offer?.prices.find((p) => p.id === 'month');
  return month ? formatPrice(month, intlLocale()) : null;
}

/**
 * A way in's button: the trial while the server gives one ("Sync my devices · 14 days free", with
 * "Then 4 € / month." under it), else the price (T0GEFYhj). The Play build never names
 * a price (hTzfvT2F). Local mode has no account yet, so a trial is assumed; an address that had
 * one gets the plan at the flow's end. Prices not known (local mode asks no server until a way in
 * is opened; a server without billing): the way in alone.
 */
export function offerButton(what: string): { label: string; then: string | null } {
  const price = monthPrice();
  const days = billing.offer?.trialDays ?? 0;
  if (!billing.offer || !price || (days <= 0 && !billing.sells)) return { label: what, then: null };
  return days > 0
    ? {
        label: m.sync_offer_go_trial({ what, days }),
        // The Play build names no price (hTzfvT2F).
        then: billing.sells ? m.sync_offer_then({ price }) : null,
      }
    : { label: m.sync_offer_go_price({ what, price }), then: null };
}

/**
 * The website's link (`https://app.ensydo.com/?sync`, entry A): the `sync` parameter is taken off
 * the address (path and hash stay) and remembered for this page load. Returns whether it was there.
 */
let syncLink = false;
export function takeSyncLink(): boolean {
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a one-off read, not state
  const params = new URLSearchParams(location.search);
  if (!params.has('sync')) return syncLink;
  syncLink = true;
  params.delete('sync');
  const rest = params.toString();
  try {
    history.replaceState(
      history.state,
      '',
      location.pathname + (rest ? `?${rest}` : '') + location.hash,
    );
  } catch {
    // (No history: the parameter stays, and is taken again at most once per load.)
  }
  return true;
}

/**
 * Acts on the website's link once the app has settled: on the start screen the same as "Create an
 * account" (a local profile, then step 1); in local mode step 1; signed in: nothing. Returns true
 * when the link is dealt with (acted on, or nothing to do), false to try again later.
 */
export async function actOnSyncLink(app: {
  readonly screen: string;
  readonly local: boolean;
  getStarted(): Promise<void>;
}): Promise<boolean> {
  if (!syncLink) return true;
  await billing.load();
  // Read again after the wait: Get started may have been tapped meanwhile.
  if (!syncLink) return true;
  if (!syncOffered()) {
    syncLink = false;
    return true;
  }
  if (app.screen === 'start') {
    syncLink = false;
    await app.getStarted();
    // (A start that failed shows its error, not the flow.)
    if (app.local) openSyncFlow('site');
    return true;
  }
  if (app.screen === 'ready') {
    syncLink = false;
    if (app.local) openSyncFlow('site');
    return true;
  }
  return false;
}

/** Restore on a fresh device (local mode) is done: sync is offered once, as a banner. */
export async function offerSyncAfterRestore() {
  // Right after a restore the user just did (the start screen asked already: cached).
  await billing.load();
  if (!syncOffered()) return;
  funnel('shown', { entry: 'restore' });
  feedback.warn({
    key: 'restore-sync',
    tone: 'offer',
    message: m.restore_sync_offer(),
    action: {
      label: m.sync_start(),
      run: () => {
        feedback.clear('restore-sync');
        openSyncFlow('restore');
      },
    },
  });
}
