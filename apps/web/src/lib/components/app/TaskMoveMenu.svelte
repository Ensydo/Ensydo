<script lang="ts">
  import ArrowRight from '@lucide/svelte/icons/arrow-right';
  import { m } from '#lib/i18n.js';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import MoveToMenu from './MoveToMenu.svelte';
  import ListIcon from './ListIcon.svelte';
  import type { DetailProps } from '#lib/task-detail/props.js';
  import type { DetailState } from '#lib/task-detail/state.svelte.js';
  import type { EditBuffer } from '#lib/task-detail/edit-buffer.svelte.js';

  /**
   * Desktop: a task's Move to menu (in a `DropdownMenu.Root`), from its bottom row's place or its
   * move button (fIfRS3I6). Opened away from its list (`onlocate`), "Show in <list> →" first: it
   * replaced the line of its own above the title.
   */
  let {
    p,
    d,
    edit,
    align,
    side,
  }: {
    p: DetailProps;
    d: DetailState;
    edit: EditBuffer;
    align: 'start' | 'end';
    side: 'top' | 'bottom';
  } = $props();
</script>

<DropdownMenu.Content {align} {side} class="min-w-48" data-testid="move-menu">
  {#if p.onlocate && !p.draft}
    <DropdownMenu.Item
      data-testid="detail-locate"
      onSelect={() => {
        edit.flush();
        p.onlocate!();
      }}
    >
      {#if d.taskList}<ListIcon list={d.taskList} />{/if}
      <span class="flex-1 truncate">{m.details_show_in({ list: d.listName })}</span>
      <ArrowRight />
    </DropdownMenu.Item>
    <DropdownMenu.Separator />
  {/if}
  <MoveToMenu
    lists={p.lists}
    listId={p.task.listId}
    section={d.taskSection?.id ?? null}
    onpick={(listId, section) => {
      edit.flush();
      if (p.draft && listId === p.task.listId) p.onchange(p.task.id, { section });
      else p.onmove(listId, section);
    }}
  />
</DropdownMenu.Content>
