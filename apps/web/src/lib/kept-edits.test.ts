import {
  changeChecklist,
  completeItem,
  createComment,
  createItem,
  createList,
  generateKey,
  localCrypto,
  MemoryStorage,
  moveTree,
  RecordTooLargeError,
  setChecklistMode,
  SyncEngine,
  updateItem,
  type ChecklistChange,
} from '@ensydo/kernel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeptEdits, stampsOf } from './kept-edits';
// (Loaded here, not in the first test: `restore` imports it when there's something kept.)
import './kept-restore';
import { setSealedItem, useLocalSealer } from './sealed-local';

// Its values are its own keys, as a browser's (Object.keys).
const storage = Object.create({
  getItem(this: Record<string, string>, k: string) {
    return this[k] ?? null;
  },
  setItem(this: Record<string, string>, k: string, v: string) {
    this[k] = v;
  },
  removeItem(this: Record<string, string>, k: string) {
    delete this[k];
  },
}) as Record<string, string>;
vi.stubGlobal('localStorage', storage);
const DB = 'ensydo-u1';
const OTHER = '00000000-0000-4000-8000-0000000000cc';
const never = new Promise<void>(() => {});
let engine: SyncEngine;
let id: string;

const task = (title = 'Groceries', body = 'Milk') => ({ id, title, body });
const stored = async () => {
  const p = (await engine.storage.get(id))?.payload;
  return p?.type === 'item' ? { title: p.fields.title, body: p.fields.body } : null;
};

beforeEach(async () => {
  const c = await localCrypto();
  useLocalSealer({ c, k: c.key(c.newKey()) });
  engine = await SyncEngine.create({
    storage: new MemoryStorage(),
    transport: {
      pull: () => Promise.reject(new TypeError('offline')),
      push: () => Promise.reject(new TypeError('offline')),
    },
    userId: '00000000-0000-4000-8000-000000000001',
    masterKey: await generateKey(),
  });
  const list = await createList(engine, { name: 'Home', order: 'a' });
  id = await createItem(engine, list, { title: 'Groceries', body: 'Milk', order: 'a0' });
});
afterEach(() => {
  for (const k of Object.keys(storage)) delete storage[k];
});

describe('text edits the page went away with', () => {
  it('are written at the next start, sealed until then', async () => {
    const page = new KeptEdits();
    page.note(DB, task(), { title: 'Groceries and more' }, never);
    page.note(DB, task('Groceries and more'), { title: 'Groceries and more yet' }, never);
    page.note(DB, task(), { body: 'Milk\nBread' }, never);
    expect(Object.keys(storage)).toEqual([]);
    page.keep();
    expect(Object.keys(storage)).toHaveLength(1);
    expect(Object.values(storage).join()).not.toContain('more');

    await new KeptEdits().restore(DB, engine);
    expect(await stored()).toEqual({ title: 'Groceries and more yet', body: 'Milk\nBread' });
    expect(Object.keys(storage)).toEqual([]);
  });

  it('are gone once their write is done; a failed one stays', async () => {
    const page = new KeptEdits();
    let done!: () => void;
    let fail!: (e: Error) => void;
    page.note(DB, task(), { title: 'A' }, new Promise<void>((r) => (done = r)));
    page.keep();
    expect(Object.keys(storage)).toHaveLength(1);
    done();
    await vi.waitFor(() => expect(Object.keys(storage)).toEqual([]));
    page.note(DB, task(), { title: 'B' }, new Promise<void>((_, r) => (fail = r)));
    page.keep();
    fail(new Error('the page goes'));
    await new Promise((r) => setTimeout(r));
    expect(Object.keys(storage)).toHaveLength(1);
  });

  it("don't write over a title changed since; a description is merged", async () => {
    const page = new KeptEdits();
    page.note(DB, task(), { title: 'Mine', body: 'Milk\nBread' }, never);
    page.keep();
    await updateItem(engine, id, { title: 'Newer', body: 'Eggs\nMilk' });
    await new KeptEdits().restore(DB, engine);
    expect(await stored()).toEqual({ title: 'Newer', body: 'Eggs\nMilk\nBread' });
  });

  it('that were stored after all are not merged in twice', async () => {
    const page = new KeptEdits();
    page.note(DB, task(), { body: 'Milk and' }, never);
    page.note(DB, task('Groceries', 'Milk and'), { body: 'Milk and bread' }, never);
    page.keep();
    const [key, value] = Object.entries(storage)[0]!;
    // Both stored, then only the first
    for (const body of ['Milk and bread', 'Milk and']) {
      storage[key] = value;
      await updateItem(engine, id, { body });
      await new KeptEdits().restore(DB, engine);
      expect((await stored())!.body).toBe('Milk and bread');
    }
    expect(Object.keys(storage)).toEqual([]);
  });

  // Hidden with a title being stored (failing, or hanging), done by the app started in another
  // tab: what's typed once back here is this page's own.
  it.each([
    ['failed', () => Promise.reject(new Error('the page goes'))],
    ['hangs', () => never],
  ] as const)('typed after another page did the kept one (its write %s) stay', async (_, write) => {
    const page = new KeptEdits();
    const title = page.note(DB, task(), { title: 'New' }, write());
    await new Promise((r) => setTimeout(r));
    page.keep();
    await new KeptEdits().restore(DB, engine);
    expect(await stored()).toEqual({ title: 'New', body: 'Milk' });

    const body = page.note(DB, task('New'), { body: 'Milk\nBread' }, never);
    expect(body()).toBe(false);
    expect(title()).toBe(true);
    page.keep();
    expect(Object.keys(storage)).toHaveLength(1);
    await new KeptEdits().restore(DB, engine);
    expect(await stored()).toEqual({ title: 'New', body: 'Milk\nBread' });
  });

  it('go with a later one that was stored, also when they had failed', async () => {
    const page = new KeptEdits();
    page.note(DB, task(), { title: 'Old' }, Promise.reject(new Error('no')));
    page.note(DB, task(), { body: 'Bread' }, never);
    page.note(DB, task(), { title: 'New' }, Promise.resolve());
    await new Promise((r) => setTimeout(r));
    page.keep();
    await new KeptEdits().restore(DB, engine);
    expect(await stored()).toEqual({ title: 'Groceries', body: 'Bread' });
  });

  it('typed over a text that came in after a failed edit are kept, that text once', async () => {
    const page = new KeptEdits();
    const no = () => Promise.reject(new Error('no'));
    page.note(DB, task(), { title: 'Failed', body: 'Milk\nEggs' }, no());
    const came = { title: 'Remote', body: 'Milk\nRemote' };
    await updateItem(engine, id, came);
    const typed = { title: 'Remote typed', body: 'Milk\nRemote\nBread' };
    page.note(DB, task(came.title, came.body), typed, never);
    page.keep();
    await new KeptEdits().restore(DB, engine);
    expect(await stored()).toEqual(typed);
  });

  it('are merged from the text they were typed over, not from a failed edit before it', async () => {
    const page = new KeptEdits();
    page.note(DB, task(), { body: 'Milk\nEggs' }, Promise.reject(new Error('no')));
    page.note(DB, task('', 'Milk\nRemote'), { body: 'Milk\nRemote\nBread' }, never);
    page.keep();
    await updateItem(engine, id, { body: 'Juice\nMilk\nRemote' });
    await new KeptEdits().restore(DB, engine);
    expect((await stored())!.body).toBe('Juice\nMilk\nRemote\nBread');
  });

  it('leave the lines that came in unseen while it was typed, stored or not', async () => {
    const page = new KeptEdits();
    const came = 'Milk\nEggs';
    await updateItem(engine, id, { body: came });
    // The field shows no eggs yet; the task has them.
    const typed = (was: string, now: string) => ({ was, made: `${now}\nEggs` });
    page.note(DB, task('', came), { body: 'Milk 2' }, never, typed('Milk', 'Milk 2'));
    page.note(DB, task('', came), { body: 'Milk 2 l' }, never, typed('Milk 2', 'Milk 2 l'));
    page.keep();
    const [key, value] = Object.entries(storage)[0]!;
    // None stored, the first, both
    for (const body of [came, 'Milk 2\nEggs', 'Milk 2 l\nEggs']) {
      storage[key] = value;
      await updateItem(engine, id, { body });
      await new KeptEdits().restore(DB, engine);
      expect((await stored())!.body).toBe('Milk 2 l\nEggs');
    }
  });

  it('are all there when the field was left in between, or a line was typed and deleted', async () => {
    const came = 'Milk\nEggs';
    for (const [first, second, now] of [
      // Left, then typed on in what it showed
      ['Milk 2', ['Milk 2\nEggs', 'Milk 2\nEggs\nTea'], 'Milk 2\nEggs\nTea'],
      ['Milk\nTea\nJam', ['Milk\nTea\nJam', 'Milk\nJam'], 'Milk\nEggs\nJam'],
    ] as const) {
      await updateItem(engine, id, { body: came });
      const page = new KeptEdits();
      const made = first === 'Milk 2' ? 'Milk 2\nEggs' : 'Milk\nEggs\nTea\nJam';
      page.note(DB, task('', came), { body: first }, never, { was: 'Milk', made });
      const [was, body] = second;
      page.note(DB, task('', made), { body }, never, { was, made: now });
      page.keep();
      await new KeptEdits().restore(DB, engine);
      expect((await stored())!.body).toBe(now);
    }
  });

  it('are not made again when stored, also after the field was left and another line came', async () => {
    await updateItem(engine, id, { body: 'Milk 3\nEggs\nTea' });
    const page = new KeptEdits();
    const first = { was: 'Milk', made: 'Milk 2\nEggs' };
    page.note(DB, task('', 'Milk\nEggs'), { body: 'Milk 2' }, never, first);
    page.note(DB, task('', 'Milk 2\nEggs'), { body: 'Milk 3\nEggs' }, never);
    page.keep();
    await new KeptEdits().restore(DB, engine);
    expect((await stored())!.body).toBe('Milk 3\nEggs\nTea');
  });

  it.each([
    ['deleted a line', ['milk\neggs', 'milk 1\neggs', 'eggs'], 'eggs\ntea'],
    ['took a word back', ['milk\neggs', 'milk 1\neggs', 'milk\neggs'], 'milk\neggs\ntea'],
  ])('are written when only the one before the last was stored: %s', async (_, typed, is) => {
    await updateItem(engine, id, { body: `${typed[1]}\ntea` });
    const page = new KeptEdits();
    page.note(DB, task('', typed[0]), { body: typed[1] }, never);
    page.note(DB, task('', typed[1]), { body: typed[2] }, never);
    page.keep();
    await new KeptEdits().restore(DB, engine);
    expect((await stored())!.body).toBe(is);
  });

  it('are written when they put lines back where they were, the field left in between', async () => {
    await updateItem(engine, id, { body: 'a\nb\nc\nT' });
    const page = new KeptEdits();
    page.note(DB, task('', 'a\nb\nc'), { body: 'b\na\nc' }, never, {
      was: 'a\nb\nc',
      made: 'b\na\nc\nT',
    });
    page.note(DB, task('', 'b\na\nc\nT'), { body: 'a\nb\nc\nT' }, never);
    page.note(DB, task('', 'a\nb\nc\nT'), { body: 'b\na\nc\nT' }, never);
    page.keep();
    await new KeptEdits().restore(DB, engine);
    expect((await stored())!.body).toBe('b\na\nc\nT');
  });

  it('are merged once when the start that writes them is cut off', async () => {
    const page = new KeptEdits();
    page.note(DB, task(), { body: 'Milk\nEggs' }, never);
    page.keep();
    const [key] = Object.keys(storage);
    await updateItem(engine, id, { body: 'Milk\nRemote' });
    // The write goes through, the page is gone before the key is cleared.
    const remove = vi.spyOn(Object.getPrototypeOf(storage), 'removeItem');
    remove.mockImplementation(() => {});
    await new KeptEdits().restore(DB, engine);
    remove.mockRestore();
    expect(Object.keys(storage)).toEqual([key]);
    await new KeptEdits().restore(DB, engine);
    expect((await stored())!.body).toBe('Milk\nRemote\nEggs');
    expect(Object.keys(storage)).toEqual([]);
  });

  it("are written even when another page's can't be read", async () => {
    setSealedItem(`ensydo:typed:${DB}:broken`, 'no JSON');
    const page = new KeptEdits();
    page.note(DB, task(), { title: 'Mine' }, never);
    page.keep();
    await expect(new KeptEdits().restore(DB, engine)).rejects.toThrow();
    expect((await stored())!.title).toBe('Mine');
  });

  it("stay when they can't be opened yet", async () => {
    const page = new KeptEdits();
    page.note(DB, task(), { title: 'Mine' }, never);
    page.keep();
    useLocalSealer(null);
    await new KeptEdits().restore(DB, engine);
    expect(Object.keys(storage)).toHaveLength(1);
  });

  it("leave another database's alone, and go when theirs is deleted", async () => {
    const page = new KeptEdits();
    page.note(DB, task(), { title: 'Mine' }, never);
    page.note(DB, task(), { priority: 3 }, never);
    page.keep();
    const next = new KeptEdits();
    await next.restore('ensydo-u2', engine);
    expect(Object.keys(storage)).toHaveLength(1);
    next.forget(DB);
    expect(Object.keys(storage)).toEqual([]);
    expect((await stored())!.title).toBe('Groceries');
  });
});

describe('acts the page went away with', () => {
  const fields = async () => {
    const p = (await engine.storage.get(id))?.payload;
    if (p?.type !== 'item') throw new Error('no task');
    return p.fields;
  };
  const at = '2026-12-28T10:00:00.000Z';
  const tick = (date?: string) => ({
    id,
    op: 'done' as const,
    start: date ? { date, time: null } : null,
    at,
  });
  const LINE = '00000000-0000-4000-8000-0000000000aa';
  const add: ChecklistChange = { op: 'add', text: 'Milk', line: LINE };
  beforeEach(() => updateItem(engine, id, { checklistMode: true }));
  /** The task as it's stored */
  const now = async () => {
    const p = (await engine.storage.get(id))?.payload;
    if (p?.type !== 'item') throw new Error('no task');
    return structuredClone(p);
  };
  /** Not stored yet */
  const fresh = { t: '', fields: {} };
  /** Everything stored, with the history of what was done (stored right behind it) */
  const everything = async () => {
    await engine.historyWritten();
    return JSON.stringify(await engine.storage.all());
  };
  /** What `page` kept, written by the next start; then once more, as if that was cut off */
  const twice = async (page: KeptEdits) => {
    page.keep();
    const kept = { ...storage };
    expect(Object.values(kept).join()).not.toContain('Milk');
    await new KeptEdits().restore(DB, engine);
    expect(Object.keys(storage)).toEqual([]);
    const once = await everything();
    Object.assign(storage, kept);
    await new KeptEdits().restore(DB, engine);
    expect(await everything()).toBe(once);
  };

  it('are done at the next start, once', async () => {
    const page = new KeptEdits();
    page.noteAct(DB, tick(), never);
    page.noteLine(DB, id, add, [], never);
    page.noteLine(DB, id, { op: 'edit', line: LINE, text: 'Oat milk' }, [], never);
    page.noteLine(DB, id, { op: 'tick', line: LINE, done: true }, [], never);
    page.keep();
    await new KeptEdits().restore(DB, engine);
    expect((await fields()).completedAt).toBe(at);
    const lines = Object.values((await fields()).checklist ?? {}).map((l) => l.fields);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ text: 'Oat milk', done: expect.anything() });
    expect(Object.keys(storage)).toEqual([]);
  });

  it('leave a repeating task that moved on already, or was stored after all, as it is', async () => {
    await updateItem(engine, id, {
      start: { date: '2026-12-28', time: null },
      repeat: { freq: 'daily', interval: 1 },
    });
    const page = new KeptEdits();
    page.noteAct(DB, tick('2026-12-28'), never);
    await twice(page);
    expect((await fields()).start?.date).toBe('2026-12-29');

    const other = new KeptEdits();
    other.noteAct(DB, tick('2026-12-29'), never);
    await completeItem(engine, id, new Date('2026-12-29T10:00:00Z'));
    const before = await everything();
    other.keep();
    await new KeptEdits().restore(DB, engine);
    expect(await everything()).toBe(before);
  });

  it('add a line once, and leave one edited or deleted since alone', async () => {
    const page = new KeptEdits();
    page.noteLine(DB, id, add, [], never);
    await twice(page);

    const lines = [{ id: LINE, text: 'Milk' }];
    const edit = new KeptEdits();
    edit.noteLine(DB, id, { op: 'edit', line: LINE, text: 'Mine' }, lines, never);
    await changeChecklist(engine, id, { op: 'edit', line: LINE, text: 'Newer' });
    edit.keep();
    await new KeptEdits().restore(DB, engine);
    expect((await fields()).checklist![LINE]!.fields.text).toBe('Newer');

    const late = new KeptEdits();
    late.noteLine(DB, id, add, [], never);
    late.noteLine(DB, id, { op: 'tick', line: LINE, done: true }, [], never);
    await changeChecklist(engine, id, { op: 'delete', line: LINE });
    late.keep();
    await new KeptEdits().restore(DB, engine);
    expect((await fields()).checklist![LINE]!.fields.deletedAt).toBeTruthy();
    expect((await fields()).checklist![LINE]!.fields.done).toBeFalsy();
  });

  it('add and edit the lines of a task in the trash too (wfgdxuBA)', async () => {
    const page = new KeptEdits();
    page.noteLine(DB, id, add, [], never);
    page.keep();
    await updateItem(engine, id, { deletedAt: '2026-12-28T10:00:00.000Z' });
    await new KeptEdits().restore(DB, engine);
    expect((await fields()).checklist?.[LINE]?.fields.text).toBe('Milk');

    const edit = new KeptEdits();
    const change = { op: 'edit', line: LINE, text: 'Oat milk' } as const;
    edit.noteLine(DB, id, change, [{ id: LINE, text: 'Milk' }], never);
    edit.keep();
    await new KeptEdits().restore(DB, engine);
    expect((await fields()).checklist?.[LINE]?.fields.text).toBe('Oat milk');
    expect((await fields()).deletedAt).toBeTruthy();
  });

  it('put what was typed in a line into the notes once another device made it text (wfgdxuBA)', async () => {
    const page = new KeptEdits();
    page.noteLine(DB, id, { op: 'add', line: LINE, text: '' }, [], never);
    page.noteLine(DB, id, { op: 'edit', line: LINE, text: 'Eggs' }, [], never);
    await updateItem(engine, id, { checklistMode: false, body: 'For Sunday' });
    await twice(page);
    expect((await fields()).body).toBe('For Sunday\n\n- [ ] Eggs');
  });

  it('make a checklist text once, and leave one turned on or off since alone (eSh4AABt)', async () => {
    await changeChecklist(engine, id, { op: 'add', text: 'Eggs' });
    const off = async (page: KeptEdits) => {
      const since = stampsOf(await now(), ['checklistMode']);
      const mode = { on: false, body: 'Milk', was: 'Milk' };
      page.noteAct(DB, { id, op: 'mode', mode, since }, never);
    };
    const page = new KeptEdits();
    await off(page);
    await twice(page);
    expect(await fields()).toMatchObject({ body: 'Milk\n\n- [ ] Eggs', checklistMode: false });
    await updateItem(engine, id, { checklistMode: true });
    const other = new KeptEdits();
    await off(other);
    await updateItem(engine, id, { checklistMode: false });
    await updateItem(engine, id, { checklistMode: true });
    await twice(other);
    expect((await fields()).checklistMode).toBe(true);
  });

  describe('with what was typed before the notes became a checklist (eSh4AABt)', () => {
    const boxed = 'Milk\n- [ ] Eggs';
    const mode = {
      on: true,
      body: boxed,
      was: boxed,
      lines: [{ id: LINE, text: 'Eggs' }],
    };
    /** Types a box in the notes, makes them a checklist and types on, none of it stored */
    const typed = async (after?: string) => {
      await updateItem(engine, id, { checklistMode: false });
      const page = new KeptEdits();
      page.note(DB, task(), { body: boxed }, never);
      const since = stampsOf(await now(), ['checklistMode']);
      page.noteAct(DB, { id, op: 'mode', mode, since }, never);
      if (after) page.note(DB, task(), { body: after }, never);
      page.keep();
      return { ...storage };
    };
    const lines = async () =>
      Object.values((await fields()).checklist ?? {}).map((l) => l.fields.text);

    it('has its lines, whatever was typed next', async () => {
      await typed('Milk now');
      await new KeptEdits().restore(DB, engine);
      expect(await fields()).toMatchObject({ body: 'Milk now', checklistMode: true });
      expect(await lines()).toEqual(['Eggs']);
      expect(Object.keys(storage)).toEqual([]);
    });

    it("has them once when it's stored after all", async () => {
      await typed();
      await updateItem(engine, id, { body: boxed });
      await setChecklistMode(engine, id, mode);
      await new KeptEdits().restore(DB, engine);
      expect(await fields()).toMatchObject({ body: 'Milk', checklistMode: true });
      expect(await lines()).toEqual(['Eggs']);
      expect(Object.keys(storage)).toEqual([]);
    });

    // Off and on again: its lines are the old ones, not those picked.
    it("has them once when it's stored after all and they're old ones", async () => {
      await changeChecklist(engine, id, { op: 'add', text: 'Eggs' });
      await setChecklistMode(engine, id, { on: false });
      await updateItem(engine, id, { body: '' });
      await typed();
      await updateItem(engine, id, { body: boxed });
      await setChecklistMode(engine, id, mode);
      await new KeptEdits().restore(DB, engine);
      expect(await fields()).toMatchObject({ body: 'Milk', checklistMode: true });
      expect(await lines()).toEqual(['Eggs']);
    });

    it('has them in the notes when another device turned it on with a line of its own', async () => {
      await typed();
      await updateItem(engine, id, { checklistMode: true });
      await changeChecklist(engine, id, { op: 'add', text: 'Eggs' });
      await new KeptEdits().restore(DB, engine);
      expect((await fields()).body).toBe(boxed);
      expect(await lines()).toEqual(['Eggs']);
    });

    it("has them once when it's stored after all and off again since", async () => {
      await typed();
      await updateItem(engine, id, { body: boxed });
      await setChecklistMode(engine, id, mode);
      await setChecklistMode(engine, id, { on: false });
      await updateItem(engine, id, { body: 'Milk\n\n- [ ] Six eggs' });
      await new KeptEdits().restore(DB, engine);
      expect((await fields()).body).toBe('Milk\n\n- [ ] Six eggs');
    });

    it('has them in the notes when the task became a note since', async () => {
      await typed();
      await updateItem(engine, id, { kind: 'note' });
      await new KeptEdits().restore(DB, engine);
      expect((await fields()).body).toBe(boxed);
    });

    it('has them in the notes when another device turned it on and off since', async () => {
      await typed('Milk now');
      await updateItem(engine, id, { checklistMode: true });
      await updateItem(engine, id, { checklistMode: false });
      await new KeptEdits().restore(DB, engine);
      expect((await fields()).body).toBe('Milk now\n- [ ] Eggs');
      expect(await lines()).toEqual([]);
    });
  });

  it('add a new task once, at the end of its list, with what was done to it next', async () => {
    const list = (await engine.storage.get(id))!.spaceId;
    const NEW = '00000000-0000-4000-8000-0000000000bb';
    const page = new KeptEdits();
    const values = { title: 'Milk run', body: '', tags: ['shop'] };
    page.noteAct(DB, { id: NEW, op: 'new', list, values }, never);
    page.note(DB, { id: NEW, title: 'Milk run', body: '' }, { title: 'Milk walk' }, never);
    page.noteFields(DB, NEW, fresh, { priority: 2 }, never);
    await twice(page);
    const p = (await engine.storage.get(NEW))?.payload;
    if (p?.type !== 'item') throw new Error('not added');
    expect(p.fields).toMatchObject({ title: 'Milk walk', priority: 2, tags: ['shop'] });
    expect(p.fields.order > (await fields()).order).toBe(true);
  });

  it('set fields once, and leave one changed since alone', async () => {
    const page = new KeptEdits();
    const was = await now();
    page.noteFields(DB, id, was, { priority: 1, tags: ['a'] }, never);
    page.noteFields(DB, id, was, { priority: 3 }, never);
    await twice(page);
    expect(await fields()).toMatchObject({ priority: 3, tags: ['a'] });

    // The first of two stored, the second not; and one that another device changed.
    const next = new KeptEdits();
    const then = await now();
    const first = updateItem(engine, id, { priority: 1, tags: ['b'] });
    next.noteFields(DB, id, then, { priority: 1, tags: ['b'] }, first);
    next.noteFields(DB, id, then, { priority: 2, tags: ['d'] }, never);
    await first;
    await new Promise((r) => setTimeout(r));
    await updateItem(engine, id, { tags: ['c'] });
    next.keep();
    await new KeptEdits().restore(DB, engine);
    expect(await fields()).toMatchObject({ priority: 2, tags: ['c'] });
  });

  it('a delete or tick and its Undo end undone', async () => {
    const page = new KeptEdits();
    const was = await now();
    page.noteAct(DB, { id, op: 'trash', since: stampsOf(was, ['deletedAt']) }, never);
    page.noteFields(DB, id, was, { deletedAt: null }, never);
    page.noteAct(DB, { ...tick(), since: stampsOf(was, ['completedAt']) }, never);
    page.noteFields(DB, id, was, { completedAt: null }, never);
    // (Another field changed since is no reason not to.)
    await updateItem(engine, id, { tags: ['a'] });
    page.noteFields(DB, id, was, { priority: 2 }, never);
    await twice(page);
    const { priority, completedAt, deletedAt } = await fields();
    expect([priority, completedAt, deletedAt].filter(Boolean)).toEqual([2]);
  });

  it('leave a field changed since alone, also when it has the old value again', async () => {
    const page = new KeptEdits();
    const was = await now();
    page.noteFields(DB, id, was, { priority: 2 }, never);
    page.noteAct(DB, { ...tick(), since: stampsOf(was, ['completedAt']) }, never);
    page.noteAct(DB, { id, op: 'trash', since: stampsOf(was, ['deletedAt']) }, never);
    page.keep();
    await updateItem(engine, id, { priority: 1, completedAt: at, deletedAt: at });
    const no = (await fields()).priority === 1 ? { priority: 0 } : {};
    await updateItem(engine, id, { ...no, completedAt: null, deletedAt: null });
    await new KeptEdits().restore(DB, engine);
    const { priority, completedAt, deletedAt } = await fields();
    expect([priority, completedAt, deletedAt].filter(Boolean)).toEqual([]);
  });

  it("change a line twice, whether the first edit was stored or wasn't", async () => {
    await changeChecklist(engine, id, add);
    const lines = [{ id: LINE, text: 'Milk' }];
    const edit = (text: string): ChecklistChange => ({ op: 'edit', line: LINE, text });
    const text = async () => (await fields()).checklist![LINE]!.fields.text;
    const page = new KeptEdits();
    page.noteLine(DB, id, edit('Milk, oat'), lines, never);
    page.noteLine(DB, id, edit('Milk, oats'), lines, never);
    page.keep();
    await new KeptEdits().restore(DB, engine);
    expect(await text()).toBe('Milk, oats');

    const next = new KeptEdits();
    const first = changeChecklist(engine, id, edit('Eggs'));
    next.noteLine(DB, id, edit('Eggs'), [{ id: LINE, text: 'Milk, oats' }], first);
    next.noteLine(DB, id, edit('Eggs, six'), [{ id: LINE, text: 'Milk, oats' }], never);
    await first;
    await new Promise((r) => setTimeout(r));
    next.keep();
    await new KeptEdits().restore(DB, engine);
    expect(await text()).toBe('Eggs, six');
  });

  it("add the checklist of a new task that was cut off before it, and drop the task's draft", async () => {
    const list = (await engine.storage.get(id))!.spaceId;
    const line = (text: string) => ({ text, order: 'a0' });
    const act = {
      id,
      op: 'new' as const,
      list,
      values: { title: 'Groceries', body: 'Milk' },
      checklist: { [LINE]: line('Milk'), [OTHER]: line('Eggs') },
    };
    const page = new KeptEdits();
    page.noteAct(DB, act, never);
    page.keep();
    const kept = { ...storage };
    const drafts = {
      hasFiles: () => Promise.resolve(false),
      drop: vi.fn(() => Promise.resolve()),
      put: vi.fn(),
    };
    await new KeptEdits().restore(DB, engine, drafts);
    expect(Object.keys((await fields()).checklist!).sort()).toEqual([LINE, OTHER]);
    expect(drafts.drop).not.toHaveBeenCalled();

    // All there: a line deleted since stays deleted.
    await changeChecklist(engine, id, { op: 'delete', line: OTHER });
    Object.assign(storage, kept);
    await new KeptEdits().restore(DB, engine, drafts);
    expect((await fields()).checklist![OTHER]!.fields.deletedAt).toBeTruthy();

    const drafted = new KeptEdits();
    drafted.noteAct(DB, { ...act, drafted: [5, 9] }, never);
    drafted.keep();
    await new KeptEdits().restore(DB, engine, drafts);
    expect(drafts.drop.mock.calls).toEqual([[5, 9]]);
  });

  it('leave a new task to its draft while only that has its files, or it has no list', async () => {
    const list = (await engine.storage.get(id))!.spaceId;
    const saved = { drop: vi.fn(() => Promise.resolve()), hasFiles: vi.fn(), put: vi.fn() };
    const start = async (act: object, files: boolean) => {
      const page = new KeptEdits();
      const values = { title: 'x' };
      page.noteAct(DB, { id: LINE, op: 'new', list, values, drafted: [5, 9], ...act }, never);
      page.keep();
      saved.hasFiles.mockResolvedValue(files);
      await new KeptEdits().restore(DB, engine, saved);
      expect(Object.keys(storage)).toEqual([]);
      return !!(await engine.storage.get(LINE));
    };
    expect(await start({ files: true }, true)).toBe(false);
    expect(await start({ list: LINE }, false)).toBe(false);
    expect(saved.drop).not.toHaveBeenCalled();
    // The draft is gone already: the task without its files is better than none.
    expect(await start({ files: true }, false)).toBe(true);
    expect(await start({}, false)).toBe(true);
    expect(saved.drop).toHaveBeenCalledTimes(1);
  });

  it('a sent comment is added once, under the ID it had', async () => {
    const page = new KeptEdits();
    const sent = {
      id: OTHER,
      body: 'Oat milk',
      author: 'u1',
      createdAt: '2026-12-28T10:00:00.000Z',
    };
    page.noteAct(DB, { id, op: 'comment', comment: sent }, never);
    page.keep();
    const kept = { ...storage };
    for (let i = 0; i < 2; i++) {
      Object.assign(storage, kept);
      await new KeptEdits().restore(DB, engine);
      const comments = (await engine.storage.all()).filter((r) => r.payload?.type === 'comment');
      expect(comments.map((r) => r.id)).toEqual([OTHER]);
      expect(comments[0]!.payload).toMatchObject({ fields: { body: 'Oat milk', item: id } });
      expect(Object.keys(storage)).toEqual([]);
    }
  });

  it("a comment's saved edit is stored once, unless it was edited since", async () => {
    const at = '2026-12-28T10:00:00.000Z';
    await createComment(engine, id, {
      id: OTHER,
      body: 'Milk',
      author: engine.personalSpace,
      createdAt: at,
    });
    const now = async () => (await engine.storage.get(OTHER))?.payload;
    const save = async (was: string, body: string) => {
      const page = new KeptEdits();
      const comment = { id: OTHER, was, body, editedAt: '2026-12-28T10:05:00.000Z' };
      page.noteAct(DB, { id, op: 'comment-edit', comment, draft: 'its row' }, never);
      page.keep();
      const put = vi.fn(() => Promise.resolve());
      await new KeptEdits().restore(DB, engine, { drop: vi.fn(), hasFiles: vi.fn(), put });
      expect(Object.keys(storage)).toEqual([]);
      return put.mock.calls;
    };
    const dropped = [[{ key: 'its row', draft: null, at: Date.parse('2026-12-28T10:05:00.000Z') }]];
    expect(await save('Milk', 'Oat milk')).toEqual(dropped);
    expect(await now()).toMatchObject({
      fields: { body: 'Oat milk', editedAt: '2026-12-28T10:05:00.000Z' },
    });
    // Stored after all: only what was kept of it goes.
    const was = await engine.storage.get(OTHER);
    expect(await save('Milk', 'Oat milk')).toEqual(dropped);
    expect(await engine.storage.get(OTHER)).toEqual(was);
    // Another device's: it stays, and this one is still being edited.
    expect(await save('Milk', 'Soy milk')).toEqual([]);
    expect(await now()).toMatchObject({ fields: { body: 'Oat milk' } });
  });

  it('a new task that was added and moved on: not added again, what was typed over it kept', async () => {
    const list = (await engine.storage.get(id))!.spaceId;
    const other = await createList(engine, { name: 'Other', order: 'b' });
    const NEW = '00000000-0000-4000-8000-0000000000bb';
    const page = new KeptEdits();
    const values = { title: 'Milk run', body: '', tags: ['shop'] };
    page.noteAct(DB, { id: NEW, op: 'new', list, values }, never);
    page.note(DB, { id: NEW, title: 'Milk run', body: '' }, { title: 'Milk walk' }, never);
    page.noteFields(DB, NEW, fresh, { priority: 2 }, never);
    // The add was stored after all, and another device moved the task before the next start.
    await createItem(engine, list, { ...values, order: 'a5' }, NEW);
    const moved = await moveTree(engine, NEW, other);
    await twice(page);
    const items = (await engine.storage.all()).filter((r) => r.payload?.type === 'item');
    expect(items.map((r) => r.id).sort()).toEqual([id, moved].sort());
    const now = items.find((r) => r.id === moved)!;
    expect(now.spaceId).toBe(other);
    expect(now.payload?.type === 'item' && now.payload.fields).toMatchObject({
      title: 'Milk walk',
      priority: 2,
      tags: ['shop'],
    });
  });

  it('on a task moved on since: done there, but put into a section it opens no done one', async () => {
    const other = await createList(engine, { name: 'Other', order: 'b' });
    await completeItem(engine, id);
    const was = await now();
    const page = new KeptEdits();
    page.noteFields(DB, id, was, { section: 's1', completedAt: null, priority: 3 }, never);
    const moved = await moveTree(engine, id, other);
    await twice(page);
    const p = (await engine.storage.get(moved))?.payload;
    if (p?.type !== 'item') throw new Error('gone');
    expect(p.fields.priority).toBe(3);
    expect(p.fields.completedAt).toBeTruthy();
    expect(p.fields.section ?? null).toBeNull();
  });

  it('on a task moved on since: a tick with its section still ticks it', async () => {
    const other = await createList(engine, { name: 'Other', order: 'b' });
    const was = await now();
    const page = new KeptEdits();
    page.noteFields(DB, id, was, { section: 's1', completedAt: at }, never);
    const moved = await moveTree(engine, id, other);
    await twice(page);
    const p = (await engine.storage.get(moved))?.payload;
    if (p?.type !== 'item') throw new Error('gone');
    expect(p.fields.completedAt).toBe(at);
    expect(p.fields.section ?? null).toBeNull();
  });

  it('a sent comment follows its task to another list, once', async () => {
    const old = '00000000-0000-4000-8000-0000000000ee';
    const { spaceId } = (await engine.storage.get(id))!;
    await createItem(engine, spaceId, { title: 'Moved', order: 'a1', formerIds: [old] });
    const comments = async () =>
      (await engine.storage.all()).filter((r) => r.payload?.type === 'comment').length;
    const at = '2026-12-28T10:00:00.000Z';
    const start = async (task: string, commentId: string) => {
      const page = new KeptEdits();
      const comment = { id: commentId, body: 'Oat milk', author: 'u1', createdAt: at };
      page.noteAct(DB, { id: task, op: 'comment', comment }, never);
      page.keep();
      await new KeptEdits().restore(DB, engine);
      expect(Object.keys(storage)).toEqual([]);
    };
    await start(old, OTHER);
    expect(await comments()).toBe(1);
    // Stored before the move: what's there is its copy, under another ID.
    await start(old, '00000000-0000-4000-8000-0000000000dd');
    expect(await comments()).toBe(1);
    // Its task is gone for good: not tried again at every start.
    await start('00000000-0000-4000-8000-0000000000ff', '00000000-0000-4000-8000-0000000000dd');
    expect(await comments()).toBe(1);
  });

  it("a comment's saved edit that fails again isn't kept: it's open as an edit, to save or cancel", async () => {
    const at = '2026-12-28T10:00:00.000Z';
    await createComment(engine, id, {
      id: OTHER,
      body: 'Milk',
      author: engine.personalSpace,
      createdAt: at,
    });
    const page = new KeptEdits();
    const comment = { id: OTHER, was: 'Milk', body: 'Oat milk', editedAt: at };
    page.noteAct(DB, { id, op: 'comment-edit', comment, draft: 'its row' }, never);
    page.keep();
    const full = { drop: vi.fn(), hasFiles: vi.fn(), put: () => Promise.reject(new Error('full')) };
    await expect(new KeptEdits().restore(DB, engine, full)).rejects.toThrow('full');
    expect(Object.keys(storage)).toEqual([]);
  });

  it('a comment too large to sync goes back into the field', async () => {
    const page = new KeptEdits();
    const body = 'x'.repeat(600_000);
    const comment = { id: OTHER, body, author: 'u1', createdAt: '2026-12-28T10:00:00.000Z' };
    page.noteDraft(DB, { key: `comment:${id}`, draft: null, at: 1 }, never);
    page.noteAct(DB, { id, op: 'comment', comment }, never);
    page.keep();
    const put = vi.fn(() => Promise.resolve());
    const saved = { drop: vi.fn(), hasFiles: vi.fn(), put };
    await expect(new KeptEdits().restore(DB, engine, saved)).rejects.toThrow(RecordTooLargeError);
    expect(put).toHaveBeenLastCalledWith(
      // (When it was sent: `put` leaves a newer half-written one alone.)
      expect.objectContaining({
        key: `comment:${id}`,
        draft: body,
        at: Date.parse(comment.createdAt),
      }),
    );
    expect(Object.keys(storage)).toEqual([]);
  });

  it('are done once when two tabs start at the same time', async () => {
    await updateItem(engine, id, {
      start: { date: '2026-12-28', time: null },
      repeat: { freq: 'daily', interval: 1 },
      body: 'Eggs\nMilk',
    });
    const page = new KeptEdits();
    page.noteAct(DB, tick('2026-12-28'), never);
    page.note(DB, task(), { body: 'Milk\nBread' }, never);
    page.keep();
    // The second has read the task when the first writes it.
    const { get } = engine.storage;
    let reads = 0;
    vi.spyOn(engine.storage, 'get').mockImplementation(async (of) => {
      const record = await get.call(engine.storage, of);
      if (reads++ === 1) await new Promise((r) => setTimeout(r, 50));
      return record;
    });
    await Promise.all([1, 2].map(() => new KeptEdits().restore(DB, engine)));
    vi.restoreAllMocks();
    expect((await fields()).start?.date).toBe('2026-12-29');
    expect((await fields()).body).toBe('Eggs\nMilk\nBread');
  });

  it("don't bring back what another tab changed since a tick", async () => {
    const was = await now();
    const page = new KeptEdits();
    page.noteAct(DB, { ...tick(), since: stampsOf(was, ['completedAt', 'start']) }, never);
    page.noteFields(DB, id, was, { priority: 2 }, never);
    page.keep();
    await updateItem(engine, id, { priority: 3 });
    await new KeptEdits().restore(DB, engine);
    expect(await fields()).toMatchObject({ priority: 3, completedAt: at });
  });

  it('tick a task moved to another day meanwhile, but not a repeating one moved back', async () => {
    const day = (date: string) => ({ start: { date, time: null } });
    await updateItem(engine, id, day('2026-12-28'));
    const page = new KeptEdits();
    page.noteAct(DB, tick('2026-12-28'), never);
    page.keep();
    await updateItem(engine, id, day('2026-12-30'));
    await new KeptEdits().restore(DB, engine);
    expect((await fields()).completedAt).toBe(at);

    const repeat = { freq: 'daily' as const, interval: 1 };
    await updateItem(engine, id, { ...day('2026-12-28'), completedAt: null, repeat });
    const since = stampsOf(await now(), ['completedAt', 'start']);
    const next = new KeptEdits();
    next.noteAct(DB, { ...tick('2026-12-28'), since }, never);
    next.keep();
    await completeItem(engine, id, new Date('2026-12-28T10:00:00Z'));
    await updateItem(engine, id, day('2026-12-28'));
    await new KeptEdits().restore(DB, engine);
    expect((await fields()).start?.date).toBe('2026-12-28');
  });

  it("don't tick a line again that was unticked since", async () => {
    await changeChecklist(engine, id, add);
    const line = async () => (await now()).fields.checklist![LINE]!;
    const done = (d: boolean): ChecklistChange => ({ op: 'tick', line: LINE, done: d });
    const page = new KeptEdits();
    page.noteLine(DB, id, done(true), [], never, await line());
    page.keep();
    await changeChecklist(engine, id, done(true));
    await changeChecklist(engine, id, done(false));
    await new KeptEdits().restore(DB, engine);
    expect((await line()).fields.done).toBeFalsy();
    // Several of this page's own: the last one counts.
    const quick = new KeptEdits();
    for (const d of [true, false, true]) quick.noteLine(DB, id, done(d), [], never, await line());
    quick.keep();
    await new KeptEdits().restore(DB, engine);
    expect((await line()).fields.done).toBeTruthy();
  });

  it('wait for one to the same task that failed before them, with their text', async () => {
    const list = (await engine.storage.get(id))!.spaceId;
    const page = new KeptEdits();
    page.noteAct(DB, { id: LINE, op: 'new', list, values: { title: 'x', body: '' } }, never);
    page.noteFields(DB, LINE, undefined, { priority: 1 }, never);
    page.noteFields(DB, LINE, undefined, { priority: 2 }, never);
    page.note(DB, { id: LINE, title: 'x', body: '' }, { body: 'Typed' }, never);
    page.note(DB, task(), { title: 'Done now' }, never);
    page.keep();
    const get = vi.spyOn(engine.storage, 'get').mockRejectedValueOnce(new Error('disk'));
    await expect(new KeptEdits().restore(DB, engine)).rejects.toThrow('disk');
    get.mockRestore();
    expect((await stored())!.title).toBe('Done now');
    expect(Object.keys(storage)).toHaveLength(2);
    await new KeptEdits().restore(DB, engine);
    const p = (await engine.storage.get(LINE))?.payload;
    expect(p?.type === 'item' && p.fields).toMatchObject({
      title: 'x',
      priority: 2,
      body: 'Typed',
    });
    expect(Object.keys(storage)).toEqual([]);
  });

  it("still know the page's own change when the one after it failed", async () => {
    const was = await now();
    const page = new KeptEdits();
    page.noteFields(DB, id, was, { priority: 1 }, never);
    page.noteFields(DB, id, was, { priority: 2 }, never);
    page.keep();
    const { get } = engine.storage;
    vi.spyOn(engine.storage, 'get').mockImplementation(async (of) => {
      const record = await get.call(engine.storage, of);
      if (record?.payload?.type === 'item' && record.payload.fields.priority === 1)
        throw new Error('disk');
      return record;
    });
    await expect(new KeptEdits().restore(DB, engine)).rejects.toThrow('disk');
    vi.restoreAllMocks();
    expect((await fields()).priority).toBe(1);
    await new KeptEdits().restore(DB, engine);
    expect((await fields()).priority).toBe(2);
  });

  it("text isn't this page's any more either once another one wrote it", async () => {
    const page = new KeptEdits();
    const elsewhere = page.note(DB, task(), { title: 'Mine' }, never);
    page.keep();
    expect(elsewhere()).toBe(false);
    await new KeptEdits().restore(DB, engine);
    expect(elsewhere()).toBe(true);
    page.keep();
    expect(Object.keys(storage)).toEqual([]);
  });

  it("aren't this page's any more once another one did them", async () => {
    const page = new KeptEdits();
    const elsewhere = page.noteAct(DB, tick(), never);
    expect(elsewhere()).toBe(false);
    page.keep();
    page.keep();
    expect(elsewhere()).toBe(false);
    await new KeptEdits().restore(DB, engine);
    expect(elsewhere()).toBe(true);
    // Left again: it isn't kept again.
    page.keep();
    expect(Object.keys(storage)).toEqual([]);
  });

  it('too large to store are not tried again', async () => {
    const page = new KeptEdits();
    page.noteFields(DB, id, await now(), { priority: 1 }, never);
    page.keep();
    const get = vi.spyOn(engine.storage, 'get').mockRejectedValue(new RecordTooLargeError(1));
    await expect(new KeptEdits().restore(DB, engine)).rejects.toThrow();
    get.mockRestore();
    expect(Object.keys(storage)).toEqual([]);
  });

  it('trash a task, and bring one back', async () => {
    const page = new KeptEdits();
    page.noteAct(DB, { id, op: 'trash' }, never);
    await twice(page);
    expect((await fields()).deletedAt).toBeTruthy();
    const back = new KeptEdits();
    back.noteFields(DB, id, await now(), { deletedAt: null }, never);
    await twice(back);
    expect((await fields()).deletedAt).toBeFalsy();
  });

  it('that fail stay for the next start, alone', async () => {
    const page = new KeptEdits();
    page.noteAct(DB, { id: LINE, op: 'new', list: id, values: { title: 'x' } }, never);
    page.noteFields(DB, id, await now(), { priority: 1 }, never);
    page.keep();
    const get = vi.spyOn(engine.storage, 'get').mockRejectedValueOnce(new Error('disk'));
    await expect(new KeptEdits().restore(DB, engine)).rejects.toThrow('disk');
    get.mockRestore();
    expect((await fields()).priority).toBe(1);
    expect(Object.keys(storage)).toHaveLength(1);
    await updateItem(engine, id, { priority: 0 });
    await new KeptEdits().restore(DB, engine);
    expect((await fields()).priority).toBeFalsy();
    expect(Object.keys(storage)).toEqual([]);
  });

  it('that failed while the page was hidden go once it is looked at again', async () => {
    const page = new KeptEdits();
    const failing = () => {
      let fail!: (err: Error) => void;
      page.noteAct(DB, tick(), new Promise<void>((_, no) => (fail = no)));
      return async () => {
        fail(new Error('disk full'));
        await Promise.resolve();
      };
    };
    const hidden = failing();
    const later = failing();
    page.keep();
    await hidden();
    // (Still kept: the page going away can make it fail.)
    expect(Object.keys(storage)).toHaveLength(1);
    page.shown();
    // The other one is still being written, and fails with the page in view.
    expect(Object.keys(storage)).toHaveLength(1);
    await later();
    expect(Object.keys(storage)).toEqual([]);
  });

  it('are gone once written or failed, with the database, and not for a task in the trash', async () => {
    const page = new KeptEdits();
    let done!: () => void;
    page.noteAct(DB, tick(), new Promise<void>((r) => (done = r)));
    page.keep();
    expect(Object.keys(storage)).toHaveLength(1);
    done();
    await vi.waitFor(() => expect(Object.keys(storage)).toEqual([]));
    page.noteAct(DB, tick(), Promise.reject(new Error('full')));
    await new Promise((r) => setTimeout(r));
    page.keep();
    expect(Object.keys(storage)).toEqual([]);

    page.noteAct(DB, tick(), never);
    page.keep();
    const kept = { ...storage };
    page.forget(DB);
    expect(Object.keys(storage)).toEqual([]);

    Object.assign(storage, kept);
    await updateItem(engine, id, { deletedAt: at });
    await new KeptEdits().restore(DB, engine);
    expect((await fields()).completedAt).toBeFalsy();
  });
});

describe('new tasks and comments still being written', () => {
  const drafts = () => ({
    hasFiles: () => Promise.resolve(false),
    drop: vi.fn(() => Promise.resolve()),
    put: vi.fn(() => Promise.resolve()),
  });

  it('are saved at the next start, the newest of each, sealed until then', async () => {
    const page = new KeptEdits();
    page.noteDraft(DB, { key: 'comment:a', draft: 'Hal', at: 1 }, never);
    page.noteDraft(DB, { key: 'comment:a', draft: 'Half a line', at: 2 }, never);
    page.noteDraft(DB, { key: 'new', draft: { title: 'Call' }, at: 3 }, never);
    page.noteDraft(DB, { key: 'comment:b', draft: 'Stored', at: 4 }, Promise.resolve());
    await Promise.resolve();
    page.keep();
    expect(Object.values(storage).join()).not.toContain('Half');
    // What pages that went away before had of it, whichever is read first
    for (let i = 0; i < 4; i++) {
      const older = new KeptEdits();
      older.noteDraft(DB, { key: 'comment:a', draft: 'old', at: 0 }, never);
      older.keep();
    }
    const to = drafts();
    await new KeptEdits().restore(DB, engine, to);
    expect(to.put).toHaveBeenCalledTimes(2);
    expect(to.put).toHaveBeenCalledWith({ key: 'comment:a', draft: 'Half a line', at: 2 });
    expect(to.put).toHaveBeenCalledWith({ key: 'new', draft: { title: 'Call' }, at: 3 });
    expect(Object.keys(storage)).toEqual([]);
  });

  it('go once they are saved, added, or the database is deleted', async () => {
    const page = new KeptEdits();
    let done!: () => void;
    page.noteDraft(DB, { key: 'x', draft: 'x', at: 1 }, new Promise<void>((r) => (done = r)));
    page.keep();
    expect(Object.keys(storage)).toHaveLength(1);
    done();
    await vi.waitFor(() => expect(Object.keys(storage)).toEqual([]));
    page.noteDraft(DB, { key: 'x', draft: 'x', at: 1 }, never);
    page.keep();
    page.letDraftGo(DB, 'x');
    expect(Object.keys(storage)).toEqual([]);
    page.noteDraft(DB, { key: 'x', draft: 'x', at: 1 }, never);
    page.keep();
    page.forget(DB);
    expect(Object.keys(storage)).toEqual([]);
  });

  it('come before the acts: a new task added after all drops the one it was written as', async () => {
    const page = new KeptEdits();
    const list = (await engine.storage.get(id))!.spaceId;
    const values = { title: 'Call' };
    page.noteAct(DB, { id: OTHER, op: 'new', list, values, drafted: [1, 9] }, never);
    page.noteDraft(DB, { key: 'new', draft: { title: 'Call' }, at: 3 }, never);
    page.keep();
    const to = drafts();
    await new KeptEdits().restore(DB, engine, to);
    expect(to.put.mock.invocationCallOrder[0]).toBeLessThan(to.drop.mock.invocationCallOrder[0]!);
  });
});
