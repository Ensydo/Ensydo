import { describe, expect, it } from 'vitest';
import type { OpenTaskMenu } from './task-menu.svelte.js';
import { taskMenu } from './task-menu.svelte.js';

const menu = (id: string, close = false) =>
  ({ task: { id }, x: 0, y: 0, ...(close ? { close } : {}) }) as unknown as OpenTaskMenu;

describe('taskMenu.openFor', () => {
  it("is the task whose row menu is open: not the checkbox's, none once it closes", () => {
    expect(taskMenu.openFor('a')).toBe(false);
    taskMenu.current = menu('a');
    expect([taskMenu.openFor('a'), taskMenu.openFor('b')]).toEqual([true, false]);
    taskMenu.current = menu('b');
    expect([taskMenu.openFor('a'), taskMenu.openFor('b')]).toEqual([false, true]);
    // The checkbox's menu (Won't do): the row's ⋯ stays as it is.
    taskMenu.current = menu('b', true);
    expect(taskMenu.openFor('b')).toBe(false);
    expect(taskMenu.current?.task.id).toBe('b');
    taskMenu.current = null;
    expect([taskMenu.openFor('a'), taskMenu.openFor('b'), taskMenu.current]).toEqual([
      false,
      false,
      null,
    ]);
  });
});
