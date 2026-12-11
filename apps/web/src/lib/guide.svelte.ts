import { app } from './app.svelte';
import { DETAIL_MS, feedback } from './feedback.svelte';
import {
  OFFER_DAYS,
  OFFERS,
  aboutTask,
  kept,
  step,
  type Beat,
  type GuideEvent,
  type GuideState,
  type Offer,
  type OfferId,
} from './guide';
import { m } from './i18n';
import type { Typed } from './guide-typed';
import { tips } from './tips.svelte';
import { undoable } from './undo';

/** Where minute 1 stands on this device (the beat and its task); gone once it's over */
const KEY = 'ensydo:guide-beat';
/** /dev/onboarding: offers show without waiting for the next day (this tab only) */
const OFFERS_NOW_KEY = 'ensydo:guide-offers-now';

function read(): GuideState | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? kept(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}
function write(s: GuideState | null) {
  try {
    if (s) localStorage.setItem(KEY, JSON.stringify(s));
    else localStorage.removeItem(KEY);
  } catch {
    // No storage: it lives in memory until the next start.
  }
}

/**
 * The guide for someone new (lib/guide.ts has the flow). Minute 1 runs on the device it began on;
 * when it ends (finished or skipped) that's written into the synced `started.done.guide`, so no
 * other device starts it again. GuideHost.svelte feeds it what happens (a task added, opened,
 * closed, ticked off) and looks for week-1 offers; GuideBubble.svelte shows the beat or offer.
 */
class Guide {
  state = $state<GuideState | null>(read());
  /** The week-1 offer on screen (GuideBubble shows it) */
  offer = $state<Offer | null>(null);
  /**
   * The new task's title as typed while minute 1 waits for the first task (GuideBubble reads it
   * from the field), null with no new task open: EmptyGuide and the bubble answer what it says.
   */
  draft = $state<string | null>(null);
  /** What `draft` says (read once per change, by GuideBubble: parsing is work on every key) */
  typed = $state<Typed>('empty');

  #over() {
    return !!app.synced.started.current.done.guide;
  }

  /** Minute 1 is running here */
  readonly active = $derived(this.state !== null && !this.#over());
  readonly beat = $derived<Beat | null>(this.active ? this.state!.beat : null);

  /** A fresh start (no task yet, anywhere, and the guide never ran): minute 1 begins */
  begin() {
    if (this.state || this.#over()) return;
    this.#set({ beat: 'add', taskId: null });
  }

  send(ev: GuideEvent) {
    if (!this.active) return;
    const before = $state.snapshot(this.state!);
    const hidden = app.synced.started.current.hidden;
    const next = step(this.state!, ev);
    if (next) return this.#set(next);
    this.#end(ev.type === 'skip', ev.type === 'went');
    // Skip by mistake: Undo brings it back at the same beat (Settings › Help can start it later).
    if (ev.type === 'skip') undoable(m.guide_skipped(), () => this.#resume(before, hidden));
  }

  /** Undo of Skip: the beat it was at, and the end taken back on every device */
  #resume(s: GuideState, hidden: string | null) {
    const started = $state.snapshot(app.synced.started.current);
    const { guide: _, ...done } = started.done;
    app.synced.started.current = { ...started, done, hidden };
    this.#set(s);
  }

  /**
   * A first task came from somewhere else (another device that runs the guide, an import) while
   * this one waited for one: the guide stops here without a word and without ending it for the
   * account. Not after a restart from Settings, which is meant for an account with tasks.
   */
  elsewhere() {
    if (this.active && this.state!.beat === 'add' && !this.state!.again) this.#set(null);
  }

  /** The trashed task this device's guide was about (it doesn't count as one from elsewhere) */
  get lostId(): string | undefined {
    return this.state?.lost;
  }

  /** The guide's task is gone (trashed): back to adding one, keeping which it was for an Undo */
  lost() {
    if (this.active && aboutTask(this.state!.beat))
      this.#set({
        ...this.state!,
        beat: 'add',
        taskId: null,
        lost: this.state!.taskId ?? undefined,
      });
  }

  /** The trashed task is back (Undo): the guide goes on with it, from opening it */
  found() {
    const s = this.state;
    if (this.active && s?.beat === 'add' && s.lost)
      this.#set({ ...s, beat: 'open', taskId: s.lost, lost: undefined });
  }

  #set(s: GuideState | null) {
    this.state = s;
    write(s);
  }

  /** `away`: off to Routines or Calendar (their click ends it), where Get started isn't */
  #end(skipped: boolean, away = false) {
    const again = !!this.state?.again;
    this.#set(null);
    const s = $state.snapshot(app.synced.started.current);
    app.synced.started.current = {
      ...s,
      done: { ...s.done, guide: new Date().toISOString() },
      // Get started opens as the card, its next step on top (the first time: hidden on purpose
      // before a restart, it stays hidden).
      hidden: again ? s.hidden : null,
    };
    if (!skipped) this.#doneNote(away);
  }

  /**
   * GuideBubble: the Inbox shown, where Get started is (null: no workspace yet), and whether
   * Get started can be seen where the person is now.
   */
  toStart: { show: () => void; here: () => boolean } | null = null;

  /**
   * The end's note. Get started is in the Inbox and Today: from anywhere else (Routines, Calendar,
   * the user 2026-12-01: "the routines page does not have it") the note takes them there. Time
   * to read it (round 8: the plain note's 2.5 s was gone before it was read), held while touched.
   */
  #doneNote(away: boolean) {
    const to = this.toStart;
    if (!to || (!away && to.here()))
      return void feedback.note(m.guide_done(), undefined, DETAIL_MS);
    feedback.offer(m.guide_done_away(), { label: m.guide_done_go(), run: to.show }, DETAIL_MS);
  }

  /** Settings › Help: minute 1 again, from adding a task (and the offers can come again) */
  restart() {
    const s = $state.snapshot(app.synced.started.current);
    const { guide: _, ...done } = s.done;
    app.synced.started.current = { ...s, done };
    const seen = { ...app.synced.tipsSeen.current };
    for (const k of Object.keys(seen)) if (k.startsWith('offer-')) delete seen[k];
    app.synced.tipsSeen.current = seen;
    this.offer = null;
    this.#set({ beat: 'add', taskId: null, again: true });
  }

  /** Over (here or on another device): what's kept on this device goes, so a restart elsewhere
   * doesn't wake an old beat here */
  tidy() {
    if (this.state && this.#over()) this.#set(null);
  }

  // ── Week 1 ──

  seen(id: OfferId): boolean {
    return tips.seen(`offer-${id}`);
  }

  /**
   * Offers come once minute 1 is over, with tips on, and share the tips' pace: never in the first
   * session, at most one a day (one bubble of either kind).
   */
  get offersAllowed(): boolean {
    if (!this.offersLeft) return false;
    let now = false;
    try {
      now = sessionStorage.getItem(OFFERS_NOW_KEY) === '1';
    } catch {
      // No storage: the usual pace.
    }
    return now ? !tips.current && !this.offer : tips.allowed && !tips.current && !this.offer;
  }

  /**
   * Offers may still come: minute 1 over, tips on, within a week of it, one not made yet. Nothing
   * looks for them otherwise (GuideBubble).
   */
  get offersLeft(): boolean {
    const over = app.synced.started.current.done.guide;
    if (!over || this.active || !tips.on) return false;
    if (Date.now() - Date.parse(over) > OFFER_DAYS * 86_400_000) return false;
    return OFFERS.some((id) => !this.seen(id));
  }

  show(o: Offer) {
    tips.spend();
    this.offer = o;
  }

  /** Answered (its button, Got it or No thanks): made once, on every device */
  answered() {
    const o = this.offer;
    this.offer = null;
    if (o) tips.learned(`offer-${o.id}`);
  }

  /** Put away without an answer (a tap elsewhere): it may come again on a later start */
  dismissed() {
    this.offer = null;
  }
}

export const guide = new Guide();
