import { untrack } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';
import { animationRate, slowed } from './animation-speed';
import type { Destination } from './feedback.svelte';

/**
 * What others just did, while the app is in view (ActivityWatch): a card of its own
 * (ActivityCard), apart from the Undo (p5VivP39): an Undo of one's own isn't pushed away by
 * someone else's comment, and the card has room for who, what and where, and opens it.
 * One at a time; a newer one takes its place.
 */

/** How long a card stays (held while a mouse moves on it, or focus is in it) */
export const ACTIVITY_MS = 8000;

/**
 * The longest a card is held, all its holds together; then its time runs on whatever holds it
 * (ozBp23XH: a card held by a pointer that wasn't moving covered the phone's header for minutes)
 */
export const HOLD_MAX_MS = 30_000;

/** The icon of a card about the user's own other device (own-edits.ts) */
export type DeviceIcon = 'phone' | 'computer' | 'terminal';

export interface ActivityCard {
  /** Same key again (another comment on the task): replaces it */
  key: string;
  /** Who did it (their avatar); none for a summary of several people */
  by: { userId: string; email: string | null } | null;
  /** In place of `by`: the user's other device it happened on (own-edits.ts) */
  device?: DeviceIcon;
  /** Who did what */
  title: string;
  /** What it's about */
  body: string;
  /** Shown in place of `body`: a line per task, what it is and what changed (`body` is read out) */
  lines?: { subject: string; detail: string }[];
  /** What a click opens: the task (open), or the list (its tasks lit) */
  to: Destination;
}

let nextId = 1;

class ActivityCards {
  /** `round`: the card's time started again (`update` with `again`) */
  shown = $state.raw<(ActivityCard & { id: number; round: number }) | null>(null);
  readonly holds = new SvelteSet<string>();
  /** Held for HOLD_MAX_MS already: its holds don't count any more */
  #spent = $state(false);
  /** Whether its time stands (where its bar stops) */
  readonly held = $derived(this.holds.size > 0 && !this.#spent);
  #timer: ReturnType<typeof setTimeout> | null = null;
  #left = ACTIVITY_MS;
  #since = 0;
  /** Ends the hold at HOLD_MAX_MS */
  #cap: ReturnType<typeof setTimeout> | null = null;
  /** How long it's been held, before the hold now (since `#heldSince`) */
  #heldFor = 0;
  #heldSince = 0;

  show(card: ActivityCard) {
    this.shown = { ...card, id: nextId++, round: 0 };
    this.#restart();
  }

  /**
   * New content for the card on screen with this key (no new entrance), else a new card. `again`:
   * its time starts over (more news folded in).
   */
  update(card: ActivityCard, again = false) {
    const shown = this.shown;
    if (shown?.key !== card.key) return this.show(card);
    this.shown = { ...card, id: shown.id, round: shown.round + (again ? 1 : 0) };
    if (again) this.#restart();
  }

  /** How much of the shown card's time has gone, 0–1 (where its bar starts) */
  elapsed() {
    const left = this.#timer
      ? this.#left - (performance.now() - this.#since) * animationRate()
      : this.#left;
    return Math.min(1, Math.max(0, 1 - left / ACTIVITY_MS));
  }

  dismiss() {
    this.#stop();
    this.shown = null;
    this.holds.clear();
  }

  hold(why: string, on: boolean) {
    untrack(() => {
      if (on === this.holds.has(why)) return;
      if (on) this.holds.add(why);
      else this.holds.delete(why);
      this.#sync();
    });
  }

  /** Its whole time again, and its holds' too */
  #restart() {
    this.#stop();
    this.#left = ACTIVITY_MS;
    this.#heldFor = 0;
    this.#spent = false;
    this.#sync();
  }

  #stop() {
    if (this.#timer) clearTimeout(this.#timer);
    if (this.#cap) clearTimeout(this.#cap);
    this.#timer = this.#cap = null;
  }

  /** (Its time is slowed by the debug speed, like its bar; HOLD_MAX_MS isn't.) */
  #sync() {
    untrack(() => {
      const held = this.shown !== null && this.held;
      if (held && this.#timer) {
        clearTimeout(this.#timer);
        this.#timer = null;
        this.#left -= (performance.now() - this.#since) * animationRate();
      }
      if (held && !this.#cap) {
        this.#heldSince = performance.now();
        this.#cap = setTimeout(
          () => {
            this.#cap = null;
            this.#spent = true;
            this.#sync();
          },
          Math.max(0, HOLD_MAX_MS - this.#heldFor),
        );
      }
      if (!held && this.#cap) {
        clearTimeout(this.#cap);
        this.#cap = null;
        this.#heldFor += performance.now() - this.#heldSince;
      }
      if (!this.shown || held || this.#timer) return;
      this.#since = performance.now();
      this.#timer = setTimeout(() => this.dismiss(), Math.max(0, slowed(this.#left)));
    });
  }
}

export const activityCards = new ActivityCards();
