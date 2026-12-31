import type {
  ChecklistChange,
  ChecklistMode,
  ChecklistValues,
  Due,
  RepeatRule,
} from '@ensydo/kernel';
import type { Span } from '#lib/quickadd.js';
import type { List, Task } from '#lib/tasks.js';

/** TaskDetail's props */
export type TaskDetailProps = {
  task: Task;
  lists: List[];
  /** Every tag in use, for suggestions */
  tags: string[];
  /** Gets the task ID, so edits still pending when the selection changes reach the right task. */
  onchange: (
    id: string,
    changes: {
      title?: string;
      body?: string;
      start?: Due | null;
      reminders?: number[];
      repeat?: RepeatRule | null;
      deadline?: Due | null;
      deadlineReminders?: number[];
      askEvery?: number | null;
      someday?: boolean;
      duration?: number | null;
      evening?: boolean;
      snoozedUntil?: string | null;
      priority?: number;
      tags?: string[];
      section?: string | null;
      checklistMode?: boolean;
      assignee?: string | null;
      kind?: 'task' | 'note';
    },
    /** The description its `body` was typed over: what came into it since stays (core's updateItem) */
    was?: string,
  ) => void;
  /** Changes checklist lines of the task with this ID */
  onchecklist: (id: string, changes: Record<string, Partial<ChecklistValues>>) => void;
  /**
   * One change to a line of a saved task's checklist, as the core's `checklist` Events (DR-2);
   * none: the lines change through `onchecklist` (a draft's).
   */
  onchecklistchange?: (id: string, change: ChecklistChange) => void;
  /**
   * A saved task's notes made a checklist, or its checklist notes, as the core's `Mode` Event
   * (DR-2); `text`: what the notes become. None: through `onchange` and `onchecklist` (a draft's).
   */
  onchecklistmode?: (id: string, mode: ChecklistMode, text: string) => void;
  ontoggle: (done: boolean) => void;
  ondelete: () => void;
  /** Out of the trash again, as the Trash's Restore */
  onrestore?: () => void;
  /** To another list or another section of its own, into a section (null: none) when picked from a menu */
  onmove: (listId: string, section?: string | null) => void;
  /** Marks the phone's sheets (the task sheet, the new-task sheet); Enter in a new task's title calls it. */
  ondone?: () => void;
  /**
   * A new task on desktop: Enter in its title adds it (on phones, `ondone` does); `again` when it
   * was Shift+Enter, which opens the next new task's card below it (QAot4uCi).
   */
  onsubmit?: (again?: boolean) => void;
  /**
   * A new task with nothing written: its ✓ (Save) closes the card, as a tap beside it does
   * (cUleDrDa: a tap on ✓ right after opening did nothing).
   */
  ondismiss?: () => void;
  /**
   * A new task with something written besides its title (a description, checklist lines, files):
   * without a title, it's added as "Unnamed task" (qTu0DKlU), so Enter, ✓ and ↑ add it.
   */
  draftFilled?: boolean;
  /** Its subtasks, open ones first */
  subtasks?: Task[];
  /** The task it's a subtask of */
  parentTask?: Task | null;
  /** Adds a subtask to the task shown, or to `parentId`: the one shown before a switch */
  onaddsubtask?: (text: string, parentId?: string) => void;
  /** Shows another task here (a subtask, or the parent) */
  onopen?: (id: string) => void;
  ontogglesubtask?: (task: Task, done: boolean) => void;
  /** Pins it to the top of its views, or unpins it */
  onpin?: () => void;
  /** Skips this occurrence of a repeating task (to the next, nothing completed) */
  onskip?: () => void;
  /** Closes it: the × at the end of its top line (fIfRS3I6) */
  onclose?: () => void;
  /** Its close button even open in place (the calendar's new task: vIohy5ee) */
  closeButton?: boolean;
  /** A new task saved without a title flashes its title's placeholder and stays, not closing */
  needsTitle?: boolean;
  /**
   * The title exactly as its row has it (size, line height, weight): a card that grows out of
   * its row and shrinks back into it, so the title never changes or rewraps. Elsewhere (side
   * panel, sheets, floating cards) it's a little bigger and bold.
   */
  rowTitle?: boolean;
  /** Open in place in the list, as a card as tall as what it holds */
  inline?: boolean;
  /** Built ahead, unseen, and taken away again (WarmCard): never sends the bottom bar away */
  warm?: boolean;
  /** Sends the phone's bottom bar away while open in place (a new task's: until it's added) */
  lends?: boolean;
  /** Phones (shell.phone): touch sizes, and sheets instead of menus */
  touch?: boolean;
  /** Opened by a click on its row: the caret goes to the title's end */
  focusTitle?: boolean;
  /** With `focusTitle`: the whole title selected instead, so typing replaces it (a new note's) */
  selectTitle?: boolean;
  /** The title was selected for `selectTitle` (once) */
  ontitleselected?: () => void;
  /** Shows the enlarge button (inline): opens the task in the side panel */
  onexpand?: () => void;
  /** /dev/open's floating card, full screen: the enlarge button makes it a card again */
  expanded?: boolean;
  /** Shows the "Back to inline" button (side panel) */
  oninline?: () => void;
  /**
   * Opened away from its list (Today, a search, Activity): "Show in <list> →" at the top of its
   * Move to (fIfRS3I6), which opens its list with it
   */
  onlocate?: () => void;
  /** The minimize button goes back to a board's floating card, not in place */
  backToCard?: boolean;
  /**
   * A task still being written (the new-task sheet on phones): no checkbox, comments or files.
   * Enter in the title adds it, and so does closing the sheet.
   */
  draft?: boolean;
  /** Words of the title to mark (quick add: the ones that set the date) */
  marks?: (title: string) => Span[];
  /** A marked word was clicked (or Alt+Enter at it): keep it as text */
  onunmark?: (words: string) => void;
  /** A draft's files, attached once it's added */
  files?: File[];
  /** Files picked, dropped or pasted on a draft */
  onfiles?: (files: File[]) => void;
  /** A draft's new drawing as far as it's drawn, while its editor is open (null: closed) */
  ondrawing?: (file: File | null) => void;
  /** A draft's file taken off again, by its place */
  onunfile?: (index: number) => void;
  /** A draft's file swapped for another (a picture edited, or that undone) */
  onrefile?: (old: File, now: File) => void;
  /** A draft restored from the one given up last time: its chip drops it to start empty */
  onrestart?: () => void;
  /**
   * Only to read (a list's read-only link, SharedPage): the title and description as text, the
   * checkbox and what's set only shown, no menus, pickers, files or comments to add.
   */
  readonly?: boolean;
};

/** The props a TaskDetail falls back on when they're not given */
const DEFAULTS = {
  subtasks: [],
  parentTask: null,
  rowTitle: false,
  inline: false,
  warm: false,
  lends: true,
  touch: false,
  focusTitle: false,
  selectTitle: false,
  expanded: false,
  backToCard: false,
  draft: false,
  files: [],
} satisfies Partial<TaskDetailProps>;

type Defaulted = keyof typeof DEFAULTS;
export type DetailProps = Omit<TaskDetailProps, Defaulted> &
  Required<Pick<TaskDetailProps, Defaulted>>;

/**
 * TaskDetail's props with their defaults, for its parts (lib/task-detail, TaskDetail*.svelte).
 * Read through: still the component's own reactive props.
 */
export function detailProps(props: TaskDetailProps): DetailProps {
  return new Proxy(props, {
    get: (target, key) =>
      Reflect.get(target, key) ?? (DEFAULTS as Record<PropertyKey, unknown>)[key],
  }) as DetailProps;
}
