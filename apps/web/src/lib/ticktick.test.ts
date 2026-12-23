import { describe, expect, it } from 'vitest';
import { parseCsv, parseRepeat, parseTickTick, parseTriggers } from './ticktick';

const backup = [
  '"Date: 2026-10-14+0000"',
  '"Version: 7.1"',
  '"Status: ',
  '0 Normal',
  '1 Completed',
  '2 Archived"',
  '"Folder Name","List Name","Title","Kind","Tags","Content","Is Check list","Start Date","Due Date","Reminder","Repeat","Priority","Status","Created Time","Completed Time","Order","Timezone","Is All Day","Is Floating","Column Name","Column Order","View Mode","taskId","parentId"',
  '"Home","Groceries","Milk","TEXT","shop, weekly","Oat, please","N","","2026-10-20T07:30:00+0000","TRIGGER:-PT30M","","5","0","2026-10-01T10:00:00+0000","","-100","Europe/Berlin","false","false","To buy","1","kanban","t1",""',
  '"Home","Groceries","Bread","TEXT","","","N","","2026-10-20T22:00:00+0000","TRIGGER:P0DT9H0M0S","RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH","1","2","2026-10-01T10:00:00+0000","2026-10-02T08:00:00+0000","200","Europe/Berlin","true","false","Bought","2","kanban","t2",""',
  '"","Work","Party","CHECKLIST","","Bring:\n▫cake\n▪plates","Y","","","","","0","0","","","5","UTC","false","false","","","list","t3",""',
  '"","Work","Ask about ""snacks""","TEXT","","","N","","","","","3","0","","","6","UTC","false","false","","","list","t4","t3"',
].join('\n');

describe('TickTick import', () => {
  it('reads CSV with quotes, commas and line breaks', () => {
    expect(parseCsv('a,"b, c","d ""e""\nf"\r\n1,2,3')).toEqual([
      ['a', 'b, c', 'd "e"\nf'],
      ['1', '2', '3'],
    ]);
  });

  it('reads reminders and repeats', () => {
    expect(parseTriggers('TRIGGER:-PT30M,TRIGGER:PT0S')).toEqual([-30, 0]);
    expect(parseTriggers('TRIGGER:P0DT9H0M0S')).toEqual([540]);
    expect(parseTriggers('TRIGGER:-P1DT15H0M0S')).toEqual([-2340]);
    expect(parseRepeat('RRULE:FREQ=DAILY;INTERVAL=3')).toEqual({ freq: 'daily', interval: 3 });
    expect(parseRepeat('FREQ=WEEKLY;BYDAY=SU,SA')).toEqual({
      freq: 'weekly',
      interval: 1,
      days: [0, 6],
    });
    expect(parseRepeat('RRULE:FREQ=MONTHLY;INTERVAL=1;BYMONTHDAY=-1')).toEqual({
      freq: 'monthly',
      interval: 1,
      day: 31,
      last: true,
    });
    expect(parseRepeat('RRULE:FREQ=HOURLY')).toBeNull();
    // Another device refuses a task whose repeat isn't in whole steps.
    expect(parseRepeat('FREQ=DAILY;INTERVAL=1.5')).toEqual({ freq: 'daily', interval: 1 });
    expect(parseRepeat('FREQ=DAILY;INTERVAL=0.5')).toEqual({ freq: 'daily', interval: 1 });
  });

  it('reads lists, folders, sections, tasks and subtasks from a backup', () => {
    const lists = parseTickTick(backup);
    expect(lists.map((l) => [l.folder, l.name, l.sections])).toEqual([
      ['Home', 'Groceries', ['To buy', 'Bought']],
      [null, 'Work', []],
    ]);
    const [milk, bread] = lists[0]!.tasks;
    expect(milk).toMatchObject({
      title: 'Milk',
      body: 'Oat, please',
      tags: ['shop', 'weekly'],
      priority: 3,
      // 7:30 UTC is 9:30 in Berlin.
      start: { date: '2026-10-20', time: '09:30' },
      reminders: [-30],
      completedAt: null,
      section: 'To buy',
      order: -100,
    });
    expect(bread).toMatchObject({
      priority: 1,
      // All day: midnight in Berlin, the day after in UTC terms.
      start: { date: '2026-10-21', time: null },
      reminders: [540],
      repeat: { freq: 'weekly', interval: 2, days: [1, 4] },
      completedAt: '2026-10-02T08:00:00.000Z',
    });
    const [party, ask] = lists[1]!.tasks;
    expect(party).toMatchObject({
      body: 'Bring:',
      checklist: [
        { text: 'cake', done: false },
        { text: 'plates', done: true },
      ],
    });
    expect(ask).toMatchObject({ title: 'Ask about "snacks"', parentKey: 't3', priority: 2 });
  });

  it('reads notes and pinned tasks', () => {
    const lists = parseTickTick(
      [
        '"Folder Name","List Name","Title","Kind","Content","Due Date","Priority","Status","Order","Timezone","Pinned","taskId"',
        '"","Ideas","Trip","NOTE","Rome or Lisbon?","2026-10-20T07:30:00+0000","5","2","1","UTC","2026-10-03T10:00:00+0000","n1"',
        '"","Ideas","Call","TEXT","","","0","0","2","UTC","Y","n2"',
        '"","Ideas","Later","TEXT","","","0","0","3","UTC","1696327200000","n3"',
        '"","Ideas","Plain","TEXT","","","0","0","4","UTC","N","n4"',
      ].join('\n'),
    );
    const [trip, call, later, plain] = lists[0]!.tasks;
    // A note has no date, priority or completion here.
    expect(trip).toMatchObject({
      kind: 'note',
      body: 'Rome or Lisbon?',
      start: null,
      priority: 0,
      completedAt: null,
      pinnedAt: '2026-10-03T10:00:00.000Z',
    });
    expect(call).toMatchObject({ kind: 'task' });
    expect(call!.pinnedAt).not.toBeNull();
    expect(later!.pinnedAt).toBe('2023-10-03T10:00:00.000Z');
    expect(plain!.pinnedAt).toBeNull();
    // Without a pin column nothing is pinned.
    expect(parseTickTick(backup).flatMap((l) => l.tasks.map((t) => t.pinnedAt))).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });

  it('reads which lists are archived, if the backup says', () => {
    const lists = parseTickTick(
      [
        '"Folder Name","List Name","Title","Status","List Archived","taskId"',
        '"Travel","Rome 2019","Book hotel","2","Y","a1"',
        '"Travel","Lisbon","Pack","0","N","a2"',
        '"","Old","Thing","0","2024-01-05T10:00:00+0000","a3"',
      ].join('\n'),
    );
    expect(lists.map((l) => [l.folder, l.name, l.archived])).toEqual([
      ['Travel', 'Rome 2019', true],
      ['Travel', 'Lisbon', false],
      [null, 'Old', true],
    ]);
    // Status 2 is a task's ("Archived" in the legend), not its list's.
    expect(parseTickTick(backup).map((l) => l.archived)).toEqual([false, false]);
  });

  it('refuses what is not a TickTick backup', () => {
    expect(() => parseTickTick('a,b\n1,2')).toThrow('Not a TickTick backup');
  });
});
