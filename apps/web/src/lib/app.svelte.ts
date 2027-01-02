import type {
  BackupHead,
  EventReminder,
  IncomingShare,
  Invitation,
  LocalRecord,
  LoginKeys,
  LoginParams,
  Me,
  PasskeyInfo,
  ShareRequest,
  SpaceInfo,
  SyncEngine,
} from '@ensydo/kernel';
import { tick } from 'svelte';
import {
  LocalDecryptionError,
  unsyncedChanges,
  WrongPassphraseError,
  WrongRecoveryKeyError,
  type Attachment,
} from '@ensydo/kernel';
import { feedback } from './feedback.svelte';
import { keepWhat, syncFlow } from './sync-flow.svelte';
import { forgetAgentNames } from './agent-names.svelte';
import { forgetAccountNotes, forgetAddress, forgetPlaces } from './forget-places';
import { forgetRecentErrors, reportError } from './report';
import { sendFeedback } from './send-feedback.svelte';
import * as api from './api';
import { Account, type PendingKeys, type Screen } from './app/account.svelte';
import { Launch, type Focus } from './app/launch.svelte';
import { Profiles } from './app/profiles.svelte';
import { Sharing, type Member } from './app/sharing.svelte';
import { SyncedSettings } from './app/synced-settings.svelte';
import { madeNew } from './recovery-check';
import { SyncTriggers } from './app/sync-triggers.svelte';
import { keepLeftLocal, keepMe, knownMe, leftLocal, localRecords } from './app/records';
import { Boot, ENDED_KEY, type EarlyRead, type Ended } from './app/boot.svelte';
import { LocalMode } from './app/local-mode.svelte';
import { SyncLoop } from './app/sync-loop.svelte';
import type { PasskeyUnlock } from './passkeys';
import { forgetLink, keepLink, parseLink, type LinkRequest } from './device-link';
import { JOIN_KEY, parseJoinLink, sameServer, type JoinAsk } from './join-link';
import { forgetHandoff, type HandoffRequest } from './app-handoff';
import { m } from './i18n';
import { native } from './native/bridge';
import {
  DEFAULT_SERVER,
  isBundled,
  isExtension,
  reloadPage,
  serverUrl,
  setServerUrl,
} from './native/platform';
import { keptEdits } from './kept-edits';
import { forgetKept } from './share';
import { storePending } from './unsaved';
import { withReauth } from './reauth.svelte';
import { saveToken } from './native/vault';
import { keepMovedIds, moveRecordsLeft, moveWaiting } from './move';
import { countWaiting } from './waiting';
import { closeWrites, noteRefused } from './write-gate';
import { keptDrafts } from './kept-draft.svelte';
import type { LocalTasks } from './local-tasks';
import Dexie from 'dexie';
import { DexieStorage, dropDb, EnsydoDb } from './storage';
import type { BackupSource, Restored } from './backup';
import { stopTelemetry } from './telemetry';
import type { Profile, View } from './tasks';
import type { DateFormat, TimeFormat, WeekStart } from './format.svelte';

export type { Screen, Member };
/**
 * Who uses the app. `local`: a profile on this device only, without an account or server (local
 * mode, docs/decisions.md): its ID is made here, nothing is sent anywhere.
 */
export type AppMe = Me & { local?: boolean };
export type SyncState = 'synced' | 'syncing' | 'offline' | 'error';

/** A list opened by its read-only link (App.guest) */
export interface Guest {
  listId: string;
  /** The people the link names, by user ID */
  people: ReadonlyMap<string, { name: string; initials: string; color: string | null }>;
  /** A file of the list, decrypted */
  file: (a: Attachment) => Promise<Blob>;
}

/** The email of the last account logged out here: the login screen fills it in. */
const LAST_EMAIL_KEY = 'ensydo:last-email';

/**
 * The app's state, logout and account deletion. The rest lives in `./app/`: Boot (starting, the
 * launch link, the offline-first unlock), SyncLoop (start, the syncs and what follows them),
 * LocalMode (local mode, moving into an account, backups), Account (keys, unlock), Sharing,
 * Profiles, SyncedSettings, Launch (notification and share-sheet requests), SyncTriggers (what
 * makes it sync). What components use is forwarded from here.
 */
class App {
  screen = $state<Screen>('loading');
  /** What starting the app is waiting for, shown if it takes long. */
  bootStep = $state('');
  me = $state<AppMe | null>(null);
  /**
   * A list opened by its read-only link (`/s/<token>`, SharedPage): no account; the app's rows
   * and details take the people's names from the link and its files from the link's server.
   */
  guest = $state.raw<Guest | null>(null);
  sync = $state<SyncState>('synced');
  /** A sync has finished since the app started (what's here is what the server has) */
  syncedOnce = $state(false);
  /**
   * This device's first sync is under way: it held nothing of the account when the app started
   * (no cursors), so the screens stay empty until the sync brings the tasks (FirstSync shows it).
   */
  firstSync = $state(false);
  /** Records the first sync has brought so far, for "1,240 items so far" */
  pulled = $state(0);
  /** When a sync last finished on this device (ms), for "Last synced 2 minutes ago" */
  lastSynced = $state<number | null>(null);
  /** Message for the error screen, the login screen or the unlock screen. */
  message = $state<string | null>(null);
  /** Local mode's data is moving into an account (Start syncing, move.ts): until it's in */
  moving = $state(moveWaiting());
  /** A local profile's tasks on this device to ask about, signed in to an account (VF8OYsDA) */
  localTasks = $state.raw<LocalTasks | null>(null);
  db = $state.raw<EnsydoDb | null>(null);
  engine: SyncEngine | null = null;
  /** The motion lab's stage (motion-lab/stage.ts): demo data, no server, never syncs */
  demo = false;
  /**
   * The local records as the open workspace has them, up to date (null when it has none yet):
   * cheaper than reading them all from the database.
   */
  readLocal: () => Promise<LocalRecord[] | null> = async () => null;
  /** Like `readLocal`, only the records reminders are worked out from (core's concernsReminders) */
  readReminders: () => Promise<LocalRecord[] | null> = async () => null;
  /** Like `readLocal`, the view the screens show (null when the workspace has none yet) */
  readView: () => Promise<View | null> = async () => null;
  /** The local records: `readLocal`'s when the workspace has them, else from the database. */
  records(engine = this.engine!): Promise<LocalRecord[]> {
    return localRecords(() => this.readLocal(), engine);
  }
  /** A password reset link from an email, opened: the login screen sets the new password. */
  resetLink = $state<{ token: string; email: string } | null>(null);
  /**
   * An admin's invitation link, opened (/join#token=): the login screen creates the account with
   * it. Kept until an account is signed in, so local mode's Start syncing can still use it.
   */
  joinToken = $state<string | null>(localStorage.getItem(JOIN_KEY));
  /** Unsynced changes a logout would lose, while LogoutDialog asks whether to go ahead. */
  logoutPending = $state<number | null>(null);
  /** Something half-written would be lost too, or only that (`logoutPending` is 0) */
  logoutUnfinished = $state(false);

  private readonly account = new Account(this);
  private readonly profiles = new Profiles(this);
  private readonly sharing = new Sharing(this, this.profiles);
  private readonly prefs = new SyncedSettings(
    () => this.engine,
    () => this.changed(),
  );
  private readonly launch = new Launch(
    () => this.engine,
    () => this.changed(),
    () => this.records(),
    () => this.local,
  );
  private readonly triggers = new SyncTriggers(
    async () => {
      await this.syncNow();
      return this.sync !== 'offline' && this.sync !== 'error';
    },
    (id) => this.launch.focusTask(id),
    async () => (await this.engine?.flushHistory()) ?? false,
    (view) => (this.launch.view = view),
    () => this.loop.unansweredPull(),
  );
  private readonly booting: Boot = new Boot(this, {
    account: this.account,
    launch: this.launch,
    stop: () => this.stop(),
  });
  private readonly localMode: LocalMode = new LocalMode(this, {
    account: this.account,
    boot: this.booting,
    stop: () => this.stop(),
  });
  private readonly loop: SyncLoop = new SyncLoop(this, {
    account: this.account,
    launch: this.launch,
    triggers: this.triggers,
    profiles: this.profiles,
    sharing: this.sharing,
    boot: this.booting,
    localMode: this.localMode,
    leaving: () => this.leaving,
    restart: (why) => this.restart(why),
  });
  /** A logout or the account's deletion is going on: it starts the page over itself (forget) */
  private leaving = false;

  get storage() {
    return new DexieStorage(this.db!);
  }

  // Forwarded from the modules in ./app/

  /** The recovery key to show on the 'recovery-key' screen. */
  get pending(): PendingKeys | null {
    return this.account.pending;
  }
  /**
   * A password login (or reset) just gave the key the password unlocks with: the recovery
   * screen doesn't ask for the password again.
   */
  get loginKeyHeld() {
    return this.account.loginKeyHeld;
  }
  loggedIn = (keys: LoginKeys, login?: { password: string; params: LoginParams }) =>
    this.account.loggedIn(keys, login);
  /** Whether this device opens unlocked next time (not yet right after a login). */
  get keepsUnlocked(): boolean {
    return this.account.keepsUnlocked;
  }
  handedOver = (masterKey: Uint8Array) => this.account.handedOver(masterKey);
  passkeyLoggedIn = (unlock: PasskeyUnlock) => this.account.passkeyLoggedIn(unlock);
  unlockWithKey = (masterKey: Uint8Array) => this.account.unlockWithKey(masterKey);
  approveLink = (link: LinkRequest) => this.account.approveLink(link);
  /** A new device's QR code was opened here: asked about once this device is unlocked. */
  pendingLink = $state.raw<LinkRequest | null>(null);
  /**
   * The Android app asked to sign in with this browser's session (/app-signin): asked about once
   * this browser is signed in and unlocked (AppHandoffDialog).
   */
  pendingHandoff = $state.raw<HandoffRequest | null>(null);
  handOff = (req: HandoffRequest) => this.account.handOff(req);
  doneWithHandoff() {
    forgetHandoff();
    this.pendingHandoff = null;
  }
  /** The pending link was approved, declined or failed. */
  doneWithLink() {
    forgetLink();
    this.pendingLink = null;
  }
  /**
   * The app opened with an invitation (lib/join-link.ts): signed out, the login screen signs up
   * with it on the invitation's server; in local mode too, its tasks moving into the new account
   * (joinLocal). With an account it has no use here. Going to another server than the app's, or
   * moving the local tasks, waits for a yes (askJoin). False if the URL isn't one.
   */
  openedJoin(url: string) {
    const join = parseJoinLink(url);
    if (!join) return false;
    // Before boot (a launch link), the account the app last used.
    const me = this.me ?? knownMe();
    if (me && !me.local) {
      feedback.note(m.join_signed_in());
      return true;
    }
    const go = () => {
      this.keepJoinToken(join.token);
      setServerUrl(join.server);
      if ((this.me ?? knownMe())?.local) {
        this.joinLocal();
        return;
      }
      this.message = null;
      this.screen = 'login';
    };
    if (me?.local || !sameServer(join.server, this.currentServer))
      this.askJoin({ server: join.server, yes: go });
    else go();
    return true;
  }
  /**
   * An invitation that would take the app to another server or move
   * the local tasks: JoinAskDialog asks. Until its yes nothing is kept, switched or moved.
   */
  pendingJoin = $state.raw<JoinAsk | null>(null);
  askJoin(join: JoinAsk) {
    this.pendingJoin = join;
  }
  /** The server the app uses: the one picked, else the one it was built for ('' for neither). */
  get currentServer(): string {
    return serverUrl() || DEFAULT_SERVER;
  }
  answerJoin(yes: boolean) {
    const join = this.pendingJoin;
    this.pendingJoin = null;
    if (!join) return;
    if (!yes) {
      join.no?.();
      return;
    }
    // Signed in while it asked: the account's server stays.
    const me = this.me ?? knownMe();
    if (me && !me.local) feedback.note(m.join_signed_in());
    else join.yes();
  }
  /**
   * An invitation opened in local mode and said yes to (ZOF216ix: a note pointing to Settings ›
   * Start syncing wasn't enough): its account is made at once, Start syncing's login opening on it (the
   * invitation's form), once the local profile is open (start); Back there calls the move off.
   */
  joinLocal() {
    // For the profile it was opened in (before boot, the one the app last used), not one made
    // after leaving that one from its unlock screen.
    this.joinFor = (this.me ?? knownMe())?.id ?? null;
    void this.joinNow();
  }
  private joinFor: string | null = null;
  /** A start is under way (it goes on after the screen turned `ready`): the join waits for it */
  private starting = false;
  private async joinNow() {
    if (!this.joinFor || this.starting || this.screen !== 'ready') return;
    if (!this.local || this.me?.id !== this.joinFor || !this.joinToken) return;
    this.joinFor = null;
    // Covered while the backup is made, as step 1's Preparing… does: a change made meanwhile
    // wouldn't move along.
    this.bootStep = m.boot_invitation();
    this.screen = 'loading';
    try {
      // Step 1 isn't needed for it (nothing of a trial to say), and goes if it was open.
      keepWhat(null);
      await this.startSyncing();
      syncFlow.start = false;
    } catch (err) {
      reportError('invitation in local mode', err);
      if (this.local) this.screen = 'ready';
      feedback.note(m.join_local());
    }
  }
  /** Opened with a device link (the camera, or the app's link handler). */
  openedLink(url: string) {
    const link = parseLink(url);
    if (!link) return false;
    keepLink(link);
    this.pendingLink = link;
    return true;
  }
  unlockWithPasskey = (list: PasskeyInfo[]) => this.account.unlockWithPasskey(list);
  addPasskey = () => this.account.addPasskey();
  enablePasskeyUnlock = (p: PasskeyInfo) => this.account.enablePasskeyUnlock(p);
  setup = (password: string) => this.account.setup(password);
  unlock = (secret: string) => this.account.unlock(secret);
  confirmRecoveryKey = () => this.account.confirmRecoveryKey();
  recover = (recoveryKey: string, password: string) => this.account.recover(recoveryKey, password);
  changePassword = (current: string, next: string) => this.account.changePassword(current, next);
  checkPassword = (password: string) => this.account.checkPassword(password);
  changeEmail = (email: string, password: string, code?: string) =>
    this.account.changeEmail(email, password, code);
  /** A new recovery key; saving it starts the recovery key checks over (recovery-check.ts). */
  newRecoveryKey = async (current: string) =>
    this.restartsChecks(await this.account.newRecoveryKey(current));
  checkRecoveryKey = (typed: string) => this.account.checkRecoveryKey(typed);

  /** Local mode: this profile lives on this device only (no account, no server, no sync). */
  get local(): boolean {
    return !!this.me?.local;
  }
  /** Local mode: whether the recovery key was shown, so backups can be opened. */
  get recoveryKnown(): boolean {
    return this.account.recoveryKnown;
  }
  newLocalRecoveryKey = async () => this.restartsChecks(await this.account.newLocalRecoveryKey());
  private restartsChecks(key: { recoveryKey: string; save: () => Promise<void> }) {
    return {
      recoveryKey: key.recoveryKey,
      save: async () => {
        await key.save();
        const seen = this.synced.tipsSeen;
        seen.current = madeNew(seen.current, Date.now());
      },
    };
  }
  /**
   * The recovery key Start syncing made for the new account (Account.unsavedKey), to be shown
   * once at the end of the move; null once saved, after "Later" or a reload.
   */
  get unsavedRecoveryKey(): string | null {
    return this.account.unsavedKey;
  }
  /** This account's recovery key isn't saved yet: Settings asks until it is. */
  get recoveryUnsaved(): boolean {
    return this.account.recoveryUnsaved;
  }
  /** The key shown at the end of Start syncing was saved and typed in again. */
  savedRecoveryKey() {
    this.account.savedRecoveryKey();
    this.synced.tipsSeen.current = madeNew(this.synced.tipsSeen.current, Date.now());
  }
  /** "Later" on the key shown at the end of Start syncing. */
  laterRecoveryKey() {
    this.account.laterRecoveryKey();
  }
  /** Settings, while the recovery key isn't saved: a new one, asking for nothing. */
  newUnsavedRecoveryKey = async () =>
    this.restartsChecks(await this.account.newUnsavedRecoveryKey());
  /** Local mode: this device's vault can't open the kept key (moved): the recovery key does. */
  get localMoved(): boolean {
    return this.account.localMoved;
  }

  /** Back to the start screen from the login. */
  toStart() {
    this.message = null;
    this.loggedOut = this.changeLost = false;
    this.screen = 'start';
  }

  // Local mode and moving (./app/local-mode.svelte.ts)

  /** Get started (the start screen): local mode's first start. */
  getStarted(): Promise<void> {
    return this.localMode.getStarted();
  }
  /** Local mode's first start from a backup. */
  restoreLocal(file: Blob, head: BackupHead, recoveryKey: string): Promise<void> {
    return this.localMode.restoreLocal(file, head, recoveryKey);
  }
  /** Local mode's Start syncing: its data moves into the account signed in to next. */
  startSyncing(): Promise<void> {
    return this.localMode.startSyncing();
  }
  /** Gives up moving into an account: back to the local profile. */
  cancelMove(): Promise<void> {
    return this.localMode.cancelMove();
  }
  /** Asked about local tasks (localTasks): Add them to the account. */
  addLocalTasks(recoveryKey?: string): Promise<Restored | null> {
    return this.localMode.addLocalTasks(recoveryKey);
  }
  /** Asked about local tasks: Keep using this device only (the account is logged out of). */
  keepLocalTasks(): Promise<void> {
    return this.localMode.keepLocalTasks();
  }
  /** Asked about local tasks: Delete them from this device. */
  deleteLocalTasks(): Promise<void> {
    return this.localMode.deleteLocalTasks();
  }
  /** Asked about local tasks: their backup to download before deleting, if it opens for the user. */
  localTasksBackup(): Promise<Blob | null> {
    return this.localMode.localTasksBackup();
  }
  /** What makes a backup here (backup.ts); null while locked. */
  backupSource(files?: boolean): Promise<BackupSource | null> {
    return this.localMode.backupSource(files);
  }
  /** First-time setup from a backup (the recovery key screen). */
  restoreNew(file: Blob, head: BackupHead, recoveryKey: string): Promise<Restored | null> {
    return this.localMode.restoreNew(file, head, recoveryKey);
  }
  /**
   * Start syncing's backup moving into the new account (the recovery key screen) with the local
   * profile's keys kept here; 'ask' when they can't be had: then the recovery key (restoreNew).
   */
  moveIn(file: Blob): Promise<Restored | null | 'ask'> {
    return this.localMode.moveIn(file);
  }
  /** Restores a backup into this account's data (Settings), merged. */
  restoreInto(file: Blob, head: BackupHead, recoveryKey: string): Promise<Restored> {
    return this.localMode.restoreInto(file, head, recoveryKey);
  }

  get invitations(): Invitation[] {
    return this.sharing.invitations;
  }
  get spaces(): SpaceInfo[] {
    return this.sharing.spaces;
  }
  get members() {
    return this.sharing.members;
  }
  membersOf = (listId: string): Member[] =>
    this.guest
      ? listId === this.guest.listId
        ? [...this.guest.people.keys()].map((id) => ({ id, email: null }))
        : []
      : this.sharing.membersOf(listId);
  /**
   * Who a task is assigned to, if that's a member of its list. Tasks moved out of a shared list
   * before moves dropped assignees (tgNZbCa8) may still name someone who isn't.
   */
  assigneeOf = (t: { listId: string; assignee: string | null }) =>
    t.assignee ? this.membersOf(t.listId).find((u) => u.id === t.assignee) : undefined;
  /** Whether a user is in a list (shared with them) */
  isMember = (listId: string, userId: string) =>
    this.membersOf(listId).some((u) => u.id === userId);
  /** Who joined or left lists this user owns, not told yet */
  get memberNews() {
    return this.sharing.memberNews;
  }
  takeMemberNews = () => {
    const news = this.sharing.memberNews;
    if (news.length) this.sharing.memberNews = [];
    return news;
  };
  acceptInvitation = (share: IncomingShare, verified: boolean) =>
    this.sharing.accept(share, verified);
  declineInvitation = (share: IncomingShare) => this.sharing.decline(share);
  /** Share requests (servers without user discovery): waiting for an answer, or accepted */
  get shareRequests(): ShareRequest[] {
    return this.sharing.requests;
  }
  acceptShareRequest = (request: ShareRequest, trusted?: string) =>
    this.sharing.acceptRequest(request, trusted);
  declineShareRequest = (request: ShareRequest) => this.sharing.declineRequest(request);

  get profileSpace() {
    return this.profiles.space;
  }
  /** The user's own space: how others' check-ins and the user's own tell apart; null before the engine */
  get personalSpace() {
    return this.engine?.personalSpace ?? null;
  }
  get people() {
    return this.profiles.people;
  }
  set people(value: Pick<View, 'profiles' | 'profileSpaces'>) {
    this.profiles.people = value;
  }
  profileOf = (userId: string | null | undefined): Profile | undefined => {
    if (!this.guest) return this.profiles.of(userId);
    const p = userId ? this.guest.people.get(userId) : undefined;
    return p ? ({ name: p.name, initials: p.initials, color: p.color } as Profile) : undefined;
  };
  /** Who a list's read-only link names (Sharing.linkPeople) */
  linkPeople = (listId: string) => this.sharing.linkPeople(listId);
  /** A person's name; someone who deleted their account is "Deleted user" (task eZ25CUm9). */
  nameOf = (userId: string | null | undefined, email: string | null | undefined): string =>
    this.guest
      ? ((userId && this.guest.people.get(userId)?.name) ?? m.shared_view_someone())
      : userId && this.sharing.deletedUsers.has(userId)
        ? m.user_deleted()
        : this.profiles.nameOf(userId, email);

  /** Synced preferences (counts, swipes, Completed open), each with a `.current` */
  get synced() {
    return this.prefs;
  }
  /** Settings synced across the user's devices (MainApp reads them from the settings record). */
  get settings() {
    return this.prefs.values;
  }
  tagColor = (tag: string) => this.prefs.tagColor(tag);
  tagColorPicked = (tag: string) => this.prefs.tagColorPicked(tag);
  setTagColor = (tag: string, color: string | null) => this.prefs.setTagColor(tag, color);
  get tagColors() {
    return this.prefs.pickedColors;
  }
  setTagColors = (colors: Record<string, string>) => this.prefs.setTagColors(colors);
  updateSettings = (changes: {
    accent?: string | null;
    tagColors?: Record<string, string>;
    timeFormat?: TimeFormat;
    dateFormat?: DateFormat;
    weekStart?: WeekStart;
  }) => this.prefs.update(changes);

  /** A task to show, e.g. one just created from shared content. */
  get focus() {
    return this.launch.focus;
  }
  set focus(value: Focus | null) {
    this.launch.focus = value;
  }
  focusTask = (id: string) => this.launch.focusTask(id);
  /** A view a reminder email's link asked for */
  get nativeView() {
    return this.launch.view;
  }
  set nativeView(value: string | null) {
    this.launch.view = value;
  }
  inboxId = () => this.launch.inboxId();
  /** Call after every local change: syncs shortly after the edits stop. */
  changed() {
    if (this.demo) return;
    this.triggers.changed();
    this.loop.snapshotSoon();
  }

  // Starting (./app/boot.svelte.ts)

  /** Starts the app: the launch link, the user, the local data, unlocking. */
  boot(): Promise<void> {
    return this.booting.boot();
  }
  /** The records read early from this database, once; null when they have to be read again. */
  takeEarly(db: EnsydoDb): Promise<EarlyRead | null> | null {
    return this.booting.takeEarly(db);
  }
  /** Shows why a login didn't work on the login screen. */
  loginFailed(error: string): void {
    this.booting.loginFailed(error);
  }

  // Running (./app/sync-loop.svelte.ts)

  /** Opens the app; with a null master key it starts locked (offline start). */
  async start(
    masterKey: Uint8Array | null,
    opts: { bind?: boolean; fresh?: boolean } = {},
  ): Promise<void> {
    this.starting = true;
    try {
      await this.loop.start(masterKey, opts).catch(async (err: unknown) => {
        if (!masterKey || !(err instanceof LocalDecryptionError) || !(await this.startAfresh()))
          throw err;
        await this.loop.start(masterKey, { ...opts, bind: true });
      });
    } finally {
      this.starting = false;
    }
    void this.joinNow();
  }
  /**
   * After a start that couldn't open this device's data: when it's what an earlier login left
   * behind (app/leftover.ts), it goes and the server's copy comes anew. Only with the server
   * there and this user signed in, and after asking when changes may be lost with it.
   */
  private async startAfresh(): Promise<boolean> {
    const { db, me } = this;
    if (!db || !me || this.local || this.demo) return false;
    // (Not loaded: the start's own error is the one to show.)
    const leftover = await import('./app/leftover').catch(() => null);
    if (!leftover) return false;
    try {
      const gone = await leftover.dropLeftover(db, me.id, {
        // An offline-first start's session is checked now, while the copy it's checked with is
        // here: the first sync would find none in the new database, and start over at the unlock.
        who: async () =>
          this.booting.unchecked ? ((await this.booting.checkSession()) ? me : null) : api.getMe(),
        ask: () => new Promise<boolean>((ok) => (this.pendingAfresh = ok)),
        before: async () => {
          this.stop();
          await this.stopBackground();
          this.booting.dropEarly();
        },
      });
      if (!gone) return false;
      this.booting.openDb(me);
    } finally {
      this.letBackground();
    }
    await this.account.loadKeys();
    return true;
  }
  /** Asked before unreadable data that may hold unsynced changes goes (AfreshDialog) */
  pendingAfresh = $state.raw<((yes: boolean) => void) | null>(null);
  answerAfresh(yes: boolean) {
    const answer = this.pendingAfresh;
    this.pendingAfresh = null;
    answer?.(yes);
  }

  /** Lets the extension's background page run again (stopBackground) */
  private goOn: (() => void) | null = null;
  /** Ends the extension's background run and keeps others off until `letBackground`. */
  private async stopBackground() {
    if (!isExtension || this.goOn) return;
    const { stopBackground } = await import('./native/background-lock');
    this.goOn = await stopBackground();
  }
  /** The popup's queue, before a sign-out; one that hangs doesn't keep the user from leaving. */
  private async applyLeftQueue() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<void>((done) => (timer = setTimeout(done, 5_000)));
    await Promise.race([this.applyNativeQueue(), late]);
    clearTimeout(timer);
  }
  private letBackground() {
    this.goOn?.();
    this.goOn = null;
  }

  /** True when this sync got through (`sync` may be another one's by then) */
  /** This device's calendar event reminders changed (Rv6Ratd8): tab, snapshot and server take them */
  eventRemindersChanged(events: readonly EventReminder[]): void {
    this.loop.eventRemindersChanged(events);
  }
  syncNow(): Promise<boolean> {
    return this.loop.syncNow();
  }
  /** The user as the server has it now (the plan may have changed); the known one offline. */
  refreshMe(): Promise<AppMe | null> {
    return this.loop.refreshMe();
  }
  /** The Android app's snapshot (or the tab's reminders), shortly after local changes. */
  snapshotSoon(): void {
    this.loop.snapshotSoon();
  }
  /** What was done outside the app (reminder buttons, widget, quick add): applied now. */
  applyNativeQueue(): Promise<void> {
    return this.loop.applyNativeQueue();
  }
  private stop(): void {
    this.loop.stop();
  }

  /** Keeps (or with null forgets) an invitation link's token for the login screen. */
  keepJoinToken(token: string | null) {
    this.joinToken = token;
    if (token) localStorage.setItem(JOIN_KEY, token);
    else localStorage.removeItem(JOIN_KEY);
  }

  /**
   * Number of local changes that haven't reached the server yet, deletions for good and list
   * deletions waiting to go out included (core `unsyncedChanges`). Activity history waiting on the
   * device and this device's entry on the list of devices (registerDevice) aren't counted: neither
   * is something the user would miss as a change.
   */
  async unsynced(): Promise<number> {
    if (!this.db) return 0;
    return unsyncedChanges(this.storage);
  }

  /**
   * Logs out and deletes everything stored on this device. Tries to sync first; if changes
   * would still be lost and `force` isn't set, asks first (LogoutDialog) and returns false.
   * Then the page starts over (restart), unless `startOver` is false (going back to local mode).
   * Local mode keeps its data (leaveLocal); its Delete everything is `deleteLocal`.
   */
  logout(force = false, startOver = true): Promise<boolean> {
    return this.local ? this.leaveLocal() : this.end(force, startOver);
  }

  /** Local mode's Delete everything: asks first (LogoutDialog) unless `force`. */
  deleteLocal(force = false): Promise<boolean> {
    return this.end(force);
  }

  /**
   * Back to the start screen from a local profile made a moment ago for the sync flow (the start
   * screen's Sync my devices, then Back on step 1): it goes, empty as it is, without a reload.
   */
  async backToStart(): Promise<void> {
    if (!this.local) return;
    this.stop();
    await this.forget(true);
  }

  /** The start screen's Get started continues the local profile logged out of (leftLocal). */
  get hasLeftLocal(): boolean {
    return !!leftLocal();
  }

  /**
   * Local mode's Log out: the profile closes and its data and keys stay on this device; the start screen's Continue opens it again. Not a lock: in a browser the
   * key sits beside the data, so anyone using it can continue.
   */
  private async leaveLocal(): Promise<boolean> {
    this.leaving = true;
    try {
      // Edits still in the queue are stored with the profile (9iibZyYQ).
      await storePending();
      // So is what the popup queued: it goes with the snapshot (forget).
      await this.stopBackground();
      await this.applyLeftQueue();
      // After both: their history is stored too.
      await this.engine?.flushHistory();
      await this.loop.running?.catch(() => {});
      const me = this.me!;
      this.stop();
      keepLeftLocal(me);
      await this.forget(true, null, true);
      return true;
    } finally {
      this.letBackground();
      this.leaving = false;
    }
  }

  /** What closed tabs had kept when a logout counted: more by the time it deletes came too late */
  private keptCounted = Infinity;

  private async end(force: boolean, startOver = true): Promise<boolean> {
    // A 401 meanwhile (the session ended already) leaves starting over to this, once the
    // data here is gone: the reload would cut the deleting short.
    this.leaving = true;
    /** Lets every tab's changes be stored again, while they wait */
    let open: (() => void) | null | undefined;
    /** Nothing can be changed in this tab while they do */
    const held = (on: boolean) => (document.body.inert = on);
    try {
      let changes = 0;
      // Loaded here, not with the start, and before anything waits for this tab. Not to be had: it
      // can't say that nothing is half-written, so it asks.
      const halfWritten = force
        ? null
        : await import('./half-written').then(
            (m) => m.halfWritten,
            () => () => true,
          );
      // Twice more while something came in behind the last sync: a change made meanwhile, or what
      // the app writes by itself after one.
      for (let again = 2; ; again--) {
        // Edits still in the queue are stored first, so the last sync takes them and the count of
        // changes not synced yet has them (9iibZyYQ).
        await storePending();
        // The extension's background page too: it doesn't open the database again once that's
        // deleted. What it hadn't applied yet of what the popup queued is applied here instead, so
        // the sync and the count below have it. (Before the changes wait: it's one of them.)
        await this.stopBackground();
        await this.applyLeftQueue();
        // After both, so the last sync takes their history along.
        await this.engine?.flushHistory();
        // So is what a tab closed since hadn't stored yet: the next start would have (kept-edits).
        if (this.engine && this.db)
          await keptEdits
            .restore(this.db.name, this.engine, keptDrafts.savedIn(this.db))
            .catch((err: unknown) => reportError('kept edits', err));
        // A sync still going (the start's) may write after this one's push, in its housekeeping:
        // this one starts once it's over.
        await this.loop.running?.catch(() => {});
        // Before the sync: one the server refuses (the session ended) stops the engine.
        if (this.engine && !this.local)
          await keepMovedIds(this.engine, this.me!.id).catch((err: unknown) =>
            reportError('keep moved ids', err),
          );
        if (this.engine) await this.syncNow();
        // From here on every tab's changes wait (write-gate.ts): none may be stored after the
        // count and then be deleted with the rest. What was typed during the sync goes in first.
        held(true);
        await storePending();
        await this.engine?.flushHistory().catch(() => false);
        open = this.db && (await closeWrites(this.db));
        // Local mode: everything is only here, so it always asks (LogoutDialog says so).
        // Files that aren't up yet are lost with it as well (waiting.ts). A write that hangs
        // isn't counted, so it asks too.
        changes = this.local ? 1 : await this.unsynced();
        const files = this.local ? 0 : await countWaiting(this.db);
        // So does what the popup queued and couldn't be applied yet.
        // (Unreadable: something may be in it, so it asks; `force` still gets through.)
        const queued = await native.queue().then(
          (entries) => entries.length,
          () => 1,
        );
        this.keptCounted = this.db ? keptEdits.left(this.db.name) : 0;
        if (!this.local) changes += this.keptCounted;
        const unsynced = changes + queued + files || (this.db && !open ? 1 : 0);
        // Never synced, so no other try takes it along: only asking helps (half-written.ts).
        const unfinished = !this.local && !!(await halfWritten?.(this.db, this.engine));
        if ((unsynced === 0 && !unfinished) || force) break;
        open?.();
        open = null;
        held(false);
        if (again && (changes || queued) && !this.local && this.sync === 'synced') continue;
        this.logoutUnfinished = unfinished;
        this.logoutPending = unsynced;
        return false;
      }
      this.logoutPending = null;
      const local = this.local;
      const email = this.me?.email;
      if (!local && changes > 0) moveRecordsLeft(this.me!.id);
      this.stop();
      try {
        // Also deletes the session's local key, so this device's sealed master key is useless.
        if (!this.local) await api.logout();
      } catch {
        // Offline: the local data is deleted anyway; the server session expires on its own.
      }
      // Before the login screen shows (forget() switches to it): it reads both when it opens.
      if (!local) {
        if (email) localStorage.setItem(LAST_EMAIL_KEY, email);
        this.loggedOut = true;
      }
      await this.forget(local, !local && startOver ? 'logged-out' : null);
      return true;
    } finally {
      open?.();
      held(false);
      this.keptCounted = Infinity;
      this.letBackground();
      this.leaving = false;
    }
  }

  /**
   * Deletes the account (Settings › Sign-in & unlock, task eZ25CUm9) after checking `secret`: a
   * password account's password (the server checks it), else the passphrase or the recovery key
   * (checked here against the key blob). `lists`: who takes over each shared list this user owns
   * (null: delete it for everyone). Then everything on this device goes, as on logout. Throws
   * WrongPassphraseError and ReauthCancelled; returns the server's refusal, or null once deleted.
   */
  async deleteAccount(
    secret: string,
    lists: { list: string; to: string | null }[],
  ): Promise<api.DeleteAccountError | null> {
    const proof = await this.account.deletionProof(secret);
    // As in logout: a sync's 401 once the account is gone doesn't start the page over before this.
    this.leaving = true;
    try {
      const email = this.me?.email;
      // An account without a password proves itself with a fresh sign-in instead (reauth.svelte.ts).
      const res = await withReauth(() => api.deleteAccount({ ...proof, lists }));
      if (typeof res === 'string') return res;
      this.stop();
      localStorage.removeItem(LAST_EMAIL_KEY);
      if (email) api.forgetLoginDevice(email);
      this.accountDeleted = true;
      await this.forget(false, 'deleted');
      return null;
    } finally {
      this.letBackground();
      this.leaving = false;
    }
  }

  /** Just deleted the account: the login screen says so. */
  accountDeleted = $state(false);
  /** Just logged out: the login screen says so (and what happened to the data here). */
  loggedOut = $state(false);
  /** A change was refused as this page or another tab logged out: the login screen says so */
  changeLost = $state(false);

  /** The last account's email, for the login form (not after deleting the account). */
  get lastEmail(): string | null {
    return localStorage.getItem(LAST_EMAIL_KEY);
  }

  /**
   * After a logout or deletion: everything this device kept of the account goes. Then the page
   * starts over for `restart`, else the start or login screen shows. `keep`: local mode's Log
   * out, the database is only closed.
   */
  private async forget(local: boolean, restart: Ended | null = null, keep = false) {
    await this.stopBackground();
    try {
      await this.forgetAll(local, restart, keep);
    } finally {
      // From here on it finds nobody logged in.
      this.letBackground();
    }
  }
  private async forgetAll(local: boolean, restart: Ended | null, keep: boolean) {
    this.booting.dropEarly();
    if (this.db) {
      if (keep) this.db.close({ disableAutoOpen: true });
      else {
        await dropDb(this.db);
        // A tab closed after the count, with a change that waited for this: it says so.
        if (!local && keptEdits.left(this.db.name) > this.keptCounted) noteRefused();
        keptEdits.forget(this.db.name);
        forgetKept();
        // Search by meaning's index of it (lib/meaning/db.ts)
        await Dexie.delete(`${this.db.name}-meaning`).catch(() => {});
        // Ask's key and what it sent (lib/ai/store.ts)
        await Dexie.delete(`${this.db.name}-ai`).catch(() => {});
        // …its model, and where Ask may send without asking (lib/ai/setting.ts): the next person
        // is asked. Set empty, not removed: for a missing item a PersistedState already loaded
        // answers with what it held when the page started.
        localStorage.setItem('ensydo:ai-model', 'null');
        localStorage.setItem('ensydo:ai-consent', '{}');
        // Usage statistics' yes or no and the device's ID (usage-stats.ts): the next person is asked
        for (const key of ['ensydo:usage-share', 'ensydo:usage-device', 'ensydo:usage-days'])
          localStorage.removeItem(key);
        // When it last synced, what it was told of activity and the like, kept by its ID
        if (this.me) forgetAccountNotes(this.me.id);
        // The synced settings' copies: the next account would take them over as its own
        this.prefs.forget();
      }
    }
    keepMe(null);
    // The next login starts over (also without a reload: back to local mode).
    this.syncedOnce = false;
    this.firstSync = false;
    this.pulled = 0;
    this.loop.reset();
    this.sharing.reset();
    this.profiles.reset();
    forgetAgentNames();
    // The views and addresses it was at name its tags. Local mode's Log out keeps
    // them with its data.
    if (!keep) await forgetPlaces();
    // Feedback threads and the errors kept for them belong to whoever was here (local mode's Log
    // out keeps them with its data).
    if (!keep) {
      sendFeedback.forget();
      forgetRecentErrors();
    }
    if (isBundled) {
      await saveToken(null);
      await native.loggedOut().catch(() => {});
    }
    this.db = null;
    this.me = null;
    stopTelemetry();
    this.message = null;
    this.account.reset();
    if (restart) this.restart(restart);
    else {
      this.screen = local ? 'start' : 'login';
      // No reload: the address SvelteKit holds moves too, once the app's views are gone (they
      // would follow it), or the next Get started here opens the tag again.
      await tick();
      if (!keep) await forgetAddress();
    }
  }

  /**
   * Starts the page over once a session ended (logout, deletion, a 401), so nothing the last one
   * set up carries into the next login in this tab or app: its push
   * subscription, device entry and wake registration were made once per page, and profiles and
   * sharing kept the last user's. The login screen's note goes along (ENDED_KEY).
   */
  private restart(why: Ended) {
    sessionStorage.setItem(ENDED_KEY, why);
    this.screen = 'loading';
    void reloadPage();
  }
}

export const app = new App();
export { WrongPassphraseError, WrongRecoveryKeyError };
