import { describe, expect, it } from 'vitest';
import { resolveTarget } from './feedback-task-target.js';

const list = (id: string, name: string, sections: string[] = []) => ({
  id,
  name,
  sections: sections.map((s) => ({ id: s, name: s })),
});
const inbox = list('in', 'Inbox');
const lists = [inbox, list('a', 'Agents', ['todo']), list('x', 'Other', ['s1', 's2'])];

describe('feedback task target', () => {
  it('without a pick: the list named Agents, no section', () => {
    expect(resolveTarget(lists, inbox, null)).toEqual({ list: lists[1], section: null });
  });

  it('falls back to the Inbox when there is no Agents list', () => {
    expect(resolveTarget([inbox, lists[2]!], inbox, null)).toEqual({ list: inbox, section: null });
  });

  it('uses the picked list and section', () => {
    expect(resolveTarget(lists, inbox, { listId: 'x', section: 's2' })).toEqual({
      list: lists[2],
      section: { id: 's2', name: 's2' },
    });
  });

  it('a picked list without a section is used as it is', () => {
    expect(resolveTarget(lists, inbox, { listId: 'x', section: null })?.section).toBeNull();
  });

  it('a picked list or section that is gone falls back', () => {
    expect(resolveTarget(lists, inbox, { listId: 'gone', section: null })?.list).toBe(lists[1]);
    expect(resolveTarget(lists, inbox, { listId: 'x', section: 'gone' })).toEqual({
      list: lists[2],
      section: null,
    });
  });
});
