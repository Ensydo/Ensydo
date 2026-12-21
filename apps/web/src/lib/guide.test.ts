import { parseQuickAdd } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import de from '../../messages/de.json';
import en from '../../messages/en.json';
import { parseMarks } from './quickadd';
import {
  aboutTask,
  BEATS,
  beatNumber,
  CALENDAR_TIMED,
  kept,
  LISTS_INBOX,
  offerDue,
  oftenFor,
  routineLike,
  step,
  type GuideState,
  type OfferFacts,
  type OfferTask,
} from './guide';
import { typedKind } from './guide-typed';

const at = (beat: GuideState['beat'], taskId: string | null = 't1'): GuideState => ({
  beat,
  taskId,
});

describe('minute 1', () => {
  it('goes add → open → date → ⋯ → finish → Routines → Calendar → over', () => {
    let s: GuideState | null = at('add', null);
    s = step(s, { type: 'added', id: 't1' });
    expect(s).toEqual(at('open'));
    s = step(s!, { type: 'opened', id: 't1' });
    expect(s).toEqual(at('when'));
    s = step(s!, { type: 'ok' });
    expect(s).toEqual(at('more'));
    s = step(s!, { type: 'ok' });
    expect(s).toEqual(at('finish'));
    s = step(s!, { type: 'completed', id: 't1' });
    expect(s).toEqual(at('routines'));
    s = step(s!, { type: 'ok' });
    expect(s).toEqual(at('calendar'));
    expect(step(s!, { type: 'ok' })).toBeNull();
  });

  it('waits for what each beat asks, and ignores other tasks', () => {
    expect(step(at('add', null), { type: 'ok' })).toEqual(at('add', null));
    expect(step(at('open'), { type: 'opened', id: 'other' })).toEqual(at('open'));
    expect(step(at('finish'), { type: 'closed' })).toEqual(at('finish'));
    expect(step(at('finish'), { type: 'completed', id: 'other' })).toEqual(at('finish'));
    expect(step(at('routines'), { type: 'closed' })).toEqual(at('routines'));
  });

  it('closing the task before the date bubble showed keeps it waiting', () => {
    expect(step(at('when'), { type: 'closed' })).toEqual(at('when'));
    expect(step(at('when'), { type: 'closed', saw: false })).toEqual(at('when'));
    // Opened again: still When (it comes back at the open card).
    expect(step(at('when'), { type: 'opened', id: 't1' })).toEqual(at('when'));
  });

  it('the ⋯ beat needs the open task: closing it after the date bubble, or at ⋯, goes to finish', () => {
    expect(step(at('when'), { type: 'closed', saw: true })).toEqual(at('finish'));
    expect(step(at('more'), { type: 'closed' })).toEqual(at('finish'));
  });

  it('"Not yet" at finish goes on to Routines', () => {
    expect(step(at('finish'), { type: 'ok' })).toEqual(at('routines'));
  });

  it('their task ticked off at any task beat goes on to Routines', () => {
    for (const b of ['open', 'when', 'more', 'finish'] as const)
      expect(step(at(b), { type: 'completed', id: 't1' })).toEqual(at('routines'));
    expect(step(at('add', null), { type: 'completed', id: 't1' })).toEqual(at('add', null));
    expect(step(at('calendar'), { type: 'completed', id: 't1' })).toEqual(at('calendar'));
  });

  it('a tap on Routines or Calendar themselves ends it (they went to look)', () => {
    expect(step(at('routines'), { type: 'went' })).toBeNull();
    expect(step(at('calendar'), { type: 'went' })).toBeNull();
    expect(step(at('finish'), { type: 'went' })).toEqual(at('finish'));
  });

  it('a new first task after a trashed one forgets the trashed one', () => {
    const s = step({ beat: 'add', taskId: null, lost: 't0' }, { type: 'added', id: 't1' });
    expect(s).toEqual({ beat: 'open', taskId: 't1', lost: undefined });
  });

  it('keeps a restart marked through the beats', () => {
    const s = step({ beat: 'add', taskId: null, again: true }, { type: 'added', id: 't1' });
    expect(s).toEqual({ beat: 'open', taskId: 't1', again: true });
  });

  it('a Got it for a beat that has passed changes nothing', () => {
    expect(step(at('finish'), { type: 'ok', beat: 'more' })).toEqual(at('finish'));
    expect(step(at('more'), { type: 'ok', beat: 'more' })).toEqual(at('finish'));
  });

  it('Skip ends it from any beat', () => {
    for (const b of BEATS) expect(step(at(b), { type: 'skip' })).toBeNull();
  });

  it('only the task beats are about their task', () => {
    expect(BEATS.filter(aboutTask)).toEqual(['open', 'when', 'more', 'finish']);
  });

  it('a kept state from an older version (round 5\'s "where") is dropped, a current one kept', () => {
    expect(kept({ beat: 'where', taskId: 't1' })).toBeNull();
    expect(kept(null)).toBeNull();
    expect(kept({ beat: 'more', taskId: 't1' })).toEqual(at('more'));
  });

  it('numbers the beats 1 to 7', () => {
    expect(beatNumber('add')).toBe(1);
    expect(beatNumber('calendar')).toBe(7);
  });
});

describe('the empty Inbox examples', () => {
  // Each one shows something that's read from the title: a date with a time, a repeat, a tag.
  const now = new Date(2026, 10, 25, 9, 0);
  for (const [locale, msgs] of [
    ['en', en],
    ['de', de],
  ] as const) {
    it(`are read as meant (${locale})`, () => {
      const first = parseQuickAdd(msgs.guide_example_1, now, locale);
      expect(first.when?.time).toBe('17:00');
      expect(parseQuickAdd(msgs.guide_example_2, now, locale).repeat).toMatchObject({
        freq: 'weekly',
        days: [0],
      });
      expect(parseMarks(msgs.guide_example_3).tags.length).toBe(1);
    });
  }
});

describe('what the first title says', () => {
  const now = new Date(2026, 10, 25, 9, 0);
  const read = (t: string, locale: 'en' | 'de' = 'en') => typedKind(parseQuickAdd(t, now, locale));

  it('nothing typed, no date, a date, a repeat', () => {
    expect(typedKind(null)).toBe('empty');
    expect(read('  ')).toBe('empty');
    expect(read('Pay rent')).toBe('undated');
    expect(read('Pay rent tomorrow')).toBe('dated');
    expect(read('Pay rent tonight')).toBe('dated');
    // A deadline is a date too: no "+ tomorrow" offered for it.
    expect(read('Pay rent {fri}')).toBe('dated');
    expect(read('Stretch every day')).toBe('repeats');
  });

  // The words offered under an undated title must give it a date (or a repeat) in each language.
  for (const [locale, msgs] of [
    ['en', en],
    ['de', de],
  ] as const) {
    it(`the date words to add are read as a date (${locale})`, () => {
      const title = locale === 'en' ? 'Pay rent' : 'Miete zahlen';
      expect(read(`${title} ${msgs.guide_try_1}`, locale)).toBe('dated');
      expect(read(`${title} ${msgs.guide_try_2}`, locale)).toBe('dated');
      expect(parseQuickAdd(`${title} ${msgs.guide_try_2}`, now, locale).when?.time).toBe('17:00');
      expect(read(`${title} ${msgs.guide_try_3}`, locale)).toBe('repeats');
    });
  }
});

describe('week 1 offers', () => {
  const task = (id: string, o: Partial<OfferTask> = {}): OfferTask => ({
    id,
    listId: 'inbox',
    done: false,
    timed: false,
    repeat: null,
    ...o,
  });
  const facts = (o: Partial<OfferFacts> = {}): OfferFacts => ({
    tasks: [],
    inboxId: 'inbox',
    ownLists: 0,
    shown: null,
    tourLists: new Set(),
    ...o,
  });
  const never = () => false;

  it('offers Calendar at the third open timed task, not counting the Tour', () => {
    const timed = (n: number, listId = 'inbox') =>
      Array.from({ length: n }, (_, i) => task(`${listId}${i}`, { timed: true, listId }));
    expect(offerDue(facts({ tasks: timed(CALENDAR_TIMED - 1) }), never)).toBeNull();
    expect(offerDue(facts({ tasks: timed(CALENDAR_TIMED) }), never)).toEqual({ id: 'calendar' });
    expect(
      offerDue(
        facts({ tasks: timed(CALENDAR_TIMED, 'tour'), tourLists: new Set(['tour']) }),
        never,
      ),
    ).toBeNull();
  });

  it('offers a routine for a daily task, naming it', () => {
    const daily = task('d', { repeat: { freq: 'daily', interval: 1 } });
    expect(offerDue(facts({ tasks: [daily] }), never)).toEqual({ id: 'routine', taskId: 'd' });
  });

  it('offers a board for a list of their own with two sections, shown as a list', () => {
    const shown = { id: 'l', sections: 2, board: false, own: true };
    expect(offerDue(facts({ shown }), never)).toEqual({ id: 'board' });
    expect(offerDue(facts({ shown: { ...shown, board: true } }), never)).toBeNull();
    expect(offerDue(facts({ shown: { ...shown, sections: 1 } }), never)).toBeNull();
    expect(offerDue(facts({ shown: { ...shown, own: false } }), never)).toBeNull();
  });

  it('offers lists for a full Inbox, only without lists of their own', () => {
    const tasks = Array.from({ length: LISTS_INBOX }, (_, i) => task(`i${i}`));
    expect(offerDue(facts({ tasks }), never)).toEqual({ id: 'lists' });
    expect(offerDue(facts({ tasks, ownLists: 1 }), never)).toBeNull();
  });

  it('makes each offer once', () => {
    const daily = task('d', { repeat: { freq: 'daily', interval: 1 } });
    expect(offerDue(facts({ tasks: [daily] }), (id) => id === 'routine')).toBeNull();
  });

  it('counts daily and three-or-more days a week as routine-like, not weekly chores', () => {
    expect(routineLike({ freq: 'daily', interval: 1 })).toBe(true);
    expect(routineLike({ freq: 'daily', interval: 2 })).toBe(false);
    expect(routineLike({ freq: 'weekly', interval: 1, days: [1, 3, 5] })).toBe(true);
    expect(routineLike({ freq: 'weekly', interval: 1, days: [0] })).toBe(false);
    expect(routineLike({ freq: 'monthly', interval: 1 })).toBe(false);
    expect(routineLike(null)).toBe(false);
  });

  it('turns the repeat into how often the routine is', () => {
    expect(oftenFor({ freq: 'daily', interval: 1 })).toEqual({
      type: 'times',
      per: 'day',
      count: 1,
    });
    expect(oftenFor({ freq: 'weekly', interval: 1, days: [5, 1, 3] })).toEqual({
      type: 'times',
      per: 'day',
      count: 1,
      days: [1, 3, 5],
    });
  });
});
