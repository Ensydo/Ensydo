import type { LinkIndex, Task } from '@ensydo/kernel';
import { serverUrl } from './native/platform.js';
import type { TaskMenuModel } from './task-menu-model.js';

/**
 * "Mentioned in" (dWSuNya2): the tasks and notes that link to one, in its ⋯ menu under More. The
 * kernel finds them in this device's data, so only what the user can see is among them. The menu
 * has no entry when there are none.
 */
export const mentionedIn = $state<{
  /** The task whose list is open (MentionedIn.svelte, one in MainApp) */
  task: string | null;
  /** Every task's links were read (`readMentions`): before that some may be missing */
  read: boolean;
}>({ task: null, read: false });

/** What links to a task, as its IDs: none while the links are still being read. */
export const mentionsOf = (links: LinkIndex, id: string): string[] =>
  mentionedIn.read ? links.mentionsOf(id, [location.origin, serverUrl()].filter(Boolean)) : [];

/** The menu's entry, or undefined when nothing links to the task. */
export function mentionsEntry(
  links: LinkIndex,
  task: Pick<Task, 'id'>,
  open: () => void = () => void (mentionedIn.task = task.id),
): TaskMenuModel['mentions'] {
  const count = mentionsOf(links, task.id).length;
  return count ? { count, open } : undefined;
}

/** Tasks read for their links at a time: about a millisecond */
const AT_ONCE = 500;

/**
 * Reads every task's links ahead, a piece at a time between inputs (`later`), so no menu waits for
 * them; the view keeps them up to date from then on. Returns a cancel.
 */
export function readMentions(
  links: Pick<LinkIndex, 'readMentions'>,
  later: (fn: () => void) => () => void,
): () => void {
  mentionedIn.read = false;
  let stop = () => {};
  const next = () => {
    if (links.readMentions(AT_ONCE)) mentionedIn.read = true;
    else stop = later(next);
  };
  stop = later(next);
  return () => stop();
}
