<script lang="ts">
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import { tick, untrack } from 'svelte';
  import { MOTION, foldBlock, markFolding } from '#lib/motion.svelte.js';
  import { after } from '#lib/motion/folds.svelte.js';
  import { cardCame, growFrom } from '#lib/motion/card-state.svelte.js';
  import { glideScroll } from '#lib/scroll-motion.svelte.js';
  import { floatAdded, rowRoom } from '#lib/float-new.svelte.js';
  import NewTaskDraft from './NewTaskDraft.svelte';
  import { rowOf } from './FloatTaskCard.svelte';
  import { motionIn, motionOutGlobal, preset } from '#lib/motion/runtime/transitions.js';
  import { prefs } from '#lib/prefs.svelte.js';

  /**
   * A new task's card, in its draft form. In a list, a board's column or a view it's only a mark
   * where the task goes (written in the floating card, FloatNewCards).
   * `floating`: the one over the page (MainApp), where its place isn't near what's in view.
   * `panel`: the one enlarged into the desktop's side panel (DetailCard), as an open task can be.
   */
  let { floating = false, panel = false }: { floating?: boolean; panel?: boolean } = $props();

  const { data, nav, model, act, addBar, shell } = getWorkspace();

  const card = $derived(addBar.newCard);
  const listId = $derived(card?.listId ?? nav.list?.id ?? data.view.inbox?.id ?? null);

  /**
   * In a list, a board's column or a view of tasks from several lists: only a mark where the new
   * task goes, which takes no room; it's written in the open task's card over the list (FloatNewCards; L2LOsbUH): no row moves while
   * it's written. Its title's line (`data-new-title`) is where the card's title lines up.
   */
  const over = untrack(() => !floating && !panel);
  const mark = over ? rowRoom() : { room: 0, title: 0 };
  /**
   * The room + dragged into the list made for it (`markFolding`'s): kept, so the rows below stay
   * where the drag put them, and the row takes it once added; the drag's own room goes as it
   * comes (`cardCame`, in the same task).
   */
  const held = untrack(() => (over ? (growFrom.get('new') ?? 0) : 0));
  function holdRoom(_node: HTMLElement) {
    if (held) cardCame('new');
  }
  /** Its task added and its row come: the mark goes in the same update, the row in its place */
  const landed = $derived(
    !!card && floatAdded.key === card.key && !!floatAdded.id && data.view.tasks.has(floatAdded.id),
  );
  // (Added: at once, the row takes its place. At the list's end its room goes as a fold does
  // there: the list's end held, scrolled back gliding; given up, the room + made closes up.)
  // Its view going (another list, a tool: AddBar's `init`) takes it at once: its fold held the
  // old view's page in place under the next one's for as long.
  const view = untrack(() => nav.current);
  const markOut = (node: Element) => {
    const added = !!card && floatAdded.key === card.key;
    if (nav.current !== view || !(end || (held && !added))) return { duration: 0 };
    // Its task's row, come in its place (below it: written beside the task above): there at once,
    // not gliding up from past the mark as what follows a fold does. Drawn there for a moment,
    // the card closed into it, the mark's room too low (bk4lQEpm).
    const still = added && floatAdded.id ? rowOf(floatAdded.id) : null;
    return foldBlock(node, { still }, { direction: 'out' });
  };

  /** Room a new task's card takes below its place, px (its title, details line and buttons) */
  const CARD_ROOM = untrack(() => (shell.phone ? 150 : 130));
  /**
   * At the list's end (nothing after it that could move), the mark keeps the card's room, and
   * the list glides as far as it takes to show it: else the card had to rise over the last rows
   * above its place, the list having nowhere to scroll. FloatNewCards opens the card as that
   * starts (`ready` on the mark), where the place will be (`shift`, px up).
   */
  let end = $state(0);
  function atEnd(node: HTMLElement) {
    // (Not its section's Add a task: that goes under the card.)
    const rows = '[data-task-id], [data-section-heading]';
    if (after(node).some((f) => f.matches(rows) || f.querySelector(rows))) return;
    end = CARD_ROOM;
    const marked = node as HTMLElement & { ready?: Promise<void>; shift?: number };
    marked.ready = tick().then(() => {
      const list = node.closest<HTMLElement>('.overflow-y-auto');
      if (!list) return;
      const by = Math.min(
        node.getBoundingClientRect().bottom - (list.getBoundingClientRect().bottom - 14),
        list.scrollHeight - list.clientHeight - list.scrollTop,
      );
      if (by <= 0.5) return;
      // The card opens at once where its place will be once the list has glided, which it does
      // meanwhile (waiting for the glide, it came 330 ms later).
      marked.shift = by;
      void glideScroll(list, { top: list.scrollTop + by });
    });
  }

  /** The floating card's scrim going: it fades, and a tap meanwhile reaches the page under it */
  function scrimOut(node: HTMLElement) {
    node.style.pointerEvents = 'none';
    return motionOutGlobal(node, { preset: preset('fade') });
  }
</script>

{#if card && listId && panel}
  {#key card.key}
    <div class="h-full min-h-0" data-testid="new-task-panel">
      <NewTaskDraft
        bind:this={addBar.newCardEl}
        lists={data.view.lists}
        tags={model.tagNames}
        {listId}
        place={card}
        kind={card.kind ?? 'task'}
        defaultDue={card.group ? card.group.due : model.defaultStart}
        defaultDuration={card.at?.duration ?? null}
        from={card.from}
        onadd={(t) => {
          const saving = act.addTask(t);
          markFolding('new');
          addBar.newCard = null;
          return saving;
        }}
        onsubmit={() => addBar.newCardEl?.submit()}
        oncancel={addBar.dropNewCard}
        oninline={() => {
          // The calendar's: back to its floating card, and its tasks open there again.
          if (card.at) prefs.calendarDetails.current = 'card';
          addBar.expandNewCard(false);
        }}
        onclose={addBar.closeNewCard}
      />
    </div>
  {/key}
{:else if over && card && listId && !card.expanded && !card.floating}
  {#if !landed}
    <div
      class="relative"
      style:height="{Math.max(end, held)}px"
      use:atEnd
      use:holdRoom
      data-task-id="new-{card.key}"
      data-testid="new-task-place"
      data-new-task-mark
      out:markOut|global
    >
      <div
        class="pointer-events-none invisible absolute h-5"
        style:top="{mark.title}px"
        data-new-title
        aria-hidden="true"
      ></div>
    </div>
  {/if}
{:else if card && listId && !card.expanded && !panel && floating && !!card.floating}
  <!-- Over the page: a tap beside it closes it (adding what's written), as in the list; the card
       itself is FloatNewCards' (FloatTaskCard's draft, at the top or in the middle). It fades
       as the card goes, on the compositor: removed with the card's block once the main thread got
       to it, a busy phone showed the card gone over a page still dark (AfTj7wka). It fades in
       as the card comes, too: it was there at once, the page went dark in one frame (4rpwDCgb). -->
  <div
    class="fixed inset-0 z-(--z-dock) bg-scrim/50"
    data-testid="new-task-scrim"
    aria-hidden="true"
    in:motionIn|global={{ preset: { ...preset('fade'), inMs: MOTION.pop } }}
    out:scrimOut|global
  ></div>
{/if}
