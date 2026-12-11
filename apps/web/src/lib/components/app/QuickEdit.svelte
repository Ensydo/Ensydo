<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import Zap from '@lucide/svelte/icons/zap';
  import { motionIn, motionOut, preset } from '#lib/motion/runtime/transitions.js';
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';
  import { quickCurrent, quickGroups } from '#lib/workspace/quick-edit.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';

  /**
   * Quick edit (aflUdm3v): while a task is dragged, a target where the phone's bottom pill is
   * (on a desktop, at the bottom of the list pane). Held over it, it opens into the common
   * changes (When, Priority, Section or Move to, Complete); let go on one, only that changes.
   * Drag hit-tests it (`#aimQuick`) and applies the drop.
   */
  const { drag, data, nav, shell } = getWorkspace();
  const shown = $derived(drag.dragging && !drag.columnIds && !!drag.dragSource);
  const task = $derived(drag.dragSource ? data.view.tasks.get(drag.dragSource) : undefined);
  const groups = $derived(quickGroups(task, data.view.lists));
  const open = $derived(drag.quick === 'open');

  /** Desktop: the list pane's middle, as it was when the drag started */
  let pane = $state<{ left: number; width: number } | null>(null);
  $effect(() => {
    if (!shown || shell.phone) return;
    const r = document.querySelector('main')?.getBoundingClientRect();
    pane = r ? { left: r.left, width: r.width } : null;
  });
</script>

{#snippet option(id: string, label: string, tint?: string)}
  {@const current = quickCurrent(task, id, nav.today)}
  {@const over = drag.quickTarget === id}
  <span
    class={cn(
      'flex h-9 min-w-0 items-center justify-center truncate rounded-pill border px-3 text-sm transition-colors',
      over
        ? current
          ? 'border-border bg-muted text-muted-foreground'
          : 'border-state bg-state text-state-foreground'
        : current
          ? 'text-subtle-foreground border-dashed'
          : cn('bg-background', tint),
    )}
    data-quick={id}
    data-probe="quick:{id}"
    data-current={current || undefined}
    data-over={over || undefined}
  >
    <!-- Both words in one cell, the other one hidden: the chip keeps its width when the task
         over it already has this ("It already is") and the options don't wrap anew. -->
    <span class="grid min-w-0 *:col-start-1 *:row-start-1 *:truncate">
      <span class={cn(over && current && 'invisible')}>{label}</span>
      {#if current}
        <span class={cn(!over && 'invisible')}>{m.quick_already()}</span>
      {/if}
    </span>
  </span>
{/snippet}

{#if shown}
  <div
    class={cn(
      'pointer-events-none fixed z-(--z-overlay) flex justify-center px-4',
      shell.phone
        ? 'inset-x-0 bottom-[max(var(--pill-bottom,22px),calc(env(safe-area-inset-bottom)+0.75rem))]'
        : 'bottom-6',
    )}
    style:left={!shell.phone && pane ? `${pane.left}px` : undefined}
    style:width={!shell.phone && pane ? `${pane.width}px` : undefined}
    in:motionIn={{ preset: preset('fade') }}
    out:motionOut={{ preset: preset('fade') }}
  >
    <div
      class={cn(
        'text-foreground flex flex-col items-center overflow-hidden border-[1.5px] shadow-lg transition-[background-color,border-color] duration-(--motion-fade)',
        open
          ? 'bg-popover w-[min(22rem,calc(100vw-2rem))] rounded-sheet border-transparent p-3'
          : drag.quick === 'hover'
            ? 'border-state bg-selection h-14 rounded-full px-6'
            : 'border-muted-foreground/40 bg-background/90 h-14 rounded-full border-dashed px-6',
      )}
      data-testid="quick-edit"
      data-state={drag.quick}
      role="img"
      aria-label={m.quick_edit()}
    >
      {#if open}
        <div class="flex w-full flex-col gap-3" in:motionIn={{ preset: preset('fade') }}>
          {#each groups as g (g.name)}
            <div>
              <p class="text-muted-foreground mb-1.5 px-1 text-xs font-medium">{g.name}</p>
              <div class="flex flex-wrap gap-1.5">
                {#each g.options as o (o.id)}{@render option(o.id, o.label, o.tint)}{/each}
              </div>
            </div>
          {/each}
          <span
            class={cn(
              'flex h-10 items-center justify-center gap-2 rounded-pill border text-sm font-medium transition-colors',
              drag.quickTarget === 'done'
                ? 'border-success bg-success text-white'
                : 'border-success/40 text-success',
            )}
            data-quick="done"
            data-over={drag.quickTarget === 'done' || undefined}
          >
            <Check class="size-4" />{m.quick_complete()}
          </span>
        </div>
      {:else}
        <span class="flex h-full items-center gap-2 text-sm font-medium">
          <Zap class="size-4" />{m.quick_edit()}
        </span>
      {/if}
    </div>
  </div>
{/if}
