<script lang="ts">
  import { m } from '#lib/i18n.js';
  import { tick, untrack } from 'svelte';
  import { releaseKeyboard } from '#lib/keyboard.svelte.js';
  import type { Due } from '@ensydo/kernel';
  import type { NewTask, Place, QuickDraft } from '#lib/new-task.js';
  import type { List } from '#lib/tasks.js';
  import BottomSheet from './BottomSheet.svelte';
  import NewTaskDraft from './NewTaskDraft.svelte';

  /**
   * Adding a task on phones (the big + in the bottom navigation, a board column's "Add task"):
   * a small sheet on the keyboard with a task that doesn't exist yet (NewTaskDraft). Send (↑) or
   * Enter adds it; swiping it down, Back or a tap outside keeps it for the next new task.
   */
  let {
    open = $bindable(false),
    lists,
    tags,
    listId,
    place = null,
    defaultDue,
    draft = null,
    onadd,
  }: {
    open: boolean;
    /** All lists, the Inbox included */
    lists: List[];
    /** Every tag in use, for suggestions */
    tags: string[];
    /** Where the task goes unless another list is picked */
    listId: string;
    /** Where in that list; null: the top of its first section */
    place?: Place | null;
    /** The date a task without one gets (Today and Tomorrow) */
    defaultDue: Due | null;
    /** What it starts with (else empty) */
    draft?: QuickDraft | null;
    /** Adds it; may return the save (NewTaskDraft keeps what was written if it fails). */
    onadd: (task: NewTask) => unknown;
  } = $props();

  let card = $state<NewTaskDraft>();

  // Once the sheet's content is there (on the first open it mounts after `open` flips).
  $effect(() => {
    const c = card;
    if (open && c)
      untrack(() => {
        c.reset(!draft);
        if (draft) c.fill(draft);
      });
  });

  // Closed some other way than Enter or send (swiped down, Back, a tap outside): not added, but
  // kept for the next new task, wherever it starts (#lib/kept-draft; the trash button throws it
  // away). Dismissing is cancelling everywhere else, so it doesn't add here either (wXk8INeE).
  let wasOpen = false;
  $effect(() => {
    if (open) wasOpen = true;
    else if (wasOpen) {
      wasOpen = false;
      untrack(() => card?.keep('sheet closed'));
    }
  });
</script>

<!-- The keyboard was primed to overlay the page (see primeKeyboard); once the sheet has let go of
     the page resizing for it, back to normal. -->
<BottomSheet
  bind:open
  label={m.new_task()}
  class="px-4 pt-1"
  testid="new-task-sheet"
  onclosed={() => void tick().then(releaseKeyboard)}
>
  <!-- Added with the send button at the end of the bottom row (TaskDetailFooter) or Enter in the
       title; closing the sheet keeps it as a draft (above). -->
  <NewTaskDraft
    bind:this={card}
    {lists}
    {tags}
    {listId}
    {place}
    {defaultDue}
    {onadd}
    onadded={() => (open = false)}
    ondone={() => card?.submit()}
    oncancel={() => (open = false)}
    touch
  />
</BottomSheet>
