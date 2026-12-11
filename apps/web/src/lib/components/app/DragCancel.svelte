<script lang="ts">
  import X from '@lucide/svelte/icons/x';
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';

  /**
   * While a finger drags tasks: a Cancel target in the bottom left corner (where + dragged shows
   * the Inbox). Let go there, nothing moves; lit while it's over it (Drag hit-tests it).
   */
  const { drag } = getWorkspace();
</script>

<!-- (Quick edit open covers its corner: it steps aside meanwhile.) -->
{#if drag.dragging && drag.touch && !drag.columnIds && drag.quick !== 'open'}
  <div
    class={cn(
      'pointer-events-none fixed bottom-[max(1.5rem,calc(env(safe-area-inset-bottom)+0.75rem))] left-4 z-(--z-overlay) flex size-14 items-center justify-center rounded-full transition-colors',
      drag.overCancel
        ? 'bg-destructive text-white shadow-md'
        : 'border-muted-foreground/40 text-muted-foreground bg-background/90 border-[1.5px] border-dashed',
    )}
    data-testid="drag-cancel"
    data-active={drag.overCancel || undefined}
    role="img"
    aria-label={m.drag_cancel()}
  >
    <X class="size-6" />
  </div>
{/if}
