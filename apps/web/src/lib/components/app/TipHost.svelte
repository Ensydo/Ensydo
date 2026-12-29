<script lang="ts">
  import { keyboardFocus } from '#lib/focus-modality.js';
  import { onMount } from 'svelte';
  import * as Tooltip from '#lib/components/ui/tooltip/index.js';
  import { Kbd, KbdGroup } from '#lib/components/ui/kbd/index.js';

  /**
   * The app's one tooltip: shows the label of whatever carries `data-tip` (see `tip()` in `#lib/tip.ts`)
   * after a very short delay, with the shortcut as key chips. Mouse and keyboard focus only: on a touch
   * screen a tooltip would just pop up on tap.
   */
  const DELAY = 120;
  /** Moving on to the next element within this time shows its tooltip at once. */
  const SKIP_WITHIN = 400;

  let open = $state(false);
  let anchor = $state<HTMLElement | null>(null);
  let label = $state('');
  let keys = $state<string[]>([]);
  let side = $state<'top' | 'right' | 'bottom' | 'left'>('top');
  let showTimer: ReturnType<typeof setTimeout> | undefined;
  /** What the timer will show */
  let pending: HTMLElement | null = null;
  let closedAt = 0;

  /** The frame a tooltip waits for to show (`show`) */
  let showFrame = 0;

  function hide() {
    clearTimeout(showTimer);
    cancelAnimationFrame(showFrame);
    pending = null;
    if (open) closedAt = Date.now();
    open = false;
  }

  function show(el: HTMLElement, immediate: boolean) {
    clearTimeout(showTimer);
    cancelAnimationFrame(showFrame);
    pending = null;
    // Touch only (`<html data-pointer>`): tapping a menu item focuses it, which would show its tip
    if (document.documentElement.dataset.pointer === 'touch') return;
    // Shown (and so placed: measured against its anchor) in the next frame's callbacks, where the
    // page is laid out for that frame anyway. Right in the pointer's event, its measuring forced
    // the layout of all the hover had just changed, ~47 ms on a long page (lmpxz4Nw).
    const run = () => {
      pending = el;
      showFrame = requestAnimationFrame(place);
    };
    const place = () => {
      pending = null;
      // (Its tip may be gone by now: the sidebar coming out shows the name itself, pozF2KcF)
      if (!el.isConnected || !el.dataset.tip) return;
      anchor = el;
      label = el.dataset.tip ?? '';
      keys = el.dataset.tipKeys?.split(' ') ?? [];
      side = (el.dataset.tipSide as typeof side | undefined) ?? 'top';
      open = true;
    };
    if (immediate || open || Date.now() - closedAt < SKIP_WITHIN) run();
    else {
      pending = el;
      showTimer = setTimeout(run, DELAY);
    }
  }

  const find = (t: EventTarget | null) =>
    t instanceof Element ? t.closest<HTMLElement>('[data-tip]') : null;

  onMount(() => {
    const on = <K extends keyof DocumentEventMap>(
      type: K,
      fn: (e: DocumentEventMap[K]) => void,
    ) => {
      // After the event: focus moves and blurs come in the middle of an update too (what's taken
      // away blurs), where state can't change.
      const later = (e: DocumentEventMap[K]) => queueMicrotask(() => fn(e));
      document.addEventListener(type, later, true);
      return () => document.removeEventListener(type, later, true);
    };
    const stops = [
      on('pointerover', (e) => {
        if (e.pointerType === 'touch') return;
        const el = find(e.target);
        if (el === anchor && open) return;
        if (!el) hide();
        else show(el, false);
      }),
      on('pointerdown', hide),
      on('keydown', (e) => e.key === 'Escape' && hide()),
      on('scroll', hide),
      on('focusin', (e) => {
        const el = find(e.target);
        if (el && keyboardFocus(el)) show(el, true);
      }),
      // Only focus leaving what the tooltip is about: a menu that opens moves its focus on
      // from its first item while the pointer rests on another (knP33Y53: the account menu's
      // Light / Dark / System lost their tooltip as "Sync now" blurred, on a busy runner).
      on('focusout', (e) => {
        const about = pending ?? (open ? anchor : null);
        // Focus moving on inside what it left (a menu's content to the item under the pointer)
        // isn't leaving it: the item's tooltip stays.
        const to = e.relatedTarget;
        if (to instanceof Node && e.target instanceof Node && e.target.contains(to)) return;
        if (about && e.target instanceof Node && e.target.contains(about)) hide();
      }),
    ];
    // An element can go away under the tooltip (a list changes): don't leave it hanging.
    const watch = setInterval(() => open && !anchor?.isConnected && hide(), 400);
    return () => {
      stops.forEach((s) => s());
      clearInterval(watch);
      clearTimeout(showTimer);
      cancelAnimationFrame(showFrame);
    };
  });
</script>

<Tooltip.Provider delayDuration={0} disableHoverableContent>
  <Tooltip.Root {open}>
    <!-- Over every other layer (DRP0bnca): a tooltip names what's under the pointer, so that is
         always topmost. Menus and dialogs share z-50, and the tooltip's layer stays in the page
         from an earlier hover, so a menu opened after it painted over it. Above the full-screen
         editors' --z-editor too. -->
    <Tooltip.Content
      customAnchor={anchor}
      {side}
      sideOffset={6}
      class="z-(--z-tip)"
      data-testid="tip"
    >
      {label}
      {#if keys.length}<KbdGroup
          >{#each keys as key (key)}<Kbd>{key}</Kbd>{/each}</KbdGroup
        >{/if}
    </Tooltip.Content>
  </Tooltip.Root>
</Tooltip.Provider>
