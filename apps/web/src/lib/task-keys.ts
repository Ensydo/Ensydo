import { m } from './i18n';

/**
 * The keys of a task's menu (xwLID0Cr: "more shortcuts for task
 * actions"): one table for what the menu shows next to each entry, the menu's own keys while it's
 * open, the open task's keys while it isn't (WindowShortcuts) and the overview (?).
 *
 * `key` is `KeyboardEvent.key` as typed (Shift makes a letter capital); `show` is how it's shown.
 */
export const TASK_KEYS = {
  // Add
  subtask: { key: 'a', show: 'A' },
  checklist: { key: 'x', show: 'X' },
  tag: { key: '#', show: '#' },
  comment: { key: 'r', show: 'R' },
  attach: { key: 'u', show: 'U' },
  draw: { key: 'U', show: '⇧U' },
  // Set
  today: { key: 's', show: 'S' },
  evening: { key: 'e', show: 'E' },
  tomorrow: { key: 'S', show: '⇧S' },
  when: { key: 'w', show: 'W' },
  deadline: { key: 'W', show: '⇧W' },
  assignee: { key: '@', show: '@' },
  // Task
  done: { key: 'c', show: 'C' },
  pin: { key: 'p', show: 'P' },
  move: { key: 'm', show: 'M' },
  link: { key: 'L', show: '⇧L' },
  duplicate: { key: 'd', show: 'D' },
  // More
  wontdo: { key: 'C', show: '⇧C' },
  follow: { key: 'F', show: '⇧F' },
  activity: { key: 'A', show: '⇧A' },
  convert: { key: 'N', show: '⇧N' },
  delete: {
    key: 'Delete',
    /** The key's cap says "Entf" on a German keyboard (A7) */
    get show() {
      return m.key_delete();
    },
  },
} as const;

export type TaskKey = keyof typeof TASK_KEYS;

/** The priorities' keys: 0 none … 3 high */
export const PRIORITY_KEYS = ['0', '1', '2', '3'] as const;

/**
 * Which entry a key press is for, if any: none with ⌘, Ctrl or Alt, except # and @, which some
 * layouts type with AltGr or ⌥ (German: AltGr+Q, ⌥L). Only Delete deletes: Backspace was too easy
 * to press by accident.
 */
export function taskKeyOf(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey'>) {
  const typed = e.key === '@' || e.key === '#';
  if (e.metaKey || ((e.ctrlKey || e.altKey) && !typed)) return null;
  for (const [id, k] of Object.entries(TASK_KEYS)) if (k.key === e.key) return id as TaskKey;
  return null;
}
