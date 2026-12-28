import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '#lib/tasks.js';
import { oneLine } from '../one-line';
import { createEditBuffer } from './edit-buffer.svelte';

// Unit tests run Svelte's server build, where effects don't run: these cover the saving itself.
// Its effects (another task shown, a change from elsewhere) are edit-buffer.svelte.client.test.ts's
// (the client build); the details closing is e2e's (kept-draft, own-edits, description).

const task = (id: string, title = '', body = '') => ({ id, title, body }) as Task;

function setUp(first: Task, draft = false) {
  const p = { task: first, onchange: vi.fn(), onsubmit: vi.fn(), ondone: vi.fn(), draft };
  return { ...p, buf: createEditBuffer(p, () => false) };
}

describe('createEditBuffer', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('starts with the task’s title on one line and its description', () => {
    const { buf } = setUp(task('a', 'Two\nlines', 'text'));
    expect([buf.title, buf.body, buf.editing]).toEqual(['Two lines', 'text', null]);
  });

  it('saves typed text after a pause, once, title and description together', () => {
    const { buf, onchange } = setUp(task('a', 'Milk'));
    buf.queue({ title: 'Milk and' });
    buf.queue({ title: 'Milk and eggs' });
    vi.advanceTimersByTime(200);
    buf.queue({ body: 'fresh' });
    vi.advanceTimersByTime(299);
    expect(onchange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onchange).toHaveBeenCalledExactlyOnceWith(
      'a',
      {
        title: 'Milk and eggs',
        body: 'fresh',
      },
      '',
    );
  });

  it('saves at once on flush, and nothing twice', () => {
    const { buf, onchange } = setUp(task('a'));
    buf.flush();
    expect(onchange).not.toHaveBeenCalled();
    buf.queue({ title: 'Now' });
    buf.flush();
    vi.runAllTimers();
    buf.flush();
    expect(onchange).toHaveBeenCalledExactlyOnceWith('a', { title: 'Now' }, undefined);
  });

  it('adds a new task on finish only once it has a title, saving what was typed first', () => {
    const { buf, onchange, onsubmit } = setUp(task('n'), true);
    buf.finish();
    expect(onsubmit).not.toHaveBeenCalled();
    buf.title = 'Call';
    buf.queue({ title: buf.title });
    buf.finish();
    expect(onchange).toHaveBeenCalledExactlyOnceWith('n', { title: 'Call' }, undefined);
    expect(onsubmit).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('tells a new task’s add whether to go on to the next one (Shift+Enter, QAot4uCi)', () => {
    const { buf, onsubmit } = setUp(task('n', 'Call'), true);
    buf.finish(true);
    buf.finish();
    expect(onsubmit.mock.calls).toEqual([[true], [false]]);
  });

  it('adds a new task without a title on finish once something else is written, typed text first (qTu0DKlU)', () => {
    // The draft's description counts once it's handed on (NewTaskDraft's `filled`).
    let filled = false;
    const onsubmit = vi.fn();
    const p = {
      task: task('n'),
      onchange: vi.fn(() => void (filled = true)),
      onsubmit,
      draft: true,
      get draftFilled() {
        return filled;
      },
    };
    const buf = createEditBuffer(p, () => false);
    buf.finish();
    expect(onsubmit).not.toHaveBeenCalled();
    buf.body = 'Only notes';
    buf.queue({ body: buf.body });
    buf.finish();
    expect(p.onchange).toHaveBeenCalledExactlyOnceWith('n', { body: 'Only notes' }, '');
    expect(onsubmit).toHaveBeenCalledOnce();
  });

  it('closes an open task on finish', () => {
    const { buf, ondone, onsubmit } = setUp(task('a', 'x'));
    buf.finish();
    expect([ondone.mock.calls.length, onsubmit.mock.calls.length]).toEqual([1, 0]);
  });

  it('writes a title on one line', () => {
    expect(oneLine('a\n  b \nc')).toBe('a b c');
  });
});
