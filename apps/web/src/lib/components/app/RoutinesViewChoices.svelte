<script lang="ts">
  import AlignLeft from '@lucide/svelte/icons/align-left';
  import { Switch } from '#lib/components/ui/switch/index.js';
  import { ROUTINES_DAYS, type RoutinesDays } from '#lib/routines-days.js';
  import { m } from '#lib/i18n.js';
  import { prefs } from '#lib/prefs.svelte.js';
  import { segmentGlide } from '#lib/segment-glide.js';
  import type { RoutinesGroupBy } from '#lib/routine-groups.js';

  /**
   * The Routines page's View choices (PPEBEJPI), this device's: grouped by category or list, the table's days (Auto as many as
   * fit, or that many, scrolling sideways) and the descriptions on cards and rows. In the desktop's
   * View popover and the phones' View sheet.
   */
  let { table }: { /** The Table view is shown: its days can be picked */ table: boolean } =
    $props();

  const dayLabel = (d: RoutinesDays) => (d === 'auto' ? m.view_days_auto() : d);
  const groupings: { by: RoutinesGroupBy; label: () => string }[] = [
    { by: 'category', label: m.routines_group_categories },
    { by: 'list', label: m.routines_group_lists },
  ];
</script>

<!-- Grouped by the user's categories (the default) or by list (2026-12-04 decision) -->
<div class="flex flex-col gap-1">
  <h3 class="text-muted-foreground px-0.5 text-xs font-medium" id="routines-view-group">
    {m.routines_group_by()}
  </h3>
  <div
    class="segmented grid grid-cols-2"
    role="radiogroup"
    aria-labelledby="routines-view-group"
    data-testid="routines-view-group"
    {@attach segmentGlide}
  >
    {#each groupings as g (g.by)}
      <button
        type="button"
        role="radio"
        aria-checked={prefs.routinesGroupBy.current === g.by}
        class="segment"
        data-value={g.by}
        onclick={() => (prefs.routinesGroupBy.current = g.by)}
      >
        <span class="truncate">{g.label()}</span>
      </button>
    {/each}
  </div>
</div>

{#if table}
  <div class="flex flex-col gap-1">
    <h3 class="text-muted-foreground px-0.5 text-xs font-medium" id="routines-view-days">
      {m.view_days()}
    </h3>
    <div
      class="segmented grid grid-cols-4"
      role="radiogroup"
      aria-labelledby="routines-view-days"
      data-testid="routines-view-days"
      {@attach segmentGlide}
    >
      {#each ROUTINES_DAYS as d (d)}
        <button
          type="button"
          role="radio"
          aria-checked={prefs.routinesDays.current === d}
          class="segment"
          onclick={() => (prefs.routinesDays.current = d)}
        >
          <span class="truncate">{dayLabel(d)}</span>
        </button>
      {/each}
    </div>
  </div>
{/if}
<label class="flex h-9 cursor-pointer items-center justify-between gap-2.5 px-0.5 text-sm">
  <span class="flex items-center gap-2">
    <AlignLeft class="text-muted-foreground size-4" />{m.view_description()}
  </span>
  <Switch
    checked={prefs.routinesDescriptions.current}
    onCheckedChange={(on) => (prefs.routinesDescriptions.current = on)}
    data-testid="routines-view-description"
  />
</label>
