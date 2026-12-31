import {
  HttpError,
  LockedError,
  NewerDataError,
  alignSubtaskSections,
  foldOldHabits,
  markRoutineLists,
  NUDGE_ITEM,
  isEventReminder,
  META_EVENT_REMINDERS,
  readEventReminders,
  type EventReminder,
  purgeExpired,
  deleteRemovedFiles,
  registerDevice,
  coarseUserAgent,
  SyncEngine,
  fetchTransport,
  watchedLists,
  type LocalRecord,
  type Transport,
} from '@ensydo/kernel';
import { foldAreas } from '../nesting';
import { sendWaitingDrawings } from '../drawing/drawings';
import { sendWaitingFiles } from '../waiting-files';
import { received } from '../activity';
import * as api from '../api';
import type { AppMe, SyncState } from '../app.svelte';
import {
  cachingUploads,
  isFileFailure,
  keepFilesBeforeDeletion,
  localFiles,
  uploadAfterRestart,
} from '../attachments';
import { billing } from '../billing.svelte';
import { HOLD_MAX_MS, afterMotion, holdForMotion, whenIdle } from '../calm';
import { unbindDevice, unlockFromSession } from '../device';
import { showEmailConfirm } from '../email-confirm';
import { feedback } from '../feedback.svelte';
import { m } from '../i18n';
import { native } from '../native/bridge';
import { apiFetch, apiUpload, isBundled, isDesktop, isExtension } from '../native/platform';
import { applyQueue } from '../native/queue';
import { writeSnapshot } from '../native/write-snapshot';
import { refreshSubscription } from '../notifications';
import { openInWorker } from '../open-worker';
import { ownOpened } from '../own-edits';
import { showPlanNotices } from '../plan-notices';
import { offerTrialOnce, startTrialHere, syncFlow, takeTrialOnSignup } from '../sync-flow.svelte';
import { syncStatus } from '../trial-status';
import { uploadReminders } from '../reminders';
import { keyring } from '../local-key';
import { keptDrafts } from '../kept-draft.svelte';
import { keptEdits } from '../kept-edits';
import { useLocalSealer } from '../sealed-local';
import { reportDev, reportError } from '../report';
import { isShoppingList, shoppingPart } from '../shopping-lists.svelte';
import { onHotRead, slowRead, type DexieStorage, type EnsydoDb } from '../storage';
import { askForSupport, SUPPORT_KEY, SUPPORT_SINCE_KEY, supportDue } from '../support';
import {
  changesRefusedNotice,
  storageFullNotice,
  SYNC_LIMIT,
  syncLimitNotice,
} from '../sync-limit';
import { firesReminders, setLocalNotifications } from '../tab-notify';
import { TabReminders } from '../tab-reminders';
import { serverRefused } from '../update';
import { hiddenSince } from '../visibility';
import type { Account, Screen } from './account.svelte';
import { emptyTrash, runJobs, type AfterSyncJob } from './after-sync';
import type { Boot, Ended } from './boot.svelte';
import type { Launch } from './launch.svelte';
import type { LocalMode } from './local-mode.svelte';
import type { Profiles } from './profiles.svelte';
import { habitRecords, misplacedSubtasks } from './housekeeping-records';
import { keepMe, knownMe, localRecords, ownOf } from './records';
import { moveViewTypes } from './view-types';
import type { Sharing } from './sharing.svelte';
import type { SyncTriggers } from './sync-triggers.svelte';
import type { SyncedSettings } from './synced-settings.svelte';

/**
 * How long a sync request may take. A connection that died without saying so (a phone's network
 * switching, a stalled HTTP/3 connection) otherwise keeps the sync waiting for minutes.
 */
const SYNC_TIMEOUT_MS = 30_000;

/** apiFetch, with a time limit for pulls and pushes (not for files, which can be big). */
export const syncFetch: typeof apiFetch = (input, init) =>
  apiFetch(
    input,
    String(input).includes('/sync/')
      ? { ...init, signal: AbortSignal.timeout(SYNC_TIMEOUT_MS) }
      : init,
  );

/** Local mode has no server: syncing fails like being offline; attachments stay on the device. */
export const noServer = (db: () => EnsydoDb | null): Transport => ({
  pull: () => Promise.reject(new TypeError('local mode: no server')),
  push: () => Promise.reject(new TypeError('local mode: no server')),
  files: localFiles(db),
});

/** Whether any task or comment here has a picture or PDF (what OCR reads, #lib/ocr) */
function hasOcrFiles(records: LocalRecord[] | undefined): boolean {
  for (const r of records ?? []) {
    const p = r.payload;
    if (p?.type !== 'item' && p?.type !== 'comment') continue;
    for (const a of Object.values(p.fields.attachments ?? {}))
      if (!a.fields.deletedAt && /^(image\/|application\/pdf$)/.test(a.fields.type)) return true;
  }
  return false;
}

// Reading the local data should take a moment; when it doesn't, say how long and how much.
onHotRead((read) => {
  const slow = slowRead(read, hiddenSince);
  if (slow) reportError('slow storage', new Error(slow));
});
const lastSyncKey = (userId: string) => `ensydo:last-sync:${userId}`;

function readLastSync(userId: string): number | null {
  try {
    return Number(localStorage.getItem(lastSyncKey(userId))) || null;
  } catch {
    return null;
  }
}

function writeLastSync(userId: string, at: number) {
  try {
    localStorage.setItem(lastSyncKey(userId), String(at));
  } catch {
    // Storage blocked: known until reload.
  }
}

/** A sync takes longer than this: reported */
const SLOW_SYNC_MS = 30_000;
/**
 * Emptying the trash (core's purgeExpired) reads and opens every record: once a day, kept across
 * starts. Hourly and from every start, it took a phone's main thread ~160 ms right after each
 * start (MGrNUS0B); the trash keeps things 30 days, so a day later changes nothing.
 */
const PURGE_INTERVAL_MS = 24 * 60 * 60 * 1000;
const lastPurgeKey = (userId: string) => `ensydo:last-purge:${userId}`;
const SNAPSHOT_DEBOUNCE_MS = 1000;
/** At most this long more for an idle moment to write it in */
const SNAPSHOT_IDLE_MS = 500;

/** What afterSync's jobs share: the engine, and the records once a job read them */
interface Housekeeping {
  engine: SyncEngine;
  records?: LocalRecord[];
  /** The records reminders are worked out from (App.readReminders, else all of them) */
  reminding?: LocalRecord[];
  /** The daily jobs run this time (the trash was emptied: PURGE_INTERVAL_MS) */
  daily?: boolean;
}

/** What SyncLoop needs from the app. */
export interface SyncLoopHost {
  me: AppMe | null;
  engine: SyncEngine | null;
  readonly db: EnsydoDb | null;
  readonly storage: DexieStorage;
  readonly local: boolean;
  readonly demo: boolean;
  readonly moving: boolean;
  screen: Screen;
  message: string | null;
  bootStep: string;
  sync: SyncState;
  syncedOnce: boolean;
  firstSync: boolean;
  pulled: number;
  lastSynced: number | null;
  readonly synced: SyncedSettings;
  readLocal(): Promise<LocalRecord[] | null>;
  readReminders(): Promise<LocalRecord[] | null>;
  records(engine?: SyncEngine): Promise<LocalRecord[]>;
  changed(): void;
  focusTask(id: string): unknown;
  /** A view to open (the overdue nudge tapped in a tab: Today) */
  nativeView: string | null;
}

/** What SyncLoop uses of the app's other parts */
export interface SyncLoopParts {
  account: Account;
  launch: Launch;
  triggers: SyncTriggers;
  profiles: Profiles;
  sharing: Sharing;
  boot: Boot;
  localMode: LocalMode;
  /** A logout or the account's deletion is going on: it starts the page over itself */
  leaving: () => boolean;
  /** Starts the page over once the session ended (App.restart) */
  restart: (why: Ended) => void;
}

/**
 * The running app: start (the engine, the triggers, the first sync) and stop, the sync loop
 * itself with what follows each sync (afterSync's jobs, the plan, the support prompt), and the
 * snapshot for the extension's background page and the tab's reminders.
 */
export class SyncLoop {
  /** The next sync is the start's own (runSync: it doesn't wait for motion) */
  private startSync = false;
  /** When the trash was last emptied here (PURGE_INTERVAL_MS) */
  private lastPurge(): number {
    try {
      return Number(localStorage.getItem(lastPurgeKey(this.app.me?.id ?? ''))) || 0;
    } catch {
      return this.purgedAt;
    }
  }
  private purged(at: number) {
    this.purgedAt = at;
    try {
      localStorage.setItem(lastPurgeKey(this.app.me?.id ?? ''), String(at));
    } catch {
      // Storage blocked: known until reload.
    }
  }
  private purgedAt = 0;
  /** OCR's files were asked for this page load (the 'ocr files' job) */
  private ocrFetched = false;
  /** The `deletes` date whose files this device fetched and kept (keepFilesBeforeDeletion) */
  private filesKeptFor: string | null = null;
  /** keepFilesBeforeDeletion while it runs (in the background, once at a time) */
  private keepingFiles: Promise<void> | null = null;
  private subscriptionChecked = false;
  /** This device is on the user's list of their devices (afterSync) */
  private deviceListed = false;
  /** A network failure while online was reported already (once per start) */
  private reportedNetwork = false;

  private readonly account: Account;
  private readonly launch: Launch;
  private readonly triggers: SyncTriggers;
  private readonly profiles: Profiles;
  private readonly sharing: Sharing;
  private readonly boot: Boot;
  private readonly localMode: LocalMode;
  private readonly leaving: () => boolean;
  private readonly restart: (why: Ended) => void;

  constructor(
    private readonly app: SyncLoopHost,
    parts: SyncLoopParts,
  ) {
    this.account = parts.account;
    this.launch = parts.launch;
    this.triggers = parts.triggers;
    this.profiles = parts.profiles;
    this.sharing = parts.sharing;
    this.boot = parts.boot;
    this.localMode = parts.localMode;
    this.leaving = parts.leaving;
    this.restart = parts.restart;
  }

  private snapshotTimer: ReturnType<typeof setTimeout> | undefined;

  /**
   * What works outside the app's page (the extension's background page) shows the snapshot:
   * written shortly after local changes, so a reminder set here is armed even offline.
   */
  snapshotSoon() {
    if (!native.available) {
      // In a browser: the tab's own reminders (tab-reminders.ts) take the new times.
      if (!this.tabReminders) return;
      clearTimeout(this.snapshotTimer);
      this.snapshotTimer = setTimeout(() => void this.updateTabReminders(), SNAPSHOT_DEBOUNCE_MS);
      return;
    }
    clearTimeout(this.snapshotTimer);
    // In an idle moment after it, working it out reads every record (jwrTKxzX); soon all the
    // same: it arms the reminders of an app about to be left.
    this.snapshotTimer = setTimeout(
      () => whenIdle(() => void this.writeSnapshot(), SNAPSHOT_IDLE_MS),
      SNAPSHOT_DEBOUNCE_MS,
    );
  }

  /** Reminders fired by this tab while it's open (browsers only) */
  private tabReminders: TabReminders | null = null;

  /**
   * This device's external calendar event reminders changed (Calendars, Rv6Ratd8; kept in meta):
   * the tab's schedule takes them now, the server with the upload after a sync, started now.
   */
  eventRemindersChanged(events: readonly EventReminder[]) {
    this.tabReminders?.setEvents(events);
    if (!this.app.local && this.app.engine && !this.app.demo) void this.syncNow();
  }

  private async updateTabReminders(records?: LocalRecord[]) {
    const engine = this.app.engine;
    if (!engine || !this.tabReminders) return;
    this.tabReminders.update(
      records ?? (await localRecords(() => this.app.readReminders(), engine)),
      undefined,
      watchedLists(await engine.spaces()),
    );
  }

  private async writeSnapshot() {
    const engine = this.app.engine;
    if (!engine) return;
    try {
      await writeSnapshot(await this.app.records(engine), await engine.spaces());
    } catch (err) {
      reportError('native snapshot', err);
    }
  }

  /** What was done outside the app (a reminder's buttons): applied now. */
  async applyNativeQueue() {
    const engine = this.app.engine;
    if (!native.available || !engine || this.app.demo) return;
    try {
      const n = await applyQueue(engine, this.app.local);
      if (n) this.app.changed();
    } catch (err) {
      reportError('native queue', err);
    }
  }

  /**
   * Opens the app; with a null master key it starts locked (offline start). `fresh`: this device
   * has just set the account or the local profile up, which has no Inbox yet.
   */
  async start(masterKey: Uint8Array | null, { bind = false, fresh = false } = {}) {
    this.account.starting(!!masterKey && bind);
    this.app.bootStep = m.boot_sync();
    this.app.lastSynced = readLastSync(this.app.me!.id);
    // The local key (local-key.ts): kept sealed with the master key too, and opened with it when
    // the device's keyring lost its own, before anything reads records.
    if (masterKey) {
      await keyring(this.app.db!).keepWith(masterKey);
      await this.account.cacheLeftKeys();
    }
    // (The steps to `ready`, for the "app start" span: telemetry-start.)
    performance.mark('ensydo:kept');
    // localStorage values that name people are sealed with it too (sealed-local.ts).
    useLocalSealer(await keyring(this.app.db!).get());
    performance.mark('ensydo:keyring');
    if (this.app.me) this.app.me = { ...knownMe(), ...this.app.me, ...ownOf(this.app.me) };
    this.app.engine = await SyncEngine.create({
      storage: this.app.storage,
      transport: this.app.local
        ? noServer(() => this.app.db)
        : countingPulls(
            cachingUploads(fetchTransport('/api', syncFetch, apiUpload), () => this.app.db),
            async (n, more) => {
              if (this.app.firstSync) this.app.pulled += n;
              if (fresh && !n && !more) await this.firstInbox();
              fresh = false;
            },
          ),
      userId: this.app.me!.id,
      masterKey: masterKey ?? undefined,
      openRecords: openInWorker,
      // What others changed: activity notifications (lib/activity.ts)
      onReceived: received,
      // Lists whose owner's plan doesn't sync (paid sync): their changes wait here.
      onPaused: (ids) => (billing.paused = ids),
      // Lists whose owner is at the storage limit: their changes wait here too.
      onFull: (ids) => (this.fullSpaces = ids),
      onRefused: (count) => (this.refused = count),
      // What it pulled is merged after a motion playing now, at most HOLD_MAX_MS a merge in all
      // (calm.ts).
      beforeMerge: (held) => holdForMotion(undefined, HOLD_MAX_MS - held),
    }).catch((err: unknown) => {
      // Opened after a newer version: its data stays as it is until this one is updated.
      throw err instanceof NewerDataError ? new Error(m.boot_newer_data(), { cause: err }) : err;
    });
    performance.mark('ensydo:engine');
    // What was typed as the last page went away and it couldn't store any more. (It drops the
    // early read, if there is any: the first screen has it.)
    await keptEdits
      .restore(this.app.db!.name, this.app.engine, keptDrafts.savedIn(this.app.db!))
      .catch((err: unknown) => reportError('kept edits', err));
    // Nothing here yet (a login on a new device): the screens say the first sync is on its way.
    this.app.pulled = 0;
    this.app.firstSync =
      !this.app.local &&
      !this.app.demo &&
      Object.keys(await this.app.engine.cursors()).length === 0;
    if (!this.app.local && !this.app.demo) void billing.load();
    ownOpened();
    // Not in the extension's pages (their own origin, so a claim there wouldn't stop the web tab's); the desktop app has no push, so its window does it.
    setLocalNotifications(this.app.local);
    if (firesReminders(this.app.demo)) {
      this.tabReminders?.stop();
      const tab = new TabReminders(this.app.storage, this.app.me!.id, (id) =>
        id === NUDGE_ITEM
          ? (this.app.nativeView = 'today')
          : isEventReminder(id)
            ? (this.app.nativeView = 'calendar')
            : void this.app.focusTask(id),
      );
      this.tabReminders = tab;
      void this.app.storage
        .getMeta(META_EVENT_REMINDERS)
        .then((json) => tab.setEvents(readEventReminders(json)))
        .catch(() => undefined);
    }
    // Local tasks on this device beside the account (sync flow, VF8OYsDA): asked about before
    // the app shows, so it doesn't flash by first (a look into this device's data, only then).
    if (!this.app.local && this.localMode.localTasksLeft())
      await this.localMode.askLocalTasks().catch((err: unknown) => reportError('local tasks', err));
    // A profile just made on this device: its Inbox before the app shows, and read for the first
    // frame. Made after it (afterSync), the app stood there without a list for a moment (AGvzrtMO).
    if (fresh && this.app.local && this.app.db) {
      await this.launch.inboxId(true).catch((err: unknown) => reportError('inbox', err));
      this.boot.readFirst(this.app.db);
    }
    // The app shows once the records read early are there, so its first frame has them: shown
    // before, the sidebar had no Inbox and no lists and the header none of the list's buttons, and
    // they came a frame or more later, moving what was below them (layout-shift.spec). The sync
    // engine took longer than that read, its reads waiting behind it one after another;
    // so they go in one round (2Qf6W0KK), and the rest of the read is the step `engine`→`ready`.
    if (this.app.db) await this.boot.earlyRead(this.app.db);
    performance.mark('ensydo:ready');
    this.app.screen = 'ready';
    void this.sealPlain();
    this.triggers.start({ live: !this.app.local });
    this.localMode.startBackups();
    // What was shared into the app (the Web Share Target) opens as a task
    // now, from this device's data: after the first sync it showed a second or more after the app,
    // the server's round trips in between (WDYeGRm7). Only into an Inbox this device has; without
    // one it's kept for after the sync.
    const saveShared = (early?: boolean) =>
      this.launch.saveShared(early).catch((err: unknown) => reportError('shared', err));
    const shared = saveShared(true);
    if (masterKey) await this.account.unlocked(masterKey, bind);
    this.startSync = true;
    await this.syncNow();
    this.startSync = false;
    // The start is through: what waited for it goes on (the service worker, +layout.svelte).
    dispatchEvent(new Event('ensydo:start-done'));
    await shared;
    // Shared files kept back offline, or the first sync's share
    await saveShared();
    await this.launch.runPending();
    await this.applyNativeQueue();
  }

  /**
   * A new account's Inbox, once the server has answered that there's nothing yet and before the
   * first sync goes on: it goes out with that sync's push. Left to the sync's end (afterSync, as on
   * any other device), the app stood there without a list until then, seconds on a slow
   * connection. Not before the answer: with the connection gone, an Inbox made here waited for
   * it while another device made its own, and the account had two (AGvzrtMO).
   */
  private async firstInbox() {
    try {
      await this.launch.inboxId(true);
      await this.app.readLocal();
      // Nothing more on its way here: the Inbox instead of the first sync's status.
      this.app.firstSync = false;
    } catch (err) {
      // The sync's end makes it (afterSync).
      reportError('inbox', err);
    }
  }

  /**
   * Seals what's still plain in the local database (from before records were sealed, P2OTtf8o),
   * once the first screen is up: a page per transaction (DexieStorage.sealAll). Then gives the
   * records sealed before version 12 that are read after the first screen their marker
   * (DexieStorage.tagLater, ZnGKmo13), a page per idle moment.
   */
  private async sealPlain() {
    const storage = this.app.storage;
    const [plain, untagged] = await Promise.all([
      storage.plainLeft().catch(() => false),
      storage.untaggedLeft().catch(() => false),
    ]);
    if (!plain && !untagged) return;
    const idle = () => new Promise<void>((done) => whenIdle(done));
    await idle();
    let began = performance.now();
    try {
      if (plain) {
        const n = await storage.sealAll();
        if (n)
          reportDev('sealed local records', `${n} in ${Math.round(performance.now() - began)} ms`);
      }
      began = performance.now();
      const n = await storage.tagLater(idle);
      if (n)
        reportDev('tagged local records', `${n} in ${Math.round(performance.now() - began)} ms`);
    } catch (err) {
      reportError('sealing local records', err);
    }
  }

  /** Housekeeping once the local data is up to date (local mode: in place of a sync). */
  private async afterSync() {
    await runJobs(this.housekeeping, { engine: this.app.engine! }, reportError);
  }

  /** What afterSync does, in this order (a failed job is reported, the others still run) */
  private readonly housekeeping: AfterSyncJob<Housekeeping>[] = [
    { name: 'inbox', run: () => this.launch.inboxId() },
    // What was shared before the first sync was through
    { name: 'shared', run: () => this.launch.saveShared() },
    {
      name: 'purge',
      when: () => Date.now() - this.lastPurge() > PURGE_INTERVAL_MS,
      run: async (c) => {
        await emptyTrash(this.app.storage, async () => {
          this.purged(Date.now());
          c.daily = true;
          if (await purgeExpired(c.engine)) this.app.changed();
        });
      },
    },
    // Habits from an older version: what their record held, into habitLog/habitPrefs.
    {
      name: 'habit fold',
      run: async ({ engine }) => {
        const records = await this.app.readLocal();
        const habits = records ? habitRecords(records) : undefined;
        if (habits?.length === 0) return;
        if (await foldOldHabits(engine, habits)) this.app.changed();
      },
    },
    // Lists Share made for a routine before they were marked as such: marked (hidden as lists).
    {
      name: 'routine lists',
      run: async ({ engine }) => {
        if (await markRoutineLists(engine)) this.app.changed();
      },
    },
    // View types chosen on this device before they synced (6zRmgfRH): into the user's records once.
    {
      name: 'view types',
      run: async ({ engine }) => {
        if (await moveViewTypes(engine)) this.app.changed();
      },
    },
    // Areas: lists nested in lists (from before areas) into areas, and the user's "Personal".
    {
      name: 'area fold',
      run: ({ engine }) => foldAreas(engine, this.app.local),
    },
    {
      name: 'records',
      run: async (c) => {
        c.records = await this.app.records(c.engine);
        c.reminding = (await this.app.readReminders()) ?? c.records;
      },
    },
    // Subtasks into their parent's section where an old build wrote another one without showing
    // it (3sjHeZGe): every time, for what old tabs and other devices write meanwhile; it touches
    // nothing written since the change, so a run on stale data can't undo a move.
    {
      name: 'subtask sections',
      when: (c) => !!c.records,
      run: async (c) => {
        const misplaced = misplacedSubtasks(c.records!);
        if (!misplaced.length) return;
        if (await alignSubtaskSections(c.engine, misplaced)) this.app.changed();
      },
    },
    // What came into a shopping list without a section (an older app, an import, a share) goes
    // under its group of the shop (MwduwHc4). Loads the word list only when there is such a list.
    {
      name: 'shopping lists',
      when: (c) => !!c.records?.some(isShoppingList),
      run: async (c) => {
        const { sortShoppingLists } = await shoppingPart.ahead();
        if (await sortShoppingLists(c.engine, c.records!)) this.app.changed();
      },
    },
    {
      name: 'tab reminders',
      when: (c) => !!c.reminding,
      run: (c) => this.updateTabReminders(c.reminding),
    },
    {
      name: 'upload reminders',
      when: (c) => !this.app.local && !!c.reminding,
      run: (c) => uploadReminders(c.engine, c.reminding!, true),
    },
    {
      name: 'files after restore',
      when: () => !this.app.local,
      // Offline: tried again after the next sync.
      run: ({ engine }) =>
        uploadAfterRestart(engine, this.app.db).catch((err: unknown) => {
          if (!isFileFailure(err) || err instanceof HttpError) throw err;
        }),
    },
    {
      // Files of removed attachments a delete missed (offline, an error, an older build's
      // drawings: aFGY0hzv), with the trash: daily. Offline: tried again the next day.
      name: 'removed files',
      when: (c) => !this.app.local && !!c.daily,
      run: (c) =>
        deleteRemovedFiles(c.engine).then(
          () => undefined,
          (err: unknown) => {
            if (!isFileFailure(err) || err instanceof HttpError) throw err;
          },
        ),
    },
    {
      // A trial ended without a plan: the server copy of the account's own lists goes on
      // `deletes`. Before that, this device fetches the files it lacks and keeps them (tkyAb8oM),
      // once per app start and date, in the background (up to the trial's file cap: the sync
      // mustn't wait); offline it tries again after a later sync.
      name: 'files before deletion',
      when: (c) => {
        const deletes = this.app.me?.plan?.deletes;
        return (
          !this.app.local &&
          !!this.app.me?.files &&
          !!c.records &&
          !!deletes &&
          !this.keepingFiles &&
          deletes !== this.filesKeptFor &&
          Date.parse(deletes) > Date.now()
        );
      },
      run: (c) => {
        const deletes = this.app.me!.plan!.deletes!;
        const records = c.records!;
        this.keepingFiles = (async () => {
          const own = new Set(
            (await c.engine.spaces())
              // Shared ones too: the server keeps those, but members can't be told from own agents here.
              .filter((s) => s.kind === 'list' && s.role === 'owner')
              .map((s) => s.id),
          );
          const n = await keepFilesBeforeDeletion(c.engine, this.app.db, records, (id) =>
            own.has(id),
          );
          this.filesKeptFor = deletes;
          if (n.fetched || n.kept || n.failed || n.full)
            console.info(
              `attachments kept before deletion: ${n.fetched} fetched, ${n.kept} kept, ${n.failed} failed${n.full ? ', disk full' : ''}`,
            );
        })()
          // Offline: tried again after the next sync.
          .catch((err: unknown) => {
            if (!isFileFailure(err)) console.warn('files before deletion', err);
          })
          .finally(() => (this.keepingFiles = null));
      },
    },
    {
      name: 'waiting files',
      // Not awaited: one still offline waits for the connection (drawings.ts, waiting-files.ts).
      run: ({ engine }) => {
        const adopt = async (title: string) => {
          const { taskId, listId } = await this.launch.newInboxTask(engine, { title, body: '' });
          this.app.changed();
          return { id: taskId, taskId, listId };
        };
        void sendWaitingDrawings(adopt);
        void sendWaitingFiles(adopt);
      },
    },
    { name: 'move files', run: () => this.localMode.finishMove() },
    // OCR's files into the service worker's cache, in the background (bundled in the apps).
    {
      name: 'ocr files',
      // Only once there's a picture or PDF to read: attaching one needs a connection anyway,
      // so offline only files there before need them.
      when: (c) => !isBundled && !this.ocrFetched && !!this.app.me?.files && hasOcrFiles(c.records),
      run: () => {
        this.ocrFetched = true;
        whenIdle(() => {
          import('../ocr')
            .then(async (m) => {
              if (!(await m.fetchOcrFiles())) this.ocrFetched = false;
            })
            .catch((err: unknown) => {
              this.ocrFetched = false;
              console.warn('ocr files', err);
            });
        }, 10_000);
      },
    },
    { name: 'backup', run: () => this.localMode.backupIfDue() },
    {
      name: 'native snapshot',
      when: (c) => native.available && !!c.records,
      run: async (c) => writeSnapshot(c.records!, await c.engine.spaces()),
    },
    {
      name: 'pending launch',
      when: (c) => !!c.records,
      run: (c) => this.launch.runPending(c.records),
    },
    {
      name: 'support prompt',
      when: (c) => !!c.records,
      run: (c) => this.maybeAskForSupport(c.records!),
    },
    // Anonymous usage statistics (pYYOGHqD): today counts, the question once, what's unsent goes.
    {
      name: 'usage statistics',
      when: () => !this.app.local && !this.app.demo && !!this.app.me?.usageStats,
      run: async () => (await import('../usage-stats.svelte')).usage.afterSync(true),
    },
    // Local mode: the profile (name, picture) lives on this device too. Nothing more after it.
    {
      name: 'profile',
      when: () => this.app.local,
      run: async () => {
        if (await this.profiles.sync({})) this.app.changed();
      },
    },
    {
      name: 'sharing',
      when: () => !this.app.local,
      run: () =>
        this.sharing
          .sync()
          .catch((err: unknown) =>
            console.warn('sharing:', err instanceof Error ? err.message : err),
          ),
    },
    // On the user's list of their devices, so the others can tell its edits (lib/own-edits.ts).
    {
      name: 'device record',
      when: () => !this.app.local && !this.deviceListed && !this.app.demo,
      run: async ({ engine }) => {
        this.deviceListed = true;
        const ua = isDesktop
          ? 'Desktop app'
          : (coarseUserAgent(navigator.userAgent, isExtension) ?? 'Browser');
        if (await registerDevice(engine, ua)) this.app.changed();
      },
    },
    {
      name: 'push subscription',
      when: () => !this.app.local && !this.subscriptionChecked,
      run: async () => {
        this.subscriptionChecked = true;
        await refreshSubscription().catch((err: unknown) =>
          console.warn('push subscription:', err instanceof Error ? err.message : err),
        );
      },
    },
  ];

  /** The sync running now, housekeeping (afterSync) included */
  private syncing: Promise<boolean> | null = null;
  get running() {
    return this.syncing;
  }

  /** The next login starts over (forget): its device entry and subscriptions are checked again. */
  reset() {
    this.deviceListed = this.subscriptionChecked = false;
  }

  /** The user as the server has it now (the plan may have changed); the known one offline. */
  async refreshMe(): Promise<AppMe | null> {
    if (this.app.local || this.app.demo || !this.app.me) return this.app.me;
    const me = await api.getMe();
    // (Not while logging out, nor after: `keepMe` would bring back who was here.)
    if (me && me.id === this.app.me?.id && !this.leaving()) {
      this.app.me = me;
      this.lastMe = Date.now();
      keepMe(me);
    }
    return this.app.me;
  }

  /** The donate request was looked at in this start (support.ts) */
  private supportChecked = false;

  /** Servers without billing: once, from the third day or after 12 tasks, the donate request. */
  private maybeAskForSupport(records: LocalRecord[]) {
    const donate = billing.donate;
    if (this.supportChecked || this.app.demo || this.app.local || !donate || !billing.sells) return;
    const synced = this.app.synced;
    const seen = synced.tipsSeen.current;
    if (!synced.supportPrompts.current || seen[SUPPORT_KEY]) return;
    this.supportChecked = true;
    const since = seen[SUPPORT_SINCE_KEY];
    if (!since) {
      synced.tipsSeen.current = { ...seen, [SUPPORT_SINCE_KEY]: new Date().toISOString() };
      return;
    }
    if (!supportDue(records, since)) return;
    askForSupport(donate.url, () => {
      synced.tipsSeen.current = {
        ...synced.tipsSeen.current,
        [SUPPORT_KEY]: new Date().toISOString(),
      };
    });
  }

  /** When the user was last asked of the server (refreshMe), for the plan */
  private lastMe = 0;
  /** Lists the last sync left out because their owner is at the storage limit */
  private fullSpaces: string[] = [];
  /** Changes the server refused by themselves, as of the last sync: they stay on this device */
  private refused = 0;

  /**
   * Paid sync: the plan's banners. The plan is asked again when what the sync saw doesn't fit it
   * (lists left out while it says they sync, or none left out while it says they don't), or
   * every 10 minutes, so a payment elsewhere shows up.
   */
  private async planAfterSync() {
    const plan = this.app.me?.plan;
    if (plan === undefined && !billing.paused.length) return;
    const since = Date.now() - this.lastMe;
    const misfit =
      (plan?.syncs && billing.paused.length > 0) || (plan && !plan.syncs && !billing.paused.length);
    const stale = since > 10 * 60_000 || (misfit && since > 60_000);
    if (stale) await this.refreshMe().catch(() => {});
    // What the server offers decides the no-plan banner (the trial or a plan).
    await billing.load().catch(() => {});
    if (!this.app.me) return;
    // Signed up with the trial's line on the form: it starts now, said, no offer or banner first.
    if (
      !this.app.local &&
      syncStatus(this.app.me, billing.offer?.trialDays ?? 0)?.kind === 'offer' &&
      takeTrialOnSignup()
    ) {
      const res = await startTrialHere('signup').catch(() => null);
      await this.refreshMe().catch(() => {});
      if (res?.started) {
        syncFlow.done = { until: res.plan.until };
        void this.syncNow();
        return;
      }
    }
    showPlanNotices(this.app.me, billing.paused, billing.sells);
    // An account that never had its trial: offered once, over the app (T0GEFYhj).
    if (!this.app.local && !this.app.demo) offerTrialOnce(this.app.me, !!this.app.moving);
  }

  /**
   * Syncs. True when this sync got through: `app.sync` can't tell, another one may have started
   * meanwhile (a restore's files then never went up, 02QUZ2m3).
   */
  async syncNow(): Promise<boolean> {
    const run = this.runSync();
    this.syncing = run;
    try {
      return await run;
    } finally {
      if (this.syncing === run) this.syncing = null;
    }
  }

  private async runSync(): Promise<boolean> {
    const engine = this.app.engine;
    if (!engine || this.app.demo) return this.app.sync === 'synced';
    if (this.app.local) {
      // Nothing to sync with: only what follows a sync.
      if (!engine.locked) await this.afterSync().catch((err: unknown) => reportError('local', err));
      return this.app.sync === 'synced';
    }
    this.app.sync = 'syncing';
    // A sync that never ends shows no error: report it once it's been going for a while.
    const began = performance.now();
    // Not while the page was in the background: nothing runs there.
    const watchdog = setTimeout(() => {
      if (!hiddenSince(began))
        reportError('sync slow', new Error(`still syncing after ${SLOW_SYNC_MS / 1000} s`));
    }, SLOW_SYNC_MS);
    try {
      if (this.boot.unchecked && !(await this.boot.checkSession())) return false;
      if (engine.locked) {
        const mk = await unlockFromSession(this.app.storage, this.app.me!.id);
        if (!mk) {
          // No longer bound to this session: ask for the passphrase. Local edits stay.
          this.stop();
          await this.account.loadKeys();
          this.app.screen = 'unlock';
          return false;
        }
        engine.unlock(mk);
        await this.account.unlocked(mk, false);
      }
      await this.account.bindIfNeeded();
      // With calm on (calm.ts): what it pulls is merged and stored here, on the main thread,
      // which took the frames of whatever moved meanwhile. It waits for the motion (at most 800 ms).
      // Not a new device's first sync (`firstSync`: nothing here yet): the start screen fading out
      // (260 ms) held its pull back, and its lists waited for it with nothing to show (an e2e
      // test ~0.3 s for its Inbox). Its merge still waits for the app's own motion (beforeMerge's
      // holdForMotion). A device with lists shows them at once, and a press on one goes first.
      const start = this.startSync;
      this.startSync = false;
      if (!start || !this.app.firstSync) await afterMotion();
      // Not at the same time as the extension's background page (native/background.ts).
      if (native.available) await navigator.locks.request('ensydo:sync', () => engine.sync());
      else await engine.sync();
      this.app.sync = 'synced';
      const roles = async () => new Map((await engine.spaces()).map((s) => [s.id, s.role]));
      const full = this.fullSpaces.length && storageFullNotice(this.fullSpaces, await roles());
      const leftOut = full || changesRefusedNotice(this.refused);
      if (leftOut) feedback.warn(leftOut);
      else feedback.clear(SYNC_LIMIT);
      await this.planAfterSync();
      showEmailConfirm(this.app.me);
      // The first sync counts once the view has what it brought: until then a list it brought
      // isn't there yet, and a link to it read as "not shared with you" (teHU5pGk).
      if (!this.app.syncedOnce) await this.app.readLocal();
      this.app.syncedOnce = true;
      this.app.firstSync = false;
      this.app.lastSynced = Date.now();
      writeLastSync(this.app.me!.id, this.app.lastSynced);
      await this.afterSync();
      return true;
    } catch (err) {
      if (
        (err instanceof HttpError && err.status === 401) ||
        err instanceof api.UnauthorizedError
      ) {
        // Session expired. Local data (including unsynced edits) stays for the next login; the
        // device copy of the session's key is of no more use (the next start would open with it).
        await unbindDevice(this.app.storage).catch(() => {});
        this.stop();
        // The page starts over, as after a logout (forget). Not again for a page that did so for
        // a 401 and hasn't synced since: no reload after reload, the login here. Nor during a
        // logout, which does it once the data is gone.
        if (!this.leaving() && (this.app.syncedOnce || !this.boot.restartedExpired))
          this.restart('expired');
        else {
          this.app.message = m.session_expired();
          this.app.screen = 'login';
        }
        return false;
      }
      const offline =
        !navigator.onLine ||
        err instanceof TypeError ||
        // A request that ran out of time (SYNC_TIMEOUT_MS): tried again with the next sync.
        (err instanceof DOMException &&
          (err.name === 'TimeoutError' || err.name === 'AbortError')) ||
        err instanceof api.NetworkError ||
        err instanceof LockedError ||
        (err instanceof HttpError && err.status >= 500);
      this.app.sync = offline ? 'offline' : 'error';
      // The first pull went through, only the push after it didn't: all of the account is here,
      // so the view shows it rather than the first sync's "can't reach" (its push goes with the
      // next sync; fyo3RSDk). A shared list whose key came in that pull reads only after the next
      // one, as it does after any first round.
      if (this.app.firstSync && (await engine.pulledAll().catch(() => false))) {
        await this.app.readLocal().catch((e: unknown) => reportError('read local', e));
        this.app.firstSync = false;
      }
      // One of the server's limits (quotas.ts): say which, and that nothing is lost.
      const limit = err instanceof HttpError ? syncLimitNotice(err.code) : null;
      if (limit) feedback.warn(limit);
      // Too old for the server: into a newer version (update.ts).
      if (err instanceof HttpError && err.code === 'update') serverRefused();
      // Failed while the device says it's online: worth knowing, once per start.
      if (!offline) reportError('sync', err);
      else if (navigator.onLine && !this.reportedNetwork) {
        this.reportedNetwork = true;
        reportError('sync network', err);
      }
      return false;
    } finally {
      clearTimeout(watchdog);
      const took = Math.round(performance.now() - began);
      if (took > SLOW_SYNC_MS && !hiddenSince(began))
        reportError('sync slow', new Error(`a sync took ${took} ms`));
    }
  }

  stop() {
    this.triggers.stop();
    this.localMode.stopBackups();
    this.tabReminders?.stop();
    this.tabReminders = null;
    this.app.engine = null;
    this.account.stop();
  }
}

/**
 * The transport, telling `onPage` how many records each pulled page brought (the first sync's
 * count) and whether there are more pages. The sync goes on once it's done.
 */
export function countingPulls(
  transport: Transport,
  onPage: (records: number, more: boolean) => void | Promise<void>,
): Transport {
  return {
    ...transport,
    pull: async (cursors, epoch, pushed) => {
      const page = await transport.pull(cursors, epoch, pushed);
      await onPage(page.records.length, !!page.more);
      return page;
    },
  };
}
