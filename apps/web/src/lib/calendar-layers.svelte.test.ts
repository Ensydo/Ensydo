import { createCalendar, generateKey, MemoryStorage, project, SyncEngine } from '@ensydo/kernel';
import { describe, expect, it, vi } from 'vitest';

const synced = vi.hoisted(() => ({ calendarHidden: { current: [] as string[] } }));
vi.mock('./app.svelte', () => ({ app: { synced } }));
const { CalendarLayers, carryHidden, groupOf, habitMoved } =
  await import('./calendar-layers.svelte');
type Workspace = import('./workspace/workspace.svelte').Workspace;

async function setUp() {
  synced.calendarHidden.current = [];
  const engine = await SyncEngine.create({
    storage: new MemoryStorage(),
    transport: {
      pull: () => Promise.reject(new TypeError('offline')),
      push: () => Promise.reject(new TypeError('offline')),
    },
    userId: '00000000-0000-4000-8000-000000000001',
    masterKey: await generateKey(),
  });
  const source = { kind: 'ics' as const, url: 'https://cal.example/a.ics' };
  const work = await createCalendar(engine, { name: 'Work', color: 'blue', source, order: 'a0' });
  const home = await createCalendar(engine, { name: 'Home', color: 'red', source, order: 'a1' });
  const edits: Promise<unknown>[] = [];
  const ws = $state({
    data: {
      view: {
        lists: [
          { id: 'l1', archivedAt: null, deletedAt: null },
          { id: 'l2', archivedAt: null, deletedAt: null },
          { id: 'old', archivedAt: '2026-01-01', deletedAt: null },
        ],
        habits: [
          { id: 'h1', takesPart: true },
          { id: 'h2', takesPart: false },
        ],
        calendars: project(await engine.storage.all()).calendars,
      },
      engine: () => engine,
      edit: (fn: () => Promise<unknown>) => {
        const p = fn();
        edits.push(p);
        return p;
      },
    },
  });
  const layers = new CalendarLayers(ws as unknown as Workspace);
  /** The calendars as the view shows them after the edits */
  const refresh = async () => {
    await Promise.all(edits);
    ws.data.view.calendars = project(await engine.storage.all()).calendars;
  };
  return { layers, work, home, refresh };
}

describe('CalendarLayers', () => {
  it('sorts keys into their groups, deadlines with the lists', () => {
    expect(groupOf('list:a')).toBe('lists');
    expect(groupOf('deadlines')).toBe('lists');
    expect(groupOf('habit:a')).toBe('habits');
    expect(groupOf('calendar:a')).toBe('calendars');
  });

  it('lists what can be shown: open lists, habits the user takes part in, calendars', async () => {
    const { layers, work, home } = await setUp();
    expect(layers.keys('lists')).toEqual(['list:l1', 'list:l2', 'deadlines']);
    expect(layers.keys('habits')).toEqual(['habit:h1']);
    expect(layers.keys('calendars')).toEqual([`calendar:${work}`, `calendar:${home}`]);
    expect(layers.allShown('lists')).toBe(true);
  });

  it('hides and shows lists, habits and deadlines in the synced settings', async () => {
    const { layers } = await setUp();
    layers.toggle('list:l1');
    expect(synced.calendarHidden.current).toEqual(['list:l1']);
    expect(layers.shown('list:l1')).toBe(false);
    // Already so: the settings aren't written again.
    const before = synced.calendarHidden.current;
    layers.set('list:l1', false);
    expect(synced.calendarHidden.current).toBe(before);
    layers.only('list:l2');
    expect(synced.calendarHidden.current.sort()).toEqual(['deadlines', 'list:l1']);
    layers.all('lists', true);
    expect(synced.calendarHidden.current).toEqual([]);
    layers.all('habits', false);
    expect(layers.shown('habit:h1')).toBe(false);
    expect(layers.allShown('habits')).toBe(false);
  });

  it('hides an external calendar on the calendar itself', async () => {
    const { layers, work, home, refresh } = await setUp();
    layers.only(`calendar:${home}`);
    await refresh();
    expect(layers.shown(`calendar:${work}`)).toBe(false);
    expect(layers.shown(`calendar:${home}`)).toBe(true);
    expect(synced.calendarHidden.current).toEqual([]);
    layers.toggle(`calendar:${work}`);
    await refresh();
    expect(layers.allShown('calendars')).toBe(true);
    expect(layers.shown('calendar:gone')).toBe(false);
  });

  it('hides everything at once and counts it; showing everything brings it all back', async () => {
    const { layers, refresh } = await setUp();
    const every = (['lists', 'habits', 'calendars'] as const).flatMap((g) => layers.keys(g));
    layers.hideEverything();
    await refresh();
    expect(every.filter((k) => layers.shown(k))).toEqual([]);
    expect(layers.hiddenCount).toBe(every.length);
    layers.showEverything();
    await refresh();
    expect(every.filter((k) => !layers.shown(k))).toEqual([]);
    expect(layers.hiddenCount).toBe(0);
    expect(synced.calendarHidden.current).toEqual([]);
  });

  it('keeps a routine hidden when a move gives it a new ID (iCQ7C7WM)', () => {
    expect(carryHidden(['list:l1', 'habit:a'], 'a', 'b')).toEqual(['list:l1', 'habit:b']);
    // Not hidden, or not a new ID: nothing to write
    expect(carryHidden(['habit:c'], 'a', 'b')).toBeNull();
    expect(carryHidden(['habit:a'], 'a', 'a')).toBeNull();
    // Never twice
    expect(carryHidden(['habit:a', 'habit:b'], 'a', 'b')).toEqual(['habit:b']);
    synced.calendarHidden.current = ['deadlines', 'habit:a'];
    habitMoved('a', 'b');
    expect(synced.calendarHidden.current).toEqual(['deadlines', 'habit:b']);
    synced.calendarHidden.current = ['deadlines'];
    habitMoved('a', 'b');
    expect(synced.calendarHidden.current).toEqual(['deadlines']);
  });
});
