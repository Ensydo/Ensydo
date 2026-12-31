// What the web calls for external calendars (adding one by its link, changing one, showing and
// hiding several), cF33YnGC: the same functions as the core's calendar Events.
import { describe, expect, it } from 'vitest';
import {
  addCalendar,
  createCalendar,
  createList,
  generateKey,
  MemoryStorage,
  project,
  showCalendars,
  SyncEngine,
  updateCalendar,
} from '@ensydo/kernel';
import { FAKE_USER_ID, FakeServer } from '../../../test-support/src/fake-server';
import { Cut, cutOff } from '../cut';

const URL = 'https://cal.example/work.ics';
const source = { kind: 'ics' as const, url: URL };

/** Two devices of one account; `storage`: a's */
async function setUp(storage: MemoryStorage = new MemoryStorage()) {
  const server = new FakeServer();
  const masterKey = await generateKey();
  const device = (on: MemoryStorage = new MemoryStorage()) =>
    SyncEngine.create({
      storage: on,
      transport: server.transport(),
      userId: FAKE_USER_ID,
      masterKey,
      historyHoldMs: 0,
    });
  const [a, b] = [await device(storage), await device()];
  const settle = async () => {
    for (let i = 0; i < 3; i++) for (const e of [a, b]) await e.sync();
  };
  return { server, a, b, device, settle };
}

const calendars = async (e: SyncEngine) => project(await e.storage.all()).calendars;
const names = async (e: SyncEngine) => (await calendars(e)).map((c) => c.name);
/** What isn't sent yet */
const unsent = async (e: SyncEngine) => (await e.storage.all()).filter((r) => r.dirty).length;

describe('adding a calendar by its link', () => {
  it('is called as typed, else as the feed, else after the host; each after the others', async () => {
    const { a } = await setUp();
    const typed = await addCalendar(a, URL, ['  Team ', 'Feed', 'cal.example'], 'teal', true);
    await addCalendar(a, URL, ['  ', ' Feed ', 'cal.example'], 'red', false);
    await addCalendar(a, URL, ['', '\uFEFF', 'cal.example'], 'blue', false);
    const all = await calendars(a);
    expect(all.map((c) => [c.name, c.color, c.viaServer])).toEqual([
      ['Team', 'teal', true],
      ['Feed', 'red', false],
      ['cal.example', 'blue', false],
    ]);
    expect(all[0]).toMatchObject({ id: typed, source, hidden: false, inToday: true });
    expect(all[0]).toMatchObject({ notify: 'off', notifyAllDay: true });
  });

  it('goes after one that another device added, whatever the screen showed', async () => {
    const { a, b, settle } = await setUp();
    await addCalendar(b, URL, ['One'], 'red', false);
    await addCalendar(b, URL, ['Two'], 'red', false);
    await settle();
    await addCalendar(a, URL, ['Three'], 'red', true);
    await settle();
    expect(await names(a)).toEqual(['One', 'Two', 'Three']);
    expect(await names(b)).toEqual(['One', 'Two', 'Three']);
  });

  it('goes after the others beside an order nobody can work with', async () => {
    const { a } = await setUp();
    await createCalendar(a, { name: 'Home', color: 'red', source, order: 'a0' });
    await createCalendar(a, { name: 'Odd', color: 'red', source, order: 'zzz' });
    await addCalendar(a, URL, ['New'], 'red', true);
    expect((await names(a)).filter((n) => n !== 'Odd')).toEqual(['Home', 'New']);
  });

  it('added on two devices offline, both are there on both, once', async () => {
    const { a, b, settle } = await setUp();
    await addCalendar(a, URL, ['Mine'], 'red', true);
    await addCalendar(b, URL, ['Yours'], 'blue', false);
    await settle();
    expect((await names(a)).sort()).toEqual(['Mine', 'Yours']);
    expect(await names(b)).toEqual(await names(a));
  });
});

describe('changing a calendar', () => {
  it('trims a name; an empty one, or what it has already, writes nothing', async () => {
    const { a, settle } = await setUp();
    const id = await addCalendar(a, URL, ['Team'], 'red', true);
    await settle();
    await updateCalendar(a, id, { name: '   ' });
    await updateCalendar(a, id, { name: ' Team ' });
    await updateCalendar(a, id, { color: 'red', hidden: false });
    await updateCalendar(a, id, {});
    expect(await unsent(a)).toBe(0);
    await updateCalendar(a, id, { name: ' Crew ', color: 'blue' });
    expect((await calendars(a))[0]).toMatchObject({ name: 'Crew', color: 'blue' });
  });

  it('two devices change different things: both hold', async () => {
    const { a, b, settle } = await setUp();
    const id = await addCalendar(a, URL, ['Team'], 'red', false);
    await settle();
    await updateCalendar(a, id, { source: { kind: 'ics', url: 'https://cal.example/b.ics' } });
    await updateCalendar(b, id, { viaServer: true, notify: 'notifications' });
    await settle();
    for (const e of [a, b])
      expect((await calendars(e))[0]).toMatchObject({
        source: { url: 'https://cal.example/b.ics' },
        viaServer: true,
        notify: 'notifications',
      });
  });

  it('removed and put back, it has what another device changed meanwhile', async () => {
    const { a, b, settle } = await setUp();
    const id = await addCalendar(a, URL, ['Team'], 'red', true);
    await settle();
    await updateCalendar(a, id, { deletedAt: '2026-12-31T10:00:00.000Z' });
    await updateCalendar(b, id, { color: 'blue' });
    await settle();
    expect(await names(b)).toEqual([]);
    await updateCalendar(a, id, { deletedAt: null });
    await settle();
    for (const e of [a, b])
      expect(await calendars(e)).toMatchObject([{ id, name: 'Team', color: 'blue' }]);
  });

  it('an ID that is not here, or not a calendar, is left alone', async () => {
    const { a, settle } = await setUp();
    const list = await createList(a, { name: 'Home', order: 'a1' });
    await settle();
    await updateCalendar(a, 'nothere', { name: 'X' });
    await updateCalendar(a, list, { name: 'X' });
    await showCalendars(a, [], [list, 'nothere']);
    expect(await unsent(a)).toBe(0);
  });
});

describe('showing and hiding calendars', () => {
  async function three() {
    const s = await setUp();
    const ids: string[] = [];
    for (const n of ['One', 'Two', 'Three'])
      ids.push(await addCalendar(s.a, URL, [n], 'red', true));
    await s.settle();
    return { ...s, ids };
  }
  const hidden = async (e: SyncEngine) =>
    (await calendars(e)).filter((c) => c.hidden).map((c) => c.name);

  it('writes only those that switch', async () => {
    const { a, ids, settle } = await three();
    await showCalendars(a, ids, []);
    expect(await unsent(a)).toBe(0);
    await showCalendars(a, [], ids.slice(0, 2));
    expect(await hidden(a)).toEqual(['One', 'Two']);
    await settle();
    await showCalendars(a, [ids[0]!], ids.slice(1));
    expect(await hidden(a)).toEqual(['Two', 'Three']);
    expect(await unsent(a)).toBe(2);
  });

  it('leaves out one removed or gone meanwhile, the others switch', async () => {
    const { a, ids } = await three();
    await updateCalendar(a, ids[1]!, { deletedAt: '2026-12-31T10:00:00.000Z' });
    await showCalendars(a, [], [...ids, 'nothere']);
    await updateCalendar(a, ids[1]!, { deletedAt: null });
    expect(await hidden(a)).toEqual(['One', 'Three']);
  });
});

describe('the app closed in the middle', () => {
  /** What is stored after a cut following 0, 1, 2… writes of `act`, until it ran through */
  async function cuts(act: (e: SyncEngine, ids: string[]) => Promise<unknown>) {
    const seen: (string | boolean)[][] = [];
    for (let left = 0; ; left++) {
      const storage = new Cut();
      const { a, device } = await setUp(storage);
      const ids = [
        await addCalendar(a, URL, ['One'], 'red', true),
        await addCalendar(a, URL, ['Two'], 'red', true),
      ];
      storage.left = left;
      const cut = await cutOff(storage, act(a, ids));
      const now = await calendars(await device(storage));
      seen.push(now.flatMap((c) => [c.name, c.hidden]));
      if (!cut) return seen;
      expect(left).toBeLessThan(20);
    }
  }

  it('all calendars switch or none', async () => {
    const seen = await cuts((e, ids) => showCalendars(e, [], ids));
    for (const s of seen)
      expect([
        ['One', false, 'Two', false],
        ['One', true, 'Two', true],
      ]).toContainEqual(s);
    expect(seen[0]).toEqual(['One', false, 'Two', false]);
    expect(seen.at(-1)).toEqual(['One', true, 'Two', true]);
  });

  it('a calendar is added whole or not at all', async () => {
    const seen = await cuts((e) => addCalendar(e, URL, ['Three'], 'red', true));
    const before = ['One', false, 'Two', false];
    for (const s of seen) expect([before, [...before, 'Three', false]]).toContainEqual(s);
    expect(seen.at(-1)).toEqual([...before, 'Three', false]);
  });
});
