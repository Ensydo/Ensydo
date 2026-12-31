import {
  markReminderSeen,
  reminderTimeline,
  type LocalRecord,
  type TimelineEntry,
} from '@ensydo/kernel';
import { weekStartsOn } from '#lib/format.svelte.js';
import { sameReminderTimes, withReminders } from '#lib/reminder-records.js';
import type { Workspace } from './workspace.svelte.js';

/** How far back the Reminders tool looks for missed ones, and how far ahead it shows */
export const MISSED_DAYS = 7;
export const COMING_DAYS = 7;
const DAY = 86_400_000;

/** A task or habit whose reminders fired and still wait: one row, however many fired */
export interface Missed {
  /** The newest of them */
  last: TimelineEntry;
  /** The occurrences missed, oldest first (a repeating task's days; one for the rest) */
  occs: string[];
}

/**
 * The Reminders tool's rows: worked out from the records as they are, so
 * nothing is logged and every device shows the same. A reminder dealt with (done, checked in,
 * snoozed) is gone from Missed by itself; the synced reminderSeen records tell seen from new.
 */
export class Reminders {
  /** Moves on every half minute, so rows go from Coming up to Missed while the tool is open */
  now = $state(Date.now());
  readonly #w!: Workspace;

  constructor(w: Workspace) {
    this.#w = w;
  }

  get #data() {
    return this.#w.data;
  }

  #timed: LocalRecord[] = [];
  /**
   * The same array until something that moves a reminder changes: core's ViewBuilder makes a new
   * one for any change to a record that has a part in them, a description written in too.
   */
  readonly #records = $derived.by(() => {
    const now = this.#data.view.reminderRecords;
    return sameReminderTimes(this.#timed, now) ? this.#timed : (this.#timed = now);
  });

  readonly #reminding = $derived(withReminders(this.#records));

  readonly #timeline = $derived(
    this.#data.loaded
      ? reminderTimeline(
          this.#reminding,
          this.now - MISSED_DAYS * DAY,
          this.now + COMING_DAYS * DAY,
          this.now,
          weekStartsOn(),
          this.#data.watched,
        )
      : [],
  );

  /** Newest first, one per task or habit */
  readonly missed = $derived.by(() => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- built fresh, never mutated after
    const byId = new Map<string, Missed>();
    for (const e of this.#timeline) {
      if (+e.at > this.now) break;
      const m = byId.get(e.id);
      if (!m) byId.set(e.id, { last: e, occs: [e.occ] });
      else {
        m.last = e;
        if (!m.occs.includes(e.occ)) m.occs.push(e.occ);
      }
    }
    return [...byId.values()].sort((a, b) => +b.last.at - +a.last.at);
  });

  /**
   * Missed ones the user hasn't seen on any device (reminderSeen up to their newest): the bell's
   * number (ahGdoORs). Seen ones stay in Missed until they're dealt with.
   */
  readonly unseen = $derived(this.missed.filter((r) => !this.seen(r)));

  /** Whether a missed reminder was seen somewhere (its notification tapped or swiped away) */
  seen(r: Missed): boolean {
    return (this.#data.view.remindersSeen.get(r.last.id) ?? -1) >= +r.last.at;
  }

  /**
   * Marks missed reminders seen by hand (OrmvtmCK: ⋯ and a swipe
   * per row, "All seen" in the heading): the same synced record a notification tapped or swiped
   * away writes, so the bell's number clears on every device. They stay in Missed until dealt with.
   */
  async markSeen(rows: Missed[]) {
    const todo = rows.filter((r) => !this.seen(r));
    if (!todo.length) return;
    await this.#data.edit(async () => {
      for (const r of todo) await markReminderSeen(this.#data.engine(), r.last.id, +r.last.at);
    });
  }

  readonly coming = $derived(this.#timeline.filter((e) => +e.at > this.now));

  init() {
    $effect(() => {
      const timer = setInterval(() => (this.now = Date.now()), 30_000);
      return () => clearInterval(timer);
    });
  }
}
