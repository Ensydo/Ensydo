import type { List, Section, Task } from './tasks.js';
import { copyLink } from './copy.svelte.js';
import type { TaskKey } from './task-keys.js';

/** The days the menu sets in one click (☀ 🌙 🌅) */
export type MenuDay = 'today' | 'evening' | 'tomorrow';

/**
 * What a task's menu shows and does (TaskMenuBody, xwLID0Cr): the same menu for a row's
 * right-click and ⋯, the open task's ⋯ and the phone's sheets; each place fills in what it can
 * do. What's left out isn't shown.
 */
export interface TaskMenuModel {
  /** Several selected: how many (no Add tiles; values that differ say Mixed) */
  count?: number;
  note: boolean;
  /** A line at the top (when it was done) */
  header?: string;
  add?: {
    subtask?: () => void;
    checklist?: { on: boolean; toggle: () => void };
    tag?: () => void;
    /** Tags opens over the menu's sheet, which stays (the open task's ⋯, Xt2CW60h) */
    tagOver?: boolean;
    comment?: () => void;
    attach?: () => void;
    draw?: () => void;
  };
  when?: {
    /** Which of the one-click days it's on, if any */
    day: MenuDay | null;
    /** What's set, as shown (null: nothing; undefined: Mixed) */
    label: string | null | undefined;
    /** Its colour, as the When chip's: red when late, blue when it starts today */
    tone?: 'late' | 'now' | null;
    set: (day: MenuDay) => void;
    /** The date picker */
    custom: () => void;
  };
  /** null: Mixed */
  priority: { value: number | null; set: (priority: number) => void };
  deadline?: { label: string | null | undefined; open: () => void };
  /** Only for a shared list's tasks */
  assignee?: {
    members: { id: string; email: string | null }[];
    /** undefined: Mixed */
    value: string | null | undefined;
    set: (id: string | null) => void;
  };
  /** `cancelled`: closed as Won't do (Reopen) */
  done?: { done: boolean; cancelled?: boolean; toggle: () => void };
  pin?: { pinned: boolean; toggle: () => void };
  move: {
    lists: List[];
    listId?: string | null;
    section?: string | null;
    current?: string | null;
    pick: (listId: string, section: string | null) => void;
  };
  /** Its link, to copy */
  link?: string;
  duplicate?: () => void;
  /** Add to calendar (Rv6Ratd8): only for a task with a start date */
  addToCalendar?: () => void;
  follow?: { on: boolean; toggle: () => void };
  activity?: { count: number; open: () => void };
  /** What links to it (dWSuNya2, lib/mentioned-in.svelte.ts): only when something does */
  mentions?: { count: number; open: () => void };
  wontdo?: () => void;
  /** Suggest steps (a9p7Ewvq): the model's next steps as drafts under the task */
  steps?: () => void;
  skip?: () => void;
  convert?: () => void;
  /** `current` undefined: Mixed (several, in different sections) */
  sections?: {
    list: Section[];
    current: string | null | undefined;
    pick: (id: string | null) => void;
  };
  unnest?: () => void;
  remove: { label: string; run: () => void };
}

/**
 * A dated task handed to the user's calendar app as an .ics file (Rv6Ratd8): shared on phones,
 * downloaded elsewhere. Its code loads on first use.
 */
export async function addTaskToCalendar(
  task: Pick<Task, 'id' | 'title' | 'body' | 'start' | 'duration'>,
  phone: boolean,
): Promise<void> {
  const [{ taskEvent, addToCalendar }, { plainTitle }] = await Promise.all([
    import('./add-to-calendar.js'),
    import('./links.js'),
  ]);
  const event = taskEvent(task, plainTitle);
  if (event) await addToCalendar(event, phone);
}

/**
 * What a menu entry's key does (lib/task-keys.ts): the same as picking it. Null where the menu has
 * no such entry for this task, or the entry is a submenu (Move, Assignee: the menu opens those).
 */
export function taskKeyAction(menu: TaskMenuModel, id: TaskKey): (() => void) | null {
  const a = menu.add;
  const day = (d: MenuDay) => (menu.when && !menu.note ? () => menu.when!.set(d) : undefined);
  const link = menu.link;
  const actions: Partial<Record<TaskKey, (() => void) | undefined>> = {
    subtask: a?.subtask,
    checklist: a?.checklist?.toggle,
    tag: a?.tag,
    comment: a?.comment,
    attach: a?.attach,
    draw: a?.draw,
    today: day('today'),
    evening: day('evening'),
    tomorrow: day('tomorrow'),
    when: menu.note ? undefined : menu.when?.custom,
    deadline: menu.note ? undefined : menu.deadline?.open,
    done: menu.note ? undefined : menu.done?.toggle,
    pin: menu.pin?.toggle,
    // (A plain copy: the menu's own item says Copied, then closes its menu with Escape.)
    link: link ? () => void copyLink(link) : undefined,
    duplicate: menu.duplicate,
    wontdo: menu.wontdo,
    follow: menu.follow?.toggle,
    activity: menu.activity?.open,
    convert: menu.convert,
    delete: menu.remove.run,
  };
  return actions[id] ?? null;
}
