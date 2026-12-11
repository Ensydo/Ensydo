<script lang="ts">
  import { afterClose } from '#lib/back.svelte.js';
  import { m } from '#lib/i18n.js';
  import type { Item } from '#lib/mobile-nav/items.svelte.js';
  import SheetMenu from './SheetMenu.svelte';
  import SheetMenuItem from './SheetMenuItem.svelte';
  import ViewCardOptions from './ViewCardOptions.svelte';
  import Lazy from './Lazy.svelte';
  import { routinesViewChoicesPart } from './routine-parts.js';

  /**
   * Phones: the list header's View, a normal sheet (IcyrKPKB: "list view
   * options should open as a normal sheet - not from the bottom nav pill"). In Tasks the desktop's
   * View options (ViewCardOptions) and Filter at the foot; in Habits its views, in Calendar its
   * ranges (`items`: the bar's viewMenuItems).
   */
  let {
    open = $bindable(false),
    title,
    tasks,
    routines = null,
    items,
  }: {
    open: boolean;
    title: string;
    /** Tasks: the view's options; else the tool's views */
    tasks: boolean;
    /** Routines: its choices under the views (`table`: the Table view is shown) */
    routines?: { table: boolean } | null;
    items: Item[];
  } = $props();

  /**
   * A view shows at once; Filter, which opens a field with a Back entry of its own, waits until
   * this sheet's entry has gone.
   */
  function run(item: Item) {
    if (item.toggle) return item.run();
    open = false;
    if (item.id === 'view-filter') void afterClose(item.run);
    else item.run();
  }
</script>

<SheetMenu
  bind:open
  title={title || m.view_options()}
  testid="view-sheet"
  width={tasks ? 'min(22rem, calc(100vw - 1.5rem))' : undefined}
>
  {#if tasks}
    <ViewCardOptions part="options" />
  {/if}
  {#each items as item (item.id)}
    {#if item.apart}<div class="bg-border mx-4 my-1.5 h-px" role="separator"></div>{/if}
    <SheetMenuItem testid="view-sheet-{item.id}" checked={item.on} onclick={() => run(item)}>
      {#snippet icon()}{#if item.icon}<item.icon />{/if}{/snippet}
      {item.label}
    </SheetMenuItem>
  {/each}
  {#if routines}
    <div class="bg-border mx-4 my-1.5 h-px" role="separator"></div>
    <div class="flex flex-col gap-1 px-4 pb-1">
      <Lazy part={routinesViewChoicesPart}>
        {#snippet children(RoutinesViewChoices)}<RoutinesViewChoices
            table={routines.table}
          />{/snippet}
      </Lazy>
    </div>
  {/if}
  {#if tasks}
    <!-- Last: between More and Filter it read as describing the filter (A36) -->
    <ViewCardOptions part="defaults" />
  {/if}
</SheetMenu>
