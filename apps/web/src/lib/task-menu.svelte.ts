import { KeyedSet } from '#lib/keyed-set.svelte.js';
import type { Due } from '@ensydo/kernel';
import type { List, Section, Task } from './tasks.js';
import type { TaskKey } from './task-keys.js';

/** What a task's right-click menu can do; TaskRow gets these from MainApp. */
export interface TaskMenuActions {
  lists: List[];
  /** Its start; `extra`: Evening on or off, out of Someday (the desktop menu's day icons) */
  ondue: (due: Due | null, extra?: { evening?: boolean; someday?: boolean }) => void;
  onpriority: (priority: number) => void;
  /** Sections of the task's list */
  sections: Section[];
  onsection: (section: string | null) => void;
  onmove: (listId: string, section?: string | null) => void;
  ondelete: () => void;
  /** Pins it to the top of its views, or unpins it */
  onpin?: () => void;
  /** Turns a task into a note or back */
  onkind?: (kind: 'task' | 'note') => void;
  /** Makes a copy right below it, with its subtasks */
  onduplicate?: () => void;
  /** Closes it as "Won't do" (a done task too) */
  onwontdo?: () => void;
  /** A subtask becomes a task of its own (only for subtasks) */
  onunnest?: () => void;
  /**
   * Opens it and runs a menu entry there (a new subtask, a comment…: the menu's Add tiles; on
   * phones also the date, deadline and tags, which have their sheets there)
   */
  onopenpart?: (part: TaskKey) => void;
  /** Assigns it (a shared list's) */
  onassign?: (assignee: string | null) => void;
}

export interface OpenTaskMenu extends TaskMenuActions {
  task: Task;
  ontoggle: (done: boolean) => void;
  /** Only the ways to close it (Done, Won't do): a long press on its checkbox */
  close?: boolean;
  /** Where it was asked for (the pointer, or the finger's long press) */
  x: number;
  y: number;
  /** Which side of the point it opens on: from a row's ⋯, its end (below the button) */
  align?: 'start' | 'end';
}

/**
 * The one task menu there is (TaskMenu.svelte, in MainApp), opened for the task that was
 * right-clicked or long-pressed. One for all rows rather than one each: building a menu for
 * every row made showing a list several times slower.
 */
class TaskMenu {
  #current = $state<OpenTaskMenu | null>(null);
  /** The task whose menu is open (not from its checkbox), as a set: its row asks `openFor` */
  readonly #open = new KeyedSet<string>();
  /** The same, untracked (the setter may run in an effect) */
  #openId: string | null = null;
  get current() {
    return this.#current;
  }
  set current(v: OpenTaskMenu | null) {
    this.#current = v;
    const id = v && !v.close ? v.task.id : null;
    if (id === this.#openId) return;
    this.#openId = id;
    this.#open.clear();
    if (id) this.#open.add(id);
  }
  /**
   * Whether the task's menu is open (not the checkbox's): a row reading it wakes when its own
   * menu opens or closes, not every row on every menu (jdiErjNs).
   */
  openFor(id: string) {
    return this.#open.has(id);
  }
}
export const taskMenu = new TaskMenu();
