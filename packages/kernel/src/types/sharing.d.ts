import { BadShareError, NoKemKeyError } from '../data/sharing';
export { BadShareError, NoKemKeyError };
import * as v from 'valibot';
import { type ProfileFields } from './schema';
import { type SyncEngine } from './sync/engine';
import { type UserInfo } from './protocol';
/** What an invitation or a new key version carries, encrypted for the recipient. */
declare const ShareMessageSchema: v.ObjectSchema<
  {
    readonly spaceId: v.StringSchema<undefined>;
    /** The newest version and its key (all that older clients read) */
    readonly version: v.SchemaWithPipe<
      readonly [
        v.NumberSchema<undefined>,
        v.IntegerAction<number, undefined>,
        v.MinValueAction<number, 1, undefined>,
      ]
    >;
    readonly key: v.SchemaWithPipe<
      readonly [
        v.StringSchema<undefined>,
        v.Base64Action<string, undefined>,
        v.LengthAction<string, 44, undefined>,
      ]
    >;
    /**
     * (A57iWmtk) The older versions the sender has, so someone invited after a
     * key rotation reads what was written before it (and has a key to write with: the newest one
     * a device uses is the newest of an unbroken run from version 1).
     */
    readonly keys: v.OptionalSchema<
      v.SchemaWithPipe<
        readonly [
          v.ArraySchema<
            v.ObjectSchema<
              {
                readonly version: v.SchemaWithPipe<
                  readonly [
                    v.NumberSchema<undefined>,
                    v.IntegerAction<number, undefined>,
                    v.MinValueAction<number, 1, undefined>,
                  ]
                >;
                readonly key: v.SchemaWithPipe<
                  readonly [
                    v.StringSchema<undefined>,
                    v.Base64Action<string, undefined>,
                    v.LengthAction<string, 44, undefined>,
                  ]
                >;
              },
              undefined
            >,
            undefined
          >,
          v.MaxLengthAction<
            {
              version: number;
              key: string;
            }[],
            1000,
            undefined
          >,
        ]
      >,
      undefined
    >;
    /** The list's name, for showing the invitation before joining */
    readonly name: v.OptionalSchema<
      v.SchemaWithPipe<
        readonly [v.StringSchema<undefined>, v.MaxLengthAction<string, 500, undefined>]
      >,
      undefined
    >;
    /** The list was made for one routine (List.forRoutine): the invitation is to that routine */
    readonly routine: v.OptionalSchema<v.BooleanSchema<undefined>, undefined>;
    /**
     * The shared list it's inside, when it's shared because its parent is: members of the parent
     * join it without being asked again.
     */
    readonly parent: v.OptionalSchema<v.StringSchema<undefined>, undefined>;
    /**
     * An area made from lists the recipient is in (nesting.ts foldAreas), named
     * by those lists' IDs: members of one of them join it without being asked.
     */
    readonly holds: v.OptionalSchema<
      v.SchemaWithPipe<
        readonly [
          v.ArraySchema<v.StringSchema<undefined>, undefined>,
          v.MaxLengthAction<string[], 100, undefined>,
        ]
      >,
      undefined
    >;
    /**
     * (A57iWmtk) The list's owner, as the sender knows them (an invitation, also
     * from an editor), or whom the owner is handing the list to (a key from the owner). Only the
     * owner's new key versions are taken (members.ts).
     */
    readonly owner: v.OptionalSchema<
      v.ObjectSchema<
        {
          readonly id: v.StringSchema<undefined>;
          readonly publicKey: v.SchemaWithPipe<
            readonly [v.StringSchema<undefined>, v.MaxLengthAction<string, 64, undefined>]
          >;
        },
        undefined
      >,
      undefined
    >;
    /** (noykaVGa) An invitation: whom the owner is handing the list to, if anyone */
    readonly next: v.OptionalSchema<
      v.ObjectSchema<
        {
          readonly id: v.StringSchema<undefined>;
          readonly publicKey: v.SchemaWithPipe<
            readonly [v.StringSchema<undefined>, v.MaxLengthAction<string, 64, undefined>]
          >;
        },
        undefined
      >,
      undefined
    >;
  },
  undefined
>;
export type ShareMessage = v.InferOutput<typeof ShareMessageSchema>;
export type Contact = {
  userId: string;
  email: string | null;
  publicKey: string;
  /** Their post-quantum key, once seen (oy3ABmLw) */
  kemPublicKey: string | null;
  verified: boolean;
  /** The generation of identity keys `publicKey` is of (protocol.ts IDENTITY_EPOCH) */
  keyEpoch: number;
};
export declare function getContact(engine: SyncEngine, userId: string): Promise<Contact | null>;
/**
 * The people this user has a contact record of, with an email: whom they shared with, were
 * invited by or share a list with. The share dialog suggests them without asking the server
 * (servers without user discovery; yHxA385P).
 */
export declare function listContacts(engine: SyncEngine): Promise<Contact[]>;
/**
 * How a user's public keys compare with what this user knew: 'new', 'known', or 'changed' (warn).
 * A key remembered before the server's identity keys were reset (`keyEpoch` older than the
 * engine's identityEpoch: the identity reset, M51bVT2d) gives way to the one the server has
 * now, once and without a warning: every user's key changed then. It's remembered as the new one,
 * not verified (fingerprints changed too); a change after that warns again.
 *
 * The post-quantum key (oy3ABmLw) is pinned the same way, next to the X25519 one: the first one
 * seen is taken without a warning (also for a contact pinned before it existed, keeping
 * `verified`), a different one later is 'changed'. Keeping `verified` is safe: share box v2 mixes
 * the X25519 static secret into its key, so a server that swaps only the KEM key learns nothing
 * unless X25519 is broken too (docs/crypto.md).
 */
export declare function checkKey(
  engine: SyncEngine,
  user: UserInfo,
): Promise<{
  status: 'new' | 'known' | 'changed';
  verified: boolean;
}>;
/**
 * What `checkKey` would answer, without remembering any key: for a list, a request or a row on
 * screen. Only an action the user takes (accepting, sharing, inviting) may remember one.
 */
export declare function peekKey(
  engine: SyncEngine,
  user: UserInfo,
): Promise<{
  status: 'new' | 'known' | 'changed';
  verified: boolean;
}>;
/** Remembers (or updates) a user's key; `verified` once fingerprints were compared. */
export declare function trustContact(
  engine: SyncEngine,
  user: UserInfo,
  verified: boolean,
): Promise<void>;
/** Whether keys can be sealed to a user: they have both public keys (share box v2). */
export declare const canSeal: <
  T extends {
    publicKey?: string | null;
    kemPublicKey?: string | null;
  },
>(
  user: T,
) => user is T & {
  publicKey: string;
  kemPublicKey: string;
};
/**
 * Whether the profile space's key may be given to others: its record is on the server. Until then
 * another of the user's devices may have made one too, and that one wins; whoever got this one
 * would never read the profile. Ask right before sealing it; while it's false, the sending waits
 * for the next sync.
 */
export declare function profileKeySettled(engine: SyncEngine, spaceId: string): Promise<boolean>;
/**
 * A list's keys, encrypted for a user: an invitation or a new key version. The newest one, and
 * the older ones this device has as long as they fit (oldest left out first).
 */
export declare function sealSpaceKey(
  engine: SyncEngine,
  spaceId: string,
  recipient: UserInfo,
  extra?: Pick<ShareMessage, 'name' | 'parent' | 'owner' | 'next' | 'holds' | 'routine'>,
): Promise<string>;
/**
 * Opens a list key someone sent; throws WrongSenderError if it isn't from their key, BadShareError
 * if it's no share message or for another list.
 */
export declare function openSpaceKey(
  engine: SyncEngine,
  share: {
    spaceId: string;
    sealed: string;
    from: UserInfo;
  },
): Promise<ShareMessage>;
/** Saves the list keys received from someone into the user's key records (the first one per version stays). */
export declare function storeSpaceKey(
  engine: SyncEngine,
  message: Pick<ShareMessage, 'spaceId' | 'version' | 'key' | 'keys'>,
): Promise<void>;
/**
 * Saves the key a profile share brought, apart from the list keys (profileKeyRecordId; the first
 * one stays): it only ever opens that space's profile record (SyncEngine.profileKey, tD53bfvE).
 */
export declare function storeProfileKey(
  engine: SyncEngine,
  message: Pick<ShareMessage, 'spaceId' | 'key'>,
): Promise<void>;
/**
 * A new key version for a list (after removing a member); the caller passes it on with
 * sealSpaceKey. Needs the server: it pulls first, so the version follows the newest one any
 * device made, and returns only once the server holds this device's key for it. If another
 * device's key took the version meanwhile (it may be from before the member was removed), it
 * rotates again to the next one (docs/decisions.md, "A key on the server never changes"); so it
 * does if a higher one was there already, above a gap this one filled.
 */
export declare function rotateSpaceKey(engine: SyncEngine, spaceId: string): Promise<number>;
/** Keeps a list inside another one (or at the top, null) in this user's own sidebar only. */
export declare function setPlacement(
  engine: SyncEngine,
  listId: string,
  parent: string | null,
): Promise<void>;
export type ProfileValues = Required<ProfileFields>;
/**
 * Makes sure the user's profile space (its ID from the server) has a key and a profile record,
 * so it can be shared. Safe to run on every start. A new device may make a v1 key here before
 * its first pull brought the one another device made: the server keeps the first, and this
 * device adopts it on its next sync (see SyncEngine.mergeIncoming).
 */
export declare function ensureProfile(engine: SyncEngine, spaceId: string): Promise<void>;
/** Changes the user's profile (in their profile space); unchanged values are skipped. */
export declare function updateProfile(
  engine: SyncEngine,
  spaceId: string,
  changes: Partial<ProfileValues>,
): Promise<void>;
/** Remembers which space holds a contact's profile (after they shared it). */
export declare function setContactProfile(
  engine: SyncEngine,
  userId: string,
  spaceId: string,
): Promise<void>;
export {};
