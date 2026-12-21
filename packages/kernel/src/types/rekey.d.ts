import type { Payload } from './schema';
/** What working out a record's keyed ID takes. */
export interface RekeyContext {
  personalSpace: string;
  /** The user's ID key (keys.ts deriveIdKey) */
  idKey: Uint8Array;
  /** The one from before, todo's (legacy-labels.ts deriveOldIdKey), to tell seen marks' epochs */
  oldIdKey: Uint8Array;
  /** The sync epoch seen marks belong to */
  epoch: string | undefined;
  /** A list's ID key, if it has one */
  listIdKey(listId: string): Promise<Uint8Array | null>;
}
/**
 * Whether a record may be somewhere other than where its ID should put it: one under a derived ID
 * of an earlier generation (isOldDerivedId), or a list's member or habit log record (its list's
 * ID key may have changed: two members set one at once; or its ID has todo's labels).
 */
export declare function mayNeedRekey(r: { id: string; payload: Payload | null }): boolean;
/**
 * The ID a record with a derived ID belongs under, from what's in it. Null: not such a record (a
 * random ID), or its list has no ID key yet. 'drop': an old copy nothing reads (a seen mark of an
 * earlier sync epoch), which just goes.
 */
export declare function canonicalId(
  ctx: RekeyContext,
  r: {
    spaceId: string;
    id: string;
    payload: Payload;
  },
): Promise<string | null | 'drop'>;
