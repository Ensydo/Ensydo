import { DragDropManager, Draggable, Droppable, Plugin } from '@dnd-kit/abstract';
import { afterEach, describe, expect, it, vi } from 'vitest';

// patches/@dnd-kit__abstract: the registry of what can be dragged and dropped on.

type Manager = DragDropManager<Draggable, Droppable>;
const settled = () => new Promise((r) => setTimeout(r));
const droppable = (id: string, manager: Manager) =>
  new Droppable({ id, collisionDetector: () => null }, manager);

/** Runs its callbacks again as what they read of the manager changes */
class Watch extends Plugin<Manager, { fns: (() => void)[] }> {
  constructor(manager: Manager, options: { fns: (() => void)[] }) {
    super(manager, options);
    for (const fn of options.fns) this.registerEffect(fn);
  }
}

describe('the registry of draggables and droppables', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('copies nothing as rows come and go', async () => {
    const manager = new DragDropManager<Draggable, Droppable>();
    let copied = 0;
    const Plain = Map;
    vi.stubGlobal(
      'Map',
      class<K, V> extends Plain<K, V> {
        constructor(from?: Iterable<readonly [K, V]> | null) {
          super(from);
          copied += this.size;
        }
      },
    );
    const rows = Array.from({ length: 200 }, (_, i) => [
      new Draggable({ id: `r${i}` }, manager),
      droppable(`r${i}`, manager),
    ]).flat();
    await settled();
    expect([...manager.registry.draggables]).toHaveLength(200);
    for (const row of rows) row.destroy();
    expect([...manager.registry.droppables]).toHaveLength(0);
    expect(copied).toBe(0);
  });

  it('says so when one comes, goes or changes its ID', async () => {
    const manager = new DragDropManager<Draggable, Droppable>();
    let seen: unknown[] = [];
    let found: boolean[] = [];
    const watch = new Watch(manager, {
      fns: [
        () => {
          seen = [...manager.registry.droppables.value].map((d) => d.id);
        },
        () => {
          found = [manager.registry.droppables.has('a'), !!manager.registry.droppables.get('c')];
        },
      ],
    });
    const a = droppable('a', manager);
    const b = droppable('b', manager);
    await settled();
    expect([seen, found]).toEqual([
      ['a', 'b'],
      [true, false],
    ]);
    a.id = 'c';
    await settled();
    expect([...seen].sort()).toEqual(['b', 'c']);
    expect(found).toEqual([false, true]);
    b.destroy();
    expect(seen).toEqual(['c']);
    manager.destroy();
    expect(seen).toEqual([]);
    watch.destroy();
  });

  it('two that swap their IDs both stay', async () => {
    const manager = new DragDropManager<Draggable, Droppable>();
    const a = droppable('a', manager);
    const b = droppable('b', manager);
    await settled();
    a.id = 'b';
    b.id = 'a';
    await settled();
    expect(manager.registry.droppables.get('a')).toBe(b);
    expect(manager.registry.droppables.get('b')).toBe(a);
    expect([...manager.registry.droppables]).toHaveLength(2);
  });
});
