import 'fake-indexeddb/auto';
import type { LocalRecord, SpaceInfo } from '@ensydo/kernel';
import Dexie, { RangeSet } from 'dexie';
import { flushSync } from 'svelte';
import { expect, it, vi } from 'vitest';

// Svelte's client build (vitest project `client`): the reads run in LocalData's effect as in the app.

const t = vi.hoisted(() => ({
  db: null as unknown,
  spaces: (): unknown[] => [],
  /** Reads held as for a motion playing, until `go` */
  hold: false,
  held: 0,
  go: () => {},
}));
vi.mock('#lib/app.svelte.js', () => ({
  app: {
    get db() {
      return t.db;
    },
    get spaces() {
      return t.spaces();
    },
    engine: { personalSpace: 'me' },
    settings: { accent: 'blue' },
    synced: { load: () => {}, lightBackground: { current: '' }, darkBackground: { current: '' } },
    sync: 'idle',
    takeEarly: () => null,
    changed: () => {},
    profileOf: () => undefined,
  },
}));
vi.mock('#lib/calm.js', () => ({
  HOLD_MAX_MS: 0,
  animationsBusyFor: () => 0,
  calm: () => false,
  whenIdle: (run: () => void) => setTimeout(run),
  holdForMotion: () => {
    if (!t.hold) return Promise.resolve();
    t.held++;
    return new Promise<void>((done) => (t.go = done));
  },
}));
vi.mock('#lib/motion-label.js', () => ({ motionBusyFor: () => 0 }));
vi.mock('#lib/motion.svelte.js', () => ({
  editStarted: () => () => {},
  markDataChange: () => {},
  viewShown: () => {},
}));
vi.mock('#lib/flip.js', () => ({ flipRows: (show: () => void) => show() }));
vi.mock('#lib/appearance.js', () => ({ applyAppearance: () => {} }));
vi.mock('#lib/prefs.svelte.js', () => ({
  prefs: { density: { current: '' }, textSize: { current: '' } },
}));
vi.mock('#lib/feedback.svelte.js', () => ({ feedback: { clear: () => {}, warn: () => {} } }));
vi.mock('#lib/report.js', () => ({
  reportError: (_: string, err: unknown) => {
    throw err;
  },
  reportProblem: () => {},
}));
vi.stubGlobal('addEventListener', () => {});
vi.stubGlobal('removeEventListener', () => {});
vi.stubGlobal('requestAnimationFrame', (run: () => void) => setTimeout(run));
vi.stubGlobal('document', {
  documentElement: { dataset: {} },
  querySelector: () => null,
  querySelectorAll: () => [],
});

const { DexieStorage, EnsydoDb } = await import('#lib/storage.js');
const { LocalData } = await import('./data.svelte.js');

const list = (id: string, name: string, order: string): LocalRecord =>
  ({
    id,
    spaceId: id,
    seq: 1,
    payload: { type: 'list', fields: { name, order }, hlc: {} },
    dirty: 0,
    deleted: false,
  }) as unknown as LocalRecord;

/** The spaces as stored, with `inbox` noted as the Inbox ('?': not known yet) */
const spacesWith = (inbox: string) =>
  [
    { id: 'me', kind: 'personal', role: 'owner', members: 1, inbox },
    { id: 'mine', kind: 'list', role: 'owner', members: 1 },
    { id: 'work', kind: 'list', role: 'owner', members: 1 },
  ] as SpaceInfo[];

/** The app's data over a database of its own, on a device whose first sync isn't through */
async function open(run: (at: Awaited<ReturnType<typeof start>>) => Promise<void>) {
  const at = await start();
  try {
    await vi.waitFor(() => expect(at.data.loaded).toBe(true));
    expect(at.data.view.lists.map((l) => l.id)).toEqual(['mine', 'work']);
    expect(at.data.view.inbox).toBeNull();
    await run(at);
  } finally {
    at.stop();
  }
}

async function start() {
  const db = new EnsydoDb(`data-client-${Math.random()}`);
  const storage = new DexieStorage(db);
  const put = (...records: LocalRecord[]) =>
    storage.modify(
      records.map((r) => r.id),
      (_, id) => records.find((r) => r.id === id),
    );
  await put(list('mine', 'Inbox', 'a0'), list('work', 'Work', 'a1'));
  await storage.setMeta('spaces', JSON.stringify(spacesWith('?')));
  t.db = db;
  let shown = $state.raw(spacesWith('?'));
  t.spaces = () => shown;
  let data!: InstanceType<typeof LocalData>;
  const stop = $effect.root(() => {
    data = new LocalData();
  });
  flushSync();
  return {
    data,
    put,
    /** A sync settles which list is the Inbox: stored, and after it the app's spaces */
    settle: async (inbox: string, shownToo = true) => {
      await storage.setMeta('spaces', JSON.stringify(spacesWith(inbox)));
      if (shownToo) shown = spacesWith(inbox);
      flushSync();
    },
    /** Changes made while the page is frozen: it hears of none */
    unheard: async (run: () => Promise<void>) => {
      const fire = vi.spyOn(Dexie.on.storagemutated, 'fire').mockImplementation(() => {});
      await run();
      await new Promise((done) => setTimeout(done, 50));
      fire.mockRestore();
    },
    remove: (id: string) => storage.remove([id]),
    stop: () => {
      stop();
      db.close();
    },
  };
}

it('knows the Inbox as soon as a sync has noted it, with no list changed', () =>
  open(async ({ data, settle }) => {
    await settle('mine', false);
    await vi.waitFor(() => expect(data.view.inbox?.id).toBe('mine'));
  }));

it('keeps the Inbox a sync notes while a read before it waits for a motion', () =>
  open(async ({ data, put, settle }) => {
    t.hold = true;
    t.held = 0;
    await put(list('work', 'Work, renamed', 'a1'));
    await vi.waitFor(() => expect(t.held).toBe(1));
    await settle('mine');
    t.hold = false;
    t.go();
    await vi.waitFor(() =>
      expect(data.view.lists.map((l) => l.name)).toEqual(['Inbox', 'Work, renamed']),
    );
    await new Promise((done) => setTimeout(done, 300));
    expect(data.view.inbox?.id).toBe('mine');
  }));

it('reads all again when the page is back from the back/forward cache', () =>
  open(async ({ data, put, settle, unheard }) => {
    await unheard(async () => {
      await put(list('work', 'Work, renamed', 'a1'));
      await settle('mine', false);
    });
    await new Promise((done) => setTimeout(done, 100));
    expect(data.view.inbox).toBeNull();
    Dexie.on.storagemutated.fire({ all: new RangeSet(-Infinity, [[]]) } as never);
    await vi.waitFor(() => expect(data.view.inbox?.id).toBe('mine'));
    expect(data.view.lists.map((l) => l.name)).toEqual(['Inbox', 'Work, renamed']);
  }));

const routine = (id: string, spaceId: string, formerIds: string[] = []): LocalRecord =>
  ({
    id,
    spaceId,
    seq: 1,
    payload: { type: 'habit', fields: { name: 'Water', order: 'a0', formerIds }, hlc: {} },
    dirty: 0,
    deleted: false,
  }) as unknown as LocalRecord;

/** Longer than a change waits for its read */
const reads = () => new Promise((done) => setTimeout(done, 150));

/** The routines on the screen, each time they changed */
function shownRoutines(data: InstanceType<typeof LocalData>) {
  const seen: string[][] = [];
  const stop = $effect.root(() => {
    $effect(() => {
      const ids = data.view.habits.map((h) => h.id);
      if (String(ids) !== String(seen.at(-1))) seen.push(ids);
    });
  });
  flushSync();
  return { seen, stop };
}

it('shows an edit of several steps as one change: a routine moved is never there twice', () =>
  open(async ({ data, put, remove }) => {
    await put(routine('old', 'mine'));
    await vi.waitFor(() => expect(data.view.habits.map((h) => h.id)).toEqual(['old']));
    const { seen, stop } = shownRoutines(data);
    await data.edit(
      async () => {
        await put(routine('copy', 'work', ['old']));
        await reads();
        await remove('old');
        await reads();
      },
      { oneChange: true },
    );
    flushSync();
    expect(seen).toEqual([['old'], ['copy']]);
    // What changes after it shows as ever.
    await put(routine('next', 'work'));
    await vi.waitFor(() => expect(data.view.habits).toHaveLength(2));
    stop();
  }));

it('shows what changed while an edit shown as one change wrote and failed', () =>
  open(async ({ data, put }) => {
    const failed = data.edit(
      async () => {
        await put(routine('new', 'work'));
        throw new Error('full');
      },
      { oneChange: true },
    );
    await expect(failed).rejects.toThrow('full');
    await vi.waitFor(() => expect(data.view.habits.map((h) => h.id)).toEqual(['new']));
  }));

it('holds changes back for a few seconds at most when such an edit never ends', () =>
  open(async ({ data, put }) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    try {
      const never = Promise.withResolvers<void>();
      void data.edit(() => never.promise, { oneChange: true });
      await Promise.resolve();
      await put(routine('synced', 'work'));
      await vi.advanceTimersByTimeAsync(1000);
      expect(data.view.habits).toEqual([]);
      await vi.advanceTimersByTimeAsync(5000);
      await vi.waitFor(() => expect(data.view.habits.map((h) => h.id)).toEqual(['synced']));
      never.resolve();
    } finally {
      vi.useRealTimers();
    }
  }));
