import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StartEnv, StartFacts } from './get-started';

type Started = {
  done: Record<string, string>;
  skipped: Record<string, string>;
  hidden?: string | null;
};
/** The synced setting `started`, and what Undo and the toasts were handed */
const t = vi.hoisted(() => ({
  started: { current: { done: {}, skipped: {} } as Started },
  undo: [] as (() => void)[],
  notes: [] as string[],
}));
vi.mock('./app.svelte', () => ({ app: { synced: { started: t.started } } }));
vi.mock('./undo', () => ({ undoable: (_: string, fn: () => void) => void t.undo.push(fn) }));
vi.mock('./feedback.svelte', () => ({ feedback: { note: (s: string) => void t.notes.push(s) } }));
const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
});
const { getStarted, LATER_KEY, NET_KEY } = await import('./get-started.svelte');
const { m } = await import('./i18n');

const web: StartEnv = {
  local: false,
  native: false,
  extension: false,
  mobile: null,
  notifications: true,
};
const none: StartFacts = {
  tasks: false,
  dated: false,
  showcase: false,
  devices: [],
  homeScreen: false,
  notifications: false,
  backups: false,
  imported: false,
};

beforeEach(() => {
  t.started.current = { done: {}, skipped: {} };
  t.undo = [];
  t.notes = [];
  store.clear();
  Object.assign(getStarted, {
    env: web,
    facts: none,
    ready: true,
    backup: null,
    folded: false,
    expanded: false,
  });
});

describe('getStarted', () => {
  it('shows nothing until the data was read, and asks for nothing before the first task', () => {
    getStarted.ready = false;
    expect(getStarted.shown).toBe(false);
    getStarted.ready = true;
    expect(getStarted.total).toBeGreaterThan(1);
    expect(getStarted.begun).toBe(false);
    expect(getStarted.shown).toBe(false);
    expect(getStarted.card).toBeNull();
  });

  it('records the steps done now for good, once', () => {
    getStarted.facts = { ...none, tasks: true };
    getStarted.record();
    const at = t.started.current.done.task;
    expect(at).toBeTruthy();
    expect(getStarted.begun).toBe(true);
    expect(getStarted.shown).toBe(true);
    expect(getStarted.done).toBe(1);
    // The task deleted again: still done.
    getStarted.facts = none;
    getStarted.record();
    expect(t.started.current.done.task).toBe(at);
    expect(getStarted.begun).toBe(true);
  });

  it('records nothing before the data was read', () => {
    getStarted.ready = false;
    getStarted.facts = { ...none, tasks: true };
    getStarted.record();
    expect(t.started.current.done).toEqual({});
  });

  it('shows the next open step on the Inbox’s card, unless folded', () => {
    getStarted.mark('task');
    expect(getStarted.card).toBe(getStarted.open[0]!.id);
    getStarted.folded = true;
    expect(getStarted.card).toBeNull();
    expect(getStarted.shown).toBe(true);
  });

  it('marks and skips steps, each counted ticked off', () => {
    getStarted.mark('task');
    const at = t.started.current.done.task;
    getStarted.mark('task');
    expect(t.started.current.done.task).toBe(at);
    const before = getStarted.open.length;
    const next = getStarted.open[0]!.id;
    getStarted.skip(next);
    expect(t.started.current.skipped[next]).toBeTruthy();
    expect(getStarted.open.length).toBe(before - 1);
    expect(getStarted.done).toBe(2);
  });

  it('hides with Undo, and comes back opened from the account menu', () => {
    getStarted.mark('task');
    getStarted.hide();
    expect(getStarted.hidden).toBe(true);
    expect(getStarted.shown).toBe(false);
    t.undo[0]!();
    expect(getStarted.hidden).toBe(false);
    getStarted.hide();
    getStarted.unhide();
    expect(getStarted.hidden).toBe(false);
    expect([getStarted.folded, getStarted.expanded]).toEqual([true, true]);
    // Not hidden: opens all the same.
    getStarted.folded = false;
    getStarted.unhide();
    expect(getStarted.folded).toBe(true);
  });

  it('Später on the backup card waits for more tasks, and the safety net shows once', () => {
    getStarted.later();
    expect(store.get(LATER_KEY)).toBe('0');
    getStarted.backup = { tasks: 4, laterAt: null, since: 0, netShown: false };
    getStarted.later();
    expect(store.get(LATER_KEY)).toBe('4');
    expect(store.get(NET_KEY)).toBe('1');
    expect(getStarted.backup).toMatchObject({ laterAt: 4, netShown: true });

    store.clear();
    getStarted.backup = { tasks: 4, laterAt: null, since: 0, netShown: false };
    getStarted.sawNet();
    expect(getStarted.backup.netShown).toBe(true);
    expect(store.get(NET_KEY)).toBe('1');
    store.clear();
    getStarted.sawNet();
    expect(store.has(NET_KEY)).toBe(false);
  });

  it('says so when the last step is done', () => {
    getStarted.finished();
    expect(t.notes).toEqual([m.start_all_done()]);
  });
});
