<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import { m } from '#lib/i18n.js';
  import type { List } from '#lib/tasks.js';
  import ListIcon from './ListIcon.svelte';
  import AreaIcon from './AreaIcon.svelte';
  import { showsAreas, sidebarAreas } from '#lib/areas.svelte.js';
  import { SHARED_WITH_YOU } from '@ensydo/core';
  import { menuParts, type MenuKind } from './menu-sheet/index.js';
  import type { Component, Snippet } from 'svelte';

  /**
   * The items of a Move to menu: the Inbox, then each area with its lists (an area's own menu once
   * there's more than one; never an area itself); a list with sections opens a menu of its own
   * with the list itself and its sections as plain lines under it (GbL1FWbG). The list the task
   * is in comes first, with its sections, above a hairline: the nearest move is one click.
   * `onpick(listId, section)`: section null is the list without a section. In a phone's sheet
   * (`kind` 'sheet', in a `MenuSheet`) a list's own menu is a sheet over it. `nowhere`: an item
   * for no list first (a routine's Only me), checked while `listId` is null; `sections` false: lists
   * only (a routine goes into a list, not a section); `trail`: what follows each list's name (a
   * routine's Share: its people). (Their icons and faces come from the caller: not on the start
   * path, where Move to is.)
   */
  let {
    kind = 'dropdown',
    lists,
    listId = null,
    section = null,
    current,
    nowhere,
    sections = true,
    trail,
    onpick,
  }: {
    kind?: MenuKind;
    lists: List[];
    /** Where the task is now (checked), if it's one task */
    listId?: string | null;
    section?: string | null;
    /** The list whose sections come first (the tasks' own; for several, the one they share) */
    current?: string | null;
    /** An item for no list, first */
    nowhere?: { label: string; icon: Component; onpick: () => void; testid?: string };
    /** Its lists' sections too (false: lists only) */
    sections?: boolean;
    /** After each list's name (the people it's shared with) */
    trail?: Snippet<[List]>;
    onpick: (listId: string, section: string | null) => void;
  } = $props();

  const P = $derived(menuParts(kind));
  /** The list whose sections come first: `current` if given, else the task's */
  const near = $derived(current === undefined ? listId : current);
  const nearList = $derived(lists.find((l) => l.id === near));
  const nearSections = $derived(sections ? (nearList?.sections ?? []) : []);
  const groups = $derived(sidebarAreas(lists));
  const inbox = $derived(lists.find((l) => l.inbox));
</script>

{#snippet name(l: List, shown?: string)}
  <ListIcon list={l} />
  <span class="flex-1 truncate">{shown || l.name || m.untitled()}</span>
  {@render trail?.(l)}
{/snippet}

<!-- A section: a plain line under its list, its name where the list's starts (GbL1FWbG, the
     user's sketch) -->
{#snippet indented(sectionName: string)}
  <span class="size-4 shrink-0" aria-hidden="true"></span>
  <span class="flex-1 truncate">{sectionName || m.untitled()}</span>
{/snippet}

{#snippet node(l: List, shown?: string)}
  {#if sections && l.sections.length}
    <P.Sub>
      <P.SubTrigger data-testid="move-list" data-list-id={l.id}>
        {@render name(l, shown)}
        {#if l.id === listId}<Check class="size-4" />{/if}
      </P.SubTrigger>
      <P.SubContent class="max-h-[60vh] min-w-48 overflow-y-auto">
        <P.Item onSelect={() => onpick(l.id, null)} data-testid="move-target">
          {@render name(l, shown)}
          {#if l.id === listId && (!section || !l.sections.some((s) => s.id === section))}
            <Check class="size-4" />
          {/if}
        </P.Item>
        {#each l.sections as s (s.id)}
          <P.Item onSelect={() => onpick(l.id, s.id)} data-testid="move-section">
            {@render indented(s.name)}
            {#if l.id === listId && s.id === section}<Check class="size-4" />{/if}
          </P.Item>
        {/each}
      </P.SubContent>
    </P.Sub>
  {:else}
    <P.Item onSelect={() => onpick(l.id, null)} data-testid="move-target" data-list-id={l.id}>
      {@render name(l, shown)}
      {#if l.id === listId}<Check class="size-4" />{/if}
    </P.Item>
  {/if}
{/snippet}

{#if nowhere}
  <P.Item onSelect={nowhere.onpick} data-testid={nowhere.testid ?? 'move-nowhere'}>
    <nowhere.icon />
    <span class="flex-1 truncate">{nowhere.label}</span>
    {#if listId === null}<Check class="size-4" />{/if}
  </P.Item>
  <P.Separator />
{/if}
{#if near && nearList && nearSections.length}
  <P.Item onSelect={() => onpick(near, null)} data-testid="move-near-list">
    {@render name(nearList)}
    {#if near === listId && (!section || !nearSections.some((s) => s.id === section))}
      <Check class="size-4" />
    {/if}
  </P.Item>
  {#each nearSections as s (s.id)}
    <P.Item onSelect={() => onpick(near, s.id)} data-testid="move-near">
      {@render indented(s.name)}
      {#if near === listId && s.id === section}<Check class="size-4" />{/if}
    </P.Item>
  {/each}
  <P.Separator />
{/if}
{#if inbox}{@render node(inbox)}{/if}
{#each groups as g (g.key)}
  {#if showsAreas(groups)}
    <P.Sub>
      <P.SubTrigger data-testid="move-area" data-area={g.key}>
        {#if g.area}<AreaIcon area={g.area} />{/if}
        <span class="flex-1 truncate"
          >{g.area?.name ||
            (g.key === SHARED_WITH_YOU ? m.area_shared_with_you() : m.area_default())}</span
        >
        {#if g.lists.some((x) => x.list.id === listId)}<Check class="size-4" />{/if}
      </P.SubTrigger>
      <P.SubContent class="max-h-[60vh] min-w-48 overflow-y-auto">
        {#each g.lists as x (x.list.id)}{@render node(x.list, x.name)}{/each}
      </P.SubContent>
    </P.Sub>
  {:else}
    {#each g.lists as x (x.list.id)}{@render node(x.list, x.name)}{/each}
  {/if}
{/each}
