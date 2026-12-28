// What sharing.ts and members.ts write and read, called directly (the flows that use them,
// nesting.ts and account.ts, are in members.test.ts): a list's keys sealed to a user and opened as
// valibot gives them, the key, placement, profile and contact records, and a list's member
// records. Also on the Rust kernel (crates/ensydo-wasm/shim, ported.txt).
import { describe, expect, it } from 'vitest';
import { toBase64 } from '@ensydo/kernel';
import {
  contactRecordId,
  generateKey,
  placementRecordId,
  profileKeyRecordId,
  WrongSenderError,
} from '@ensydo/kernel';
import {
  confirmKeys,
  everShared,
  heldVersion,
  namedIn,
  namedWithKey,
  notedIn,
  vouch,
  vouchForSelf,
  vouched,
} from '@ensydo/kernel';
import { MAX_SHARE_SEALED } from '@ensydo/kernel';
import type { UserInfo } from '../src/types/protocol';
import { createList } from '@ensydo/kernel';
import {
  BadShareError,
  NoKemKeyError,
  canSeal,
  ensureProfile,
  getContact,
  listContacts,
  openSpaceKey,
  rotateSpaceKey,
  sealSpaceKey,
  setContactProfile,
  setPlacement,
  storeProfileKey,
  storeSpaceKey,
  trustContact,
  updateProfile,
} from '@ensydo/kernel';
import { SyncEngine } from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../test-support/src/fake-server';
import { MemoryStorage } from '@ensydo/kernel';

async function device() {
  const storage = new MemoryStorage();
  const engine = await SyncEngine.create({
    storage,
    transport: new FakeServer().transport(),
    userId: FAKE_USER_ID,
    masterKey: await generateKey(),
    historyHoldMs: 0,
  });
  return { engine, storage };
}

/** A device's user as the server lists them. */
async function info(engine: SyncEngine, id: string, email: string | null): Promise<UserInfo> {
  return {
    id,
    email,
    publicKey: (await engine.identity()).publicKey,
    kemPublicKey: (await engine.kemIdentity()).kemPublicKey,
  };
}

const keyOf = async (engine: SyncEngine, list: string, version: number) =>
  toBase64((await engine.spaceKey(list, version))!);

describe('a list’s keys, sealed to a user', () => {
  it('open as sent: valibot’s output, in its schema’s order', async () => {
    const { engine: ann } = await device();
    const { engine: bob } = await device();
    const list = await createList(ann, { name: 'Groceries', order: 'a0' });
    const annInfo = await info(ann, 'ann', 'ann@example.org');
    const owner = { id: 'ann', publicKey: annInfo.publicKey };
    const sealed = await sealSpaceKey(ann, list, await info(bob, 'bob', null), {
      owner,
      name: 'Groceries',
    });
    expect(sealed.length).toBeLessThanOrEqual(MAX_SHARE_SEALED);
    const message = await openSpaceKey(bob, { spaceId: list, sealed, from: annInfo });
    expect(message).toEqual({
      spaceId: list,
      version: 1,
      key: await keyOf(ann, list, 1),
      name: 'Groceries',
      owner,
    });
    expect(Object.keys(message)).toEqual(['spaceId', 'version', 'key', 'name', 'owner']);
    // Only for the list it names, and only from the sender's key.
    await expect(openSpaceKey(bob, { spaceId: 'other', sealed, from: annInfo })).rejects.toThrow(
      new BadShareError('the key is for another list'),
    );
    const bobInfo = await info(bob, 'bob', null);
    await expect(openSpaceKey(bob, { spaceId: list, sealed, from: bobInfo })).rejects.toThrow(
      WrongSenderError,
    );
  });

  it('go to no one without a post-quantum key, and not for a list without a key', async () => {
    const { engine: ann } = await device();
    const { engine: bob } = await device();
    const list = await createList(ann, { name: 'Groceries', order: 'a0' });
    const bobInfo = await info(bob, 'bob', null);
    expect(canSeal(bobInfo)).toBe(true);
    expect(canSeal({ ...bobInfo, kemPublicKey: null })).toBe(false);
    await expect(sealSpaceKey(ann, list, { ...bobInfo, kemPublicKey: null })).rejects.toThrow(
      NoKemKeyError,
    );
    await expect(sealSpaceKey(ann, 'nope', bobInfo)).rejects.toThrow('No key for list nope');
  });

  it('carry the older versions after a rotation, the oldest left out first when it’s too long', async () => {
    const { engine: ann } = await device();
    const { engine: bob } = await device();
    const list = await createList(ann, { name: 'Groceries', order: 'a0' });
    expect(await rotateSpaceKey(ann, list)).toBe(2);
    expect(await rotateSpaceKey(ann, list)).toBe(3);
    const [annInfo, bobInfo] = [await info(ann, 'ann', null), await info(bob, 'bob', null)];
    const open = async (sealed: string) =>
      openSpaceKey(bob, { spaceId: list, sealed, from: annInfo });
    const [k1, k2, k3] = [
      await keyOf(ann, list, 1),
      await keyOf(ann, list, 2),
      await keyOf(ann, list, 3),
    ];
    const all = await open(await sealSpaceKey(ann, list, bobInfo));
    expect(all).toEqual({
      spaceId: list,
      version: 3,
      key: k3,
      keys: [
        { version: 1, key: k1 },
        { version: 2, key: k2 },
      ],
    });
    // A share box is 1161 bytes besides its message, in base64: what fits, exactly.
    const room = (MAX_SHARE_SEALED / 4) * 3 - 1161;
    const base = JSON.stringify({ spaceId: list, version: 3, key: k3, holds: [''] }).length;
    const entry = JSON.stringify({ version: 1, key: k1 }).length;
    // `,"keys":[` and `]` around one entry; a second adds `,` and its own.
    const one = room - base - (9 + entry + 1);
    const long = (n: number) => ({ holds: ['x'.repeat(n)] });
    const fitsOne = await open(await sealSpaceKey(ann, list, bobInfo, long(one)));
    expect(fitsOne.keys).toEqual([{ version: 2, key: k2 }]);
    const fitsNone = await open(await sealSpaceKey(ann, list, bobInfo, long(one + 1)));
    expect(fitsNone.keys).toBeUndefined();
    // Even with no older key left it goes out, as long as it is.
    const over = await sealSpaceKey(ann, list, bobInfo, long(room));
    expect(over.length).toBeGreaterThan(MAX_SHARE_SEALED);
    expect((await open(over)).keys).toBeUndefined();

    // Stored: the first key per version stays.
    await storeSpaceKey(bob, { ...all, keys: [{ version: 1, key: k1 }] });
    await storeSpaceKey(bob, {
      spaceId: list,
      version: 2,
      key: await toBase64(await generateKey()),
    });
    expect(await keyOf(bob, list, 1)).toBe(k1);
    expect(await keyOf(bob, list, 3)).toBe(k3);
    expect(await bob.spaceKey(list, 2)).toBeDefined();
    expect(await bob.currentKeyId(list)).toBe(`${list}:3`);
  });

  it('all go with a list deleted for good, so that nothing here opens it any more', async () => {
    const { engine, storage } = await device();
    const list = await createList(engine, { name: 'Groceries', order: 'a0' });
    expect(await rotateSpaceKey(engine, list)).toBe(2);
    await storeProfileKey(engine, { spaceId: list, key: await toBase64(await generateKey()) });
    const kept = async () =>
      (await storage.all()).filter((r) => r.payload?.type === 'key' && r.payload.spaceId === list);
    expect(await kept()).toHaveLength(3);
    await engine.sync();
    await engine.deleteSpace(list);
    await engine.sync();
    expect(await kept()).toEqual([]);
    for (const version of [1, 2]) expect(await engine.spaceKey(list, version)).toBeUndefined();
  });

  it('a profile’s key is kept apart from the list keys, the first one stays', async () => {
    const { engine } = await device();
    const key = await toBase64(await generateKey());
    await storeProfileKey(engine, { spaceId: 'prof', key });
    await storeProfileKey(engine, { spaceId: 'prof', key: await toBase64(await generateKey()) });
    const r = await engine.personalRecord(await profileKeyRecordId(engine, 'prof'));
    expect(r?.payload).toMatchObject({
      type: 'key',
      spaceId: 'prof',
      version: 1,
      key,
      from: 'profile',
    });
    expect(await engine.currentKeyId('prof')).toBeUndefined();
  });
});

describe('the user’s own records', () => {
  it('a placement, then back at the top', async () => {
    const { engine } = await device();
    const id = await placementRecordId(engine, 'list');
    await setPlacement(engine, 'list', 'parent');
    expect((await engine.personalRecord(id))?.payload).toMatchObject({
      type: 'placement',
      fields: { list: 'list', parent: 'parent' },
    });
    await setPlacement(engine, 'list', null);
    expect((await engine.personalRecord(id))?.payload).toMatchObject({
      fields: { list: 'list', parent: null },
    });
    await setPlacement(engine, 'other', null);
    const fields = (await engine.personalRecord(await placementRecordId(engine, 'other')))?.payload;
    expect(fields).toMatchObject({ fields: { list: 'other' } });
    expect(fields?.type === 'placement' && 'parent' in fields.fields).toBe(false);
  });

  it('the profile: a key and an empty record once, then only what changed', async () => {
    const { engine, storage } = await device();
    await ensureProfile(engine, 'prof');
    expect(await engine.currentKeyId('prof')).toBe('prof:1');
    const first = await storage.get('prof');
    expect(first?.payload).toMatchObject({ type: 'profile', fields: {} });
    await ensureProfile(engine, 'prof');
    expect((await storage.get('prof'))?.payload).toEqual(first?.payload);
    await updateProfile(engine, 'prof', { name: 'Ann', initials: 'A' });
    const named = await storage.get('prof');
    expect(named?.payload).toMatchObject({ fields: { name: 'Ann', initials: 'A' } });
    // An unchanged value keeps its time.
    await updateProfile(engine, 'prof', { name: 'Ann' });
    expect((await storage.get('prof'))?.payload).toEqual(named?.payload);
    await updateProfile(engine, 'prof', { initials: null });
    expect((await storage.get('prof'))?.payload).toMatchObject({
      fields: { name: 'Ann', initials: null },
    });
  });

  it('contacts: listed by email, the profile they share remembered', async () => {
    const { engine } = await device();
    const user = async (id: string, email: string | null) =>
      info((await device()).engine, id, email);
    const [cy, bo, al, none] = [
      await user('cy', 'cy@example.org'),
      await user('bo', 'Bo@example.org'),
      await user('al', 'al@example.org'),
      await user('nn', null),
    ];
    for (const u of [cy, bo, al, none]) await trustContact(engine, u, u === al);
    const listed = await listContacts(engine);
    expect(listed.map((c) => c.userId)).toEqual(['al', 'bo', 'cy']);
    expect(listed[0]).toEqual({
      userId: 'al',
      email: 'al@example.org',
      publicKey: al.publicKey,
      kemPublicKey: al.kemPublicKey,
      verified: true,
      keyEpoch: await engine.identityEpoch(),
    });
    expect(await getContact(engine, 'nn')).toMatchObject({ email: null, verified: false });
    expect(await getContact(engine, 'nobody')).toBeNull();

    await setContactProfile(engine, 'bo', 'prof-bo');
    const id = await contactRecordId(engine, 'bo');
    const r = await engine.personalRecord(id);
    expect(r?.payload).toMatchObject({ fields: { profile: 'prof-bo', profileApart: 'prof-bo' } });
    await setContactProfile(engine, 'bo', 'prof-bo');
    expect((await engine.personalRecord(id))?.payload).toEqual(r?.payload);
    // No contact, nothing to remember it with.
    await setContactProfile(engine, 'nobody', 'prof');
    expect(await getContact(engine, 'nobody')).toBeNull();
  });
});

describe('a list’s member records', () => {
  it('vouch for someone, take them out, and say which key version they hold', async () => {
    const { engine: ann } = await device();
    const { engine: bob } = await device();
    const list = await createList(ann, { name: 'Groceries', order: 'a0' });
    const bobInfo = await info(bob, 'bob', 'bob@example.org');
    const other = {
      ...bobInfo,
      publicKey: (await info((await device()).engine, 'x', null)).publicKey,
    };
    expect(await everShared(ann, list)).toBe(false);
    expect(await notedIn(ann, list, 'bob')).toBe(false);
    expect(await vouch(ann, list, bobInfo, true)).toBe(false);

    expect(await vouch(ann, list, bobInfo)).toBe(true);
    expect(await vouch(ann, list, bobInfo)).toBe(false);
    expect(await everShared(ann, list)).toBe(true);
    expect(await namedIn(ann, list, 'bob')).toBe(true);
    expect(await namedWithKey(ann, list, bobInfo)).toBe(true);
    expect(await namedWithKey(ann, list, other)).toBe(false);
    expect(await vouched(ann, list, bobInfo)).toBe(true);
    // Another key than the list names, of this generation of keys: not vouched.
    expect(await vouched(ann, list, other)).toBe(false);
    expect(await heldVersion(ann, list, 'bob')).toBe(0);

    expect(await vouch(ann, list, bobInfo, true)).toBe(true);
    expect(await namedIn(ann, list, 'bob')).toBe(false);
    expect(await notedIn(ann, list, 'bob')).toBe(true);
    expect(await vouched(ann, list, bobInfo)).toBe(false);

    // The user's own record: the key version they hold, once.
    const me = ann.personalSpace;
    expect(await confirmKeys(ann, list)).toBe(true);
    expect(await confirmKeys(ann, list)).toBe(false);
    expect(await heldVersion(ann, list, me)).toBe(1);
    expect(await vouchForSelf(ann, list)).toBe(false);
    expect(await rotateSpaceKey(ann, list)).toBe(2);
    expect(await confirmKeys(ann, list)).toBe(true);
    expect(await heldVersion(ann, list, me)).toBe(2);
  });

  it('are written only with the list’s key', async () => {
    const { engine: ann } = await device();
    const { engine: bob } = await device();
    const bobInfo = await info(bob, 'bob', null);
    expect(await vouch(ann, 'no-such-list', bobInfo)).toBe(false);
    expect(await confirmKeys(ann, 'no-such-list')).toBe(false);
    expect(await vouchForSelf(ann, 'no-such-list')).toBe(false);
    expect(await notedIn(ann, 'no-such-list', 'bob')).toBe(false);
  });
});
