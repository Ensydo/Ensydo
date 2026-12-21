import { utf8 } from '../shell/encoding';

import type { KdfParams, LoginParams } from '../types/protocol';

export const KEY_BYTES = 32;

export class WrongPassphraseError extends Error {
  constructor() {
    super('Wrong passphrase');
    this.name = 'WrongPassphraseError';
  }
}

export class WrongRecoveryKeyError extends Error {
  constructor(message = "That recovery key doesn't match this account") {
    super(message);
    this.name = 'WrongRecoveryKeyError';
  }
}

export class WrongPasskeyError extends Error {
  constructor() {
    super("This passkey doesn't unlock this account");
    this.name = 'WrongPasskeyError';
  }
}

const MiB = 1024 * 1024;

/**
 * What a passphrase slot is wrapped with: Argon2id with 3 passes and 256 MiB (libsodium's
 * MODERATE), ~0.7–0.9 s in WebAssembly on a desktop, a few seconds on a slow phone. A device that
 * can't allocate that much steps down (wrapMasterKey). Slots record their own parameters, so
 * slots from before (64 MiB) still open, and are wrapped again at their next unlock
 * (strongEnough).
 */
export const DEFAULT_KDF: KdfParams = {
  alg: 'argon2id13',
  opslimit: 3,
  memlimit: 256 * MiB,
};

/** The least memory a passphrase slot is wrapped with: what every slot had before the setting existed. */
export const KDF_FLOOR_MEMLIMIT = 64 * MiB;

/**
 * Argon2id ran out of memory: the device couldn't allocate what the parameters ask for. Opening a
 * slot can't step down (its parameters are fixed): the recovery key, a passkey or another device
 * unlocks then.
 */
export class KdfMemoryError extends Error {
  constructor() {
    super('Not enough memory for Argon2id');
    this.name = 'KdfMemoryError';
  }
}

/**
 * What a key slot sealed with these labels says (`labels`, outside its ciphertext, so the server
 * can count the slots still on the old ones): a slot without it was sealed with todo's labels
 * (legacy-labels.ts), which open it until it's sealed again.
 */
export const SLOT_LABELS = 2;

/**
 * Password accounts use one password for login and unlock, like Bitwarden: Argon2id (salted with
 * the email, so it runs before login) gives two keys: `authKey` goes to the server instead of the
 * password, `wrapKey` encrypts the master key and stays on the device. Each account has its own
 * parameters, which the server hands out before login (POST /api/auth/password/params) and the
 * login slot records: new accounts get DEFAULT_KDF (newLoginKeys), and accounts from before move
 * to it at their next login (the app's Account.strengthenLogin). LOGIN_KDF (3 passes, 64 MiB) is
 * what every account had before the login parameters, and still has on a server without that route.
 */
export const LOGIN_KDF: KdfParams = { alg: 'argon2id13', opslimit: 3, memlimit: 64 * MiB };

/** What a server without POST /api/auth/password/params (404) has for every account. */
export const PARAMS_BEFORE: LoginParams = { kdf: LOGIN_KDF, labels: 1 };

/**
 * The input of every passkey's PRF (WebAuthn `prf` extension, `eval.first`): one constant, so
 * the same request both signs in and unlocks, whichever passkey the user picks. The browser
 * hashes it with a WebAuthn-specific prefix before it reaches the authenticator. Requests ask for
 * todo's too (`eval.second`, legacy-labels.ts OLD_PASSKEY_PRF_INPUT), which opens a slot sealed
 * before the rename to Ensydo.
 */
export const PASSKEY_PRF_INPUT = utf8('ensydo unlock v1');

export class WrongDeviceLinkError extends Error {
  constructor() {
    super("This code didn't come from this account's other device");
    this.name = 'WrongDeviceLinkError';
  }
}

export class WrongAgentCodeError extends Error {
  constructor() {
    super("This code isn't valid (any more), or isn't for this agent");
    this.name = 'WrongAgentCodeError';
  }
}

export class WrongApiKeyError extends Error {
  constructor() {
    super("This isn't an API key of this account (any more)");
    this.name = 'WrongApiKeyError';
  }
}

/** What an API key looks like: the prefix, then 32 random bytes as base64url. */
export const API_KEY_PREFIX = 'ensydo_key_';

/** What an agent key looks like: the prefix, then 32 random bytes as base64url. */
export const AGENT_KEY_PREFIX = 'ensydo_agent_';

export class WrongSenderError extends Error {
  constructor() {
    super("This wasn't sent with the sender's key, or was changed on the way");
    this.name = 'WrongSenderError';
  }
}
