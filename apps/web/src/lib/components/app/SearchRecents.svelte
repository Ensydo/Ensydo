<script lang="ts">
  import { m } from '#lib/i18n.js';
  import History from '@lucide/svelte/icons/history';
  import TaskCheckbox from './TaskCheckbox.svelte';
  import NoteMark from './NoteMark.svelte';
  import ListIcon from './ListIcon.svelte';
  import { TASK_CHECKBOX } from '#lib/checkbox.js';
  import { priority } from '#lib/priority.js';
  import { cn } from '#lib/utils.js';
  import { lastOpenTaskId } from '#lib/nav.svelte.js';
  import type { Item, NavItems } from '#lib/mobile-nav/items.svelte.js';

  /**
   * What Go to shows before anything is typed: your recent searches as one row of
   * chips, the recent tasks (opened or added, the newest first; the one opened last marked), the recent lists. The same
   * in the bar's card and in the search floating on the keyboard, so the second tap changes nothing
   * here (the list's sections are in the jump menu: Te60Nzzu). No lines between the groups: space
   * and a quiet label, as a list's sections. Its spacing
   * comes from `--fs-*` (the lab tunes them; defaults below).
   */
  let {
    items,
    searches,
    lit = () => false,
    onitem,
    onsearch,
  }: {
    items: NavItems;
    searches: string[];
    /** A row lit (the bar's card: the finger sliding up onto it) */
    lit?: (id: string) => boolean;
    onitem: (item: Item) => void;
    onsearch: (query: string) => void;
  } = $props();

  const lastOpen = $derived(lastOpenTaskId());
</script>

{#snippet row(item: Item)}
  {@const on = lit(item.id)}
  <button
    type="button"
    role="menuitem"
    class={cn(
      'fs-row text-row flex w-full shrink-0 items-center gap-2.5 rounded-xl px-2.5 text-left transition-colors duration-(--motion-fade)',
      on && 'bg-primary text-primary-foreground',
    )}
    data-nav-item={item.id}
    data-testid={item.task ? 'nav-recent-task' : 'nav-recent'}
    onclick={() => onitem(item)}
  >
    {#if item.list}
      <ListIcon
        list={item.list}
        class={cn('size-5', item.list.inbox && !item.list.color && 'text-inbox')}
      />
    {:else if item.task}
      <span class="grid size-5 shrink-0 place-items-center">
        {#if item.task.kind === 'note'}
          <NoteMark priority={item.task.priority} aria-label={m.note()} />
        {:else}
          <TaskCheckbox
            mark
            checked={!!item.task.completedAt}
            cancelled={item.task.cancelled}
            class={cn(
              TASK_CHECKBOX,
              item.task.priority &&
                !item.task.completedAt &&
                `${priority(item.task.priority).border} ${priority(item.task.priority).fill}`,
            )}
          />
        {/if}
      </span>
    {:else if item.icon}
      <item.icon class={cn('size-5 shrink-0', !on && item.iconClass)} />
    {/if}
    <span
      class={cn(
        'min-w-0 flex-1 truncate',
        item.task?.completedAt && !on && 'text-muted-foreground',
      )}>{item.label}</span
    >
    {#if item.task && item.task.id === lastOpen}
      <span class="shrink-0 text-xs opacity-60">{m.search_last_open()}</span>
    {:else if item.place}
      <span class="max-w-[35%] shrink-0 truncate text-xs opacity-60">{item.place}</span>
    {/if}
  </button>
{/snippet}

<div class="fs-body flex flex-col" data-testid="fs-recents">
  {#if searches.length}
    <div class="fs-chips flex gap-1.5 overflow-x-auto" data-testid="fs-searches">
      {#each searches as q (q)}
        <button
          type="button"
          class="fs-chip bg-fill-quiet text-meta flex shrink-0 items-center gap-1.5 rounded-full ps-2.5 pe-3"
          data-testid="fs-search"
          onclick={() => onsearch(q)}
        >
          <History class="text-muted-foreground size-3.5 shrink-0" />{q}
        </button>
      {/each}
    </div>
  {/if}
  {#if items.recentTaskItems.length}
    <div class="flex flex-col">
      <div class="fs-label text-muted-foreground truncate px-2.5 font-semibold">
        {m.nav_recent_tasks()}
      </div>
      {#each items.recentTaskItems as item (item.id)}{@render row(item)}{/each}
    </div>
  {/if}
  {#if items.recentItems.length}
    <div class="flex flex-col">
      <div class="fs-label text-muted-foreground truncate px-2.5 font-semibold">
        {m.nav_recent_lists()}
      </div>
      {#each items.recentItems as item (item.id)}{@render row(item)}{/each}
    </div>
  {/if}
</div>

<style>
  .fs-body {
    gap: var(--fs-group, 0.5rem);
  }
  .fs-row {
    height: var(--fs-row, 2.375rem);
  }
  .fs-label {
    font-size: var(--fs-label, 0.75rem);
    padding-top: var(--fs-label-top, 0.125rem);
    padding-bottom: var(--fs-label-bottom, 0.125rem);
  }
  .fs-chips {
    padding: 0.125rem 0.25rem;
    scrollbar-width: none;
  }
  .fs-chip {
    height: var(--fs-chip, 2rem);
  }
</style>
