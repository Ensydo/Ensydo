<script lang="ts">
  import { untrack } from 'svelte';
  import { actionLabel } from '#lib/telemetry-span.js';
  import type { Task } from '#lib/tasks.js';
  import { floatDim, floatMax, floatRaise } from '#lib/float-card.js';
  import { litRows } from '#lib/float-lit.svelte.js';
  import { rowToMiddle } from '#lib/workspace/actions.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import FloatTaskCard, { noteRowClick, restingTop } from './FloatTaskCard.svelte';
  import { afterFirstFrame } from '#lib/calm.js';
  import PageRecede from './PageRecede.svelte';

  /**
   * The open task's card (lib/float-card.ts), and the ones still fading out (switching is one
   * going while the other comes). Phones: the list steps back (scales down a little around the
   * row) while one is open, under a clear scrim (no grey, O9icEPVO) that
   * a tap closes it on. Beside its task instead
   * (desktops: a board's floating card, the calendar's, `shell.besideCard`): the list stays as it
   * is, and switching glides the card over to the next task.
   */
  const { sel, data, shell, addBar, nav } = getWorkspace();
  const max = floatMax();

  type Card = {
    key: number;
    id: string;
    task: Task;
    open: boolean;
    beside: boolean;
    phone: boolean;
    /** The task whose open card it took over from (XYNG44if) */
    from: string | null;
    /** That card's top as it rested (read in the tap: a switch's card comes a frame later) */
    fromTop?: number | null;
  };
  let cards = $state<Card[]>([]);
  let n = 0;
  /** A phone's switch: the task whose card comes after the tap's first frame, in that layout */
  let coming = $state.raw<{ id: string; phone: boolean; beside: boolean } | null>(null);
  $effect(() => {
    const t = sel.selected;
    const beside = shell.besideCard;
    // (A card is laid out for a phone or a desktop for its life: the window crossing over, say
    // narrowed, the open one goes and one for the new layout comes, else it stayed where the
    // desktop had it, off the phone's screen.)
    const phone = shell.phone;
    untrack(() => {
      // (Another task opened while one was open: the card it takes over from.)
      const from = t
        ? (cards.find((c) => c.open && c.id !== t.id && c.phone === phone)?.id ?? null)
        : null;
      let next = cards.map((c) =>
        c.open && (c.id !== t?.id || c.phone !== phone) ? { ...c, open: false } : c,
      );
      // (Another task chosen, none, or the layout changed before a switch's card came: it
      // doesn't, and what's chosen now opens as usual.)
      if (coming && (coming.id !== t?.id || coming.phone !== phone || coming.beside !== beside))
        coming = null;
      if (t && t.id !== coming?.id && !next.some((c) => c.open && c.id === t.id)) {
        if (from && phone && !beside) {
          // A phone's switch (a link followed, a search result, Back to the task a link was in, a
          // parent or subtask opened from the card): the tap's first frame starts the open card's
          // close (a link's or a search's list already at the next task's row: nav's openFound),
          // and the next card is made and opens from the frame after, its row brought into sight
          // first if it isn't (MheUqVbd: all of it in the tap was 950 elements restyled and 222
          // built at 4× CPU, now 534 and 22; first-frame.spec). Where it rests, the closing card's
          // place, is read now, before that one moves.
          const fromTop = restingTop(from);
          const mine = (coming = { id: t.id, phone, beside });
          void afterFirstFrame(() => {
            if (coming !== mine) return;
            coming = null;
            // (Closed, or another one chosen meanwhile: that one's own run of this effect did it.)
            if (sel.selectedId !== t.id || shell.phone !== phone || shell.besideCard !== beside)
              return;
            if (cards.some((c) => c.open && c.id === t.id)) return;
            rowToMiddle(t.id, { away: true });
            const task = sel.selected ?? t;
            cards = [
              ...cards,
              { key: ++n, id: t.id, task, open: true, beside, phone, from, fromTop },
            ];
          });
        } else {
          // Its row out of sight (a link on start, its row only built now; on a board, in a column
          // scrolled away): brought in first, the card opens over it (it's placed as it's made).
          if (!beside) rowToMiddle(t.id, { away: true });
          next = [...next, { key: ++n, id: t.id, task: t, open: true, beside, phone, from }];
        }
      }
      cards = next;
    });
  });
  /** The open card is over its row (2c), not beside it (a phone's switch's: from the tap on) */
  const overRow = $derived(coming !== null || cards.some((c) => c.open && !c.beside));
  /**
   * The page recedes under a card floating over it (layout.css "An open task"): beside its task, or
   * rising from a phone's board. (Desktops' boards with cards opening in their column: the other
   * cards fade, as a list's rows; the card is in the board's scroller, under a shade at its layer.)
   * While one task gives way to another, the next is open as the one before closes: it stays.
   * Not in the calendar: its card is a note beside the day, the calendar stays as it is (it
   * dimmed the whole page, calendar refinement).
   */
  const recede = $derived(
    nav.current !== 'calendar' &&
      ((coming !== null && nav.board && coming.phone) ||
        cards.some((c) => c.open && (c.beside || (nav.board && c.phone)))),
  );

  // Where a row was clicked or tapped (before it opens): the card's title takes the caret there.
  $effect(() => {
    addEventListener('click', noteRowClick, true);
    return () => removeEventListener('click', noteRowClick, true);
  });

  // Desktops: the open task's row lit, its text white (dark) on the accent's tint: where the card leaves it in sight (the side panel, a board's wider card's edges).
  // (On the row itself, `data-float-lit`: on <html> it restyled every element of the page.)
  const lit = $derived(shell.phone ? [] : cards.filter((c) => c.open).map((c) => c.id));
  $effect(() => {
    for (const id of lit) litRows.add(id);
    return () => {
      for (const id of lit) litRows.delete(id);
    };
  });

  // Desktops (the lab's `floatRaise`): the other rows fade back while a card is open (CSS below).
  const quiets = $derived(!shell.phone && !floatDim() && ['quiet', 'both'].includes(floatRaise()));
  // While they may: the rows fade back and forth smoothly (CSS below). Only then: rows held hidden
  // for a new task's card fade out with it instead of going at once.
  $effect(() => {
    if (!quiets) return;
    const html = document.documentElement;
    html.dataset.floatCards = '';
    return () => delete html.dataset.floatCards;
  });
  // A new task's card in place over the list (FloatNewCards) the same way (tT9Stil8), until its
  // Enter: from there it closes into its row.
  const newOver = $derived.by(() => {
    const c = addBar.newCard;
    return (
      !!c &&
      !c.floating &&
      !c.expanded &&
      !c.at &&
      (c.key !== addBar.newCardAdded || addBar.chaining)
    );
  });
  // (On the list's <main>, not <html>: there it restyled every row of the list in the click,
  // drawn or not, jdiErjNs. The rule below takes only the rows the browser keeps drawn.)
  $effect(() => {
    // (Not the calendar's items: they stay as they are while a card is open)
    if (!quiets || nav.current === 'calendar' || !(overRow || (newOver && !shell.besideCard)))
      return;
    // (Another view's <main> once it changes)
    const main = document.querySelector<HTMLElement>('[data-list-pane] > main');
    if (!main) return;
    main.dataset.floatQuiet = '';
    return () => delete main.dataset.floatQuiet;
  });

  // Phones: the list recedes around the row opened (under its veil: MainPane `.row-veil`), under
  // a scrim over the list's pane that closes the card when tapped. The pane doesn't zoom out.
  let scrimBox = $state({ top: 0, left: 0, width: 0, height: 0 });
  // (Desktops only with the lab's `floatDim`: else the list stays as it is.)
  const steps = $derived((shell.phone || floatDim()) && !shell.besideCard);
  $effect(() => {
    if (!steps || !overRow) return;
    // (The scrim over all of the pane, its header too: a tap there closes the card. Asked each
    // time: the pane is made anew with the view.)
    const whole = document.querySelector<HTMLElement>('[data-list-pane]');
    if (!whole) return;
    const w = whole.getBoundingClientRect();
    untrack(() => (scrimBox = { top: w.top, left: w.left, width: w.width, height: w.height }));
  });

  /** The scrim tapped: it closes, as a tap beside a card does on phones. Desktops: the row under
   * it opens (it shows through), as a click on another row does there. */
  function onscrim(e: MouseEvent) {
    if (shell.phone) {
      actionLabel('close-outside');
      sel.selectedId = null;
      return;
    }
    const under = document
      .elementsFromPoint(e.clientX, e.clientY)
      .find((el) => el.matches('main [data-task-id]') && !el.closest('[data-float-card]'));
    const id = (under as HTMLElement | undefined)?.dataset.taskId;
    if (id && id !== sel.selectedId) sel.open(id);
    else sel.selectedId = null;
  }
</script>

{#if steps}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div
    class={['fixed z-30', !overRow && 'pointer-events-none']}
    style:top="{scrimBox.top}px"
    style:left="{scrimBox.left}px"
    style:width="{scrimBox.width}px"
    style:height="{scrimBox.height}px"
    data-testid="float-scrim"
    onclick={onscrim}
  ></div>
{/if}
<!-- (At the cards' layer and before them: under them, over the page.) -->
<PageRecede on={recede} fixed class="z-(--z-dock)" />
{#each cards as c (c.key)}
  <FloatTaskCard
    task={data.view.tasks.get(c.id) ?? c.task}
    open={c.open}
    max={max && !c.beside}
    beside={c.beside}
    from={c.from}
    fromTop={c.fromTop}
    onclosed={() => (cards = cards.filter((x) => x.key !== c.key))}
  />
{/each}

<style>
  /* The rows the card isn't: back while it's open, forward again under the pointer. */
  :global(
    html[data-float-cards]
      main
      [data-task-id]:not([data-task-id] [data-task-id], [data-float-card] *)
  ) {
    transition: opacity var(--motion-morph) var(--ease-in-out);
  }
  /* (Not while it's the side panel: there it's the task panel, the list as it is beside that.)
     Only the rows the browser keeps drawn (data-near, lib/near.ts: in sight and a screen or so
     past it; a row is drawn before it scrolls into sight): rows are the only <li>s with it, so
     the attribute on <main> restyles those, not every row of a long list (jdiErjNs). */
  :global(
    [data-list-pane]:not([data-float-in-panel])
      > main[data-float-quiet]
      li[data-near]:not([data-task-id] [data-task-id], [data-float-card] *, :hover, [data-selected])
  ) {
    opacity: var(--recede-rows);
  }
  /* The section headings and what else steps back (`data-steps-back`: the filter
     chips, Get started) step back with them (the headings stayed bright). */
  :global(
    [data-list-pane]:not([data-float-in-panel]) > main[data-float-quiet] [data-section-heading]
  ) {
    --heading-dim: var(--recede-rows);
  }
  :global([data-list-pane]:not([data-float-in-panel]) > main[data-float-quiet] [data-steps-back]) {
    opacity: var(--recede-rows);
  }
  /* The open task's row: the app's tint of the accent, its text at full strength (white in the
     dark) and not faded with the rest. */
  :global(
    main
      [data-task-id][data-selected][data-float-lit]:not([data-float-card] *)
      > div:first-child
      :is(div, span):not(button *)
  ) {
    color: var(--foreground);
  }
</style>
