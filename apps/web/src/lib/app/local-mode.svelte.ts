import {
  HttpError,
  SyncEngine,
  fetchTransport,
  randomUuid,
  type BackupHead,
  type RecoverySlot,
} from '@ensydo/kernel';
import type { AppMe, SyncState } from '../app.svelte';
import { isFileFailure } from '../attachments';
import {
  backupIfDue,
  backupKey,
  backupFiles,
  makeBackup,
  folderBackups,
  OtherKeysError,
  readHead,
  restoreFrom,
  uploadMissing,
  type BackupSource,
  type Restored,
} from '../backup';
import { feedback } from '../feedback.svelte';
import { m } from '../i18n';
import { keptEdits } from '../kept-edits';
import { localStarted } from '../local-card';
import {
  dropMoved,
  forgetMove,
  knowMovedIds,
  keepMove,
  moveAdding,
  moveBackup,
  moveFilesLeft,
  moveKeys,
  pendingMove,
  profileKeys,
  profileStays,
} from '../move';
import { countsText, localCounts, nothingMade, type LocalTasks } from '../local-tasks';
import { desktop } from '../native/desktop';
import { apiUpload, isDesktop } from '../native/platform';
import { openInWorker } from '../open-worker';
import { reportError } from '../report';
import { dbName, deleteUserDbs, DexieStorage, EnsydoDb } from '../storage';
import type { Account, Screen } from './account.svelte';
import type { Boot } from './boot.svelte';
import { keepLeftLocal, keepMe, leftLocal } from './records';
import { startError } from './start-error';
import { noServer, syncFetch } from './sync-loop.svelte';

/** How long the next try waits after one that left some of Start syncing's files out (finishMove) */
const MOVE_FILES_RETRY_MS = 10 * 60 * 1000;
/** How often the desktop app looks whether the daily backup is due (it runs for days). */
const BACKUP_CHECK_MS = 60 * 60 * 1000;
/** What local mode offers for attachments (the server says it for accounts, in `me.files`) */
export const LOCAL_FILES = { maxFileBytes: 100 * 1024 * 1024, quotaBytes: 0, usedBytes: 0 };

/** What LocalMode needs from the app. */
export interface LocalModeHost {
  me: AppMe | null;
  db: EnsydoDb | null;
  readonly engine: SyncEngine | null;
  readonly storage: DexieStorage;
  readonly local: boolean;
  readonly demo: boolean;
  moving: boolean;
  /** A local profile's tasks to ask about, signed in to an account (askLocalTasks) */
  localTasks: LocalTasks | null;
  message: string | null;
  screen: Screen;
  readonly sync: SyncState;
  unsynced(): Promise<number>;
  start(masterKey: Uint8Array | null, opts?: { bind?: boolean; fresh?: boolean }): Promise<void>;
  syncNow(): Promise<boolean>;
  logout(force?: boolean, startOver?: boolean): Promise<boolean>;
}

/** What LocalMode uses of the app's other parts */
export interface LocalModeParts {
  account: Account;
  boot: Boot;
  /** Ends the running start (SyncLoop.stop) */
  stop: () => void;
}

/**
 * Local mode (a profile on this device only, docs/decisions.md) and moving data:
 * Get started, restoring a backup into a new profile or account, Start syncing (moving local
 * mode's data into an account, move.ts) and its way back, and the apps' daily folder backups.
 */
export class LocalMode {
  /** The move's backup is being restored into the new account (restoreNew) */
  finishingMove = false;

  private readonly account: Account;
  private readonly boot: Boot;
  private readonly stop: () => void;

  constructor(
    private readonly app: LocalModeHost,
    parts: LocalModeParts,
  ) {
    this.account = parts.account;
    this.boot = parts.boot;
    this.stop = parts.stop;
  }

  /**
   * Get started (the start screen), local mode's first start: a profile with a random ID and a
   * new master key, both kept on this device only. No lock: the app
   * starts on it right away. After Log out it opens the profile logged out of instead (Continue).
   */
  async getStarted() {
    this.app.message = null;
    const left = leftLocal();
    try {
      if (left) return await this.continueLocal(left);
      await this.app.start(await this.newLocalProfile(), { fresh: true });
    } catch (err) {
      this.app.message = startError(err);
      this.app.screen = 'error';
    }
  }

  /** Continue (the start screen after Log out): the local profile logged out of, as it was. */
  private async continueLocal(me: AppMe) {
    profileStays(me.id);
    keepMe(me);
    keepLeftLocal(null);
    this.app.screen = 'loading';
    await this.boot.bootLocal(me);
  }

  /**
   * Local mode's first start from a backup (moving to a new device without a server): its master
   * key, opened with the recovery key, becomes this profile's; its records and attachments go
   * into the new local data. Throws WrongRecoveryKeyError, BackupFormatError before anything is
   * made.
   */
  async restoreLocal(file: Blob, head: BackupHead, recoveryKey: string) {
    const masterKey = await backupKey(head.manifest, recoveryKey);
    await this.newLocalProfile({ masterKey, recoveryKey });
    // Before the start, which would make an Inbox of its own.
    const engine = await SyncEngine.create({
      storage: this.app.storage,
      transport: noServer(() => this.app.db),
      userId: this.app.me!.id,
      masterKey: masterKey.slice(),
      openRecords: openInWorker,
    });
    // The records, then the attachments, all before the app opens: a file opened in the restored
    // list at once wasn't on the device yet, and local mode has no server to fetch it from
    // (jk4yfafM: "Open" did nothing).
    const { failedFiles } = await restoreFrom(file, engine, this.app.db, async () => {});
    await this.app.start(masterKey);
    // The backup has the only copy of these: said, so nobody drops it unaware (zrVb0iBW).
    if (failedFiles)
      feedback.warn({
        key: 'restore-files',
        message: m.local_restore_files_failed({ n: failedFiles }),
      });
  }

  private async newLocalProfile(from?: {
    masterKey: Uint8Array;
    recoveryKey: string;
  }): Promise<Uint8Array> {
    const me: AppMe = {
      id: randomUuid(),
      email: null,
      hasPassword: false,
      local: true,
      files: LOCAL_FILES,
    };
    this.app.me = me;
    this.boot.openDb(me);
    const masterKey = await this.account.setupLocal(from);
    // Only now: a start that fails before the keys are kept begins again at the start screen.
    keepMe(me);
    // Data kept only here should be kept for good (the browser may otherwise evict it).
    void navigator.storage?.persist?.().catch(() => {});
    localStarted();
    return masterKey;
  }

  /**
   * Local mode's Start syncing: the data is kept as a backup (with its attachments) to move into
   * the account signed in to next, and the login opens. The backup opens there with the profile's
   * master key, which stays on this device with the profile until the move is done (move.ts
   * moveKeys): no recovery key needed. Throws when the backup can't be made.
   */
  async startSyncing() {
    if (!this.app.local) throw new Error('Not ready to sync');
    const src = await this.backupSource(true, this.account.localRecoverySlot());
    if (!src) throw new Error('locked');
    const parts: Uint8Array<ArrayBuffer>[] = [];
    await makeBackup(src, (c) => void parts.push(c.slice()));
    await keepMove(this.app.me!, new Blob(parts, { type: 'application/zip' }));
    this.app.moving = true;
    // Out of local mode, keeping its data: the login comes next.
    this.stop();
    this.boot.dropEarly();
    this.app.db?.close();
    this.app.db = null;
    keepMe(null);
    this.app.me = null;
    this.account.reset();
    this.app.message = null;
    this.app.screen = 'login';
  }

  /**
   * Gives up moving into an account: back to the local profile, whose data is still here (an
   * account signed in to meanwhile is logged out of).
   */
  async cancelMove() {
    const move = pendingMove();
    // (Moved already, only attachments left: nothing to go back to.)
    if (!move || move.filesInto) return;
    if (this.app.me && !this.app.local) await this.app.logout(true, false);
    // The profile is the one to open from here on. The move's backup is deleted behind the app,
    // however long that takes.
    profileStays(move.me.id);
    keepMe(move.me);
    void forgetMove(false).catch((err: unknown) => reportError('forget move', err));
    this.app.moving = false;
    this.app.screen = 'loading';
    await this.boot.bootLocal(move.me);
  }

  /**
   * Signed in to an account (one with data of its own, or set up empty) while a local profile's
   * tasks are on this device: Start syncing's move waiting, or a profile logged out of here
   * (leftLocal). The app asks what becomes of them (VF8OYsDA, LocalTasksScreen: add, keep using
   * this device only, delete), never deciding
   * silently; an Add cut short goes on by itself. A profile with nothing the user made in it
   * (no task, list or habit) isn't asked about: it goes.
   */
  async askLocalTasks() {
    const me = this.app.me;
    if (!me || this.app.local || this.app.demo || this.app.localTasks || this.finishingMove) return;
    const move = pendingMove();
    if (move?.filesInto) return;
    const profile = move?.me ?? leftLocal();
    if (!profile || profile.id === me.id) return;
    const [counts, keys] = await Promise.all([localCounts(profile.id), profileKeys(profile.id)]);
    // A profile logged out of whose keys don't open here (one from the time of the lock, a vault
    // that lost its key) stays as it is: its Continue asks for what opens it.
    if (!move && !keys) return;
    if (counts && nothingMade(counts)) return this.dropLocal(profile);
    const asked: LocalTasks = { profile, counts, recoveryKnown: !!keys?.recoveryKnown };
    // Chosen already (Add, or Start syncing's move into a new account), cut short: it goes on
    // without asking, in the background.
    if (move?.adding === me.id)
      return void this.addLocalTasks(undefined, asked).catch((err: unknown) =>
        reportError('add local tasks', err),
      );
    this.app.localTasks = asked;
  }

  /** A local profile's tasks may be on this device beside the account (askLocalTasks) */
  localTasksLeft(): boolean {
    const move = pendingMove();
    return move ? !move.filesInto : !!leftLocal();
  }

  /**
   * Add (askLocalTasks): the local profile's tasks go into this account, next to its own, which
   * stay as they are (SyncEngine.restoreBackup's join): re-encrypted under the account's master
   * key, the Inbox's tasks into its Inbox, lists as new lists. The backup opens with the profile's
   * keys kept here (move.ts profileKeys), else with `recoveryKey` (asked for: `askKey`). The local
   * profile and the backup go only once the server has all of it (records and attachments); until
   * then finishMove carries on after each sync. Throws WrongRecoveryKeyError, BackupFormatError.
   */
  async addLocalTasks(
    recoveryKey?: string,
    asked: LocalTasks | null = this.app.localTasks,
  ): Promise<Restored | null> {
    const me = this.app.me;
    if (!asked || !me || this.app.local || !this.app.engine) return null;
    // A profile logged out of here: its backup first, as Start syncing makes it.
    if (!pendingMove()) await this.moveLeft(asked.profile);
    const move = pendingMove();
    const file = await moveBackup();
    if (!move || !file) return null;
    // The account's own Inbox and Personal area must be here before (what's in the local ones
    // joins them): a device whose pull never went through to its end (a first sync still
    // running) syncs first. A pull is enough (the push may fail); without one, it says so and
    // nothing changes.
    const engine = this.app.engine;
    if (!(await engine.pulledAll())) await this.app.syncNow();
    if (!(await engine.pulledAll())) throw new Error(m.settings_offline());
    const head = await readHead(file);
    const masterKey = recoveryKey
      ? await backupKey(head.manifest, recoveryKey)
      : (await moveKeys(move, head.manifest))?.masterKey;
    if (!masterKey) {
      // (Also when it went on by itself: only the screen can ask for the key.)
      this.app.localTasks = { ...asked, askKey: true };
      return null;
    }
    // Start syncing's move into a new account, going on: everything, its settings too.
    const intoNew = move.adding === me.id && !!move.addingNew;
    // From here on a start cut short goes on with it (askLocalTasks).
    moveAdding(me.id, intoNew);
    if (this.app.localTasks) this.app.localTasks = { ...asked, askKey: false, adding: true };
    this.finishingMove = true;
    let done: Restored;
    try {
      await knowMovedIds(engine, me.id, move.me.id);
      done = await restoreFrom(file, this.app.engine, this.app.db, () => this.syncOrThrow(), {
        masterKey,
        join: !intoNew,
      });
    } catch (err) {
      // Some of it may be in the account already: only trying again is offered, not keeping or
      // deleting it here (and the next start goes on with it by itself; going on by itself, the
      // app isn't held up by it).
      if (this.app.localTasks) this.app.localTasks = { ...asked, adding: false, retry: true };
      throw err;
    } finally {
      this.finishingMove = false;
    }
    const left = await this.app.unsynced();
    this.app.localTasks = null;
    // Logged out of meanwhile: that says how the move goes on (App.end).
    if (this.app.engine !== engine) return null;
    this.app.moving = false;
    feedback.clear('move');
    // Only once the server has everything: records held back (offline, paused, full) or
    // attachments left keep the local copy, and finishMove goes on after the next syncs.
    if (done.synced && !done.failedFiles && left === 0) await forgetMove(true);
    else moveFilesLeft(me.id);
    const what = asked.counts && countsText(asked.counts);
    feedback.note(what ? m.local_tasks_added({ what }) : m.local_tasks_added_some());
    if (done.failedFiles)
      feedback.warn({ key: 'restore-files', message: m.move_files_left({ n: done.failedFiles }) });
    return done;
  }

  /**
   * A local profile logged out of here becomes a move (keepMove), as Start syncing would make it:
   * its backup, made with its keys kept here. Throws when those don't open here.
   */
  private async moveLeft(profile: AppMe) {
    const keys = await profileKeys(profile.id);
    if (!keys) throw new Error("The local profile's keys don't open here");
    const db = new EnsydoDb(dbName(profile.id));
    try {
      const engine = await SyncEngine.create({
        storage: new DexieStorage(db),
        transport: noServer(() => db),
        userId: profile.id,
        masterKey: keys.masterKey,
        openRecords: openInWorker,
      });
      const parts: Uint8Array<ArrayBuffer>[] = [];
      await makeBackup(
        { engine, db, userId: profile.id, recovery: keys.recovery, files: true },
        (c) => void parts.push(c.slice()),
      );
      await keepMove(profile, new Blob(parts, { type: 'application/zip' }));
      // It's the move's now: Keep goes back to it from there (cancelMove).
      keepLeftLocal(null);
    } finally {
      db.close();
    }
  }

  /**
   * Keep using this device only (askLocalTasks): back to the local profile, untouched; the
   * account is logged out of here (its data stays on the server).
   */
  async keepLocalTasks() {
    const asked = this.app.localTasks;
    if (!asked) return;
    // (Logging out deletes the account's data here: nothing of the user's, as the question comes
    // right after the login, before the app shows.)
    if (pendingMove()) return this.cancelMove().finally(() => (this.app.localTasks = null));
    await this.app.logout(true, false);
    this.app.localTasks = null;
    await this.continueLocal(asked.profile);
  }

  /**
   * Delete them from this device (askLocalTasks, after asking again): the local profile's data
   * and the move's backup are deleted; the account isn't changed.
   */
  async deleteLocalTasks() {
    const asked = this.app.localTasks;
    if (!asked) return;
    await this.dropLocal(asked.profile);
    this.app.localTasks = null;
  }

  /** The local profile and its move go from this device. */
  private async dropLocal(profile: AppMe) {
    const move = pendingMove();
    if (move && move.me.id === profile.id) await forgetMove(true);
    if (leftLocal()?.id === profile.id) keepLeftLocal(null);
    await deleteUserDbs(dbName(profile.id)).catch(() => {});
    keptEdits.forget(dbName(profile.id));
    this.app.moving = false;
    feedback.clear('move');
  }

  /**
   * The local profile's backup to download before deleting it (the Delete confirmation), when its
   * recovery key was shown (only that opens it): the move's, made first for a profile logged out
   * of here. Null when there's none to give.
   */
  async localTasksBackup(): Promise<Blob | null> {
    const asked = this.app.localTasks;
    if (!asked?.recoveryKnown) return null;
    if (!pendingMove()) await this.moveLeft(asked.profile);
    return moveBackup();
  }

  /**
   * What makes a backup here (backup.ts); null while locked. `recovery`: the slot it carries
   * instead of the one backups get (Start syncing's, whose key may be one nobody saw).
   */
  async backupSource(
    files = backupFiles(),
    recovery?: RecoverySlot | null,
  ): Promise<BackupSource | null> {
    if (!this.app.engine || this.app.engine.locked || this.app.demo) return null;
    const slot = recovery ?? (await this.account.recoverySlot());
    if (!slot || !this.app.engine) return null;
    return {
      engine: this.app.engine,
      db: this.app.db,
      userId: this.app.me!.id,
      recovery: slot,
      files,
    };
  }

  /**
   * First-time setup from a backup (the recovery key screen): its master key becomes the
   * account's, its records go into the local data before the app starts, then its attachments
   * are uploaded. Throws WrongRecoveryKeyError, BackupFormatError.
   */
  async restoreNew(file: Blob, head: BackupHead, recoveryKey: string): Promise<Restored | null> {
    const masterKey = await backupKey(head.manifest, recoveryKey);
    return this.restoreNewWith(file, head, masterKey, recoveryKey);
  }

  /**
   * Start syncing's backup moving into the new account (the recovery key screen) without asking
   * anything: it opens with the local profile's master key, kept on this device (move.ts
   * moveKeys). The account keeps the profile's recovery slot when its key was shown (the same
   * key), else gets a new one, shown once the app has started (Account.unsavedKey). 'ask' when
   * the keys can't be had here: then the recovery key opens it (restoreNew). Throws
   * BackupFormatError.
   */
  async moveIn(file: Blob): Promise<Restored | null | 'ask'> {
    const move = pendingMove();
    if (!move || move.filesInto) return 'ask';
    const head = await readHead(file);
    const keys = await moveKeys(move, head.manifest);
    if (!keys) return 'ask';
    return this.restoreNewWith(
      file,
      head,
      keys.masterKey,
      keys.recoveryKnown ? keys.recovery : null,
    );
  }

  private async restoreNewWith(
    file: Blob,
    head: BackupHead,
    masterKey: Uint8Array,
    recovery: string | RecoverySlot | null,
  ): Promise<Restored | null> {
    this.finishingMove = this.app.moving;
    // Start syncing's move: a start cut short from here on goes on with it (askLocalTasks) instead
    // of asking what to do with tasks that are in already (VF8OYsDA).
    if (this.finishingMove && this.app.me) moveAdding(this.app.me.id, true);
    const started = await this.account.restoreNew(masterKey, recovery, async () => {
      const engine = await SyncEngine.create({
        storage: this.app.storage,
        transport: fetchTransport('/api', syncFetch, apiUpload),
        userId: this.app.me!.id,
        masterKey,
        openRecords: openInWorker,
      });
      await engine.restoreBackup(head.records, head.manifest);
    });
    const engine = this.app.engine;
    if (!started || !engine) return ((this.finishingMove = false), null);
    // The records are in (this runs them again, changing nothing): now the attachments.
    const done = await restoreFrom(file, engine, this.app.db, () => this.syncOrThrow());
    const moved = this.finishingMove;
    const left = await this.app.unsynced();
    // (As in addLocalTasks: logged out of meanwhile, and a sync may leave records out.)
    if (this.app.engine !== engine) return ((this.finishingMove = false), null);
    if (moved) {
      // Moved from local mode (Start syncing): the records are in the account now. The local
      // profile and the backup go once everything is on the server; until then the attachments
      // left are uploaded from the backup after a sync (finishMove).
      this.finishingMove = false;
      this.app.moving = false;
      if (done.synced && !done.failedFiles && left === 0) await forgetMove(true);
      else moveFilesLeft(this.app.me!.id);
    }
    if (done.failedFiles)
      feedback.warn({
        key: 'restore-files',
        message: moved
          ? m.move_files_left({ n: done.failedFiles })
          : m.backup_restored_files_failed({ n: done.failedFiles }),
      });
    return done;
  }

  /**
   * Restores a backup into this account's data (Settings), merged. Throws OtherKeysError for a
   * backup made with another master key (another account: restore it when setting one up).
   */
  async restoreInto(file: Blob, head: BackupHead, recoveryKey: string): Promise<Restored> {
    const masterKey = await backupKey(head.manifest, recoveryKey);
    if (!this.app.engine || !this.account.isMasterKey(masterKey)) throw new OtherKeysError();
    return restoreFrom(file, this.app.engine, this.app.db, () => this.syncOrThrow());
  }

  /** A sync that throws when it didn't get through (syncNow never does: it shows the state). */
  private async syncOrThrow() {
    // Its own result: another sync may have started meanwhile (02QUZ2m3).
    if (!(await this.app.syncNow())) throw new Error(`not synced: ${this.app.sync}`);
  }

  /** Start syncing's attachments being uploaded from its backup (finishMove) */
  private movingFiles: Promise<void> | null = null;
  /** When finishMove last left some of them out */
  private moveFilesFailed = 0;

  /**
   * Start syncing moved the records but not every attachment (offline, over the quota,
   * restoreNew): after a sync, uploads the ones the server still lacks from the move's backup,
   * then the move is over (the backup and the local profile go). In the background: it may be
   * a lot.
   */
  finishMove() {
    // A move that ended as its page closed: the rest of its local profile goes.
    void dropMoved();
    const into = pendingMove()?.filesInto;
    if (!into || into !== this.app.me?.id || this.movingFiles || this.app.local) return;
    if (Date.now() - this.moveFilesFailed < MOVE_FILES_RETRY_MS) return;
    const engine = this.app.engine!;
    const db = this.app.db;
    this.movingFiles = (async () => {
      const backup = await moveBackup();
      // The backup is gone (the browser cleared it): the local profile stays, as the last copy.
      if (!backup) return;
      const { uploaded, failed } = await uploadMissing(backup, engine, db);
      if (uploaded || failed)
        console.info(`moved attachments: ${uploaded} uploaded, ${failed} still to go`);
      if (failed) return void (this.moveFilesFailed = Date.now());
      // Records the server hasn't got yet (paused, full, VF8OYsDA): the local copy stays too.
      if ((await this.app.unsynced()) > 0) return;
      // Logged out of meanwhile: what was counted isn't this account's data any more.
      if (this.app.engine !== engine || this.app.db !== db) return;
      if (pendingMove()?.filesInto === into) await forgetMove(true);
      // Its "not uploaded yet" (restoreNew) is over.
      feedback.clear('restore-files');
    })()
      .catch((err: unknown) => {
        this.moveFilesFailed = Date.now();
        if (!isFileFailure(err) || err instanceof HttpError) reportError('move files', err);
      })
      .finally(() => (this.movingFiles = null));
  }

  /** The apps' daily backup into their folder, if one is due. */
  backupIfDue() {
    if (!folderBackups) return;
    void backupIfDue(() => this.backupSource()).catch((err: unknown) => {
      reportError('backup', err);
      // The desktop app runs for days in the background: a notification says it.
      void desktop?.backupFailed?.().catch(() => undefined);
    });
  }
  /** The desktop app keeps running when its window is closed: the daily backup checks hourly. */
  private backupTimer: ReturnType<typeof setInterval> | null = null;
  private onHiddenBackup = () => {
    if (document.visibilityState === 'hidden') this.backupIfDue();
  };

  /** The apps' daily backup: when the page goes to the background, and hourly in the desktop app. */
  startBackups() {
    if (folderBackups) document.addEventListener('visibilitychange', this.onHiddenBackup);
    if (folderBackups && isDesktop)
      this.backupTimer ??= setInterval(() => this.backupIfDue(), BACKUP_CHECK_MS);
  }

  stopBackups() {
    document.removeEventListener('visibilitychange', this.onHiddenBackup);
    if (this.backupTimer) clearInterval(this.backupTimer);
    this.backupTimer = null;
  }
}
