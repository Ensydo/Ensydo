<script lang="ts">
  import { m } from '#lib/i18n.js';
  import { cardIn, cardOut, paneIn } from '#lib/motion.svelte.js';
  import { motionIn, motionOutGlobal } from '#lib/motion/runtime/transitions.js';
  import { CURVES, REST } from '#lib/motion/runtime/plan.js';
  import { scrollFade } from '#lib/scroll-fade.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { islandsLayout } from '#lib/islands-layout.svelte.js';
  import { rootNumber } from '#lib/root-style.js';
  import { MOTION, reducedMotion } from '#lib/motion/tokens.js';
  import TaskDetailPane from './TaskDetailPane.svelte';
  import OpenHabit from './OpenHabit.svelte';
  import NewTaskCard from './NewTaskCard.svelte';
  import Engraving from './Engraving.svelte';
  import NextFrame from './NextFrame.svelte';
  import { part } from '#lib/lazy.svelte.js';

  /**
   * The open task's details on desktop: a card floating in the list pane, beside the list and
   * over a board (whose columns scroll on underneath it). Its left edge is dragged to resize it.
   * A habit opened beside the list shows in it the same way (HabitUi).
   */
  const { sel, shell, habits } = getWorkspace();
  /** The Assistant (RDDu4kBq, behind its flag), in the task panel's place: loaded when it opens */
  const assistantBody = part(() => import('#lib/assistant/AssistantBody.svelte'));
  const { selected } = $derived(sel);
  /**
   * A task's or note's details keep a reading width, as lists do (Normal, LIST_WIDTHS), centred in
   * a wider panel (a notebook's; 1Gbh2nbZ)
   */
  const reading = 'mx-auto w-full max-w-[47.5rem]';
  const habit = $derived(shell.habitPane ? habits.open : null);
  /**
   * The panel slides in from the window's edge and back out by the list's sheet's own glide
   * (redesign.css: --motion-panel on --ease-in-out), started in the same frame, so the shared
   * edge moves as one and the gap between them stays: beside a list, a habit's cards and a board
   * alike (a board's panel faded in 48 px while its sheet's edge glided the panel's whole width,
   * b67UPNpV). Beside a list, the layout places it first (its --ic-panel, and the sheet's edge
   * with it); going, it keeps its place (islands.ts gives the room back at once, the sheet glides
   * wide) and slides by as much. Where no sheet makes room for it (a habit over a board) it comes
   * and goes as a card. Going, it goes the way it came (a board's sheet stops
   * making room as the task closes, before it starts to go).
   */
  const slides = (node: Element) =>
    islandsLayout.centred !== null ||
    !!node
      .closest('[data-slot=sidebar-inset]')
      ?.matches('[data-board-panel], [data-calendar-panel]');
  /** The islands' inset from the window's edges (islands.css), px */
  const insetOf = () => rootNumber('--island-inset') || 0;
  /** How far right of its place the window's edge is, an inset past it */
  const awayBy = (el: HTMLElement, inset = insetOf()) => {
    const box = (el.offsetParent ?? document.documentElement).getBoundingClientRect();
    return box.right + inset - el.getBoundingClientRect().left;
  };
  const slide = (by: number) => ({
    preset: {
      away: { ...REST, tx: by },
      inMs: MOTION.panel,
      outMs: MOTION.panel,
      curve: CURVES.inOut,
      outCurve: CURVES.inOut,
    },
  });
  /** A tool switched (the calendar and back): the panel shows or goes with the page, no motion */
  const instant = { duration: 0 };
  const panelIn = (node: Element, p: Parameters<typeof motionIn>[1]) => {
    // (Back before it was gone, or somewhere else now: not held where it began to go)
    (node as HTMLElement).style.removeProperty('left');
    if (shell.toolSwitching()) return instant;
    const el = node as HTMLElement;
    el.dataset.slides = String(slides(node));
    if (el.dataset.slides !== 'true') return motionIn(node, p);
    if (reducedMotion()) {
      if (islandsLayout.centred !== null) islandsLayout.relayoutNow();
      return motionIn(node, p);
    }
    const inset = insetOf();
    if (islandsLayout.centred === null) return motionIn(node, slide(awayBy(el, inset)));
    // Centred: the layout puts it, and says how far its place is from the window's edge, so it
    // isn't laid out a second time to measure that (it was, with its details in it: 257 ms forced
    // per open at 4x, TcoZlWCe)
    islandsLayout.relayoutNow();
    const to = islandsLayout.panelToEdge;
    return motionIn(node, slide(to !== null ? to + inset : awayBy(el, inset)));
  };
  const contentIn = (node: Element, p: Parameters<typeof motionIn>[1]) =>
    shell.toolSwitching() ? instant : motionIn(node, p);
  const panelOut = (node: Element, p: Parameters<typeof motionOutGlobal>[1]) => {
    if (shell.toolSwitching()) return instant;
    const el = node as HTMLElement;
    if (el.dataset.slides !== 'true') return motionOutGlobal(node, p);
    // (Its place as it starts to go: --ic-panel goes with the room)
    el.style.setProperty('left', getComputedStyle(el).left, 'important');
    return motionOutGlobal(node, reducedMotion() ? p : slide(awayBy(el)));
  };
  /**
   * Its resize edges: the left one, and the right one in the islands' left layout (centred, it
   * sits at the window's edge, IcS9gLDL)
   */
  /**
   * Its first frame: what it shows comes with it. Sliding in, the list's sheet makes room by a
   * glide the main thread draws (redesign.css), which details built a frame later held back
   * (panel-edges.spec). Once it's there, details that come in later (a task chosen, another
   * habit) come a frame after the choice (NextFrame).
   */
  let fresh = $state(true);
  $effect(() => {
    const frame = requestAnimationFrame(() => (fresh = false));
    return () => cancelAnimationFrame(frame);
  });
  const edges = $derived<('start' | 'end')[]>(
    // (A notebook's note takes the rest of the window: its left edge resizes the notes' column,
    // 1Gbh2nbZ)
    shell.notebook ? ['start'] : islandsLayout.centred === 'left' ? ['start', 'end'] : ['start'],
  );
</script>

<aside
  class="bg-background absolute inset-y-3 end-3 z-20 flex w-(--detail-w) flex-col rounded-surface px-6 pt-5 pb-3 shadow-lg"
  aria-label={habit ? m.habit_details() : m.task_details()}
  data-testid="detail-panel"
  data-detail-panel
  in:panelIn|global={cardIn()}
  out:panelOut|global={cardOut()}
>
  <!-- A task's or habit's details chosen while it's there come a frame later, in their own fade
       (NextFrame): the row chosen is drawn without waiting for them to be built (TcoZlWCe). A new
       task's card comes at once: its title takes what's typed. -->
  {#if habit}
    <!-- Keyed by the open routine, which keeps its key when it moves to a new ID (openKey) -->
    {#key habits.openKey}
      <NextFrame now={fresh}>
        <div
          class="-mx-6 -mt-5 h-full min-h-0 overflow-y-auto px-6 pt-5 pb-3"
          data-testid="habit-panel"
          {@attach scrollFade}
          in:contentIn|global={paneIn()}
        >
          <OpenHabit {habit} panel all={!habits.onPage} />
        </div>
      </NextFrame>
    {/key}
  {:else if shell.draftPanel}
    <div class={['h-full min-h-0', reading]} in:contentIn|global={paneIn()}>
      <NewTaskCard panel />
    </div>
  {:else if selected && (shell.paneShown || !shell.assistantPane)}
    <!-- (A task opened in place leaves the Assistant here) -->
    <NextFrame now={fresh}>
      <div class={['h-full min-h-0', reading]} in:contentIn|global={paneIn()}>
        <TaskDetailPane task={selected} inSheet={false} />
      </div>
    </NextFrame>
  {:else if shell.assistantPane}
    <!-- The Assistant (RDDu4kBq, behind its flag), in the task panel's place -->
    <div class="flex h-full min-h-0 flex-col" in:contentIn|global={paneIn()}>
      {#await assistantBody.load() then AssistantBody}<AssistantBody panel />{/await}
    </div>
  {:else}
    <!-- Nothing open: the mark blind-stamped into the card, the hint pressed in under it -->
    <div class="flex flex-1 flex-col items-center justify-center gap-5 pb-10">
      <Engraving size={104} />
      <p class="pressed text-center text-sm font-medium">{m.select_task()}</p>
    </div>
  {/if}
  <!-- The edges to resize it: a short grip shows while the pointer is near one (or it has the
       focus); double-click goes back to the usual width. Its left edge always; its right edge too
       in the islands' centred and left layouts, where the panel sits beside the list with room
       at its right (gIxH2bSE). A focusable separator is a widget (WAI-ARIA's window splitter),
       which Svelte's checks don't know. -->
  {#each edges as edge (edge)}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      class={[
        'group/grip absolute inset-y-6 z-10 flex w-4 cursor-col-resize touch-none items-center justify-center outline-none',
        edge === 'start' ? '-start-2' : '-end-2',
      ]}
      role="separator"
      aria-orientation="vertical"
      aria-label={m.detail_width()}
      aria-valuenow={shell.detailWidth}
      aria-valuemin={shell.detailMin}
      aria-valuemax={shell.detailMax}
      tabindex="0"
      data-testid={edge === 'start' ? 'detail-resize' : 'detail-resize-end'}
      onpointerdown={(e) => shell.resizeDetail(e, edge)}
      onkeydown={(e) => shell.resizeDetailKey(e, edge)}
      ondblclick={shell.resetDetailWidth}
    >
      <span
        class={[
          'h-10 w-1 rounded-full transition-colors',
          shell.resizing
            ? 'bg-ring'
            : 'group-hover/grip:bg-ring/70 group-focus-visible/grip:bg-ring bg-transparent',
        ]}
      ></span>
    </div>
  {/each}
</aside>

<style>
  /* Letterpress: the hint's ink sits in a catch-light on its lower edge */
  .pressed {
    color: var(--muted-foreground);
    text-shadow: 0 1px 0 rgb(255 255 255 / 0.9);
  }
  :global(.dark) .pressed {
    text-shadow:
      0 1px 0 rgb(255 255 255 / 0.05),
      0 -1px 0 rgb(0 0 0 / 0.4);
  }
</style>
