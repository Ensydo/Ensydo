<script lang="ts">
  import type { Snippet } from 'svelte';
  import BottomSheet from './BottomSheet.svelte';
  import { inPlaceMenu } from './in-place/part.js';
  import { inPlace, setInPlace } from './in-place/context.js';
  import { anchorNow } from './in-place/pointer.js';

  /**
   * A phone's menu or picker (Xt2CW60h): under the button that opened it, a submenu in its
   * parent's place. `sheet` ones (what's done to a task, pickers too big for a menu) are a bottom
   * sheet with a title and rows (`SheetMenuItem`), and so is what opens from a sheet. Each menu opens
   * one way only.
   */
  let {
    open = $bindable(false),
    title,
    testid,
    sheet = false,
    width,
    action,
    children,
    onclosed,
  }: {
    open: boolean;
    title: string;
    testid?: string;
    /** Always a sheet, even opened from a button (a task's ⋯: there's no one rule, Xt2CW60h) */
    sheet?: boolean;
    /** Opened in place: a set width */
    width?: string;
    /** As a sheet: beside its title, at the end (Move to's "Show in <list> →", fIfRS3I6) */
    action?: Snippet;
    children: Snippet;
    /** Once it's out of sight after closing */
    onclosed?: () => void;
  } = $props();

  const parent = inPlace();
  // What's in it as a sheet opens as a sheet (InPlaceMenu sets its own for what's in it)
  setInPlace('sheet');
  /** Where it opened: under this button, in a parent menu's place, or (null) as a sheet */
  let anchor = $state<HTMLElement | 'parent' | null>(null);
  let wasOpen = false;
  $effect.pre(() => {
    if (open && !wasOpen)
      anchor = sheet || parent === 'sheet' ? null : parent ? 'parent' : anchorNow();
    if (open && anchor) void inPlaceMenu.load();
    wasOpen = open;
  });
</script>

{#if anchor}
  <!-- (Its code loads apart, first thing after the start) -->
  {#if inPlaceMenu.current}
    <inPlaceMenu.current
      bind:open
      {title}
      {testid}
      {onclosed}
      {anchor}
      {width}
      parent={parent === 'sheet' ? undefined : parent}>{@render children()}</inPlaceMenu.current
    >
  {/if}
{:else}
  {@render asSheet()}
{/if}

{#snippet asSheet()}
  <BottomSheet bind:open label={title} {testid} {onclosed}>
    {#if action}
      <div class="flex shrink-0 items-center gap-2 ps-5 pe-3 pt-1 pb-2">
        <h2 class="min-w-0 flex-1 truncate text-base font-semibold">{title}</h2>
        {@render action()}
      </div>
    {:else}
      <h2 class="shrink-0 truncate px-5 pt-1 pb-2 text-base font-semibold">{title}</h2>
    {/if}
    <div
      class="flex min-h-0 flex-col overflow-y-auto overscroll-contain px-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      data-sheet-scroll
    >
      {@render children()}
    </div>
  </BottomSheet>
{/snippet}
