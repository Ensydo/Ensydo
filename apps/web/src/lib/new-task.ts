import type { ChecklistValues, Due, RepeatRule } from '@ensydo/kernel';

/** A task that doesn't exist yet, as the add forms hand it to the workspace. */
export type NewTask = {
  title: string;
  listId: string;
  start: Due | null;
  reminders: number[];
  repeat: RepeatRule | null;
  tags: string[];
  priority: number;
  deadline?: Due | null;
  deadlineReminders?: number[];
  /** Put off to Someday (else as the view says) */
  someday?: boolean;
  /** Its length in minutes (with a time) */
  duration?: number | null;
  /** In Today's "This Evening" part */
  evening?: boolean;
  body?: string;
  /** Its section; without one, with the list's tasks that have none (at their end) */
  section?: string | null;
  assignee?: string | null;
  /** Right above or below this task, in its section (+ dragged into the list on phones) */
  beside?: { id: string; before: boolean };
  checklistMode?: boolean;
  /** Its checklist lines, by ID */
  checklist?: Record<string, ChecklistValues>;
  /** Files to attach to it */
  files?: File[];
  /** Ticked off while it was written: added as done */
  completedAt?: string;
  /** A note (N), as "note: …" in the title makes one */
  kind?: 'note';
  /** Pinned when (written in a list's Pinned, 7z2xztas) */
  pinnedAt?: string;
};

/** A new task written outside the app's own forms, to go on with in them. */
export type QuickDraft = {
  title: string;
  body?: string;
  start?: Due | null;
  listId?: string | null;
  priority?: number;
  /** A link to the app wrote it (`/share?…`), which any page can make: saved only by adding it */
  fromLink?: boolean;
};

/**
 * Where a new task goes in the list: at the end of its section (ZxXsCbuv); `beside`: right above
 * or below that task (+ dragged in).
 */
export type Place = {
  section: string | null;
  beside?: { id: string; before: boolean };
  /**
   * In the list's Pinned, at its end: added pinned (7z2xztas), unless it goes to another list (its
   * Pinned isn't the one on screen). `view`: a view of tasks from several lists' Pinned, which
   * shows every list's: pinned whatever list it goes to (xjJHQeZp).
   */
  pinned?: boolean | 'view';
  /** Files dragged onto the app: the card opens with them attached (kRyyv2ka) */
  files?: File[];
  /** Written elsewhere (a share, the Android app's quick add): the card opens with it */
  draft?: QuickDraft;
};
