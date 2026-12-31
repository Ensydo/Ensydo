import 'fake-indexeddb/auto';
import type { ItemFields, LocalRecord } from '@ensydo/kernel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const notes: string[] = [];
vi.mock('./feedback.svelte', () => ({ feedback: { note: (s: string) => void notes.push(s) } }));
vi.mock('./format.svelte', async (orig) => ({
  ...(await orig<typeof import('./format.svelte')>()),
  weekStartsOn: () => 1,
}));

const { claimReminder, stillCurrent } = await import('./reminder-notification');
const { TabReminders } = await import('./tab-reminders');
const { DexieStorage, EnsydoDb } = await import('./storage');

let n = 0;
const storage = () => new DexieStorage(new EnsydoDb(`tab-reminders-test-${n++}`));

function task(id: string, fields: Partial<ItemFields>): LocalRecord {
  return {
    id,
    spaceId: 'list',
    keyId: 'list:1',
    payload: {
      type: 'item',
      schema: 4,
      t: '00000000100aa',
      fields: {
        kind: 'task',
        title: id,
        order: 'a0',
        completedAt: null,
        deletedAt: null,
        ...fields,
      },
    } as LocalRecord['payload'],
    seq: 1,
    dirty: false,
    rev: 1,
    synced: null,
    pending: null,
  };
}

describe('claimReminder', () => {
  it('lets one of the service worker and the tabs show a reminder, once', async () => {
    const s = storage();
    const at = '2026-10-19T09:00:00.000Z';
    const tries = await Promise.all([1, 2, 3].map(() => claimReminder(s, 'a', at)));
    expect(tries.filter(Boolean)).toHaveLength(1);
    expect(await claimReminder(s, 'a', at)).toBe(false);
    // Another occurrence, another task: their own.
    expect(await claimReminder(s, 'a', '2026-10-20T09:00:00.000Z')).toBe(true);
    expect(await claimReminder(s, 'b', at)).toBe(true);
  });

  it('keeps what was shown sealed with the local key, and reads a plain list from before', async () => {
    const s = storage();
    const id = '0190c3a1-7b2e-7c00-8000-00000000abcd';
    const at = '2026-10-19T09:00:00.000Z';
    await s.db.meta.put({
      key: 'remindersShown',
      value: JSON.stringify({ [`old@${Date.parse(at)}`]: Date.parse(at) }),
    });
    expect(await claimReminder(s, id, at, Date.parse(at))).toBe(true);
    const raw = (await s.db.meta.get('remindersShown'))!.value;
    expect(raw).not.toContain(id);
    expect(raw).not.toContain('old@');
    expect(JSON.parse((await s.getMeta('remindersShown'))!)).toHaveProperty(
      `${id}@${Date.parse(at)}`,
    );
    expect(await claimReminder(s, 'old', at, Date.parse(at))).toBe(false);
    expect(await claimReminder(s, id, at, Date.parse(at))).toBe(false);
  });
});

describe('stillCurrent', () => {
  const daily = { freq: 'daily', interval: 1 } as const;
  it("a Done from an occurrence's reminder moves the task on, unless it moved on already", () => {
    const fields = { start: { date: '2026-10-19', time: '09:00' }, reminders: [0], repeat: daily };
    const nine = new Date(2026, 9, 19, 9).toISOString();
    expect(stillCurrent(fields as ItemFields, nine)).toBe(true);
    const movedOn = { ...fields, start: { date: '2026-10-20', time: '09:00' } };
    expect(stillCurrent(movedOn as ItemFields, nine)).toBe(false);
    // Not repeating: always.
    expect(stillCurrent({ ...movedOn, repeat: null } as ItemFields, nine)).toBe(true);
  });
});

describe('reminders from an open tab', () => {
  const shown: string[] = [];
  beforeEach(() => {
    shown.length = 0;
    notes.length = 0;
    vi.useFakeTimers({ now: new Date(2026, 9, 19, 8, 59), toFake: ['Date'] });
    vi.stubGlobal('window', {});
    vi.stubGlobal('document', { addEventListener: () => {}, removeEventListener: () => {} });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const allow = () => {
    class N {
      static permission = 'granted';
      constructor(title: string) {
        shown.push(title);
      }
    }
    vi.stubGlobal('Notification', N);
    (window as { Notification?: unknown }).Notification = N;
  };

  const records = () => [
    task('Pill', { start: { date: '2026-10-19', time: '09:00' }, reminders: [0] }),
    task('Done already', {
      start: { date: '2026-10-19', time: '09:00' },
      reminders: [0],
      completedAt: '2026-10-19T06:00:00Z',
    }),
  ];

  it('shows what is due once, as a system notification', async () => {
    allow();
    const tab = new TabReminders(storage(), 'me', () => {});
    tab.update(records());
    await tab.tick();
    expect(shown).toEqual([]);
    vi.setSystemTime(new Date(2026, 9, 19, 9, 0, 10));
    await tab.tick();
    await tab.tick();
    expect(shown).toEqual(['Pill']);
    tab.stop();
  });

  it('a new title or description keeps the schedule, and is what the reminder says', async () => {
    allow();
    const tab = new TabReminders(storage(), 'me', () => {});
    tab.update(records());
    const schedule = (tab as unknown as { schedule: unknown }).schedule;
    const [pill, done] = records();
    const fields = { ...(pill!.payload as { fields: ItemFields }).fields, title: 'Pill, blue' };
    const renamed = { ...pill!, payload: { ...pill!.payload, fields } } as LocalRecord;
    tab.update([renamed, done!]);
    // Not worked out again: that read every task with a date, at each pause in typing.
    expect((tab as unknown as { schedule: unknown }).schedule).toBe(schedule);
    vi.setSystemTime(new Date(2026, 9, 19, 9, 0, 10));
    await tab.tick();
    expect(shown).toEqual(['Pill, blue']);
    // Another time: a new schedule.
    tab.update([task('Pill', { start: { date: '2026-10-19', time: '10:00' }, reminders: [0] })]);
    vi.setSystemTime(new Date(2026, 9, 19, 10, 0, 10));
    await tab.tick();
    expect(shown).toEqual(['Pill, blue', 'Pill']);
    tab.stop();
  });

  it('not when the service worker (or another tab) showed it already', async () => {
    allow();
    const s = storage();
    await claimReminder(s, 'Pill', new Date(2026, 9, 19, 9).toISOString());
    const tab = new TabReminders(s, 'me', () => {});
    tab.update(records());
    vi.setSystemTime(new Date(2026, 9, 19, 9, 1));
    await tab.tick();
    expect(shown).toEqual([]);
    tab.stop();
  });

  it('one that keeps asking comes back until it is done, the newest alone after a sleep (BgjFBfdv)', async () => {
    allow();
    const pill = (over: Partial<ItemFields> = {}) =>
      task('Pill', {
        start: { date: '2026-10-19', time: '09:00' },
        reminders: [0],
        askEvery: 10,
        ...over,
      });
    const tab = new TabReminders(storage(), 'me', () => {});
    tab.update([pill()]);
    vi.setSystemTime(new Date(2026, 9, 19, 9, 0, 10));
    await tab.tick();
    vi.setSystemTime(new Date(2026, 9, 19, 9, 9));
    await tab.tick();
    expect(shown).toEqual(['Pill']);
    vi.setSystemTime(new Date(2026, 9, 19, 9, 10, 10));
    await tab.tick();
    expect(shown).toEqual(['Pill', 'Pill']);
    // The computer slept through 9:20 and 9:30: one, not two.
    vi.setSystemTime(new Date(2026, 9, 19, 9, 31));
    await tab.tick();
    await tab.tick();
    expect(shown).toHaveLength(3);
    // Done on another device.
    tab.update([pill({ completedAt: '2026-10-19T07:35:00Z' })]);
    vi.setSystemTime(new Date(2026, 9, 19, 9, 41));
    await tab.tick();
    expect(shown).toHaveLength(3);
    tab.stop();
  });

  it('the overdue nudge: what is overdue at its time, as one notification (DmxScquF)', async () => {
    allow();
    const old = task('Renew passport', { start: { date: '2026-10-12', time: null } });
    const tab = new TabReminders(storage(), 'me', () => {});
    tab.update([...records(), old]);
    vi.setSystemTime(new Date(2026, 9, 19, 9, 0, 10));
    await tab.tick();
    // Pill's reminder and the morning's nudge (Pill started today: not overdue yet)
    expect(shown.sort()).toEqual(['1 overdue', 'Pill']);
    tab.stop();
  });

  it('no overdue nudge for a list the user only watches (6p0xZrPZ), until they do it', async () => {
    allow();
    const old = task('Renew passport', { start: { date: '2026-10-12', time: null } });
    const same = [old];
    const tab = new TabReminders(storage(), 'me', () => {});
    tab.update(same, undefined, new Set([old.spaceId]));
    vi.setSystemTime(new Date(2026, 9, 19, 9, 0, 10));
    await tab.tick();
    expect(shown).toEqual([]);
    // Made someone who does it: the same records, worked out again
    tab.update(same, undefined, new Set());
    vi.setSystemTime(new Date(2026, 9, 20, 9, 0, 10));
    await tab.tick();
    expect(shown).toEqual(['1 overdue']);
    tab.stop();
  });

  it('no overdue nudge once nothing is, or when it is off', async () => {
    allow();
    const old = task('Renew passport', { start: { date: '2026-10-12', time: null } });
    const off = {
      ...old,
      id: 'settings',
      spaceId: 'me',
      payload: { type: 'settings', schema: 4, t: '00000000100aa', fields: { overdueNudge: 'off' } },
    } as LocalRecord;
    const tab = new TabReminders(storage(), 'me', () => {});
    tab.update([old, off]);
    vi.setSystemTime(new Date(2026, 9, 19, 9, 1));
    await tab.tick();
    const done = task('Renew passport', {
      start: { date: '2026-10-12', time: null },
      completedAt: '2026-10-19T06:00:00Z',
    });
    const later = new TabReminders(storage(), 'me', () => {});
    later.update([done]);
    vi.setSystemTime(new Date(2026, 9, 20, 9, 1));
    await later.tick();
    expect(shown).toEqual([]);
    tab.stop();
    later.stop();
  });

  it('as a note in the app without permission', async () => {
    vi.stubGlobal('Notification', { permission: 'denied' });
    (window as { Notification?: unknown }).Notification = { permission: 'denied' };
    const tab = new TabReminders(storage(), 'me', () => {});
    tab.update(records());
    vi.setSystemTime(new Date(2026, 9, 19, 9, 1));
    await tab.tick();
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain('Pill');
    tab.stop();
  });

  it('the overdue nudge as a note too, with the titles', async () => {
    vi.stubGlobal('Notification', { permission: 'denied' });
    (window as { Notification?: unknown }).Notification = { permission: 'denied' };
    const tab = new TabReminders(storage(), 'me', () => {});
    tab.update([
      task('Tax return', { start: { date: '2026-10-01', time: null } }),
      task('Call the dentist', { deadline: { date: '2026-10-18', time: null }, priority: 3 }),
    ]);
    vi.setSystemTime(new Date(2026, 9, 19, 9, 1));
    await tab.tick();
    expect(notes).toEqual(['2 overdue: Tax return · Call the dentist']);
    tab.stop();
  });
});
