/* eslint-disable svelte/prefer-svelte-reactivity -- Maps and Sets here are bookkeeping of the reads, or built fresh for $state.raw and never mutated. */
import { storageFull } from '#lib/storage-full.js';
import { flushSync, untrack } from 'svelte';
import Dexie from 'dexie';
import { feedback } from '#lib/feedback.svelte.js';
import { m } from '#lib/i18n.js';
import {
  changeChecklist,
  isCold,
  mergeTyped,
  parentOf,
  pauseForPage,
  readHot,
  LookOnlyError,
  RecordTooLargeError,
  setChecklistMode,
  storedSpaces,
  updateItem,
  updateItems,
  subtasksAlong,
  updateList,
  updateSection,
  ViewBuilder,
  withStart,
  type ItemValues,
  type ListValues,
  type LocalRecord,
  type SectionValues,
  type ShownChange,
  type SpaceInfo,
  type SyncEngine,
  type Task,
  type View,
  type ChecklistChange,
  type ChecklistMode,
} from '@ensydo/kernel';
import { app } from '#lib/app.svelte.js';
import { applyAppearance } from '#lib/appearance.js';
import { fileErrorMessage, isFileFailure } from '#lib/attachments.js';
import { flipRows } from '#lib/flip.js';
import { motionBusyFor } from '#lib/motion-label.js';
import { HOLD_MAX_MS, animationsBusyFor, calm, holdForMotion, whenIdle } from '#lib/calm.js';
import { editStarted, markDataChange, viewShown } from '#lib/motion.svelte.js';
import { prefs } from '#lib/prefs.svelte.js';
import { reportError, reportProblem } from '#lib/report.js';
import {
  cardRows,
  FirstRows,
  PHONE_FIRST_COLUMNS,
  rememberCards,
  restBatch,
  screenRows,
} from '#lib/first-rows.js';
import { DexieStorage, keysOf, spacesIn, startCutoff } from '#lib/storage.js';
import { OlderCounts } from './older-counts.svelte.js';
import type { ColdBy, ReadReason, ReadSpanGate } from './read-span.js';
import { spanSinkOn } from '#lib/telemetry-span.js';
import { readLater, showLater } from './later-pass.js';
import { inboxName } from '#lib/tasks.js';
import { saving } from '#lib/saving.js';
import { keptEdits, stampsOf, type Act } from '#lib/kept-edits.js';
import { PendingChanges, type ForBuilder, type PendingEdit } from './pending.js';

/** A pending change that couldn't be shown: what kinds, never what's in them (gMAtEoIl) */
function reportOverlay(err: unknown, kinds: string[]) {
  reportProblem('overlay failed', {
    kinds,
    error: err instanceof Error ? err.name : typeof err,
  });
}

/** Local changes within this time are read back together */
const READ_DELAY_MS = 30;
/** An edit that shows as one change (`edit`'s `oneChange`) holds changes back this long at most */
const ONE_CHANGE_MAX_MS = 5000;
/** The longest the next part of what the later pass read waits for an idle moment (ms) */
const LATER_PAUSE_MS = 1000;
/** More changed records than this are read in steps (a pulled page; storage.getManyInSteps) */
const READ_STEP_FROM = 100;
/**
 * Records taken into the view builder per step when thousands come at once (all older tasks, what
 * the later pass read): its `stage`, the page's turn between steps, the view worked out once.
 */
const STAGE_STEP = 100;
/** More records than this coming at once are taken in in steps (STAGE_STEP) */
const STAGE_FROM = 1000;
/** A step of taking records in goes on until it took this long (ms), then the page's turn */
const STAGE_SLICE_MS = 8;
/** An idle moment, or LATER_PAUSE_MS at the latest */
const idleMoment = () => new Promise<void>((done) => whenIdle(done, LATER_PAUSE_MS));
/** At most this long a read waits for the app's animations, in all */
const MAX_MOTION_WAIT_MS = 500;
/** A failed read of the local data is tried again after this, doubling up to the maximum */
const READ_RETRY_MS = 500;
const MAX_READ_RETRY_MS = 30_000;
/** A local edit (with the read after it) not done after this long is reported as stuck */
const EDIT_STUCK_MS = 8_000;
/** Reads whose changes are kept for `changesSince` */
const KEPT_CHANGES = 16;
/** Failed reads in a row before the user is told the list may be out of date */
const READ_FAILURES_SHOWN = 3;

/** What of the spaces says which list is the Inbox (the kernel's `ListOwners`), to compare */
const ownersIn = (spaces: readonly SpaceInfo[]) =>
  spaces
    .filter((s) => s.kind === 'list' || s.kind === 'personal')
    .map((s) => [s.id, s.role, s.members > 1, !!s.link, !!s.rekey, s.inbox ?? '-'].join(':'))
    .sort()
    .join();

/** The local data, read from the database as it changes, and the queue local edits run in. */
export class LocalData {
  /**
   * Every record read, as of the view shown (with `view` and `version`): copied from the read's
   * map only when asked for, not on every read (jwrTKxzX; most reads have nobody asking). A read
   * under way that took some in already isn't in it yet: those are as they were shown.
   */
  get records(): LocalRecord[] {
    void this.#recordsShown;
    if (this.#records) return this.#records;
    const now = this.#recordsOf;
    const before = this.#recordsBefore;
    if (!before.size) return (this.#records = [...now.values()]);
    // (Not kept: what the read takes in next is noted in `before` too.)
    const out: LocalRecord[] = [];
    for (const [id, rec] of now) {
      const was = before.has(id) ? before.get(id) : rec;
      if (was) out.push(was);
    }
    for (const [id, was] of before) if (was && !now.has(id)) out.push(was);
    return out;
  }
  /** One more with every read shown: what reads `records` is worked out again */
  #recordsShown = $state(0);
  #records: LocalRecord[] | null = [];
  #recordsOf: ReadonlyMap<string, LocalRecord> = new Map();
  /** Records a read under way changed in `#recordsOf`, as they were shown (undefined: none) */
  #recordsBefore: ReadonlyMap<string, LocalRecord | undefined> = new Map();
  /**
   * The synced settings record (in the personal space), the same object until it changes: kept as
   * reads come, not searched for in all records on every change (QvUVQ7Jy).
   */
  settings = $state.raw<LocalRecord | undefined>(undefined);
  /** Local data has been read once (until then, keep what app.html applied). */
  loaded = $state(false);
  /** The first screen with the data has been painted: long lists show all their rows. */
  painted = $state(false);
  /** Reads the local data now; edits here wait for it, so what they did shows right away. */
  readNow: () => Promise<void> = async () => {};
  /**
   * What the screens show, kept up to date change by change: a read hands the builder only the
   * records that changed, and it patches the lists they touch (core's ViewBuilder).
   */
  view = $state.raw<View>(new ViewBuilder().view);
  /**
   * The view's subtasks by parent, on their own: the same until some task's subtasks change. Every
   * row reads its own (a count), and reading them from `view` had all rows worked out again on
   * every change to anything (QvUVQ7Jy).
   */
  subtasks = $state.raw<View['subtasks']>(this.view.subtasks);
  /**
   * (6p0xZrPZ) The lists this user only watches (a viewer) and their owners, `list:owner` joined:
   * their routines show, not to do
   */
  readonly #watched = $derived(
    app.spaces
      .filter((s) => s.kind === 'list' && s.role === 'viewer')
      .map((s) => `${s.id}:${s.owner ?? ''}`)
      .sort()
      .join(),
  );
  /** The IDs of those lists: a new set only when they change */
  readonly watched: ReadonlySet<string> = $derived(
    new Set((this.#watched ? this.#watched.split(',') : []).map((x) => x.split(':')[0] ?? '')),
  );
  /** The stored spaces the view is built with; only the reads set them, in their order */
  #spaces: readonly SpaceInfo[] = [];
  readonly #builder = new ViewBuilder({
    inboxName,
    spaces: () => this.#spaces,
    me: () => app.engine?.personalSpace ?? null,
    watched: () =>
      new Map(
        (this.#watched ? this.#watched.split(',') : []).map((x) => {
          const [list = '', owner] = x.split(':');
          return [list, owner || null];
        }),
      ),
  });
  /**
   * Tasks completed more than 7 days ago ("cold", core's isCold) aren't read at start: only once
   * something shows them (`loadCold`). All of them are in the view now.
   */
  coldAll = $state(false);
  /** The spaces (lists) whose cold tasks are in the view */
  coldSpaces = $state.raw<ReadonlySet<string>>(new Set());
  /** Cold tasks not in the view yet, by space ('' for all), as far as asked (`olderCount`) */
  #older = new OlderCounts(
    (spaceId) => this.#countOlder(spaceId),
    (err) => reportError('older tasks', err),
  );
  /**
   * Reads the cold tasks of a space (a list), or all of them, into the view. `by`: what asked
   * (the "data read" span says, the whole read being the costliest the app does).
   */
  loadCold: (spaceId?: string, by?: ColdBy) => Promise<void> = async () => {};
  /** Reads these records into the view, cold or not (a task to show, from a notification). */
  include: (ids: string[]) => Promise<void> = async () => {};
  /**
   * The records read after the first screen (ZnGKmo13: history chunks, comments of tasks done
   * before the cutoff) are in the view too. Until then what needs them shows what's there and
   * fills in (Activity, a cold task's history and comments).
   */
  complete = $state(false);
  #countOlder: (spaceId: string) => Promise<number> = async () => 0;

  /** One more with every read that changed `records` */
  #version = 0;
  /** What the last reads changed, oldest first; null: all records were read again */
  #changes: { version: number; changed: LocalRecord[]; removed: string[] | null }[] = [];

  /** The version of `records`: one more with every read that changed them */
  get version(): number {
    return this.#version;
  }

  /**
   * What changed in `records` since that version, read by read, for what keeps its own index of
   * them (the history's, BEzRHnfq); null when all were read again since, or it's too long ago.
   */
  changesSince(version: number): { changed: LocalRecord[]; removed: string[] }[] | null {
    const out: { changed: LocalRecord[]; removed: string[] }[] = [];
    for (const c of this.#changes)
      if (c.version > version) {
        if (!c.removed) return null;
        out.push({ changed: c.changed, removed: c.removed });
      }
    return out.length === this.#version - version ? out : null;
  }

  #queue: Promise<unknown> = Promise.resolve();
  /** When this device last edited (its own changes don't slide in as if from elsewhere) */
  #editedAt = 0;
  /** Edits shown before they're stored (`edit`'s `shows`, gMAtEoIl) */
  readonly #shown = new PendingChanges(() => app.engine?.personalSpace ?? '');
  /**
   * Shows an edit's changes now, before it's stored (`edit`'s `shows`); null: not now (nothing
   * read yet). Set by the reads, like `readNow`.
   */
  showNow: (changes: readonly ShownChange[]) => PendingEdit | null = () => null;
  /** These records are read again with the next read (an edit's changes go with it) */
  #readAgain: (ids: string[]) => void = () => {};
  /** Holds back what changes in the database until what it returns is called (`oneChange`) */
  #holdBack: () => () => void = () => () => {};

  constructor() {
    // Someone made a watcher, or no longer one: their routines are worked out again (the records
    // themselves didn't change).
    let watched: string | null = null;
    $effect(() => {
      const now = this.#watched;
      if (watched !== null && now !== watched && untrack(() => this.loaded))
        this.view = this.#builder.watchedChanged();
      watched = now;
    });
    $effect(() => {
      const db = app.db;
      if (!db) return;
      // Read again after local changes (here or in another tab), but at most one read at a time
      // and then one for all changes since: a sync writing hundreds of records used to cause
      // hundreds of full reads, which slowed every other database access down with them. Only
      // the records that changed are read (by their IDs, from Dexie's change events); a change
      // to a range of them (a clear) reads everything.
      let stopped = false;
      let reading = false;
      let again = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      // Many changes in a short time means something keeps writing.
      let burst = 0;
      let burstStart = performance.now();
      let reported = false;
      let running: Promise<void> = Promise.resolve();
      // The first read was started while the app was starting (app.takeEarly).
      let early = app.takeEarly(db);
      const storage = new DexieStorage(db);
      const cutoff = startCutoff;
      /**
       * A "data read" span for reads that took a frame or more (read-span), while diagnostics are
       * on. Loaded once they are (not in what every start loads): reads before go without one.
       */
      let spans: ReadSpanGate | null = null;
      let spansLoading = false;
      const opened = () => storage.openMs;
      const spanFor = (reason: ReadReason, pass: number) => {
        if (!spanSinkOn()) return null;
        if (spans) return spans.start(reason, pass, opened);
        if (!spansLoading) {
          spansLoading = true;
          void import('./read-span.js').then(
            (m) => (spans = new m.ReadSpanGate()),
            () => (spansLoading = false),
          );
        }
        return null;
      };
      /** Why the read under way runs, and the pass after it (`again`: asked for meanwhile) */
      let why: ReadReason = 'boot';
      let whyAgain: ReadReason | null = null;
      /** When the page came back from the back/forward cache: the reads right after say so */
      let restoredAt = -Infinity;
      const restored = (e: PageTransitionEvent) => {
        if (e.persisted) restoredAt = performance.now();
      };
      addEventListener('pageshow', restored);
      // (Untracked: the first read runs inside this effect, which mustn't start again once loaded.)
      const reasonOf = (wanted: boolean | 'awaited', given?: ReadReason): ReadReason =>
        !untrack(() => this.loaded)
          ? 'boot'
          : (given ??
            (wanted === 'awaited'
              ? 'awaited'
              : wanted
                ? 'wanted'
                : performance.now() - restoredAt < 2000
                  ? 'bfcache'
                  : 'storagemutated'));
      let coldAll = false;
      const coldSpaces = new Set<string>();
      /** Asked for by loadCold, read with the next read: spaces, or '' for all */
      const coldWanted = new Set<string>();
      /** What asked for them (the span's `cold_by`) */
      let coldBy: ColdBy | undefined;
      /** Ends the later read's idle wait at once: another read is asked for, or changes came */
      let wake: (() => void) | null = null;
      const interrupt = () => {
        wake?.();
        wake = null;
      };
      /**
       * Takes `records` into the view builder a few hundred at a time (`stage`), `pause` between
       * steps once one took STAGE_SLICE_MS: the view is worked out once, after (its `update`).
       */
      const stageInSteps = async (records: LocalRecord[], pause: () => Promise<void>) => {
        let until = performance.now() + STAGE_SLICE_MS;
        for (let at = 0; at < records.length && !stopped; at += STAGE_STEP) {
          if (at && performance.now() >= until) {
            await pause();
            until = performance.now() + STAGE_SLICE_MS;
          }
          this.#builder.stage(records.slice(at, at + STAGE_STEP));
        }
      };
      /** A cold record (not in the view) changed: the counts of older tasks are asked again */
      let coldChanged = false;
      /** Asked for by include: in the view, cold or not */
      const included = new Set<string>();
      /** Included tasks whose comments are still to be read (until all later ones are in) */
      const includeComments = new Set<string>();
      /**
       * Records read after the first screen (storage.laterIds): all in the view; until then, read
       * in idle moments into `laterRead`, then shown in one read (`laterReady`).
       */
      let laterAll = false;
      const laterRead = new Map<string, LocalRecord>();
      let laterReady = false;
      /** Part of what the later pass read is still to be shown (showLater) */
      let moreLater = false;
      /** One more for every pass started: an older one stops */
      let laterRun = 0;
      /** A whole read came after the first screen: the pass starts again after it */
      let restartLater = false;
      const coldShown = (r: LocalRecord) =>
        coldAll || coldSpaces.has(r.spaceId) || included.has(r.id);
      /** A record that changed belongs in the view: hot, read before, or its cold tasks are in */
      const belongs = (r: LocalRecord) => {
        if (byId.has(r.id) || !isCold(r, cutoff) || coldShown(r)) return true;
        // A done subtask of a task in the view shows under it.
        const parent = parentOf(r);
        return !!parent && byId.has(parent);
      };
      const byId = new Map<string, LocalRecord>();
      this.#recordsOf = byId;
      /** What a read changes in byId, as shown before it (`records` hands these on until shown) */
      const shownBefore = new Map<string, LocalRecord | undefined>();
      this.#recordsBefore = shownBefore;
      /** Before a read changes `id` in byId: notes how it was shown, if `records` may be asked */
      const noteShown = (id: string) => {
        if (this.#records === null && !shownBefore.has(id)) shownBefore.set(id, byId.get(id));
      };
      let settings: LocalRecord | undefined;
      let all = true;
      const changedIds = new Set<string>();
      /** The stored spaces changed (a sync settled which list is the Inbox): read again */
      let spacesChanged = false;
      // How long the last read took, so reads during a big sync don't take all the time.
      let lastReadMs = 0;
      /** Changes came in during a read: read them a moment after it */
      let later = false;
      /** Reads that failed in a row (a passing IndexedDB error): tried again with a backoff */
      let failures = 0;
      /** Someone waits for the read under way (`read(true)`): it isn't held for motion */
      let wantedNow = false;
      /** A read holding what it read for a motion (holdForMotion): aborted when it's wanted */
      let holding: AbortController | null = null;
      const holdUnlessWanted = async () => {
        if (wantedNow || !this.loaded || stopped) return;
        holding = new AbortController();
        try {
          await holdForMotion(holding.signal);
        } finally {
          holding = null;
        }
      };
      const schedule = () => {
        timer ??= setTimeout(() => readWhenStill(), Math.max(READ_DELAY_MS, lastReadMs * 4));
      };
      // Changes from elsewhere (a sync, another tab) wait for a card morphing or rows folding:
      // what's shown changing under them took their frames. (This device's edits show at once:
      // the motion of a change often waits for them.)
      const readWhenStill = (waited = 0) => {
        // (With calm on, every animation counts, not only the app's named transitions: rows
        // moving, sheets, menus, the sidebar. calm.ts)
        const busy =
          waited < MAX_MOTION_WAIT_MS ? (calm() ? animationsBusyFor() : motionBusyFor()) : 0;
        if (!busy) return void read(false);
        const wait = Math.min(busy + 16, MAX_MOTION_WAIT_MS - waited);
        timer = setTimeout(() => readWhenStill(waited + wait), wait);
      };
      /**
       * Reads what changed and shows it. `wanted`: someone waits for it (an edit's read-back, a
       * link to a cold task); otherwise (changes from elsewhere, readWhenStill) what it read
       * waits for a motion playing as it would be shown (holdForMotion), and goes the moment a
       * wanted read is asked for. `'awaited'`: background work waits for it (the sync's reminders
       * and snapshots), which mustn't let a held read go mid-motion.
       */
      const read = (wanted: boolean | 'awaited' = true, given?: ReadReason) => {
        clearTimeout(timer);
        timer = undefined;
        if (reading) {
          // Asked for (an edit wants to see what it did): right after this read.
          again = true;
          interrupt();
          // (Of several asks, the one someone waits for most names it.)
          const reason = reasonOf(wanted, given);
          if (!whyAgain || reason === 'wanted' || (reason === 'awaited' && whyAgain !== 'wanted'))
            whyAgain = reason;
          if (wanted === true) {
            wantedNow = true;
            holding?.abort();
          }
          return running;
        }
        reading = true;
        wantedNow = wanted === true;
        why = reasonOf(wanted, given);
        whyAgain = null;
        running = (async () => {
          let pass = 0;
          try {
            do {
              again = false;
              const began = performance.now();
              const reason = pass++ ? (whyAgain ?? 'retry') : why;
              whyAgain = null;
              // Edits written by now are in what this read gets: their changes go with it.
              const mark = this.#shown.mark;
              const whole = all;
              const ids = [...changedIds];
              const spacesToo = spacesChanged;
              all = false;
              spacesChanged = false;
              changedIds.clear();
              /** Whose the lists are changed, so maybe which one is the Inbox */
              let owners = false;
              const takeSpaces = (spaces: readonly SpaceInfo[]) => {
                owners = ownersIn(spaces) !== ownersIn(this.#spaces);
                this.#spaces = spaces;
              };
              const changed: LocalRecord[] = [];
              const removed: string[] = [];
              /** What the view builder gets: `changed`/`removed` with the edits under way on top */
              let forView: ForBuilder | null = null;
              // What the later pass read: in, unless a read since had them (newer) or not. Only
              // in a read of its own: one that shows something else (an edit read back, older
              // tasks) isn't held up by it; it goes on after.
              const fromLater =
                laterReady &&
                !whole &&
                !ids.length &&
                !spacesToo &&
                !coldWanted.size &&
                !includeComments.size;
              if (laterReady && !whole && !fromLater) moreLater = true;
              const span = spanFor(fromLater ? 'later' : reason, pass - 1);
              if (span) span.whole = whole;
              if (fromLater) {
                // All of it, a few hundred at a time taken into the view builder (stage), in
                // idle moments between, then worked out and drawn once: before, a view of 500
                // every second, ~20 on a big account, each ~120 ms on the Agents board. Up to a
                // read asked for meanwhile (an edit's): the rest after it.
                // (An edit meanwhile, showNow, works the view out with what's staged so far: the
                // same work this read's own update would do, done earlier.) A sync that goes on
                // and on keeps it waiting (only a read of its own takes it): it goes on once
                // the sync is quiet.
                const waitIdle = () =>
                  Promise.race([idleMoment(), new Promise<void>((done) => (wake = done))]).then(
                    () => void (wake = null),
                  );
                const idle = span ? span.pause(waitIdle, 'build') : waitIdle;
                let until = performance.now() + STAGE_SLICE_MS;
                for (;;) {
                  const part = showLater(laterRead, byId, STAGE_STEP);
                  for (const rec of part) changed.push(rec);
                  if (!laterRead.size || again || later || stopped) break;
                  this.#builder.stage(part);
                  if (performance.now() >= until) {
                    await idle();
                    until = performance.now() + STAGE_SLICE_MS;
                  }
                }
                span?.lap('merge');
                if (laterRead.size) moreLater = true;
                else {
                  laterReady = false;
                  laterAll = true;
                }
              }
              // (A whole read keeps them for the read after it.)
              const comments = laterAll || whole ? [] : [...includeComments];
              if (!whole) includeComments.clear();
              // Cold tasks asked for: read now (with all records, if those are read anyway).
              const wanted = [...coldWanted].filter((s) => !coldAll && !coldSpaces.has(s));
              coldWanted.clear();
              const everything = wanted.includes('');
              if (everything) coldAll = true;
              else for (const s of wanted) coldSpaces.add(s);
              // Everything read: the later ones too.
              if (whole && coldAll) laterAll = true;
              // Thousands of records (all older tasks): opened and taken in in steps, the page's
              // turn between them (they were one frame of ~1.8 s on the Agents board).
              const step = span ? span.pause(pauseForPage) : pauseForPage;
              const stageStep = span ? span.pause(pauseForPage, 'build') : pauseForPage;
              if (wanted.length && span) span.coldBy = coldBy;
              coldBy = undefined;
              if (whole) {
                // (The early read has no cold ones: not when some are asked for already.)
                const started = await early;
                const start = started && !coldAll && !coldSpaces.size ? started : null;
                const r =
                  start?.records ??
                  (coldAll
                    ? await storage.all(this.loaded ? step : undefined)
                    : [
                        ...(await readHot(storage, cutoff, !laterAll)),
                        ...(
                          await Promise.all([...coldSpaces].map((s) => storage.cold(cutoff, s)))
                        ).flat(),
                        // (Their comments: read with the later ones.)
                        ...(laterAll || !coldSpaces.size
                          ? []
                          : (
                              await Promise.all([...coldSpaces].map((s) => storage.later(s)))
                            ).flat()),
                      ]);
                early = null;
                // (After the records: a sync stores the spaces first.)
                const spaces = start?.spaces ?? (await storedSpaces(storage));
                span?.read(r.length);
                // (As below: built and drawn after a motion playing now. Before the records
                // read go in: until then what an edit meanwhile shows is built on the old ones,
                // as the view is.)
                await holdUnlessWanted();
                span?.lap('held');
                // What the later pass read is from before: it reads again (startLater).
                if (!laterAll) {
                  laterRun++;
                  laterRead.clear();
                  laterReady = false;
                  if (this.painted) restartLater = true;
                }
                // (Read all again: `records` keeps the ones shown till then.)
                this.#records ??= [...byId.values()];
                takeSpaces(spaces);
                byId.clear();
                // withStart: a tab from an older version may have written here (storage.ts).
                settings = undefined;
                for (const rec of r) {
                  const got = withStart(rec);
                  byId.set(rec.id, got);
                  if (!settings && got.payload?.type === 'settings') settings = got;
                }
                coldChanged = true;
                span?.lap('merge');
              } else {
                if (spacesToo && !ids.length) takeSpaces(await storedSpaces(storage));
                if (ids.length) {
                  // This read has them as they are now: newer than what the later pass read.
                  for (const id of ids) laterRead.delete(id);
                  // Opened with the local key, loaded by now (no other await in a liveQuery).
                  // Many (a pulled page): in steps, the page's turn between them (a0A0osC8).
                  // (A record whose stored row is the one read before comes back as the same
                  // object, unopened: nothing to build or draw for it. jwrTKxzX)
                  const known = (id: string) => byId.get(id);
                  const got =
                    ids.length > READ_STEP_FROM
                      ? await storage.getManyInSteps(
                          ids,
                          span ? span.pause(pauseForPage) : pauseForPage,
                          known,
                        )
                      : await storage.getMany(ids, known);
                  // (After the records, as above. Changed while this read is held: read again after.)
                  const spaces =
                    spacesToo || got.some((r) => r && r.id === r.spaceId)
                      ? await storedSpaces(storage)
                      : null;
                  span?.compare(ids, got, (id) => byId.get(id));
                  // Changes from elsewhere wait for a motion that plays now: working out the
                  // view and drawing it would take its frames (FexwPUA7). After the database was
                  // read, before what it read goes in: until then an edit meanwhile is shown on
                  // the records the view has (the edits under way, written after `mark`, stay on
                  // top of what this read brings), and its own read lets this one go. (Not for
                  // nothing: records that don't show change nothing to wait for.)
                  if (
                    ids.some((id, i) =>
                      got[i] ? got[i] !== byId.get(id) && belongs(got[i]) : byId.has(id),
                    )
                  ) {
                    await holdUnlessWanted();
                    span?.lap('held');
                  }
                  if (spaces) takeSpaces(spaces);
                  ids.forEach((id, i) => {
                    const rec = got[i];
                    // Unchanged: as it is in the view already.
                    if (rec && rec === byId.get(id)) return;
                    if (rec && belongs(rec)) {
                      noteShown(id);
                      byId.set(id, rec);
                      changed.push(rec);
                      if (rec.payload?.type === 'settings' && (!settings || settings.id === id))
                        settings = rec;
                    } else if (rec) coldChanged = true;
                    else if (byId.has(id)) {
                      noteShown(id);
                      byId.delete(id);
                      removed.push(id);
                    }
                    if (settings?.id === id && settings !== byId.get(id)) settings = undefined;
                  });
                  // A subtask in the view whose parent is cold: that shows too, it's under it.
                  const parents = [
                    ...new Set(changed.map(parentOf).filter((p) => !!p && !byId.has(p))),
                  ] as string[];
                  span?.lap('merge');
                  const parentRecs = parents.length ? await storage.getMany(parents) : [];
                  if (parents.length) span?.compare(parents, parentRecs, () => undefined);
                  for (const rec of parentRecs)
                    if (rec && !byId.has(rec.id)) {
                      noteShown(rec.id);
                      byId.set(rec.id, rec);
                      changed.push(rec);
                    }
                  span?.lap('merge');
                }
                if (wanted.length || comments.length) {
                  const got = [
                    ...(!wanted.length
                      ? []
                      : everything
                        ? await storage.cold(cutoff, undefined, step)
                        : (
                            await Promise.all(wanted.map((s) => storage.cold(cutoff, s, step)))
                          ).flat()),
                    // Their comments and history, unless the later pass has read them all.
                    ...(laterAll || !wanted.length
                      ? []
                      : everything
                        ? await storage.later(undefined, step)
                        : (await Promise.all(wanted.map((s) => storage.later(s, step)))).flat()),
                    ...(comments.length ? await storage.laterOf(comments) : []),
                  ];
                  if (everything) laterAll = true;
                  span?.read(got.length, comments.length);
                  const fresh: LocalRecord[] = [];
                  for (const rec of got)
                    if (!byId.has(rec.id)) {
                      noteShown(rec.id);
                      byId.set(rec.id, rec);
                      changed.push(rec);
                      fresh.push(rec);
                    }
                  span?.lap('merge');
                  // (The view is worked out with the rest below, once.)
                  if (fresh.length > STAGE_FROM) {
                    await stageInSteps(fresh, stageStep);
                    span?.lap('build');
                  }
                }
                // What shows: the edits under way on top (those written before it began go).
                forView = this.#overlay(() => this.#shown.read({ changed, removed }, byId, mark));
                // (It failed: everything is read again right after, as stored.)
                if (!forView) {
                  forView = { changed, removed };
                  all = true;
                  again = true;
                }
                if (
                  !changed.length &&
                  !removed.length &&
                  !owners &&
                  !wanted.length &&
                  !forView.changed.length &&
                  !forView.removed.length &&
                  this.loaded
                ) {
                  span?.end(byId.size, spans!);
                  if (fromLater && laterAll) this.complete = true;
                  if (coldChanged) this.#older.clear();
                  coldChanged = false;
                  continue;
                }
              }
              if (stopped) return;
              const records = byId.size;
              span?.lap('merge');
              // Working out what to show: only what changed, after the first read. (An edit's
              // read-back that has it as it showed changes nothing: PendingChanges.read.)
              let view = whole
                ? this.#builder.reset(
                    this.#overlay(() => this.#shown.all(byId, mark)) ?? byId.values(),
                  )
                : forView!.changed.length || forView!.removed.length
                  ? this.#builder.update(forView!.changed, forView!.removed)
                  : this.view;
              // (Also after an update: one with nothing new in it doesn't look at the owners.)
              if (owners && !whole) view = this.#builder.watchedChanged();
              span?.built(
                whole ? records : forView!.changed.length,
                whole ? 0 : forView!.removed.length,
                records,
                view !== this.view,
              );
              const show = () => {
                this.#records = null;
                shownBefore.clear();
                this.#recordsShown++;
                this.#changes.push({
                  version: ++this.#version,
                  changed,
                  removed: whole ? null : removed,
                });
                if (this.#changes.length > KEPT_CHANGES) this.#changes.shift();
                if (this.settings !== settings) this.settings = settings;
                this.view = view;
                if (this.subtasks !== view.subtasks) this.subtasks = view.subtasks;
                // (Also after a failed read that asked: the whole read after it has them.)
                if (this.coldAll !== coldAll) this.coldAll = coldAll;
                if (this.coldSpaces.size !== coldSpaces.size) this.coldSpaces = new Set(coldSpaces);
                if (coldChanged || wanted.length) this.#older.clear();
                coldChanged = false;
                if (this.complete !== laterAll) this.complete = laterAll;
                // (The rows' marks last from now: lib/motion/rows.)
                viewShown();
              };
              // Rows that come or go with a change from elsewhere (sync, the CLI) slide
              // (motion.svelte.ts); this device's own edits animate their own way.
              // (Not what the later pass read: that's from before, history and comments.)
              if (
                this.loaded &&
                view !== this.view &&
                !fromLater &&
                performance.now() - this.#editedAt > 1000
              )
                markDataChange();
              // Rows that change place glide there (lib/flip.ts).
              const glide = this.loaded && view !== this.view;
              if (span) span.show(show, glide ? flipRows : null, spans!);
              else if (glide) flipRows(show);
              else show();
              lastReadMs = performance.now() - began;
              if (!this.loaded) {
                this.loaded = true;
                performance.mark('ensydo:loaded', { detail: { records } });
                requestAnimationFrame(() =>
                  setTimeout(() => {
                    // Telemetry's "app start" span ends here (telemetry-otel).
                    performance.mark('ensydo:painted', {
                      detail: { rows: document.querySelectorAll('[data-testid=task]').length },
                    });
                    this.painted = true;
                    this.#rest(this.openings);
                    startLater();
                  }),
                );
              }
            } while (again);
            if (moreLater && !stopped) {
              moreLater = false;
              whenIdle(() => void read(false), LATER_PAUSE_MS);
            }
            if (restartLater && !stopped) {
              restartLater = false;
              startLater();
            }
            if (failures) feedback.clear('read');
            failures = 0;
          } catch (err) {
            if (!failures) reportError('local data', err);
            failures++;
            all = true;
            if (failures === READ_FAILURES_SHOWN)
              feedback.warn({ key: 'read', message: m.local_read_failed() });
            if (!stopped) {
              clearTimeout(timer);
              timer = setTimeout(
                () => void read(true, 'retry'),
                Math.min(READ_RETRY_MS * 2 ** (failures - 1), MAX_READ_RETRY_MS),
              );
            }
          } finally {
            reading = false;
            if (later && !stopped) {
              later = false;
              schedule();
            }
          }
        })();
        return running;
      };
      /**
       * Reads the records left out at start (history chunks, comments of tasks done before the
       * cutoff) in idle moments, a few ms at a time, then shows them in one read. A whole read
       * meanwhile starts it again (it read from before that).
       */
      const startLater = () => {
        if (laterAll || stopped) return;
        const run = ++laterRun;
        const began = performance.now();
        const idle = () => new Promise<void>((done) => whenIdle(done));
        void (async () => {
          const records = await readLater({
            storage,
            has: (id) => byId.has(id),
            idle,
            live: () => run === laterRun && !laterAll && !stopped,
            into: laterRead,
          });
          if (records === null) return;
          laterReady = true;
          await read();
          performance.mark('ensydo:later', {
            detail: { records, ms: Math.round(performance.now() - began) },
          });
        })().catch((err) => {
          // Read them the way from before: all at once, with everything else.
          reportError('later records', err);
          if (run !== laterRun || stopped) return;
          laterAll = true;
          laterRead.clear();
          all = true;
          void read();
        });
      };
      this.readNow = read;
      this.#readAgain = (ids) => {
        for (const id of ids) changedIds.add(id);
      };
      this.showNow = (changes) => {
        if (!this.loaded || stopped) return null;
        const { edit, show } = this.#shown.add(changes, byId);
        if (!show.changed.length && !show.removed.length) return edit;
        this.#editedAt = performance.now();
        // As a read shows it (rows that change place glide there), in the frame of the tap.
        let view: View;
        try {
          view = this.#builder.update(show.changed, show.removed);
        } catch (err) {
          // The builder may have taken part of it: everything is read again, as stored.
          this.#shown.cancel(edit);
          all = true;
          void read();
          throw err;
        }
        flipRows(() => {
          this.view = view;
          if (this.subtasks !== view.subtasks) this.subtasks = view.subtasks;
          viewShown();
        });
        return edit;
      };
      this.loadCold = async (spaceId = '', by) => {
        if (coldAll || coldSpaces.has(spaceId)) return;
        coldWanted.add(spaceId);
        coldBy ??= by;
        await read();
      };
      this.include = async (ids) => {
        const missing = ids.filter((id) => !byId.has(id));
        if (!missing.length) return;
        for (const id of missing) {
          included.add(id);
          changedIds.add(id);
          if (!laterAll) includeComments.add(id);
        }
        await read();
      };
      this.#countOlder = async (spaceId) => {
        if (coldAll || coldSpaces.has(spaceId)) return 0;
        const stored = await storage.coldCount(cutoff, spaceId || undefined);
        // Less the cold ones the view has anyway (subtasks and parents of hot tasks).
        let shown = 0;
        for (const r of byId.values())
          if ((!spaceId || r.spaceId === spaceId) && isCold(r, cutoff)) shown++;
        return Math.max(0, stored - shown);
      };
      app.readLocal = async () => {
        await read('awaited');
        return this.loaded ? this.records : null;
      };
      app.readReminders = async () => {
        await read('awaited');
        return this.loaded ? this.view.reminderRecords : null;
      };
      app.readView = async () => {
        await read('awaited');
        return this.loaded ? this.view : null;
      };
      /** What changed while an edit that shows as one change writes: heard once it's done */
      let heldBack: Record<string, unknown>[] | null = null;
      this.#holdBack = () => {
        const mine: Record<string, unknown>[] = (heldBack = []);
        const release = () => {
          clearTimeout(most);
          if (heldBack !== mine) return;
          heldBack = null;
          if (!stopped) for (const parts of mine) changed(parts);
        };
        // (One that never ends mustn't keep a sync's changes off the screen.)
        const most = setTimeout(release, ONE_CHANGE_MAX_MS);
        return release;
      };
      const changed = (parts: Record<string, unknown>) => {
        if (heldBack) {
          heldBack.push(parts);
          return;
        }
        // (`all`: the page is back from the back/forward cache, which heard of no change meanwhile.)
        if (parts.all) all = true;
        const spaces = !!parts.all || spacesIn(parts, db.name);
        if (spaces) spacesChanged = true;
        const part = parts[`idb://${db.name}/records/`];
        if (!part) {
          if (!spaces) return;
          if (reading) {
            later = true;
            interrupt();
          } else schedule();
          return;
        }
        const keys = keysOf(part);
        if (keys) for (const k of keys) changedIds.add(k);
        else all = true;
        const now = performance.now();
        if (now - burstStart > 10_000) {
          burst = 0;
          burstStart = now;
        }
        // A sync stores what it pulls: many changes, but not a loop.
        if (app.sync !== 'syncing' && ++burst > 200 && !reported) {
          reported = true;
          reportError('write storm', new Error(`${burst} local changes in 10 s`));
        }
        // Changes in one go (a sync's pages, typing) come together into one read; while a big
        // sync goes on, reads leave it most of the time (the view catches up every few pages).
        if (reading) {
          later = true;
          interrupt();
        } else schedule();
      };
      Dexie.on('storagemutated', changed);
      void read();
      return () => {
        stopped = true;
        this.readNow = async () => {};
        this.showNow = () => null;
        this.#readAgain = () => {};
        this.#holdBack = () => () => {};
        this.loadCold = async () => {};
        this.include = async () => {};
        laterRun++;
        this.#countOlder = async () => 0;
        app.readLocal = async () => null;
        app.readReminders = async () => null;
        app.readView = async () => null;
        removeEventListener('pageshow', restored);
        clearTimeout(timer);
        Dexie.on('storagemutated').unsubscribe(changed);
      };
    });

    // Profiles for avatars and names everywhere (app.profileOf).
    $effect(() => {
      app.people = { profiles: this.view.profiles, profileSpaces: this.view.profileSpaces };
    });

    // Synced settings (the settings record in the personal space) and this device's appearance.
    // The record stays the same object until it changes: then only does this run (tag colours
    // are read by every row).
    // Again once the first sync is through: a record that isn't there then doesn't exist.
    let settingsRec: LocalRecord | undefined | null = null;
    let settingsAll = false;
    $effect(() => {
      if (!this.loaded) return;
      const rec = this.settings;
      const all = app.local || app.syncedOnce;
      if (rec === settingsRec && all === settingsAll) return;
      settingsRec = rec;
      settingsAll = all;
      app.synced.load(rec?.payload?.type === 'settings' ? rec.payload.fields : null, all);
    });
    $effect(() => {
      if (this.loaded) applyAppearance({ accent: app.settings.accent });
    });
    $effect(() => {
      applyAppearance({ density: prefs.density.current, textSize: prefs.textSize.current });
    });
    $effect(() => {
      applyAppearance({
        background: {
          light: app.synced.lightBackground.current,
          dark: app.synced.darkBackground.current,
        },
      });
    });
  }

  /**
   * How many cold tasks of a space (a list; '' for all) aren't in the view yet: undefined until
   * counted (asked here, from an index), then kept until cold records change.
   */
  olderCount(spaceId = ''): number | undefined {
    return this.#older.get(spaceId);
  }

  /**
   * What the lists on the screen got of their first rows, then of the batches after them (#rest);
   * null once they have all their rows
   */
  #first = $state.raw<FirstRows | null>(
    new FirstRows(screenRows(), PHONE_FIRST_COLUMNS, cardRows()),
  );
  /**
   * The first rows of a long list until the first screen is painted, then more in batches a frame
   * each until all are there (#rest): what's on screen shows sooner, the rest over the next few
   * frames. Lists stacked down the page (`stacked`: one each, e.g. a list's sections) share those
   * that fit on the screen (screenRows) in the order they ask, i.e. top to bottom; a board's
   * columns, side by side, get as many each. (25 rows per section made the Agents list's first
   * frame build ~80 rows on a phone that shows ~15; Z7WMD5c0.) The same again for a list opened
   * later (`opened`): building all of the Agents list's ~100 rows at once took ~350 ms on a phone
   * (fWrmM2tI). A board's columns on a phone (`phoneColumn`): only the first two in the order
   * they ask, the rest none until the batches (they're off the screen; a phone's board took
   * ~550 ms at 4× CPU with 25 cards in each of its 4 columns, rSjV8LNi).
   */
  firstRows = <T>(rows: T[], stacked?: object, phoneColumn?: object): T[] =>
    this.#first ? this.#first.take(rows, stacked, phoneColumn) : rows;

  /**
   * Another list or view is about to be shown: until it's painted, its lists show their first
   * rows only (firstRows), and the rest come in batches after it.
   */
  opened = () => {
    if (!this.painted) return;
    this.#first = new FirstRows(screenRows(), PHONE_FIRST_COLUMNS, cardRows());
    this.#rest(++this.openings);
  };
  /** How many lists and views were opened: another one now (WindowedRows starts over) */
  openings = $state.raw(0);

  /**
   * Every row of the lists shown now, in this frame, instead of the batches still to come after
   * the first screen (#rest), when `list` is to scroll to `top` (Infinity: its end) and can't get
   * there yet: a glide there stopped short at the end of the rows built so far (a jump to a
   * section, To the bottom, right after a list opened; 7wryKdl6). Only then: building them all
   * at once costs a long frame in a long list.
   */
  rowsTo = (list: HTMLElement, top: number) => {
    if (!this.#first || top <= list.scrollHeight - list.clientHeight) return;
    this.#first = null;
    flushSync();
  };

  /**
   * Once the first screen is painted, gives the lists more rows a frame at a time, each batch as
   * many as BATCH_MS of script builds (restBatch), until none asked for more than it got. All the
   * rest in one frame was the second biggest source of long frames (80–590 ms; pqniCfLf).
   */
  #rest(opening: number) {
    // Half a screen first: a whole one took 120–165 ms at 4× CPU on a desktop (the rows past the
    // first screen are as costly as those on it).
    let batch = Math.ceil(screenRows() / 2);
    /** When the batches began: they wait for motion HOLD_MAX_MS from here at most */
    const holdFrom = performance.now();
    const next = () =>
      requestAnimationFrame(() =>
        setTimeout(() => {
          const first = this.#first;
          if (opening !== this.openings || !first) return;
          // Rows out of sight wait for a motion playing now (the list switch's fade, the phone
          // bar's pill, a card): a batch a frame took those motions' frames (vfiGcwN6: desktop
          // lists dropped 36–43 %, the phone bar ran at half rate). At most HOLD_MAX_MS in all.
          const left = HOLD_MAX_MS - (performance.now() - holdFrom);
          const busy = first.cut && left > 0 ? (calm() ? animationsBusyFor() : motionBusyFor()) : 0;
          if (busy > 0) {
            setTimeout(next, Math.min(busy, left));
            return;
          }
          if (!first.cut) {
            this.#first = null;
            // All there: how this board's cards are drawn, for its next first screen (cardRows),
            // once the browser has drawn them (a second on).
            setTimeout(() => {
              const main = document.querySelector('main');
              if (main && opening === this.openings) rememberCards(main);
            }, 1000);
            return;
          }
          const began = performance.now();
          this.#first = new FirstRows(first.rows + batch, Infinity, first.columnRows + batch);
          // Built now, so the batch's cost is known (and nothing else waits for it).
          flushSync();
          batch = restBatch(batch, performance.now() - began);
          next();
        }),
      );
    next();
  }

  /** The engine an edit's function writes with (inside `edit`; reads may use it anywhere). */
  engine = () => app.engine!;
  /**
   * The engine to read from (storage, files, cursors), or null while there is none. Reads only:
   * a write made with it skips `edit`'s queue, read-back and error handling.
   */
  reader = (): SyncEngine | null => app.engine;

  /** Says that a change wasn't stored, and what to do: free up space, else reload. */
  notSaved = (err: unknown) =>
    feedback.warn({
      key: 'save',
      message: m.change_not_saved(),
      detail: storageFull(err) ? m.change_not_saved_full() : m.change_not_saved_retry(),
    });

  /**
   * Every write of a screen or dialog goes through here (a lint rule keeps components off
   * `app.engine`). It runs after the edits asked for before it (a move must see a title edit
   * made just before it), then reads the data back, tells the app it changed (sync), and holds
   * `saving()` so tests and a reload wait for it. Edits too large to sync are refused with a
   * message; one that can't be stored says so and rejects.
   *
   * `long`: a write that waits on the network or has many records (an upload, an import): it
   * starts after the edits before it but doesn't hold up the ones after it, and isn't reported
   * as stuck for taking its time. The same read-back and messages.
   *
   * `shows`: what `fn` will store (core's ShownChange, made with the write's own steps). It shows
   * at once, in the frame of the tap, on top of what's stored, until the read after the write has
   * it; a write that fails shows what's stored again (PendingChanges, gMAtEoIl). Only for an edit
   * whose changes it lists completely: what it leaves out shows with the read-back.
   *
   * `oneChange`: it writes in several steps that only make sense together (a routine's move: the
   * copy, its days, then the old one goes). What changes in the database while it writes, other
   * changes too, shows with its read-back, never a step alone (the routine was there twice for a
   * moment). Only for one that writes locally and never waits for the network
   * (so not with `long`).
   */
  edit = <T>(
    fn: () => Promise<T>,
    {
      long = false,
      shows,
      oneChange = false,
    }: { long?: boolean; shows?: readonly ShownChange[]; oneChange?: boolean } = {},
  ): Promise<T | undefined> => {
    let phase = 'waiting';
    // (Rows marked meanwhile, its wait in the queue too, keep their marks until its read is
    // shown: lib/motion/rows.)
    const ended = editStarted();
    // Never in the way of the write: if it can't be shown, it's written as before.
    let pending: PendingEdit | null = null;
    try {
      pending = shows?.length ? this.showNow(shows) : null;
    } catch (err) {
      reportOverlay(err, this.#shown.kinds(shows));
    }
    // Shown already: the marks' time starts now.
    if (pending) ended();
    /** Its changes go with the next read (stored or failed) */
    const settle = () => {
      if (pending) this.#readAgain(this.#shown.settle(pending));
    };
    const body = async () => {
      try {
        phase = 'writing';
        this.#editedAt = performance.now();
        const release = oneChange ? this.#holdBack() : null;
        let result: T;
        try {
          result = await fn();
        } finally {
          release?.();
        }
        this.#editedAt = performance.now();
        settle();
        phase = 'reading';
        await this.readNow();
        app.changed();
        return result;
      } catch (err) {
        // Not stored: what is stored shows again.
        if (pending?.settled === null) {
          settle();
          void this.readNow().catch(() => undefined);
        }
        // Moving a task copies its attachments on the server, which needs a connection.
        if (isFileFailure(err)) {
          app.changed();
          feedback.warn({ key: 'save', message: fileErrorMessage(err) });
          return undefined;
        }
        if (err instanceof RecordTooLargeError) {
          feedback.warn({ key: 'save', message: m.change_not_saved(), detail: `${err.message}.` });
          return undefined;
        }
        // (TZUZD20X) A list only to look at: made that just now, or asked for from somewhere that
        // didn't know.
        if (err instanceof LookOnlyError) {
          feedback.warn({
            key: 'save',
            message: m.change_not_saved(),
            detail: m.look_only_refused(),
          });
          return undefined;
        }
        // Anything else that kept it from being stored (a full disk, the database closed under
        // it, no engine after a 401) says so too: the typed text is gone once the field is left.
        // With what to do: free up space, else reload (a closed database, no engine).
        if (phase === 'writing') this.notSaved(err);
        throw err;
      } finally {
        ended();
      }
    };
    if (long) {
      const run = this.#queue.then(body);
      void saving(run.catch(() => undefined));
      return run;
    }
    // An edit that never ends holds up every one after it, a new task's save too (lJpkbOZ4).
    const asked = performance.now();
    const ahead = this.#pending++;
    const watch = setTimeout(
      () =>
        reportProblem('edit stuck', {
          phase,
          ahead,
          pending: this.#pending,
          ms: Math.round(performance.now() - asked),
          hidden: document.visibilityState === 'hidden',
        }),
      EDIT_STUCK_MS,
    );
    const run = this.#queue.then(body);
    this.#queue = saving(run.catch(() => undefined));
    void this.#queue.then(() => {
      clearTimeout(watch);
      this.#pending--;
    });
    return run;
  };
  /** Edits asked for and not done yet */
  #pending = 0;

  /**
   * What the pending changes give a read, or null when working them out failed: then they're all
   * dropped and reported, and what's stored shows (the edits are written all the same).
   */
  #overlay<T>(fn: () => T): T | null {
    try {
      return fn();
    } catch (err) {
      reportOverlay(err, this.#shown.kinds());
      this.#shown.reset();
      return null;
    }
  }

  // The usual field changes through `edit`, shown at once (its `shows`).

  /** A task's fields (core's updateItem; `was`: the description its `body` was typed over) */
  updateItem = (id: string, changes: Partial<ItemValues>, was?: string) => {
    // (As it was before this change shows.)
    const task = this.view.tasks.get(id);
    // (Typed over an older description, it shows as the write merges it.)
    const over =
      task && was !== undefined && changes.body !== undefined
        ? { was, made: mergeTyped(task.body, was, changes.body) }
        : undefined;
    const shown = over ? { ...changes, body: over.made } : changes;
    // (Another page did it since, `KeptEdits.noteAct`: what's there now stays.)
    let typed = () => false;
    let set = () => false;
    const left = () => {
      const { title, body, ...rest } = changes;
      const text = {
        ...(title === undefined ? {} : { title }),
        ...(body === undefined ? {} : { body }),
      };
      return { ...(typed() ? {} : text), ...(set() ? {} : rest) };
    };
    const write = this.edit(
      async () => {
        const now = left();
        if (Object.keys(now).length) await updateItem(this.engine(), id, now, was);
      },
      { shows: this.shownAlong([{ id, changes: shown }]) },
    );
    if (task && app.db) typed = keptEdits.note(app.db.name, task, changes, write, over);
    set = this.#keepFields([{ id, changes }], write);
    return write;
  };
  /**
   * Keeps fields but text until `write` stored them (kept-edits.ts); returns whether another page
   * has since
   */
  #keepFields(
    updates: readonly { id: string; changes: Partial<ItemValues> }[],
    write: Promise<unknown>,
  ): () => boolean {
    const { db } = app;
    if (!db) return () => false;
    const taken = updates.map(({ id, changes }) => {
      const stored = this.#recordsOf.get(id)?.payload;
      // (None yet: a new task whose own write is still under way.)
      return keptEdits.noteFields(
        db.name,
        id,
        stored?.type === 'item' ? stored : undefined,
        changes,
        write,
      );
    });
    return () => taken.some((t) => t());
  }
  /**
   * Keeps a tick or a delete until `write` stored it (kept-edits.ts); returns whether another
   * page has done it since
   */
  keepAct(act: Act, write: Promise<unknown>) {
    const stored = this.#recordsOf.get(act.id)?.payload;
    // (A repeating task's tick moves its start.)
    const fields = act.op === 'trash' ? ['deletedAt'] : ['completedAt', 'start'];
    const since = stored?.type === 'item' ? stampsOf(stored, fields) : undefined;
    return app.db ? keptEdits.noteAct(app.db.name, { ...act, since }, write) : () => false;
  }
  /** One change to a task's checklist (core's changeChecklist) */
  changeChecklist = (id: string, change: ChecklistChange) => {
    const lines = this.view.tasks.get(id)?.checklist ?? [];
    const stored = this.#recordsOf.get(id)?.payload;
    const line =
      stored?.type === 'item' && 'line' in change && change.line
        ? stored.fields.checklist?.[change.line]
        : undefined;
    let elsewhere = () => false;
    const write = this.edit(async () =>
      elsewhere() ? undefined : changeChecklist(this.engine(), id, change),
    );
    if (app.db) elsewhere = keptEdits.noteLine(app.db.name, id, change, lines, write, line);
    return write;
  };
  /**
   * A task's notes made a checklist, or its checklist notes (core's setChecklistMode); `text`: what
   * the notes become as the details have them, shown until it's stored
   */
  setChecklistMode = (id: string, mode: ChecklistMode, text: string) => {
    const now = this.view.tasks.get(id)?.body ?? '';
    const body = mode.was === undefined ? text : mergeTyped(now, mode.was, text);
    const stored = this.#recordsOf.get(id)?.payload;
    const since = stored?.type === 'item' ? stampsOf(stored, ['checklistMode']) : undefined;
    let elsewhere = () => false;
    const write = this.edit(
      async () => (elsewhere() ? undefined : setChecklistMode(this.engine(), id, mode)),
      { shows: [{ id, fields: { body, checklistMode: mode.on } }] },
    );
    if (app.db) elsewhere = keptEdits.noteAct(app.db.name, { id, op: 'mode', mode, since }, write);
    return write;
  };
  /** Several tasks' fields in one write (core's updateItems) */
  updateItems = (updates: { id: string; changes: Partial<ItemValues> }[]) => {
    let elsewhere = () => false;
    const write = this.edit(
      async () => (elsewhere() ? undefined : updateItems(this.engine(), updates)),
      { shows: this.shownAlong(updates) },
    );
    elsewhere = this.#keepFields(updates, write);
    return write;
  };
  /**
   * What a write of these changes stores: with the subtasks a task put into another section
   * takes along (core's subtasksAlong, as the write does), so they move in the same frame.
   */
  shownAlong(updates: { id: string; changes: Partial<ItemValues> }[]): ShownChange[] {
    const { tasks, subtasks, lists } = this.view;
    // A section the list doesn't have (deleted) is no section, as the write and the screen see it.
    const along = (t: Task) => {
      const has =
        t.section && lists.find((l) => l.id === t.listId)?.sections.some((s) => s.id === t.section);
      return { id: t.id, section: has ? t.section : null, completedAt: t.completedAt };
    };
    return subtasksAlong(
      updates,
      (id) => {
        const t = tasks.get(id);
        return t && along(t);
      },
      (id) => (subtasks.get(id) ?? []).map(along),
    ).map((u) => ({ id: u.id, fields: u.changes }));
  }
  /** A section's fields (core's updateSection) */
  updateSection = (id: string, changes: Partial<SectionValues>) =>
    this.edit(() => updateSection(this.engine(), id, changes), {
      shows: [{ id, fields: changes }],
    });
  /** A list's fields (core's updateList; `was`: the text its `description` was typed over) */
  updateList = (id: string, changes: Partial<Omit<ListValues, 'inbox'>>, was?: string) => {
    const now = this.view.lists.find((l) => l.id === id)?.description ?? '';
    const fields =
      was !== undefined && changes.description
        ? { ...changes, description: mergeTyped(now, was, changes.description) }
        : changes;
    return this.edit(() => updateList(this.engine(), id, changes, was), {
      shows: [{ id, fields }],
    });
  };
  /** Resolves once every edit asked for so far has landed (and was read back) or failed */
  landed = (): Promise<unknown> => this.#queue;
}
