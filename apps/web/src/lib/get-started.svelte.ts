import { app } from './app.svelte';
import {
  cardStep,
  checkedCount,
  doneNow,
  shownSteps,
  stepStates,
  stepsFor,
  type BackupCue,
  type DevicesCue,
  type StartEnv,
  type StartFacts,
  type StepId,
} from './get-started';
import { feedback } from './feedback.svelte';
import { guide } from './guide.svelte';
import { m } from './i18n';
import { undoable } from './undo';

/** Tasks made when Später was tapped on the backup card */
export const LATER_KEY = 'ensydo:backup-later';
/** The backup safety net was shown */
export const NET_KEY = 'ensydo:backup-net';

/**
 * Where the Get started checklist stands (lib/get-started.ts has the steps). The host
 * (GetStartedHost.svelte, in MainApp) keeps `env` and `facts` up to date and records a step as
 * done once it is; what's recorded is the synced setting `started`, so the laptop doesn't ask
 * again what the phone answered.
 */
class GetStarted {
  env = $state<StartEnv | null>(null);
  facts = $state<StartFacts | null>(null);
  /** The local data was read (and synced once): until then nothing shows or is recorded */
  ready = $state(false);
  /** Notifications are blocked for this site: the step says where to allow them */
  blocked = $state(false);
  /** Where the backup step's card stands (local mode only; the host keeps it up to date) */
  backup = $state<BackupCue | null>(null);
  /** Where the "Other devices" step's card stands (local mode only; the host keeps it) */
  devices = $state<DevicesCue | null>(null);
  /** The card folded into the row (⌃), until the next start */
  folded = $state(false);
  /** The row opened in place, showing every step */
  expanded = $state(false);
  /** Counts up when a step's button may have changed a device fact (the host checks again) */
  checks = $state(0);

  /** A plain copy (a reactive proxy can't be stored: IndexedDB refuses to clone it) */
  get #started() {
    return $state.snapshot(app.synced.started.current);
  }

  readonly steps = $derived.by(() => {
    const env = this.env;
    const facts = this.facts;
    if (!env || !facts) return [];
    const started = this.#started;
    return shownSteps(
      stepStates(stepsFor(env), started, (id) => doneNow(id, facts, env)),
      started,
    );
  });
  readonly total = $derived(this.steps.length);
  /** Ticked off: done or skipped */
  readonly done = $derived(checkedCount(this.steps));
  /** Steps neither done nor skipped */
  readonly open = $derived(this.steps.filter((s) => s.state === 'open'));
  readonly hidden = $derived(!!this.#started.hidden);
  /** The steps begin with the first task: until then the empty Inbox asks for nothing else */
  readonly begun = $derived(this.steps.some((s) => s.id === 'task' && s.state === 'done'));
  /**
   * Shown atop the Inbox and Today: begun, not hidden, and something left to do. Hidden or not,
   * the account menu has it while something's open. Not while the guide runs (guide.svelte.ts).
   */
  readonly shown = $derived(
    // (Not while the guide's minute 1 runs: one thing at a time, X6hx668Y)
    this.ready && !this.hidden && this.begun && this.open.length > 0 && !guide.active,
  );
  /** The step the card shows (null: the row only) */
  readonly card = $derived(
    this.shown && !this.folded
      ? cardStep(
          this.open.map((s) => s.id),
          this.backup,
          Date.now(),
          this.devices,
        )
      : null,
  );

  /**
   * Records the steps done now as done for good (the host calls it as facts change): a task
   * deleted again or a showcase removed doesn't open its step again
   */
  record() {
    if (!this.ready) return;
    const s = this.#started;
    const fresh = this.steps.filter((x) => x.state === 'done' && !s.done[x.id]).map((x) => x.id);
    if (!fresh.length) return;
    const at = new Date().toISOString();
    app.synced.started.current = {
      ...s,
      done: { ...s.done, ...Object.fromEntries(fresh.map((id) => [id, at])) },
    };
  }

  /** Something was done that no fact shows later (an import ran) */
  mark(id: StepId) {
    const s = this.#started;
    if (s.done[id]) return;
    app.synced.started.current = { ...s, done: { ...s.done, [id]: new Date().toISOString() } };
  }

  /** Später on the backup card: back once a few more tasks were made (this device) */
  later() {
    const tasks = this.backup?.tasks ?? 0;
    try {
      localStorage.setItem(LATER_KEY, String(tasks));
      localStorage.setItem(NET_KEY, '1');
    } catch {
      // Storage refused: the card just stays.
    }
    if (this.backup) this.backup = { ...this.backup, laterAt: tasks, netShown: true };
  }

  /** The safety net's card was shown: once is enough */
  sawNet() {
    if (!this.backup || this.backup.netShown) return;
    try {
      localStorage.setItem(NET_KEY, '1');
    } catch {
      // Storage refused: it may show again next start.
    }
    this.backup = { ...this.backup, netShown: true };
  }

  /** The last step is done: say so once (the card leaves the Inbox and Today) */
  finished() {
    feedback.note(m.start_all_done());
  }

  skip(id: StepId) {
    const s = this.#started;
    app.synced.started.current = {
      ...s,
      skipped: { ...s.skipped, [id]: new Date().toISOString() },
    };
  }

  /** Hides the checklist (its ⋯ only, never a stray ✕): Undo, and the toast says where it went */
  hide() {
    const s = this.#started;
    app.synced.started.current = { ...s, hidden: new Date().toISOString() };
    undoable(
      m.start_hidden(),
      () => {
        app.synced.started.current = { ...this.#started, hidden: null };
      },
      { short: m.undo_start_hidden(), line: m.undo_start_where() },
    );
  }

  /** Shown again, opened (the account menu's Get started, hidden or not) */
  unhide() {
    if (this.hidden) app.synced.started.current = { ...this.#started, hidden: null };
    this.folded = true;
    this.expanded = true;
  }
}

export const getStarted = new GetStarted();
