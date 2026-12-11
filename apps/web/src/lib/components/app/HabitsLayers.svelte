<script lang="ts">
  import { m } from '#lib/i18n.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import Layers from '@lucide/svelte/icons/layers';
  import BottomSheet from './BottomSheet.svelte';
  import HabitShowTree from './HabitShowTree.svelte';
  import ShowStatus from './ShowStatus.svelte';
  import { inPlaceMenu } from './in-place/part.js';

  /**
   * Phones, Habits: which habits the page shows, behind Layers in the header, as the calendar's
   * Layers (B, Browse is always the places, a tool's own what-shows lives
   * with the tool). A tap switches a row, a long press has Show only this; Show all under them.
   */
  const { habits } = getWorkspace();
  let open = $state(false);
  let button = $state<HTMLElement | null>(null);
  // A top button's, so a dropdown under it (Xt2CW60h)
</script>

<Button
  bind:ref={button}
  variant="ghost"
  size="icon-bar"
  class="[&_svg:not([class*='size-'])]:size-5"
  aria-label={m.habits_shown_title()}
  aria-haspopup="dialog"
  aria-expanded={open}
  data-testid="habits-layers-button"
  onclick={() => {
    void inPlaceMenu.load();
    open = true;
  }}
>
  <Layers />
</Button>

{#if button}
  <!-- (Its code loads apart, first thing after the start) -->
  {#if inPlaceMenu.current}
    <inPlaceMenu.current
      bind:open
      title={m.habits_shown_title()}
      testid="habits-layers-sheet"
      anchor={button}
      width="min(20rem, calc(100vw - 1.5rem))"
    >
      <div class="flex flex-col gap-px">
        <HabitShowTree phone status={false} />
      </div>
      <ShowStatus
        count={habits.hiddenCount}
        onshowall={habits.unhideAll}
        onhideall={habits.hideAll}
        phone
        reserve={false}
      />
    </inPlaceMenu.current>
  {/if}
{:else}
  <BottomSheet bind:open label={m.habits_shown_title()} testid="habits-layers-sheet">
    <!-- The title stays at the top; the rows under it scroll (WR5VGfHi). -->
    <h3 class="shrink-0 px-5 pt-1 pb-2 text-sm font-medium">{m.habits_shown_title()}</h3>
    <div
      class="flex min-h-0 flex-col overflow-y-auto overscroll-contain px-3 pb-[calc(env(safe-area-inset-bottom)+1.25rem)]"
      data-sheet-scroll
      data-testid="habits-layers-scroll"
    >
      <div class="flex flex-col gap-px">
        <HabitShowTree phone status={false} />
      </div>
      <ShowStatus
        count={habits.hiddenCount}
        onshowall={habits.unhideAll}
        onhideall={habits.hideAll}
        phone
        reserve={false}
      />
    </div>
  </BottomSheet>
{/if}
