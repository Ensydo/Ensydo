/**
 * Where records with derived IDs belong (keys.ts): the personal space's are keyed with the
 * user's ID key, a list's member and habit log records with the list's ID key (ListFields.idKey).
 * Records under IDs of an earlier generation move there once (SyncEngine `rekey`): legacy derived
 * IDs (unkeyed hashes of public values, which the server could work out and match between people)
 * and IDs keyed with todo's labels (legacy-labels.ts); docs/architecture/records.md, "Derived IDs".
 */
import {
  agentRecordId,
  contactRecordId,
  deviceRecordId,
  followRecordId,
  habitLogRecordId,
  habitPrefsRecordId,
  invitedRecordId,
  expectedRecordId,
  keyRecordId,
  lookedRecordId,
  memberRecordId,
  notifyRecordId,
  ownerRecordId,
  placementRecordId,
  readRecordId,
  reminderSeenRecordId,
  seenRecordId,
  settingsRecordId,
  viewLinkRecordId,
} from './keys';
import { legacyRecordIds, oldKeyedRecordIds } from './legacy-labels';
import { isLegacyDerivedId, isOldDerivedId } from './protocol';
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

/** The types whose records have derived IDs in a list's space */
const LIST_DERIVED = new Set<Payload['type']>(['member', 'habitLog']);

/** The personal space's types whose records have derived IDs (all others have random ones) */
const PERSONAL_DERIVED = new Set<Payload['type']>([
  'key',
  'settings',
  'contact',
  'agent',
  'placement',
  'owner',
  'notify',
  'read',
  'follow',
  'reminderSeen',
  'device',
  'habitPrefs',
  'seen',
  'looked',
  'habitLog',
  'invited',
  'expected',
  'viewLink',
]);

/**
 * Whether a record may be somewhere other than where its ID should put it: one under a derived ID
 * of an earlier generation (isOldDerivedId), or a list's member or habit log record (its list's
 * ID key may have changed: two members set one at once; or its ID has todo's labels).
 */
export function mayNeedRekey(r: { id: string; payload: Payload | null }) {
  const type = r.payload?.type;
  return !!type && (isOldDerivedId(r.id) || LIST_DERIVED.has(type));
}

/**
 * The ID a record with a derived ID belongs under, from what's in it. Null: not such a record (a
 * random ID), or its list has no ID key yet. 'drop': an old copy nothing reads (a seen mark of an
 * earlier sync epoch), which just goes.
 */
export async function canonicalId(
  ctx: RekeyContext,
  r: { spaceId: string; id: string; payload: Payload },
): Promise<string | null | 'drop'> {
  const p = r.payload;
  if (r.spaceId !== ctx.personalSpace) {
    if (!LIST_DERIVED.has(p.type)) return null;
    const key = await ctx.listIdKey(r.spaceId);
    if (!key) return null;
    if (p.type === 'member') return memberRecordId(key, p.fields.user);
    if (p.type === 'habitLog')
      return habitLogRecordId(key, p.fields.habit, p.fields.user, p.fields.year);
    return null;
  }
  if (!PERSONAL_DERIVED.has(p.type) || !isOldDerivedId(r.id)) return null;
  const k = ctx.idKey;
  switch (p.type) {
    case 'key':
      return keyRecordId(k, p.spaceId, p.version);
    case 'settings':
      return settingsRecordId(k);
    case 'contact':
      return contactRecordId(k, p.fields.userId);
    case 'agent':
      return agentRecordId(k, p.fields.agentId);
    case 'placement':
      return placementRecordId(k, p.fields.list);
    case 'owner':
      return ownerRecordId(k, p.fields.list);
    case 'notify':
      return notifyRecordId(k, p.fields.list);
    case 'read':
      return readRecordId(k, p.fields.item);
    case 'follow':
      return followRecordId(k, p.fields.item);
    case 'reminderSeen':
      return reminderSeenRecordId(k, p.fields.item);
    case 'device':
      return deviceRecordId(k, p.fields.device);
    case 'habitPrefs':
      return habitPrefsRecordId(k, p.fields.habit);
    case 'habitLog':
      return habitLogRecordId(k, p.fields.habit, p.fields.user, p.fields.year);
    case 'invited':
      return invitedRecordId(k, p.fields.list, p.fields.email);
    case 'expected':
      return expectedRecordId(k, p.fields.list, p.fields.from);
    case 'viewLink':
      return viewLinkRecordId(k, p.fields.list);
    case 'seen':
    case 'looked': {
      // The epoch is in the ID only: a mark of this one moves, one of an earlier epoch (or from
      // before epochs) holds seqs of another history and goes.
      const was = isLegacyDerivedId(r.id)
        ? await legacyRecordIds[p.type](ctx.personalSpace, p.fields.space, ctx.epoch)
        : await oldKeyedRecordIds[p.type](ctx.oldIdKey, p.fields.space, ctx.epoch);
      if (was !== r.id) return 'drop';
      return (p.type === 'seen' ? seenRecordId : lookedRecordId)(k, p.fields.space, ctx.epoch);
    }
    default:
      return null;
  }
}
