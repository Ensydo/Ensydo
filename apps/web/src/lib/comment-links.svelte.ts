import { linkCode } from '@ensydo/kernel';

/**
 * Links to one comment (SK0cHicE): the task's link with `#c-<code>` after it, the code the last
 * 8 characters of the comment's ID as for tasks (core's linkCode). Everywhere else it's a link to
 * the task (a chip, opened in the app); opened, the task's comments scroll to that one and light
 * it up for a moment. The fragment never reaches the server.
 */
const HASH = /^#c-([0-9A-Za-z]+)$/;

/** The fragment that points at a comment */
export const commentHash = (commentId: string) => `#c-${linkCode(commentId)}`;

/** The comment code in a link's fragment, or null */
export function commentCodeIn(href: string): string | null {
  const at = href.indexOf('#');
  return at < 0 ? null : (href.slice(at).match(HASH)?.[1] ?? null);
}

/**
 * How long a link's comment waits once its task shows (a comment synced in a moment later); the
 * clock starts then, not when the link was opened (a cold start may wait for an unlock first).
 */
const WAIT_MS = 60_000;

type Aim = { task: string; comment: string; seen: number | null };

/** The comment a link asked for, until its task's comments have shown it */
let aim = $state.raw<Aim | null>(null);

/** A link to task `taskCode` was opened: its comment, if it names one, is shown once it's there. */
export function aimAtComment(taskCode: string, href: string) {
  const comment = commentCodeIn(href);
  aim = comment ? { task: taskCode, comment, seen: null } : null;
}

/**
 * The comment (its ID) of `comments` a link asked for, if they're task `taskId`'s. It stays asked
 * for until `shownComment` (the details showing it may be replaced before they get to it).
 * Reactive.
 */
export function aimedComment(taskId: string, comments: readonly { id: string }[]) {
  const a = aim;
  if (!a || linkCode(taskId) !== a.task) return null;
  const now = Date.now();
  if (a.seen === null) a.seen = now;
  else if (now - a.seen > WAIT_MS) {
    aim = null;
    return null;
  }
  return comments.find((c) => linkCode(c.id) === a.comment)?.id ?? null;
}

/** The comment a link asked for was shown: it's not asked for again. */
export function shownComment(commentId: string) {
  if (aim && linkCode(commentId) === aim.comment) aim = null;
}

// The app started at a comment's link: its address is in the URL until the app writes its own.
if (typeof location !== 'undefined') {
  const task = location.pathname.match(/\/t\/([0-9A-Za-z]+)\/?$/)?.[1];
  if (task) aimAtComment(task, location.hash);
}
