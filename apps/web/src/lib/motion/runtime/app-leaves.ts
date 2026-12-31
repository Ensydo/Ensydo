/**
 * The whole app going (Log out, Back to the start screen, a lock): what's in it goes with it, at
 * once, without motions of its own. Svelte keeps a page in the document until its last outro is
 * over, and shows that same one again when it's asked for one meanwhile: Get started, tapped as
 * the open task's panel still faded out, brought back the app of the profile just deleted, and a
 * task written then went to that one's Inbox (AGvzrtMO).
 */
let leaves = false;

/** Marks what goes in the update running now (until it's done) as going with the app */
export function appLeavesNow() {
  leaves = true;
  queueMicrotask(() => (leaves = false));
}

/** Whether the app is going: an outro asked for now takes no time */
export const appLeaves = () => leaves;
