import { readHot, sodium, type LocalRecord, type Me, type SyncEngine } from '@ensydo/kernel';
import Dexie from 'dexie';
import * as api from '../api';
import type { AppMe } from '../app.svelte';
import { keepHandoff, keptHandoff, parseHandoff, type HandoffRequest } from '../app-handoff';
import { persistStorage } from '../attachments';
import { feedback } from '../feedback.svelte';
import { isBound, unbindDevice, unlockFromSession, unlockOnDevice } from '../device';
import { keptLink, type LinkRequest } from '../device-link';
import { m } from '../i18n';
import { sameServer, type JoinAsk } from '../join-link';
import { isMotionStage } from '../motion-lab/stage-env';
import { native } from '../native/bridge';
import {
  isBundled,
  isExtension,
  isNative,
  reloadPage,
  restoreServerUrl,
  serverUrl,
  setServerUrl,
  token,
} from '../native/platform';
import { loadToken } from '../native/vault';
import { dbName, DexieStorage, startCutoff, EnsydoDb } from '../storage';
import { syncTelemetry } from '../telemetry';
import type { Account, Screen } from './account.svelte';
import type { PlayReferrer } from '../play-invite';
import type { Launch } from './launch.svelte';
import { routeLaunch } from './launch-route';
import { LOCAL_FILES } from './local-mode.svelte';
import { keepMe, knownMe } from './records';

/** Someone used an account in this browser: after a logout it opens the login, not the start screen. */
const ACCOUNT_KEY = 'ensydo:account';
/** Why the page started over (App.restart), for the login screen after it: this tab only */
export const ENDED_KEY = 'ensydo:session-ended';
export type Ended = 'logged-out' | 'deleted' | 'expired';
/**
 * How long the start waits for the server to say who is logged in, when this device knows the
 * user: after that it goes on as offline with the local data, and the next sync catches up (or
 * logs out, if the session ended meanwhile).
 */
const LOGIN_WAIT_MS = 4000;
/** The Play referrer's invitation handle that was claimed already (or no longer worked) */
const CLAIMED_KEY = 'ensydo:play-claimed';
/**
 * How long the first start waits for Play's referrer, and for the server's answer to its handle (a
 * later answer still opens the invitation: firstStart's `late`)
 */
const PLAY_WAIT_MS = 4000;

/** What Boot needs from the app. */
export interface BootHost {
  me: AppMe | null;
  db: EnsydoDb | null;
  engine: SyncEngine | null;
  readonly storage: DexieStorage;
  screen: Screen;
  message: string | null;
  bootStep: string;
  demo: boolean;
  loggedOut: boolean;
  accountDeleted: boolean;
  readonly joinToken: string | null;
  /** Installed from a signed-in browser's Play link: Log in offers Continue with the browser first */
  fromBrowser: boolean;
  readonly moving: boolean;
  pendingLink: LinkRequest | null;
  pendingHandoff: HandoffRequest | null;
  resetLink: { token: string; email: string } | null;
  keepJoinToken(token: string | null): void;
  /** Local mode opened with an invitation: its account at once, once the profile is open */
  joinLocal(): void;
  readonly pendingJoin: JoinAsk | null;
  askJoin(join: JoinAsk): void;
  readonly currentServer: string;
  openedLink(url: string): boolean;
  refreshMe(): Promise<AppMe | null>;
  start(masterKey: Uint8Array | null, opts?: { bind?: boolean }): Promise<void>;
}

/** What Boot uses of the app's other parts */
export interface BootParts {
  account: Account;
  launch: Launch;
  /** Ends the running start (SyncLoop.stop) */
  stop: () => void;
}

/**
 * Starting the app: the launch link, who the user is (the device's copy first: the app always
 * starts offline, docs/architecture.md), the local database and reading it early, unlocking, and
 * the server's check of an offline-first start before its first sync (checkSession).
 */
export class Boot {
  /** The last user's local data, read while the login is checked (only shown once unlocked). */
  private early: {
    db: EnsydoDb;
    records: Promise<LocalRecord[] | null> | null;
    stop: () => void;
  } | null = null;
  /** This page is the start over after a 401 (restart): another 401 before a sync doesn't reload */
  restartedExpired = false;
  /** Started offline-first: the server hasn't confirmed the user and session yet (checkSession) */
  unchecked = false;
  /** The user whose database startOnDevice opened without starting (openDb keeps it) */
  private triedOnDevice: string | null = null;
  /** The last user's master key from the device, opened early (readEarly) for startOnDevice */
  private earlyUnlock: { userId: string; mk: Promise<Uint8Array | undefined> } | null = null;

  private readonly account: Account;
  private readonly launch: Launch;
  private readonly stop: () => void;

  constructor(
    private readonly app: BootHost,
    parts: BootParts,
  ) {
    this.account = parts.account;
    this.launch = parts.launch;
    this.stop = parts.stop;
  }

  /**
   * What a known user's start needs, begun as soon as the app's code runs: libsodium (~0.1 s to
   * load, else only after /me answered), and in the Android app the token from the Keystore, the
   * server's answers and the local data, while the native parts start before `boot` (native/index).
   * The web's app.html asks the server itself; `boot` reads the local data there.
   */
  prepare() {
    if (isMotionStage()) return;
    const known = knownMe();
    if (!known) return;
    void sodium();
    if (!isNative || known.local) return;
    this.readEarly();
    void loadToken()
      .then(() => api.askEarly())
      .catch(() => {}); // boot loads it again and says why it failed
  }

  async boot() {
    performance.mark('ensydo:boot');
    if (isMotionStage()) {
      const { bootStage } = await import('../motion-lab/stage');
      return bootStage(this.app);
    }
    // Started over after a session ended (restart): the login screen says why.
    const ended = sessionStorage.getItem(ENDED_KEY) as Ended | null;
    if (ended) {
      sessionStorage.removeItem(ENDED_KEY);
      this.app.loggedOut = ended === 'logged-out';
      this.app.accountDeleted = ended === 'deleted';
      this.restartedExpired = ended === 'expired';
      if (ended === 'expired') this.app.message = m.session_expired();
    }
    const route = routeLaunch(location.href, { bundled: isBundled, extension: isExtension });
    // Out of the address bar and the history (an email still has its link).
    if (route.address !== null) history.replaceState(null, '', route.address);
    if (route.link !== null) this.app.openedLink(route.link);
    else this.app.pendingLink ??= keptLink();
    if (route.handoff !== null) {
      const req = parseHandoff(route.handoff);
      if (req) keepHandoff(req);
      this.app.pendingHandoff = req;
    } else this.app.pendingHandoff ??= keptHandoff();
    // In local mode it would move the tasks here: asked about first (below).
    if (route.join && !knownMe()?.local) this.app.keepJoinToken(route.join);
    if (route.reset) {
      this.app.resetLink = route.reset;
      this.app.screen = 'login';
      return;
    }
    // Opened from a reminder notification.
    if (route.task) this.launch.pendingFocus = route.task;
    // Opened from a reminder email: the server only knows the reminder's token.
    if (route.reminder) this.launch.pendingReminder = route.reminder;
    const loginError = route.loginError;
    if (loginError) this.loginFailed(loginError);
    try {
      let me: Me | null;
      let offline = false;
      const known = knownMe();
      // A link's campaign for the sign-up (Aq2zw1u5); loaded only when there is one.
      if (!known && location.search.includes('ref='))
        void import('../signup-ref').then((r) => r.keepSignupRef(location.href));
      // Local mode: nothing to ask a server. An invitation's link opens the account it's for.
      if (known?.local) {
        const invited = route.join;
        if (invited)
          this.app.askJoin({
            server: location.origin,
            yes: () => {
              this.app.keepJoinToken(invited);
              this.app.joinLocal();
            },
          });
        return await this.bootLocal(known);
      }
      // In the app, the token is opened from the Keystore first (native/vault.ts).
      await loadToken();
      performance.mark('ensydo:token');
      // The app without a token has no login (and maybe no server) yet. Someone who was logged
      // in here (moved to a new phone: its token doesn't open there) signs in again, and one
      // opened with an invitation (openedJoin) signs up with it.
      if (isBundled && !token()) {
        if (!isExtension && !known && !this.app.joinToken && !this.app.pendingJoin && !ended)
          await this.fromPlay();
        this.app.screen =
          isExtension || known || this.app.joinToken || this.app.fromBrowser || ended
            ? 'login'
            : 'start';
        return;
      }
      if (!this.early) this.readEarly();
      // The app always works offline: a known user whose device keeps its copy
      // of the session key opens without waiting for the server, which is asked before the first
      // sync (checkSession).
      if (known && (await this.startOnDevice(known))) return;
      // A known user on a bound device needs the session's key next: ask for both at once.
      const sessionKey = knownMe() ? api.account.getSessionKey() : undefined;
      sessionKey?.catch(() => {}); // unused when logged out or offline
      try {
        this.app.bootStep = m.boot_login();
        const asked = api.getMe();
        asked.catch(() => {}); // given up on below
        me = knownMe()
          ? await Promise.race([
              asked,
              new Promise<never>((_, reject) =>
                setTimeout(
                  () => reject(new api.NetworkError('no answer to the login check')),
                  LOGIN_WAIT_MS,
                ),
              ),
            ])
          : await asked;
        performance.mark('ensydo:me');
        keepMe(me);
        if (me) {
          localStorage.setItem(ACCOUNT_KEY, '1');
          // Signed in: an invitation link is of no more use here.
          this.app.keepJoinToken(null);
          this.app.loggedOut = false;
        }
      } catch (err) {
        if (!(err instanceof api.NetworkError)) throw err;
        // Offline: continue with the last known user and local data.
        offline = true;
        me = knownMe();
        if (!me && isExtension) throw new Error(m.boot_offline_nodata(), { cause: err });
      }
      if (!me) {
        // Someone who was logged in here (the session ended), or a login that failed: the login.
        // Anyone else starts at the start screen, with or without an account. So does everyone
        // on a web page with no Ensydo server behind it (a static host): there is nothing to log in to.
        const nowhere = !isBundled && !isExtension && api.serverMissing();
        this.app.screen = nowhere
          ? 'start'
          : known ||
              ended ||
              loginError ||
              isExtension ||
              this.app.moving ||
              this.app.joinToken ||
              this.app.pendingHandoff ||
              localStorage.getItem(ACCOUNT_KEY)
            ? 'login'
            : 'start';
        return;
      }
      this.app.me = me;
      syncTelemetry(me);
      this.openDb(me);
      this.app.bootStep = m.boot_opening();

      // Bound to this session: unlock without asking. Offline, open the local data locked and
      // unlock once the server is reachable again.
      if (await isBound(this.app.storage)) {
        if (offline) return await this.app.start(null);
        try {
          this.app.bootStep = m.boot_unlocking();
          const mk = await unlockFromSession(this.app.storage, me.id, sessionKey);
          performance.mark('ensydo:unlocked');
          if (mk) return await this.app.start(mk);
        } catch (err) {
          if (!(err instanceof api.NetworkError)) throw err;
          return await this.app.start(null);
        }
      }

      this.app.bootStep = m.boot_keys();
      await this.account.loadKeys(offline);
      await this.account.bootUnlock();
    } catch (err) {
      this.app.message = err instanceof Error ? err.message : String(err);
      this.app.screen = 'error';
    }
  }

  /**
   * The app's first start after Google Play installed it from one of our links (vRcXnnYn,
   * lib/play-invite.ts). Loaded only here: a browser never runs it.
   */
  private async fromPlay() {
    const { firstStart } = await import('../play-first-start');
    const join = (got: { join: string; server: string }) => {
      setServerUrl(got.server);
      this.app.keepJoinToken(got.join);
    };
    const claimed = {
      get: () => localStorage.getItem(CLAIMED_KEY),
      set: (handle: string) => localStorage.setItem(CLAIMED_KEY, handle),
    };
    // Any page can link to Play with a referrer of its own: another server than the app's is asked
    // about before it's used or even called.
    const got = await firstStart({
      ours: (server) => sameServer(server, this.app.currentServer),
      referrer: () => native.installReferrer(),
      // The claim goes to the referrer's server; nothing claimed, the app's own server stays.
      claim: async (server, handle) => {
        const was = serverUrl();
        setServerUrl(server);
        this.app.bootStep = m.boot_invitation();
        const token = await api.claimJoinHandle(handle).catch(() => undefined);
        if (!token) restoreServerUrl(was);
        if (token === undefined) throw new Error('no answer');
        return token;
      },
      claimed,
      waitMs: PLAY_WAIT_MS,
      // Answered after the start screen came up: the invitation still opens.
      late: (late) => {
        if (this.app.me || token()) return;
        join(late);
        if (this.app.screen === 'start') this.app.screen = 'login';
      },
    });
    if (!got) return;
    if ('ask' in got) {
      // An invitation opened meanwhile goes first; the next start asks about this one.
      if (this.app.pendingJoin || this.app.joinToken) return;
      const { ask } = got;
      this.app.askJoin({
        server: ask.server,
        login: ask.kind === 'browser',
        yes: () => void this.playJoin(ask, claimed.set),
        no: got.declined,
      });
      return;
    }
    if ('browser' in got) {
      // Every first start from that link, until the app is signed in: it's the browser's server.
      setServerUrl(got.browser);
      this.app.fromBrowser = true;
      return;
    }
    join(got);
  }

  /** A yes to the Play link's server (fromPlay): the login there, with the invitation if it had one. */
  private async playJoin(ref: PlayReferrer, claimed: (handle: string) => void) {
    const was = serverUrl();
    setServerUrl(ref.server);
    if (ref.kind === 'browser') {
      this.app.fromBrowser = true;
      this.app.screen = 'login';
      return;
    }
    this.app.bootStep = m.boot_invitation();
    this.app.screen = 'loading';
    const token = await api.claimJoinHandle(ref.handle).catch(() => undefined);
    if (token !== undefined) claimed(ref.handle);
    if (token) {
      this.app.keepJoinToken(token);
      this.app.screen = 'login';
      return;
    }
    restoreServerUrl(was);
    this.app.screen = 'start';
    // Used up, or no answer: the next start asks again then.
    feedback.note(token === null ? m.join_expired_title() : m.settings_offline());
  }

  /**
   * Local mode's start: the profile's data with the master key kept next to it. A profile from
   * the time of the lock asks for its passphrase this once; one whose key
   * this device's vault can't open (moved from another phone) asks for its recovery key once.
   */
  async bootLocal(me: AppMe) {
    this.app.me = { ...me, files: LOCAL_FILES };
    this.openDb(me);
    this.app.bootStep = m.boot_keys();
    const masterKey = await this.account.loadLocalKeys();
    if (masterKey) await this.app.start(masterKey);
    else this.app.screen = this.account.localMoved ? 'recover' : 'unlock';
  }

  /**
   * The offline-first start: the last user's data, unlocked with what the device keeps (core's
   * unlockOnDevice). False when it keeps no copy of the session key (bound before copies were
   * kept, or dropped): then the start asks the server as before.
   */
  private async startOnDevice(me: Me): Promise<boolean> {
    this.openDb(me);
    const early = this.earlyUnlock?.userId === me.id ? this.earlyUnlock.mk : null;
    this.earlyUnlock = null;
    const mk = await (early ?? unlockOnDevice(this.app.storage, me.id));
    if (!mk) {
      this.triedOnDevice = me.id;
      return false;
    }
    performance.mark('ensydo:device');
    this.app.me = me;
    this.unchecked = true;
    syncTelemetry(me);
    performance.mark('ensydo:unlocked');
    await this.app.start(mk);
    return true;
  }

  /**
   * After an offline-first start, before the first sync that reaches the server: is the user still
   * logged in here, in the same session? If not, the device's binding goes and the app starts over
   * (the login, or the unlock). Network failures propagate: the next sync asks again.
   */
  async checkSession(): Promise<boolean> {
    const known = this.app.me!;
    const me = await api.getMe();
    const mk = me?.id === known.id ? await unlockFromSession(this.app.storage, me.id) : undefined;
    if (!me || !mk) {
      keepMe(me);
      await unbindDevice(this.app.storage);
      this.stop();
      void reloadPage();
      return false;
    }
    keepMe(me);
    localStorage.setItem(ACCOUNT_KEY, '1');
    this.app.keepJoinToken(null);
    this.app.me = me;
    syncTelemetry(me);
    performance.mark('ensydo:me');
    this.unchecked = false;
    return true;
  }

  /** Opens the user's local database (the one read early, if it's theirs). */
  openDb(me: AppMe) {
    // Opened already by this start's offline-first try (startOnDevice), which had no copy.
    const tried = this.triedOnDevice === me.id;
    this.triedOnDevice = null;
    if (tried && this.app.db) return;
    const db = this.early?.db.name === dbName(me.id) ? this.early.db : new EnsydoDb(dbName(me.id));
    // Logging in again after the session expired: the previous connection is still open.
    if (this.app.db && this.app.db !== db) this.app.db.close();
    this.app.db = db;
    // Records and attachments live here, so ask the browser not to evict them under disk pressure.
    void persistStorage();
    if (this.early && this.early.db !== this.app.db) {
      this.early.stop();
      this.early.db.close();
      this.early = null;
    }
    this.app.db.on('blocked', () => {
      this.app.bootStep = m.boot_blocked();
    });
    // Another tab logs out (deletes the database) or upgrades it. Dexie's default would close
    // and silently re-open it on the next read, re-creating a logged-out database with this
    // tab's decrypted writes in it. Start over instead: the reload finds the logout or runs
    // the new version.
    db.on('versionchange', () => {
      if (this.app.db === db) this.stop();
      db.close({ disableAutoOpen: true });
      // (Nothing to edit meanwhile: the reload may wait for the connection, reloadPage.)
      this.app.screen = 'loading';
      void reloadPage();
      return false;
    });
  }

  /**
   * Starts reading the last user's local data before the server has said who is logged in, as
   * that's what the first screen shows. Dropped when anything writes to it meanwhile. Opens the
   * master key from the device meanwhile too (startOnDevice): in the Android app those are
   * Keystore calls, which then run while the native parts start (ZZTLDSVA).
   */
  private readEarly() {
    const known = knownMe();
    if (!known) return;
    try {
      const { id } = known;
      const db = new EnsydoDb(dbName(id));
      const mk = unlockOnDevice(new DexieStorage(db), id);
      mk.catch(() => {}); // startOnDevice awaits it and says why it failed
      this.earlyUnlock = { userId: id, mk };
      const changed = (parts: Record<string, unknown>) => {
        if (!Object.keys(parts).some((k) => k.startsWith(`idb://${db.name}/records/`))) return;
        early.records = null;
        early.stop();
      };
      const early = {
        db,
        // Without the cold records and those read after the first screen, as the workspace
        // reads them (lib/workspace/data).
        records: readHot(new DexieStorage(db), startCutoff, true).catch(() => null) as Promise<
          LocalRecord[] | null
        > | null,
        stop: () => Dexie.on('storagemutated').unsubscribe(changed),
      };
      Dexie.on('storagemutated', changed);
      this.early = early;
    } catch {
      // Read the normal way later.
    }
  }

  /** Stops reading the last user's local data early (a logout, Start syncing). */
  dropEarly() {
    this.early?.stop();
    this.early = null;
  }

  /**
   * Once the records read early from this database are there (or that read failed), without
   * taking them; at once when none are being read early.
   */
  async earlyRead(db: EnsydoDb): Promise<void> {
    if (this.early?.db !== db) return;
    await this.early.records?.catch(() => {});
  }

  /** The records read early from this database, once; null when they have to be read again. */
  takeEarly(db: EnsydoDb): Promise<LocalRecord[] | null> | null {
    if (this.early?.db !== db) return null;
    const records = this.early.records;
    this.early.stop();
    this.early = null;
    return records;
  }

  /** Shows why a login didn't work on the login screen. */
  loginFailed(error: string) {
    this.app.message =
      error === 'expired'
        ? m.login_expired()
        : error === 'unavailable'
          ? m.login_unavailable()
          : error === 'unreachable'
            ? m.login_unreachable()
            : error === 'blocked'
              ? m.login_blocked()
              : error === 'invite_only'
                ? m.login_invite_only()
                : error === 'invalid_invite'
                  ? m.login_invalid_invite()
                  : m.login_failed();
  }
}
