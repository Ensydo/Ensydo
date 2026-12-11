import { describe, expect, it } from 'vitest';
import type { Task } from '#lib/tasks.js';
import { detailProps, type TaskDetailProps } from './props';

describe('detailProps', () => {
  it('falls back on the defaults and reads the props as they are now', () => {
    const given = { task: { id: 'a' } as Task, inline: true } as TaskDetailProps;
    const p = detailProps(given);
    expect([p.inline, p.touch, p.lends, p.subtasks, p.parentTask]).toEqual([
      true,
      false,
      true,
      [],
      null,
    ]);
    given.task = { id: 'b' } as Task;
    given.lends = false;
    expect([p.task.id, p.lends]).toEqual(['b', false]);
  });
});
