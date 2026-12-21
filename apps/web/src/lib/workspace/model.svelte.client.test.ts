import { flushSync } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import { ViewBuilder, type LocalRecord, type View } from '@ensydo/kernel';

vi.mock('#lib/app.svelte.js', () => ({
  app: { me: { id: 'u1' }, isMember: () => true },
}));

const { ViewModel } = await import('./model.svelte');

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
const list = (id: string, order: string) =>
  rec(id, id, {
    type: 'list',
    schema: 4,
    t,
    fields: { name: f(id), inbox: f(false), order: f(order), deletedAt: f(null) },
  });
const section = (id: string, listId: string) =>
  rec(id, listId, {
    type: 'section',
    schema: 4,
    t,
    fields: { name: f(id), order: f('a0'), deletedAt: f(null) },
  });
const task = (
  id: string,
  listId: string,
  more: { title?: string; start?: string; section?: string; parent?: string } = {},
) =>
  rec(id, listId, {
    type: 'item',
    schema: 4,
    t,
    fields: {
      kind: f('task'),
      title: f(more.title ?? id),
      body: f(''),
      completedAt: f(null),
      deletedAt: f(null),
      order: f('a0'),
      start: f(more.start ? { date: more.start, time: null } : null),
      section: f(more.section ?? null),
      parent: f(more.parent ?? null),
    },
  });

const TODAY = '2026-12-02';

/** A ViewModel over a view that reads change, on a workspace with only what it reads */
function model(records: LocalRecord[], current = 'upcoming') {
  const builder = new ViewBuilder();
  let view = $state.raw(builder.reset(records) as View);
  // (As LocalData's: set only when the view's subtasks changed.)
  let subtasks = $state.raw(view.subtasks);
  const ws = {
    data: {
      get view() {
        return view;
      },
      get subtasks() {
        return subtasks;
      },
    },
    nav: {
      current,
      today: TODAY,
      list: null,
      tag: null,
      savedFilter: null,
      board: false,
      looks: { current: {} },
    },
    sel: { selectedId: null, titleTyping: null },
    shell: { floatCard: false },
  };
  const vm = new ViewModel(ws as never);
  return {
    vm,
    view: () => view,
    read: (changed: LocalRecord[]) => {
      view = builder.update(changed, []);
      if (subtasks !== view.subtasks) subtasks = view.subtasks;
      flushSync();
    },
  };
}

/**
 * A read that changed nothing a view shows hands its rows the same values, so nothing is worked
 * out or drawn again (jwrTKxzX): the smart views' groups, and what a row asks of the model.
 */
describe('ViewModel after a read (jwrTKxzX)', () => {
  it("Upcoming's groups stay the same when only another list's tasks changed", () => {
    const m = model([
      list('a', 'a0'),
      list('b', 'a1'),
      task('t1', 'a', { start: '2026-12-05' }),
      task('t2', 'b'),
    ]);
    $effect.root(() => {
      const groups = m.vm.smartGroups;
      expect(groups.flatMap((g) => g.tasks.map((x) => x.id))).toEqual(['t1']);
      m.read([task('t2', 'b', { title: 'edited' })]);
      expect(m.vm.smartGroups).toBe(groups);
      // One it shows changed: new groups.
      m.read([task('t1', 'a', { title: 'edited', start: '2026-12-05' })]);
      expect(m.vm.smartGroups).not.toBe(groups);
      expect(m.vm.smartGroups[0]!.tasks[0]!.title).toBe('edited');
    })();
  });

  it("what a row asks (its parent apart, the sections away) isn't asked again", () => {
    const m = model(
      [
        list('a', 'a0'),
        section('s1', 'a'),
        section('s2', 'a'),
        task('p', 'a', { section: 's1' }),
        task('k', 'a', { section: 's2', parent: 'p' }),
        task('other', 'a'),
      ],
      'anytime',
    );
    const runs = { up: 0, away: 0 };
    let up: unknown;
    let away: unknown;
    const kid = m.view().tasks.get('k')!;
    const parent = m.view().tasks.get('p')!;
    const stop = $effect.root(() => {
      // As a row's props: worked out again only when something they read changed.
      $effect(() => {
        runs.up++;
        up = m.vm.upOf(kid);
      });
      $effect(() => {
        runs.away++;
        away = m.vm.subtasksAway(parent);
      });
    });
    flushSync();
    expect((up as { id: string }).id).toBe('p');
    expect(away).toEqual([{ section: expect.objectContaining({ id: 's2' }), count: 1 }]);
    expect(m.vm.upOf(m.view().tasks.get('other')!)).toBeUndefined();
    // Another task edited: neither is asked again.
    m.read([task('other', 'a', { title: 'edited' })]);
    expect(runs).toEqual({ up: 1, away: 1 });
    // As apartFrom, which reads the view's tasks.
    expect(m.vm.apartFrom(m.view().tasks.get('k')!)).toBe(up);
    // The subtask back in its parent's section: not apart any more, nothing away.
    m.read([task('k', 'a', { section: 's1', parent: 'p' })]);
    expect(m.vm.upOf(m.view().tasks.get('k')!)).toBeUndefined();
    expect(m.vm.subtasksAway(m.view().tasks.get('p')!)).toEqual([]);
    // The parent moved away from it: apart again.
    m.read([task('p', 'a', { section: 's2' })]);
    expect(m.vm.upOf(m.view().tasks.get('k')!)?.section).toBe('s2');
    stop();
  });
});
