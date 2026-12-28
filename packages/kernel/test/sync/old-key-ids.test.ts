// A device with no local data, syncing against an account whose key records are still under
// earlier-generation IDs (todo's labels, or the unkeyed ones before), must read the lists in that
// first sync; else the app's housekeeping right after makes a second Inbox.
import { describe, expect, it } from 'vitest';
import { derivedId, generateKey, hashId } from '@ensydo/kernel';
import { deriveOldIdKey } from '@ensydo/kernel';
import { encryptJson } from '@ensydo/kernel';
import { inboxIdOf } from '@ensydo/kernel';
import { createItem, createList } from '@ensydo/kernel';
import { SyncEngine } from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';
import { MemoryStorage } from '@ensydo/kernel';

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
