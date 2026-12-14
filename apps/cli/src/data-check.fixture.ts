// An account on core's FakeServer for data-check's tests (data-check.test.ts with stand-ins for
// the kernel, data-check.kernel.test.ts with the real one).
import { readdirSync, readFileSync } from 'node:fs';
import {
  bindDevice,
  createItem,
  createList,
  encryptJson,
  generateKey,
  MemoryStorage,
  newId,
  sealForUser,
  SyncEngine,
  type IncomingShare,
  type Payload,
} from '@ensydo/core';
import { FakeServer } from '@ensydo/core/fake-server';

/** The payloads the Rust types' fixtures hold (crates/ensydo-types/fixtures/json/payload.*) */
const fixturesDir = new URL('../../../crates/ensydo-types/fixtures/json/', import.meta.url);
export const payloadFixtures = (): { name: string; payload: Payload }[] =>
  readdirSync(fixturesDir)
    .filter((f) => f.startsWith('payload.'))
    .map((f) => ({
      name: f,
      payload: JSON.parse(readFileSync(new URL(f, fixturesDir), 'utf8')) as Payload,
    }));

export interface Seeded {
  server: FakeServer;
  userId: string;
  masterKey: Uint8Array;
  /** The device's storage, with its copy of the master key (bindDevice) */
  device: MemoryStorage;
  /** A share from another user, waiting on the server */
  shares: IncomingShare[];
  listId: string;
  sharedListId: string;
  items: string[];
}

/**
 * An account as an app leaves it on the server: an own list with tasks, a list shared with the
 * user (its records under its own key), and every payload fixture in the personal space, all
 * written and pushed by the TS engine.
 */
export async function seedAccount(): Promise<Seeded> {
  const server = new FakeServer();
  const userId = server.userId;
  const masterKey = await generateKey();
  const storage = new MemoryStorage();
  const engine = await SyncEngine.create({
    storage,
    transport: server.transport(),
    userId,
    masterKey,
  });
  const listId = await createList(engine, { name: 'Groceries', order: 'a0' });
  const sharedListId = await createList(engine, { name: 'Shared', order: 'a1' });
  const items = [
    await createItem(engine, listId, { title: 'Buy milk', order: 'a0' }),
    await createItem(engine, listId, { title: 'Bread', order: 'a1', body: 'whole grain' }),
    await createItem(engine, sharedListId, { title: 'Plan the trip', order: 'a0' }),
  ];
  for (const { payload } of payloadFixtures())
    await engine.write(
      { spaceId: engine.personalSpace, id: await newId(), keyId: 'master' },
      () => payload,
    );
  await engine.sync();
  // The same ID in another space (the server keys records by both): a copy of the first task, a
  // record of its own there.
  const squatted = { spaceId: sharedListId, id: items[0]!, keyId: `${sharedListId}:1` };
  const task = await storage.get(items[0]!);
  server.records.set(`${sharedListId}/${items[0]!}`, {
    space_id: squatted.spaceId,
    id: squatted.id,
    key_id: squatted.keyId,
    seq: ++server.seq,
    ciphertext: await encryptJson(
      squatted,
      (await engine.spaceKey(sharedListId, 1))!,
      task!.payload,
    ),
  });
  // Someone else's list now, which the user is in.
  server.roles.set(sharedListId, 'editor');
  server.members.set(sharedListId, 2);

  const device = new MemoryStorage();
  await bindDevice(device, { putSessionKey: async () => {} } as never, userId, masterKey);

  // A list key someone sent, sealed to the user's identity.
  const other = await SyncEngine.create({
    storage: new MemoryStorage(),
    transport: new FakeServer(undefined, '00000000-0000-4000-8000-000000000002').transport(),
    userId: '00000000-0000-4000-8000-000000000002',
    masterKey: await generateKey(),
  });
  const [me, them] = [await engine.shareIdentity(), await other.shareIdentity()];
  const spaceId = await newId();
  const sealed = await sealForUser(
    { spaceId, version: 1, key: 'a2V5a2V5a2V5a2V5a2V5a2V5a2V5a2V5a2V5a2U=' },
    me,
    them.secretKey,
  );
  const shares: IncomingShare[] = [
    {
      id: 'share-1',
      spaceId,
      kind: 'invite',
      from: { id: other.personalSpace, email: null, publicKey: them.publicKey },
      sealed,
    },
  ];
  return { server, userId, masterKey, device, shares, listId, sharedListId, items };
}
