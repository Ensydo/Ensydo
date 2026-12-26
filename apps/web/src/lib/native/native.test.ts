import {
  checkInOnce,
  createHabit,
  completeItem,
  createArea,
  createItem,
  createList,
  createSection,
  setPlacement,
  updateList,
  type SpaceInfo,
  generateKey,
  MemoryStorage,
  NUDGE_ITEM,
  orderBetween,
  SyncEngine,
  type LocalRecord,
  type Transport,
} from '@ensydo/kernel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueueEntry } from './bridge';
import { nudgeText } from '../nudge-text';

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
const { buildSnapshot, finished } = await import('./snapshot');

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

  it('ticks off, snoozes and acknowledges, each once', async () => {
    const a = await createItem(e, inbox, { title: 'A', order: 'a' });
    const b = await createItem(e, inbox, { title: 'B', order: 'b' });
    const until = at + 15 * 60_000;
    queue.push(
      { qid: 'q1', at, type: 'done', itemId: a },
      { qid: 'q2', at, type: 'snooze', itemId: b, until },
    );
    expect(await applyQueue(e, records)).toBe(2);
    expect((await item(e, a)).completedAt).toBeTruthy();
    expect((await item(e, b)).snoozedUntil).toBe(new Date(until).toISOString());
    expect(acked).toEqual(['q1', 'q2']);

    // The ack got lost: the same entries again change nothing.
    expect(await applyQueue(e, records)).toBe(0);
    expect(acked).toEqual(['q1', 'q2', 'q1', 'q2']);
  });

  it("marks a snoozed reminder seen up to its own time, not the phone's clock (8O5Exzuz)", async () => {
    const a = await createItem(e, inbox, { title: 'A', order: 'a' });
    const b = await createItem(e, inbox, { title: 'B', order: 'b' });
    const until = at + 15 * 60_000;
    const fireAt = at - 60 * 60_000;
    queue.push(
      { qid: 'q1', at, type: 'snooze', itemId: a, until, fireAt },
      // Queued by an app from before that
      { qid: 'q2', at, type: 'snooze', itemId: b, until },
    );
    expect(await applyQueue(e, records)).toBe(2);
    const seen = (await records()).flatMap((r) =>
      r.payload?.type === 'reminderSeen' ? [[r.payload.fields.item, r.payload.fields.at]] : [],
    );
    expect(Object.fromEntries(seen)).toEqual({ [a]: fireAt, [b]: at });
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
    expect(await applyQueue(e, records)).toBe(3);
    expect((await item(e, pill)).start).toEqual({ date: '2030-01-12', time: '09:00' });
  });

  it('waits for a task this device has no copy of yet', async () => {
    queue.push({ qid: 'q1', at, type: 'done', itemId: 'not-here-yet' });
    expect(await applyQueue(e, records)).toBe(0);
    expect(acked).toEqual([]);
    // But not forever.
    queue[0] = { ...queue[0]!, at: at - 8 * 24 * 60 * 60 * 1000 };
    expect(await applyQueue(e, records)).toBe(1);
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
    expect(await applyQueue(e, records)).toBe(0);
    expect(await applyQueue(e, records)).toBe(0);
    expect(acked).toEqual([]);
    broken = false;
    expect(await applyQueue(e, records)).toBe(2);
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
    for (let i = 0; i < 4; i++) expect(await applyQueue(e, records)).toBe(0);
    expect(acked).toEqual([]);
    expect(await applyQueue(e, records)).toBe(1);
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
    for (let i = 0; i < 8; i++) expect(await applyQueue(locked, all)).toBe(0);
    expect(acked).toEqual([]);
    locked.unlock(mk);
    expect(await applyQueue(locked, all)).toBe(1);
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
    expect(await applyQueue(e, records)).toBe(3);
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

  it("dates a watch's task from Today or Upcoming unless its title names a date", async () => {
    queue.push(
      { qid: 'q1', at, type: 'add', title: 'Buy milk', orStart: '2030-01-02' },
      { qid: 'q2', at, type: 'add', title: 'Dentist on 2030-03-04', orStart: '2030-01-02' },
      { qid: 'q3', at, type: 'add', title: 'Plain' },
      { qid: 'q4', at, type: 'add', title: 'Odd', orStart: 'soon' },
    );
    expect(await applyQueue(e, records)).toBe(4);
    const items = (await records()).flatMap((r) =>
      r.payload?.type === 'item' ? [{ listId: r.spaceId, ...r.payload.fields }] : [],
    );
    const milk = items.find((i) => i.title === 'Buy milk');
    expect(milk).toMatchObject({ listId: inbox, start: { date: '2030-01-02', time: null } });
    // A spoken date wins over the page's, and its words leave the title as in quick add.
    expect(items.find((i) => i.title === 'Dentist')?.start?.date).toBe('2030-03-04');
    expect(items.find((i) => i.title === 'Plain')?.start ?? null).toBeNull();
    expect(items.find((i) => i.title === 'Odd')?.start ?? null).toBeNull();
  });

  it('gives no page date to a watch task whose title names a deadline', async () => {
    queue.push({ qid: 'q1', at, type: 'add', title: 'Taxes {2030-04-30}', orStart: '2030-01-02' });
    expect(await applyQueue(e, records)).toBe(1);
    const taxes = (await records()).flatMap((r) =>
      r.payload?.type === 'item' ? [r.payload.fields] : [],
    )[0];
    expect(taxes?.deadline?.date).toBe('2030-04-30');
    expect(taxes?.start ?? null).toBeNull();
  });

  it('never adds to an area: "~work" is the list Work, also with an area of that name', async () => {
    const area = await createArea(e, { name: 'Work', order: orderBetween(null, null) });
    await setPlacement(e, work, area);
    queue.push(
      { qid: 'q1', at, type: 'add', title: 'Call Bob ~work' },
      // Picked when it was a list, say: an area isn't a place for a task.
      { qid: 'q2', at, type: 'add', title: 'Picked', list: area },
    );
    expect(await applyQueue(e, records)).toBe(2);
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
    expect(await applyQueue(e, records)).toBe(2);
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
    expect(await applyQueue(e)).toBe(3);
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
    expect(await applyQueue(e, records)).toBe(5);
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
      { id: work, role: 'owner', members: 2 },
      { id: plans, role: 'owner', members: 2 },
      { id: theirs, role: 'editor', members: 2 },
    ] as SpaceInfo[];

    const s = buildSnapshot((await e.storage.all()) as LocalRecord[], { spaces, reminders: false });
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

  it("has Today's and overdue tasks, upcoming reminders, and the lists with the Inbox first", async () => {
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
    const done = await createItem(e, inbox, {
      title: 'Done',
      order: 'd',
      start: { date: '2030-01-10', time: null },
      completedAt: now.toISOString(),
    });

    const records = (await e.storage.all()) as LocalRecord[];
    const s = buildSnapshot(records, { now: +now, nudgeText });
    expect(s.lists.map((l) => l.id)).toEqual([inbox, work]);
    expect(s.today.map((t) => t.title)).toEqual(['Late', 'Standup']);
    expect(s.today[0]?.late).toBe(true);
    expect(s.reminders.filter((r) => !r.nudge)).toEqual([
      expect.objectContaining({
        title: 'Standup',
        at: +new Date(2030, 0, 10, 9, 0),
        local: '2030-01-10T09:00',
        floating: true,
      }),
    ]);
    // The overdue nudge every morning at 9:00 (DmxScquF): what's overdue then, as if nothing
    // were done until then (today's Standup is overdue tomorrow); no buttons, a tap opens Today.
    const nudges = s.reminders.filter((r) => r.nudge);
    expect(nudges).toHaveLength(35);
    expect(nudges.slice(0, 2)).toEqual([
      {
        id: NUDGE_ITEM,
        at: +new Date(2030, 0, 10, 9, 0),
        local: '2030-01-10T09:00',
        floating: true,
        title: '1 overdue',
        body: 'Late',
        habit: false,
        occ: '2030-01-10',
        test: true,
        nudge: true,
      },
      expect.objectContaining({
        local: '2030-01-11T09:00',
        title: '2 overdue',
        body: 'Late · Standup',
      }),
    ]);
    expect(buildSnapshot(records, { now: +now, reminders: false }).reminders).toEqual([]);
    expect(s.links).toBeUndefined();
    expect(finished(records, [{ id: done }, { id: 'unknown' }])).toEqual([done]);
  });

  it('has the next 7 days after today as upcoming, by date, a deadline counting if it comes first', async () => {
    const e = await engine();
    const inbox = await createList(e, { name: 'Inbox', order: 'a', inbox: true });
    const now = new Date(2030, 0, 10, 8, 0);
    const add = (title: string, fields: object, order: string) =>
      createItem(e, inbox, { title, order, ...fields });
    await add('Today', { start: { date: '2030-01-10', time: null } }, 'a');
    await add('Dentist', { start: { date: '2030-01-12', time: '14:30' } }, 'b');
    await add('Tomorrow', { start: { date: '2030-01-11', time: null } }, 'c');
    await add(
      'Report',
      { start: { date: '2030-01-20', time: null }, deadline: { date: '2030-01-13', time: null } },
      'd',
    );
    await add('Last day', { start: { date: '2030-01-17', time: null } }, 'e');
    await add('Too far', { start: { date: '2030-01-18', time: null } }, 'f');
    await add('Someday', { start: { date: '2030-01-11', time: null }, someday: true }, 'g');
    await add(
      'Done',
      { start: { date: '2030-01-11', time: null }, completedAt: now.toISOString() },
      'h',
    );
    await add('Undated', {}, 'i');

    const s = buildSnapshot((await e.storage.all()) as LocalRecord[], {
      now: +now,
      reminders: false,
    });
    expect(s.today.map((t) => t.title)).toEqual(['Today']);
    expect(s.upcoming.map((t) => [t.date, t.title, t.due])).toEqual([
      ['2030-01-11', 'Tomorrow', ''],
      ['2030-01-12', 'Dentist', '2:30 PM'],
      ['2030-01-13', 'Report', ''],
      ['2030-01-17', 'Last day', ''],
    ]);
    // A tick from the watch is for the task's start date, as in Today.
    expect(s.upcoming[2]).toMatchObject({ occ: '2030-01-20', late: false });
  });

  it("has the Inbox's open tasks in its order for the watch, not subtasks or other lists", async () => {
    const e = await engine();
    const inbox = await createList(e, { name: 'Inbox', order: 'a', inbox: true });
    const work = await createList(e, { name: 'Work', order: 'b' });
    const now = new Date(2030, 0, 10, 8, 0);
    await createItem(e, inbox, { title: 'Second', order: 'b', priority: 2 });
    const first = await createItem(e, inbox, { title: 'First', order: 'a' });
    await createItem(e, inbox, { title: 'Sub', order: 'c', parent: first });
    await createItem(e, inbox, { title: 'Orphan', order: 'g', parent: 'gone' });
    const section = await createSection(e, inbox, { name: 'Later', order: 'a' });
    await createItem(e, inbox, { title: 'In a section', order: 'a', section });
    await createItem(e, inbox, {
      title: 'Late',
      order: 'd',
      start: { date: '2030-01-08', time: null },
    });
    await createItem(e, inbox, { title: 'Later', order: 'e', someday: true });
    await createItem(e, inbox, { title: 'Done', order: 'f', completedAt: now.toISOString() });
    await createItem(e, work, { title: 'Elsewhere', order: 'a' });
    const s = buildSnapshot((await e.storage.all()) as LocalRecord[], {
      now: +now,
      reminders: false,
    });
    // As the list shows them: an orphaned subtask at the top level, a section's tasks after.
    expect(s.inbox?.map((t) => t.title)).toEqual([
      'First',
      'Second',
      'Late',
      'Later',
      'Orphan',
      'In a section',
    ]);
    expect(s.inbox?.[1]).toMatchObject({ priority: 2, late: false, due: '' });
    expect(s.inbox?.[2]).toMatchObject({ late: true, occ: '2030-01-08' });
    expect(s.inbox?.[2]?.due).not.toBe('');
    // Today still has the late one too; the Inbox page is the list as it is.
    expect(s.today.map((t) => t.title)).toEqual(['Late']);
  });

  it("carries each task's description and checklist, shortened, for the watch's details", async () => {
    const e = await engine();
    const inbox = await createList(e, { name: 'Inbox', order: 'a', inbox: true });
    const now = new Date(2030, 0, 10, 8, 0);
    const line = (text: string, order: string, done: string | null = null) => ({
      t: '0',
      fields: { text, order, done },
    });
    await createItem(e, inbox, {
      title: 'Party',
      order: 'a',
      start: { date: '2030-01-10', time: null },
      body: `# Plan\n\nFor **six**, at [Luigi's](https://example.com). ${'More words. '.repeat(30)}`,
      checklistMode: true,
      checklist: {
        a: line('Ask Anna', 'a', now.toISOString()),
        b: line('Call Luigi', 'b'),
        c: line('', 'c'),
        d: line('Book', 'd'),
        e: line('Cake', 'e'),
        f: line('Music', 'f'),
        g: line('Balloons', 'g'),
      },
    });
    await createItem(e, inbox, { title: 'Plain', order: 'b' });
    await createItem(e, inbox, {
      title: 'Hidden list',
      order: 'c',
      checklist: { a: line('Not shown', 'a') },
    });
    const s = buildSnapshot((await e.storage.all()) as LocalRecord[], {
      now: +now,
      reminders: false,
    });
    const party = s.today[0]!;
    expect(party.notes?.startsWith("Plan For six, at Luigi's. More words.")).toBe(true);
    expect(party.notes?.endsWith('…')).toBe(true);
    expect(party.notes!.length).toBeLessThanOrEqual(201);
    // Open lines first, as the app shows them; empty ones left out.
    expect(party.checklist).toEqual([
      { text: 'Call Luigi', done: false },
      { text: 'Book', done: false },
      { text: 'Cake', done: false },
      { text: 'Music', done: false },
    ]);
    expect(party.checklistCount).toEqual({ done: 1, total: 6 });
    // The Inbox's rows carry them too; a task without any carries none.
    expect(s.inbox?.[0]?.checklistCount).toEqual({ done: 1, total: 6 });
    const plain = s.inbox?.find((t) => t.title === 'Plain');
    expect(plain && 'notes' in plain).toBe(false);
    expect(s.inbox?.find((t) => t.title === 'Hidden list')?.checklist).toBeUndefined();
  });

  it('carries what a reminder says and shows: its line, list, countdown, colour, notes, goal', async () => {
    const e = await engine();
    const work = await createList(e, { name: 'Work', order: 'a' });
    await updateList(e, work, { color: 'blue' });
    const now = new Date(2030, 0, 10, 8, 0);
    await createItem(e, work, {
      title: 'Standup',
      order: 'a',
      start: { date: '2030-01-10', time: '09:00' },
      reminders: [-30, 0],
      body: 'Bring the numbers',
    });
    const water = await createHabit(e, {
      name: 'Water',
      startDate: '2030-01-01',
      order: 'a0',
      goal: { per: 'day', count: 3 },
      reminders: ['08:30', '12:00'],
      color: 'green',
    });
    const s = buildSnapshot((await e.storage.all()) as LocalRecord[], { now: +now });
    const [before, at] = s.reminders.filter((r) => r.title === 'Standup');
    expect(before).toMatchObject({
      body: expect.stringMatching(/^At 9:00|^At 09:00/),
      sub: 'Work',
      // Half an hour before: counts down to 9:00; at 9:00 itself, no countdown.
      until: '2030-01-10T09:00',
      notes: 'Bring the numbers',
      color: { light: expect.stringMatching(/^#[0-9a-f]{6}$/), dark: expect.stringMatching(/^#/) },
      snoozed: expect.stringMatching(/^Snoozed, was at /),
    });
    expect(at && 'until' in at).toBe(false);
    const [first, second] = s.reminders.filter((r) => r.id === water && r.occ === '2030-01-10');
    // Nothing done yet: the day's first reminder says it's time (its segments show 0 of 3).
    expect(first).toMatchObject({
      body: 'Time for your routine',
      sub: 'Routine',
      target: 3,
      left: 3,
    });
    expect(first?.color?.light).toMatch(/^#[0-9a-f]{6}$/);
    expect(second?.local).toBe('2030-01-10T12:00');
    // Light and dark shades get their own tone of the colour.
    expect(before?.color?.light).not.toBe(before?.color?.dark);
  });

  it("carries a routine's streak reminders, so they come offline (wfDP03qW)", async () => {
    const e = await engine();
    const now = new Date(2030, 0, 10, 8, 0);
    const read = await createHabit(e, {
      name: 'Read',
      startDate: '2030-01-01',
      order: 'a0',
      goal: { per: 'day', count: 1 },
    });
    // No streak yet: no reminder (it has none of its own either).
    const none = buildSnapshot((await e.storage.all()) as LocalRecord[], { now: +now });
    expect(none.reminders.filter((r) => r.id === read)).toEqual([]);
    await checkInOnce(e, read, '2030-01-09');
    const s = buildSnapshot((await e.storage.all()) as LocalRecord[], { now: +now });
    const mine = s.reminders.filter((r) => r.id === read);
    // Every evening at 18:00 (as if kept until then), each saying it's the streak's last day.
    expect(mine.slice(0, 2)).toMatchObject([
      { local: '2030-01-10T18:00', occ: '2030-01-10', body: 'Last day to keep your streak' },
      { local: '2030-01-11T18:00', occ: '2030-01-11', body: 'Last day to keep your streak' },
    ]);
    expect(mine[0]).toMatchObject({ habit: true, sub: 'Routine', left: 1 });
    // A streak broken yesterday: none, though the snapshot looks back 12 h (into yesterday).
    const e2 = await engine();
    const lapsed = await createHabit(e2, {
      name: 'Run',
      startDate: '2030-01-01',
      order: 'a0',
      goal: { per: 'day', count: 1 },
    });
    await checkInOnce(e2, lapsed, '2030-01-08');
    const s2 = buildSnapshot((await e2.storage.all()) as LocalRecord[], { now: +now });
    expect(s2.reminders.filter((r) => r.id === lapsed)).toEqual([]);
  });

  it("carries a repeating task's next occurrences, each with its date", async () => {
    const e = await engine();
    const inbox = await createList(e, { name: 'Inbox', order: 'a', inbox: true });
    const now = new Date(2030, 0, 10, 8, 0);
    const pill = await createItem(e, inbox, {
      title: 'Pill',
      order: 'a',
      start: { date: '2030-01-10', time: '09:00' },
      reminders: [0],
      repeat: { freq: 'daily', interval: 1 },
    });
    const records = (await e.storage.all()) as LocalRecord[];
    const s = buildSnapshot(records, { now: +now });
    const mine = s.reminders.filter((r) => r.id === pill);
    // A day each, over the horizon (35 days) and one past it, each reminding ticked off or not.
    expect(mine.length).toBe(37);
    expect(mine.every((r) => r.every)).toBe(true);
    expect(mine.slice(0, 3).map((r) => [r.occ, r.local])).toEqual([
      ['2030-01-10', '2030-01-10T09:00'],
      ['2030-01-11', '2030-01-11T09:00'],
      ['2030-01-12', '2030-01-12T09:00'],
    ]);
    expect(s.today).toEqual([expect.objectContaining({ id: pill, occ: '2030-01-10' })]);
    // Shown for its date: stays. Shown for the 9th while it's on the 10th now (done elsewhere): goes.
    expect(finished(records, [{ id: pill, occ: '2030-01-10' }])).toEqual([]);
    expect(finished(records, [{ id: pill, occ: '2030-01-09' }])).toEqual([pill]);
    // Still open on the 10th: the 11th's reminder stays.
    expect(finished(records, [{ id: pill, occ: '2030-01-11' }])).toEqual([]);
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
    const s = buildSnapshot((await e.storage.all()) as LocalRecord[], { links: true });
    expect(s.links).toEqual({ 'https://example.com/a': open });
  });
});
