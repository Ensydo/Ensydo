import * as v from 'valibot';
import {
  contactRecordId,
  keyRecordId,
  openFromUser,
  placementRecordId,
  profileKeyRecordId,
  sealForUser,
} from './keys';
import {
  PAYLOAD_SCHEMA,
  type ContactPayload,
  type PlacementPayload,
  type ProfileFields,
  type ProfilePayload,
} from './schema';
import { oldProfileName, setFields } from './merge';
import { parseKeyId, type SyncEngine } from './sync/engine';
import { KemPublicKeySchema, MAX_SHARE_SEALED, PublicKeySchema, type UserInfo } from './protocol';
import { toBase64 } from './encoding';
import { generateKey } from './keys';

/**
 * Sharing lists (docs/architecture.md, "Sharing"): a list's key goes to another user with
 * crypto_box. Public keys come from the server, so the first one seen is remembered (trust on
 * first use), a different one later is flagged, and users can compare fingerprints.
 */

/** A 32-byte key in base64: any other length would make every push under it throw (audit 01-03). */
const KEY_B64 = 44;

/** What an invitation or a new key version carries, encrypted for the recipient. */
const ShareMessageSchema = v.object({
  spaceId: v.string(),
  /** The newest version and its key (all that older clients read) */
  version: v.pipe(v.number(), v.integer(), v.minValue(1)),
  key: v.pipe(v.string(), v.base64(), v.length(KEY_B64)),
  /**
   * (A57iWmtk) The older versions the sender has, so someone invited after a
   * key rotation reads what was written before it (and has a key to write with: the newest one
   * a device uses is the newest of an unbroken run from version 1).
   */
  keys: v.optional(
    v.pipe(
      v.array(
        v.object({
          version: v.pipe(v.number(), v.integer(), v.minValue(1)),
          key: v.pipe(v.string(), v.base64(), v.length(KEY_B64)),
        }),
      ),
      v.maxLength(1000),
    ),
  ),
  /** The list's name, for showing the invitation before joining */
  name: v.optional(v.pipe(v.string(), v.maxLength(500))),
  /** The list was made for one routine (List.forRoutine): the invitation is to that routine */
  routine: v.optional(v.boolean()),
  /**
   * The shared list it's inside, when it's shared because its parent is: members of the parent
   * join it without being asked again.
   */
  parent: v.optional(v.string()),
  /**
   * An area made from lists the recipient is in (nesting.ts foldAreas), named
   * by those lists' IDs: members of one of them join it without being asked.
   */
  holds: v.optional(v.pipe(v.array(v.string()), v.maxLength(100))),
  /**
   * (A57iWmtk) The list's owner, as the sender knows them (an invitation, also
   * from an editor), or whom the owner is handing the list to (a key from the owner). Only the
   * owner's new key versions are taken (members.ts).
   */
  owner: v.optional(v.object({ id: v.string(), publicKey: v.pipe(v.string(), v.maxLength(64)) })),
});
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

export async function getContact(engine: SyncEngine, userId: string): Promise<Contact | null> {
  const r = await engine.personalRecord(await contactRecordId(engine, userId));
  if (r?.payload?.type !== 'contact') return null;
  const f = r.payload.fields;
  return {
    userId: f.userId,
    email: f.email ?? null,
    publicKey: f.publicKey,
    kemPublicKey: f.kemPublicKey ?? null,
    verified: f.verified ?? false,
    keyEpoch: f.keyEpoch ?? 1,
  };
}

/**
 * The people this user has a contact record of, with an email: whom they shared with, were
 * invited by or share a list with. The share dialog suggests them without asking the server
 * (servers without user discovery; yHxA385P).
 */
export async function listContacts(engine: SyncEngine): Promise<Contact[]> {
  // Waits, as personalRecord does, for records under legacy IDs to have moved (rekeyPersonal).
  await engine.personalRecord('');
  const contacts: Contact[] = [];
  for (const r of await engine.storage.bySpace(engine.personalSpace)) {
    const p = r.payload;
    if (p?.type !== 'contact' || !p.fields.email) continue;
    contacts.push({
      userId: p.fields.userId,
      email: p.fields.email,
      publicKey: p.fields.publicKey,
      kemPublicKey: p.fields.kemPublicKey ?? null,
      verified: p.fields.verified ?? false,
      keyEpoch: p.fields.keyEpoch ?? 1,
    });
  }
  return contacts.sort((a, b) => a.email!.localeCompare(b.email!));
}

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
export async function checkKey(
  engine: SyncEngine,
  user: UserInfo,
): Promise<{ status: 'new' | 'known' | 'changed'; verified: boolean }> {
  const r = await engine.personalRecord(await contactRecordId(engine, user.id));
  if (r?.payload?.type !== 'contact') return { status: 'new', verified: false };
  const f = r.payload.fields;
  if (f.publicKey === user.publicKey) {
    const verified = f.verified ?? false;
    if (!user.kemPublicKey || f.kemPublicKey === user.kemPublicKey)
      return { status: 'known', verified };
    if (f.kemPublicKey || !v.is(KemPublicKeySchema, user.kemPublicKey))
      return { status: 'changed', verified: false };
    await pinKem(engine, user.id, user.kemPublicKey);
    return { status: 'known', verified };
  }
  if (!v.is(PublicKeySchema, user.publicKey)) return { status: 'changed', verified: false };
  if ((f.keyEpoch ?? 1) >= (await engine.identityEpoch()))
    return { status: 'changed', verified: false };
  await repin(engine, user);
  return { status: 'known', verified: false };
}

/** Takes a contact's first post-quantum key (checkKey). */
async function pinKem(engine: SyncEngine, userId: string, kemPublicKey: string): Promise<void> {
  const id = await contactRecordId(engine, userId);
  const next = engine.editClock();
  await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, (cur) => {
    if (cur?.type !== 'contact') throw new Error('No contact');
    return setFields(cur, { kemPublicKey }, next);
  });
}

/** Takes a contact's key after the identity reset (checkKey): only the key, not verified. */
async function repin(engine: SyncEngine, user: UserInfo): Promise<void> {
  const id = await contactRecordId(engine, user.id);
  const next = engine.editClock();
  const keyEpoch = await engine.identityEpoch();
  await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, (cur) => {
    if (cur?.type !== 'contact') throw new Error('No contact');
    return setFields(
      cur,
      {
        publicKey: user.publicKey,
        ...(v.is(KemPublicKeySchema, user.kemPublicKey) ? { kemPublicKey: user.kemPublicKey } : {}),
        verified: false,
        keyEpoch,
      },
      next,
    );
  });
}

/** Remembers (or updates) a user's key; `verified` once fingerprints were compared. */
export async function trustContact(
  engine: SyncEngine,
  user: UserInfo,
  verified: boolean,
): Promise<void> {
  const id = await contactRecordId(engine, user.id);
  const next = engine.editClock();
  const keyEpoch = await engine.identityEpoch();
  const values = {
    userId: user.id,
    email: user.email,
    publicKey: user.publicKey,
    ...(v.is(KemPublicKeySchema, user.kemPublicKey) ? { kemPublicKey: user.kemPublicKey } : {}),
    verified,
    keyEpoch,
  };
  await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, (cur) =>
    cur?.type === 'contact'
      ? setFields(cur, values, next)
      : ({
          type: 'contact',
          schema: PAYLOAD_SCHEMA,
          t: next(''),
          fields: { ...values, email: values.email ?? undefined, verified: verified || undefined },
        } as ContactPayload),
  );
}

/** Whether keys can be sealed to a user: they have both public keys (share box v2). */
export const canSeal = <T extends { publicKey?: string | null; kemPublicKey?: string | null }>(
  user: T,
): user is T & { publicKey: string; kemPublicKey: string } =>
  !!user.publicKey && !!user.kemPublicKey;

/**
 * The recipient has no post-quantum key yet (UserInfo.kemPublicKey): their app hasn't registered
 * one, so nothing can be sealed to them until it has (as with a user without any key).
 */
export class NoKemKeyError extends Error {
  constructor() {
    super('This user has no post-quantum key yet');
    this.name = 'NoKemKeyError';
  }
}

/**
 * A list's keys, encrypted for a user: an invitation or a new key version. The newest one, and
 * the older ones this device has as long as they fit (oldest left out first).
 */
export async function sealSpaceKey(
  engine: SyncEngine,
  spaceId: string,
  recipient: UserInfo,
  extra: Pick<ShareMessage, 'name' | 'parent' | 'owner' | 'holds' | 'routine'> = {},
): Promise<string> {
  const keyId = await engine.currentKeyId(spaceId);
  const version = keyId ? parseKeyId(keyId)?.version : undefined;
  const key = version ? await engine.spaceKey(spaceId, version) : undefined;
  if (!version || !key) throw new Error(`No key for list ${spaceId}`);
  const keys: { version: number; key: string }[] = [];
  for (let old = 1; old < version; old++) {
    const k = await engine.spaceKey(spaceId, old);
    if (k) keys.push({ version: old, key: await toBase64(k) });
  }
  if (!recipient.kemPublicKey) throw new NoKemKeyError();
  const to = { publicKey: recipient.publicKey, kemPublicKey: recipient.kemPublicKey };
  const { secretKey } = await engine.identity();
  const newest = { spaceId, version, key: await toBase64(key) };
  for (;;) {
    const message: ShareMessage = { ...newest, ...(keys.length ? { keys } : {}), ...extra };
    const sealed = await sealForUser(message, to, secretKey);
    if (sealed.length <= MAX_SHARE_SEALED || !keys.length) return sealed;
    keys.shift();
  }
}

/**
 * A share that opened, but whose message can never be used: not what a share carries (a key of
 * the wrong length, audit 01-03), or for another space than the share names.
 */
export class BadShareError extends Error {
  constructor(why: string) {
    super(`This share can't be used: ${why}`);
    this.name = 'BadShareError';
  }
}

/**
 * Opens a list key someone sent; throws WrongSenderError if it isn't from their key, BadShareError
 * if it's no share message or for another list.
 */
export async function openSpaceKey(
  engine: SyncEngine,
  share: { spaceId: string; sealed: string; from: UserInfo },
): Promise<ShareMessage> {
  const parsed = v.safeParse(
    ShareMessageSchema,
    await openFromUser(share.sealed, share.from.publicKey, await engine.shareIdentity()),
  );
  if (!parsed.success) throw new BadShareError(parsed.issues[0].message);
  const message = parsed.output;
  if (message.spaceId !== share.spaceId) throw new BadShareError('the key is for another list');
  // sealSpaceKey sends only versions older than the newest, each once: a sender planting one
  // newer (or a second key for one) would have the recipient write under a key only they hold.
  const older = (message.keys ?? []).map((k) => k.version);
  if (older.some((n) => n >= message.version) || new Set(older).size !== older.length)
    throw new BadShareError('it names a key version twice, or one not older than its own');
  return message;
}

/** Saves the list keys received from someone into the user's key records (the first one per version stays). */
export async function storeSpaceKey(
  engine: SyncEngine,
  message: Pick<ShareMessage, 'spaceId' | 'version' | 'key' | 'keys'>,
): Promise<void> {
  for (const { version, key } of [...(message.keys ?? []), message]) {
    const id = await keyRecordId(engine, message.spaceId, version);
    if ((await engine.personalRecord(id))?.payload?.type === 'key') continue;
    const t = engine.now();
    await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, () => ({
      type: 'key',
      schema: PAYLOAD_SCHEMA,
      spaceId: message.spaceId,
      version,
      key,
      t,
    }));
  }
}

/**
 * Saves the key a profile share brought, apart from the list keys (profileKeyRecordId; the first
 * one stays): it only ever opens that space's profile record (SyncEngine.profileKey, tD53bfvE).
 */
export async function storeProfileKey(
  engine: SyncEngine,
  message: Pick<ShareMessage, 'spaceId' | 'key'>,
): Promise<void> {
  const id = await profileKeyRecordId(engine, message.spaceId);
  if ((await engine.personalRecord(id))?.payload?.type === 'key') return;
  const t = engine.now();
  await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, () => ({
    type: 'key',
    schema: PAYLOAD_SCHEMA,
    spaceId: message.spaceId,
    version: 1,
    key: message.key,
    t,
    from: 'profile',
  }));
}

/**
 * A new key version for a list (after removing a member); the caller passes it on with
 * sealSpaceKey. Needs the server: it pulls first, so the version follows the newest one any
 * device made, and returns only once the server holds this device's key for it. If another
 * device's key took the version meanwhile (it may be from before the member was removed), it
 * rotates again to the next one (docs/decisions.md, "A key on the server never changes").
 */
export async function rotateSpaceKey(engine: SyncEngine, spaceId: string): Promise<number> {
  for (let attempt = 0; attempt < 5; attempt++) {
    await engine.sync();
    const keyId = await engine.currentKeyId(spaceId);
    const version = (keyId ? (parseKeyId(keyId)?.version ?? 0) : 0) + 1;
    const key = await toBase64(await generateKey());
    await storeSpaceKey(engine, { spaceId, version, key });
    await engine.sync();
    const r = await engine.personalRecord(await keyRecordId(engine, spaceId, version));
    if (r?.payload?.type !== 'key' || r.payload.key !== key) continue;
    if (r.seq > 0 && !r.dirty) return version;
    throw new Error(`The new key for list ${spaceId} didn't reach the server`);
  }
  throw new Error(`Couldn't rotate the key of list ${spaceId}: other devices keep rotating it`);
}

/** Keeps a list inside another one (or at the top, null) in this user's own sidebar only. */
export async function setPlacement(
  engine: SyncEngine,
  listId: string,
  parent: string | null,
): Promise<void> {
  const id = await placementRecordId(engine, listId);
  const next = engine.editClock();
  await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, (cur) =>
    cur?.type === 'placement'
      ? setFields(cur, { list: listId, parent }, next)
      : ({
          type: 'placement',
          schema: PAYLOAD_SCHEMA,
          t: next(''),
          fields: { list: listId, ...(parent === null ? {} : { parent }) },
        } as PlacementPayload),
  );
}

export type ProfileValues = Required<ProfileFields>;

/**
 * Makes sure the user's profile space (its ID from the server) has a key and a profile record,
 * so it can be shared. Safe to run on every start. A new device may make a v1 key here before
 * its first pull brought the one another device made: the server keeps the first, and this
 * device adopts it on its next sync (see SyncEngine.mergeIncoming).
 */
export async function ensureProfile(engine: SyncEngine, spaceId: string): Promise<void> {
  if (!(await engine.currentKeyId(spaceId)))
    await storeSpaceKey(engine, { spaceId, version: 1, key: await toBase64(await generateKey()) });
  if ((await engine.storage.get(spaceId))?.payload?.type === 'profile') return;
  const t = engine.now();
  await engine.write(
    { spaceId, id: spaceId, keyId: (await engine.currentKeyId(spaceId))! },
    (cur) =>
      cur?.type === 'profile'
        ? cur
        : ({
            type: 'profile',
            schema: PAYLOAD_SCHEMA,
            t,
            fields: {},
          } as ProfilePayload),
  );
}

/** Changes the user's profile (in their profile space); unchanged values are skipped. */
export async function updateProfile(
  engine: SyncEngine,
  spaceId: string,
  changes: Partial<ProfileValues>,
): Promise<void> {
  await ensureProfile(engine, spaceId);
  const keyId = (await engine.currentKeyId(spaceId))!;
  const next = engine.editClock();
  await engine.write({ spaceId, id: spaceId, keyId }, (cur) => {
    if (cur?.type !== 'profile') throw new Error('No profile');
    return setFields(cur, changes, next);
  });
}

/** Remembers which space holds a contact's profile (after they shared it). */
export async function setContactProfile(
  engine: SyncEngine,
  userId: string,
  spaceId: string,
): Promise<void> {
  const id = await contactRecordId(engine, userId);
  const cur = (await engine.personalRecord(id))?.payload;
  if (cur?.type !== 'contact' || cur.fields.profile === spaceId) return;
  // The space named before may have its key with the list keys (stored so by older builds):
  // copied apart first, so that space stays a profile's once no contact names it
  // (SyncEngine.profileSourced, tD53bfvE). Only if an app from before then named it: one this
  // app named had its key stored apart, and its version 1 key record, if any, is the list's own
  // (the server held the profile key record back from this device; YfK36e1f).
  const was = oldProfileName(cur);
  const first = was && (await engine.personalRecord(await keyRecordId(engine, was, 1)))?.payload;
  if (first && first.type === 'key')
    await storeProfileKey(engine, { spaceId: was, key: first.key });
  const next = engine.editClock();
  await engine.write({ spaceId: engine.personalSpace, id, keyId: 'master' }, (c) => {
    if (c?.type !== 'contact') throw new Error('No contact');
    return setFields(c, { profile: spaceId, profileApart: spaceId }, next);
  });
}
