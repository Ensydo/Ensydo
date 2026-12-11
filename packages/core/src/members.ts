import { memberRecordId, ownerRecordId } from './keys';
import { legacyRecordIds, oldKeyedRecordIds } from './legacy-labels';
import { setFields } from './merge';
import { PAYLOAD_SCHEMA, type MemberPayload, type OwnerPayload } from './schema';
import * as v from 'valibot';
import { PublicKeySchema, type UserInfo } from './protocol';
import { checkKey } from './sharing';
import { parseKeyId, type SyncEngine } from './sync/engine';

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
   * (nesting.ts followHeir; crypto review M-C): their new key versions still count, and make them
   * the owner again, while the list names them (account.ts fromListOwner). Unset: none.
   */
  prior?: string;
}

/** Whom the user takes for a list's owner, or null if the user's devices never noted it. */
export async function listOwner(engine: SyncEngine, listId: string): Promise<ListOwner | null> {
  const r = await engine.personalRecord(await ownerRecordId(engine, listId));
  if (r?.payload?.type !== 'owner' || r.payload.fields.list !== listId) return null;
  const { user, next, prior } = r.payload.fields;
  return { user, next: next ?? null, ...(prior ? { prior } : {}) };
}

/**
 * Notes whom the user takes for a list's owner (and whom it's being handed to). `prior` (see
 * ListOwner): undefined keeps the one noted, null clears it.
 */
export async function setListOwner(
  engine: SyncEngine,
  listId: string,
  user: string,
  next: string | null = null,
  prior?: string | null,
): Promise<void> {
  const cur = await listOwner(engine, listId);
  if (
    cur?.user === user &&
    cur.next === next &&
    (prior === undefined || (cur.prior ?? null) === prior)
  )
    return;
  const id = await ownerRecordId(engine, listId);
  const clock = engine.editClock();
  const values = { list: listId, user, next, ...(prior === undefined ? {} : { prior }) };
  await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, (c) =>
    c?.type === 'owner'
      ? setFields(c, values, clock)
      : ({
          type: 'owner',
          schema: PAYLOAD_SCHEMA,
          t: clock(''),
          fields: { list: listId, user, ...(next ? { next } : {}), ...(prior ? { prior } : {}) },
        } as OwnerPayload),
  );
}

/**
 * A list's member record about a user, if the list has one: under its keyed ID, or still under an
 * earlier one (todo's labels, or legacy) where nobody who may write the list moved it yet
 * (SyncEngine `rekey`; a viewer's device can't).
 */
async function memberRecord(engine: SyncEngine, listId: string, userId: string) {
  const key = await engine.listIdKey(listId);
  const ids = [
    ...(key
      ? [await memberRecordId(key, userId), await oldKeyedRecordIds.member(key, userId)]
      : []),
    await legacyRecordIds.member(listId, userId),
  ];
  for (const r of await engine.storage.getMany(ids)) {
    if (r?.spaceId !== listId || r.payload?.type !== 'member') continue;
    const f = r.payload.fields;
    if (f.user === userId) return f;
  }
  return null;
}

/**
 * Writes into a list that someone is in it with this public key (an invitation, or joining), or
 * that they were taken out (`removed`). Nothing when the list says so already, or when this
 * device has no key to write in it. Whether it wrote.
 */
export async function vouch(
  engine: SyncEngine,
  listId: string,
  user: Pick<UserInfo, 'id' | 'publicKey'>,
  removed = false,
): Promise<boolean> {
  const cur = await memberRecord(engine, listId, user.id);
  if (cur && cur.publicKey === user.publicKey && (cur.removed ?? false) === removed) return false;
  if (!cur && removed) return false;
  return writeMember(engine, listId, { user: user.id, publicKey: user.publicKey, removed });
}

/**
 * Writes values of someone's member record in a list (a new one if there's none under its ID),
 * with the generation of identity keys its key is of (`keyEpoch`). Whether it wrote: not without
 * this list's key.
 */
async function writeMember(
  engine: SyncEngine,
  listId: string,
  given: { user: string; publicKey: string; removed?: boolean; keyVersion?: number },
): Promise<boolean> {
  const keyId = await engine.currentKeyId(listId);
  const idKey = keyId && (await engine.listIdKey(listId, { create: true }));
  if (!keyId || !idKey) return false;
  const id = await memberRecordId(idKey, given.user);
  const clock = engine.editClock();
  const values = { ...given, keyEpoch: await engine.identityEpoch() };
  const { removed, ...rest } = values;
  await engine.write({ spaceId: listId, id, keyId }, (c) =>
    c?.type === 'member'
      ? setFields(c, values, clock)
      : ({
          type: 'member',
          schema: PAYLOAD_SCHEMA,
          t: clock(''),
          fields: { ...rest, ...(removed ? { removed } : {}) },
        } as MemberPayload),
  );
  return true;
}

/**
 * Says in a list which version of its key this user holds (their member record's `keyVersion`),
 * so the owner's devices know when they may re-encrypt its older records (nesting.ts
 * reencryptLists): the newest this device has, where the record says less (or nothing). Writes
 * the user's own record if the list has none (as joining does); nothing once they were taken
 * out. Whether it wrote.
 */
export async function confirmKeys(engine: SyncEngine, listId: string): Promise<boolean> {
  const keyId = await engine.currentKeyId(listId);
  const version = keyId ? parseKeyId(keyId)?.version : undefined;
  if (!version) return false;
  const me = engine.personalSpace;
  const cur = await memberRecord(engine, listId, me);
  const { publicKey } = await engine.identity();
  if (cur?.removed) return false;
  // Also when the record names another key of this user's: one from before the identity reset.
  if ((cur?.keyVersion ?? 0) >= version && cur?.publicKey === publicKey) return false;
  const keyVersion = Math.max(version, cur?.keyVersion ?? 0);
  return writeMember(engine, listId, { user: me, publicKey, keyVersion });
}

/**
 * The newest version of a list's key someone holds, as the list says (their member record's
 * `keyVersion`, which their own devices write: confirmKeys); 0 if it doesn't say.
 */
export async function heldVersion(
  engine: SyncEngine,
  listId: string,
  userId: string,
): Promise<number> {
  const f = await memberRecord(engine, listId, userId);
  return f && !f.removed ? (f.keyVersion ?? 0) : 0;
}

/**
 * Notes in a list that this user is in it (their own member record), with their key: also when
 * the list names an older one (from before the identity reset). Whether it wrote.
 */
export async function vouchForSelf(engine: SyncEngine, listId: string): Promise<boolean> {
  const { publicKey } = await engine.identity();
  return vouch(engine, listId, { id: engine.personalSpace, publicKey });
}

/**
 * Whether the list itself says this user is in it with the public key the server gives for them
 * now (and the user's devices haven't seen another key of theirs): only then do they get a key.
 * A key the list noted before the server's identity keys were reset (`keyEpoch` older than the
 * engine's identityEpoch) gives way to the server's once, like a contact's
 * (sharing.ts checkKey): the list is told the new one where this device may write in it.
 */
export async function vouched(
  engine: SyncEngine,
  listId: string,
  user: UserInfo,
): Promise<boolean> {
  const f = await memberRecord(engine, listId, user.id);
  if (!f || f.removed) return false;
  if (f.publicKey !== user.publicKey) {
    if (!v.is(PublicKeySchema, user.publicKey)) return false;
    if ((f.keyEpoch ?? 1) >= (await engine.identityEpoch())) return false;
    const role = (await engine.spaces()).find((s) => s.id === listId)?.role;
    if (role === 'owner' || role === 'editor') await vouch(engine, listId, user);
  }
  return (await checkKey(engine, user)).status !== 'changed';
}

/** Whether the list names a user as in it or invited (a member record not marked removed). */
export async function namedIn(engine: SyncEngine, listId: string, userId: string) {
  const f = await memberRecord(engine, listId, userId);
  return f !== null && !f.removed;
}

/**
 * Whether the list names a user as in it or invited with the public key given for them now. Its
 * member records are written under the list's key, so a server can't make one up (tD53bfvE).
 */
export async function namedWithKey(engine: SyncEngine, listId: string, user: UserInfo) {
  const f = await memberRecord(engine, listId, user.id);
  return f !== null && !f.removed && f.publicKey === user.publicKey;
}

/** Whether the list has a member record about a user (any key, taken out or not). */
export async function notedIn(engine: SyncEngine, listId: string, userId: string) {
  return (await memberRecord(engine, listId, userId)) !== null;
}

/** Whether anyone but this user was ever noted in the list (it was shared). */
export async function everShared(engine: SyncEngine, listId: string): Promise<boolean> {
  return (await engine.storage.bySpace(listId)).some(
    (r) => r.payload?.type === 'member' && r.payload.fields.user !== engine.personalSpace,
  );
}
