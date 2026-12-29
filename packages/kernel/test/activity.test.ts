import { describe, expect, it } from 'vitest';
import { activityFrom, activityPrefs, follows, recentActivity } from '@ensydo/kernel';
import type { ActivityPrefs } from '../src/types/activity';
import { formatHlc } from '@ensydo/kernel';
import type { ItemPayload, Payload } from '../src/types/schema';
import type { Received } from '../src/types/sync/engine';
import type { LocalRecord } from '../src/types/sync/storage';
import { ViewBuilder } from '@ensydo/kernel';

const ME = 'me';
const ANN = 'ann';
const LIST = '00000000-0000-4000-8000-000000000001';
const TASK = '00000000-0000-4000-8000-000000000100';
const COMMENT = '00000000-0000-4000-8000-000000000300';
const T0 = Date.parse('2026-10-18T10:00:00Z');
const hlc = (ms: number) => formatHlc({ wall: ms, counter: 0, device: 'aa' });
const t = hlc(T0);
const DEFAULTS: ActivityPrefs = activityPrefs(undefined);

function rec(id: string, spaceId: string, payload: unknown): LocalRecord {
  return {
    id,
    spaceId,
    keyId: `${spaceId}:1`,
    payload: payload as LocalRecord['payload'],
    seq: 1,
    dirty: false,
    rev: 1,
    synced: null,
    pending: null,
  };
}

const list = rec(LIST, LIST, {
  type: 'list',
  schema: 4,
  t,
  fields: { name: 'Shared', order: 'a0' },
});

function item(fields: Record<string, unknown>, stamps: Record<string, string> = {}): ItemPayload {
  return {
    type: 'item',
    schema: 4,
    t,
    ...(Object.keys(stamps).length ? { ts: stamps } : {}),
    fields: { title: 'Buy milk', order: 'a0', ...fields },
  } as ItemPayload;
}

function comment(author: string, at = T0 + 1000): Payload {
  return {
    type: 'comment',
    schema: 4,
    t: hlc(at),
    fields: { item: TASK, body: 'hi', author, createdAt: new Date(at).toISOString() },
  } as Payload;
}

/** The view with these records, and the events of `received` in it */
function events(received: Received[], extra: LocalRecord[] = [], prefs = DEFAULTS, since = 0) {
  const b = new ViewBuilder();
  const view = b.update([
    list,
    ...received.map((r) => rec(r.id, r.spaceId, r.after)),
    ...extra.filter((e) => !received.some((r) => r.id === e.id)),
  ]);
  return activityFrom(received, view, ME, prefs, since).map((e) => [e.kind, e.by]);
}

const itemChange = (before: Payload | null, after: Payload): Received => ({
  spaceId: LIST,
  id: TASK,
  before,
  after,
});

describe('activityFrom', () => {
  it('notifies the assignee when someone else assigns them, once per assignment', () => {
    const later = hlc(T0 + 5000);
    const assigned = item(
      { assignee: ME, assignedBy: ANN },
      { assignee: later, assignedBy: later },
    );
    expect(events([itemChange(item({}), assigned)])).toEqual([['assigned', ANN]]);
    // New and assigned straight away.
    expect(events([itemChange(null, assigned)])).toEqual([['assigned', ANN]]);
    // Something else changed on a task assigned before: nothing new.
    expect(events([itemChange(assigned, { ...assigned, fields: { ...assigned.fields } })])).toEqual(
      [],
    );
    // Assigned by myself (on another device), or to someone else: nothing.
    expect(events([itemChange(item({}), item({ assignee: ME, assignedBy: ME }))])).toEqual([]);
    expect(events([itemChange(item({}), item({ assignee: ANN, assignedBy: ANN }))])).toEqual([]);
    // Older clients don't say who assigned it: not notified.
    expect(events([itemChange(item({}), item({ assignee: ME }))])).toEqual([]);
    // Turned off in the settings.
    expect(events([itemChange(item({}), assigned)], [], { ...DEFAULTS, assigned: false })).toEqual(
      [],
    );
  });

  it('notifies whoever assigned a task when it is done', () => {
    const open = item({ assignee: ANN, assignedBy: ME });
    const done = item({ assignee: ANN, assignedBy: ME, completedAt: '2026-10-18T11:00:00Z' });
    expect(events([itemChange(open, done)])).toEqual([['completed', ANN]]);
    // Someone else assigned it: not my business, unless the list says All activity.
    const theirs = item({ assignee: ANN, assignedBy: ANN });
    expect(
      events([
        itemChange(theirs, {
          ...theirs,
          fields: { ...theirs.fields, completedAt: '2026-10-18T11:00:00Z' },
        }),
      ]),
    ).toEqual([]);
    expect(events([itemChange(open, done)], [], { ...DEFAULTS, completed: false })).toEqual([]);
  });

  it('notifies whoever made a task when someone else completes it, assigned or not', () => {
    // An agent finishing a task the user wrote in a shared list.
    const open = item({ createdBy: ME });
    const done = item({ createdBy: ME, completedAt: '2026-10-18T11:00:00Z', completedBy: ANN });
    expect(events([itemChange(open, done)])).toEqual([['completed', ANN]]);
    // Made by someone else and nothing else to do with me: not my business.
    const theirs = item({ createdBy: 'bob' });
    const theirsDone = item({
      createdBy: 'bob',
      completedAt: '2026-10-18T11:00:00Z',
      completedBy: ANN,
    });
    expect(events([itemChange(theirs, theirsDone)])).toEqual([]);
    expect(events([itemChange(open, done)], [], { ...DEFAULTS, completed: false })).toEqual([]);
  });

  it('names who completed it, and not when that was me', () => {
    const BOB = 'bob';
    const open = item({ assignee: ANN, assignedBy: ME });
    const doneBy = (by: string) =>
      item({ assignee: ANN, assignedBy: ME, completedAt: '2026-10-18T11:00:00Z', completedBy: by });
    expect(events([itemChange(open, doneBy(BOB))])).toEqual([['completed', BOB]]);
    // I ticked it off myself (on another device).
    expect(events([itemChange(open, doneBy(ME))])).toEqual([]);
  });

  it("a repeating task's done copy says done, not assigned or added", () => {
    // New here and done already, made and assigned as the task was, completed by Ann.
    const copy = item({
      assignee: ME,
      assignedBy: ANN,
      createdBy: ANN,
      completedAt: '2026-10-18T11:00:00Z',
      completedBy: ANN,
    });
    // Assigned to me, so I follow it: told as done (once), not as assigned or added.
    expect(events([itemChange(null, copy)])).toEqual([['completed', ANN]]);
    expect(events([itemChange(null, copy)], [], { ...DEFAULTS, all: true })).toEqual([
      ['completed', ANN],
    ]);
    const mine = item({
      assignee: ANN,
      assignedBy: ME,
      createdBy: ME,
      completedAt: '2026-10-18T11:00:00Z',
      completedBy: ANN,
    });
    expect(events([itemChange(null, mine)])).toEqual([['completed', ANN]]);
    // A done task moved here from another list (it keeps its former IDs): old news.
    const moved = { ...mine, fields: { ...mine.fields, formerIds: ['x'] } } as Payload;
    expect(events([itemChange(null, moved)])).toEqual([]);
  });

  it("notifies a task's followers of someone else's comment", () => {
    const c = (author: string): Received => ({
      spaceId: LIST,
      id: COMMENT,
      before: null,
      after: comment(author),
    });
    const task = (fields: Record<string, unknown>) => rec(TASK, LIST, item(fields));
    // Made by me, assigned to me, assigned by me: following.
    for (const fields of [{ createdBy: ME }, { assignee: ME }, { assignedBy: ME }])
      expect(events([c(ANN)], [task(fields)])).toEqual([['comment', ANN]]);
    // Not mine at all: not following.
    expect(events([c(ANN)], [task({ createdBy: ANN })])).toEqual([]);
    // My own comment (from another device): nothing.
    expect(events([c(ME)], [task({ createdBy: ME })])).toEqual([]);
    // Commented on it before: following.
    const mine = rec('00000000-0000-4000-8000-000000000301', LIST, comment(ME, T0));
    expect(events([c(ANN)], [task({ createdBy: ANN }), mine])).toEqual([['comment', ANN]]);
  });

  it('follows and unfollows on purpose, and lists can say otherwise', () => {
    const c: Received = { spaceId: LIST, id: COMMENT, before: null, after: comment(ANN) };
    const task = rec(TASK, LIST, item({ createdBy: ANN }));
    const follow = (on: boolean) =>
      rec('f1', ME, { type: 'follow', schema: 4, t, fields: { item: TASK, on } });
    const level = (l: string) =>
      rec('n1', ME, { type: 'notify', schema: 4, t, fields: { list: LIST, level: l } });
    expect(events([c], [task, follow(true)])).toEqual([['comment', ANN]]);
    const own = rec(TASK, LIST, item({ createdBy: ME }));
    expect(events([c], [own, follow(false)])).toEqual([]);
    // All activity: any comment; Off: nothing, not even an assignment.
    expect(events([c], [task, level('all')])).toEqual([['comment', ANN]]);
    expect(events([c], [own, level('off')])).toEqual([]);
    const later = hlc(T0 + 5000);
    const assigned = item({ assignee: ME, assignedBy: ANN }, { assignee: later });
    expect(events([itemChange(item({}), assigned)], [level('off')])).toEqual([]);
    // All activity by default: new tasks by others too.
    expect(
      events([itemChange(null, item({ createdBy: ANN }))], [], { ...DEFAULTS, all: true }),
    ).toEqual([['added', ANN]]);
    expect(events([itemChange(null, item({ createdBy: ANN }))])).toEqual([]);
  });

  it('leaves out old news', () => {
    const c: Received = { spaceId: LIST, id: COMMENT, before: null, after: comment(ANN, T0) };
    const task = rec(TASK, LIST, item({ createdBy: ME }));
    expect(events([c], [task], DEFAULTS, T0 + 1)).toEqual([]);
    expect(events([c], [task], DEFAULTS, T0)).toEqual([['comment', ANN]]);
  });

  it('follows: the view knows who a task concerns', () => {
    const b = new ViewBuilder();
    const view = b.update([list, rec(TASK, LIST, item({ createdBy: ANN, assignee: ME }))]);
    expect(follows(view, view.tasks.get(TASK)!, ME)).toBe(true);
    expect(follows(view, view.tasks.get(TASK)!, 'bob')).toBe(false);
  });

  it('recentActivity: what concerns me in the records as they are, newest first', () => {
    const records = [
      list,
      rec(TASK, LIST, item({ assignee: ME, assignedBy: ANN, createdBy: ANN })),
      rec('00000000-0000-4000-8000-000000000101', LIST, {
        ...item({ assignee: ANN, assignedBy: ME, completedAt: '2026-10-18T12:00:00Z' }),
      }),
      rec(COMMENT, LIST, comment(ANN, T0 + 2000)),
    ];
    const view = new ViewBuilder().update(records);
    const kinds = (since: number) =>
      recentActivity(records, view, ME, DEFAULTS, since).map((e) => e.kind);
    expect(kinds(0)).toEqual(['completed', 'comment', 'assigned']);
    expect(kinds(T0 + 1)).toEqual(['completed', 'comment']);
  });

  it('recentActivity: a task done after it moved here is told too, once', () => {
    const moved = rec(
      TASK,
      LIST,
      item({
        assignee: ANN,
        assignedBy: ME,
        completedAt: '2026-10-18T12:00:00Z',
        formerIds: ['00000000-0000-4000-8000-000000000999'],
      }),
    );
    const view = new ViewBuilder().update([list, moved]);
    expect(recentActivity([list, moved], view, ME, DEFAULTS, 0).map((e) => [e.kind, e.by])).toEqual(
      [['completed', ANN]],
    );
  });

  it('an edited comment, one on a trashed task and a change to a trashed task tell nobody', () => {
    const mine = rec(TASK, LIST, item({ assignee: ME, assignedBy: ME }));
    const written = { spaceId: LIST, id: COMMENT, before: null, after: comment(ANN) };
    expect(events([written], [mine])).toEqual([['comment', ANN]]);
    expect(events([{ ...written, before: comment(ANN) }], [mine])).toEqual([]);
    const trashed = item({
      assignee: ME,
      assignedBy: ANN,
      deletedAt: '2026-10-18T11:00:00Z',
    });
    expect(events([written], [rec(TASK, LIST, trashed)])).toEqual([]);
    expect(events([itemChange(null, trashed)])).toEqual([]);
  });

  it('a task done without a word by whom: it was the assignee, never me', () => {
    const done = (fields: Record<string, unknown>) =>
      events([
        itemChange(
          item({ createdBy: ME, ...fields }),
          item({ createdBy: ME, ...fields, completedAt: '2026-10-18T12:00:00Z' }),
        ),
      ]);
    expect(done({ assignee: ANN })).toEqual([['completed', ANN]]);
    // Mine to do, but ticked by someone unnamed: told, without a name.
    expect(done({ assignee: ME, assignedBy: ANN })).toEqual([['completed', null]]);
  });

  it('All activity tells of new tasks of others, not of old ones changed, done ones or my own', () => {
    const all = { ...DEFAULTS, all: true };
    const told = (before: Payload | null, fields: Record<string, unknown>) =>
      events([itemChange(before, item(fields))], [], all);
    expect(told(null, { createdBy: ANN })).toEqual([['added', ANN]]);
    expect(told(item({ createdBy: ANN }), { createdBy: ANN, title: 'Buy oat milk' })).toEqual([]);
    expect(told(null, { createdBy: ME })).toEqual([]);
    expect(told(null, {})).toEqual([]);
  });
});
