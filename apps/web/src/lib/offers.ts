import { feedback, type Notice } from './feedback.svelte';
import { m } from './i18n';

/**
 * Offer banners (the Android app, a passkey; https://app.ensydo.com/t/DLYdT0wW):
 * at most one a start, so they don't land together; one counts as answered only once its action
 * is taken, not once it's shown (a reload before reading it brings it back); ✕ means "not now",
 * and after `CLOSES` of those it no longer shows as a banner. What it offers stays in Get started
 * or Apps & devices either way, and closing it says so. Kept per device.
 */
export const CLOSES = 2;

export interface OfferState {
  closed: number;
  answered: boolean;
}

const KEY = (key: string) => `ensydo:offer:${key}`;

export function readOffer(key: string, legacy?: string): OfferState {
  try {
    const raw = localStorage.getItem(KEY(key));
    if (raw) return JSON.parse(raw) as OfferState;
    // Shown once before this rule (the old once-a-device flag): one more chance.
    if (legacy && localStorage.getItem(legacy)) return { closed: 1, answered: false };
  } catch {
    // No storage: as new.
  }
  return { closed: 0, answered: false };
}

function writeOffer(key: string, state: OfferState) {
  try {
    localStorage.setItem(KEY(key), JSON.stringify(state));
  } catch {
    // No storage: it may come again; fine.
  }
}

/** Whether an offer in `state` may show as a banner */
export const offerDue = (state: OfferState) => !state.answered && state.closed < CLOSES;

let shownThisStart: string | null = null;

/** For tests: a new start */
export function newStart() {
  shownThisStart = null;
}

/** Takes this start's one offer for `key`: false if another offer showed in it already */
export function claimStart(key: string): boolean {
  if (shownThisStart && shownThisStart !== key) return false;
  shownThisStart = key;
  return true;
}

/**
 * Shows `notice` (an offer: tone, icon, action) unless it was answered, closed often enough, or
 * another offer showed in this start already. `legacy`: the localStorage flag it had before;
 * `closed`: where it's still to be had, said when it's closed (the account menu by default).
 * Returns whether it showed.
 */
export function offer(
  notice: Omit<Notice, 'tone' | 'onclose'> & { action: NonNullable<Notice['action']> },
  { legacy, closed }: { legacy?: string; closed?: string } = {},
): boolean {
  const { key } = notice;
  const state = readOffer(key, legacy);
  if (!offerDue(state) || !claimStart(key)) return false;
  const run = notice.action.run;
  feedback.warn({
    ...notice,
    tone: 'offer',
    action: {
      label: notice.action.label,
      run: () => {
        writeOffer(key, { ...readOffer(key, legacy), answered: true });
        return run();
      },
    },
    onclose: () => {
      const now = readOffer(key, legacy);
      writeOffer(key, { ...now, closed: now.closed + 1 });
      feedback.note(closed ?? m.offer_still_there());
    },
  });
  return true;
}
