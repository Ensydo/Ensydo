<script lang="ts">
  import Settings2 from '@lucide/svelte/icons/settings-2';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as Popover from '#lib/components/ui/popover/index.js';
  import type { ListWidth } from '#lib/appearance.js';
  import { m } from '#lib/i18n.js';
  import { segmentGlide } from '#lib/segment-glide.js';
  import { tip } from '#lib/tip.js';
  import Lazy from './Lazy.svelte';
  import { routinesViewChoicesPart } from './routine-parts.js';

  /**
   * Desktop, the Habits page's View options, as a list's (ViewOptions): how wide the page runs,
   * the table's days and the descriptions (RoutinesViewChoices). (The history's view is the
   * header's switch beside it.)
   */
  let {
    width,
    onwidth,
    table,
  }: {
    width: ListWidth;
    onwidth: (v: ListWidth) => void;
    /** The Table view is shown */
    table: boolean;
  } = $props();

  let open = $state(false);
  const WIDTHS: { value: ListWidth; label: () => string }[] = [
    { value: 'narrow', label: m.list_width_narrow },
    { value: 'normal', label: m.list_width_normal },
    { value: 'wide', label: m.list_width_wide },
    { value: 'full', label: m.list_width_full },
  ];
</script>

<Popover.Root bind:open>
  <Popover.Trigger>
    {#snippet child({ props })}
      <Button
        {...props}
        variant="ghost"
        size="icon-sm"
        aria-label={m.view_options()}
        {...tip(m.view_options())}
        data-testid="view-options"
      >
        <Settings2 />
      </Button>
    {/snippet}
  </Popover.Trigger>
  <Popover.Content align="end" class="w-80 p-0" data-testid="habits-view-options">
    <div class="flex flex-col gap-3 p-3">
      <div class="flex flex-col gap-1">
        <h3 class="text-muted-foreground px-0.5 text-xs font-medium" id="habits-view-width">
          {m.view_width()}
        </h3>
        <div
          class="segmented grid grid-cols-4"
          role="radiogroup"
          aria-labelledby="habits-view-width"
          {@attach segmentGlide}
        >
          {#each WIDTHS as w (w.value)}
            <button
              type="button"
              role="radio"
              aria-checked={width === w.value}
              class="segment"
              onclick={() => onwidth(w.value)}
            >
              <span class="truncate">{w.label()}</span>
            </button>
          {/each}
        </div>
      </div>
      <Lazy part={routinesViewChoicesPart}>
        {#snippet children(RoutinesViewChoices)}<RoutinesViewChoices {table} />{/snippet}
      </Lazy>
    </div>
  </Popover.Content>
</Popover.Root>
