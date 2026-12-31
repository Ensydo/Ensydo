import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '#lib/tasks.js';

// The rows on screen, in the order shown (the real one reads the DOM).
const rows = vi.hoisted(() => ({ ids: [] as string[] }));
vi.mock('#lib/rows-window.svelte.js', () => ({ rowIdsInOrder: () => rows.ids }));
vi.mock('#lib/app.svelte.js', () => ({
  app: { membersOf: (listId: string) => [{ id: `member-of-${listId}` }] },
}));
vi.mock('#lib/tips.svelte.js', () => ({ tips: { learned: () => {}, slow: () => {} } }));
vi.mock('#lib/back.svelte.js', () => ({ closeOnBack: () => {} }));
vi.mock('#lib/nav.svelte.js', () => ({ rememberTask: () => {} }));
vi.mock('#lib/haptics.js', () => ({ tick: () => {}, confirm: () => {} }));
import { Selection } from './selection.svelte.js';
import type { Workspace } from './workspace.svelte.js';

const task = (id: string, listId = 'l1', title = id) =>
  ({ id, listId, title, formerIds: [] as string[] }) as Task;

function setUp(phone = false) {
  const tasks = new Map(
    [
      task('a'),
      task('b'),
      task('c'),
      task('d', 'l2'),
      task('linked', 'l1', '[x](https://x.test)'),
      { ...task('hers', 'l3'), lookOnly: true as const },
    ].map((t) => [t.id, t]),
  );
  const ws = $state({
    nav: { current: 'list-1', board: false },
    shell: {
      phone,
      floatCard: phone,
      paned: false,
      paneShown: true,
      expandedId: null as string | null,
    },
    addBar: { newCard: false, closeNewCard: () => {} },
    data: { view: { tasks } },
  });
  vi.stubGlobal('document', { querySelector: () => null });
  return { ws, sel: new Selection(ws as unknown as Workspace) };
}

const click = (extra: Partial<PointerEvent> = {}) =>
  ({ pointerType: 'mouse', ...extra }) as unknown as MouseEvent;
/** A click on a row's title (`click()` alone: elsewhere on the row) */
const onTitle = (extra: Partial<PointerEvent> = {}) =>
  click({
    target: { closest: (s: string) => (s.includes('task-title') ? {} : null) } as never,
    ...extra,
  });

beforeEach(() => {
  rows.ids = ['a', 'b', 'c', 'd'];
});

describe('Selection', () => {
  // @feature:share.look-only
  it('acts on no picked task whose list became one to look at', () => {
    const { ws, sel } = setUp();
    sel.pick('a', click({ ctrlKey: true }));
    sel.pick('d', click({ ctrlKey: true }));
    expect(sel.pickedTasks.map((t) => t.id)).toEqual(['a', 'd']);
    ws.data.view = {
      tasks: new Map([...ws.data.view.tasks, ['d', { ...task('d', 'l2'), lookOnly: true }]]),
    };
    expect(sel.pickedTasks.map((t) => t.id)).toEqual(['a']);
  });

  it('opens a clicked task', () => {
    const { sel } = setUp();
    sel.pick('a');
    expect(sel.selectedId).toBe('a');
    expect(sel.selected?.id).toBe('a');
    expect(sel.isSelected('a')).toBe(true);
    expect(sel.isSelected('b')).toBe(false);
    sel.pick('b');
    expect(sel.selectedId).toBe('b');
  });

  it('isOpen and isSelected follow the open task and the picked ones', () => {
    const { sel } = setUp();
    sel.open('a');
    expect([sel.isOpen('a'), sel.isOpen('b')]).toEqual([true, false]);
    sel.pick('b');
    expect([sel.isOpen('a'), sel.isOpen('b')]).toEqual([false, true]);
    sel.pick('c', click({ ctrlKey: true }));
    // Picking several: none is open, the two are selected.
    expect([sel.isOpen('b'), sel.isOpen('c')]).toEqual([false, false]);
    expect([sel.isSelected('b'), sel.isSelected('c'), sel.isSelected('a')]).toEqual([
      true,
      true,
      false,
    ]);
    expect(sel.picked.empty).toBe(false);
    sel.selectedId = 'a';
    sel.picked.clear();
    expect([sel.isSelected('a'), sel.isSelected('b'), sel.picked.empty]).toEqual([
      true,
      false,
      true,
    ]);
  });

  it('stays on the open task while it moves to another list as a copy (xDzlhfj8)', async () => {
    const { sel, ws } = setUp();
    sel.open('a');
    let done = (_: string | undefined) => {};
    const move = () => new Promise<string | undefined>((resolve) => (done = resolve));
    const moved = sel.alongMove('a', move);
    expect(sel.selected?.id).toBe('a');
    // The view has the copy in its place before the move is done
    const copy = { ...task('a-copy', 'l2'), formerIds: ['a'] };
    ws.data.view = { tasks: new Map([task('b', 'l2'), copy].map((t) => [t.id, t])) };
    expect(sel.selected?.id).toBe('a-copy');
    done('a-copy');
    await moved;
    expect(sel.selectedId).toBe('a-copy');
    expect(sel.selected?.id).toBe('a-copy');
    // Not moving: one that's gone is gone
    sel.selectedId = 'a';
    expect(sel.selected).toBeNull();
  });

  it('a task moved that isn’t the open one leaves that open, one opened meanwhile too', async () => {
    const { sel } = setUp();
    sel.open('b');
    await sel.alongMove('a', async () => 'a-copy');
    expect(sel.selected?.id).toBe('b');
    await sel.alongMove('b', async () => {
      sel.open('a');
      return 'b-copy';
    });
    expect(sel.selected?.id).toBe('a');
    // Not moved after all
    await sel.alongMove('a', async () => undefined);
    expect(sel.selected?.id).toBe('a');
  });

  it('shows no task open in the trash', () => {
    const { sel, ws } = setUp();
    sel.open('a');
    ws.nav.current = 'trash';
    expect(sel.selected).toBeNull();
  });

  it('Ctrl-click adds the open task and the clicked one to the selection, and takes it out again', () => {
    const { sel } = setUp();
    sel.pick('a');
    sel.pick('c', click({ ctrlKey: true }));
    expect([...sel.picked]).toEqual(['a', 'c']);
    expect(sel.selectedId).toBeNull();
    sel.pick('a', click({ metaKey: true }));
    expect([...sel.picked]).toEqual(['c']);
    expect(sel.anchor).toBe('a');
  });

  it('Shift-click selects the rows between, in the order shown', () => {
    const { sel } = setUp();
    sel.pick('b');
    sel.pick('d', click({ shiftKey: true }));
    expect([...sel.picked]).toEqual(['b', 'c', 'd']);
    sel.pick('a', click({ shiftKey: true }));
    expect([...sel.picked]).toEqual(['a', 'b']);
    // From a task no longer on screen: just the clicked one.
    rows.ids = ['c', 'd'];
    sel.anchor = 'gone';
    sel.pick('d', click({ shiftKey: true }));
    expect([...sel.picked]).toEqual(['d']);
  });

  it('on a touch screen, a tap while selecting adds or removes the task', () => {
    const { sel } = setUp();
    sel.hold('a');
    expect([...sel.picked]).toEqual(['a']);
    sel.pick('b', click({ pointerType: 'touch' }));
    sel.pick('a', click({ pointerType: 'touch' }));
    expect([...sel.picked]).toEqual(['b']);
    sel.swipePick('c');
    sel.swipePick('b');
    expect([...sel.picked]).toEqual(['c']);
    expect(sel.selectedId).toBeNull();
  });

  it('the selected tasks and the members of their one shared list', () => {
    const { sel } = setUp();
    sel.swipePick('a');
    sel.swipePick('b');
    sel.swipePick('gone');
    expect(sel.pickedTasks.map((t) => t.id)).toEqual(['a', 'b']);
    expect(sel.pickedMembers).toEqual([{ id: 'member-of-l1' }]);
    sel.swipePick('d');
    expect(sel.pickedMembers).toEqual([]);
  });

  it('a mouse click puts the focus on the title: in its row beside the panel, else in the details', () => {
    const { sel, ws } = setUp();
    sel.pick('a', onTitle());
    expect([sel.rowTitleFocus, sel.titleFocus]).toEqual(['a', null]);
    // A title with links is edited in the panel.
    sel.pick('linked', onTitle());
    expect([sel.rowTitleFocus, sel.titleFocus]).toEqual([null, 'linked']);
    // Beside the panel, a click elsewhere on the row focuses nothing, so keys stay shortcuts
    // (lfas9EI0).
    sel.pick('b', click());
    expect([sel.rowTitleFocus, sel.titleFocus]).toEqual([null, null]);
    sel.pick('linked', click());
    expect([sel.rowTitleFocus, sel.titleFocus]).toEqual([null, null]);
    ws.shell.paneShown = false;
    sel.pick('b', click());
    expect([sel.rowTitleFocus, sel.titleFocus]).toEqual([null, 'b']);
    // Touch: no focus.
    sel.pick('c', click({ pointerType: 'touch' }));
    expect([sel.rowTitleFocus, sel.titleFocus]).toEqual([null, null]);
  });

  it('on a board, the title is edited in its card only when cards open in the panel', () => {
    const { sel, ws } = setUp();
    ws.nav.board = true;
    expect(sel.titleInRow).toBe(false);
    ws.shell.paned = true;
    expect(sel.titleInRow).toBe(true);
  });

  it('a task only to look at opens, and is never selected to act on (TZUZD20X)', () => {
    const { sel } = setUp();
    rows.ids = ['a', 'hers', 'b'];
    sel.pick('hers', onTitle());
    expect(sel.selectedId).toBe('hers');
    // (Nothing to type into.)
    expect([sel.titleFocus, sel.rowTitleFocus]).toEqual([null, null]);
    // Ctrl on another starts with that one alone; on this one, it just opens.
    sel.pick('a', click({ ctrlKey: true }));
    expect([...sel.picked]).toEqual(['a']);
    sel.pick('hers', click({ ctrlKey: true }));
    expect([sel.picked.size, sel.selectedId]).toEqual([0, 'hers']);
    // Shift over it leaves it out.
    sel.pick('a');
    sel.pick('b', click({ shiftKey: true }));
    expect([...sel.picked].sort()).toEqual(['a', 'b']);
    sel.picked.clear();
    sel.hold('hers');
    sel.swipePick('hers');
    expect(sel.picked.size).toBe(0);
  });

  it('phones: a tap beside the open card closes it', () => {
    const { sel } = setUp(true);
    expect(sel.titleInRow).toBe(false);
    sel.pick('a');
    sel.pick('b');
    expect(sel.selectedId).toBeNull();
    sel.pick('b');
    expect(sel.selectedId).toBe('b');
  });

  it('opening another task closes a new one being written, and follows into the enlarged panel', () => {
    const { sel, ws } = setUp();
    let closed = 0;
    ws.addBar.newCard = true;
    ws.addBar.closeNewCard = () => void closed++;
    sel.open('a');
    expect(closed).toBe(1);
    ws.shell.expandedId = 'a';
    sel.open('b');
    expect(ws.shell.expandedId).toBe('b');
    expect(sel.anchor).toBe('b');
  });
});
