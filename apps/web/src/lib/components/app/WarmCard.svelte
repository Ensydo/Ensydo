<script lang="ts">
  import { app } from '#lib/app.svelte.js';
  import { markWarmed, warmCards, whenIdle } from '#lib/calm.js';
  import { unreadBodies } from '#lib/comments-ahead.js';
  import { renderAhead } from '#lib/markdown-editor.svelte.js';
  import { parseQuickAdd } from '#lib/quickadd.js';
  import type { Task } from '#lib/tasks.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import NewTaskDraft from './NewTaskDraft.svelte';
  import TaskDetailPane from './TaskDetailPane.svelte';

  /**
   * A task's details built once, unseen, while the app is idle after it starts, and taken away
   * again (calm.ts `warmCards`). A task's first opening took twice as long as the ones after it
   * (a phone at 4× CPU: ~350 ms to its first frame, then ~170 ms, /dev/calm): the
   * browser met the details' code, templates and styles for the first time then. Built here once,
   * the first opening is like the next ones.
   *
   * A task without comments, so nothing is marked read; nothing in the details writes on its own.
   *
   * Then, in another idle moment, a new task's card the same way (NewTaskDraft `warm`: nothing
   * kept, saved or reported), and the date parser's first reading: the first + after a start took
   * 217 ms of the tap's task at 4× CPU, the next ones 134–151 (JSixEdrs), 40 ms of it the date
   * parser compiling its patterns.
   */
  const { data, model, shell } = getWorkspace();

  let task = $state<Task | null>(null);
  let draftFor = $state<string | null>(null);
  let done = false;

  /** Built in this update; gone once the browser has laid it out and drawn the frame. */
  const shown = (gone: () => void) => requestAnimationFrame(() => setTimeout(() => whenIdle(gone)));

  $effect(() => {
    if (!data.painted || done || !warmCards()) return;
    done = true;
    whenIdle(() => {
      for (const t of data.view.tasks.values())
        if (!t.completedAt && !t.deletedAt && !t.comments.length) {
          task = t;
          break;
        }
      if (!task) return warmDraft();
      shown(() => {
        task = null;
        warmDraft();
      });
    });
  });

  // Unread comments made into their HTML ahead, in idle time (renderAhead, comments-ahead.ts):
  // opening their task parsed every one of them in its tap (VRJNLnt6). Looked for again after
  // each read, also in idle time.
  $effect(() => {
    const tasks = data.view.tasks;
    if (!data.painted || !warmCards() || app.guest) return;
    let gone = false;
    whenIdle(() => {
      if (!gone) renderAhead(unreadBodies(tasks.values(), app.me?.id));
    });
    return () => (gone = true);
  });

  function warmDraft() {
    // (A title with a date and a repeat: every pattern the parser has is met once. In an idle
    // moment of its own: with the card's, one long task.)
    whenIdle(() => {
      parseQuickAdd('x every monday tomorrow 3pm');
      whenIdle(() => {
        draftFor = data.view.inbox?.id ?? null;
        if (!draftFor) return markWarmed();
        shown(() => {
          draftFor = null;
          markWarmed();
        });
      });
    });
  }
</script>

{#if task}
  <div class="warm-card" aria-hidden="true" inert>
    <TaskDetailPane {task} inSheet={false} inline warm />
  </div>
{/if}
{#if draftFor}
  <div class="warm-card" aria-hidden="true" inert>
    <NewTaskDraft
      warm
      lists={data.view.lists}
      tags={model.tagNames}
      listId={draftFor}
      defaultDue={null}
      inline
      rowTitle
      touch={shell.phone}
      onadd={() => undefined}
      oncancel={() => undefined}
    />
  </div>
{/if}

<style>
  .warm-card {
    position: fixed;
    top: 0;
    left: 0;
    width: min(100vw, 42rem);
    height: 1px;
    overflow: hidden;
    visibility: hidden;
    pointer-events: none;
    contain: strict;
  }
</style>
