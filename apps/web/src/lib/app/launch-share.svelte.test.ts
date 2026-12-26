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
  type Transport,
} from '@ensydo/kernel';
import { sodium } from '@ensydo/kernel/sodium';
import { afterEach, describe, expect, it, vi } from 'vitest';

// (The real ones reach SvelteKit's runtime.)
vi.mock('../feedback.svelte', () => ({ feedback: { note: () => {}, warn: () => {} } }));
vi.mock('../uploads.svelte', () => ({
  startUpload: () => ({ progress() {}, show: async () => {}, done() {} }),
}));
const session = new Map<string, string>();
vi.stubGlobal('sessionStorage', {
  getItem: (k: string) => session.get(k) ?? null,
  setItem: (k: string, v: string) => void session.set(k, v),
  removeItem: (k: string) => void session.delete(k),
});

const { Launch } = await import('./launch.svelte');
const { setSharedFileSource, stashShare } = await import('../share');
type SharedFiles = import('../share').SharedFiles;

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
    // The Android share sheet: the user's own doing, nothing to say.
    expect(launch.focus?.fromLink).toBeUndefined();
    // After what the Inbox shows, a task just ticked off too
    expect(shared?.payload?.type === 'item' && shared.payload.fields.order > done).toBe(true);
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

describe('files shared into the Android app', () => {
  /** An engine whose uploads take as long as `put` says, with an Inbox */
  async function withInbox(put: () => Promise<void>) {
    const e = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: {
        ...offline,
        files: {
          put,
          get: async () => new Uint8Array(),
          delete: async () => {},
          copy: async () => {},
        },
      },
      userId: '00000000-0000-4000-8000-000000000001',
      masterKey: await generateKey(),
    });
    const inbox = await createList(e, {
      name: 'Inbox',
      order: orderBetween(null, null),
      inbox: true,
    });
    return { e, inbox };
  }
  const share = (id: string): SharedFiles => ({
    id,
    title: '',
    text: '',
    taskId: null,
    files: [{ path: `/shared/${id}/0-shot.jpg`, name: 'shot.jpg', type: 'image/jpeg', size: 3 }],
  });
  const never = () => new Promise<never>(() => {});

  // hb4sVXgG: the app's calls wait their turn behind every other call as it comes back, and an
  // upload takes seconds on a phone's network: neither may keep the task from opening.
  it('open their task before the app is told which one and before the upload ends', async () => {
    const { e, inbox } = await withInbox(never);
    const pending = vi.fn(async () => [share('s1')]);
    setSharedFileSource({
      pending,
      read: async () => new Uint8Array([1, 2, 3]),
      setTask: never,
      done: never,
    });
    const launch = new Launch(
      () => e,
      () => {},
      async () => [],
    );
    void launch.saveSharedFiles();
    await vi.waitFor(() => expect(launch.focus).toMatchObject({ listId: inbox, title: true }));
    const task = await e.storage.get(launch.focus!.taskId);
    expect(task?.payload?.type === 'item' && task.payload.fields.title).toBe('shot.jpg');
    expect(pending).toHaveBeenCalledTimes(1);
  });

  it("take the list that came with the app's event, and a share meanwhile once done", async () => {
    let finish = () => {};
    const { e } = await withInbox(() => new Promise<void>((r) => (finish = r)));
    const pending = vi.fn(async () => [] as SharedFiles[]);
    const done = vi.fn(async () => {});
    setSharedFileSource({
      pending,
      read: async () => new Uint8Array([1, 2, 3]),
      setTask: async () => {},
      done,
    });
    const launch = new Launch(
      () => e,
      () => {},
      async () => [],
    );
    const first = launch.saveSharedFiles([share('s1')]);
    await vi.waitFor(() => expect(launch.focus).not.toBeNull());
    expect(pending).not.toHaveBeenCalled();
    // Another share while the first goes up: the app's list again once it's attached.
    const second = launch.saveSharedFiles([share('s2')]);
    expect(launch.saveSharedFiles([share('s3')])).toBe(second);
    finish();
    await first;
    expect(done).toHaveBeenCalledWith('s1', '/shared/s1/0-shot.jpg');
    await second;
    expect(pending).toHaveBeenCalledTimes(1);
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

describe('a task opened from outside the app', () => {
  it('marks its reminder seen up to its own time, and none without one (8O5Exzuz)', async () => {
    const e = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: offline,
      userId: '00000000-0000-4000-8000-000000000001',
      masterKey: await generateKey(),
    });
    const inbox = await createList(e, { name: 'Inbox', order: 'a', inbox: true });
    const a = await createItem(e, inbox, { title: 'A', order: 'a' });
    const b = await createItem(e, inbox, { title: 'B', order: 'b' });
    const all = () => e.storage.all() as Promise<LocalRecord[]>;
    let changed = 0;
    const launch = new Launch(
      () => e,
      () => changed++,
      all,
    );
    const reminderAt = Date.now() - 60 * 60_000;
    // A widget's row, then a reminder's notification
    launch.openNative({ task: b });
    launch.openNative({ task: a, reminderAt });
    await vi.waitFor(() => expect(changed).toBe(1));
    const seen = (await all()).flatMap((r) =>
      r.payload?.type === 'reminderSeen' ? [[r.payload.fields.item, r.payload.fields.at]] : [],
    );
    expect(seen).toEqual([[a, reminderAt]]);
  });
});
