import { feedback, type Action, type Destination } from './feedback.svelte';

/**
 * Shows `message` with an Undo button, for an action that has already happened. `to`: the task
 * went somewhere not in sight (another list); the button offers to show it there. `short`: a word
 * or two for phones, where there's little room beside the button, and `line` a muted line under it
 * for what the word leaves out ("Done" / "Next: Tomorrow"). `detail`: a second, smaller
 * line (it stays longer, and on phones it doesn't fold away). `action`: a button for something
 * else to do about it. Gives back its ID (`feedback.dismiss`).
 */
export function undoable(
  message: string,
  undo: () => unknown,
  opts: { to?: Destination; short?: string; line?: string; detail?: string; action?: Action } = {},
) {
  return feedback.undoable(message, undo, opts);
}

/**
 * For an action that can't be undone once it's done (deleting for good): shows `message` with an
 * Undo button and runs `commit` only when it goes without Undo. Meanwhile the caller hides what's
 * about to go. If the app closes first, nothing happens.
 */
export function deferred(message: string, commit: () => unknown, cancel: () => unknown) {
  feedback.undoable(message, cancel, { commit });
}
