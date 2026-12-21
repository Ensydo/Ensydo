// Key blob

/** A password account's blob unlocks with a separate passphrase, which the CLI can't ask for. */
export class NotPasswordAccountError extends Error {
  constructor() {
    super('This account unlocks with a separate passphrase');
    this.name = 'NotPasswordAccountError';
  }
}

/** The key blob was set up (or changed) elsewhere while this device was saving its own. */
export class KeysConflictError extends Error {
  constructor() {
    super('The keys were set up elsewhere meanwhile');
    this.name = 'KeysConflictError';
  }
}
/** The device copy of the session's local key (Base64), next to the sealed master key */
export const DEVICE_COPY = 'sessionKeyCopy';

/** The invitation was withdrawn (or answered on another device) meanwhile. */
export class ShareGoneError extends Error {
  constructor() {
    super('accept: 404');
    this.name = 'ShareGoneError';
  }
}

/**
 * This device is in the list already, holds another key for a version of the list the invitation
 * names, its key records for the list may hold one a profile share brought
 * (SyncEngine.profileSourced: from before such keys were stored apart), it holds keys
 * of the list none of which the invitation names, or it holds an old version 1 the invitation's
 * versions don't reach. Joining would write under a key the server, or a former member, may
 * know: refused, nothing stored.
 */
export class KeyConflictError extends Error {
  constructor() {
    super('This device holds another key for this list');
    this.name = 'KeyConflictError';
  }
}

/** Shares are fetched again after this long even with the tag unchanged (a safety net). */
export const SHARES_RECHECK_MS = 60 * 60 * 1000;
