<script lang="ts">
  import * as Sheet from '#lib/components/ui/sheet/index.js';
  import { m } from '#lib/i18n.js';
  import { usedColors } from '#lib/lists.js';
  import { scrollFade } from '#lib/scroll-fade.js';
  import type { Habit } from '#lib/tasks.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import BottomSheet from './BottomSheet.svelte';
  import { part } from '#lib/lazy.svelte.js';
  import Lazy from './Lazy.svelte';
  import OpenHabit from './OpenHabit.svelte';
  import RoutineAsk from './RoutineAsk.svelte';

  /**
   * A habit's details, editor and Move to a list, over whatever is shown (HabitUi): on phones its
   * details are a sheet, everywhere (the Habits page too); on desktop beside the list in the
   * details card (DetailCard), or in a sheet from the right where there's no room for one. The
   * Habits page shows them in its own panel on desktop.
   */
  /** Share (or Move to a list): loads on first use, it isn't needed for the first screen */
  const moveDialogPart = part(() => import('./HabitMoveDialog.svelte'));
  /** The editor: H opens it, so among the first loaded ahead */
  const editorPart = part(() => import('./HabitEditor.svelte'), { first: true });
  const ws = getWorkspace();
  const { habits, shell } = ws;
  const phone = $derived(shell.phone);
  const open = $derived(habits.open);
  /** The habit in the sheet, kept while it slides away */
  let sheetHabit = $state<Habit | null>(null);
  $effect(() => {
    if (open) sheetHabit = open;
  });
  /** Desktop without room for the card beside the list */
  const sideSheet = $derived(!phone && !!open && !shell.habitPane);
</script>

{#if phone}
  <BottomSheet
    bind:open={
      () => !!open,
      (o) => {
        if (!o) habits.openId = null;
      }
    }
    detents
    label={m.habit_details()}
    class="px-4"
    testid="habit-sheet"
    onclosed={() => {
      if (!habits.open) sheetHabit = null;
    }}
  >
    {#if sheetHabit}
      <div class="overflow-y-auto pt-2 pb-safe-6" data-sheet-scroll {@attach scrollFade}>
        <OpenHabit habit={sheetHabit} all={!habits.onPage} />
      </div>
    {/if}
  </BottomSheet>
{:else}
  <Sheet.Root
    open={sideSheet}
    onOpenChange={(o) => {
      if (!o) habits.openId = null;
    }}
  >
    <Sheet.Content
      side="right"
      class="w-full overflow-y-auto p-6 sm:max-w-md"
      showCloseButton={false}
      data-testid="habit-side-sheet"
    >
      <Sheet.Title class="sr-only">{m.habit_details()}</Sheet.Title>
      {#if sheetHabit}
        <OpenHabit habit={sheetHabit} panel all />
      {/if}
    </Sheet.Content>
  </Sheet.Root>
{/if}

<Lazy part={moveDialogPart} when={!!habits.moving}>
  {#snippet children(HabitMoveDialog)}
    <HabitMoveDialog
      habit={habits.moving}
      lists={habits.lists}
      {phone}
      preset={habits.movingTo?.listId}
      onshare={(plan, mode, opts) =>
        habits.moving && void habits.shareWith(habits.moving, plan, mode, opts)}
      onclose={habits.moveClosed}
    />
  {/snippet}
</Lazy>

<Lazy
  part={editorPart}
  when={!!habits.editing || habits.creating}
  keys={{
    cancel: habits.editorClosed,
    text: habits.creating ? { get: () => habits.typed, set: (t) => (habits.typed = t) } : undefined,
  }}
>
  {#snippet children(HabitEditor)}
    <HabitEditor
      habit={habits.editing}
      creating={habits.creating}
      {phone}
      categories={ws.data.view.habitCategories}
      newCategory={habits.newCategory}
      lists={habits.lists}
      newList={habits.newList}
      typed={habits.typed}
      usedColors={usedColors(ws.data.view)}
      onsave={habits.save}
      onclose={habits.editorClosed}
    />
  {/snippet}
</Lazy>

<RoutineAsk />
