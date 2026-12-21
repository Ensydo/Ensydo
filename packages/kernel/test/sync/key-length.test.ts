// A list key that isn't 32 bytes is taken from a share message unchecked,
// and once stored it makes every push throw (libsodium "invalid key length") before any batch
// is sent, so nothing of the user's goes out any more, in any list.
import { describe, expect, it } from 'vitest';
import { generateKey, sealForUser } from '@ensydo/kernel';
import { toBase64 } from '@ensydo/kernel';
import { createItem, createList } from '@ensydo/kernel';
import { openSpaceKey, storeSpaceKey } from '@ensydo/kernel';
import { SyncEngine } from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';
import { MemoryStorage } from '@ensydo/kernel';

async function device() {
  const server = new FakeServer();
  const storage = new MemoryStorage();
  const engine = await SyncEngine.create({
    storage,
    transport: server.transport(),
    userId: FAKE_USER_ID,
    masterKey: await generateKey(),
    historyHoldMs: 0,
  });
  return { server, storage, engine };
}

describe('a list key of the wrong length', () => {
  it('is refused when a share message is opened', async () => {
    const { engine: bob } = await device();
    const { engine: ann } = await device();
    const bobId = await bob.identity();
    const annId = await ann.identity();
    const list = await createList(ann, { name: 'Shared', order: 'a0' });
    const short = await toBase64(new Uint8Array(16).fill(7));
    const sealed = await sealForUser(
      { spaceId: list, version: 1, key: short },
      { ...bobId, ...(await bob.kemIdentity()) },
      annId.secretKey,
    );
    await expect(
      openSpaceKey(bob, {
        spaceId: list,
        sealed,
        from: { id: 'ann', email: 'ann@example.org', publicKey: annId.publicKey },
      }),
    ).rejects.toThrow();
  });

  it("stored anyway, doesn't stop the other lists' records from going out", async () => {
    const { engine, storage } = await device();
    const shared = await createList(engine, { name: 'Shared', order: 'a0' });
    const other = await createList(engine, { name: 'Other', order: 'a1' });
    await createItem(engine, shared, { title: 'before', order: 'a0' });
    await engine.sync();
    expect(await storage.dirty()).toEqual([]);

    // What receiveShares does with the owner's "new key version" message (kind 'key').
    const short = await toBase64(new Uint8Array(16).fill(7));
    await storeSpaceKey(engine, { spaceId: shared, version: 2, key: short });
    await engine.sync().catch(() => {});
    expect(await engine.currentKeyId(shared)).toBe(`${shared}:2`);

    await createItem(engine, shared, { title: 'under the bad key', order: 'a1' });
    const elsewhere = await createItem(engine, other, { title: 'elsewhere', order: 'a0' });
    await engine.sync().catch(() => {});
    await engine.sync().catch(() => {});

    expect((await storage.get(elsewhere))?.dirty).toBe(false);
  });
});
