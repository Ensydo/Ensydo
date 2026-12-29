import { describe, expect, it } from 'vitest';
import {
  changed,
  editsBack,
  noteEdit,
  routineChanges,
  same,
  tintChange,
  type MenuEdits,
} from './form-changes';
import type { HabitChanges } from './habits';

describe('what a form changed since it opened', () => {
  it('compares values, not key order or fields left out', () => {
    expect(same({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 })).toBe(true);
    expect(same({ a: 1, b: undefined }, { a: 1 })).toBe(true);
    expect(same([1, 2], [2, 1])).toBe(false);
    expect(same([], {})).toBe(false);
    expect(same(null, {})).toBe(false);
  });

  it('is the fields that differ from the opening, cleared ones too', () => {
    type Form = { name: string; icon: string | null; tags: string[] };
    const was: Form = { name: 'Home', icon: 'house', tags: ['a'] };
    expect(changed<Form>({ ...was, tags: ['a'] }, was)).toEqual({});
    expect(changed<Form>({ ...was, icon: null }, was)).toEqual({ icon: null });
  });
});

describe("a list's tint", () => {
  const red = { color: 'red', marked: true };
  const list = { color: 'red', tint: 'red' };
  it("isn't written when neither the colour nor the mark was changed", () => {
    expect(tintChange(red, red, { color: 'blue', tint: null })).toBeUndefined();
  });
  it('follows a new colour only where the list is marked now', () => {
    expect(tintChange({ ...red, color: 'green' }, red, list)).toBe('green');
    expect(tintChange({ ...red, color: 'green' }, red, { color: 'red', tint: null })).toBeNull();
  });
  it('marked, it takes the colour the list has now', () => {
    const off = { ...red, marked: false };
    expect(tintChange(red, off, { color: 'blue', tint: null })).toBe('blue');
    expect(tintChange(off, red, { color: 'blue', tint: 'blue' })).toBeNull();
  });
  it("keeps an older list's own tint until its colour changes", () => {
    const own = { color: 'red', tint: 'pink' };
    expect(tintChange({ color: null, marked: true }, red, own)).toBe('pink');
    expect(tintChange({ color: 'green', marked: true }, red, own)).toBe('green');
  });
});

describe('what the routine editor changed', () => {
  const was: HabitChanges = {
    name: 'Bins',
    description: '',
    icon: null,
    color: null,
    kind: 'chore',
    often: { type: 'every', n: 1, unit: 'week', from: 'done' },
    amount: null,
    reminders: [],
    category: null,
  };
  it('is what differs, nested values by what they hold', () => {
    const often = { from: 'done', unit: 'week', n: 1, type: 'every' } as const;
    expect(routineChanges({ ...was, often }, was)).toEqual({});
    expect(routineChanges({ ...was, reminders: ['08:00'] }, was)).toEqual({ reminders: ['08:00'] });
  });
  it('clears Who once it is no chore', () => {
    expect(routineChanges({ ...was, kind: 'build', who: null }, { ...was, who: null })).toEqual({
      kind: 'build',
      who: null,
    });
  });
});

describe("a menu's Cancel", () => {
  type Dates = { start: string | null; reminders: number[]; deadline: string | null };
  const opened: Dates = { start: 'mon', reminders: [], deadline: null };
  const menu = () => {
    const edits: MenuEdits<Dates> = { set: {}, back: {} };
    let now = opened;
    return {
      /** Its own change, and what that brings along */
      pick(sent: Partial<Dates>, along: Partial<Dates> = {}) {
        const before = now;
        now = { ...now, ...sent, ...along };
        noteEdit(edits, sent, before, now);
      },
      elsewhere: (c: Partial<Dates>) => (now = { ...now, ...c }),
      back: () => editsBack(edits, now),
    };
  };
  it('puts back what it set, and what that brought along', () => {
    const m = menu();
    m.pick({ start: 'tue' }, { reminders: [0] });
    m.pick({ start: 'wed' });
    expect(m.back()).toEqual({ start: 'mon', reminders: [] });
  });
  it("leaves fields it didn't set, and those set elsewhere since", () => {
    const m = menu();
    m.pick({ start: 'tue', reminders: [5] });
    m.elsewhere({ deadline: 'fri', start: 'sun' });
    expect(m.back()).toEqual({ reminders: [] });
  });
  it('goes back to what was set elsewhere before its own last change', () => {
    const m = menu();
    m.pick({ start: 'tue' });
    m.elsewhere({ start: 'sun' });
    m.pick({ start: 'wed' });
    expect(m.back()).toEqual({ start: 'sun' });
  });
  it('has nothing to put back where nothing is changed', () => {
    const m = menu();
    m.pick({ start: 'mon' });
    expect(m.back()).toEqual({});
    m.elsewhere({ deadline: 'fri' });
    expect(m.back()).toEqual({});
  });
});
