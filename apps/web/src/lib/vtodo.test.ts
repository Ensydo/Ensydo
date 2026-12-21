import { readFileSync } from 'node:fs';
import { generateKey, MemoryStorage, SyncEngine } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import { importTickTick } from './import';
import { project } from './tasks';
import { NoTasksError, NotICalendarError, parseVtodo } from './vtodo';

const fixture = (name: string) =>
  readFileSync(new URL(`./test-fixtures/${name}`, import.meta.url), 'utf8');

/** An instant as our due on this device */
function local(iso: string) {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return {
    date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`,
    time: `${p(d.getHours())}:${p(d.getMinutes())}`,
  };
}

const ics = (...lines: string[]) =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//test//EN', ...lines, 'END:VCALENDAR'].join('\r\n');
const todo = (...lines: string[]) => [
  'BEGIN:VTODO',
  'DTSTAMP:20261101T000000Z',
  ...lines,
  'END:VTODO',
];

describe('parseVtodo: a Nextcloud Tasks export', () => {
  const list = parseVtodo(fixture('nextcloud-tasks.ics'), 'personal.ics');
  const byTitle = (t: string) => list.tasks.find((x) => x.title === t)!;

  it('is one list named by X-WR-CALNAME, without the events', () => {
    expect(list.name).toBe('Haushalt');
    expect(list.folder).toBeNull();
    expect(list.tasks.map((t) => t.title)).toEqual([
      'Müll rausbringen',
      'Steuererklärung abgeben',
      'Belege sortieren',
      'Elternabend',
      'Alte Fahrradreifen entsorgen',
    ]);
    expect(list.tasks.map((t) => t.order)).toEqual([0, 1, 2, 3, 4]);
  });

  it('reads start, deadline (time zones), reminders, priority, tags and description', () => {
    const t = byTitle('Steuererklärung abgeben');
    expect(t.start).toEqual(local('2026-11-10T08:00:00Z'));
    expect(t.deadline).toEqual(local('2026-11-15T17:00:00Z'));
    expect(t.reminders).toEqual([-30]);
    expect(t.deadlineReminders).toEqual([-1440]);
    expect(t.priority).toBe(3);
    expect(t.tags).toEqual(['Finanzen', 'Papierkram']);
    expect(t.body).toBe('Belege liegen im Ordner, Elster-Zugang im Passwortmanager.');
    expect(t.completedAt).toBeNull();
    expect(t.repeat).toBeNull();
  });

  it('makes subtasks from RELATED-TO and reads completed ones', () => {
    const sub = byTitle('Belege sortieren');
    expect(sub.parentKey).toBe(byTitle('Steuererklärung abgeben').key);
    expect(sub.completedAt).toBe('2026-10-27T16:30:00.000Z');
    expect(sub.cancelled).toBe(false);
  });

  it('starts a repeating task without DTSTART on its DUE', () => {
    const t = byTitle('Müll rausbringen');
    expect(t.start).toEqual({ date: '2026-11-04', time: null });
    expect(t.deadline).toBeNull();
    expect(t.repeat).toEqual({ freq: 'weekly', interval: 1, days: [3] });
    expect(t.priority).toBe(2);
  });

  it('keeps a rule ours cannot say in the description, with its count', () => {
    const t = byTitle('Elternabend');
    expect(t.start).toEqual({ date: '2026-11-12', time: null });
    expect(t.repeat).toEqual({ freq: 'monthly', interval: 1, left: 6 });
    expect(t.body).toBe('Repeats: RRULE:FREQ=MONTHLY;COUNT=6;BYDAY=2TH');
    expect(t.priority).toBe(1);
  });

  it('closes cancelled tasks', () => {
    const t = byTitle('Alte Fahrradreifen entsorgen');
    expect(t.cancelled).toBe(true);
    expect(t.completedAt).not.toBeNull();
  });
});

describe('parseVtodo: a Thunderbird export', () => {
  const list = parseVtodo(fixture('thunderbird.ics'), 'Aufgaben.ics');

  it('is named by the file without X-WR-CALNAME', () => {
    expect(list.name).toBe('Aufgaben');
    expect(list.tasks).toHaveLength(2);
  });

  it('moves UTC times to the device and absolute alarms to minutes before the deadline', () => {
    const t = list.tasks[0]!;
    expect(t.start).toBeNull();
    expect(t.deadline).toEqual(local('2026-11-03T08:00:00Z'));
    expect(t.deadlineReminders).toEqual([-30]);
    expect(t.reminders).toEqual([]);
    expect(t.priority).toBe(3);
    expect(t.body).toBe('https://praxis.example/termine');
  });

  it('reads UNTIL as the repeat end, and multi-line descriptions', () => {
    const t = list.tasks[1]!;
    expect(t.repeat).toEqual({ freq: 'yearly', interval: 1, until: '2030-01-15' });
    expect(t.body).toBe('Werkstatt Huber\nTel. 0123 45678');
  });
});

describe('parseVtodo', () => {
  it('keeps floating times as written and ignores changed occurrences', () => {
    const list = parseVtodo(
      ics(
        ...todo('UID:a', 'SUMMARY:Floating', 'DTSTART:20261201T073000'),
        ...todo('UID:a', 'RECURRENCE-ID:20261208T073000', 'SUMMARY:Moved occurrence'),
      ),
    );
    expect(list.name).toBe('Tasks');
    expect(list.tasks).toHaveLength(1);
    expect(list.tasks[0]!.start).toEqual({ date: '2026-12-01', time: '07:30' });
  });

  it('keeps the last day of the month and drops reminders without a date', () => {
    const list = parseVtodo(
      ics(
        ...todo(
          'UID:m',
          'SUMMARY:Rent',
          'DTSTART;VALUE=DATE:20261130',
          'RRULE:FREQ=MONTHLY;BYMONTHDAY=-1',
        ),
        ...todo('UID:n', 'SUMMARY:No date', 'BEGIN:VALARM', 'TRIGGER:-PT5M', 'END:VALARM'),
      ),
    );
    expect(list.tasks[0]!.repeat).toMatchObject({ freq: 'monthly', last: true });
    expect(list.tasks[0]!.body).toBe('');
    expect(list.tasks[1]!.reminders).toEqual([]);
    expect(list.tasks[1]!.deadlineReminders).toEqual([]);
  });

  it('takes the title from the description when there is no summary, and unique keys', () => {
    const list = parseVtodo(
      ics(
        ...todo('UID:x', 'DESCRIPTION:Call Anna\\nabout the trip'),
        ...todo('UID:x', 'SUMMARY:Two'),
      ),
    );
    expect(list.tasks.map((t) => t.title)).toEqual(['Call Anna', 'Two']);
    expect(new Set(list.tasks.map((t) => t.key)).size).toBe(2);
  });

  it('throws for files that are no calendar, and calendars without tasks', () => {
    expect(() => parseVtodo('Title,List Name\nfoo,bar')).toThrow(NotICalendarError);
    expect(() =>
      parseVtodo(ics('BEGIN:VEVENT', 'UID:e', 'DTSTART:20261101T100000Z', 'END:VEVENT')),
    ).toThrow(NoTasksError);
  });
});

describe('importing a parsed .ics', () => {
  it('creates the tasks with deadlines, their reminders, repeat ends and subtasks', async () => {
    const offline = async () => {
      throw new Error('offline');
    };
    const e = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: { pull: offline, push: offline },
      userId: '00000000-0000-4000-8000-000000000001',
      masterKey: await generateKey(),
    });
    const lists = [
      parseVtodo(fixture('nextcloud-tasks.ics')),
      parseVtodo(fixture('thunderbird.ics'), 'Aufgaben.ics'),
    ];
    const counts = await importTickTick(e, lists, project(await e.storage.all()), new Set());
    expect(counts).toEqual({ lists: 2, tasks: 7 });
    const view = project(await e.storage.all());
    expect(view.lists.map((l) => l.name)).toEqual(['Haushalt', 'Aufgaben']);
    const all = [...view.tasks.values()];
    const byTitle = (t: string) => all.find((x) => x.title === t)!;
    const tax = byTitle('Steuererklärung abgeben');
    expect(tax.deadline).toEqual(local('2026-11-15T17:00:00Z'));
    expect(tax.deadlineReminders).toEqual([-1440]);
    expect(tax.reminders).toEqual([-30]);
    expect(byTitle('Belege sortieren').parent).toBe(tax.id);
    expect(byTitle('Elternabend').repeat).toMatchObject({ freq: 'monthly', left: 6 });
    expect(byTitle('Ölwechsel').repeat).toMatchObject({ freq: 'yearly', until: '2030-01-15' });
  });
});
