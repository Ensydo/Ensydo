import { describe, expect, it } from 'vitest';
import { Picks } from './internal';
import type { List, Task, View } from '../src/types/view';

const task = (id: string, more: Partial<Task> = {}) => ({ id, title: id, ...more }) as Task;
const list = (id: string, open: Task[], done: Task[] = []) => ({ id, open, done }) as List;
const view = (...lists: List[]) => ({ lists }) as View;

describe('Picks', () => {
  it('looks again only at the lists whose tasks changed, and hands back the same array', () => {
    const picks = new Picks();
    const looked: string[] = [];
    const keep = (t: Task) => (looked.push(t.id), t.title.startsWith('a'));
    const a = list('A', [task('a1'), task('b1')]);
    const b = list('B', [task('a2')]);
    const first = picks.pick(view(a, b), 'k', keep);
    expect(first.map((t) => t.id)).toEqual(['a1', 'a2']);
    expect(looked).toEqual(['a1', 'b1', 'a2']);

    // A new view, list B's tasks unchanged (the view keeps their array): only A is looked at.
    looked.length = 0;
    const a2 = list('A', [a.open[0]!, task('b1', { title: 'b1 edited' })]);
    expect(picks.pick(view(a2, b), 'k', keep)).toBe(first);
    expect(looked).toEqual(['a1', 'b1']);

    // A task it shows changed: a new array.
    const a3 = list('A', [task('a1', { title: 'a1 edited' }), a2.open[1]!]);
    const third = picks.pick(view(a3, b), 'k', keep);
    expect(third).not.toBe(first);
    expect(third[0]!.title).toBe('a1 edited');
  });

  it('works everything out again for another key, or another order of the lists', () => {
    const picks = new Picks();
    const a = list('A', [task('a1')]);
    const b = list('B', [task('a2')]);
    const keep = () => true;
    const first = picks.pick(view(a, b), 'k', keep);
    expect(picks.pick(view(a, b), 'other', keep)).not.toBe(first);
    const swapped = picks.pick(view(b, a), 'other', keep);
    expect(swapped.map((t) => t.id)).toEqual(['a2', 'a1']);
  });

  it('sorts across lists, and reads open, completed or both', () => {
    const picks = new Picks();
    const v = view(
      list('A', [task('x', { order: 'c' })], [task('d1', { order: 'a' })]),
      list('B', [task('y', { order: 'b' })]),
    );
    const byOrder = (p: Task, q: Task) => (p.order < q.order ? -1 : 1);
    const ids = (ts: Task[]) => ts.map((t) => t.id);
    expect(ids(picks.pick(v, 'o', () => true, { order: byOrder }))).toEqual(['y', 'x']);
    expect(ids(picks.pick(v, 'd', () => true, { from: 'done' }))).toEqual(['d1']);
    expect(ids(picks.pick(v, 'a', () => true, { from: 'all', order: byOrder }))).toEqual([
      'd1',
      'y',
      'x',
    ]);
  });

  it("a list's own key: what keep depends on per list", () => {
    const picks = new Picks();
    const a = list('A', [task('a1')]);
    let member = true;
    const pick = () =>
      picks.pick(view(a), 'k', () => member, { listKey: () => String(member) }).map((t) => t.id);
    expect(pick()).toEqual(['a1']);
    member = false;
    expect(pick()).toEqual([]);
  });
});
