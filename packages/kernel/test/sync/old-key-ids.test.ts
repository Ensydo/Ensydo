// A device with no local data, syncing against an account whose key records are still under
// earlier-generation IDs (todo's labels, or the unkeyed ones before), must read the lists in that
// first sync; else the app's housekeeping right after makes a second Inbox.
import { describe, expect, it } from 'vitest';
import { derivedId, generateKey, hashId } from '@ensydo/kernel';
import { deriveOldIdKey } from '@ensydo/kernel';
import { encryptJson } from '@ensydo/kernel';
import { inboxIdOf, keyRecordId, project } from '@ensydo/kernel';
import { createItem, createList } from '@ensydo/kernel';
import { spaceKeyId, SyncEngine } from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';
import { HttpError, MemoryStorage } from '@ensydo/kernel';

const generations: [string, (mk: Uint8Array, input: string) => Promise<string>][] = [
  [
    "todo's labels",
    async (mk, input) => hashId(await deriveOldIdKey(mk), 'todo key record', input, 0xe0, 0x1f),
  ],
  ['unkeyed', async (_mk, input) => derivedId('todo key record', input)],
];

describe('a fresh device and key records under earlier-generation IDs', () => {
  it.each(generations)('reads the lists in its first sync (%s)', async (_name, oldIdOf) => {
    const server = new FakeServer();
    const masterKey = await generateKey();
    const a = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: server.transport(),
      userId: FAKE_USER_ID,
      masterKey,
      historyHoldMs: 0,
    });
    const inbox = await createList(a, { name: 'Inbox', order: 'a0', inbox: true });
    await createItem(a, inbox, { title: 'Paint the shed', order: 'a0' });
    await a.sync();

    // The server as older builds left it: the key records under their old IDs.
    let moved = 0;
    for (const r of await a.storage.bySpace(a.personalSpace)) {
      const p = r.payload;
      if (p?.type !== 'key') continue;
      const oldId = await oldIdOf(masterKey, `${p.spaceId}:${p.version}`);
      const cur = server.records.get(`${r.spaceId}/${r.id}`)!;
      server.records.delete(`${r.spaceId}/${r.id}`);
      server.fixed.delete(`${r.spaceId}/${r.id}`);
      server.records.set(`${r.spaceId}/${oldId}`, {
        ...cur,
        id: oldId,
        ciphertext: await encryptJson(
          { spaceId: r.spaceId, id: oldId, keyId: 'master' },
          masterKey,
          p,
        ),
      });
      moved++;
    }
    expect(moved).toBeGreaterThan(0);

    // A device with nothing on it signs in.
    const storage = new MemoryStorage();
    const b = await SyncEngine.create({
      storage,
      transport: server.transport(),
      userId: FAKE_USER_ID,
      masterKey,
      historyHoldMs: 0,
    });
    await b.sync();

    // What the app's housekeeping looks at right after this sync (launch.svelte.ts inboxId).
    expect(inboxIdOf(await storage.all(), null)).toBe(inbox);
    expect((await storage.pending()).length).toBe(0);
  });
});

describe('a device in use and an older app still writing under earlier-generation IDs', () => {
  it.each(generations)('reads its lists and leaves no old copy (%s)', async (_n, oldIdOf) => {
    const server = new FakeServer();
    const masterKey = await generateKey();
    const device = () =>
      SyncEngine.create({
        storage: new MemoryStorage(),
        transport: server.transport(),
        userId: FAKE_USER_ID,
        masterKey,
        historyHoldMs: 0,
      });
    const [phone, old] = [await device(), await device()];
    await createList(phone, { name: 'Groceries', order: 'a0' });
    await phone.sync();
    await phone.sync();
    const lists = [
      await createList(old, { name: 'Trip', order: 'a1' }),
      await createList(old, { name: 'Garden', order: 'a2' }),
    ];
    await old.sync();
    // What the old app would have sent: the same key records, under their old IDs.
    const oldIds: string[] = [];
    for (const list of lists) {
      const id = await keyRecordId(old, list, 1);
      const at = `${old.personalSpace}/${id}`;
      const oldId = await oldIdOf(masterKey, `${list}:1`);
      const cur = server.records.get(at)!;
      server.records.delete(at);
      server.fixed.delete(at);
      const address = { spaceId: old.personalSpace, id: oldId, keyId: 'master' };
      const payload = (await old.storage.get(id))!.payload!;
      const ciphertext = await encryptJson(address, masterKey, payload);
      server.records.set(`${old.personalSpace}/${oldId}`, { ...cur, id: oldId, ciphertext });
      oldIds.push(oldId);
    }
    await phone.sync();
    await phone.sync();
    const names = [...project(await phone.storage.all()).lists.values()].map((l) => l.name);
    expect(names.sort()).toEqual(['Garden', 'Groceries', 'Trip']);
    // On the server each is under its new ID only.
    for (const [i, list] of lists.entries()) {
      expect(server.records.has(`${phone.personalSpace}/${oldIds[i]}`)).toBe(false);
      const id = await keyRecordId(phone, list, 1);
      expect(server.records.get(`${phone.personalSpace}/${id}`)?.ciphertext).toBeTruthy();
    }
  });
});

it('a list’s key stays on the server under its old ID until it’s there under the new one', async () => {
  const server = new FakeServer();
  const masterKey = await generateKey();
  const plain = server.transport();
  let refused = '';
  const device = () =>
    SyncEngine.create({
      storage: new MemoryStorage(),
      transport: {
        ...plain,
        push: (req) => {
          if (req.records.some((r) => r.id === refused)) throw new HttpError(400, 'invalid push');
          return plain.push(req);
        },
      },
      userId: FAKE_USER_ID,
      masterKey,
      historyHoldMs: 0,
    });
  const old = await device();
  const list = await createList(old, { name: 'Trip', order: 'a1' });
  await old.sync();
  const { personalSpace } = old;
  const id = await keyRecordId(old, list, 1);
  const oldId = await generations[0]![1](masterKey, `${list}:1`);
  const cur = server.records.get(`${personalSpace}/${id}`)!;
  server.records.delete(`${personalSpace}/${id}`);
  server.fixed.delete(`${personalSpace}/${id}`);
  server.records.set(`${personalSpace}/${oldId}`, {
    ...cur,
    id: oldId,
    ciphertext: await encryptJson(
      { spaceId: personalSpace, id: oldId, keyId: 'master' },
      masterKey,
      (await old.storage.get(id))!.payload!,
    ),
  });

  // This one moves the key, but the server doesn't take it yet.
  refused = id;
  const phone = await device();
  await phone.sync();
  await phone.sync();
  expect(server.records.has(`${personalSpace}/${id}`)).toBe(false);
  expect(server.records.get(`${personalSpace}/${oldId}`)?.ciphertext).toBeTruthy();
  // So a device that signs in meanwhile can still read the list.
  const other = await device();
  await other.sync();
  const names = [...project(await other.storage.all()).lists.values()].map((l) => l.name);
  expect(names).toEqual(['Trip']);
});

describe('an updated app with no server, its keys still under earlier-generation IDs', () => {
  it.each(generations)('opens its lists and writes to them at once (%s)', async (_n, oldIdOf) => {
    const storage = new MemoryStorage();
    const masterKey = await generateKey();
    const open = () =>
      SyncEngine.create({
        storage,
        // Never asked: this app has no account.
        transport: new FakeServer().transport(),
        userId: FAKE_USER_ID,
        masterKey,
        historyHoldMs: 0,
      });
    const before = await open();
    const list = await createList(before, { name: 'Groceries', order: 'a0' });
    // The device as the older build left it.
    let moved = 0;
    for (const r of await storage.bySpace(before.personalSpace)) {
      if (r.payload?.type !== 'key') continue;
      const id = await oldIdOf(masterKey, `${r.payload.spaceId}:${r.payload.version}`);
      await storage.modify([id], () => ({ ...r, id }));
      await storage.remove([r.id]);
      moved++;
    }
    expect(moved).toBeGreaterThan(0);
    await storage.setMeta('keyedIds', '');

    const app = await open();
    // Several parts of the app look at once: each waits until the keys are found.
    const seen = await Promise.all([1, 2, 3].map(() => app.currentKeyId(list)));
    expect(seen).toEqual(Array(3).fill(spaceKeyId(list, 1)));
    const milk = await createItem(app, list, { title: 'Milk', order: 'a0' });
    expect((await storage.get(milk))?.keyId).toBe(spaceKeyId(list, 1));
  });
});
