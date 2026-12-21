import { describe, expect, it } from 'vitest';
import { receiveChangedShares, SHARES_RECHECK_MS } from '@ensydo/kernel';
import type { AccountApi } from '../src/types/account';
import { generateKey } from '@ensydo/kernel';
import type { PullResponse, SpaceInfo } from '../src/types/protocol';
import { SyncEngine } from '@ensydo/kernel';
import { MemoryStorage } from '@ensydo/kernel';
import type { Transport } from '../src/types/sync/transport';

const ME = '00000000-0000-4000-8000-0000000000b1';
const LIST = '00000000-0000-4000-8000-0000000000b2';

/** A server with nothing new whose pulls say `server.shares` (undefined: an older server). */
async function setup() {
  const server: { shares: string | undefined; spaces: SpaceInfo[] } = {
    shares: 'a',
    spaces: [{ id: ME, kind: 'personal', role: 'owner', members: 1 }],
  };
  const transport: Transport = {
    pull: async (): Promise<PullResponse> => ({
      spaces: server.spaces,
      records: [],
      purged: [],
      cursors: {},
      more: false,
      ...(server.shares === undefined ? {} : { shares: server.shares }),
    }),
    push: async () => ({
      accepted: [],
      conflicts: [],
      purged: [],
      deleted_spaces: [],
      refused: [],
    }),
  };
  const engine = await SyncEngine.create({
    storage: new MemoryStorage(),
    transport,
    userId: ME,
    masterKey: await generateKey(),
  });
  let fetched = 0;
  const api: AccountApi = {
    getKeys: async () => null,
    putKeys: async () => null,
    getSessionKey: async () => null,
    putSessionKey: async () => {},
    putIdentity: async () => {},
    getShares: async () => {
      fetched++;
      return [];
    },
    acceptShare: async () => true,
    declineShare: async () => {},
  };
  const receive = (seen: Parameters<typeof receiveChangedShares>[3], now = 1_000_000) =>
    receiveChangedShares(api, engine, { profiles: true }, seen, now);
  return { server, engine, receive, fetched: () => fetched };
}

describe('shares are fetched only when the pull says they changed', () => {
  it('remembers the tag a pull brought, and forgets it when a server stops sending one', async () => {
    const { server, engine } = await setup();
    await engine.sync();
    expect(await engine.sharesTag()).toBe('a');
    server.shares = '';
    await engine.sync();
    expect(await engine.sharesTag()).toBe('');
    server.shares = undefined;
    await engine.sync();
    expect(await engine.sharesTag()).toBeUndefined();
  });

  it('skips while the tag and the spaces stay the same', async () => {
    const { engine, receive, fetched } = await setup();
    await engine.sync();
    const first = await receive(undefined);
    expect(first.received).not.toBeNull();
    expect(fetched()).toBe(1);
    // An idle hour of syncs: no more fetches.
    let seen = first.seen;
    for (let i = 1; i < 60; i++) {
      await engine.sync();
      const next = await receive(seen, 1_000_000 + i * 60_000 - 1);
      expect(next.received).toBeNull();
      seen = next.seen;
    }
    expect(fetched()).toBe(1);
  });

  it('fetches when the tag changes (a share came or went)', async () => {
    const { server, engine, receive, fetched } = await setup();
    await engine.sync();
    const { seen } = await receive(undefined);
    server.shares = 'b';
    await engine.sync();
    expect((await receive(seen)).received).not.toBeNull();
    expect(fetched()).toBe(2);
  });

  it('fetches when the spaces change (a key share waits for its list)', async () => {
    const { server, engine, receive, fetched } = await setup();
    await engine.sync();
    const { seen } = await receive(undefined);
    server.spaces = [...server.spaces, { id: LIST, kind: 'list', role: 'editor', members: 2 }];
    await engine.sync();
    expect((await receive(seen)).received).not.toBeNull();
    expect(fetched()).toBe(2);
  });

  it('fetches again once the recheck is due', async () => {
    const { engine, receive, fetched } = await setup();
    await engine.sync();
    const { seen } = await receive(undefined);
    expect((await receive(seen, 1_000_000 + SHARES_RECHECK_MS)).received).not.toBeNull();
    expect(fetched()).toBe(2);
  });

  it('fetches every time from a server without the tag', async () => {
    const { server, engine, receive, fetched } = await setup();
    server.shares = undefined;
    await engine.sync();
    const first = await receive(undefined);
    expect(first.seen).toBeUndefined();
    await receive(first.seen);
    expect(fetched()).toBe(2);
  });

  it('never fetches with no shares waiting, and says there are none', async () => {
    const { server, engine, receive, fetched } = await setup();
    server.shares = '';
    await engine.sync();
    const got = await receive(undefined);
    expect(got.received).toEqual({ gotKeys: false, joined: 0, invitations: [], requests: [] });
    expect(fetched()).toBe(0);
  });
});
