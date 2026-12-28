import {
  completeItem,
  createItem,
  createList,
  generateKey,
  MemoryStorage,
  NUDGE_ITEM,
  orderBetween,
  reminderTokenWith,
  SyncEngine,
  type LocalRecord,
  type SpaceInfo,
  type Transport,
} from '@ensydo/kernel';
import { sodium } from '@ensydo/kernel/sodium';
import { afterEach, describe, expect, it, vi } from 'vitest';

const session = new Map<string, string>();
vi.stubGlobal('sessionStorage', {
  getItem: (k: string) => session.get(k) ?? null,
  setItem: (k: string, v: string) => void session.set(k, v),
  removeItem: (k: string) => void session.delete(k),
});

const { Launch } = await import('./launch.svelte');
const { stashShare } = await import('../share');
const { listName } = await import('../reminder-notification');
const { m } = await import('../i18n');

const offline: Transport = {
  pull: async () => {
    throw new Error('offline');
  },
  push: async () => {
    throw new Error('offline');
  },
};

afterEach(() => session.clear());

describe('content shared into the app', () => {
  it("goes to the Inbox's end without reading every record or the Inbox's whole space (boJce3yp)", async () => {
    const e = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: offline,
      userId: '00000000-0000-4000-8000-000000000001',
      masterKey: await generateKey(),
    });
    const inbox = await createList(e, {
      name: 'Inbox',
      order: orderBetween(null, null),
      inbox: true,
    });
    const first = orderBetween(null, null);
    const done = orderBetween(first, null);
    await createItem(e, inbox, { title: 'Open', order: first });
    await completeItem(e, await createItem(e, inbox, { title: 'Just done', order: done }));
    const reads = { records: 0, all: 0, space: 0 };
    const { all, bySpace } = e.storage;
    e.storage.all = () => (reads.all++, all.call(e.storage));
    e.storage.bySpace = (id) => (reads.space++, bySpace.call(e.storage, id));
    const launch = new Launch(
      () => e,
      () => {},
      // The app's records: all of them while the workspace has none yet
      () => (reads.records++, all.call(e.storage) as Promise<LocalRecord[]>),
    );

    stashShare(new URLSearchParams({ title: 'A page', url: 'https://example.com/a' }));
    await launch.saveShared();
    expect(reads).toEqual({ records: 0, all: 0, space: 0 });

    const shared = (await all.call(e.storage)).find(
      (r) => r.payload?.type === 'item' && r.payload.fields.title.includes('A page'),
    );
    expect(shared?.spaceId).toBe(inbox);
    expect(launch.focus).toMatchObject({ listId: inbox, taskId: shared!.id });
    // From the system's share sheet: the user's own doing, nothing to say.
    expect(launch.focus?.fromLink).toBeUndefined();
    // After what the Inbox shows, a task just ticked off too
    expect(shared?.payload?.type === 'item' && shared.payload.fields.order > done).toBe(true);
  });
});

describe('which list is the Inbox', () => {
  it("is their own one, also in a reminder's text", async () => {
    const e = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: offline,
      userId: '00000000-0000-4000-8000-000000000001',
      masterKey: await generateKey(),
    });
    const party = await createList(e, { name: 'Party', order: 'a0', inbox: true });
    const spaces: SpaceInfo[] = [{ id: party, kind: 'list', role: 'editor', members: 2 }];
    await e.storage.setMeta('spaces', JSON.stringify(spaces));
    const launch = new Launch(
      () => e,
      () => {},
      () => e.storage.all(),
    );
    // None of their own here yet: what is shared waits for it, or a new one is made.
    stashShare(new URLSearchParams({ title: 'A page' }));
    await launch.saveShared(true);
    const saved = async () =>
      (await e.storage.all()).filter((r) => r.payload?.type === 'item').map((r) => r.spaceId);
    expect(await saved()).toEqual([]);
    await launch.saveShared();
    const inbox = (await e.storage.listRecords()).find((r) => r.id !== party && r.id === r.spaceId);
    expect(await saved()).toEqual([inbox!.id]);
    const name = async (id: string) => listName(e.storage, id, (await e.storage.get(id))?.payload);
    expect(await name(party)).toBe('Party');
    expect(await name(inbox!.id)).toBe(m.list_inbox());
  });
});

describe('content that came through a /share link', () => {
  it('is saved as one, so the app says so with Undo (osTSPFyK)', async () => {
    const e = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: offline,
      userId: '00000000-0000-4000-8000-000000000001',
      masterKey: await generateKey(),
    });
    await createList(e, { name: 'Inbox', order: orderBetween(null, null), inbox: true });
    const launch = new Launch(
      () => e,
      () => {},
      () => e.storage.all() as Promise<LocalRecord[]>,
    );
    stashShare(new URLSearchParams({ text: 'Buy oat milk' }), true);
    await launch.saveShared();
    expect(launch.focus).toMatchObject({ title: true, fromLink: 'Buy oat milk' });
  });
});

describe("a reminder email's link", () => {
  it('of the overdue nudge opens Today (DmxScquF)', async () => {
    const e = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: offline,
      userId: '00000000-0000-4000-8000-000000000001',
      masterKey: await generateKey(),
    });
    const key = await e.reminderKey();
    const at = Date.parse('2026-11-04T08:00:00.000Z');
    const launch = new Launch(
      () => e,
      () => {},
      async () => [],
    );
    launch.pendingReminder = { token: reminderTokenWith(await sodium(), key, NUDGE_ITEM, at), at };
    await launch.runPending([]);
    expect(launch.view).toBe('today');
    expect(launch.pendingFocus).toBeNull();
    expect(launch.pendingReminder).toBeNull();
  });
});
