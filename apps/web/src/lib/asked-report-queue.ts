import type { AskedReport } from './asked-report';

/**
 * When to ask for a report and how a yes reaches the server (https://app.ensydo.com/t/8hkzzCvi):
 *
 * - **Only with Send diagnostics off** (with it on, the error went out already, ./report).
 * - **Once per kind of error and session** (`AskedReport.kind`), and at most `MAX_ASKS` times a
 *   session whatever the kinds: never a loop of prompts. The session is the tab's
 *   (sessionStorage), so a crash's Reload doesn't ask again for the same thing.
 * - **"Don't ask again"** is the synced setting `askReports` (app/synced-settings): the caller
 *   passes it in.
 * - **A yes waits until it can go**: kept in localStorage (`QUEUE_KEY`) and sent when online,
 *   dropped after `MAX_AGE_MS`. Its own queue, not ./report's: that one is emptied while
 *   diagnostics are off, and a yes is a yes for this report only.
 *
 * Storage and fetch come in as arguments, so the tests run without a browser.
 */

export const MAX_ASKS = 3;
export const MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const MAX_QUEUED = 5;
export const ASKED_KEY = 'ensydo:report-asked';
export const QUEUE_KEY = 'ensydo:asked-report-queue';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function read<T>(store: Store | undefined, key: string, fallback: T): T {
  try {
    const raw = store?.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(store: Store | undefined, key: string, value: unknown[]) {
  try {
    if (value.length) store?.setItem(key, JSON.stringify(value));
    else store?.removeItem(key);
  } catch {
    // Storage full or unavailable: nothing kept.
  }
}

export interface AskState {
  /** Send diagnostics is on: errors go out by themselves, nobody is asked */
  diagnostics: boolean;
  /** The synced `askReports` (false after "Don't ask again") */
  askReports: boolean;
  /** The synced `alwaysReports` (Always send crash reports, pYYOGHqD): sent without asking */
  always?: boolean;
}

/** Whether to ask for a report of this kind now. Doesn't count it: `noteAsked` does. */
export function mayAsk(kind: string, state: AskState, session: Store | undefined): boolean {
  if (state.diagnostics || state.always || !state.askReports) return false;
  return fresh(kind, session);
}

/**
 * Whether to send a report of this kind now without asking (Always send crash reports), with the
 * same limits as asking: once per kind and MAX_ASKS a session. Doesn't count it: `noteAsked` does.
 */
export function maySendUnasked(kind: string, state: AskState, session: Store | undefined): boolean {
  return !state.diagnostics && !!state.always && fresh(kind, session);
}

function fresh(kind: string, session: Store | undefined): boolean {
  const asked = read<string[]>(session, ASKED_KEY, []);
  return asked.length < MAX_ASKS && !asked.includes(kind);
}

/** The prompt for this kind showed (whatever the answer): not again this session. */
export function noteAsked(kind: string, session: Store | undefined) {
  const asked = read<string[]>(session, ASKED_KEY, []);
  if (!asked.includes(kind)) write(session, ASKED_KEY, [...asked, kind].slice(-MAX_ASKS * 4));
}

/** The reports said yes to that haven't gone out yet, oldest first */
export function queuedReports(store: Store | undefined): AskedReport[] {
  const list = read<unknown>(store, QUEUE_KEY, []);
  return Array.isArray(list) ? (list as AskedReport[]) : [];
}

/** A yes: kept until `flushReports` sends it. */
export function queueReport(report: AskedReport, store: Store | undefined) {
  write(store, QUEUE_KEY, [...queuedReports(store), report].slice(-MAX_QUEUED));
}

export type Send = (reports: AskedReport[]) => Promise<Response>;

/**
 * Sends what's queued, drops what's older than a day. Sent or refused for good (a 4xx but 429):
 * gone; offline or the server away: kept for the next try. Never throws.
 */
export async function flushReports(send: Send, store: Store | undefined, now = Date.now()) {
  const fresh = queuedReports(store).filter((r) => now - r.at < MAX_AGE_MS && r.at <= now);
  write(store, QUEUE_KEY, fresh);
  if (!fresh.length) return;
  try {
    const res = await send(fresh);
    const done = res.ok || (res.status >= 400 && res.status < 500 && res.status !== 429);
    // Only those sent: a yes queued while this was out stays.
    if (done)
      write(
        store,
        QUEUE_KEY,
        queuedReports(store).filter((r) => !sameReport(fresh, r)),
      );
  } catch {
    // Offline: kept.
  }
}

function sameReport(list: AskedReport[], r: AskedReport) {
  return list.some((s) => s.kind === r.kind && s.at === r.at);
}
