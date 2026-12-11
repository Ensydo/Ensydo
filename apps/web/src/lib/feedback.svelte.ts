import { untrack, type Component } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';
import { offerReport, withdrawReport } from './asked-report-hook';
import { reportedBanner } from './asked-report';
import { animationRate, slowed } from './animation-speed';
import { noteProblem } from './review-prompt';

/**
 * What the app tells about what just happened, one place for each kind (docs/decisions.md,
 * "Feedback without toasts"):
 * - something that can be taken back: the Undo button (UndoDock: the bottom left corner on
 *   phones, the bottom of the list pane on desktops), with where a task went if that's elsewhere;
 * - something that didn't work and needs the user: a banner at the top of the pane (Notices);
 * - everything else answers where it happened (a menu item says Copied), or not at all.
 */

/** How long an Undo stays */
export const UNDO_MS = 6000;
/** How long a note without Undo stays (Link copied by shortcut, why a row can't be dragged) */
export const NOTE_MS = 2500;
/** How long an Undo with a second line stays: time to read it */
export const DETAIL_MS = 10_000;

/** Where a task went: the list (and the task in it) that Show opens. */
export interface Destination {
  listId: string;
  taskId?: string;
  /** More tasks there, lit with it (a batch moved) */
  others?: string[];
  /** Moved to another section of its list: Show is offered in that list too, named so */
  section?: string;
}

/**
 * Where Show takes the user, unless they're there already: the list, and the name its button
 * gives (the section's, for a task moved within the list shown).
 */
export function showTarget<L extends { id: string; name: string }>(
  to: Destination | null | undefined,
  current: string | undefined,
  lists: L[],
): { list: L; name: string } | null {
  if (!to || (current === to.listId && to.section === undefined)) return null;
  const list = lists.find((l) => l.id === to.listId);
  if (!list) return null;
  return { list, name: (current === to.listId ? to.section : list.name) || '' };
}

export interface Action {
  label: string;
  run: () => unknown;
}

export interface Entry {
  id: number;
  message: string;
  /** Phones: a word or two beside Undo, where there's little room (else `message`) */
  short: string | null;
  /** Phones: a muted line under `short`, for what the word leaves out (a repeating task's next date) */
  line: string | null;
  /** A second, smaller line under the message (what a duplicate left behind); stays on phones */
  detail: string | null;
  /** Takes it back; none for a note */
  undo: (() => unknown) | null;
  /** Runs when it goes without Undo (deleting for good happens only then) */
  commit: (() => unknown) | null;
  to: Destination | null;
  /** A note's one thing to do about it, a button beside its words (Edit a picture just attached) */
  action: Action | null;
  duration: number;
  /** Time left when its timer last stopped (at 1×: the debug speed stretches it, see `slowed`) */
  left: number;
  /** When its timer last started; null while it's held */
  since: number | null;
  timer: ReturnType<typeof setTimeout> | null;
}

export interface Notice {
  /** One banner per key: the same problem again replaces it */
  key: string;
  /** `offer`: a suggestion (add a passkey), not a problem: calm colours, its own icon */
  tone?: 'offer';
  /**
   * Where the account stands (its plan), not something gone wrong: no Tell us and no report
   * offered, whatever its tone
   */
  account?: boolean;
  /**
   * This version is too old for the server: its action updates the app (update-now.ts). Nothing
   * went wrong to tell us about, so no Tell us and no report offered (BEDaDKMt)
   */
  update?: boolean;
  icon?: Component;
  message: string;
  detail?: string;
  action?: { label: string; run: () => unknown };
  /** More buttons after the action; `faint`: a quiet way out (Not now), in muted text */
  more?: { label: string; run: () => unknown; faint?: boolean; testid?: string }[];
  /** Its ✕ was pressed (not its action) */
  onclose?: () => void;
}

export interface UpdateOffer {
  label: string;
  /** Its button's word next to "New version ready" (the account menu) */
  short: string;
  run: () => unknown;
}

let nextId = 1;

class Feedback {
  /** Live entries, oldest first. The newest is shown; the older ones still take ⌘Z until they run out. */
  entries = $state.raw<Entry[]>([]);
  /** What holds the shown entry's timer: the pointer over it, + being dragged, the keyboard up */
  readonly holds = new SvelteSet<string>();
  notices = $state.raw<Notice[]>([]);
  /** A new version waits: the account menu offers it (with a dot on the picture). */
  update = $state.raw<UpdateOffer | null>(null);
  /** Phones (MobileNav): + is dragged (the Inbox target takes the corner); the keyboard is up; the
   * bar stepped aside for a task open in place. MainApp: the task sheet is up, over the bar. No Undo
   * shows while the pill is hidden (c1iH8zyZ): it's back on the pill once the card closes.
   * `height`: the bar's (px, 0 before it's laid out): the dock sits right above it. */
  readonly phoneNav = $state({
    dragging: false,
    keyboard: false,
    away: false,
    sheet: false,
    height: 0,
  });

  get shown(): Entry | null {
    return this.entries.at(-1) ?? null;
  }

  /** Something done that `undo` takes back; `to`: where a task went, if not in sight. */
  undoable(
    message: string,
    undo: () => unknown,
    opts: {
      to?: Destination;
      commit?: () => unknown;
      short?: string;
      line?: string;
      detail?: string;
      /** One more thing to do instead (a subtask moved to another section: Make it a task) */
      action?: Action;
    } = {},
  ) {
    return this.#push(
      message,
      opts.short ?? null,
      undo,
      opts.commit ?? null,
      opts.to ?? null,
      opts.detail ? DETAIL_MS : UNDO_MS,
      opts.detail ?? null,
      opts.action ?? null,
      opts.line ?? null,
    );
  }

  /** A short note where the Undo button goes, for what has no place of its own to answer. */
  note(message: string, to?: Destination, duration = NOTE_MS) {
    return this.#push(message, null, null, null, to ?? null, duration);
  }

  /** A note with a button that does something about it; it stays as long as an Undo (or `duration`). */
  offer(message: string, action: Action, duration = UNDO_MS) {
    return this.#push(message, null, null, null, null, duration, null, action);
  }

  /** The shown entry's action: it runs, and the entry goes. */
  act(id = this.shown?.id) {
    const e = this.entries.find((x) => x.id === id);
    if (!e?.action) return false;
    this.#drop(e, true);
    void e.action.run();
    return true;
  }

  #push(
    message: string,
    short: string | null,
    undo: (() => unknown) | null,
    commit: (() => unknown) | null,
    to: Destination | null,
    duration: number,
    detail: string | null = null,
    action: Action | null = null,
    line: string | null = null,
  ) {
    // A note never stacks: the one before it goes (an Undo behind it stays for ⌘Z).
    const shown = this.shown;
    if (shown && !shown.undo) this.#drop(shown, false);
    const entry: Entry = {
      id: nextId++,
      message,
      short,
      line,
      detail,
      undo,
      commit,
      to,
      action,
      duration,
      left: duration,
      since: null,
      timer: null,
    };
    this.entries = [...this.entries, entry];
    this.#sync();
    return entry.id;
  }

  /** Undo on the shown entry, or by id. */
  undo(id = this.shown?.id) {
    const e = this.entries.find((x) => x.id === id);
    if (!e?.undo) return false;
    this.#drop(e, false);
    void e.undo();
    return true;
  }

  /** ⌘Z: the newest entry that can be undone. */
  undoLatest() {
    const e = this.entries.findLast((x) => x.undo);
    return e ? this.undo(e.id) : false;
  }

  /** Swiped away or Escape: goes now, as if it had run out. */
  dismiss(id = this.shown?.id) {
    const e = this.entries.find((x) => x.id === id);
    if (e) this.#drop(e, true);
  }

  /** Stops (or lets go of) the shown entry's timer; from effects too, so nothing here is tracked. */
  hold(why: string, on: boolean) {
    untrack(() => {
      if (on === this.holds.has(why)) return;
      if (on) this.holds.add(why);
      else this.holds.delete(why);
      this.#sync();
    });
  }

  /** How much of the shown entry's time has gone, 0–1 (where its ring starts). */
  elapsed(e: Entry) {
    const left =
      e.since === null ? e.left : e.left - (performance.now() - e.since) * animationRate();
    return Math.min(1, Math.max(0, 1 - left / e.duration));
  }

  #drop(e: Entry, commit: boolean) {
    if (e.timer) clearTimeout(e.timer);
    this.entries = this.entries.filter((x) => x !== e);
    this.#sync();
    if (commit && e.commit) void e.commit();
  }

  /**
   * Runs each entry's timer, except the shown one's while something holds it. Slowed by the debug
   * speed, like the ring that shows it (TimeLeft).
   */
  #sync() {
    const shown = this.shown;
    for (const e of this.entries) {
      const run = !(e === shown && this.holds.size);
      if (run && e.since === null) {
        e.since = performance.now();
        e.timer = setTimeout(() => this.#drop(e, true), slowed(e.left));
      } else if (!run && e.since !== null) {
        if (e.timer) clearTimeout(e.timer);
        e.left -= (performance.now() - e.since) * animationRate();
        e.since = null;
        e.timer = null;
      }
    }
  }

  /** A banner at the top of the pane until it's closed (or fixed, see `clear`). */
  warn(notice: Notice) {
    // A problem banner holds the store review prompt back for a few days (an offer doesn't).
    // With diagnostics off it may ask for a report of it (only the key's stem goes: asked-report.ts).
    if (isProblem(notice)) {
      noteProblem();
      if (reportedBanner(notice.key)) offerReport('banner', notice.key);
    }
    this.notices = [...this.notices.filter((n) => n.key !== notice.key), notice];
  }

  /**
   * The banners on the screen: every problem, but only one offer (TtOIKumj: never two at once),
   * where the account stands (`account`: the plan's) before a suggestion, else the oldest. The
   * others wait in `notices` and show once it's gone.
   */
  get banners(): Notice[] {
    const offers = this.notices.filter((n) => n.tone === 'offer');
    const offer = offers.find((n) => n.account) ?? offers[0];
    return this.notices.filter((n) => n.tone !== 'offer' || n === offer);
  }

  clear(key: string) {
    this.notices = this.notices.filter((n) => n.key !== key);
    // Its Send report goes with it (else a later problem couldn't ask).
    withdrawReport(key);
  }
}

export const feedback = new Feedback();

/**
 * A problem banner for something that failed (asked-report.ts REPORTED_BANNERS: a change not
 * saved, a file not attached …), not an offer or where the plan stands. These show
 * on the crash card instead of a banner (CrashCard, 8hkzzCvi).
 */
export const failed = (n: Notice) => isProblem(n) && reportedBanner(n.key);

/** Something went wrong (not an offer, where the account stands or an update): Tell us is offered */
export const isProblem = (n: Notice) => n.tone !== 'offer' && !n.account && !n.update;
