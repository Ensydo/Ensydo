/**
 * The store review prompt (Play build only, https://app.ensydo.com/t/BSEQ5pHl; design 3 of
 * https://app.ensydo.com/t/yXgpLgmS): at the all-done moment, once the tick has played, the app
 * asks Google Play for its review card (Review.kt) when every rule below holds. **Never our own
 * "Do you like Ensydo?" question first**: Google forbids review gating. Play decides whether its
 * card shows (its own quota) and never says whether it did.
 *
 * Everything it counts stays on this device (localStorage, `ensydo:review`) and is never sent.
 */

export const REVIEW_NEEDS = {
  /** Installed at least this many days ago */
  installedDays: 14,
  /** Used on at least this many different days */
  usedDays: 7,
  /** At least this many tasks ticked off */
  ticked: 15,
  /** No error banner and no client error in this many days */
  quietDays: 3,
  /** Not asked in this many days */
  againDays: 120,
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;

/** What the rules look at */
export interface ReviewFacts {
  /** The Play flavor (bridge.ts `reviewInfo`); false on the web, the desktop, F-Droid, old APKs */
  playBuild: boolean;
  /** Google Play installed it (install source com.android.vending) */
  fromPlay: boolean;
  /** First install (ms); 0 when unknown */
  installedAt: number;
  /** Different days the app was used on */
  usedDays: number;
  /** Tasks ticked off */
  ticked: number;
  /** The last error banner or client error (ms), or null */
  problemAt: number | null;
  /** A feedback thread waits for our answer (`setFeedbackWaiting`) */
  feedbackWaiting: boolean;
  /** When we last asked Play (ms), or null */
  askedAt: number | null;
  online: boolean;
  now: number;
}

/** Why it doesn't ask (in the rules' order) */
export type ReviewBlock =
  | 'not-play-build'
  | 'not-from-play'
  | 'installed-recently'
  | 'used-few-days'
  | 'few-ticked'
  | 'recent-problem'
  | 'feedback-waiting'
  | 'asked-recently'
  | 'offline';

/** Whether the all-done moment may ask Play for a review, and every reason it may not */
export function reviewDecision(f: ReviewFacts): { ask: boolean; because: ReviewBlock[] } {
  const because: ReviewBlock[] = [];
  if (!f.playBuild) because.push('not-play-build');
  else if (!f.fromPlay) because.push('not-from-play');
  if (!f.installedAt || f.now - f.installedAt < REVIEW_NEEDS.installedDays * DAY_MS)
    because.push('installed-recently');
  if (f.usedDays < REVIEW_NEEDS.usedDays) because.push('used-few-days');
  if (f.ticked < REVIEW_NEEDS.ticked) because.push('few-ticked');
  if (f.problemAt !== null && f.now - f.problemAt < REVIEW_NEEDS.quietDays * DAY_MS)
    because.push('recent-problem');
  if (f.feedbackWaiting) because.push('feedback-waiting');
  if (f.askedAt !== null && f.now - f.askedAt < REVIEW_NEEDS.againDays * DAY_MS)
    because.push('asked-recently');
  if (!f.online) because.push('offline');
  return { ask: because.length === 0, because };
}

/**
 * The all-done moment: the task just ticked off was the last open task of its list. Notes have
 * no checkbox and don't count; the ticked one may still be in `open` while the view catches up.
 */
export function isAllDone(open: readonly { id: string; kind: string }[], tickedId: string) {
  return !open.some((t) => t.kind === 'task' && t.id !== tickedId);
}

// ---------------------------------------------------------------- Counters on this device

const KEY = 'ensydo:review';

export interface ReviewCounters {
  /** Different days used on */
  days: number;
  /** The last of them ("YYYY-MM-DD", local) */
  lastDay: string | null;
  ticked: number;
  problemAt: number | null;
  askedAt: number | null;
}

const EMPTY: ReviewCounters = { days: 0, lastDay: null, ticked: 0, problemAt: null, askedAt: null };

type Store = Pick<Storage, 'getItem' | 'setItem'>;

function store(): Store | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function readCounters(s: Store | null = store()): ReviewCounters {
  try {
    const raw = s?.getItem(KEY);
    return raw ? { ...EMPTY, ...(JSON.parse(raw) as Partial<ReviewCounters>) } : { ...EMPTY };
  } catch {
    return { ...EMPTY };
  }
}

function change(fn: (c: ReviewCounters) => void, s: Store | null = store()) {
  if (!s) return;
  try {
    const c = readCounters(s);
    fn(c);
    s.setItem(KEY, JSON.stringify(c));
  } catch {
    // Storage full or unavailable: the prompt just waits longer.
  }
}

/** The local day of `at`, as "YYYY-MM-DD" */
export function dayOf(at: number) {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The app is used now (at start, on a tick): counts the day once */
export function noteUse(now = Date.now(), s?: Store | null) {
  const day = dayOf(now);
  change((c) => {
    if (c.lastDay === day) return;
    c.days += 1;
    c.lastDay = day;
  }, s);
}

/** A task was ticked off */
export function noteTick(now = Date.now(), s?: Store | null) {
  noteUse(now, s);
  change((c) => void (c.ticked += 1), s);
}

/** An error banner showed or a client error happened. Never throws. */
export function noteProblem(now = Date.now(), s?: Store | null) {
  change((c) => void (c.problemAt = now), s);
}

/** We asked Play for its card */
export function noteAsked(now = Date.now(), s?: Store | null) {
  change((c) => void (c.askedAt = now), s);
}

// ---------------------------------------------------------------- The feedback hook

let feedbackWaiting: () => boolean = () => false;

/**
 * The in-app feedback (https://app.ensydo.com/t/ouzTWmji) tells here whether one of the user's
 * threads waits for our answer: no review prompt then. Until it's wired, nothing waits.
 */
export function setFeedbackWaiting(fn: () => boolean) {
  feedbackWaiting = fn;
}

// ---------------------------------------------------------------- The moment

export interface ReviewEnv {
  /** bridge.ts `reviewInfo`: null where there's no Play build (web, desktop, old APKs) */
  info(): Promise<{ playBuild: boolean; fromPlay: boolean; installedAt: number } | null>;
  /** Asks Play for its card (bridge.ts `askReview`) */
  ask(): Promise<unknown>;
  /** Resolves once the tick and the row's move have played (calm.ts `afterMotion`) */
  afterMotion(): Promise<void>;
  online(): boolean;
  /** The user is typing or in the middle of a gesture: not now */
  busy(): boolean;
  now(): number;
  store?: Store | null;
}

let asking = false;

/**
 * A task was ticked off (actions.toggle, once its edit is saved): counts it, and when it was the
 * last open task of its list (`allDone`), waits for the tick to play, then asks Play for its card
 * if every rule holds. Returns whether it asked. Never throws.
 */
export async function reviewAfterTick(allDone: boolean, env: ReviewEnv): Promise<boolean> {
  try {
    noteTick(env.now(), env.store);
  } catch {
    // Counting must never break a tick.
  }
  if (!allDone || asking) return false;
  asking = true;
  try {
    const info = await env.info();
    if (!info?.playBuild) return false;
    await env.afterMotion();
    const c = readCounters(env.store);
    const { ask } = reviewDecision({
      ...info,
      usedDays: c.days,
      ticked: c.ticked,
      problemAt: c.problemAt,
      askedAt: c.askedAt,
      feedbackWaiting: feedbackWaiting(),
      online: env.online(),
      now: env.now(),
    });
    if (!ask || env.busy()) return false;
    noteAsked(env.now(), env.store);
    await env.ask();
    return true;
  } catch {
    return false;
  } finally {
    asking = false;
  }
}
