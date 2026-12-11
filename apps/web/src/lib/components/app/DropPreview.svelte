<script lang="ts">
  import CalendarDays from '@lucide/svelte/icons/calendar-days';
  import CornerDownRight from '@lucide/svelte/icons/corner-down-right';
  import Flag from '@lucide/svelte/icons/flag';
  import Moon from '@lucide/svelte/icons/moon';
  import Pin from '@lucide/svelte/icons/pin';
  import Rows3 from '@lucide/svelte/icons/rows-3';
  import TagIcon from '@lucide/svelte/icons/tag';
  import { priority } from '#lib/priority.js';
  import type { DropChip } from '#lib/workspace/group-drop.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import ListIcon from './ListIcon.svelte';

  /**
   * Under the dragged task: what letting go here changes (rUfbJOtm), as chips. Out of the copy's
   * box (absolute), so the copy keeps its size; it fades as the chips come and go.
   */
  let { chips }: { chips: DropChip[] } = $props();

  const { data } = getWorkspace();
  const ICONS = {
    day: CalendarDays,
    priority: Flag,
    tag: TagIcon,
    evening: Moon,
    section: Rows3,
    parent: CornerDownRight,
    pin: Pin,
  } as const;
</script>

<div
  class={[
    'pointer-events-none absolute inset-x-0 top-full flex flex-wrap gap-1 ps-7 pt-1.5 transition-opacity duration-(--motion-fade)',
    !chips.length && 'opacity-0',
  ]}
  data-testid="drop-preview"
  aria-live="polite"
>
  {#each chips as c (c.kind + c.text + (c.off ? '-' : ''))}
    {@const list = c.listId ? data.view.lists.find((l) => l.id === c.listId) : undefined}
    <span
      class="bg-popover text-popover-foreground rounded-pill inline-flex h-6 max-w-[16rem] items-center gap-1 border px-2 text-xs font-medium shadow-sm [&_svg]:size-3.5 [&_svg]:shrink-0"
      data-drop-chip={c.kind}
    >
      {#if c.kind === 'list'}
        {#if list}<ListIcon {list} class="size-3.5" />{/if}
      {:else}
        {@const Icon = ICONS[c.kind]}
        <Icon
          class={c.kind === 'priority' ? priority(c.priority ?? 0).text : 'text-muted-foreground'}
        />
      {/if}
      <span class={['truncate', c.off && 'text-muted-foreground line-through']}>
        {c.kind === 'tag' ? `#${c.text}` : c.text}
      </span>
    </span>
  {/each}
</div>
