// changeChecklist: the kernel half of the core's `checklist` Events (DR-2, gohxtBNy), as the web's
// checklist editor calls it.
import { describe, expect, it } from 'vitest';
import {
  changeChecklist,
  checklistItems,
  createItem,
  createList,
  generateKey,
  MemoryStorage,
  setChecklistMode,
  SyncEngine,
  updateChecklist,
  updateItem,
} from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../test-support/src/fake-server';

async function setUp(storage = new MemoryStorage()) {
  const e = await SyncEngine.create({
    storage,
    transport: new FakeServer().transport(),
    userId: FAKE_USER_ID,
    masterKey: await generateKey(),
  });
  const list = await createList(e, { name: 'List', order: 'a1' });
  const task = await createItem(e, list, { title: 'Shop', order: 'a1' });
  await updateItem(e, task, { checklistMode: true });
  const lines = async () => {
    const r = await e.storage.get(task);
    const fields = r!.payload!.type === 'item' ? r!.payload!.fields : ({} as never);
    return checklistItems(fields.checklist as never) as { id: string; text: string }[];
  };
  const texts = async () => (await lines()).map((l) => l.text);
  return { e, task, lines, texts };
}

describe('changeChecklist', () => {
  it('adds, edits, moves, deletes and restores a line', async () => {
    const { e, task, lines, texts } = await setUp();
    const a = await changeChecklist(e, task, { op: 'add', text: 'milk' });
    const b = await changeChecklist(e, task, { op: 'add', text: 'eggs', line: 'b1' });
    expect(b).toBe('b1');
    expect(await changeChecklist(e, task, { op: 'add', text: '  ' })).toBeNull();
    // An empty line with its ID picked: the line Enter opens to type into.
    await changeChecklist(e, task, { op: 'add', text: '', after: a, line: 'n1' });
    expect(await texts()).toEqual(['milk', '', 'eggs']);
    await changeChecklist(e, task, { op: 'edit', line: 'n1', text: 'oat\nmilk' });
    expect(await texts()).toEqual(['milk', 'oat milk', 'eggs']);
    await changeChecklist(e, task, { op: 'move', line: 'b1', to: 0 });
    expect(await texts()).toEqual(['eggs', 'milk', 'oat milk']);
    expect(await changeChecklist(e, task, { op: 'move', line: 'b1', to: 0 })).toBeNull();
    await changeChecklist(e, task, { op: 'delete', line: a! });
    expect(await texts()).toEqual(['eggs', 'oat milk']);
    await changeChecklist(e, task, { op: 'restore', line: a! });
    expect(await texts()).toEqual(['eggs', 'milk', 'oat milk']);
    await changeChecklist(e, task, { op: 'tick', line: 'b1', done: true });
    expect((await lines()).map((l) => l.id).at(-1)).toBe('b1');
  });

  // The card still shows the checklist for a moment, and writes the line typed as it goes.
  it('puts a line typed as the checklist became text into the notes (wfgdxuBA)', async () => {
    const { e, task, texts } = await setUp();
    const body = async () => {
      const p = (await e.storage.get(task))!.payload!;
      return p.type === 'item' ? p.fields.body : null;
    };
    await updateItem(e, task, { checklistMode: false, body: 'For Sunday' });
    await changeChecklist(e, task, { op: 'add', text: 'milk', line: 'm1' });
    expect(await body()).toBe('For Sunday\n\n- [ ] milk');
    expect(await texts()).toEqual([]);
    // The same again (after a reload), and typing on in it.
    expect(await changeChecklist(e, task, { op: 'add', text: 'milk', line: 'm1' })).toBeNull();
    await changeChecklist(e, task, { op: 'add', text: '', line: 'n1' });
    expect(await body()).toBe('For Sunday\n\n- [ ] milk');
    await changeChecklist(e, task, { op: 'edit', line: 'n1', text: 'eg' });
    await changeChecklist(e, task, { op: 'edit', line: 'n1', text: 'eggs' });
    await changeChecklist(e, task, { op: 'edit', line: 'm1', text: 'oat milk' });
    expect(await body()).toBe('For Sunday\n\n- [ ] oat milk\n- [ ] eggs');
    // Emptied and typed anew it's still the one box.
    await changeChecklist(e, task, { op: 'edit', line: 'n1', text: '' });
    await changeChecklist(e, task, { op: 'edit', line: 'n1', text: 'ham' });
    expect(await body()).toBe('For Sunday\n\n- [ ] oat milk\n- [ ] ham');
    // A line the device that made it text hadn't heard of, so it isn't deleted.
    await updateChecklist(e, task, { u1: { text: 'fi', done: null, order: 'b0' } });
    await changeChecklist(e, task, { op: 'edit', line: 'u1', text: 'fish' });
    await changeChecklist(e, task, { op: 'edit', line: 'u1', text: 'fish fingers' });
    expect(await body()).toBe('For Sunday\n\n- [ ] oat milk\n- [ ] ham\n- [ ] fish fingers');
    expect(await texts()).toEqual([]);
    // A note keeps its checklist, for when it's a task again.
    await updateItem(e, task, { checklistMode: true, kind: 'note' });
    await changeChecklist(e, task, { op: 'add', text: 'bread' });
    expect(await texts()).toEqual(['bread']);
  });

  // Two people's equal lines, each put into the notes on its own device, are one box there.
  it("typing on in a line leaves the one box that's another line's as well (kzi5E7I1)", async () => {
    const { e, task } = await setUp();
    const deletedAt = '2026-12-29T09:00:00.000Z';
    await updateItem(e, task, { checklistMode: false, body: '- [ ] milk' });
    await updateChecklist(e, task, {
      m1: { text: 'milk', done: null, order: 'b0', deletedAt },
      m2: { text: 'milk', done: null, order: 'b1', deletedAt },
    });
    await changeChecklist(e, task, { op: 'edit', line: 'm1', text: 'bre' });
    await changeChecklist(e, task, { op: 'edit', line: 'm1', text: 'bread' });
    const p = (await e.storage.get(task))!.payload!;
    expect(p.type === 'item' && p.fields.body).toBe('- [ ] milk\n- [ ] bread');
  });

  // Your box is gone from the notes, and theirs says the same, ticked.
  it("typing on in a line leaves a box ticked otherwise that can be another line's (kzi5E7I1)", async () => {
    const deletedAt = '2026-12-29T09:00:00.000Z';
    const edited = async (body: string, others: Record<string, string>) => {
      const { e, task } = await setUp();
      await updateItem(e, task, { checklistMode: false, body });
      const other = Object.entries(others).map(([id, done]) => [
        id,
        { text: 'milk', done, order: id, deletedAt },
      ]);
      await updateChecklist(e, task, {
        m1: { text: 'milk', done: null, order: 'b0', deletedAt },
        ...(Object.fromEntries(other) as object),
      });
      await changeChecklist(e, task, { op: 'edit', line: 'm1', text: 'bread' });
      const p = (await e.storage.get(task))!.payload!;
      return p.type === 'item' ? p.fields.body : null;
    };
    const theirs = { m2: '2026-12-29T08:00:00.000Z' };
    expect(await edited('- [x] milk', theirs)).toBe('- [x] milk\n- [ ] bread');
    expect(await edited('- [x] milk\n- [x] milk', theirs)).toBe(
      '- [x] milk\n- [x] milk\n- [ ] bread',
    );
    // Two boxes, one of them typed into the notes: which is this line's isn't known.
    expect(await edited('- [x] milk\n- [x] milk', {})).toBe('- [x] milk\n- [x] milk\n- [ ] bread');
    // The only one that says it, ticked in the notes: its own.
    expect(await edited('- [x] milk', {})).toBe('- [x] bread');
  });

  it("never takes somebody else's box in the notes for a line that wasn't there (wfgdxuBA)", async () => {
    const { e, task } = await setUp();
    const body = async () => {
      const p = (await e.storage.get(task))!.payload!;
      return p.type === 'item' ? p.fields.body : null;
    };
    await updateItem(e, task, { checklistMode: false, body: '- [ ] milk\n- [ ] eggs' });
    const line = (text: string, order: string, done: string | null = null) => ({
      text,
      done,
      order,
    });
    await updateChecklist(e, task, {
      u1: line('milk', 'b0'),
      u2: line('fish', 'b1'),
      u3: line('ham', 'b2', '2026-12-29T08:00:00.000Z'),
    });
    // The same words, only a space more, and a ticked one.
    await changeChecklist(e, task, { op: 'edit', line: 'u1', text: 'milk for Ann' });
    await changeChecklist(e, task, { op: 'edit', line: 'u2', text: 'fish ' });
    await changeChecklist(e, task, { op: 'edit', line: 'u3', text: 'hams' });
    expect(await body()).toBe('- [ ] milk\n- [ ] eggs\n- [ ] milk for Ann\n- [ ] fish\n- [x] hams');
    // Of two boxes that say the same, the one ticked as the line is.
    await updateItem(e, task, { body: '- [ ] hams\n- [x] hams' });
    await changeChecklist(e, task, { op: 'edit', line: 'u3', text: 'two hams' });
    expect(await body()).toBe('- [ ] hams\n- [x] two hams');
    // A line break of another kind doesn't make a box of each save.
    for (const text of ['two\u2028h', 'two\u2028ha', 'two\u2028ham'])
      await changeChecklist(e, task, { op: 'edit', line: 'u3', text });
    expect(await body()).toBe('- [ ] hams\n- [x] two ham');
  });

  // The Undo of a deleted line is still on the screen when the checklist is turned into text.
  it('puts a line whose deletion is undone after that back into the notes (kzi5E7I1)', async () => {
    const { e, task, texts } = await setUp();
    const body = async () => {
      const p = (await e.storage.get(task))!.payload!;
      return p.type === 'item' ? p.fields.body : null;
    };
    const a = (await changeChecklist(e, task, { op: 'add', text: 'milk' }))!;
    const b = (await changeChecklist(e, task, { op: 'add', text: 'eggs' }))!;
    await changeChecklist(e, task, { op: 'tick', line: a, done: true });
    await changeChecklist(e, task, { op: 'delete', line: a });
    await changeChecklist(e, task, { op: 'delete', line: b });
    await updateItem(e, task, { checklistMode: false, body: '- [ ] eggs' });
    await changeChecklist(e, task, { op: 'restore', line: a });
    expect(await body()).toBe('- [ ] eggs\n- [x] milk');
    expect(await texts()).toEqual([]);
    // Once is enough, and one that went there with the others is there.
    expect(await changeChecklist(e, task, { op: 'restore', line: a })).toBeNull();
    expect(await changeChecklist(e, task, { op: 'restore', line: b })).toBeNull();
    expect(await body()).toBe('- [ ] eggs\n- [x] milk');
  });

  // Another device deletes the task while its card is open here: what's typed next stays with it,
  // as the title and the notes do, for when it's taken back out of the trash.
  it('changes the lines of a task in the trash too (wfgdxuBA)', async () => {
    const { e, task, lines, texts } = await setUp();
    const a = await changeChecklist(e, task, { op: 'add', text: 'milk' });
    await updateItem(e, task, { deletedAt: new Date().toISOString() });
    const b = await changeChecklist(e, task, { op: 'add', text: 'eggs' });
    expect(b).not.toBeNull();
    await changeChecklist(e, task, { op: 'edit', line: a!, text: 'oat milk' });
    await changeChecklist(e, task, { op: 'tick', line: b!, done: true });
    await updateItem(e, task, { deletedAt: null });
    expect(await texts()).toEqual(['oat milk', 'eggs']);
    expect((await lines()).map((l) => !!(l as { done?: string | null }).done)).toEqual([
      false,
      true,
    ]);
  });

  it('does nothing to a task that is gone, or a line that is not there', async () => {
    const { e, task } = await setUp();
    expect(await changeChecklist(e, 'nope', { op: 'add', text: 'x' })).toBeNull();
    expect(await changeChecklist(e, task, { op: 'edit', line: 'nope', text: 'x' })).toBeNull();
    expect(await changeChecklist(e, task, { op: 'restore', line: 'nope' })).toBeNull();
  });
});

describe('setChecklistMode', () => {
  const fieldsOf = async (e: SyncEngine, task: string) => {
    const p = (await e.storage.get(task))!.payload!;
    if (p.type !== 'item') throw new Error('no task');
    return p.fields;
  };

  // Another device adds a line and rewords one a moment before "Checklist off" here: neither is on
  // the screen yet, and the notes made from the screen were without them.
  it('puts the lines that are stored into the notes (eSh4AABt)', async () => {
    const { e, task, texts } = await setUp();
    await updateItem(e, task, { body: 'For Sunday' });
    const milk = await changeChecklist(e, task, { op: 'add', text: 'milk' });
    await changeChecklist(e, task, { op: 'add', text: 'eggs' });
    await changeChecklist(e, task, { op: 'edit', line: milk!, text: 'oat milk' });
    const off = { on: false, body: 'For Sunday', was: 'For Sunday' };
    expect(await setChecklistMode(e, task, off)).toBe(true);
    const { body, checklistMode } = await fieldsOf(e, task);
    expect(body).toBe('For Sunday\n\n- [ ] oat milk\n- [ ] eggs');
    expect(checklistMode).toBe(false);
    expect(await texts()).toEqual([]);
    // Off already: they aren't put there again.
    expect(await setChecklistMode(e, task, off)).toBe(false);
    expect((await fieldsOf(e, task)).body).toBe(body);
  });

  /** Storage where something else is stored right before the next write */
  class Late extends MemoryStorage {
    first?: () => Promise<unknown>;
    override async modify(...args: Parameters<MemoryStorage['modify']>) {
      const first = this.first;
      this.first = undefined;
      await first?.();
      return super.modify(...args);
    }
  }

  // Between reading the lines and writing the notes, a sync or another tab stores more of them.
  it('has lines stored as it writes in the notes too (eSh4AABt)', async () => {
    const storage = new Late();
    const { e, task, texts } = await setUp(storage);
    const milk = await changeChecklist(e, task, { op: 'add', text: 'milk' });
    await e.historyWritten();
    storage.first = async () => {
      await changeChecklist(e, task, { op: 'edit', line: milk!, text: 'oat milk' });
      await changeChecklist(e, task, { op: 'add', text: 'eggs' });
    };
    expect(await setChecklistMode(e, task, { on: false })).toBe(true);
    expect((await fieldsOf(e, task)).body).toBe('- [ ] oat milk\n- [ ] eggs');
    expect(await texts()).toEqual([]);
  });

  it('puts a line added as the checklist becomes text into the notes (eSh4AABt)', async () => {
    const storage = new Late();
    const { e, task, texts } = await setUp(storage);
    await e.historyWritten();
    storage.first = () => setChecklistMode(e, task, { on: false });
    await changeChecklist(e, task, { op: 'add', text: 'milk' });
    expect((await fieldsOf(e, task)).body).toBe('- [ ] milk');
    expect(await texts()).toEqual([]);
  });

  // The Android app sends them with the switch alone.
  it("keeps what was typed in the notes when there's nothing to switch (eSh4AABt)", async () => {
    const storage = new Late();
    const { e, task } = await setUp(storage);
    const on = (was: string, body: string) => setChecklistMode(e, task, { on: true, body, was });
    await updateItem(e, task, { checklistMode: false });
    await e.historyWritten();
    storage.first = () => updateItem(e, task, { checklistMode: true });
    expect(await on('', 'For Sunday')).toBe(true);
    expect(await fieldsOf(e, task)).toMatchObject({ body: 'For Sunday', checklistMode: true });
    expect(await on('For Sunday', 'For Sunday')).toBe(false);
    // A note has no checklist.
    await updateItem(e, task, { checklistMode: false, kind: 'note' });
    expect(await on('For Sunday', 'For Sunday\n- [ ] milk')).toBe(true);
    const { body, checklistMode } = await fieldsOf(e, task);
    expect(body).toBe('For Sunday\n- [ ] milk');
    expect(checklistMode).toBe(false);
  });

  it('makes lines of the notes with the IDs picked, and of a box that came in since (eSh4AABt)', async () => {
    const { e, task, lines, texts } = await setUp();
    const body = 'For Sunday\n- [ ] milk\n- [x] eggs';
    await updateItem(e, task, { checklistMode: false, body: `${body}\n- [ ] bread` });
    const picked = [
      { id: 'l1', text: 'milk' },
      { id: 'l2', text: 'eggs' },
    ];
    const on = { on: true, body, was: body, lines: picked };
    expect(await setChecklistMode(e, task, on)).toBe(true);
    expect((await fieldsOf(e, task)).body).toBe('For Sunday');
    expect(await texts()).toEqual(['milk', 'bread', 'eggs']);
    expect((await lines()).map((l) => l.id).filter((l) => l.startsWith('l'))).toEqual(['l1', 'l2']);
    expect(await setChecklistMode(e, task, on)).toBe(false);
    expect(await setChecklistMode(e, 'nope', on)).toBe(false);
  });

  /** Two devices' writes in the same millisecond are in no order: what comes next is later */
  const later = () => new Promise((r) => setTimeout(r, 5));

  /** The same task on two devices of one account */
  async function onTwo() {
    const server = new FakeServer();
    const masterKey = await generateKey();
    const device = () =>
      SyncEngine.create({
        storage: new MemoryStorage(),
        transport: server.transport(),
        userId: FAKE_USER_ID,
        masterKey,
      });
    const [a, b] = [await device(), await device()];
    const list = await createList(a, { name: 'List', order: 'a1' });
    const task = await createItem(a, list, { title: 'Shop', order: 'a1' });
    await updateItem(a, task, { checklistMode: true });
    const milk = (await changeChecklist(a, task, { op: 'add', text: 'milk' }))!;
    const eggs = (await changeChecklist(a, task, { op: 'add', text: 'eggs' }))!;
    const sync = async () => {
      for (const e of [a, b, a, b]) await e.sync();
    };
    await sync();
    const linesOf = async (e: SyncEngine) =>
      checklistItems((await fieldsOf(e, task)).checklist as never).map((l) => l.text);
    return { a, b, task, milk, eggs, sync, linesOf };
  }

  // Off and on again made new lines of the notes: the words were in the deleted old one.
  it('keeps the words changed in a line meanwhile, off and on again (kzi5E7I1)', async () => {
    const { a, b, task, milk, sync, linesOf } = await onTwo();
    await changeChecklist(b, task, { op: 'edit', line: milk, text: 'oat milk' });
    await setChecklistMode(a, task, { on: false });
    await setChecklistMode(a, task, { on: true });
    expect(await linesOf(a)).toEqual(['milk', 'eggs']);
    await sync();
    for (const e of [a, b]) expect(await linesOf(e)).toEqual(['oat milk', 'eggs']);
  });

  it('has each line once when two devices turn it on again (kzi5E7I1)', async () => {
    const { a, b, task, sync, linesOf } = await onTwo();
    await setChecklistMode(a, task, { on: false });
    await sync();
    const { body } = await fieldsOf(a, task);
    // Another box with the same words is a line of its own.
    await updateItem(a, task, { body: `${body}\n- [ ] milk` });
    await setChecklistMode(a, task, { on: true });
    await setChecklistMode(b, task, { on: true });
    await sync();
    for (const e of [a, b]) expect((await linesOf(e)).sort()).toEqual(['eggs', 'milk', 'milk']);
  });

  it('never makes a box typed since a line that was deleted by hand (kzi5E7I1)', async () => {
    const { a, b, task, milk, sync, linesOf } = await onTwo();
    await changeChecklist(a, task, { op: 'delete', line: milk });
    await setChecklistMode(a, task, { on: false });
    await updateItem(a, task, { body: '- [ ] milk\n- [x] eggs' });
    await setChecklistMode(a, task, { on: true });
    // Deleted by hand here too, after that: the one that was there, not the new one.
    await changeChecklist(b, task, { op: 'delete', line: milk });
    await sync();
    for (const e of [a, b]) {
      expect(await linesOf(e)).toEqual(['milk', 'eggs']);
      const { checklist } = await fieldsOf(e, task);
      expect(checklistItems(checklist as never).map((l) => !!l.done)).toEqual([false, true]);
    }
  });

  // Lines deleted that long ago lose their words with the next write.
  it('has its lines after a month as text (kzi5E7I1)', async () => {
    const { e, task, texts } = await setUp();
    await changeChecklist(e, task, { op: 'add', text: 'milk' });
    await changeChecklist(e, task, { op: 'add', text: 'eggs' });
    const day = 86_400_000;
    await setChecklistMode(e, task, { on: false }, Date.now() - 31 * day);
    await setChecklistMode(e, task, { on: true });
    expect(await texts()).toEqual(['milk', 'eggs']);
    expect((await fieldsOf(e, task)).body).toBe('');
  });

  // The one that ends as text never changed the notes, so the other's, without the boxes, were taken.
  it('keeps the lines when one turns it on and another on and off (kzi5E7I1)', async () => {
    for (const first of ['a', 'b'] as const) {
      const two = await onTwo();
      const { a, b, task, sync, linesOf } = two;
      await setChecklistMode(a, task, { on: false });
      await sync();
      await setChecklistMode(a, task, { on: true });
      await setChecklistMode(b, task, { on: true });
      await later();
      await setChecklistMode(a, task, { on: false });
      await two[first].sync();
      await sync();
      for (const e of [a, b]) {
        expect(await fieldsOf(e, task)).toMatchObject({
          checklistMode: false,
          body: '- [ ] milk\n- [ ] eggs',
        });
        expect(await linesOf(e)).toEqual([]);
      }
    }
  });

  // Whatever else was deleted by hand with the same words.
  it('counts a line deleted by hand for nothing when one ends as text (kzi5E7I1)', async () => {
    const { a, b, task, milk, sync } = await onTwo();
    await changeChecklist(a, task, { op: 'delete', line: milk });
    await changeChecklist(a, task, { op: 'add', text: 'milk' });
    await setChecklistMode(a, task, { on: false });
    await sync();
    await setChecklistMode(a, task, { on: true });
    await setChecklistMode(b, task, { on: true });
    await later();
    await setChecklistMode(a, task, { on: false });
    await sync();
    const notes = async (e: SyncEngine) => (await fieldsOf(e, task)).body.split('\n').sort();
    for (const e of [a, b]) expect(await notes(e)).toEqual(['- [ ] eggs', '- [ ] milk']);

    const two = await onTwo();
    const more = await changeChecklist(two.b, two.task, { op: 'add', text: 'milk' });
    await changeChecklist(two.b, two.task, { op: 'delete', line: more! });
    await setChecklistMode(two.a, two.task, { on: false });
    await two.sync();
    for (const e of [two.a, two.b])
      expect((await fieldsOf(e, two.task)).body).toBe('- [ ] milk\n- [ ] eggs');
  });

  it('leaves a line out of the notes whose box was deleted there (kzi5E7I1)', async () => {
    const { a, b, task, sync } = await onTwo();
    await setChecklistMode(a, task, { on: false });
    await updateItem(a, task, { body: '- [ ] eggs' });
    await updateItem(b, task, { title: 'Shopping' });
    await sync();
    for (const e of [a, b]) expect((await fieldsOf(e, task)).body).toBe('- [ ] eggs');
  });

  it('gives the ticked one of two equal lines its own back (kzi5E7I1)', async () => {
    const { a, b, task, milk, sync, linesOf } = await onTwo();
    const open = (await changeChecklist(a, task, { op: 'add', text: 'milk' }))!;
    await changeChecklist(a, task, { op: 'tick', line: milk, done: true });
    await sync();
    await changeChecklist(b, task, { op: 'edit', line: open, text: 'oat milk' });
    await setChecklistMode(a, task, { on: false });
    await setChecklistMode(a, task, { on: true });
    await sync();
    for (const e of [a, b]) {
      expect(await linesOf(e)).toEqual(['eggs', 'oat milk', 'milk']);
      const { checklist } = await fieldsOf(e, task);
      const done = checklistItems(checklist as never).map((l) => !!l.done);
      expect(done).toEqual([false, false, true]);
    }
  });
});
