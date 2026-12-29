import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '#lib/tasks.js';
import { mergeTyped } from '@ensydo/kernel';
import { createEditBuffer, type EditBuffer } from './edit-buffer.svelte';

// Svelte's client build (vitest project `client`): the buffer's effects run as in the app, so a
// change coming in from elsewhere and another task being shown are covered here.

type Saved = { title?: string; body?: string };

/**
 * A buffer on a task whose saves land in it (as the app's store does, at once or `later`, when
 * the next flushSync runs them). A description is merged with what's stored, as the write does.
 */
function setUp(title: string, body: string, { later = false } = {}) {
  const saves: Saved[] = [];
  /** The description each save says it was typed over */
  const over: (string | undefined)[] = [];
  const stored: Record<string, string> = { a: body };
  const p = $state({
    task: { id: 'a', title, body } as Task,
    onchange: (id: string, c: Saved, was?: string) => {
      over.push(was);
      if (c.body !== undefined) {
        const now = was === undefined ? c.body : mergeTyped(stored[id] ?? was, was, c.body);
        c = { ...c, body: (stored[id] = now) };
      }
      saves.push({ ...c });
      // (A task no longer shown: not this one's.)
      const land = () => {
        if (p.task.id === id) p.task = { ...p.task, ...c };
      };
      if (later) queueMicrotask(land);
      else land();
    },
    draft: false,
  });
  let buf!: EditBuffer;
  const stop = $effect.root(() => {
    buf = createEditBuffer(p, () => false);
  });
  flushSync();
  /** Another device's change coming in: stored, then (unless `unseen`) shown */
  const remote = (c: Saved, unseen = false) => {
    stored.a = c.body ?? stored.a!;
    if (unseen) return;
    p.task = { ...p.task, ...c };
    flushSync();
  };
  /** Typed in a field: the whole text it has now */
  const type = (field: 'title' | 'body', text: string) => {
    buf.editing = field;
    buf[field] = text;
    buf.queue({ [field]: text });
  };
  /** The field left (MarkdownEditor's and the title's blur) */
  const leave = async () => {
    buf.flush();
    await Promise.resolve();
    buf.editing = null;
    flushSync();
  };
  return { p, buf, saves, over, stored, stop, remote, type, leave };
}

describe('createEditBuffer, with what comes in from elsewhere', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('shows a description that came in while it was focused once it is left', async () => {
    const { buf, remote, leave, stop } = setUp('T', 'line 1');
    buf.editing = 'body';
    remote({ body: 'line 1\nline 2 (remote)' });
    // Not under the cursor while it's typed in.
    expect(buf.body).toBe('line 1');
    await leave();
    expect(buf.body).toBe('line 1\nline 2 (remote)');
    stop();
  });

  it('keeps the other side’s lines when typing on after a change came in (GtVBqv8a)', async () => {
    const { buf, saves, remote, type, leave, stop } = setUp('T', 'line 1');
    buf.editing = 'body';
    remote({ body: 'line 1\nline 2 (remote)' });
    await leave();
    // Back in it, a character typed: saved with the other device's line.
    type('body', buf.body + '!');
    vi.advanceTimersByTime(300);
    expect(saves.at(-1)?.body).toBe('line 1\nline 2 (remote)!');
    stop();
  });

  it('merges what is typed with a change that came in while typing, line by line', async () => {
    const { p, buf, saves, remote, type, leave, stop } = setUp('T', 'milk\neggs');
    type('body', 'milk\neggs\nbread');
    remote({ body: 'oat milk\neggs' });
    // The editor still has what was typed; the save has both.
    type('body', 'milk\neggs\nbread\nbutter');
    vi.advanceTimersByTime(300);
    expect(saves.at(-1)?.body).toBe('oat milk\neggs\nbread\nbutter');
    // Typing on from the editor's text (without the other line yet): it stays.
    type('body', 'milk\neggs\nbread\nbutter\njam');
    vi.advanceTimersByTime(300);
    expect(saves.at(-1)?.body).toBe('oat milk\neggs\nbread\nbutter\njam');
    // Left: the field shows it all.
    await leave();
    expect(buf.body).toBe('oat milk\neggs\nbread\nbutter\njam');
    expect(p.task.body).toBe(buf.body);
    stop();
  });

  it('keeps a line both sides changed once, however long the typing goes on (xPVCgqqw)', async () => {
    const { p, buf, remote, type, leave, stop } = setUp('T', 'milk');
    type('body', 'milk 2');
    remote({ body: 'oat milk' });
    for (const text of ['milk 2', 'milk 2 l', 'milk 2 li', 'milk 2 litres']) {
      type('body', text);
      vi.advanceTimersByTime(300);
      flushSync();
      expect(p.task.body).toBe(`oat milk\n${text}`);
    }
    // Left and typed on, in the text with both.
    await leave();
    expect(buf.body).toBe('oat milk\nmilk 2 litres');
    type('body', 'oat milk\nmilk 2 litres!');
    await leave();
    expect(p.task.body).toBe('oat milk\nmilk 2 litres!');
    stop();
  });

  it('keeps such a line once when the change is shown only later (xPVCgqqw)', async () => {
    const { p, buf, remote, type, leave, stop } = setUp('T', 'milk', { later: true });
    type('body', 'milk 2');
    // Stored, and not here yet.
    remote({ body: 'oat milk' }, true);
    vi.advanceTimersByTime(300);
    type('body', 'milk 2 l');
    vi.advanceTimersByTime(300);
    await Promise.resolve();
    flushSync();
    type('body', 'milk 2 litres');
    await leave();
    expect(p.task.body).toBe('oat milk\nmilk 2 litres');
    expect(buf.body).toBe('oat milk\nmilk 2 litres');
    stop();
  });

  it('says what each description was typed over, so that the write keeps what came in since (xPVCgqqw)', async () => {
    const { over, saves, type, remote, leave, stop } = setUp('T', 'milk');
    type('body', 'milk\n\ntea');
    await leave();
    remote({ body: 'milk\n\ntea\n\neggs' });
    type('body', 'bread\n\nmilk\n\ntea\n\neggs');
    await leave();
    type('title', 'T2');
    await leave();
    expect(over).toEqual(['milk', 'milk\n\ntea\n\neggs', undefined]);
    expect(saves.at(-1)).toEqual({ title: 'T2' });
    stop();
  });

  it('merges against its own save even before that is back in the task', async () => {
    const { buf, saves, remote, type, stop } = setUp('T', 'a\nb', { later: true });
    type('body', 'a\nb\nc');
    remote({ body: 'x\na\nb' });
    buf.flush();
    expect(saves.at(-1)?.body).toBe('x\na\nb\nc');
    // Typed on at once, the task still without the save.
    type('body', 'a\nb\nc\nd');
    buf.flush();
    expect(saves.at(-1)?.body).toBe('x\na\nb\nc\nd');
    flushSync();
    stop();
  });

  it('shows a title that came in while it was focused once it is left; typed after it, the typed one wins', async () => {
    const { buf, saves, remote, type, leave, stop } = setUp('Call Ann', '');
    buf.editing = 'title';
    remote({ title: 'Call Ann back' });
    expect(buf.title).toBe('Call Ann');
    await leave();
    expect(buf.title).toBe('Call Ann back');
    expect(saves).toEqual([]);

    type('title', 'Call Ann back');
    remote({ title: 'Call Bob' });
    type('title', 'Call Ann back today');
    await leave();
    expect(saves.at(-1)).toEqual({ title: 'Call Ann back today' });
    expect(buf.title).toBe('Call Ann back today');
    stop();
  });

  it('starts over with the next task shown, the first one’s text saved to it', () => {
    const { p, buf, saves, type, stop } = setUp('T', 'one');
    type('body', 'one!');
    p.task = { id: 'b', title: 'U', body: 'two' } as Task;
    flushSync();
    expect(saves).toEqual([{ body: 'one!' }]);
    expect([buf.title, buf.body]).toEqual(['U', 'two']);
    // Typed in the next one: merged against its own text, not the first one's.
    type('body', 'two!');
    buf.flush();
    expect(saves.at(-1)).toEqual({ body: 'two!' });
    stop();
  });

  it('goes on with what is typed when the task is moved meanwhile, nobody’s line lost (wfgdxuBA)', async () => {
    const { p, buf, saves, over, stored, remote, type, leave, stop } = setUp('T', 'one');
    type('body', 'one\nmine');
    remote({ body: 'one\ntheirs' });
    // Moved to another list: the same task under a new ID, with a line the field doesn't show.
    p.task = { ...p.task, id: 'b', formerIds: ['a'], body: (stored.b = 'one\ntheirs\nlater') };
    flushSync();
    expect(buf.body).toBe('one\nmine');
    type('body', 'one\nmine!');
    vi.advanceTimersByTime(300);
    expect(over.at(-1)).toBe('one');
    for (const line of ['one', 'mine!', 'theirs', 'later'])
      expect(saves.at(-1)?.body?.split('\n')).toContain(line);
    await leave();
    expect(p.task.body).toBe(buf.body);
    expect(buf.body.split('\n').sort()).toEqual(['later', 'mine!', 'one', 'theirs']);
    stop();
  });

  it('takes a description written by checklist mode as the one typed from', async () => {
    const { buf, saves, remote, type, leave, stop } = setUp('T', '- [ ] milk\nnotes');
    buf.wrote('notes');
    remote({ body: 'notes', checklistMode: true } as Saved);
    type('body', 'notes!');
    await leave();
    expect(saves.at(-1)).toEqual({ body: 'notes!' });
    expect(buf.body).toBe('notes!');
    stop();
  });

  it('settled, it has what came in while the description was typed in (xPVCgqqw)', () => {
    const { buf, type, remote, stop } = setUp('Shop', 'one');
    type('body', 'one, typed');
    remote({ body: 'one\ntwo' });
    expect(buf.body).toBe('one, typed');
    buf.settle();
    expect(buf.body).toBe('one, typed\ntwo');
    stop();
  });
});
