import {
  generateKey,
  loginSlotKdf,
  loginSlotParams,
  PARAMS_BEFORE,
  sameKdf,
  generateRecoveryKey,
  newAccountKeys,
  oldSlot,
  replacePassphraseSlot,
  replaceRecoverySlot,
  saveKeyBlob,
  saveNewKeys,
  strongEnough,
  toBase64,
  unwrapWithLoginKey,
  unwrapRecoverySlot,
  WrongRecoveryKeyError,
  unwrapWithRecoveryKey,
  usesLoginKey,
  wrapWithLoginKey,
  wrapWithRecoveryKey,
  WrongPassphraseError,
  type KeyBlob,
  type LoginKeys,
  type LoginParams,
  type LoginSlot,
  type RecoverySlot,
  type PasskeyInfo,
  type Me,
  type NewKeys,
} from '@ensydo/kernel';
import * as api from '../api';
import { bindDevice } from '../device';
import { m } from '../i18n';
import { loginKeysInWorker, newLoginKeysInWorker, unwrapInWorker } from '../kdf';
import * as passkeys from '../passkeys';
import { markPasskeyStep, offerPasskey } from '../passkey-offer';
import { keyVault, LocalKeyLockedError } from '../local-key';
import {
  LOCAL_KEYS_META,
  openLocalMasterKey,
  VAULTED,
  type LocalKeys,
  type LockedLocalKeys,
} from '../local-keys';
import { ReauthCancelled, withReauth } from '../reauth.svelte';
import { approveLink, type LinkRequest } from '../device-link';
import { handOff, type HandoffRequest } from '../app-handoff';
import type { DexieStorage } from '../storage';

const KEYS_META = 'keys';
export type Screen =
  | 'loading'
  | 'start'
  | 'login'
  | 'setup'
  | 'recovery-key'
  | 'unlock'
  | 'recover'
  | 'ready'
  | 'error';

/** A recovery key shown to the user, saved together with the key blob once confirmed. */
export type PendingKeys = NewKeys;

/** What Account needs from the app. */
export interface AccountHost {
  readonly me: (Me & { local?: boolean }) | null;
  screen: Screen;
  /** Message for the login, unlock and error screens. */
  message: string | null;
  readonly storage: DexieStorage;
  /** Opens the app; with a null master key it starts locked (offline start). */
  start(masterKey: Uint8Array | null, opts?: { bind?: boolean; fresh?: boolean }): Promise<void>;
  /** Asks the server for the account's data anew (`me`, its email). */
  refreshMe(): Promise<unknown>;
}

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/** What to tell the user when the password couldn't be checked. */
const passwordErrorText = (failed: api.PasswordError) =>
  failed === 'unreachable'
    ? m.settings_offline()
    : failed === 'too_many_attempts'
      ? m.login_too_many()
      : m.login_failed();

/** The server's login parameters, or an Error saying why there are none. */
function paramsOrThrow(got: LoginParams | api.PasswordError): LoginParams {
  if (typeof got === 'string') throw new Error(passwordErrorText(got));
  return got;
}

/**
 * Keys and unlocking: the key blob (and its copy for offline starts), the login password's key,
 * first-time setup with its recovery key, unlock, recovery, password changes, and binding the
 * master key to this device's session. The crypto itself lives in core.
 */
export class Account {
  /** The recovery key to show on the 'recovery-key' screen. */
  pending = $state.raw<PendingKeys | null>(null);
  private blob: KeyBlob | null = null;
  private rev = 0;
  /**
   * Password accounts: the keys from the login password (deriveAllLoginKeys: `wrapKey` unlocks the
   * data, `old` the same from todo's labels, which a login slot from an older version opens with),
   * kept in memory from the login until the app is unlocked. Never stored. State: the recovery
   * key's screen asks for the password once it's gone (`loginKeyHeld`).
   */
  private loginKey = $state.raw<LoginKeys | null>(null);
  /**
   * A password the user just gave (login, unlock) whose keys are on weaker parameters than
   * DEFAULT_KDF: the account moves to it once the app is unlocked (strengthenLogin). Memory only.
   */
  private move: { password: string; keys: LoginKeys } | null = null;
  /** A passkey sign-in's PRF output, kept like loginKey until the app is unlocked. */
  private passkeyKey: passkeys.PasskeyUnlock | null = null;
  /** The master key the browser handed over with this sign-in (handedOver), for bootUnlock */
  private handedKey: Uint8Array | null = null;
  private masterKey: Uint8Array | null = null;
  /**
   * First-time setup: wraps a master key the way the login password just given
   * does, so a backup's key can take the new one's place (restoreNew). Until setup is done.
   */
  private wrapNew: ((masterKey: Uint8Array) => Promise<LoginSlot>) | null = null;
  /** From a password unlock's start until the device is bound to the session (needs network). */
  private needsBind = $state(false);
  /** The bind on its way: each makes a key of its own, so two at once would undo each other. */
  private binding: Promise<boolean> | null = null;

  constructor(private readonly host: AccountHost) {}

  /**
   * A password login just worked: its keys unlock the data without asking again. `login`: the
   * password and the parameters the server gave (api.passwordLogin), for the move to DEFAULT_KDF
   * (not after a sign-up or a reset: those keys are new).
   */
  loggedIn(keys: LoginKeys, login?: { password: string; params: LoginParams }) {
    this.loginKey = keys;
    this.move =
      login && login.params !== PARAMS_BEFORE && !strongEnough(keys.kdf)
        ? { password: login.password, keys }
        : null;
  }

  /** Signed in from the browser (native/login.ts startHandoff), which sent the master key. */
  handedOver(masterKey: Uint8Array) {
    this.handedKey = masterKey;
  }

  /** A passkey sign-in just worked: its PRF output may unlock the data without asking. */
  passkeyLoggedIn(unlock: passkeys.PasskeyUnlock) {
    this.passkeyKey = unlock.prf && unlock.passkey.key ? unlock : null;
  }

  get loginKeyHeld(): boolean {
    return !!this.loginKey;
  }

  /** What this account's login keys are derived with (the server's /params; needs network). */
  private async ownParams(): Promise<LoginParams> {
    return paramsOrThrow(await api.loginParams(this.host.me!.email ?? ''));
  }

  /**
   * The login password's keys for this account: checks the password with the server first, so a
   * typo can't wrap the data's key with the wrong one. Throws WrongPassphraseError if wrong.
   */
  private async checkedLoginKey(password: string): Promise<LoginKeys> {
    const keys = await loginKeysInWorker(
      this.host.me!.email ?? '',
      password,
      await this.ownParams(),
    );
    const failed = await api.verifyPassword(keys.authKey, keys.old?.authKey);
    if (failed === 'invalid_credentials') throw new WrongPassphraseError();
    if (failed) throw new Error(passwordErrorText(failed));
    return keys;
  }

  /**
   * The keys kept from this login, checked with the server again: they may have waited for the
   * recovery key while the password or the email changed, on another device or in another tab.
   * Null without any; throws once they're out of date, and the password is asked for then.
   */
  private async heldLoginKey(): Promise<LoginKeys | null> {
    const keys = this.loginKey;
    if (!keys) return null;
    const failed = await api.verifyPassword(keys.authKey, keys.old?.authKey);
    if (failed === 'invalid_credentials') return this.askPassword();
    if (failed) throw new Error(passwordErrorText(failed));
    return keys;
  }

  /** Drops the keys kept from the login, so that the recovery key's screen asks for the password. */
  private async askPassword(cause?: unknown): Promise<never> {
    this.loginKey = null;
    await this.host.refreshMe();
    throw new Error(m.reauth_cancelled(), { cause });
  }

  /**
   * Checks the login password with the server and changes nothing (the email change asks for it
   * before the code goes out, nLGOWYoo). Null when right.
   */
  async checkPassword(password: string): Promise<api.PasswordError | null> {
    const keys = await loginKeysInWorker(
      this.host.me!.email ?? '',
      password,
      await this.ownParams(),
    );
    return api.verifyPassword(keys.authKey, keys.old?.authKey);
  }

  /** Fetches the key blob, or uses the copy cached on this device when offline. */
  async loadKeys(offline = false) {
    const storage = this.host.storage;
    if (!offline) {
      try {
        const keys = await api.account.getKeys();
        this.blob = keys?.blob ?? null;
        this.rev = keys?.rev ?? 0;
        if (keys) await this.cacheKeys(keys);
        return;
      } catch (err) {
        if (!(err instanceof api.NetworkError)) throw err;
      }
    }
    const cached = await storage.getMeta(KEYS_META);
    if (!cached) throw new Error(m.keys_offline());
    ({ blob: this.blob, rev: this.rev } = JSON.parse(cached) as { blob: KeyBlob; rev: number });
  }

  /**
   * Local mode: the keys kept on this device. Returns the master key, or null for a profile from
   * the time of the lock, which unlocks once with its passphrase (LockedLocalKeys).
   */
  async loadLocalKeys(): Promise<Uint8Array | null> {
    const kept = await this.host.storage.getMeta(LOCAL_KEYS_META);
    if (!kept) throw new Error(m.local_keys_missing());
    const keys = JSON.parse(kept) as LocalKeys | LockedLocalKeys;
    this.recoveryKnown = keys.recoveryKnown;
    if ('blob' in keys) {
      this.blob = keys.blob;
      this.localRecovery = keys.blob.recovery;
      return null;
    }
    this.blob = null;
    this.localRecovery = keys.recovery;
    const masterKey = await openLocalMasterKey(keys);
    // Another device's (or the keyring lost its key): the recovery key opens it.
    if (!masterKey) {
      this.localMoved = true;
      return null;
    }
    if (keys.masterKey.startsWith(VAULTED)) return masterKey;
    // Wrapped from now on, once the recovery key is known (what opens it after a move).
    if (keyVault() && keys.recoveryKnown) await this.wrapLocal(kept, keys).catch(() => {});
    return masterKey;
  }

  /**
   * Local mode: the master key kept as it is, wrapped by the vault. The plain copy goes only once
   * the wrapped one has read back (the vault's `wrap` checks), and only if the keys didn't change
   * meanwhile (a recovery key saved by another tab).
   */
  private async wrapLocal(kept: string, keys: LocalKeys) {
    const wrapped = await keyVault()?.wrap(keys.masterKey);
    if (!wrapped) return;
    if ((await this.host.storage.getMeta(LOCAL_KEYS_META)) !== kept) return;
    const next: LocalKeys = { ...keys, masterKey: wrapped };
    await this.host.storage.setMeta(LOCAL_KEYS_META, JSON.stringify(next));
  }

  /**
   * Local mode: this device's vault can't open the master key kept here (moved from another
   * phone, the keyring lost its key). The recovery key opens it, once ('recover').
   */
  localMoved = $state(false);

  /** Local mode: whether the recovery key was shown (backups can be opened with it). */
  recoveryKnown = $state(false);
  /** Local mode: the recovery slot backups carry. */
  private localRecovery: RecoverySlot | null = null;

  /**
   * Local mode, first start: a new master key (or a backup's, with the recovery key it opened
   * with), kept on this device. Returns the master key to start with.
   */
  async setupLocal(from?: { masterKey: Uint8Array; recoveryKey: string }): Promise<Uint8Array> {
    const masterKey = from?.masterKey ?? (await generateKey());
    const recoveryKey = from?.recoveryKey ?? (await generateRecoveryKey());
    const recovery = await wrapWithRecoveryKey(masterKey, recoveryKey);
    // A backup's recovery key is known: it just opened the backup.
    await this.keepLocal(masterKey, recovery, !!from);
    return masterKey;
  }

  /**
   * Local mode: a new recovery key (turning on backups, or replacing the one shown before), to be
   * shown to the user; `save` keeps it once they typed it in again, from then on the old key opens
   * no new backup. Only while unlocked.
   */
  async newLocalRecoveryKey(): Promise<{ recoveryKey: string; save: () => Promise<void> }> {
    const masterKey = this.masterKey;
    if (!masterKey) throw new Error('locked');
    const recoveryKey = await generateRecoveryKey();
    const recovery = await wrapWithRecoveryKey(masterKey, recoveryKey);
    return {
      recoveryKey,
      save: () => this.keepLocal(masterKey, recovery, true),
    };
  }

  /**
   * Local mode: keeps the master key and recovery slot (LocalKeys). A profile locked with a
   * passphrase until now loses its key blob here, so the passphrase opens nothing any more.
   */
  private async keepLocal(masterKey: Uint8Array, recovery: RecoverySlot, recoveryKnown: boolean) {
    const plain = await toBase64(masterKey);
    // Wrapped by the vault only once the recovery key is known (see LOCAL_KEYS_META).
    const wrapped = recoveryKnown ? await keyVault()?.wrap(plain) : null;
    const keys: LocalKeys = { masterKey: wrapped ?? plain, recovery, recoveryKnown };
    await this.host.storage.setMeta(LOCAL_KEYS_META, JSON.stringify(keys));
    this.localMoved = false;
    this.blob = null;
    this.localRecovery = recovery;
    this.recoveryKnown = recoveryKnown;
  }

  private async keep(keys: { blob: KeyBlob; rev: number }) {
    this.blob = keys.blob;
    this.rev = keys.rev;
    await this.cacheKeys(keys);
  }

  /** The key blob copy that couldn't be written while the storage key was locked (cacheKeys). */
  private uncached: { blob: KeyBlob; rev: number } | null = null;

  /**
   * Caches the key blob on the device (sealed with the storage key). When the storage key can't
   * be opened yet (the app's files moved to another phone: only the unlock's master key opens it
   * again), the copy is left out until then (cacheLeftKeys) instead of failing the boot.
   */
  private async cacheKeys(keys: { blob: KeyBlob; rev: number }) {
    try {
      await this.host.storage.setMeta(KEYS_META, JSON.stringify(keys));
      this.uncached = null;
    } catch (err) {
      if (!(err instanceof LocalKeyLockedError)) throw err;
      this.uncached = keys;
    }
  }

  /** After the unlock opened the storage key again: writes the key blob copy left out before. */
  async cacheLeftKeys() {
    if (this.uncached) await this.cacheKeys(this.uncached);
  }

  /** Whether the keys are known and there is something to unlock (else the setup screen). */
  get hasKeys(): boolean {
    return !!this.blob;
  }

  /**
   * After the keys are loaded at boot: a password login just gave the key, so there is no second
   * question. Otherwise the unlock (or setup) screen.
   */
  async bootUnlock() {
    const handed = this.handedKey;
    this.handedKey = null;
    if (handed && this.blob) return await this.unlockWithKey(handed);
    const viaPasskey = this.passkeyKey;
    this.passkeyKey = null;
    if (viaPasskey && this.blob) {
      try {
        const mk = await passkeys.openWithPasskey(viaPasskey);
        return await this.host.start(mk, { bind: true });
      } catch (err) {
        // A slot that doesn't open (e.g. made before the account was set up again): ask.
        console.warn('passkey unlock failed:', (err as Error).message);
      }
    }
    if (this.loginKey) {
      const key = this.loginKey;
      if (!this.blob) {
        // Set up with these keys; the move waits for the next login (the blob doesn't exist yet).
        this.move = null;
        return await this.setupWith(key);
      }
      const mk = await this.openLoginSlot(this.blob);
      if (!mk) {
        // The admin reset the password: the recovery key moves the data to the new one.
        // The admin reset the password, or a separate passphrase's slot (6QRGoe1R): the recovery
        // key moves the data to this password.
        this.host.message = usesLoginKey(this.blob)
          ? m.pass_password_reset()
          : m.pass_passphrase_gone();
        this.host.screen = 'recover';
        return;
      }
      await this.relabel(mk, { login: this.loginKey ?? key });
      await this.host.start(mk, { bind: true });
      return this.moveOn(mk);
    }
    this.host.screen = this.blob ? 'unlock' : 'setup';
  }

  /**
   * Opens the login slot with the keys this login gave, or null if the password doesn't open it
   * (reset by the admin). Another device may have moved the account to stronger parameters
   * between this login's and the blob's request (strengthenLogin; the hash this login was
   * checked against went with it): then the password at hand opens the slot with the slot's own
   * parameters, and those keys are kept instead. No move after that: the slot is the strong one.
   */
  private async openLoginSlot(blob: KeyBlob): Promise<Uint8Array | null> {
    const key = this.loginKey!;
    try {
      return await unwrapWithLoginKey(blob, key.wrapKey, key.old?.wrapKey);
    } catch (err) {
      if (!(err instanceof WrongPassphraseError)) throw err;
    }
    const move = this.move;
    const slot = blob.passphrase;
    if (!move || !('login' in slot) || sameKdf(loginSlotKdf(slot), key.kdf)) return null;
    const keys = await loginKeysInWorker(
      this.host.me!.email ?? '',
      move.password,
      loginSlotParams(slot),
    );
    try {
      const mk = await unwrapWithLoginKey(blob, keys.wrapKey, keys.old?.wrapKey);
      this.loginKey = keys;
      this.move = null;
      return mk;
    } catch (err) {
      if (!(err instanceof WrongPassphraseError)) throw err;
      return null;
    }
  }

  /** First-time setup: a new master key, wrapped with the login password and a recovery key. */
  async setup(password: string) {
    return this.setupWith(await this.checkedLoginKey(password));
  }

  /** Setup with the keys from the login password. */
  private async setupWith(loginKey: LoginKeys) {
    this.wrapNew = (mk) => wrapWithLoginKey(mk, loginKey.wrapKey, loginKey.kdf);
    this.pending = await newAccountKeys(this.wrapNew);
    this.loginKey = null;
    this.host.screen = 'recovery-key';
  }

  /**
   * Unlocks with the login password (local mode: a profile from the time of the lock, with its
   * passphrase). Throws WrongPassphraseError if it's wrong.
   */
  async unlock(secret: string) {
    if (this.host.me?.local) {
      // A profile from the time of the lock: its last unlock (LockedLocalKeys).
      const masterKey = await unwrapInWorker(this.blob!, secret);
      await this.keepLocal(masterKey, this.blob!.recovery, this.recoveryKnown);
      this.host.message = null;
      return await this.host.start(masterKey);
    }
    const blob = this.blob!;
    if (!usesLoginKey(blob)) {
      // A key blob from accounts with a separate passphrase (none left, 6QRGoe1R): the password
      // doesn't open it, so the recovery key moves the data to it, as after a reset.
      this.loginKey = await this.checkedLoginKey(secret);
      this.host.message = m.pass_passphrase_gone();
      this.host.screen = 'recover';
      return;
    }
    // The slot's own parameters: this works offline too.
    const params = loginSlotParams(blob.passphrase as LoginSlot);
    const keys = await loginKeysInWorker(this.host.me!.email ?? '', secret, params);
    const masterKey = await unwrapWithLoginKey(blob, keys.wrapKey, keys.old?.wrapKey);
    await this.relabel(masterKey, { login: keys });
    if (!strongEnough(keys.kdf)) this.move = { password: secret, keys };
    this.host.message = null;
    // Before the start, which shows it once synced (GetStartedHost).
    offerPasskey();
    await this.host.start(masterKey, { bind: true });
    this.moveOn(masterKey);
  }

  /** After an unlock: the move to DEFAULT_KDF, if a password for it is at hand (strengthenLogin). */
  private moveOn(masterKey: Uint8Array) {
    const move = this.move;
    this.move = null;
    if (move) void this.strengthenLogin(masterKey, move);
  }

  /**
   * Password accounts on weaker login parameters than DEFAULT_KDF (every account from an older version has 64 MiB): the password just given derives its keys again with DEFAULT_KDF (or
   * what this device can allocate), in the worker after the app started, and the server takes the
   * new authKey's hash and the login slot wrapped with the new wrapKey in one request
   * (api.strengthenPassword), so they can't disagree. Only if the server still says the parameters
   * these keys came from (an older server: nothing), and only a login slot this password opens.
   * Best effort and without asking: the next login or unlock tries again. From then on older apps
   * get "wrong password" until they update (2B of VlX9EYBc).
   */
  private async strengthenLogin(
    masterKey: Uint8Array,
    move: { password: string; keys: LoginKeys },
  ) {
    if (this.host.me?.local || strongEnough(move.keys.kdf)) return;
    const email = this.host.me?.email ?? '';
    try {
      const now = await api.loginParams(email);
      if (typeof now === 'string' || now === PARAMS_BEFORE) return;
      // Moved meanwhile (another device), or a hash these keys can't prove (todo's labels).
      if (!sameKdf(now.kdf, move.keys.kdf) || (now.labels === 1 && !move.keys.old)) return;
      const fresh = await newLoginKeysInWorker(email, move.password);
      if (!strongEnough(fresh.kdf)) return;
      await this.loadKeys();
      const blob = this.blob;
      let keys: { blob: KeyBlob; rev: number } | undefined;
      if (blob && usesLoginKey(blob)) {
        const opened = await unwrapWithLoginKey(
          blob,
          move.keys.wrapKey,
          move.keys.old?.wrapKey,
        ).catch(() => null);
        // A slot the password doesn't open (reset by an admin) waits for the recovery key.
        if (!opened || !sameBytes(opened, masterKey)) return;
        const next = {
          ...blob,
          passphrase: await wrapWithLoginKey(masterKey, fresh.wrapKey, fresh.kdf),
        };
        if (!sameBytes(await unwrapWithLoginKey(next, fresh.wrapKey), masterKey)) return;
        keys = { blob: next, rev: this.rev };
      }
      const failed = await api.strengthenPassword(
        move.keys.authKey,
        move.keys.old?.authKey,
        fresh.authKey,
        fresh.kdf,
        keys,
      );
      if (failed) return console.warn('moving the password to stronger Argon2id failed:', failed);
      if (keys && this.blob === blob) await this.keep({ blob: keys.blob, rev: keys.rev + 1 });
    } catch (err) {
      console.warn('moving the password to stronger Argon2id failed:', (err as Error).message);
    }
  }

  /**
   * Unlocks with one of the user's passkeys (the unlock screen). False if none of them can.
   * Throws passkeys.PasskeyCancelled, WrongPasskeyError, or a network error.
   */
  async unlockWithPasskey(list: PasskeyInfo[]): Promise<boolean> {
    const got = await passkeys.unlockWithPasskey(list);
    if (!got) return false;
    await this.moveToLoginKey(got.masterKey);
    this.host.message = null;
    await this.host.start(got.masterKey, { bind: true });
    this.moveOn(got.masterKey);
    return true;
  }

  /** Unlocks with a master key another device handed over (device-link.ts). */
  async unlockWithKey(masterKey: Uint8Array) {
    await this.moveToLoginKey(masterKey);
    this.host.message = null;
    // Before the start, which shows it once synced (GetStartedHost).
    offerPasskey();
    await this.host.start(masterKey, { bind: true });
    this.moveOn(masterKey);
  }

  /**
   * After the admin set a new password (cli.js set-password), the login slot still opens with
   * the old one (or the blob has a separate passphrase's slot, from before 6QRGoe1R). Unlocked
   * another way (a passkey, another device), the password just logged in with, which the server
   * accepted, takes its place, so the recovery key isn't asked again. Best effort: the unlock
   * goes on if saving fails.
   */
  private async moveToLoginKey(masterKey: Uint8Array) {
    const loginKey = this.loginKey;
    if (!loginKey || !this.blob || this.host.me?.local) return;
    // The password opens it already (with todo's labels: sealed again with Ensydo's).
    if (await this.openLoginSlot(this.blob)) {
      await this.relabel(masterKey, { login: this.loginKey ?? loginKey });
      return;
    }
    try {
      // Out of date by now (heldLoginKey): the slot stays as it is.
      if (await api.verifyPassword(loginKey.authKey, loginKey.old?.authKey)) return;
      const saved = await replacePassphraseSlot(
        api.account,
        { blob: this.blob, rev: this.rev },
        await wrapWithLoginKey(masterKey, loginKey.wrapKey, loginKey.kdf),
      );
      if (saved) await this.keep(saved);
    } catch (err) {
      console.warn('moving the data to the new password failed:', (err as Error).message);
    }
  }

  /** Hands the master key to a new device that showed this link's QR code. */
  async approveLink(link: LinkRequest): Promise<boolean> {
    if (!this.masterKey) throw new Error('locked');
    return approveLink(this.masterKey, link);
  }

  /** The Android app signs in with this session (lib/app-handoff.ts): where to send it. */
  async handOff(req: HandoffRequest): Promise<string | null> {
    if (!this.masterKey) throw new Error('locked');
    return handOff(this.masterKey, req);
  }

  /** Registers a passkey for this account (Settings): it signs in, and unlocks where it can. */
  async addPasskey(): Promise<PasskeyInfo> {
    const masterKey = this.masterKey;
    if (!masterKey) throw new Error('locked');
    // A new passkey signs in for good: the server wants a fresh sign-in first (reauth.svelte.ts).
    try {
      return await withReauth(() => passkeys.addPasskey(masterKey));
    } catch (err) {
      if (err instanceof ReauthCancelled) throw new passkeys.PasskeyCancelled();
      throw err;
    }
  }

  /** Makes an existing passkey unlock too; null if its authenticator can't. */
  async enablePasskeyUnlock(passkey: PasskeyInfo): Promise<PasskeyInfo | null> {
    if (!this.masterKey) throw new Error('locked');
    return passkeys.enablePasskeyUnlock(this.masterKey, passkey);
  }

  /**
   * Saves the key blob once the user has confirmed the recovery key. Returns false (and
   * switches to the unlock screen) if the account was set up on another device meanwhile.
   */
  async confirmRecoveryKey(): Promise<boolean> {
    const p = this.pending!;
    const saved = await saveNewKeys(api.account, p);
    this.pending = null;
    this.wrapNew = null;
    if (!saved) {
      await this.loadKeys();
      // Set the message before switching: the unlock screen shows it.
      this.host.message = m.keys_set_up_elsewhere();
      this.host.screen = 'unlock';
      return false;
    }
    await this.keep(saved);
    // A new account: a passkey is offered next, so new devices log in and unlock with a tap
    // instead of the password or passphrase (PasskeyStep). Before the start, which shows it.
    markPasskeyStep();
    // Its Inbox is made as soon as the server has answered (SyncLoop.firstInbox).
    await this.host.start(p.masterKey, { bind: true, fresh: true });
    return true;
  }

  /**
   * The key blob's recovery slot: what a backup carries to open it (backup.ts). A device bound
   * to its session starts without loading the blob: then the copy kept here, else the server's.
   */
  async recoverySlot(): Promise<RecoverySlot | null> {
    if (this.host.me?.local) return this.recoveryKnown ? this.localRecovery : null;
    if (!this.blob) await this.loadKeys().catch(() => undefined);
    return this.blob?.recovery ?? null;
  }

  /**
   * Local mode: the recovery slot as kept, its key shown or not: what Start syncing's backup
   * carries (it opens with the profile's master key, move.ts moveKeys, not with this slot).
   */
  localRecoverySlot(): RecoverySlot | null {
    return this.host.me?.local ? this.localRecovery : null;
  }

  /**
   * Whether `typed` is this account's recovery key (the recovery key check, recovery-check.ts):
   * it opens the recovery slot to the master key in memory. Changes nothing and sends nothing.
   * False for a wrong key; throws when there's no slot to check against.
   */
  async checkRecoveryKey(typed: string): Promise<boolean> {
    const slot = await this.recoverySlot();
    if (!slot) throw new Error('No recovery slot to check against');
    try {
      return this.isMasterKey(await unwrapRecoverySlot(slot, typed));
    } catch (err) {
      if (err instanceof WrongRecoveryKeyError) return false;
      throw err;
    }
  }

  /**
   * First-time setup from a backup instead of new keys (the recovery key screen): the backup's
   * master key becomes this account's, wrapped by the login password given at
   * setup. Its recovery slot: wrapped with `recovery`, the key that opened the backup; or the
   * slot given as it is (Start syncing's local profile, whose recovery key was shown: it stays the
   * same); or, for `null`, a new recovery key nobody saw yet (a local profile whose key nobody
   * saw), kept in memory to be shown once the app has started (unsavedKey) and marked unsaved
   * until then. `restore` then puts its records into the local data before the app starts.
   * Throws WrongRecoveryKeyError; false (and the unlock screen) if the account got keys
   * elsewhere meanwhile.
   */
  async restoreNew(
    masterKey: Uint8Array,
    recovery: string | RecoverySlot | null,
    restore: () => Promise<void>,
  ): Promise<boolean> {
    if (!this.wrapNew) throw new Error('Not setting up');
    const slot = await this.wrapNew(masterKey);
    const fresh = recovery === null ? await generateRecoveryKey() : null;
    const key = fresh ?? recovery;
    const saved =
      typeof key === 'string'
        ? await saveNewKeys(api.account, { masterKey, slot, recoveryKey: key })
        : await saveKeyBlob(api.account, slot, key!);
    if (!saved) {
      this.pending = null;
      this.wrapNew = null;
      await this.loadKeys();
      this.host.message = m.keys_set_up_elsewhere();
      this.host.screen = 'unlock';
      return false;
    }
    this.pending = null;
    this.wrapNew = null;
    await this.keep(saved);
    // Before anything else can fail: a key nobody saw is one to save (Settings says so).
    if (fresh) this.markUnsaved(true, fresh);
    await restore();
    await this.host.start(masterKey, { bind: true });
    return true;
  }

  /**
   * A recovery key the account's blob has but the user hasn't saved yet (restoreNew with a local
   * profile whose key nobody saw), shown once, at the end of Start syncing. Memory only: after
   * "Later" or a reload it's gone, and Settings makes a new one (newUnsavedRecoveryKey).
   */
  unsavedKey = $state<string | null>(null);
  /** This account's recovery key isn't saved yet (unsavedKey): Settings asks until it is. */
  recoveryUnsaved = $state(false);

  private unsavedMark = () => `ensydo:recovery-unsaved:${this.host.me?.id ?? ''}`;

  private markUnsaved(unsaved: boolean, key: string | null = null) {
    try {
      if (unsaved) localStorage.setItem(this.unsavedMark(), '1');
      else localStorage.removeItem(this.unsavedMark());
    } catch {
      // Storage refused: the mark lasts as long as the page.
    }
    this.recoveryUnsaved = unsaved;
    this.unsavedKey = key;
  }

  /** The user saved the key shown (unsavedKey) and typed it in again. */
  savedRecoveryKey() {
    this.markUnsaved(false);
  }

  /** "Later": the key shown leaves memory; Settings asks for a new one until it's saved. */
  laterRecoveryKey() {
    this.unsavedKey = null;
  }

  /**
   * Settings, while the recovery key isn't saved (recoveryUnsaved): a new one to show, since the
   * one made at the move can't be shown again; `save` puts it in the blob once typed in again.
   * Asks for nothing: the old one opens for nobody. Only while unlocked.
   */
  async newUnsavedRecoveryKey(): Promise<{ recoveryKey: string; save: () => Promise<void> }> {
    const masterKey = this.masterKey;
    if (!masterKey || this.host.me?.local) throw new Error('locked');
    const recoveryKey = await generateRecoveryKey();
    const recovery = await wrapWithRecoveryKey(masterKey, recoveryKey);
    return {
      recoveryKey,
      save: async () => {
        await this.loadKeys();
        const saved = await keysChange(() =>
          replaceRecoverySlot(api.account, { blob: this.blob!, rev: this.rev }, recovery),
        );
        if (!saved) {
          await this.loadKeys();
          throw new Error(m.keys_changed());
        }
        await this.keep(saved);
        this.markUnsaved(false);
      },
    };
  }

  /**
   * Unlocks with the recovery key, and the login password unlocks again from then on (`password`:
   * the current one, unless this login's keys are at hand, e.g. after a reset; local mode: a
   * profile from the time of the lock, which needs none from then on). Throws
   * WrongRecoveryKeyError if the recovery key doesn't match.
   */
  async recover(recoveryKey: string, password: string) {
    if (this.host.me?.local) {
      // A profile from the time of the lock, or one this device's vault can't open (moved).
      const slot = this.localMoved ? this.localRecovery! : this.blob!.recovery;
      const masterKey = await unwrapRecoverySlot(slot, recoveryKey);
      await this.keepLocal(masterKey, slot, true);
      this.host.message = null;
      return await this.host.start(masterKey);
    }
    await this.loadKeys();
    const masterKey = await unwrapWithRecoveryKey(this.blob!, recoveryKey);
    await this.relabel(masterKey, { recoveryKey });
    const login = (await this.heldLoginKey()) ?? (await this.checkedLoginKey(password));
    const slot = await wrapWithLoginKey(masterKey, login.wrapKey, login.kdf);
    let saved;
    try {
      saved = await replacePassphraseSlot(api.account, { blob: this.blob!, rev: this.rev }, slot);
    } catch (err) {
      if (!(err instanceof api.ReauthRequiredError)) throw err;
      // The sign-in is from a while ago, or the email changed on another device since: this slot
      // may be wrapped for the old address, so it isn't sent again. The password is asked for (the
      // recovery key stays typed in), and its keys are made for the address as it is now.
      return await this.askPassword(err);
    }
    if (!saved) {
      await this.loadKeys();
      throw new Error(m.keys_changed());
    }
    await this.keep(saved);
    this.host.message = null;
    this.loginKey = null;
    // Before the start, which shows it once synced (GetStartedHost).
    offerPasskey();
    await this.host.start(masterKey, { bind: true });
    this.moveOn(masterKey);
  }

  /**
   * Changes a password account's password: the master key is wrapped with the new one and
   * saved together with it, so the old password neither logs in nor unlocks any more.
   * Returns an error code, or null on success.
   */
  async changePassword(current: string, next: string): Promise<api.PasswordError | null> {
    const email = this.host.me!.email ?? '';
    const params = await api.loginParams(email);
    if (typeof params === 'string') return params;
    // The new password on DEFAULT_KDF (an older server: LOGIN_KDF, all it knows).
    const before = params === PARAMS_BEFORE;
    const old = await loginKeysInWorker(email, current, params);
    const fresh = before
      ? await loginKeysInWorker(email, next, { ...PARAMS_BEFORE, labels: 2 })
      : await newLoginKeysInWorker(email, next);
    this.move = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      await this.loadKeys();
      const keys =
        this.blob && this.masterKey && usesLoginKey(this.blob)
          ? {
              blob: {
                ...this.blob,
                passphrase: await wrapWithLoginKey(this.masterKey, fresh.wrapKey, fresh.kdf),
              },
              rev: this.rev,
            }
          : undefined;
      const failed = await api.changePassword(
        old.authKey,
        fresh.authKey,
        before ? undefined : fresh.kdf,
        keys,
        old.old?.authKey,
      );
      if (failed === 'conflict') continue; // another device changed the keys: once more
      if (failed) return failed;
      if (keys) await this.keep({ blob: keys.blob, rev: keys.rev + 1 });
      return null;
    }
    return 'failed';
  }

  /**
   * Moves a password account to a new email (nLGOWYoo). The email salts the login keys, so the
   * login is derived again from the new address and the same password, and the login slot is
   * wrapped with its wrapKey, sent with the code mailed to the new address; the server swaps
   * both at once. The master key stays.
   */
  async changeEmail(
    email: string,
    password: string,
    code?: string,
  ): Promise<Awaited<ReturnType<typeof api.changeEmail>>> {
    const to = email.trim().toLowerCase();
    const from = this.host.me!.email ?? '';
    const params = await api.loginParams(from);
    if (typeof params === 'string') return params;
    // The new address's keys on DEFAULT_KDF (an older server: LOGIN_KDF, all it knows).
    const before = params === PARAMS_BEFORE;
    const old = await loginKeysInWorker(from, password, params);
    const fresh = before
      ? await loginKeysInWorker(to, password, { ...PARAMS_BEFORE, labels: 2 })
      : await newLoginKeysInWorker(to, password);
    this.move = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      await this.loadKeys();
      const keys =
        this.blob && this.masterKey && usesLoginKey(this.blob)
          ? {
              blob: {
                ...this.blob,
                passphrase: await wrapWithLoginKey(this.masterKey, fresh.wrapKey, fresh.kdf),
              },
              rev: this.rev,
            }
          : undefined;
      const result = await api.changeEmail({
        email: to,
        current: old.authKey,
        ...(old.old ? { oldCurrent: old.old.authKey } : {}),
        password: fresh.authKey,
        ...(before ? {} : { kdf: fresh.kdf }),
        ...(keys ? { keys } : {}),
        ...(code ? { code } : {}),
      });
      if (result === 'conflict') continue; // another device changed the keys: once more
      if (result === null && keys) await this.keep({ blob: keys.blob, rev: keys.rev + 1 });
      return result;
    }
    return 'failed';
  }

  /**
   * Settings: checks what the user typed to confirm a change against the newest key blob: the
   * login password, or the recovery key for someone who forgot it. It must open the master key this device runs on. Returns that key; throws
   * WrongPassphraseError. Offline, accounts check against the copy kept here (saving fails then).
   */
  private async confirmSecret(secret: string): Promise<Uint8Array> {
    const masterKey = this.masterKey;
    if (!masterKey) throw new Error('locked');
    if (this.host.me?.local) throw new Error('No passphrase in local mode');
    await this.loadKeys();
    const blob = this.blob!;
    let opened: Uint8Array | null;
    let relabel: Parameters<Account['relabel']>[1];
    try {
      // A separate passphrase's slot (none left, 6QRGoe1R): only the recovery key opens it.
      if (!usesLoginKey(blob)) throw new WrongPassphraseError();
      const params = loginSlotParams(blob.passphrase as LoginSlot);
      const keys = await loginKeysInWorker(this.host.me!.email ?? '', secret, params);
      opened = await unwrapWithLoginKey(blob, keys.wrapKey, keys.old?.wrapKey);
      relabel = { login: keys };
    } catch (err) {
      if (!(err instanceof WrongPassphraseError)) throw err;
      opened = await unwrapWithRecoveryKey(blob, secret).catch(() => null);
      relabel = { recoveryKey: secret };
    }
    if (!opened || !this.isMasterKey(opened)) throw new WrongPassphraseError();
    await this.relabel(masterKey, relabel);
    return masterKey;
  }

  /**
   * What deleting the account needs (Settings): the login password's authKey, which the server
   * checks. Throws if the server can't give the account's parameters.
   */
  async deletionProof(secret: string): Promise<{ password: string; oldPassword?: string }> {
    const keys = await loginKeysInWorker(this.host.me!.email ?? '', secret, await this.ownParams());
    return { password: keys.authKey, ...(keys.old ? { oldPassword: keys.old.authKey } : {}) };
  }

  /**
   * A secret was just at hand that opens a key slot sealed with todo's labels (the app's former name): the slot sealed with Ensydo's labels takes its place (`login`: the login
   * password's new wrapKey; `recoveryKey`: the typed recovery key). Only slots the stored blob has with todo's labels;
   * best effort and without asking (no fresh sign-in prompt): the next unlock tries again.
   */
  private async relabel(masterKey: Uint8Array, with_: { login?: LoginKeys; recoveryKey?: string }) {
    const blob = this.blob;
    if (!blob || this.host.me?.local) return;
    let next = blob;
    try {
      if (with_.login && usesLoginKey(blob) && oldSlot(blob.passphrase))
        next = {
          ...next,
          passphrase: await wrapWithLoginKey(masterKey, with_.login.wrapKey, with_.login.kdf),
        };
      if (with_.recoveryKey && oldSlot(blob.recovery)) {
        const recovery = await wrapWithRecoveryKey(masterKey, with_.recoveryKey);
        // Checked before it replaces the old one.
        await unwrapRecoverySlot(recovery, with_.recoveryKey);
        next = { ...next, recovery };
      }
      if (next === blob) return;
      const rev = await api.account.putKeys(next, this.rev);
      if (rev !== null) await this.keep({ blob: next, rev });
    } catch (err) {
      console.warn('sealing a key slot with the new labels failed:', (err as Error).message);
    }
  }

  /**
   * Settings: a new recovery key, to be shown to the user; `save` replaces the old one once they
   * typed it in again, from then on the old key opens nothing new. Backups made before carry the
   * old recovery slot, so they still open with the old key only. Throws WrongPassphraseError, or an
   * Error with a message (the keys changed elsewhere meanwhile).
   */
  async newRecoveryKey(
    current: string,
  ): Promise<{ recoveryKey: string; save: () => Promise<void> }> {
    const masterKey = await this.confirmSecret(current);
    const recoveryKey = await generateRecoveryKey();
    const recovery = await wrapWithRecoveryKey(masterKey, recoveryKey);
    // The blob as it was checked: if another device changes it meanwhile, the user starts over.
    const checked = { blob: this.blob!, rev: this.rev };
    return {
      recoveryKey,
      save: async () => {
        const saved = await keysChange(() => replaceRecoverySlot(api.account, checked, recovery));
        if (saved) return await this.keep(saved);
        // The server's own answer, not this device's copy (loadKeys): without one, try again.
        const now = await api.account.getKeys();
        if (now) await this.keep(now);
        // An earlier try was saved and only its answer got lost: this key is the one that works.
        if (now?.blob.recovery.ciphertext !== recovery.ciphertext)
          throw new Error(m.keys_changed());
      },
    };
  }

  /** Runs once the master key is known. */
  async unlocked(masterKey: Uint8Array, bind: boolean) {
    this.masterKey = masterKey;
    this.needsBind ||= bind;
    try {
      this.recoveryUnsaved = !this.host.me?.local && !!localStorage.getItem(this.unsavedMark());
    } catch {
      // Storage refused: as it was.
    }
    await this.bindIfNeeded();
  }

  async bindIfNeeded() {
    if (!this.needsBind || !this.masterKey || this.host.me?.local) return;
    if (this.binding) return void (await this.binding);
    const binding = this.bind(this.masterKey);
    this.binding = binding;
    try {
      const bound = await binding;
      // (Not after a logout or an expired session meanwhile: the next login binds anew.)
      if (bound && this.binding === binding) this.needsBind = false;
    } finally {
      if (this.binding === binding) this.binding = null;
    }
  }

  /** Binds the device to the session; false offline: the next sync tries again. */
  private async bind(masterKey: Uint8Array): Promise<boolean> {
    try {
      await bindDevice(this.host.storage, this.host.me!.id, masterKey);
      return true;
    } catch (err) {
      if (!(err instanceof api.NetworkError)) throw err;
      return false;
    }
  }

  /** Whether this device opens unlocked next time: nothing left to bind it for. */
  get keepsUnlocked(): boolean {
    return !this.needsBind || !!this.host.me?.local;
  }

  /**
   * The app starts: the login key has done its job. `bind`: the device is bound once it's on
   * screen (`unlocked`), known from here on, before the screen is `ready`.
   */
  starting(bind: boolean) {
    this.needsBind ||= bind;
    this.loginKey = null;
    this.passkeyKey = null;
  }

  /** Whether `key` is this account's master key (a backup's, say). Only while unlocked. */
  isMasterKey(key: Uint8Array): boolean {
    const mk = this.masterKey;
    return !!mk && mk.length === key.length && mk.every((b, i) => b === key[i]);
  }

  /** The app stops (session expired, locked again): the master key leaves memory. */
  stop() {
    this.masterKey = null;
    // (One still running was the old session's: the next login makes its own.)
    this.binding = null;
  }

  /** Logout: forget everything. */
  reset() {
    this.stop();
    this.pending = null;
    this.wrapNew = null;
    this.loginKey = null;
    this.move = null;
    this.passkeyKey = null;
    this.needsBind = false;
    this.unsavedKey = null;
    this.recoveryUnsaved = false;
  }
}

/**
 * Replacing the key blob needs a fresh sign-in (reauth.svelte.ts): asks for one when the server
 * wants it. Closing the dialog changes nothing and says so.
 */
async function keysChange<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await withReauth(run);
  } catch (err) {
    if (err instanceof ReauthCancelled) throw new Error(m.reauth_cancelled(), { cause: err });
    throw err;
  }
}
