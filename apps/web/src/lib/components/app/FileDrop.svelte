<script lang="ts">
  import { onDestroy } from 'svelte';
  import { app } from '#lib/app.svelte.js';
  import { addStep } from '#lib/add-trail.js';
  import { markFolding } from '#lib/motion.svelte.js';
  import { dropRoom, type ListSpot } from '#lib/drop-room.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { cn } from '#lib/utils.js';
  import { ROW_CHECKBOX, TASK_CHECKBOX } from '#lib/checkbox.js';
  import { Checkbox } from '#lib/components/ui/checkbox/index.js';
  import { m } from '#lib/i18n.js';
  import DropGhost from './DropGhost.svelte';

  /**
   * Files dragged onto the app from outside, anywhere (kRyyv2ka): a new task with them attached.
   * In a list or a view of tasks, the rows part where it will go and its outline shows there (as
   * phones' + dragged in, dropRoom); let go, its card opens there with the files, its title
   * focused. Elsewhere (Routines, the calendar, …) it's an Inbox task, in the card floating in the
   * middle (the calendar's: on today). Not over what takes files itself (a task's details, a
   * comment, a dialog's drop zone: they handle the drop, preventDefault), and not with files off.
   */
  // (Gone mid-drag, signed out: the rows parted for it close.)
  onDestroy(() => leave(true));
  const ws = getWorkspace();
  const { nav, addBar, data, model } = ws;
  const room = dropRoom();
  /** Where it goes: a spot in the list, or the Inbox */
  let target = $state<ListSpot | { inbox: true } | null>(null);
  /** A drag of files from outside is over the app */
  let over = $state(false);
  /** No dragover for this long: the drag ended outside the window (the browser sends one every
   * 350 ms or so while the pointer holds still; leaving the window is a dragleave) */
  const GONE_MS = 1000;
  /** A drag started in the app itself (an image of an attachment carries Files too): not ours */
  let inner = false;
  let goneTimer: ReturnType<typeof setTimeout> | undefined;

  const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
  /** What takes files on its own, or what a drop shouldn't go under (a dialog over the page) */
  const OWN = '[data-task-detail]';
  /** A dialog over the page: nothing goes under it */
  const DIALOG =
    '[role=dialog]:not([data-state=closed]), [role=alertdialog]:not([data-state=closed])';
  /** Into a list or a view of tasks from several lists, where it goes among the rows (as + can
   * be dragged into it on phones) */
  const intoList = () => nav.tool === 'tasks' && model.configurable && !nav.bookLayout;

  function leave(instant = false) {
    clearTimeout(goneTimer);
    over = false;
    target = null;
    room.closeGap(instant);
    room.line = null;
  }

  function aim(x: number, y: number) {
    over = true;
    clearTimeout(goneTimer);
    goneTimer = setTimeout(leave, GONE_MS);
    if (intoList()) {
      const best = room.nearest(x, y);
      if (best) {
        target = best.target;
        return;
      }
    }
    // The Inbox: its outline where its card will float, in the middle.
    room.closeGap();
    target = { inbox: true };
    const width = Math.min(560, innerWidth - 32);
    room.line = { top: innerHeight / 2, left: (innerWidth - width) / 2, width };
  }

  /** Not taken here: nothing happens on a drop (the browser would open the file instead of the app) */
  function refuse(e: DragEvent) {
    leave();
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
  }

  function ondragover(e: DragEvent) {
    if (!hasFiles(e) || inner) return;
    // Something under the pointer takes the files itself.
    if (e.defaultPrevented || (e.target as Element | null)?.closest?.(OWN)) return leave();
    if (!app.me?.files || document.querySelector(DIALOG)) return refuse(e);
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    aim(e.clientX, e.clientY);
  }

  function ondragleave(e: DragEvent) {
    // Out of the window (WebKit has no relatedTarget on any dragleave: where the pointer is says it).
    const { clientX: x, clientY: y } = e;
    if (over && !e.relatedTarget && (x <= 0 || y <= 0 || x >= innerWidth || y >= innerHeight))
      leave();
  }

  function ondrop(e: DragEvent) {
    if (!hasFiles(e) || inner) return;
    if (!over) {
      // Not taken (files off, a dialog open): not opened in the tab either.
      if (!e.defaultPrevented && !(e.target as Element | null)?.closest?.(OWN)) e.preventDefault();
      return;
    }
    const to = target;
    const files = [...(e.dataTransfer?.files ?? [])];
    if (e.defaultPrevented || !hasFiles(e) || !files.length || !to) return leave();
    e.preventDefault();
    addStep('files dropped', { files: files.length, inbox: 'inbox' in to });
    clearTimeout(goneTimer);
    over = false;
    target = null;
    if ('inbox' in to) {
      leave();
      const inbox = data.view.inbox;
      if (!inbox) return;
      addBar.openNewCard(
        { section: null, files },
        {
          floating: true,
          centered: true,
          listId: inbox.id,
          // The calendar: on today, where it shows; a view of tasks: with its date (Today's).
          group: {
            key: '',
            due:
              nav.tool === 'calendar'
                ? { date: nav.today, time: null }
                : nav.tool === 'tasks'
                  ? model.defaultStart
                  : null,
          },
        },
      );
      return;
    }
    // The card takes the room made for it and grows on from there (as + dropped in, add-drag).
    if (room.gapAt)
      markFolding('new', room.size, () => {
        room.closeGap(true);
        room.line = null;
      });
    else room.line = null;
    if ('task' in to) {
      const { place, listId, group } = addBar.dropPlace(to.task, to.before);
      void addBar.openNewCardNear({ ...place, files }, listId, undefined, group);
    } else void addBar.openNewCardNear({ section: to.section, files });
  }
</script>

<svelte:window
  {ondragover}
  {ondragleave}
  {ondrop}
  ondragstart={() => (inner = true)}
  ondragend={() => {
    inner = false;
    leave();
  }}
/>

<DropGhost
  {room}
  spots={[
    {
      key: 'task',
      label: target && 'inbox' in target ? m.shortcut_new_in_inbox() : m.new_task(),
      on: true,
      testid: 'file-drop-task',
    },
  ]}
  testid="file-drop"
  data-inbox={(target && 'inbox' in target) || undefined}
>
  {#snippet mark()}
    <Checkbox class={cn(TASK_CHECKBOX, ROW_CHECKBOX)} tabindex={-1} aria-hidden="true" />
  {/snippet}
</DropGhost>
