import {
  completeItem,
  createItem,
  createList,
  generateKey,
  localCrypto,
  MemoryStorage,
  moveTree,
  newId,
  NUDGE_ITEM,
  orderBetween,
  RecordTooLargeError,
  reminderTokenWith,
  SyncEngine,
  type LocalRecord,
  type SpaceInfo,
  type Transport,
} from '@ensydo/kernel';
import { sodium } from '@ensydo/kernel/sodium';
import { afterEach, describe, expect, it, vi } from 'vitest';

const session = new Map<string, string>();
const local = new Map<string, string>();
const stubbed = (kept: Map<string, string>) => ({
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => void kept.set(k, v),
  removeItem: (k: string) => void kept.delete(k),
});
vi.stubGlobal('sessionStorage', stubbed(session));
vi.stubGlobal('localStorage', stubbed(local));

const { Launch } = await import('./launch.svelte');
const { changeKept, keptShares, peekShare, stashShare } = await import('../share');
const { useLocalSealer } = await import('../sealed-local');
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

afterEach(() => {
  session.clear();
  local.clear();
  useLocalSealer(null);
});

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
      () => false,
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

/** An account whose first sync is through, and a start of the app in a tab */
const account = async () => {
  const c = await localCrypto();
  useLocalSealer({ c, k: c.key(c.newKey()) });
  const e = await SyncEngine.create({
    storage: new MemoryStorage(),
    transport: offline,
    userId: '00000000-0000-4000-8000-000000000001',
    masterKey: await generateKey(),
  });
  await createList(e, { name: 'Inbox', order: 'a0', inbox: true });
  await e.storage.setMeta('pulledAll', '1');
  const tab = () =>
    new Launch(
      () => e,
      () => {},
      () => e.storage.all(),
      () => false,
    );
  const titles = async () =>
    (await e.storage.all())
      .flatMap((r) => (r.payload?.type === 'item' ? [r.payload.fields.title] : []))
      .sort();
  return { e, tab, titles };
};

describe('content kept until the Inbox is there', () => {
  it('is saved once by two tabs', async () => {
    const { tab, titles } = await account();
    await changeKept(() => [{ title: 'Kept', text: '', url: '' }]);
    await Promise.all([tab().saveShared(), tab().saveShared()]);
    expect(await titles()).toEqual(['Kept']);
  });

  it('is saved once, also when the app closed right after and it was moved since', async () => {
    const { e, tab, titles } = await account();
    const work = await createList(e, { name: 'Work', order: 'a1' });
    const id = '00000000-0000-4000-8000-0000000000aa';
    const share = { id, title: 'Kept', text: '', url: '' };
    await changeKept(() => [share]);
    await tab().saveShared();
    // The app closed before it was taken off what's kept; another device moved the task.
    const moved = await moveTree(e, id, work);
    await changeKept(() => [share]);
    const next = tab();
    await next.saveShared();
    expect(await titles()).toEqual(['Kept']);
    expect(next.focus).toMatchObject({ listId: work, taskId: moved });
  });

  it('is not lost when another tab keeps more while it is saved', async () => {
    const { e, tab, titles } = await account();
    await changeKept(() => [{ title: 'First', text: '', url: '' }]);
    const modify = e.storage.modify.bind(e.storage);
    let more: Promise<unknown> | undefined;
    e.storage.modify = async (...args) => {
      more ??= changeKept((kept) => [...kept, { title: 'Second', text: '', url: '' }]);
      return modify(...args);
    };
    await tab().saveShared();
    await more;
    await tab().saveShared();
    expect(await titles()).toEqual(['First', 'Second']);
  });
});

describe('content that is saved', () => {
  it('is one task, also when the app closes right after', async () => {
    const { tab, titles } = await account();
    const share = () => stashShare(new URLSearchParams({ title: 'A page' }));
    share();
    const clear = vi.spyOn(sessionStorage, 'removeItem').mockImplementation(() => {
      throw new Error('closed');
    });
    await expect(tab().saveShared()).rejects.toThrow('closed');
    clear.mockRestore();
    await tab().saveShared();
    expect(await titles()).toEqual(['A page']);
    share();
    await tab().saveShared();
    expect(await titles()).toEqual(['A page', 'A page']);
  });

  it('is kept when it is too large, and holds up none of the others', async () => {
    const { tab, titles } = await account();
    const large = { title: 'Large', text: 'x'.repeat(600_000), url: '', id: await newId() };
    const other = { title: 'Other', text: '', url: '', id: await newId() };
    await changeKept(() => [large, other]);
    stashShare(new URLSearchParams({ title: 'A page' }));
    const launch = tab();
    await expect(launch.saveShared()).rejects.toThrow(RecordTooLargeError);
    expect(await titles()).toEqual(['A page', 'Other']);
    // Said once, not after every sync.
    await launch.saveShared();
    expect(peekShare()).toBeNull();
    expect(keptShares()).toEqual([large]);
  });

  it('is said to be too large once, not after every sync', async () => {
    const { tab, titles } = await account();
    stashShare(new URLSearchParams({ title: 'Large', text: 'x'.repeat(600_000) }));
    const launch = tab();
    await expect(launch.saveShared()).rejects.toThrow(RecordTooLargeError);
    await launch.saveShared();
    expect(await titles()).toEqual([]);
    expect(peekShare()?.title).toBe('Large');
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
    const start = () =>
      new Launch(
        () => e,
        () => {},
        () => e.storage.all(),
        () => false,
      );
    let launch = start();
    // None of their own here yet: what is shared waits for it, also when the app closes, and none
    // is made before the first sync is through.
    stashShare(new URLSearchParams({ title: 'A page' }));
    await launch.saveShared(true);
    expect(peekShare()).not.toBeNull();
    const c = await localCrypto();
    useLocalSealer({ c, k: c.key(c.newKey()) });
    await launch.saveShared(true);
    expect(peekShare()).toBeNull();
    expect([...local.values()].join()).not.toContain('A page');
    launch = start();
    await launch.saveShared();
    await expect(launch.inboxId()).rejects.toThrow('no first sync yet');
    const saved = async () =>
      (await e.storage.all()).filter((r) => r.payload?.type === 'item').map((r) => r.spaceId);
    expect(await saved()).toEqual([]);
    // Nor before that sync has settled that there is none.
    await e.storage.setMeta('pulledAll', '1');
    await launch.saveShared();
    expect(await saved()).toEqual([]);
    const me = { id: e.personalSpace, kind: 'personal', role: 'owner', members: 1, inbox: '' };
    await e.storage.setMeta('spaces', JSON.stringify([...spaces, me]));
    await launch.saveShared();
    await launch.saveShared();
    const inbox = (await e.storage.listRecords()).find((r) => r.id !== party && r.id === r.spaceId);
    expect(await saved()).toEqual([inbox!.id]);
    const name = async (id: string) => listName(e.storage, id, (await e.storage.get(id))?.payload);
    expect(await name(party)).toBe('Party');
    expect(await name(inbox!.id)).toBe(m.list_inbox());
  });
});

it("a new account's Inbox is made as soon as the server says there is nothing yet", async () => {
  const e = await SyncEngine.create({
    storage: new MemoryStorage(),
    transport: offline,
    userId: '00000000-0000-4000-8000-000000000001',
    masterKey: await generateKey(),
  });
  const launch = new Launch(
    () => e,
    () => {},
    () => e.storage.all(),
    () => false,
  );
  await expect(launch.inboxId()).rejects.toThrow('no first sync yet');
  const id = await launch.inboxId(true);
  expect(await launch.inboxId()).toBe(id);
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
      () => false,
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
      () => false,
    );
    launch.pendingReminder = { token: reminderTokenWith(await sodium(), key, NUDGE_ITEM, at), at };
    await launch.runPending([]);
    expect(launch.view).toBe('today');
    expect(launch.pendingFocus).toBeNull();
    expect(launch.pendingReminder).toBeNull();
  });
});
