// A tick or a new line comes back from the core with its own time or order: seen all the same, so
// what another device does to the line afterwards stays when the checklist becomes text.
import { flushSync } from 'svelte';
import { expect, it, vi } from 'vitest';
vi.mock('@ensydo/kernel', () => ({
  newId: async () => 'n',
  ordersBetween: () => [],
  checklistItems: () => [],
}));
vi.mock('#lib/undo.js', () => ({ undoable: () => {} }));
import { checklistMode } from './checklist.svelte.js';

function setUp(checklist: unknown[], body = '', saved: object = {}) {
  const task = $state({ id: 't', checklistMode: true, checklist: checklist as never[] });
  const wrote = vi.fn();
  const p = {
    get task() {
      return task;
    },
    onchange: wrote,
    onchecklist: vi.fn(),
    onchecklistchange: vi.fn(),
    ...saved,
  };
  const edit = { settle() {}, body, wrote() {} };
  let c!: ReturnType<typeof checklistMode>;
  const stop = $effect.root(() => {
    c = checklistMode(p as never, { root: null, explain() {} } as never, edit as never);
  });
  flushSync();
  return { task, c, wrote, stop };
}
it('a line added here and deleted on another device stays deleted when the checklist becomes text', async () => {
  const milk = { id: 'm', text: 'milk', done: '2026-12-22T08:00:00.000Z', order: 'a5' };
  const { task, c, wrote, stop } = setUp([milk]);
  // The web's order: after the last OPEN line; the kernel's: after all lines.
  c.changeLine(
    't',
    { op: 'add', text: 'eggs', after: null, line: 'e' },
    { e: { text: 'eggs', order: 'a0' } },
  );
  flushSync();
  task.checklist = [{ id: 'e', text: 'eggs', done: null, order: 'a6' }, milk] as never[];
  flushSync();
  task.checklist = [milk] as never[]; // deleted elsewhere, synced in
  flushSync();
  await c.toggleChecklist();
  stop();
  expect(wrote.mock.calls[0]![1].body).toBe('- [x] milk');
});
it('a box ticked here and unticked on another device is unticked when the checklist becomes text', async () => {
  const { task, c, wrote, stop } = setUp([{ id: 'm', text: 'milk', done: null, order: 'a0' }]);
  c.changeLine(
    't',
    { op: 'tick', line: 'm', done: true },
    { m: { done: '2026-12-22T08:00:00.000Z' } },
  );
  flushSync();
  task.checklist = [
    { id: 'm', text: 'milk', done: '2026-12-22T08:00:00.004Z', order: 'a0' },
  ] as never[];
  flushSync();
  task.checklist = [{ id: 'm', text: 'milk', done: null, order: 'a0' }] as never[];
  flushSync();
  await c.toggleChecklist();
  stop();
  expect(wrote.mock.calls[0]![1].body).toBe('- [ ] milk');
});

it('a line moved just now is where it was moved to when the checklist becomes text', async () => {
  const line = (id: string, order: string) => ({ id, text: id, done: null, order });
  const { task, c, wrote, stop } = setUp([line('a', 'a0'), line('b', 'a1')]);
  c.changeLine('t', { op: 'move', line: 'a', to: 1 }, { a: { order: 'a2' } });
  flushSync();
  // Another change comes in before the move does.
  task.checklist = [line('a', 'a0'), line('b', 'a1')] as never[];
  flushSync();
  await c.toggleChecklist();
  stop();
  expect(wrote.mock.calls[0]![1].body).toBe('- [ ] b\n- [ ] a');
});

it('a line typed as another device made the checklist text isn’t added to it again (wfgdxuBA)', async () => {
  const { task, c, wrote, stop } = setUp([]);
  c.changeLine(
    't',
    { op: 'add', text: 'eggs', after: null, line: 'e' },
    { e: { text: 'eggs', order: 'a0' } },
  );
  task.checklistMode = false;
  flushSync();
  task.checklistMode = true;
  flushSync();
  await c.toggleChecklist();
  stop();
  expect(wrote.mock.calls[0]![1].body).toBe('');
});

it('says what the description was made from, so lines that came in since stay (xPVCgqqw)', async () => {
  const { c, wrote, stop } = setUp([{ id: 'm', text: 'milk', done: null, order: 'a0' }], 'shop');
  await c.toggleChecklist();
  await c.toggleChecklist();
  stop();
  expect(wrote.mock.calls.map((call) => call.slice(1))).toEqual([
    [{ body: 'shop\n\n- [ ] milk', checklistMode: false }, 'shop'],
    [{ body: 'shop', checklistMode: true }, 'shop'],
  ]);
});

it('leaves making the notes from the lines to the core, which has those not shown yet (eSh4AABt)', async () => {
  const onchecklistmode = vi.fn();
  const milk = { id: 'm', text: 'milk', done: null, order: 'a0' };
  const { c, wrote, stop } = setUp([milk], 'shop', { onchecklistmode });
  await c.toggleChecklist();
  stop();
  expect(onchecklistmode.mock.calls).toEqual([
    ['t', { on: false, body: 'shop', was: 'shop' }, 'shop\n\n- [ ] milk'],
  ]);
  expect(wrote).not.toHaveBeenCalled();
});
