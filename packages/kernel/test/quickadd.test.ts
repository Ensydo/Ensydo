import { describe, expect, it } from 'vitest';
import {
  dateSpans,
  parseMarks,
  parseNoteMarks,
  parseQuickAdd,
  parseWhenText,
} from '@ensydo/kernel';

// Sunday, 11 October 2026, 10:00 local time
const now = new Date(2026, 9, 11, 10, 0);

describe('parseQuickAdd', () => {
  it('reads a day and a time', () => {
    expect(parseQuickAdd('dentist friday 3pm', now)).toEqual({
      title: 'dentist',
      text: 'dentist',
      when: { date: '2026-10-16', time: '15:00' },
      match: 'friday 3pm',
      repeat: null,
      evening: false,
      tags: [],
      priority: 0,
      listId: null,
      deadline: null,
    });
  });

  it('reads relative and absolute days without a time', () => {
    expect(parseQuickAdd('call mom tomorrow', now).when).toEqual({
      date: '2026-10-12',
      time: null,
    });
    expect(parseQuickAdd('taxes on 3 november', now).when).toEqual({
      date: '2026-11-03',
      time: null,
    });
    expect(parseQuickAdd('pay rent next monday', now).when?.date).toMatch(/^2026-10-(12|19)$/);
    expect(parseQuickAdd('standup at 9:30am', now).when).toEqual({
      date: '2026-10-12',
      time: '09:30',
    });
    expect(parseQuickAdd('call mom tomorrow', now).title).toBe('call mom');
  });

  it('reads nothing from an empty or blank title', () => {
    const empty = {
      title: '',
      text: '',
      when: null,
      match: null,
      repeat: null,
      tags: [],
      priority: 0,
      evening: false,
      listId: null,
      deadline: null,
    };
    expect(parseQuickAdd('', now)).toEqual(empty);
    expect(parseQuickAdd('   ', now)).toEqual(empty);
    expect(parseQuickAdd('', now, 'de')).toEqual(empty);
    expect(dateSpans('', now)).toEqual([]);
    expect(dateSpans('  ', now)).toEqual([]);
  });

  it('leaves plain titles alone', () => {
    expect(parseQuickAdd('buy 2 apples', now)).toEqual({
      title: 'buy 2 apples',
      text: 'buy 2 apples',
      when: null,
      match: null,
      repeat: null,
      tags: [],
      priority: 0,
      evening: false,
      listId: null,
      deadline: null,
    });
    expect(parseQuickAdd('  oat milk ', now)).toEqual({
      title: 'oat milk',
      text: 'oat milk',
      when: null,
      match: null,
      repeat: null,
      tags: [],
      priority: 0,
      evening: false,
      listId: null,
      deadline: null,
    });
    // Only a date: kept as the title rather than making an untitled task.
    expect(parseQuickAdd('tomorrow', now).when).toBeNull();
    expect(parseQuickAdd('call now', now)).toMatchObject({ title: 'call now', when: null });
    expect(parseQuickAdd('call right now', now).when).toBeNull();
  });

  it("doesn't read a month alone as a date", () => {
    expect(parseQuickAdd('read march', now).when).toBeNull();
    expect(parseQuickAdd('read march tomorrow', now)).toMatchObject({ title: 'read march' });
  });
});

describe('parseQuickAdd with repeats', () => {
  it('reads "after completion"', () => {
    expect(parseQuickAdd('filter every 3 days after completion', now)).toMatchObject({
      title: 'filter',
      repeat: { freq: 'daily', interval: 3, from: 'done' },
    });
    expect(parseQuickAdd('Filter alle 2 Wochen nach Erledigung', now)).toMatchObject({
      title: 'Filter',
      repeat: { freq: 'weekly', interval: 2, from: 'done' },
    });
  });

  it('reads a repeat rule and starts it today or on its first day', () => {
    expect(parseQuickAdd('stretch every day', now)).toEqual({
      title: 'stretch',
      text: 'stretch',
      when: { date: '2026-10-11', time: null },
      match: null,
      repeat: { freq: 'daily', interval: 1 },
      tags: [],
      priority: 0,
      evening: false,
      listId: null,
      deadline: null,
    });
    expect(parseQuickAdd('bins every monday and thursday', now)).toMatchObject({
      title: 'bins',
      when: { date: '2026-10-12', time: null },
      repeat: { freq: 'weekly', interval: 1, days: [1, 4] },
    });
    expect(parseQuickAdd('standup every weekday 9:30', now)).toMatchObject({
      title: 'standup',
      when: { date: '2026-10-12', time: '09:30' },
      repeat: { freq: 'weekly', days: [1, 2, 3, 4, 5] },
      tags: [],
      priority: 0,
    });
    expect(parseQuickAdd('rent monthly', now).repeat).toEqual({ freq: 'monthly', interval: 1 });
    expect(parseQuickAdd('backup every 2 weeks', now).repeat).toEqual({
      freq: 'weekly',
      interval: 2,
    });
    expect(parseQuickAdd('birthday yearly on 3 december', now)).toMatchObject({
      title: 'birthday',
      when: { date: '2026-12-03', time: null },
      repeat: { freq: 'yearly', interval: 1 },
      tags: [],
      priority: 0,
    });
  });

  // Wednesday 21 Oct 2026, noon: a time alone must not make it "tomorrow"
  const wed = new Date(2026, 9, 21, 12, 0);
  const when = (text: string, at: Date, locale: 'en' | 'de' = 'en') =>
    parseQuickAdd(text, at, locale).when;
  it('starts a weekday rule with a time on its first weekday', () => {
    expect(when('Weekly sync every monday 10am #work', wed)).toEqual({
      date: '2026-10-26',
      time: '10:00',
    });
    expect(when('standup every weekday 9am', wed)).toEqual({ date: '2026-10-22', time: '09:00' });
    // Today while its time is still ahead, else the next one
    expect(when('call every wednesday 1pm', wed)).toEqual({ date: '2026-10-21', time: '13:00' });
    expect(when('call every wednesday 11am', wed)).toEqual({ date: '2026-10-28', time: '11:00' });
    expect(when('gym every tues and thurs 8am', wed)).toEqual({
      date: '2026-10-22',
      time: '08:00',
    });
    // A day that's named wins over the rule's first day
    expect(when('call every monday tomorrow', wed)).toEqual({ date: '2026-10-22', time: null });
    // Rules without weekdays keep the time's own date
    expect(when('pills every day 10am', wed)).toEqual({ date: '2026-10-22', time: '10:00' });
  });

  it('reads short day names', () => {
    for (const [at, date] of [
      [new Date(2026, 9, 19, 12, 0), '2026-10-19'], // Monday
      [wed, '2026-10-21'],
      [new Date(2026, 9, 22, 12, 0), '2026-10-26'], // Thursday
      [new Date(2026, 9, 25, 12, 0), '2026-10-26'], // Sunday
    ] as const) {
      expect(parseQuickAdd('review every mon, wed', at)).toMatchObject({
        title: 'review',
        when: { date, time: null },
        repeat: { freq: 'weekly', interval: 1, days: [1, 3] },
      });
    }
    expect(parseQuickAdd('chores every sat', wed).repeat?.days).toEqual([6]);
    expect(parseQuickAdd('backup every month', wed).repeat).toEqual({
      freq: 'monthly',
      interval: 1,
    });
  });

  it('reads a monthly rule on the last day and starts it on this month end', () => {
    const last = { freq: 'monthly', interval: 1, day: 31, last: true };
    expect(parseQuickAdd('pay rent every last day of the month', wed)).toMatchObject({
      title: 'pay rent',
      when: { date: '2026-10-31', time: null },
      repeat: last,
    });
    expect(parseQuickAdd('invoices monthly on the last day', wed).repeat).toEqual(last);
    expect(parseQuickAdd('Miete zahlen jeden Monatsletzten', wed, 'de')).toMatchObject({
      title: 'Miete zahlen',
      when: { date: '2026-10-31' },
      repeat: last,
    });
    // On a month end once its time has passed: the next one.
    expect(when('report every month end 9am', new Date(2026, 9, 31, 12, 0))).toEqual({
      date: '2026-11-30',
      time: '09:00',
    });
  });

  it('starts a German weekday rule on its first weekday', () => {
    expect(when('Sport jeden Montag 10 Uhr', wed, 'de')).toEqual({
      date: '2026-10-26',
      time: '10:00',
    });
    expect(parseQuickAdd('Yoga jeden Mo, Mi 18 Uhr', wed, 'de')).toMatchObject({
      title: 'Yoga',
      when: { date: '2026-10-21', time: '18:00' },
      repeat: { days: [1, 3] },
    });
    expect(when('Standup jeden Werktag 9 Uhr', wed, 'de')).toEqual({
      date: '2026-10-22',
      time: '09:00',
    });
  });
});

describe('quick add in German', () => {
  const now = new Date(2026, 9, 12, 10, 0); // Monday 12 Oct 2026
  it('reads German dates and repeats', () => {
    expect(parseQuickAdd('Zahnarzt morgen 15 Uhr', now, 'de')).toMatchObject({
      title: 'Zahnarzt',
      when: { date: '2026-10-13', time: '15:00' },
    });
    expect(parseQuickAdd('Müll rausbringen jeden Montag und Donnerstag', now, 'de')).toMatchObject({
      title: 'Müll rausbringen',
      repeat: { freq: 'weekly', interval: 1, days: [1, 4] },
    });
    expect(parseQuickAdd('Blumen gießen alle 2 Wochen', now, 'de').repeat).toEqual({
      freq: 'weekly',
      interval: 2,
    });
    expect(parseQuickAdd('Steuer jährlich', now, 'de').repeat).toEqual({
      freq: 'yearly',
      interval: 1,
    });
  });
  it('still reads English', () => {
    expect(parseQuickAdd('dentist tomorrow 3pm', now, 'de').when).toEqual({
      date: '2026-10-13',
      time: '15:00',
    });
  });

  it('reads tags and a priority', () => {
    expect(parseQuickAdd('call bob #work #Calls !high tomorrow', now)).toEqual({
      title: 'call bob',
      text: 'call bob',
      when: { date: '2026-10-13', time: null },
      match: 'tomorrow',
      repeat: null,
      tags: ['work', 'Calls'],
      priority: 3,
      evening: false,
      listId: null,
      deadline: null,
    });
    expect(parseQuickAdd('Steuer !mittel #büro', now, 'de')).toMatchObject({
      title: 'Steuer',
      tags: ['büro'],
      priority: 2,
    });
    // Not tags: inside a word or a link; only marks keeps the text.
    expect(parseQuickAdd('issue a#b see x.com/#c', now).tags).toEqual([]);
    expect(parseQuickAdd('#idea', now)).toMatchObject({ title: '#idea', tags: [] });
    expect(parseQuickAdd('wow!high', now).priority).toBe(0);
    expect(parseQuickAdd('a #x #X', now).tags).toEqual(['x']);
  });
});

describe('dateSpans', () => {
  const now = new Date(2026, 9, 14, 10, 0); // a Wednesday
  const marked = (text: string, locale: 'en' | 'de' = 'en') =>
    dateSpans(text, now, locale).map(([a, b]) => text.slice(a, b));

  // Found by quickadd.property.test.ts (u6vvre0Z): the date's mark covered the list's, which the
  // field then didn't show.
  it('marks a list typed inside a date apart from it', () => {
    const lists = [{ id: 'l-shop', name: 'Shopping' }];
    for (const text of ['friday ~Shop 3pm call', 'call friday ~Shop 3pm']) {
      const spans = dateSpans(text, now, 'en', lists);
      expect(spans.map(([a, b]) => text.slice(a, b))).toEqual(['friday', '~Shop', '3pm']);
      expect(parseQuickAdd(text, now, 'en', lists)).toMatchObject({
        text: 'call',
        listId: 'l-shop',
        when: { date: '2026-10-16', time: '15:00' },
      });
    }
  });

  it('marks a repeat and its time as one', () => {
    expect(marked('call weekly noon')).toEqual(['weekly noon']);
  });

  it('takes a deadline out between two words with a space in its place', () => {
    expect(parseQuickAdd('call{fri}back', now)).toMatchObject({
      text: 'call back',
      deadline: { date: '2026-10-16' },
    });
    expect(parseQuickAdd('call #home{fri}x', now)).toMatchObject({
      text: 'call x',
      tags: ['home'],
    });
    for (const [typed, text] of [
      ['report{fri}.', 'report.'],
      ['Pay rent{fri}, then', 'Pay rent, then'],
      ['(call{fri})', '(call)'],
    ])
      expect(parseQuickAdd(typed!, now).text, typed).toBe(text);
  });

  it('marks the words that set the date, where they were typed', () => {
    expect(marked('Dentist friday 3pm')).toEqual(['friday 3pm']);
    expect(marked('Call mum tomorrow')).toEqual(['tomorrow']);
  });

  it('skips tags and priorities in front of the date', () => {
    expect(marked('#home !high Water plants tomorrow')).toEqual(['tomorrow']);
    expect(marked('Pay rent #bills on monday !high')).toEqual(['on monday']);
  });

  it('marks a repeat and a time apart', () => {
    expect(marked('Standup every weekday 9am')).toEqual(['every weekday', '9am']);
  });

  it('marks German dates', () => {
    expect(marked('Zahnarzt morgen 15 Uhr', 'de')).toEqual(['morgen 15 Uhr']);
  });

  it('marks nothing without a date, or when the date is all there is', () => {
    expect(marked('Buy milk')).toEqual([]);
    expect(marked('tomorrow')).toEqual([]);
  });
});

describe('parts of the day', () => {
  it('gives a date said with one its time', () => {
    expect(parseQuickAdd('call mom tomorrow morning', now)).toMatchObject({
      title: 'call mom',
      when: { date: '2026-10-12', time: '09:00' },
    });
    expect(parseQuickAdd('call friday evening', now).when).toEqual({
      date: '2026-10-16',
      time: '18:00',
    });
    expect(parseQuickAdd('call mom tonight', now)).toMatchObject({
      when: { date: '2026-10-11', time: null },
      evening: true,
    });
    expect(parseQuickAdd('x morgen früh', now, 'de')).toMatchObject({
      title: 'x',
      when: { date: '2026-10-12', time: '09:00' },
      match: 'morgen früh',
    });
    expect(parseQuickAdd('x heute abend', now, 'de')).toMatchObject({
      when: { date: '2026-10-11', time: null },
      evening: true,
    });
  });

  it('on its own: today, or tomorrow once it has passed', () => {
    expect(parseQuickAdd('call mom this evening', now)).toMatchObject({
      title: 'call mom',
      when: { date: '2026-10-11', time: null },
      evening: true,
    });
    // Still tonight when it's late.
    expect(parseQuickAdd('call mom tonight', new Date(2026, 9, 11, 22, 0)).when?.date).toBe(
      '2026-10-11',
    );
    expect(parseQuickAdd('run in the morning', now).when).toEqual({
      date: '2026-10-12',
      time: '09:00',
    });
    expect(parseQuickAdd('Wäsche abends', now, 'de').when).toEqual({
      date: '2026-10-11',
      time: '18:00',
    });
  });

  it('only tonight and this evening are This Evening', () => {
    expect(parseQuickAdd('call friday evening', now).evening).toBe(false);
    expect(parseQuickAdd('Wäsche abends', now, 'de').evening).toBe(false);
  });

  it("leaves a bare part of the day alone (it's often part of the title)", () => {
    expect(parseQuickAdd('morning pages', now).when).toBeNull();
  });
});

describe('~list', () => {
  const lists = [
    { id: 'w', name: 'Work' },
    { id: 's', name: 'Shopping list' },
    { id: 'h', name: 'Home' },
  ];
  const q = (text: string) => parseQuickAdd(text, now, 'en', lists);

  it('picks the list by its name, or the start of it', () => {
    expect(q('Report ~work tomorrow')).toMatchObject({
      title: 'Report',
      listId: 'w',
      when: { date: '2026-10-12' },
    });
    expect(q('Milk ~shopping list')).toMatchObject({ title: 'Milk', listId: 's' });
    expect(q('Milk ~shop #dairy')).toMatchObject({ title: 'Milk', listId: 's', tags: ['dairy'] });
  });

  it('keeps it as text when no list fits', () => {
    expect(q('Ask ~someone')).toMatchObject({ title: 'Ask ~someone', listId: null });
    expect(parseQuickAdd('Report ~work', now)).toMatchObject({ listId: null });
  });

  it('is marked in the field', () => {
    const text = 'Report ~work tomorrow';
    expect(dateSpans(text, now, 'en', lists).map(([a, b]) => text.slice(a, b))).toEqual([
      '~work',
      'tomorrow',
    ]);
  });
});

describe('the title the task gets', () => {
  it('loses the marks and the date words at its start or end', () => {
    const lists = [{ id: 'w', name: 'Work' }];
    expect(
      parseQuickAdd('Call mom tomorrow 3pm #family !high ~work', now, 'en', lists),
    ).toMatchObject({
      title: 'Call mom',
      text: 'Call mom',
      when: { date: '2026-10-12', time: '15:00' },
    });
    const text = (t: string, locale: 'en' | 'de' = 'en') => parseQuickAdd(t, now, locale).text;
    expect(text('Stretch every day')).toBe('Stretch');
    expect(text('Send invoice to Northwind yesterday')).toBe('Send invoice to Northwind');
    expect(text('Draft launch blog post in 3 days')).toBe('Draft launch blog post');
    expect(text('every monday call mom at 10am')).toBe('call mom');
    expect(text('On Friday call mom')).toBe('Call mom');
    // A letter whose capital is two letters stays as typed.
    expect(text(' ᾨ')).toBe('ᾨ');
    expect(text('On Friday ßa')).toBe('ßa');
    expect(text('On Friday über uns')).toBe('Über uns');
    expect(text('am Montag Müll raus', 'de')).toBe('Müll raus');
    expect(text('Zahnarzt morgen 15 Uhr', 'de')).toBe('Zahnarzt');
  });

  it('keeps date words in the middle: they are often part of a name', () => {
    const text = (t: string) => parseQuickAdd(t, now).text;
    expect(text('Black Friday deals')).toBe('Black Friday deals');
    expect(text('Write the Sunday newsletter')).toBe('Write the Sunday newsletter');
    expect(text('Call mom tomorrow about taxes')).toBe('Call mom tomorrow about taxes');
  });

  it('loses a little word a date at the end leaves behind', () => {
    expect(parseQuickAdd('Submit report by Friday', now).text).toBe('Submit report');
    expect(parseQuickAdd('Steuer bis Freitag', now, 'de').text).toBe('Steuer');
  });

  it('keeps what is typed when only date words would be left', () => {
    expect(parseQuickAdd('by Friday', now).text).toBe('by Friday');
  });
});

describe('words kept as text', () => {
  const lists = [{ id: 'w', name: 'Work' }];
  const marked = (text: string, ignore: string[]) =>
    dateSpans(text, now, 'en', lists, ignore).map(([a, b]) => text.slice(a, b));

  it('reads no date from them, in any case, and keeps the title whole', () => {
    expect(parseQuickAdd('Read Friday 3pm', now, 'en', [], ['friday 3pm'])).toMatchObject({
      title: 'Read Friday 3pm',
      text: 'Read Friday 3pm',
      when: null,
      match: null,
    });
    expect(marked('Read Friday 3pm', ['friday 3pm'])).toEqual([]);
  });

  it('still reads the other words', () => {
    expect(marked('Meet tomorrow every week', ['every week'])).toEqual(['tomorrow']);
    expect(parseQuickAdd('Meet tomorrow every week', now, 'en', [], ['every week'])).toMatchObject({
      title: 'Meet every week',
      repeat: null,
      when: { date: '2026-10-12', time: null },
    });
    expect(marked('Meet tomorrow every week', ['tomorrow'])).toEqual(['every week']);
    expect(
      parseQuickAdd('Meet tomorrow every week', now, 'en', [], ['tomorrow']).repeat,
    ).toMatchObject({ freq: 'weekly' });
  });

  it('only as whole words: an edited word is read again', () => {
    expect(marked('Call monday', ['mon'])).toEqual(['monday']);
    expect(marked('Call tomorrow', ['today'])).toEqual(['tomorrow']);
  });

  it('keeps ~list as text', () => {
    expect(marked('Report ~work tomorrow', ['~work'])).toEqual(['tomorrow']);
    expect(parseMarks('Report ~work', lists, ['~work'])).toMatchObject({
      rest: 'Report ~work',
      listId: null,
      deadline: null,
    });
  });
});

describe('{…} deadline', () => {
  it('reads a date in braces as the deadline and takes it out of the title', () => {
    const q = parseQuickAdd('Report {fri}', now);
    expect(q.deadline).toEqual({ date: '2026-10-16', time: null });
    expect(q.text).toBe('Report');
    expect(q.when).toBeNull();
    expect(parseQuickAdd('Report {tomorrow}', now).deadline).toEqual({
      date: '2026-10-12',
      time: null,
    });
    expect(parseQuickAdd('Report {next friday 5pm}', now).deadline?.time).toBe('17:00');
    expect(parseQuickAdd('Report {3 november}', now).deadline?.date).toBe('2026-11-03');
  });

  it('reads German dates', () => {
    expect(parseQuickAdd('Steuer {24.12.}', now, 'de').deadline).toEqual({
      date: '2026-12-24',
      time: null,
    });
    expect(parseQuickAdd('Steuer {Freitag}', now, 'de').deadline?.date).toBe('2026-10-16');
    expect(parseQuickAdd('Steuer {morgen}', now, 'de').deadline?.date).toBe('2026-10-12');
    // Past this year: next year's. Also in English, inside braces.
    expect(parseQuickAdd('Steuer {1.3.}', now).deadline?.date).toBe('2027-03-01');
    expect(parseQuickAdd('Steuer {31.2.}', now).deadline).toBeNull();
    // As a start date in every language, and not in version numbers
    expect(parseQuickAdd('Steuer 24.12.', now, 'de').when?.date).toBe('2026-12-24');
    expect(parseQuickAdd('Steuer 24.12.', now).when?.date).toBe('2026-12-24');
    expect(parseQuickAdd('Release 1.2.', now).when).toBeNull();
    expect(parseQuickAdd('Release v1.2.3', now, 'de').when).toBeNull();
  });

  it('goes with a start date, a repeat and the other marks', () => {
    const q = parseQuickAdd('Draft tomorrow {fri} #work !high', now);
    expect(q.when).toEqual({ date: '2026-10-12', time: null });
    expect(q.deadline).toEqual({ date: '2026-10-16', time: null });
    expect(q.text).toBe('Draft');
    expect(q.tags).toEqual(['work']);
    expect(q.priority).toBe(3);
  });

  it("keeps braces as text when they don't hold just a date", () => {
    for (const t of ['Fix {bug}', 'Fix {}', 'Pay {fri rent}', 'Set {"a": 1}']) {
      expect(parseQuickAdd(t, now).deadline).toBeNull();
      expect(parseQuickAdd(t, now).text).toBe(t);
    }
  });

  it('takes the first that holds a date', () => {
    const q = parseQuickAdd('A {x} {mon} {fri}', now);
    expect(q.deadline?.date).toBe('2026-10-12');
    expect(q.text).toBe('A {x} {fri}');
  });

  it('is marked as a deadline in the field, also with only a picked date (parseMarks)', () => {
    expect(dateSpans('Draft tomorrow {fri}', now)).toEqual([
      [6, 14],
      [15, 20, 'deadline'],
    ]);
    expect(parseMarks('Draft {fri}', [], [], now).deadlineSpan).toEqual([6, 11, 'deadline']);
  });

  it('stays text once kept as text', () => {
    const q = parseQuickAdd('Report {fri}', now, 'en', [], ['{fri}']);
    expect(q.deadline).toBeNull();
    expect(q.when).toBeNull();
    expect(q.text).toBe('Report {fri}');
  });

  it('only braces: the text stays as typed', () => {
    expect(parseQuickAdd('{fri}', now).deadline).toBeNull();
  });
});

describe('an hour without am/pm', () => {
  // Monday 2 Nov 2026
  const at = (h: number) => new Date(2026, 10, 2, h, 0);
  const when = (text: string, h: number, locale: 'en' | 'de' = 'en') =>
    parseQuickAdd(text, at(h), locale).when;

  it('is whichever of the morning and the afternoon comes next', () => {
    expect(when('call mom at 5', 10)).toEqual({ date: '2026-11-02', time: '17:00' });
    expect(when('meet at 5:30', 10)).toEqual({ date: '2026-11-02', time: '17:30' });
    expect(when('Mama anrufen um 5 Uhr', 10, 'de')).toEqual({ date: '2026-11-02', time: '17:00' });
    expect(when('Mama anrufen um 5', 10, 'de')).toEqual({ date: '2026-11-02', time: '17:00' });
    // The morning while it's still ahead, then the afternoon, then tomorrow morning
    expect(when('call at 11', 10)).toEqual({ date: '2026-11-02', time: '11:00' });
    expect(when('call at 11', 12)).toEqual({ date: '2026-11-02', time: '23:00' });
    expect(when('call at 9', 10)).toEqual({ date: '2026-11-02', time: '21:00' });
    expect(when('call at 5', 23)).toEqual({ date: '2026-11-03', time: '05:00' });
    expect(when('Mama anrufen um 5', 23, 'de')).toEqual({ date: '2026-11-03', time: '05:00' });
    expect(when('call mom today at 5', 10)).toEqual({ date: '2026-11-02', time: '17:00' });
  });

  it('keeps am/pm, a 24-hour time and a leading zero as written', () => {
    expect(when('call at 5am', 10)).toEqual({ date: '2026-11-03', time: '05:00' });
    expect(when('call at 17', 10)).toEqual({ date: '2026-11-02', time: '17:00' });
    expect(when('call at 05:00', 10)).toEqual({ date: '2026-11-03', time: '05:00' });
    expect(when('Bäcker um 07 Uhr', 10, 'de')).toEqual({ date: '2026-11-03', time: '07:00' });
  });

  it('keeps it as written on a day that is named', () => {
    expect(when('call tomorrow at 5', 10)).toEqual({ date: '2026-11-03', time: '05:00' });
    expect(when('Mama morgen um 5 anrufen', 10, 'de')).toEqual({
      date: '2026-11-03',
      time: '05:00',
    });
  });

  it('in a repeat: from now on a rule without days, as written on a rule with them', () => {
    expect(parseQuickAdd('call mom at 5 every day', at(10))).toMatchObject({
      title: 'call mom',
      when: { date: '2026-11-02', time: '17:00' },
      repeat: { freq: 'daily', interval: 1 },
    });
    expect(when('gym every wednesday at 9', 10)).toEqual({ date: '2026-11-04', time: '09:00' });
    expect(when('Sport jeden Mittwoch um 9', 10, 'de')).toEqual({
      date: '2026-11-04',
      time: '09:00',
    });
  });
});

describe('a short day name as the first word', () => {
  const mon = new Date(2026, 10, 2, 10, 0);
  const q = (text: string, locale: 'en' | 'de' = 'en') => parseQuickAdd(text, mon, locale);

  it('is text when more words follow', () => {
    for (const text of ['Do the dishes', 'So ein Mist reparieren', 'Fr. Müller anrufen', 'Mi casa'])
      expect(q(text, 'de')).toMatchObject({ text, when: null });
    for (const text of ['Sat prep', 'Sun cream kaufen', 'Mon standup notes'])
      expect(q(text)).toMatchObject({ text, when: null });
    expect(q('#home Do the dishes', 'de')).toMatchObject({ text: 'Do the dishes', when: null });
    expect(dateSpans('Do the dishes', mon, 'de')).toEqual([]);
  });

  it('is still the day elsewhere, with more date words, or alone in braces', () => {
    expect(q('Zahnarzt Do', 'de')).toMatchObject({
      text: 'Zahnarzt',
      when: { date: '2026-11-05' },
    });
    expect(q('Do 15 Uhr Zahnarzt', 'de')).toMatchObject({
      text: 'Zahnarzt',
      when: { date: '2026-11-05', time: '15:00' },
    });
    expect(q('prep sat')).toMatchObject({ text: 'prep', when: { date: '2026-11-07' } });
    expect(q('Do the dishes tomorrow', 'de')).toMatchObject({
      text: 'Do the dishes',
      when: { date: '2026-11-03' },
    });
    expect(q('Steuer {Do}', 'de')).toMatchObject({
      text: 'Steuer',
      deadline: { date: '2026-11-05' },
    });
    expect(q('Friday call mom')).toMatchObject({ text: 'Call mom', when: { date: '2026-11-06' } });
  });
});

describe('a repeat phrase read only in part', () => {
  const mon = new Date(2026, 10, 2, 10, 0);
  const q = (text: string, locale: 'en' | 'de' = 'en') => parseQuickAdd(text, mon, locale);

  it('stays text: no rule, no date', () => {
    for (const [text, locale] of [
      ['report every 2 weeks on mon and fri', 'en'],
      ['clean every weekend', 'en'],
      ['water plants each monday', 'en'],
      ['Bericht alle 2 Wochen am Montag und Freitag', 'de'],
    ] as const) {
      expect(q(text, locale)).toMatchObject({ text, when: null, repeat: null });
      expect(dateSpans(text, mon, locale)).toEqual([]);
    }
  });

  it('leaves the other dates and whole rules alone', () => {
    expect(q('tomorrow report every 2 weeks on mon and fri')).toMatchObject({
      text: 'report every 2 weeks on mon and fri',
      when: { date: '2026-11-03', time: null },
      repeat: null,
    });
    expect(q('meeting every 2 weeks on monday')).toMatchObject({
      text: 'meeting',
      when: { date: '2026-11-02' },
      repeat: { freq: 'weekly', interval: 2 },
    });
    expect(q('stretch every day and do yoga')).toMatchObject({
      repeat: { freq: 'daily', interval: 1 },
    });
    expect(q('Sport jeden Montag und Donnerstag', 'de').repeat).toMatchObject({ days: [1, 4] });
    expect(q('call every client tomorrow')).toMatchObject({ when: { date: '2026-11-03' } });
    expect(q('Alle morgen anrufen', 'de')).toMatchObject({ when: { date: '2026-11-03' } });
  });
});

describe('tonight and the evening', () => {
  const at = (h: number) => new Date(2026, 10, 2, h, 0); // Monday 2 Nov 2026
  it('keeps a time written next to tonight', () => {
    for (const [text, locale] of [
      ['tonight 8pm movie', 'en'],
      ['movie tonight at 8', 'en'],
      ['Film heute Abend 20 Uhr', 'de'],
      ['Film heute Abend um 8', 'de'],
    ] as const) {
      expect(parseQuickAdd(text, at(10), locale)).toMatchObject({
        when: { date: '2026-11-02', time: '20:00' },
        evening: true,
      });
    }
  });

  it('reads "in the evening" as this evening until it is late', () => {
    for (const [text, locale] of [
      ['call mom in the evening', 'en'],
      ['Mama abends anrufen', 'de'],
    ] as const) {
      expect(parseQuickAdd(text, at(17), locale)).toMatchObject({
        when: { date: '2026-11-02', time: '18:00' },
        evening: false,
      });
      expect(parseQuickAdd(text, at(19), locale)).toMatchObject({
        when: { date: '2026-11-02', time: null },
        evening: true,
      });
      expect(parseQuickAdd(text, at(22), locale)).toMatchObject({
        when: { date: '2026-11-03', time: '18:00' },
        evening: false,
      });
    }
  });
});

describe("a note's title (parseNoteMarks)", () => {
  const lists = [{ id: 'r', name: 'Recipes' }];
  it('takes out only #tags and ~list: dates, !priority and {deadline} stay words', () => {
    expect(parseNoteMarks('Ideas for tomorrow !high {fri} #home ~recipes', lists)).toEqual({
      rest: 'Ideas for tomorrow !high {fri}  ',
      tags: ['home'],
      listId: 'r',
    });
    // The same title as a task's loses them.
    expect(parseMarks('Ideas for tomorrow !high {fri}', lists).rest.trim()).toBe(
      'Ideas for tomorrow',
    );
    expect(parseNoteMarks('Meeting at 3pm next monday')).toEqual({
      rest: 'Meeting at 3pm next monday',
      tags: [],
      listId: null,
    });
  });
});

describe('parseWhenText', () => {
  const now = new Date(2026, 9, 14, 10, 0); // a Wednesday

  it('reads text that is all date', () => {
    expect(parseWhenText('fri 3pm', now)).toEqual({
      when: { date: '2026-10-16', time: '15:00' },
      repeat: null,
      deadline: null,
      evening: false,
    });
  });

  // Found by quickadd.property.test.ts (u6vvre0Z): marks were taken out and the rest read.
  it('reads nothing from text with marks or without a date', () => {
    for (const text of ['#home', '!high', 'fri #home', 'fri !high', 'please', '   '])
      expect(parseWhenText(text, now), text).toBeNull();
  });
});
