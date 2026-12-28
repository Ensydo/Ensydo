import { describe, expect, it } from 'vitest';
import { ViewBuilder, type LocalRecord } from '@ensydo/kernel';
import { lastUsedTasks } from './last-used.js';

const t = '00000000100aa';
const f = <T>(v: T) => v;
const rec = (id: string, spaceId: string, payload: unknown): LocalRecord => ({
  id,
  spaceId,
  keyId: `${spaceId}:1`,
  payload: payload as LocalRecord['payload'],
  seq: 1,
  dirty: false,
  rev: 1,
  synced: null,
  pending: null,
});
const list = (id: string, name: string, order: string) =>
  rec(id, id, {
    type: 'list',
    schema: 4,
    t,
    fields: { name: f(name), inbox: f(false), order: f(order), deletedAt: f(null) },
  });
const task = (id: string, listId: string, title: string) =>
  rec(id, listId, {
    type: 'item',
    schema: 4,
    t,
    fields: {
      kind: f('task'),
      title: f(title),
      body: f(''),
      completedAt: f(null),
      deletedAt: f(null),
      order: f('a0'),
    },
  });

const titles = (tasks: { title: string }[]) => tasks.map((t) => t.title);

describe('lastUsedTasks', () => {
  it('has a task once, as it is now, in a view from before its change (wfgdxuBA)', () => {
    const builder = new ViewBuilder();
    const kept = builder.reset([list('a', 'A', 'a0'), task('t', 'a', 'old'), task('u', 'a', 'u')]);
    builder.update([task('t', 'a', 'new')]);
    // (The view kept: its lists as they were, its tasks as they are.)
    expect(kept.lists[0]?.open.find((t) => t.id === 't')?.title).toBe('old');
    expect(titles(lastUsedTasks(kept, ['t'], null, 4))).toEqual(['new', 'u']);
  });

  it('the opened ones first, without the one open and the deleted; the changed ones fill up', () => {
    const view = new ViewBuilder().reset([
      list('a', 'A', 'a0'),
      ...['1', '2', '3', '4'].map((id) => task(id, 'a', id)),
    ]);
    expect(titles(lastUsedTasks(view, ['3', 'gone', '1'], '1', 2))[0]).toBe('3');
    expect(titles(lastUsedTasks(view, ['3', 'gone', '1'], '1', 9)).sort()).toEqual(['2', '3', '4']);
    expect(titles(lastUsedTasks(view, ['4', '2', '3'], null, 2))).toEqual(['4', '2']);
  });
});
