<script lang="ts">
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import Eye from '@lucide/svelte/icons/eye';
  import EyeOff from '@lucide/svelte/icons/eye-off';
  import Focus from '@lucide/svelte/icons/focus';
  import NotebookText from '@lucide/svelte/icons/notebook-text';
  import Shapes from '@lucide/svelte/icons/shapes';
  import SquareCheck from '@lucide/svelte/icons/square-check';
  import Repeat from '@lucide/svelte/icons/repeat';
  import { chip } from '#lib/chip.js';
  import { m } from '#lib/i18n.js';
  import { tip } from '#lib/tip.js';
  import { cn } from '#lib/utils.js';
  import * as Popover from '#lib/components/ui/popover/index.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import type { ItemKind } from '#lib/workspace/filter.svelte.js';
  import SheetMenu from './SheetMenu.svelte';

  /**
   * The filter bar's Types (EyelGWYA): in a list holding more than one kind (tasks, notes,
   * routines), one chip offering the kinds it holds, each with how many there are, an icon-only
   * focus (only this kind shows; again: all do) and an eye (hides it, or shows it again). A menu
   * on desktop, a sheet on phones; both stay open. The chip says what's left out: "Notes only",
   * "Not Routines".
   */
  let {
    options,
    phone,
  }: {
    /** The kinds the list holds (a hidden one stays, so it can be shown again) */
    options: { kind: ItemKind; count: number }[];
    phone: boolean;
  } = $props();
  const { filter } = getWorkspace();

  const ICONS = { task: SquareCheck, note: NotebookText, habit: Repeat } as const;
  const name = (k: ItemKind) =>
    k === 'task'
      ? m.filter_kind_tasks()
      : k === 'note'
        ? m.filter_kind_notes()
        : m.filter_kind_habits();

  let sheetOpen = $state(false);
  const present = $derived(options.map((o) => o.kind));
  const hidden = $derived(present.filter((k) => filter.hiddenKinds.has(k)));
  const shown = $derived(present.filter((k) => !filter.hiddenKinds.has(k)));
  const on = $derived(hidden.length > 0);
  const face = $derived(
    !on
      ? m.filter_types()
      : shown.length === 1
        ? m.filter_kind_only({ name: name(shown[0]!) })
        : shown.length === 0
          ? m.filter_kind_none()
          : m.filter_not({ name: hidden.map(name).join(', ') }),
  );

  const chipClass = $derived(
    cn(
      chip(phone),
      'focus-ring cursor-pointer',
      on ? 'bg-accent text-foreground' : 'text-muted-foreground bg-transparent',
    ),
  );
  const iconButton = $derived(
    cn(
      'focus-ring text-muted-foreground hover:text-foreground hover:bg-accent flex shrink-0 items-center justify-center rounded-md',
      phone ? 'size-10 [&_svg]:size-5' : 'size-7 [&_svg]:size-4',
    ),
  );
</script>

{#snippet chipFace()}
  <Shapes class="shrink-0" aria-hidden="true" />
  <span class="truncate">{face}</span>
  <ChevronDown class="size-3.5 shrink-0 opacity-50" aria-hidden="true" />
{/snippet}

{#snippet rows()}
  {#each options as o (o.kind)}
    {@const Icon = ICONS[o.kind]}
    {@const off = filter.hiddenKinds.has(o.kind)}
    {@const only = filter.isOnlyKind(o.kind, present)}
    {@const label = name(o.kind)}
    <div
      class={cn('flex items-center gap-1', phone ? 'min-h-12 ps-3 pe-1' : 'min-h-8 ps-2')}
      data-testid="kind-filter-row"
      data-kind={o.kind}
      data-hidden={off || undefined}
    >
      <Icon
        class={cn('text-muted-foreground shrink-0', phone ? 'size-5' : 'size-4')}
        aria-hidden="true"
      />
      <span
        class={cn(
          'min-w-0 flex-1 truncate ps-1.5',
          phone ? 'text-base' : 'text-sm',
          off && 'text-muted-foreground line-through',
        )}>{label}</span
      >
      <span
        class={cn(
          'text-muted-foreground shrink-0 pe-1.5 tabular-nums',
          phone ? 'text-sm' : 'text-xs',
        )}
        data-testid="kind-filter-count">{o.count}</span
      >
      <button
        type="button"
        class={cn(iconButton, only && 'bg-accent text-foreground')}
        aria-pressed={only}
        aria-label={m.filter_kind_focus({ name: label })}
        {...tip(only ? m.filter_kind_all() : m.filter_kind_focus({ name: label }))}
        data-testid="kind-filter-focus"
        onclick={() => filter.focusKind(o.kind, present)}
      >
        <Focus aria-hidden="true" />
      </button>
      <button
        type="button"
        class={cn(iconButton, off && 'text-foreground')}
        aria-pressed={off}
        aria-label={m.filter_kind_hide({ name: label })}
        {...tip(off ? m.filter_kind_show({ name: label }) : m.filter_kind_hide({ name: label }))}
        data-testid="kind-filter-eye"
        onclick={() => filter.toggleKind(o.kind)}
      >
        {#if off}<EyeOff aria-hidden="true" />{:else}<Eye aria-hidden="true" />{/if}
      </button>
    </div>
  {/each}
{/snippet}

{#if phone}
  <button
    type="button"
    class={chipClass}
    aria-haspopup="dialog"
    data-testid="kind-filter"
    data-on={on || undefined}
    onclick={() => (sheetOpen = true)}
  >
    {@render chipFace()}
  </button>
  <SheetMenu bind:open={sheetOpen} title={m.filter_types()} testid="kind-filter-sheet">
    {@render rows()}
  </SheetMenu>
{:else}
  <Popover.Root>
    <Popover.Trigger class={chipClass} data-testid="kind-filter" data-on={on || undefined}>
      {@render chipFace()}
    </Popover.Trigger>
    <Popover.Content class="w-60 gap-0 p-1" align="start" data-testid="kind-filter-menu">
      {@render rows()}
    </Popover.Content>
  </Popover.Root>
{/if}
