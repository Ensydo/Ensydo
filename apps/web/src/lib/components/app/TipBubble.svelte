<script lang="ts">
  import { onMount } from 'svelte';
  import { motionIn, motionOut, type Preset } from '#lib/motion/runtime/transitions.js';
  import { CURVES, REST } from '#lib/motion/runtime/plan.js';
  import { MOTION } from '#lib/motion.svelte.js';
  import Lightbulb from '@lucide/svelte/icons/lightbulb';
  import { m } from '#lib/i18n.js';
  import { inSight, TIPS, tips } from '#lib/tips.svelte.js';
  import { placeBubble, seenArea } from '#lib/bubble-place.js';
  import { guide } from '#lib/guide.svelte.js';
  import { ui } from '#lib/ui.svelte.js';

  /** It grows in from 92 % (no fade) and fades out quicker: its own look, kept from before */
  const GROW: Preset = {
    away: { ...REST, sx: 0.92, sy: 0.92 },
    inMs: MOTION.pop,
    outMs: MOTION.popOut,
    curve: CURVES.out,
  };
  const GO: Preset = { ...GROW, away: { ...REST, opacity: 0 } };

  /**
   * The one-time tip bubble (lib/tips.svelte.ts): when a tip is due and the screen is calm (no
   * sheet, menu or dialog open, nothing touched for a moment, its button in sight), it points at
   * the button with a line and Got it (seen). Anything touched elsewhere puts it away, snoozed: it
   * comes again on a later start (tips.hide). All tips opens Settings › Help, which also has the
   * switch that turns them off (no off button here: one stray tap turned them all off).
   */
  const CALM_MS = 1500;
  const MARGIN = 12;

  let bubbleEl = $state<HTMLElement | null>(null);
  let pos = $state<{ left: number; top: number; arrow: number; below: boolean } | null>(null);
  let lastInput = 0;

  const busy = () =>
    !!document.querySelector(
      // (Not while + shows by itself that it can be dragged: MobileNav's demo, Z7WmLOS6)
      '[role=dialog], [role=alertdialog], [role=menu], [role=listbox], [data-testid=nav-scrim], [data-add-demo]',
    ) || !!document.querySelector('[data-testid=batch-bar]');

  function tryShow() {
    // (Not while the guide shows something: one bubble at a time, X6hx668Y)
    if (tips.current || !tips.due.length || !tips.allowed || guide.active || guide.offer) return;
    if (document.visibilityState !== 'visible') return;
    if (Date.now() - lastInput < CALM_MS || busy()) return;
    for (const id of tips.due) {
      if (tips.seen(id)) continue;
      const el = inSight(TIPS[id].anchor);
      if (el) return tips.show(id, el);
    }
  }

  function place() {
    const shown = tips.current;
    if (!shown || !bubbleEl) return;
    const w = bubbleEl.offsetWidth;
    const h = bubbleEl.offsetHeight;
    // Nothing to point at (a Help card's button isn't on this screen): low in the middle.
    if (shown.anchor && !shown.anchor.isConnected) return tips.hide();
    pos = placeBubble(shown.anchor?.getBoundingClientRect() ?? null, w, h, seenArea(), MARGIN);
  }

  // Placed once it's laid out, and again when the screen changes.
  $effect(() => {
    if (tips.current && bubbleEl) place();
    else pos = null;
  });

  // Shown at a field that may move or go (a first-checklist or first-subtask tip, Qa09AQO3): kept
  // at it while the keyboard comes up or the card scrolls, put away once it's gone (Back closed the
  // task, which neither taps nor keys tell).
  $effect(() => {
    const anchor = tips.current?.anchor;
    if (!anchor) return;
    const timer = setInterval(() => (anchor.isConnected ? place() : tips.hide()), 250);
    return () => clearInterval(timer);
  });

  // While a tip is due, look for a calm moment every second.
  $effect(() => {
    if (!tips.due.length || tips.current || !tips.on) return;
    const timer = setInterval(tryShow, 1000);
    return () => clearInterval(timer);
  });

  onMount(() => {
    const input = (e: Event) => {
      lastInput = Date.now();
      // A touch anywhere but the bubble puts it away (and does what it touched).
      if (tips.current && e.type === 'pointerdown' && !bubbleEl?.contains(e.target as Node))
        tips.hide();
    };
    const key = (e: KeyboardEvent) => {
      lastInput = Date.now();
      if (e.key === 'Escape' && tips.current) tips.hide();
    };
    addEventListener('pointerdown', input, true);
    addEventListener('keydown', key, true);
    addEventListener('resize', place);
    addEventListener('scroll', place, true);
    return () => {
      removeEventListener('pointerdown', input, true);
      removeEventListener('keydown', key, true);
      removeEventListener('resize', place);
      removeEventListener('scroll', place, true);
    };
  });
</script>

{#if tips.current}
  {@const below = pos?.below ?? false}
  <aside
    bind:this={bubbleEl}
    class="bg-foreground text-background fixed z-(--z-toast) flex w-[min(18rem,calc(100vw-1.5rem))] flex-col gap-2 rounded-sheet p-3 text-sm shadow-lg"
    style:left="{pos?.left ?? 0}px"
    style:top="{pos?.top ?? 0}px"
    style:visibility={pos ? 'visible' : 'hidden'}
    style:transform-origin={pos && pos.arrow < 0
      ? '50% 100%'
      : `${pos?.arrow ?? 0}px ${below ? '0%' : '100%'}`}
    aria-live="polite"
    data-testid="tip"
    data-tip-id={tips.current.id}
    in:motionIn={{ preset: GROW }}
    out:motionOut={{ preset: GO }}
  >
    <!-- The point at the button -->
    {#if (pos?.arrow ?? 0) >= 0}<span
        class={[
          'bg-foreground absolute size-3 rotate-45 rounded-xs',
          below ? '-top-1' : '-bottom-1',
        ]}
        style:left="{(pos?.arrow ?? 0) - 6}px"
        aria-hidden="true"
      ></span>{/if}
    <p class="flex gap-2 leading-snug">
      <Lightbulb class="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
      <span>{tips.current.text()}</span>
    </p>
    <div class="flex justify-end gap-1">
      <button
        type="button"
        class="text-background/70 hover:bg-background/10 focus-ring min-h-9 rounded-lg px-2.5 text-xs font-medium [--focus-color:color-mix(in_oklab,var(--background)_60%,transparent)]"
        data-testid="tip-all"
        onclick={() => {
          tips.ok();
          ui.settingsSection = 'help';
          ui.settings = true;
        }}>{m.tip_all()}</button
      >
      <button
        type="button"
        class="bg-background text-foreground focus-ring min-h-9 rounded-lg px-3 text-xs font-semibold [--focus-color:color-mix(in_oklab,var(--background)_60%,transparent)]"
        data-testid="tip-ok"
        onclick={() => tips.ok()}>{m.got_it()}</button
      >
    </div>
  </aside>
{/if}
