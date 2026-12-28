<script lang="ts">
  import Undo2 from '@lucide/svelte/icons/undo-2';
  import Check from '@lucide/svelte/icons/check';
  import ArrowRight from '@lucide/svelte/icons/arrow-right';
  import { motionIn, motionOut, preset } from '#lib/motion/runtime/transitions.js';
  import { CURVES, REST } from '#lib/motion/runtime/plan.js';
  import { fadeFollow } from '#lib/mobile-nav/fade-follow.js';
  import { feedback, showTarget, type Entry } from '#lib/feedback.svelte.js';
  import { MOTION, reducedMotion } from '#lib/motion.svelte.js';
  import { m } from '#lib/i18n.js';
  import { isApple } from '#lib/ui.svelte.js';
  import { tip } from '#lib/tip.js';
  import { cn } from '#lib/utils.js';
  import { colorText } from '#lib/lists.js';
  import { Separator } from '#lib/components/ui/separator/index.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import ListIcon from './ListIcon.svelte';
  import TimeLeft from './TimeLeft.svelte';

  /**
   * The Undo of what was just done (feedback.svelte.ts), on the islands' material (bJcSv1Do). Desktops: a pill at the bottom of the window, over every pane,
   * `lift` px up (over the batch bar): a ring round its Undo (or a note's check) in the pill's round end runs
   * down its time; Show, when a task went to another list; the shortcut. Phones: Undo is the nav
   * bar's card (UndoCard); this is only a note that shows while a task open in place or the task
   * sheet has the screen, right above that card's bottom row (`above`), over the sheet (`over`).
   */
  let {
    phone,
    lift = 0,
    left = 0,
    hidden = false,
    above = null,
    over = false,
  }: {
    phone: boolean;
    lift?: number;
    /** Desktops: the sidebar's width, px (it's centred in what's right of it) */
    left?: number;
    hidden?: boolean;
    /** Phones: a line on the screen (px from the top) it sits right above (a task open in place:
     * its bottom row, iDcuiHdM) */
    above?: number | null;
    /** Phones: over the task sheet (which covers the bar), not under it (zh0FfGks) */
    over?: boolean;
  } = $props();
  /** Phones: the dock where it rests (its layout, not its translate) */
  let dockEl = $state<HTMLElement>();
  /** Phones: how far up it is, in px: as far as `above` needs */
  let raised = $state(0);
  $effect(() => {
    const line = above;
    const el = dockEl;
    raised = 0;
    if (line === null || !el) return;
    raised = Math.max(0, el.offsetTop + el.offsetHeight - line + 8);
  });

  const { data, nav } = getWorkspace();
  const entry = $derived(feedback.shown);
  const shown = $derived(showTarget(entry?.to, nav.current, data.view.lists));
  const target = $derived(shown?.list ?? null);
  const targetName = $derived(shown?.name || m.untitled());

  function show() {
    const to = entry?.to;
    if (to) nav.follow(to);
  }

  /** The dock pops in a little smaller and fades; going, it fades and shrinks back the same way */
  const pop = {
    preset: {
      away: { ...REST, opacity: 0, sx: 0.92, sy: 0.92 },
      // (None at all with reduced motion, as it was.)
      get inMs() {
        return reducedMotion() ? 0 : MOTION.pop;
      },
      get outMs() {
        return reducedMotion() ? 0 : MOTION.popOut;
      },
      curve: CURVES.out,
      outCurve: CURVES.out,
    },
    reduced: false,
  };
</script>

<!-- The pill's round end: Undo (or a note's check) with its time on a ring, concentric -->
{#snippet end(e: Entry, size: number)}
  {@const ring = size - 6}
  {@const inner = cn('relative flex items-center justify-center', phone ? 'size-5' : 'size-4.5')}
  {#if e.undo}
    <button
      type="button"
      class="relative flex shrink-0 items-center justify-center rounded-full"
      style="width:{size}px;height:{size}px"
      aria-label={m.action_undo()}
      {...phone ? {} : tip(`${m.action_undo()} (${isApple ? '⌘' : 'Ctrl+'}Z)`)}
      onclick={() => feedback.undo(e.id)}
      data-testid="undo"
    >
      {@render time(e, ring)}
      <Undo2 class={inner} />
    </button>
  {:else}
    <span
      class="relative flex shrink-0 items-center justify-center"
      style="width:{size}px;height:{size}px"
    >
      {@render time(e, ring)}
      <Check class={inner} />
    </span>
  {/if}
{/snippet}

{#snippet time(e: Entry, size: number)}
  <span
    class="text-primary-text pointer-events-none absolute"
    style="width:{size}px;height:{size}px;top:calc(50% - {size / 2}px);left:calc(50% - {size /
      2}px)"
  >
    {#key e.id}
      <TimeLeft
        shape="ring"
        {size}
        duration={e.duration}
        elapsed={feedback.elapsed(e)}
        held={feedback.holds.size > 0}
      />
    {/key}
  </span>
{/snippet}

{#if entry}
  {#if phone}
    <!-- svelte-ignore a11y_no_static_element_interactions (a finger on it only holds its time) -->
    <div
      data-reduce-to-fades
      class={cn(
        'fixed inset-x-0 bottom-[max(var(--pill-bottom,22px),calc(env(safe-area-inset-bottom)+0.75rem))] mx-auto w-fit max-w-[calc(100vw-2rem)] origin-bottom',
        // Over floating cards (30), under the bottom bar and its menu's shade (40); dragged
        // over the bar, just over sheets (50)
        // eslint-disable-next-line ensydo-style/tokens -- between two layers on purpose
        over ? 'z-[51]' : 'z-[35]',
        hidden && 'pointer-events-none opacity-0',
      )}
      style="translate: 0 {-raised}px"
      bind:this={dockEl}
      use:fadeFollow={hidden}
      in:motionIn|global={pop}
      out:motionOut|global={pop}
      onpointerdown={() => feedback.hold('touch', true)}
      onpointerup={() => feedback.hold('touch', false)}
      onpointercancel={() => feedback.hold('touch', false)}
      data-feedback
      data-testid="undo-dock"
      data-entry={entry.id}
    >
      <div
        class={cn(
          'island-surface flex items-center',
          entry.detail ? 'min-h-12 rounded-sheet py-1' : 'h-12 rounded-full',
        )}
      >
        {@render end(entry, 48)}
        {#key entry.id}
          <span class="flex min-w-0 items-center" in:motionIn={{ preset: preset('fade') }}>
            <span class="flex min-w-0 flex-col ps-0.5 pe-5">
              <span
                class={cn(
                  'text-row font-semibold',
                  entry.undo ? 'truncate' : 'line-clamp-2 leading-tight',
                )}>{entry.message}</span
              >
              {#if entry.detail}
                <span
                  class="text-muted-foreground line-clamp-3 text-meta leading-snug"
                  data-testid="undo-detail">{entry.detail}</span
                >
              {/if}
            </span>
            {#if entry.action}
              <Separator orientation="vertical" class="-ms-2 h-6 self-center" />
              <button
                type="button"
                class="text-primary-text flex h-12 shrink-0 items-center px-4 text-row font-semibold"
                onclick={() => feedback.act(entry.id)}
                data-testid="feedback-action">{entry.action.label}</button
              >
            {/if}
          </span>
        {/key}
      </div>
    </div>
  {:else}
    <div
      data-reduce-to-fades
      class={cn(
        // The app's, not a pane's (g4HEO7Jd: in the list's pane, a task's panel beside it cut it
        // off): over the list and the panel, under floating cards and the peeking sidebar (30)
        // eslint-disable-next-line ensydo-style/tokens -- between two layers on purpose
        'pointer-events-none fixed right-0 z-[29] flex justify-center px-4 duration-(--motion-move) ease-(--ease-out)',
        // (Raised by a transform.)
        'transition-[translate]',
      )}
      style="left: {left}px; bottom: calc(var(--island-inset, 0px) + 16px); translate: 0 {-lift}px"
      in:motionIn|global={pop}
      out:motionOut|global={pop}
      data-feedback
      data-testid="undo-dock"
      data-entry={entry.id}
    >
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions (the pointer or focus on it only
           holds its time; Escape in it lets it go now) -->
      <div
        role="group"
        aria-label={m.action_undo()}
        class={cn(
          'island-surface pointer-events-auto flex max-w-full items-center gap-1 pe-1',
          entry.detail ? 'min-h-10 rounded-sheet py-1' : 'h-10 rounded-full',
        )}
        onpointerenter={() => feedback.hold('pointer', true)}
        onpointerleave={() => feedback.hold('pointer', false)}
        onfocusin={() => feedback.hold('focus', true)}
        onfocusout={() => feedback.hold('focus', false)}
        onkeydown={(e) => {
          if (e.key !== 'Escape') return;
          e.preventDefault();
          feedback.dismiss();
        }}
      >
        {@render end(entry, 40)}
        {#key entry.id}
          <span class="flex min-w-0 items-center gap-1.5" in:motionIn={{ preset: preset('fade') }}>
            {#if entry.detail}
              <span class="flex max-w-md min-w-0 flex-col pe-2">
                <span class="truncate text-sm font-medium">{entry.message}</span>
                <span class="text-muted-foreground text-xs leading-snug" data-testid="undo-detail"
                  >{entry.detail}</span
                >
              </span>
            {:else}
              <span class="truncate pe-1.5 text-sm font-medium">{entry.message}</span>
            {/if}
            {#if entry.action}
              <button
                type="button"
                class="bg-selection text-foreground hover:bg-state/12 flex h-8 shrink-0 items-center rounded-full px-3 text-sm font-semibold transition-colors"
                onclick={() => feedback.act(entry.id)}
                data-testid="feedback-action">{entry.action.label}</button
              >
            {/if}
            {#if target}
              <!-- In the list's colour, its icon too (the Inbox's blue), like the chip on the
                   phone's Undo card (ScOtX8Qb) -->
              <button
                type="button"
                class={cn(
                  'flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-current/12 ps-2.5 pe-2 text-sm font-semibold transition-colors hover:bg-current/20',
                  target.color ? colorText(target.color) : 'text-primary-text',
                )}
                aria-label={m.undo_show_in({ list: targetName })}
                onclick={show}
                data-testid="undo-show"
              >
                <ListIcon list={target} class="size-3.5" />
                {m.undo_show()}
                <ArrowRight class="size-3.5 opacity-60" />
              </button>
            {/if}
            {#if entry.undo}
              <kbd
                class="bg-fill-quiet text-muted-foreground me-2 ms-0.5 rounded-sm px-1.5 py-0.5 font-sans text-xs"
                >{isApple ? '⌘Z' : 'Ctrl+Z'}</kbd
              >
            {:else}
              <span class="w-2"></span>
            {/if}
          </span>
        {/key}
      </div>
    </div>
  {/if}
{/if}
