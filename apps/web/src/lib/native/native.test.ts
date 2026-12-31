import {
  completeItem,
  createArea,
  createItem,
  createList,
  setPlacement,
  updateList,
  type SpaceInfo,
  generateKey,
  MemoryStorage,
  moveTree,
  orderBetween,
  SyncEngine,
  type LocalRecord,
  type Transport,
} from '@ensydo/kernel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueueEntry } from './bridge';

const queue: QueueEntry[] = [];
const acked: string[] = [];
vi.mock('./bridge', () => ({
  native: {
    available: true,
    queue: async () => [...queue],
    ack: async (qids: string[]) => void acked.push(...qids),
  },
}));
vi.mock('../report', () => ({ reportError: () => {} }));

const { applyQueue } = await import('./queue');
const { buildSnapshot } = await import('./snapshot');

const offline: Transport = {
  pull: async () => {
    throw new Error('offline');
  },
  push: async () => {
    throw new Error('offline');
  },
};

async function engine() {
  return SyncEngine.create({
    storage: new MemoryStorage(),
    transport: offline,
    userId: '00000000-0000-4000-8000-000000000001',
    masterKey: await generateKey(),
  });
}

const item = async (e: SyncEngine, id: string) => {
  const p = (await e.storage.get(id))?.payload;
  if (p?.type !== 'item') throw new Error('no item');
  return p.fields;
};

const at = Date.now();

describe('the native queue', () => {
  let e: SyncEngine;
  let inbox: string;
  let work: string;
  const records = () => e.storage.all() as Promise<LocalRecord[]>;

  beforeEach(async () => {
    queue.length = 0;
    acked.length = 0;
    // One at a time, as Web Locks do.
    let chain = Promise.resolve<unknown>(null);
    vi.stubGlobal('navigator', {
      locks: {
        request: (_: string, f: () => Promise<unknown>) => (chain = chain.then(f, f)),
      },
    });
    e = await engine();
    inbox = await createList(e, { name: 'Inbox', order: orderBetween(null, null), inbox: true });
    work = await createList(e, { name: 'Work', order: orderBetween(null, null) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('ticks off and acknowledges, each once', async () => {
    const a = await createItem(e, inbox, { title: 'A', order: 'a' });
    const b = await createItem(e, inbox, { title: 'B', order: 'b' });
    queue.push(
      { qid: 'q1', at, type: 'done', itemId: a },
      { qid: 'q2', at, type: 'done', itemId: b },
    );
    expect(await applyQueue(e, false, records)).toBe(2);
    expect((await item(e, a)).completedAt).toBeTruthy();
    expect((await item(e, b)).completedAt).toBeTruthy();
    expect(acked).toEqual(['q1', 'q2']);

    // The ack got lost: the same entries again change nothing.
    expect(await applyQueue(e, false, records)).toBe(0);
    expect(acked).toEqual(['q1', 'q2', 'q1', 'q2']);
  });

  it("moves a repeating task on once per occurrence: a second Done for one it's past is a no-op", async () => {
    const pill = await createItem(e, inbox, {
      title: 'Pill',
      order: 'a',
      start: { date: '2030-01-10', time: '09:00' },
      repeat: { freq: 'daily', interval: 1 },
    });
    queue.push(
      { qid: 'q1', at, type: 'done', itemId: pill, occ: '2030-01-10' },
      // Its ack was lost, or the 10th was done on another device too.
      { qid: 'q2', at, type: 'done', itemId: pill, occ: '2030-01-10' },
      { qid: 'q3', at, type: 'done', itemId: pill, occ: '2030-01-11' },
    );
    expect(await applyQueue(e, false, records)).toBe(3);
    expect((await item(e, pill)).start).toEqual({ date: '2030-01-12', time: '09:00' });
  });

  it('keeps an add for the Inbox until the first sync is through, one for a list goes in', async () => {
    const fresh = await engine();
    const lists = () => fresh.storage.listRecords();
    const home = await createList(fresh, { name: 'Home', order: 'a' });
    // (However old it is by then.)
    const long = at - 8 * 24 * 60 * 60 * 1000;
    queue.push(
      { qid: 'q1', id: 'milk', at: long, type: 'add', title: 'Milk' },
      { qid: 'q2', id: 'lamp', at, type: 'add', title: 'Lamp', list: home },
    );
    expect(await applyQueue(fresh, false, lists)).toBe(1);
    expect(acked).toEqual(['q2']);
    expect((await fresh.storage.get('lamp'))?.spaceId).toBe(home);
    expect(await lists()).toHaveLength(1);

    const own = await createList(fresh, { name: 'Inbox', order: 'b', inbox: true });
    await fresh.storage.setMeta('pulledAll', '1');
    queue.pop();
    expect(await applyQueue(fresh, false, lists)).toBe(1);
    expect((await fresh.storage.get('milk'))?.spaceId).toBe(own);
    expect(acked).toEqual(['q2', 'q1']);
  });

  it('makes the Inbox for an add without an account, or where the account has none', async () => {
    for (const local of [true, false]) {
      const fresh = await engine();
      if (!local) await fresh.storage.setMeta('pulledAll', '1');
      queue.splice(0, queue.length, {
        qid: `q-${local}`,
        id: 'milk',
        at,
        type: 'add',
        title: 'Milk',
      });
      expect(await applyQueue(fresh, local, () => fresh.storage.listRecords())).toBe(1);
      const [inbox, ...more] = await fresh.storage.listRecords();
      expect(more).toEqual([]);
      expect((await fresh.storage.get('milk'))?.spaceId).toBe(inbox!.id);
    }
  });

  it('waits for a task this device has no copy of yet', async () => {
    queue.push({ qid: 'q1', at, type: 'done', itemId: 'not-here-yet' });
    expect(await applyQueue(e, false, records)).toBe(0);
    expect(acked).toEqual([]);
    // But not forever.
    queue[0] = { ...queue[0]!, at: at - 8 * 24 * 60 * 60 * 1000 };
    expect(await applyQueue(e, false, records)).toBe(1);
    expect(acked).toEqual(['q1']);
  });

  it('keeps an entry that failed for a passing reason, and the ones after it, in order', async () => {
    const modify = e.storage.modify.bind(e.storage);
    let broken = true;
    e.storage.modify = async (...args) => {
      if (broken) throw Object.assign(new Error('closed'), { name: 'DatabaseClosedError' });
      return modify(...args);
    };
    queue.push(
      { qid: 'q1', at, type: 'add', title: 'Captured' },
      { qid: 'q2', at, type: 'add', title: 'Next' },
    );
    expect(await applyQueue(e, false, records)).toBe(0);
    expect(await applyQueue(e, false, records)).toBe(0);
    expect(acked).toEqual([]);
    broken = false;
    expect(await applyQueue(e, false, records)).toBe(2);
    expect(acked).toEqual(['q1', 'q2']);
    const titles = (await records()).flatMap((r) =>
      r.payload?.type === 'item' ? [r.payload.fields.title] : [],
    );
    expect(titles.sort()).toEqual(['Captured', 'Next']);
    expect(await e.storage.getMeta('nativeTries')).toBe('{}');
  });

  it('drops an entry that fails every time, after a few tries', async () => {
    e.storage.modify = async () => {
      throw new Error('broken');
    };
    queue.push({ qid: 'q1', at, type: 'add', title: 'Never' });
    for (let i = 0; i < 4; i++) expect(await applyQueue(e, false, records)).toBe(0);
    expect(acked).toEqual([]);
    expect(await applyQueue(e, false, records)).toBe(1);
    expect(acked).toEqual(['q1']);
  });

  it('keeps what was added while locked in an app updated but not opened since, until it unlocks', async () => {
    // No ID key here yet (keys.ts): the derived IDs an add looks up (the settings' default
    // reminder) need an unlock first. However many background runs come before it, none is lost.
    const mk = await generateKey();
    const storage = new MemoryStorage();
    const opts = { storage, transport: offline, userId: '00000000-0000-4000-8000-000000000001' };
    await createList(await SyncEngine.create({ ...opts, masterKey: mk }), {
      name: 'Inbox',
      order: 'a',
      inbox: true,
    });
    // Its ID key kept as the build before had it (todo's, `idKey`), none under the current one.
    await storage.setMeta('idKey2', '');
    const locked = await SyncEngine.create(opts);
    const all = () => storage.all() as Promise<LocalRecord[]>;
    queue.push({ qid: 'q1', at, type: 'add', title: 'Added from the widget' });
    for (let i = 0; i < 8; i++) expect(await applyQueue(locked, false, all)).toBe(0);
    expect(acked).toEqual([]);
    locked.unlock(mk);
    expect(await applyQueue(locked, false, all)).toBe(1);
    expect(acked).toEqual(['q1']);
    const titles = (await all()).flatMap((r) =>
      r.payload?.type === 'item' ? [r.payload.fields.title] : [],
    );
    expect(titles).toEqual(['Added from the widget']);
  });

  it('adds a task as the add bar does; what was picked in the dialog wins', async () => {
    queue.push(
      { qid: 'q1', at, type: 'add', title: 'Call Bob ~work #phone !high' },
      {
        qid: 'q2',
        at,
        type: 'add',
        title: 'Pay rent tomorrow',
        start: '2030-01-02T09:30',
        list: work,
      },
      { qid: 'q3', at, type: 'add', title: 'Inbox thing', list: 'gone' },
    );
    expect(await applyQueue(e, false, records)).toBe(3);
    const items = (await records()).flatMap((r) =>
      r.payload?.type === 'item' ? [{ listId: r.spaceId, ...r.payload.fields }] : [],
    );
    const bob = items.find((i) => i.title === 'Call Bob');
    expect(bob).toMatchObject({ listId: work, tags: ['phone'], priority: 3 });
    // Date words stay in the title when a date was picked, as in the app.
    const rent = items.find((i) => i.title === 'Pay rent tomorrow');
    expect(rent).toMatchObject({ listId: work, start: { date: '2030-01-02', time: '09:30' } });
    expect(items.find((i) => i.title === 'Inbox thing')?.listId).toBe(inbox);
  });

  it('never adds to an area: "~work" is the list Work, also with an area of that name', async () => {
    const area = await createArea(e, { name: 'Work', order: orderBetween(null, null) });
    await setPlacement(e, work, area);
    queue.push(
      { qid: 'q1', at, type: 'add', title: 'Call Bob ~work' },
      // Picked when it was a list, say: an area isn't a place for a task.
      { qid: 'q2', at, type: 'add', title: 'Picked', list: area },
    );
    expect(await applyQueue(e, false, records)).toBe(2);
    const items = (await records()).flatMap((r) =>
      r.payload?.type === 'item' ? [{ listId: r.spaceId, ...r.payload.fields }] : [],
    );
    expect(items.find((i) => i.title === 'Call Bob')?.listId).toBe(work);
    expect(items.find((i) => i.title === 'Picked')?.listId).toBe(inbox);
  });

  it('links the title to a shared link, after reading tags and dates from it', async () => {
    queue.push(
      {
        qid: 'q1',
        at,
        type: 'add',
        title: 'A [big] page #web',
        link: 'https://example.com/a',
        body: 'From a friend',
      },
      { qid: 'q2', at, type: 'add', title: 'Note', body: 'more text' },
    );
    expect(await applyQueue(e, false, records)).toBe(2);
    const items = (await records()).flatMap((r) =>
      r.payload?.type === 'item' ? [r.payload.fields] : [],
    );
    expect(items.find((i) => i.title.includes('big'))).toMatchObject({
      title: '[A (big) page](https://example.com/a)',
      body: 'From a friend',
      tags: ['web'],
    });
    expect(items.find((i) => i.title === 'Note')).toMatchObject({ body: 'more text' });
  });

  it("adds at the Inbox's end without reading its whole space or every record (boJce3yp)", async () => {
    const [b, c, z] = [
      orderBetween(null, null),
      orderBetween('a1', null),
      orderBetween('a9', null),
    ];
    await createItem(e, inbox, { title: 'Open', order: b });
    const recent = await createItem(e, inbox, { title: 'Just done', order: c });
    await completeItem(e, recent);
    const old = await createItem(e, inbox, { title: 'Long done', order: z });
    await completeItem(e, old, new Date(at - 60 * 24 * 60 * 60 * 1000));
    const reads = { all: 0, space: 0 };
    const { all, bySpace } = e.storage;
    e.storage.all = () => (reads.all++, all.call(e.storage));
    e.storage.bySpace = (id) => (reads.space++, bySpace.call(e.storage, id));
    queue.push(
      { qid: 'q1', at, type: 'add', title: 'From quick add' },
      { qid: 'q2', at, type: 'add', title: 'From the widget ~work' },
      { qid: 'q3', at, type: 'add', title: 'Right after' },
    );
    // As the app and the background page call it: the lists' records only
    expect(await applyQueue(e, false)).toBe(3);
    expect(reads).toEqual({ all: 0, space: 0 });
    e.storage.all = all;
    const items = (await records()).flatMap((r) =>
      r.payload?.type === 'item' ? [{ listId: r.spaceId, ...r.payload.fields }] : [],
    );
    const order = (title: string) => items.find((i) => i.title === title)!.order;
    // After what the list shows (a task just ticked off too), and in the order they came
    expect(order('From quick add') > c).toBe(true);
    expect(order('Right after') > order('From quick add')).toBe(true);
    expect(items.find((i) => i.title === 'From the widget')?.listId).toBe(work);
  });

  it('adds a page once, also when the app closed before it was noted and it was moved since', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    queue.push(
      { qid: 'q1', at, type: 'add', id, title: 'A page' },
      { qid: 'q2', at, type: 'edit', itemId: id, start: '2030-01-07' },
    );
    const set = e.storage.setMeta.bind(e.storage);
    e.storage.setMeta = async (key, value) => {
      if (key === 'nativeApplied') throw new Error('the app was closed');
      return set(key, value);
    };
    await expect(applyQueue(e, false)).rejects.toThrow('the app was closed');
    e.storage.setMeta = set;
    const moved = await moveTree(e, id, work);
    expect(await applyQueue(e, false)).toBe(2);
    expect(acked).toEqual(['q1', 'q2']);
    const items = (await records()).filter((r) => r.payload?.type === 'item');
    expect(items.map((r) => r.id)).toEqual([moved]);
    expect((await item(e, moved)).start).toEqual({ date: '2030-01-07', time: null });
    // Ticked off, after the move.
    queue.splice(0, 2, { qid: 'q3', at, type: 'done', itemId: id });
    expect(await applyQueue(e, false)).toBe(1);
    expect((await item(e, moved)).completedAt).toBeTruthy();
    // Its Undo, after the move: into the trash.
    queue.splice(0, 1, { qid: 'q4', at, type: 'trash', itemId: id });
    expect(await applyQueue(e, false)).toBe(1);
    expect((await item(e, moved)).deletedAt).toBeTruthy();
  });

  it('adds a page the first time without reading every record, also over marks it cannot read', async () => {
    await e.storage.setMeta('addsBegun', '{oops');
    let reads = 0;
    const { all } = e.storage;
    e.storage.all = () => (reads++, all.call(e.storage));
    const id = '11111111-1111-4111-8111-111111111111';
    queue.push({ qid: 'q1', at, type: 'add', id, title: 'A page' });
    expect(await applyQueue(e, false)).toBe(1);
    expect(reads).toBe(0);
    expect((await item(e, id)).title).toBe('A page');
  });

  it("saves the extension's page as it is, under its ID, then edits or trashes it", async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const other = '22222222-2222-4222-8222-222222222222';
    queue.push(
      {
        qid: 'q1',
        at,
        type: 'add',
        id,
        title: 'Top 10 #1 tomorrow',
        literal: true,
        link: 'https://example.com/top',
        // Queued by an extension from an older version: the start date under its old name
        due: '2030-01-02',
      },
      { qid: 'q2', at, type: 'edit', itemId: id, due: null },
      { qid: 'q3', at, type: 'add', id: other, title: 'Other', literal: true },
      { qid: 'q4', at, type: 'trash', itemId: other },
      // Applied once only, even if its ack was lost.
      { qid: 'q5', at, type: 'add', id, title: 'Top 10 #1 tomorrow', literal: true },
    );
    expect(await applyQueue(e, false, records)).toBe(5);
    const saved = await item(e, id);
    expect(saved).toMatchObject({
      title: '[Top 10 #1 tomorrow](https://example.com/top)',
      start: null,
    });
    expect(saved.tags ?? []).toEqual([]);
    expect((await item(e, other)).deletedAt).toBeTruthy();
    const items = (await records()).filter((r) => r.payload?.type === 'item');
    expect(items).toHaveLength(2);
  });
});

describe('the snapshot', () => {
  it("lists the lists a task can go into, by area in the sidebar's order, never an area", async () => {
    const e = await engine();
    const inbox = await createList(e, { name: 'Inbox', order: 'a', inbox: true });
    const home = await createArea(e, { name: 'Home', order: 'b' });
    const work = await createArea(e, { name: 'Work', order: 'c' });
    const groceries = await createList(e, { name: 'Groceries', order: 'd' });
    await setPlacement(e, groceries, home);
    // Shared along with its area: its parent is on the list.
    const plans = await createList(e, { name: 'Groceries', order: 'e' });
    await updateList(e, plans, { parent: work });
    // No area: in the user's first own area.
    const loose = await createList(e, { name: 'Loose', order: 'f' });
    // Shared with the user alone.
    const theirs = await createList(e, { name: 'Theirs', order: 'g' });
    const spaces = [
      { id: work, kind: 'list', role: 'owner', members: 2 },
      { id: plans, kind: 'list', role: 'owner', members: 2 },
      { id: theirs, kind: 'list', role: 'editor', members: 2 },
    ] as SpaceInfo[];

    const s = buildSnapshot((await e.storage.all()) as LocalRecord[], { spaces });
    expect(s.lists).toEqual([
      { id: inbox, name: 'Inbox', inbox: true },
      { id: groceries, name: 'Groceries', inbox: false, area: 'Home' },
      { id: loose, name: 'Loose', inbox: false, area: 'Home' },
      { id: plans, name: 'Groceries', inbox: false, area: 'Work' },
      { id: theirs, name: 'Theirs', inbox: false, area: 'Shared with you' },
    ]);
  });

  it('names no area while there is one place for lists', async () => {
    const e = await engine();
    const inbox = await createList(e, { name: 'Inbox', order: 'a', inbox: true });
    await createArea(e, { name: 'Personal', order: 'b' });
    const groceries = await createList(e, { name: 'Groceries', order: 'c' });
    expect(buildSnapshot((await e.storage.all()) as LocalRecord[]).lists).toEqual([
      { id: inbox, name: 'Inbox', inbox: true },
      { id: groceries, name: 'Groceries', inbox: false },
    ]);
  });

  it("has Today's and overdue tasks, and the lists with the Inbox first", async () => {
    const e = await engine();
    const work = await createList(e, { name: 'Work', order: 'a' });
    const inbox = await createList(e, { name: 'Inbox', order: 'b', inbox: true });
    const now = new Date(2030, 0, 10, 8, 0);
    await createItem(e, work, {
      title: 'Standup',
      order: 'a',
      start: { date: '2030-01-10', time: '09:00' },
      reminders: [0],
    });
    await createItem(e, inbox, {
      title: 'Late',
      order: 'b',
      start: { date: '2030-01-08', time: null },
    });
    await createItem(e, inbox, {
      title: 'Later',
      order: 'c',
      start: { date: '2030-01-11', time: null },
    });
    await createItem(e, inbox, {
      title: 'Done',
      order: 'd',
      start: { date: '2030-01-10', time: null },
      completedAt: now.toISOString(),
    });

    const records = (await e.storage.all()) as LocalRecord[];
    const s = buildSnapshot(records, { now: +now });
    expect(s.lists.map((l) => l.id)).toEqual([inbox, work]);
    expect(s.today.map((t) => t.title)).toEqual(['Late', 'Standup']);
    expect(s.today[0]?.late).toBe(true);
  });

  it('has the links of open tasks for the extension, by link', async () => {
    const e = await engine();
    const inbox = await createList(e, { name: 'Inbox', order: 'a', inbox: true });
    const open = await createItem(e, inbox, {
      title: '[A page](https://example.com/a)',
      order: 'a',
    });
    await createItem(e, inbox, {
      title: '[Done page](https://example.com/b)',
      order: 'b',
      completedAt: new Date().toISOString(),
    });
    await createItem(e, inbox, { title: 'No link', order: 'c' });
    const s = buildSnapshot((await e.storage.all()) as LocalRecord[]);
    expect(s.links).toEqual({ 'https://example.com/a': open });
  });
});
