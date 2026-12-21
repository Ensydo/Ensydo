import { describe, expect, it } from 'vitest';
import type { Habit, List, View } from '../src/types/view';
import { routineOnlyList } from '@ensydo/kernel';

const list = (id: string, extra: Partial<List> = {}): List =>
  ({
    id,
    name: id,
    inbox: false,
    kind: 'list',
    description: '',
    open: [],
    done: [],
    trashed: [],
    sections: [],
    parent: null,
    sharedParent: null,
    ...extra,
  }) as unknown as List;
const habit = (listId: string | null) => ({ id: `h-${listId}`, listId }) as Habit;
const view = (
  lists: List[],
  habits: Habit[] = [],
  archivedHabits: Habit[] = [],
): Pick<View, 'lists' | 'habits' | 'archivedHabits'> => ({ lists, habits, archivedHabits });

describe('routineOnlyList', () => {
  it('is a list with routines in it and nothing else', () => {
    expect(routineOnlyList(view([list('walk')], [habit('walk')]), 'walk')).toBe(true);
    // Archived routines count too
    expect(routineOnlyList(view([list('walk')], [], [habit('walk')]), 'walk')).toBe(true);
  });

  it.each<[string, Pick<View, 'lists' | 'habits' | 'archivedHabits'>]>([
    ['without routines', view([list('walk')], [habit(null), habit('other')])],
    ['with a task', view([list('walk', { open: [{}] } as never)], [habit('walk')])],
    ['with a done task', view([list('walk', { done: [{}] } as never)], [habit('walk')])],
    ['with a task in the trash', view([list('walk', { trashed: [{}] } as never)], [habit('walk')])],
    ['with a section', view([list('walk', { sections: [{}] } as never)], [habit('walk')])],
    ['with notes', view([list('walk', { description: 'Why' })], [habit('walk')])],
    ['the Inbox', view([list('walk', { inbox: true })], [habit('walk')])],
    ['an area', view([list('walk', { kind: 'area' })], [habit('walk')])],
    [
      'with a list inside it',
      view([list('walk'), list('sub', { parent: 'walk' })], [habit('walk')]),
    ],
    [
      'with a list shared inside it',
      view([list('walk'), list('sub', { sharedParent: 'walk' })], [habit('walk')]),
    ],
    ['unknown', view([], [habit('walk')])],
  ])('is not one %s', (_, v) => {
    expect(routineOnlyList(v, 'walk')).toBe(false);
  });
});
