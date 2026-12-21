import { type UserInfo } from './protocol';
import { type SyncEngine } from './sync/engine';
/**
 * Who a shared list's keys go to and come from, as the user's own devices know it, not as the
 * server says (A57iWmtk, docs/crypto.md "Sharing"). The server lists the members and their public
 * keys and relays the keys, so a server that lied could otherwise get a list's next key (sealed to
 * a member it made up) or plant one (sent from someone who doesn't own the list).
 *
 * - **The owner** (an `owner` record in the personal space, synced only between the user's own
 *   devices): themselves for the lists they made, else the owner the invitation named, or the one
 *   that owner said they hand it to. New key versions are taken only from them.
 * - **The members** (a `member` record each, in the list's own space): written by whoever invited
 *   someone and by each member on joining, with their public key. It takes the list's key to write
 *   one, so the server can't; an owner seals a new key version only to the people with one.
 */
export interface ListOwner {
  user: string;
  /** Who the owner is handing the list to, until that one's first new key version arrives */
  next: string | null;
  /**
   * The owner this user's devices knew before they took the server's word that that one left
   * (nesting.ts followHeir): their new key versions still count, and make them
   * the owner again, while the list names them (account.ts fromListOwner). Unset: none.
   */
  prior?: string;
}
/** Whom the user takes for a list's owner, or null if the user's devices never noted it. */
export declare function listOwner(engine: SyncEngine, listId: string): Promise<ListOwner | null>;
/**
 * Notes whom the user takes for a list's owner (and whom it's being handed to). `prior` (see
 * ListOwner): undefined keeps the one noted, null clears it.
 */
export declare function setListOwner(
  engine: SyncEngine,
  listId: string,
  user: string,
  next?: string | null,
  prior?: string | null,
): Promise<void>;
/**
 * Writes into a list that someone is in it with this public key (an invitation, or joining), or
 * that they were taken out (`removed`). Nothing when the list says so already, or when this
 * device has no key to write in it. Whether it wrote.
 */
export declare function vouch(
  engine: SyncEngine,
  listId: string,
  user: Pick<UserInfo, 'id' | 'publicKey'>,
  removed?: boolean,
): Promise<boolean>;
/**
 * Says in a list which version of its key this user holds (their member record's `keyVersion`),
 * so the owner's devices know when they may re-encrypt its older records (nesting.ts
 * reencryptLists): the newest this device has, where the record says less (or nothing). Writes
 * the user's own record if the list has none (as joining does); nothing once they were taken
 * out. Whether it wrote.
 */
export declare function confirmKeys(engine: SyncEngine, listId: string): Promise<boolean>;
/**
 * The newest version of a list's key someone holds, as the list says (their member record's
 * `keyVersion`, which their own devices write: confirmKeys); 0 if it doesn't say.
 */
export declare function heldVersion(
  engine: SyncEngine,
  listId: string,
  userId: string,
): Promise<number>;
/**
 * Notes in a list that this user is in it (their own member record), with their key: also when
 * the list names an older one (from before the identity reset). Whether it wrote.
 */
export declare function vouchForSelf(engine: SyncEngine, listId: string): Promise<boolean>;
/**
 * Whether the list itself says this user is in it with the public key the server gives for them
 * now (and the user's devices haven't seen another key of theirs): only then do they get a key.
 * A key the list noted before the server's identity keys were reset (`keyEpoch` older than the
 * engine's identityEpoch) gives way to the server's once, like a contact's
 * (sharing.ts checkKey): the list is told the new one where this device may write in it.
 */
export declare function vouched(
  engine: SyncEngine,
  listId: string,
  user: UserInfo,
): Promise<boolean>;
/** Whether the list names a user as in it or invited (a member record not marked removed). */
export declare function namedIn(
  engine: SyncEngine,
  listId: string,
  userId: string,
): Promise<boolean>;
/**
 * Whether the list names a user as in it or invited with the public key given for them now. Its
 * member records are written under the list's key, so a server can't make one up (tD53bfvE).
 */
export declare function namedWithKey(
  engine: SyncEngine,
  listId: string,
  user: UserInfo,
): Promise<boolean>;
/** Whether the list has a member record about a user (any key, taken out or not). */
export declare function notedIn(
  engine: SyncEngine,
  listId: string,
  userId: string,
): Promise<boolean>;
/** Whether anyone but this user was ever noted in the list (it was shared). */
export declare function everShared(engine: SyncEngine, listId: string): Promise<boolean>;
