import { describe, expect, it } from 'vitest';
import type { Overdue } from '@ensydo/kernel';
import { nudgeText } from './nudge-text';

const task = (title: string) => ({
  id: title,
  spaceId: 'l',
  title,
  priority: 0,
  since: '2026-10-01',
});
const routine = (name: string, why: 'due' | 'missed', days: number) => ({
  id: name,
  spaceId: 'me',
  name,
  why,
  days,
});

describe('the overdue nudge’s text', () => {
  it('counts tasks and routines, names the tasks on a line and each routine on its own', () => {
    const o: Overdue = {
      tasks: [task('Call the dentist'), task('[Renew passport](https://example.org)')],
      routines: [routine('Water the plants', 'due', 4), routine('Reading', 'missed', 3)],
    };
    expect(nudgeText(o)).toEqual({
      title: '2 overdue, 2 routines behind',
      body: [
        'Call the dentist · Renew passport',
        'Water the plants: due 4 days ago',
        'Reading: missed 3 times in a row',
      ].join('\n'),
    });
  });

  it('names a few tasks, the rest as a count; one kind alone; nothing: none', () => {
    const many = ['A', 'B', 'C', 'D', 'E', 'F'].map(task);
    expect(nudgeText({ tasks: many, routines: [] })).toEqual({
      title: '6 overdue',
      body: 'A · B · C · D · +2 more',
    });
    expect(nudgeText({ tasks: [], routines: [routine('Bins', 'due', 1)] })).toEqual({
      title: '1 routine behind',
      body: 'Bins: due 1 day ago',
    });
    expect(nudgeText({ tasks: [], routines: [] })).toBeNull();
  });
});
