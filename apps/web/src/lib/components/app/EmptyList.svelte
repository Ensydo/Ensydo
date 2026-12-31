<script lang="ts">
  import { Button } from '#lib/components/ui/button/index.js';
  import { Kbd } from '#lib/components/ui/kbd/index.js';
  import { m } from '#lib/i18n.js';
  import { emptyHint } from '#lib/motion.svelte.js';
  import { tips } from '#lib/tips.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import Plus from '@lucide/svelte/icons/plus';
  import { guide } from '#lib/guide.svelte.js';

  /**
   * A list without tasks: a title, one muted line and at most one button (as EmptyState; no
   * picture; nothing else since the calmer first start, NDThBpTl). Phones say in words where the + is (no arrow: it pointed at empty space);
   * elsewhere New task writes it right here, as T does. Get started waits for the first task,
   * and tips come when they're due, not here. No Add section or Show as board here (confusing
   * for someone new; one button).
   */
  const { nav, shell, lists, addBar } = getWorkspace();
  const list = $derived(nav.list);
  /** The guide's first beat (X6hx668Y): EmptyGuide, loaded only then */
  const guiding = $derived(guide.beat === 'add' && !!list?.inbox);

  function newTask() {
    const place = { section: null };
    // Added with the mouse, as from an "Add a task" row: T does it from anywhere (tips.svelte.ts).
    tips.slow('add-key');
    void addBar.openNewCardNear(place);
  }
</script>

<div
  class="flex flex-col items-center gap-3 pt-20 pb-8 text-center"
  data-testid="empty-list"
  in:emptyHint|global
>
  {#if list?.kind === 'area'}
    <!-- An area holds lists, not tasks: its first list is made here. -->
    <p class="text-row font-semibold" data-testid="empty-area">{m.area_lists_empty()}</p>
    {#if !nav.lookOnly}
      <Button
        size="sm"
        onclick={() => {
          lists.creatingIn = list.id;
          lists.creating = true;
        }}
        data-testid="empty-area-new-list"
      >
        <Plus />{m.area_new_list()}
      </Button>
    {/if}
  {:else if guiding}
    {#await import('./EmptyGuide.svelte') then G}<G.default onnew={newTask} />{/await}
  {:else}
    <p class="text-row font-semibold">
      {list?.inbox ? m.empty_list_inbox() : nav.notebook ? m.empty_notes() : m.empty_list()}
    </p>
    {#if nav.lookOnly}
      <!-- Only to look at (TZUZD20X): nothing can be added here. -->
    {:else if shell.phone}
      <!-- The + below is the way to add: this only points at it. -->
      <p class="text-muted-foreground -mt-2 max-w-sm text-sm text-balance" data-testid="empty-plus">
        {nav.notebook ? m.empty_plus_note() : m.empty_plus_any()}
      </p>
    {:else}
      <Button size="sm" onclick={newTask} data-testid="empty-new-task">
        <Plus />{nav.notebook ? m.new_note() : m.new_task()}
        <Kbd variant="on-primary" class="ms-1 pointer-coarse:hidden">{nav.notebook ? 'N' : 'T'}</Kbd
        >
      </Button>
    {/if}
  {/if}
</div>
