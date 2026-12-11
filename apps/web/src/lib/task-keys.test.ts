import { describe, expect, it, vi } from 'vitest';
import { PRIORITY_KEYS, TASK_KEYS, taskKeyOf } from './task-keys';
import { taskKeyAction, type TaskMenuModel } from './task-menu-model';

const press = (
  key: string,
  mods: Partial<Record<'metaKey' | 'ctrlKey' | 'altKey', boolean>> = {},
) => taskKeyOf({ key, metaKey: false, ctrlKey: false, altKey: false, ...mods });

describe('task keys', () => {
  it('gives every entry its own key, none of them a priority digit', () => {
    const keys = Object.values(TASK_KEYS).map((k) => k.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of PRIORITY_KEYS) expect(keys).not.toContain(k);
  });

  it('finds the entry a key is for; Shift makes another one; only Delete deletes', () => {
    expect(press('a')).toBe('subtask');
    expect(press('A')).toBe('activity');
    expect(press('c')).toBe('done');
    expect(press('C')).toBe('wontdo');
    expect(press('Backspace')).toBeNull();
    expect(press('Delete')).toBe('delete');
    expect(press('q')).toBeNull();
  });

  it('leaves keys with ⌘, Ctrl or Alt to the app and the browser', () => {
    expect(press('c', { metaKey: true })).toBeNull();
    expect(press('c', { ctrlKey: true })).toBeNull();
    expect(press('a', { altKey: true })).toBeNull();
    // (# and @ are typed with AltGr or ⌥ on some layouts)
    expect(press('@', { altKey: true, ctrlKey: true })).toBe('assignee');
    expect(press('#', { altKey: true })).toBe('tag');
  });

  it("runs what the menu's entry runs, and nothing the menu doesn't offer", () => {
    const set = vi.fn();
    const remove = vi.fn();
    const menu: TaskMenuModel = {
      note: false,
      when: { day: null, label: null, set, custom: vi.fn() },
      priority: { value: 0, set: vi.fn() },
      move: { lists: [], pick: vi.fn() },
      remove: { label: 'Delete', run: remove },
    };
    taskKeyAction(menu, 'evening')?.();
    expect(set).toHaveBeenCalledWith('evening');
    taskKeyAction(menu, 'delete')?.();
    expect(remove).toHaveBeenCalled();
    // Not offered here (a new task, a note): no action.
    expect(taskKeyAction(menu, 'pin')).toBeNull();
    expect(taskKeyAction(menu, 'subtask')).toBeNull();
    expect(taskKeyAction({ ...menu, note: true }, 'today')).toBeNull();
  });
});
