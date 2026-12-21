<script lang="ts">
  import { DragDropProvider } from '@dnd-kit/svelte';
  import { move as moveIds } from '@dnd-kit/helpers';
  import GripVertical from '@lucide/svelte/icons/grip-vertical';
  import Layers from '@lucide/svelte/icons/layers';
  import Users from '@lucide/svelte/icons/users';
  import { SHARED_WITH_YOU, type AreaGroup } from '@ensydo/kernel';
  import type { Attachment } from 'svelte/attachments';
  import { areaListDrag } from '#lib/area-drag.svelte.js';
  import { areaName } from '#lib/area-rows.js';
  import { ownsList, showsAreas, sidebarAreas } from '#lib/areas.svelte.js';
  import { m } from '#lib/i18n.js';
  import type { List, View } from '#lib/tasks.js';
  import { cn } from '#lib/utils.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import AreaDrop from './AreaDrop.svelte';
  import AreaIcon from './AreaIcon.svelte';
  import BottomSheet from './BottomSheet.svelte';
  import GripSortable from './GripSortable.svelte';
  import ListIcon from './ListIcon.svelte';

  /**
   * Phones' Arrange (Places, beside New): the sidebar's dragging for a thumb. The areas with their
   * lists, each dragged by its grip: a list among its area's lists, into another area or onto an
   * area's heading (the sidebar's rules, lib/area-drag); an area among your areas. "Personal"
   * before it's made and "Shared with you" stay where they are, as do areas that aren't yours.
   */
  let { open = $bindable(false), view }: { open: boolean; view: View } = $props();

  const { lists: listActions } = getWorkspace();
  const groups = $derived(sidebarAreas(view.lists));
  const headings = $derived(showsAreas(groups));

  const listDrag = areaListDrag({
    groups: () => groups,
    lists: () => view.lists,
    onmove: (list, to, before, index) => listActions.moveToArea(list, to, before, index),
  });

  /** An area's block as a sortable (not a list's ID, nor its heading's drop target's) */
  const block = (key: string) => `area-block:${key}`;
  /** The areas that move: your own (a list from before areas with lists in it too) */
  const movable = $derived(groups.filter((g) => g.area && ownsList(g.area.id)));
  /** Their blocks' IDs in order while one is dragged, until the new order shows */
  let areaOrder = $state<string[] | null>(null);
  let areaDragging = false;
  $effect(() => {
    const now = JSON.stringify(movable.map((g) => block(g.key)));
    if (areaOrder && !areaDragging && now === JSON.stringify(areaOrder)) areaOrder = null;
  });
  /** The groups as shown, each with its index among the movable ones (-1: stays put) */
  const shown = $derived.by(() => {
    const byBlock = new Map(movable.map((g) => [block(g.key), g]));
    const order = areaOrder ?? movable.map((g) => block(g.key));
    const moved = order.flatMap((b) => byBlock.get(b) ?? []);
    let i = 0;
    return groups.map((g) =>
      byBlock.has(block(g.key)) ? { g: moved[i]!, index: i++ } : { g, index: -1 },
    );
  });

  const isArea = (e: { operation: { source: { type?: unknown } | null } }) =>
    e.operation.source?.type === 'area-block';
</script>

{#snippet grip(attach: Attachment<HTMLElement>, name: string)}
  <!-- Only the grip drags (the rest scrolls the sheet); a drag starts as soon as it moves. -->
  <span
    {@attach attach}
    class="text-muted-foreground -mr-1 flex size-11 shrink-0 touch-none items-center justify-center rounded-control"
    aria-label={m.arrange_move({ name })}
    data-grip
    data-sheet-no-drag
    data-testid="arrange-grip"
  >
    <GripVertical class="size-5" />
  </span>
{/snippet}

{#snippet heading(g: AreaGroup<List>, gripAttach?: Attachment<HTMLElement>)}
  {@const name = areaName(g)}
  <AreaDrop id={g.key}>
    {#snippet children(attach, over)}
      <div
        {@attach attach}
        class={cn(
          'flex h-12 items-center gap-2.5 rounded-control pl-2.5 text-row font-semibold',
          over && 'ring-ring ring-2 ring-inset',
        )}
        data-testid="arrange-area-name"
      >
        {#if g.area}
          {#if g.legacy}<ListIcon list={g.area} />{:else}<AreaIcon area={g.area} />{/if}
        {:else if g.key === SHARED_WITH_YOU}
          <Users class="text-muted-foreground size-5" />
        {:else}
          <Layers class="text-muted-foreground size-5" />
        {/if}
        <span class="min-w-0 flex-1 truncate">{name}</span>
        {#if gripAttach}{@render grip(gripAttach, name)}{/if}
      </div>
    {/snippet}
  </AreaDrop>
{/snippet}

{#snippet lists(g: AreaGroup<List>)}
  <div class={cn('flex flex-col', headings && 'pl-4')} data-testid="arrange-lists">
    {#each listDrag.shownIn(g) as x, i (x.list.id)}
      <GripSortable id={x.list.id} index={i} group={g.key} type="area-list">
        {#snippet children(attach, gripAttach, dragging)}
          {@const name = x.name || m.untitled()}
          <div
            {@attach attach}
            class={cn(
              'flex h-12 items-center gap-2.5 rounded-control pl-2.5 text-row',
              dragging && 'bg-popover shadow-lg',
            )}
            data-testid="arrange-list"
            data-list={x.list.id}
          >
            <ListIcon list={x.list} />
            <span class="min-w-0 flex-1 truncate">{name}</span>
            {@render grip(gripAttach, name)}
          </div>
        {/snippet}
      </GripSortable>
    {/each}
  </div>
{/snippet}

{#snippet area(
  g: AreaGroup<List>,
  attach?: Attachment<HTMLElement>,
  gripAttach?: Attachment<HTMLElement>,
  dragging = false,
)}
  <section
    {@attach attach}
    class={cn('rounded-surface not-first:mt-2', dragging && 'bg-popover shadow-lg')}
    aria-label={headings ? areaName(g) : m.nav_lists()}
    data-testid="arrange-area"
    data-area={g.key}
  >
    {#if headings}{@render heading(g, gripAttach)}{/if}
    {@render lists(g)}
  </section>
{/snippet}

<BottomSheet bind:open label={m.arrange_title()} testid="arrange-sheet">
  <div class="flex shrink-0 items-center gap-2 pt-1 pr-3 pb-2 pl-5">
    <h2 class="min-w-0 flex-1 truncate text-base font-semibold">{m.arrange_title()}</h2>
    <button
      type="button"
      class="text-primary-text h-9 rounded-control px-3 text-row font-medium"
      data-testid="arrange-done"
      onclick={() => (open = false)}>{m.action_done()}</button
    >
  </div>
  <div
    class="flex min-h-0 flex-col overflow-y-auto overscroll-contain px-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
    data-sheet-scroll
  >
    <DragDropProvider
      onDragStart={(e, manager) => {
        if (!isArea(e)) return listDrag.onDragStart?.(e, manager);
        areaDragging = true;
        areaOrder = movable.map((g) => block(g.key));
      }}
      onDragOver={(e, manager) => {
        if (!isArea(e)) return listDrag.onDragOver?.(e, manager);
        if (areaOrder) areaOrder = moveIds(areaOrder, e);
      }}
      onDragEnd={(e, manager) => {
        if (!isArea(e)) return listDrag.onDragEnd?.(e, manager);
        areaDragging = false;
        const id = String(e.operation.source?.id);
        const g = movable.find((x) => block(x.key) === id);
        const index = areaOrder?.indexOf(id) ?? -1;
        const areas = movable.map((x) => x.area!);
        if (e.canceled || !g?.area || index < 0 || areas.indexOf(g.area) === index)
          return void (areaOrder = null);
        void listActions.moveArea(g.area, areas, index);
      }}
    >
      {#each shown as s (s.g.key)}
        {#if headings && s.index >= 0}
          <GripSortable id={block(s.g.key)} index={s.index} type="area-block">
            {#snippet children(attach, gripAttach, dragging)}
              {@render area(s.g, attach, gripAttach, dragging)}
            {/snippet}
          </GripSortable>
        {:else}
          {@render area(s.g)}
        {/if}
      {/each}
    </DragDropProvider>
  </div>
</BottomSheet>
