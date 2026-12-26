import { describe, expect, it } from 'vitest';
import { generateKey } from '@ensydo/kernel';
import { reencryptLists } from '@ensydo/kernel';
import type { SharingApi } from '../src/types/nesting';
import type { ViewLinkCreate, ViewLinkInfo, ViewPage } from '../src/types/protocol';
import { createComment, createItem, createList } from '@ensydo/kernel';
import { sodium } from '@ensydo/kernel/sodium';
import { parseKeyId, SyncEngine } from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../test-support/src/fake-server';
import { MemoryStorage } from '@ensydo/kernel';
import { project } from '@ensydo/kernel';
import {
  createViewLink,
  maintainViewLinks,
  newViewLink,
  openViewLink,
  openViewRecords,
  sealViewLink,
  setViewLinkExpiry,
  setViewLinkLayout,
  turnOffViewLink,
  viewLinkOf,
  viewLinkSecret,
  viewLinkUrl,
  ViewLinkError,
} from '@ensydo/kernel';
import type { LinkSharer, ViewLinkContent } from '../src/types/view-links';

/** A blob's content for the sealing tests */
const content = (list: string, link: string): ViewLinkContent => ({
  list,
  link,
  owner: FAKE_USER_ID,
  keys: [{ version: 1, key: 'AAAA' }],
  people: [{ id: FAKE_USER_ID, name: 'Ann' }],
});

const L = '00000000-0000-4000-8000-0000000000a1';
const L2 = '00000000-0000-4000-8000-0000000000a2';
const K = '00000000-0000-4000-8000-0000000000c1';

describe('sealing a link', () => {
  it('opens with its secret, as the link and list it was sealed for', async () => {
    const { secret } = await newViewLink();
    const sealed = await sealViewLink(secret, content(L, K));
    const key = (await viewLinkSecret(`#${secret}`))!;
    expect(await openViewLink(key, sealed, { space: L, link: K })).toEqual(content(L, K));
  });

  it("opens a blob sealed with todo's label before (an unreleased build's links), still bound to its link", async () => {
    const { secret } = await newViewLink();
    const key = (await viewLinkSecret(secret))!;
    const s = await sodium();
    const nonce = s.randombytes_buf(s.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
    const ct = s.crypto_aead_xchacha20poly1305_ietf_encrypt(
      JSON.stringify(content(L, K)),
      `todo view link v1\0${L}\0${K}`,
      null,
      nonce,
      key,
    );
    const sealed = s.to_base64(new Uint8Array([...nonce, ...ct]), s.base64_variants.ORIGINAL);
    expect(await openViewLink(key, sealed, { space: L, link: K })).toEqual(content(L, K));
    await expect(openViewLink(key, sealed, { space: L2, link: K })).rejects.toThrow(ViewLinkError);
    // New blobs are sealed with Ensydo's.
    const now = s.from_base64(
      await sealViewLink(secret, content(L, K)),
      s.base64_variants.ORIGINAL,
    );
    expect(() =>
      s.crypto_aead_xchacha20poly1305_ietf_decrypt(
        null,
        now.subarray(nonce.length),
        `todo view link v1\0${L}\0${K}`,
        now.subarray(0, nonce.length),
        key,
      ),
    ).toThrow();
  });

  it('is bound to its list and link: another blob or another secret does not open', async () => {
    const { secret } = await newViewLink();
    const other = (await newViewLink()).secret;
    const sealed = await sealViewLink(secret, content(L, K));
    const key = (await viewLinkSecret(secret))!;
    // The server says it's another list's or another link's: the AAD doesn't match.
    await expect(openViewLink(key, sealed, { space: L2, link: K })).rejects.toThrow(ViewLinkError);
    await expect(openViewLink(key, sealed, { space: L, link: L2 })).rejects.toThrow(ViewLinkError);
    await expect(
      openViewLink((await viewLinkSecret(other))!, sealed, { space: L, link: K }),
    ).rejects.toThrow(ViewLinkError);
    // A changed byte.
    const s = await sodium();
    const bytes = s.from_base64(sealed, s.base64_variants.ORIGINAL);
    bytes[30] = bytes[30]! ^ 1;
    await expect(
      openViewLink(key, s.to_base64(bytes, s.base64_variants.ORIGINAL), { space: L, link: K }),
    ).rejects.toThrow(ViewLinkError);
  });

  it("refuses a blob that names another list inside than its AAD's", async () => {
    // Sealed by a device that put another list in: the AAD names L, the content L2.
    const { secret } = await newViewLink();
    const s = await sodium();
    const key = (await viewLinkSecret(secret))!;
    const nonce = s.randombytes_buf(24);
    const ct = s.crypto_aead_xchacha20poly1305_ietf_encrypt(
      JSON.stringify(content(L2, K)),
      new TextEncoder().encode(`todo view link v1\0${L}\0${K}`),
      null,
      nonce,
      key,
    );
    const sealed = s.to_base64(new Uint8Array([...nonce, ...ct]), s.base64_variants.ORIGINAL);
    await expect(openViewLink(key, sealed, { space: L, link: K })).rejects.toThrow(ViewLinkError);
  });

  it('reads the secret only from a whole fragment', async () => {
    const { token, secret } = await newViewLink();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(viewLinkUrl('https://x.test/', token, secret)).toBe(
      `https://x.test/s/${token}#${secret}`,
    );
    expect(await viewLinkSecret('')).toBeNull();
    expect(await viewLinkSecret(`#${secret.slice(0, 30)}`)).toBeNull();
    expect(await viewLinkSecret(`#${secret}`)).toHaveLength(32);
  });
});

/**
 * One user with a list on a fake server, and a fake link API as the real server keeps links (it
 * hides a link once it expired by its own clock, `serverAheadMs` ahead of this device's)
 */
async function setUp(serverAheadMs = 0) {
  const server = new FakeServer();
  const links = new Map<string, ViewLinkCreate & { removed?: boolean }>();
  const live = (id: string) => {
    const l = links.get(id);
    return l && (!l.expiresAt || Date.parse(l.expiresAt) > Date.now() + serverAheadMs)
      ? l
      : undefined;
  };
  const base = server.transport();
  const engine = await SyncEngine.create({
    storage: new MemoryStorage(),
    // As the server: a list with a live link says so in the pull.
    transport: {
      ...base,
      pull: async (cursors) => {
        const page = await base.pull(cursors);
        return {
          ...page,
          spaces: page.spaces.map((sp) => (live(sp.id) ? { ...sp, link: true as const } : sp)),
        };
      },
    },
    userId: FAKE_USER_ID,
    masterKey: await generateKey(),
    historyHoldMs: 0,
  });
  const api: SharingApi = {
    members: async () => ({ members: [], invited: [] }),
    shareKey: async () => {},
    removeMember: async () => {},
    makeOwner: async () => {},
    rekeyed: async () => {},
    getShares: async () => [],
    acceptShare: async () => true,
    declineShare: async () => {},
  };
  const s: LinkSharer = {
    engine,
    api,
    me: FAKE_USER_ID,
    people: async () => [{ id: FAKE_USER_ID, name: 'Ann', initials: 'A', color: '' }],
    links: {
      get: async (id) => {
        const l = live(id);
        return l ? ({ id: l.id, expiresAt: l.expiresAt, createdAt: '' } as ViewLinkInfo) : null;
      },
      create: async (id, req) => void links.set(id, req),
      update: async (id, req) => {
        const l = live(id);
        if (!l) return false;
        links.set(id, {
          ...l,
          ...(req.sealed ? { sealed: req.sealed } : {}),
          ...(req.expiresAt !== undefined ? { expiresAt: req.expiresAt } : {}),
        });
        return true;
      },
      remove: async (id) => void links.delete(id),
    },
  };
  const list = await createList(engine, { name: 'Trip', order: 'a' });
  const task = await createItem(engine, list, { title: 'Tickets', order: 'a' });
  await createComment(engine, task, { body: 'Booked', author: FAKE_USER_ID });
  // (The second pull names the list the first push made.)
  await engine.sync();
  await engine.sync();
  /** What a viewer with the link sees: the blob opened, the list's records as the server has them */
  const view = async (secret: string) => {
    const l = links.get(list)!;
    const opened = await openViewLink((await viewLinkSecret(secret))!, l.sealed, {
      space: list,
      link: l.id,
    });
    const s = await sodium();
    const records: ViewPage['records'] = [...server.records.values()]
      .filter((r) => r.space_id === list && r.ciphertext)
      .map((r) => ({
        id: r.id,
        key_id: r.key_id,
        seq: r.seq,
        ciphertext: s.to_base64(r.ciphertext!, s.base64_variants.ORIGINAL),
      }));
    return { content: opened, view: project(await openViewRecords(opened, records)) };
  };
  const version = async () => parseKeyId((await engine.currentKeyId(list))!)!.version;
  return { server, links, engine, s, list, task, view, version };
}

describe('a list’s link', () => {
  it('seals the list’s keys and names for the server, and keeps the secret for the owner', async () => {
    const { s, links, engine, list, view } = await setUp();
    const { token, secret } = await createViewLink(s, list, null);
    expect(links.get(list)!.token).toBe(token);
    // The server never gets the secret.
    expect(JSON.stringify(links.get(list))).not.toContain(secret);
    const kept = await viewLinkOf(engine, list);
    expect(kept).toMatchObject({ list, token, secret, expiresAt: null, off: false });
    const { content, view: v } = await view(secret);
    expect(content.people).toEqual([{ id: FAKE_USER_ID, name: 'Ann', initials: 'A' }]);
    expect(content.keys.map((k) => k.version)).toEqual([1]);
    const tasks = [...v.tasks.values()];
    expect(tasks.map((t) => t.title)).toEqual(['Tickets']);
    expect(tasks[0]!.comments.map((c) => c.body)).toEqual(['Booked']);
    // Records that only belong in the personal space never come through a link.
    expect(v.lists.map((l) => l.name)).toEqual(['Trip']);
  });

  it('shows the list as its owner picked, and again sealed when that changes', async () => {
    const { s, engine, list, view } = await setUp();
    const { secret } = await createViewLink(s, list, null, 'board');
    expect((await view(secret)).content.layout).toBe('board');
    expect(await viewLinkOf(engine, list)).toMatchObject({ layout: 'board' });
    await setViewLinkLayout(s, list, 'list');
    expect((await view(secret)).content.layout).toBe('list');
    expect(await viewLinkOf(engine, list)).toMatchObject({ layout: 'list' });
    // Kept with the link: sealing again (a new name, a key) keeps it.
    expect(await maintainViewLinks(s)).toBe(0);
    expect((await view(secret)).content.layout).toBe('list');
  });

  it('without a pick, shows the list as the list is laid out (no layout in the blob)', async () => {
    const { s, list, view } = await setUp();
    const { secret } = await createViewLink(s, list, null);
    expect((await view(secret)).content.layout).toBeUndefined();
  });

  it('is only the owner’s to make', async () => {
    const { s, server, list } = await setUp();
    server.roles.set(list, 'editor');
    await s.engine.sync();
    await expect(createViewLink(s, list, null)).rejects.toThrow();
  });

  it('is sealed again after a key rotation, so it reads what is written under the new key', async () => {
    const { s, engine, list, view, version } = await setUp();
    const { secret } = await createViewLink(s, list, null);
    // Someone removed: a new key version (nesting.ts rotateFor, through rotateListKey's path).
    const { rotateListKey } = await import('@ensydo/kernel');
    await rotateListKey(s, list);
    expect(await version()).toBe(2);
    await createItem(engine, list, { title: 'Hotel', order: 'b' });
    await engine.sync();
    expect([...(await view(secret)).view.tasks.values()].map((t) => t.title)).toEqual(['Tickets']);
    expect(await maintainViewLinks(s)).toBe(1);
    const after = await view(secret);
    expect(after.content.keys.map((k) => k.version)).toEqual([1, 2]);
    expect([...after.view.tasks.values()].map((t) => t.title).sort()).toEqual(['Hotel', 'Tickets']);
    // Nothing changed since: nothing to seal.
    expect(await maintainViewLinks(s)).toBe(0);
    // Re-encrypting isn't held up by the link, and the link still reads it all afterwards.
    expect(await reencryptLists(s)).toBeGreaterThan(0);
    await engine.sync();
    expect([...(await view(secret)).view.tasks.values()].map((t) => t.title).sort()).toEqual([
      'Hotel',
      'Tickets',
    ]);
  });

  it('turned off: gone from the server, and the list gets a new key the old link never had', async () => {
    const { s, links, engine, list, version } = await setUp();
    const { secret } = await createViewLink(s, list, null);
    const old = links.get(list)!;
    await turnOffViewLink(s, list);
    expect(links.has(list)).toBe(false);
    expect(await version()).toBe(2);
    expect(await viewLinkOf(engine, list)).toMatchObject({ off: true, rekeyed: true, secret: '' });
    // What the old blob holds doesn't open what's written now.
    await createItem(engine, list, { title: 'Hotel', order: 'b' });
    await engine.sync();
    const opened = await openViewLink((await viewLinkSecret(secret))!, old.sealed, {
      space: list,
      link: old.id,
    });
    expect(opened.keys.map((k) => k.version)).toEqual([1]);
    // Nothing more to do for it.
    expect(await maintainViewLinks(s)).toBe(0);
  });

  it('expired: the owner’s next device to sync turns it off and rotates the key', async () => {
    const { s, links, engine, list, version } = await setUp();
    await createViewLink(s, list, new Date(Date.now() + 60_000).toISOString());
    await setViewLinkExpiry(s, list, new Date(Date.now() + 1000).toISOString());
    // Not yet: sealed as it is already.
    expect(await maintainViewLinks(s)).toBe(0);
    expect(links.has(list)).toBe(true);
    expect(await maintainViewLinks(s, Date.now() + 2000)).toBe(1);
    expect(links.has(list)).toBe(false);
    expect(await version()).toBe(2);
    expect(await viewLinkOf(engine, list)).toMatchObject({ off: true, rekeyed: true });
  });

  it('gone from the server without this device turning it off: noted, and the key rotated', async () => {
    // Turned off on another device (which rotates too; one more version does no harm), or a
    // turn-off here that stopped right after the server deleted it.
    const { s, links, engine, list, version } = await setUp();
    await createViewLink(s, list, null);
    links.delete(list);
    await engine.sync();
    expect(await maintainViewLinks(s)).toBe(1);
    expect(await viewLinkOf(engine, list)).toMatchObject({ off: true, rekeyed: true });
    expect(await version()).toBe(2);
    expect(await maintainViewLinks(s)).toBe(0);
  });

  it('expired by the server’s clock while this device’s is behind: the key still rotates', async () => {
    // The server is two minutes ahead; the link expires in one minute by this device's clock.
    const { s, engine, list, version } = await setUp(120_000);
    await createViewLink(s, list, new Date(Date.now() + 60_000).toISOString());
    await engine.sync();
    expect(await maintainViewLinks(s)).toBe(1);
    expect(await viewLinkOf(engine, list)).toMatchObject({ off: true, rekeyed: true });
    expect(await version()).toBe(2);
  });

  it('a new seal the server refuses (the link is gone): the key rotates too', async () => {
    const { s, links, engine, list, version } = await setUp();
    await createViewLink(s, list, null);
    // The last pull still said there was a link; it's gone when the new blob (a new name) goes up.
    await engine.sync();
    links.delete(list);
    s.people = async () => [{ id: FAKE_USER_ID, name: 'Anna', initials: 'A', color: '' }];
    expect(await maintainViewLinks(s)).toBe(1);
    expect(await viewLinkOf(engine, list)).toMatchObject({ off: true, rekeyed: true });
    expect(await version()).toBe(2);
  });

  it('finishes the rotation a turn-off left undone', async () => {
    const { s, engine, list, version } = await setUp();
    await createViewLink(s, list, null);
    const rotate = s.api.members;
    // Offline right after the server deleted it: the rotation fails.
    s.api.members = async () => {
      throw new Error('offline');
    };
    await expect(turnOffViewLink(s, list)).rejects.toThrow();
    expect(await viewLinkOf(engine, list)).toMatchObject({ off: true, rekeyed: false });
    s.api.members = rotate;
    expect(await maintainViewLinks(s)).toBe(1);
    expect(await version()).toBe(2);
    expect(await viewLinkOf(engine, list)).toMatchObject({ rekeyed: true });
  });

  it('a new link comes after the new key for the one before', async () => {
    const { s, engine, list, version } = await setUp();
    await createViewLink(s, list, null);
    const rotate = s.api.members;
    s.api.members = async () => {
      throw new Error('offline');
    };
    await expect(turnOffViewLink(s, list)).rejects.toThrow();
    await expect(createViewLink(s, list, null)).rejects.toThrow();
    s.api.members = rotate;
    await createViewLink(s, list, null);
    expect(await version()).toBe(2);
    expect(await viewLinkOf(engine, list)).toMatchObject({ off: false, rekeyed: false });
  });

  it('a new link in place of one that expired, or is gone, comes after a new key too', async () => {
    const { s, engine, list, links, version } = await setUp();
    await createViewLink(s, list, new Date(Date.now() - 1000).toISOString());
    const create = s.links.create;
    // Deleted on the server too, whose clock may still call it live.
    s.links.create = async (id, req) => {
      expect(links.has(id)).toBe(false);
      return create(id, req);
    };
    await createViewLink(s, list, null);
    expect(await version()).toBe(2);
    links.delete(list);
    await createViewLink(s, list, null);
    expect(await version()).toBe(3);
    expect(await viewLinkOf(engine, list)).toMatchObject({ off: false, rekeyed: false });
  });
});
