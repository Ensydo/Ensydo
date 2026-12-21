import { formatHlc, ViewBuilder, type LocalRecord, type Received, type Task } from '@ensydo/kernel';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  _reset,
  backgroundNotices,
  describe as describeEvent,
  describeNews,
  drain,
  memberNews,
  ownerNews,
  received,
  removedHere,
  summarize,
  unseenNews,
} from './activity';

const ME = 'me';
const LIST = '00000000-0000-4000-8000-000000000001';
const TASK = '00000000-0000-4000-8000-000000000100';
// Later than the device first looked (the first drain below).
const t = formatHlc({ wall: Date.now() + 60_000, counter: 0, device: 'aa' });

function rec(id: string, payload: unknown): LocalRecord {
  return {
    id,
    spaceId: LIST,
    keyId: `${LIST}:1`,
    payload: payload as LocalRecord['payload'],
    seq: 1,
    dirty: false,
    rev: 1,
    synced: null,
    pending: null,
  };
}

const list = rec(LIST, { type: 'list', schema: 4, t, fields: { name: 'Shared', order: 'a0' } });
const assigned = {
  type: 'item',
  schema: 4,
  t,
  fields: { title: 'Buy milk', order: 'a0', assignee: ME, assignedBy: 'ann' },
} as const;
const change: Received = { spaceId: LIST, id: TASK, before: null, after: assigned as never };

describe('activity on the web', () => {
  beforeEach(() => {
    _reset();
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
  });

  it('waits for the view to have the task, then tells it once', async () => {
    await drain(new ViewBuilder().view, ME, {});
    received([change]);
    const before = new ViewBuilder().update([list]);
    expect(await drain(before, ME, {})).toEqual([]);
    const after = new ViewBuilder().update([list, rec(TASK, assigned)]);
    const events = await drain(after, ME, {});
    expect(events.map((e) => e.kind)).toEqual(['assigned']);
    // The same event again (another sync step, another tab): not told twice.
    received([change]);
    expect(await drain(after, ME, {})).toEqual([]);
  });

  it('says who did what to which task', () => {
    const view = new ViewBuilder().update([list, rec(TASK, assigned)]);
    received([change]);
    const e = {
      key: 'k',
      kind: 'assigned' as const,
      listId: LIST,
      itemId: TASK,
      by: 'ann',
      at: Date.now(),
    };
    expect(describeEvent(e, view.tasks.get(TASK), 'Ann')).toEqual({
      title: 'Ann assigned you a task',
      body: '“Buy milk”',
    });
  });

  it('puts who did what first, the task in quotes and a comment after it', () => {
    const view = new ViewBuilder().update([list, rec(TASK, assigned)]);
    const title0 = 'A very long task title that would push the verb out of a notification';
    const task = {
      ...view.tasks.get(TASK)!,
      title: title0,
      comments: [{ id: 'c1', body: '\nOat milk\nplease' }],
    } as unknown as Task;
    const e = {
      key: 'k',
      kind: 'comment' as const,
      listId: LIST,
      itemId: TASK,
      commentId: 'c1',
      by: 'ann',
      at: 0,
    };
    const { title, body } = describeEvent(e, task, 'Ann');
    expect(title).toBe('Ann commented');
    expect(body).toBe('“A very long task title that would push…”: Oat milk');
    expect(describeNews('joined', '', 'Groceries')).toEqual({
      title: 'Someone joined',
      body: '“Groceries”',
    });
  });

  it('tells an owner who joined and left, not what they did themselves', async () => {
    const me = { id: ME, email: 'me@x' };
    const ann = { id: 'ann', email: 'ann@x' };
    const bob = { id: 'bob', email: 'bob@x' };
    // Never fetched on this device: nothing to compare with.
    expect(memberNews(LIST, undefined, [me, ann], ME)).toEqual([]);
    expect(memberNews(LIST, [me], [me, ann], ME).map((n) => [n.kind, n.userId])).toEqual([
      ['joined', 'ann'],
    ]);
    expect(memberNews(LIST, [me, ann, bob], [me], ME).map((n) => [n.kind, n.userId])).toEqual([
      ['left', 'ann'],
      ['left', 'bob'],
    ]);
    // Removed on this device by this user: not news.
    removedHere.set('bob', Date.now());
    expect(memberNews(LIST, [me, bob], [me], ME)).toEqual([]);
    removedHere.clear();
    // Told once per device (another tab sees the same change).
    const news = memberNews(LIST, [me], [me, ann], ME);
    expect(await unseenNews(ME, news)).toHaveLength(1);
    expect(await unseenNews(ME, memberNews(LIST, [me], [me, ann], ME))).toEqual([]);
  });

  it("tells a new owner once: only lists that were someone else's before", async () => {
    const other = '00000000-0000-4000-8000-000000000002';
    // Handed over: news; owned all along, or new here: not.
    const news = ownerNews(
      { [LIST]: 'editor', [other]: 'owner' },
      { [LIST]: 'owner', [other]: 'owner', x: 'owner' },
      ME,
    );
    expect(news.map((n) => [n.kind, n.listId, n.userId])).toEqual([['owner', LIST, ME]]);
    expect(describeNews('owner', '', 'Plans').title).toBe('You own this list now');
    expect(ownerNews({}, { [LIST]: 'owner' }, ME)).toEqual([]);
    expect(ownerNews({ [LIST]: 'owner' }, { [LIST]: 'editor' }, ME)).toEqual([]);
    expect(await unseenNews(ME, news)).toHaveLength(1);
    expect(await unseenNews(ME, ownerNews({ [LIST]: 'editor' }, { [LIST]: 'owner' }, ME))).toEqual(
      [],
    );
  });

  it("the Android app's background run tells what a sync brought in, once per device", async () => {
    const records = [list, rec(TASK, assigned)];
    const members = { [LIST]: [{ id: 'ann', email: 'ann@example.com' }] };
    // Never looked on this device: from now on, nothing old.
    const none = { notices: [], late: [] };
    expect(await backgroundNotices([change], records, ME, undefined, members)).toEqual(none);
    const { notices } = await backgroundNotices([change], records, ME, undefined, members);
    expect(notices).toEqual([
      expect.objectContaining({ key: TASK, itemId: TASK, listId: LIST, body: '“Buy milk”' }),
    ]);
    expect(notices[0]!.title).toContain('ann');
    // Told already (by this run, or the app): not again.
    expect(await backgroundNotices([change], records, ME, undefined, members)).toEqual(none);
  });

  it('the background run asks who is in a list it has no members for (shared while closed)', async () => {
    const records = [list, rec(TASK, assigned)];
    const none = { notices: [], late: [] };
    expect(await backgroundNotices([change], records, ME, undefined, {})).toEqual(none);
    const asked: string[] = [];
    const { notices } = await backgroundNotices([change], records, ME, undefined, {}, (id) => {
      asked.push(id);
      return Promise.resolve([{ id: 'ann', email: 'ann@example.com' }]);
    });
    expect(asked).toEqual([LIST]);
    expect(notices[0]!.title).toContain('ann');
    expect(notices[0]!.title).not.toContain('Someone');
  });

  it("the background run says Someone when the members can't be fetched (offline)", async () => {
    const records = [list, rec(TASK, assigned)];
    await backgroundNotices([change], records, ME, undefined, {});
    const { notices } = await backgroundNotices([change], records, ME, undefined, {}, () =>
      Promise.reject(new Error('offline')),
    );
    expect(notices[0]!.title).toContain('Someone');
  });
});

describe('several events at once', () => {
  const ev = (kind: 'completed' | 'comment', itemId: string, by = 'ann', listId = LIST) => ({
    key: `${kind}:${itemId}`,
    kind,
    listId,
    itemId,
    by,
    at: 0,
    ...(kind === 'comment' ? { commentId: 'c' } : {}),
  });
  const titles: Record<string, string> = { a: 'Fix back', b: 'Muted rows', c: 'Status bar' };
  const tasks = (id: string) => ({ title: titles[id] ?? '', comments: [] }) as never;
  const names = { ann: 'Ann', bob: 'Bob' } as Record<string, string>;
  const nameOf = (e: { by: string | null }) => (e.by ? names[e.by]! : '');

  it('the same person doing the same thing: one headline with the tasks, lit in their list', () => {
    const r = summarize([ev('completed', 'a'), ev('completed', 'b')], tasks, nameOf);
    expect(r.title).toBe('Ann completed 2 tasks');
    expect(r.body).toBe('“Fix back”, “Muted rows”');
    expect(r.by).toBe('ann');
    expect(r.to).toEqual({ listId: LIST, taskId: 'a', others: ['b'] });
  });

  it('different people or things: how many, with each headline; no list when several', () => {
    const r = summarize(
      [ev('completed', 'a'), ev('completed', 'b', 'bob'), ev('comment', 'c', 'ann', 'other')],
      tasks,
      nameOf,
    );
    expect(r.title).toBe('3 updates in shared lists');
    expect(r.body).toBe('Ann completed a task · Bob completed a task · Ann commented');
    expect(r.by).toBeNull();
    expect(r.to).toBeNull();
  });
});
