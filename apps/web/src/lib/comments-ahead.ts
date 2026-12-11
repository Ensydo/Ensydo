import { unreadComments, type Task } from '#lib/tasks.js';

/**
 * The comments most likely shown next: those unread on open tasks (an agent's report the user
 * opens its task for), newest first, at most `max`, their Markdown only. Made into HTML ahead in
 * idle time (markdown-editor.svelte.ts `renderAhead`, WarmCard), so opening such a task doesn't
 * parse them in its tap (VRJNLnt6).
 */
export function unreadBodies(tasks: Iterable<Task>, me: string | undefined, max = 60): string[] {
  const found: { at: string; body: string }[] = [];
  for (const task of tasks) {
    if (!task.comments.length || task.completedAt || task.deletedAt) continue;
    for (const c of unreadComments(task, me))
      if (c.body.trim()) found.push({ at: c.createdAt, body: c.body });
  }
  found.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return found.slice(0, max).map((c) => c.body);
}
