// An agent's name goes to the people in its shared lists, but never under a key that may still lose
// to one another device made: they'd keep that key and never read the name (d34ycVJj).
import {
  createList,
  deriveIdentity,
  deriveKemIdentity,
  generateKey,
  SyncEngine,
  updateProfile,
  vouch,
} from '@ensydo/kernel';
import { expect, test, vi } from 'vitest';
import { PROFILE_SENT, PROFILE_SPACE, shareAgentProfile, type Opened } from './session.js';
import { SqliteStorage } from './storage.js';

const agent = '00000000-0000-4000-8000-000000000001';
const ann = '00000000-0000-4000-8000-000000000002';
const profile = '00000000-0000-4000-8000-0000000000aa';

test('the profile goes out only once the server has its key', async () => {
  const storage = SqliteStorage.open(':memory:');
  const engine = await SyncEngine.create({
    storage,
    transport: {
      pull: () => Promise.reject(new TypeError('offline')),
      push: () => Promise.reject(new TypeError('offline')),
    },
    userId: agent,
    masterKey: await generateKey(),
  });
  const mk = await generateKey();
  const person = {
    id: ann,
    email: 'ann@example.test',
    publicKey: (await deriveIdentity(mk)).publicKey,
    kemPublicKey: (await deriveKemIdentity(mk)).kemPublicKey,
  };
  const list = await createList(engine, { name: 'Shared', order: 'a' });
  await vouch(engine, list, person);
  await storage.setMeta(PROFILE_SPACE, profile);
  await updateProfile(engine, profile, { name: 'Helper' });
  vi.spyOn(engine, 'spaces').mockResolvedValue([{ id: list, kind: 'list', members: 2 }] as never);

  const sent: { space: string; to: string; kind: string }[] = [];
  const api = {
    members: async (space: string) => ({ members: space === list ? [person] : [], invited: [] }),
    shareKey: async (space: string, { to, kind }: { to: string; kind: string }) =>
      void sent.push({ space, to, kind }),
    removeMember: async () => {},
  } as unknown as Opened['api'];

  await shareAgentProfile({ engine, api, storage });
  expect(sent).toEqual([]);
  expect(await storage.getMeta(PROFILE_SENT)).toBeUndefined();

  // The key reaches the server, as a push leaves its record.
  const keys = (await storage.all()).filter((r) => r.payload?.type === 'key').map((r) => r.id);
  await storage.modify(keys, (r) => r && { ...r, dirty: false, seq: 7, rev: r.rev + 1 });
  await shareAgentProfile({ engine, api, storage });
  expect(sent).toEqual([{ space: profile, to: ann, kind: 'profile' }]);
  expect(await storage.getMeta(PROFILE_SENT)).toBe(`${list}:2`);
  storage.close();
});
